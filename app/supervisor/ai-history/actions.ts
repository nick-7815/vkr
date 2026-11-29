'use server'
import { createClient } from '@/lib/supabase/server'
import { validateArchiveRow, deduplicateArchive } from '@/lib/local-ai/archive'

async function authorized(teacherId?: string) {
 const db = await createClient()
 const { data: { user }, error } = await db.auth.getUser()
 if (error || !user) throw new Error('Войдите в систему.')
 const { data: actor, error: actorError } = await db.from('profiles').select('role, is_active').eq('id', user.id).single()
 if (actorError || !actor || actor.is_active !== true || !['supervisor', 'deputy'].includes(actor.role)) throw new Error('Нет доступа к архиву.')
 if (teacherId) {
  if (actor.role !== 'deputy' && teacherId !== user.id) throw new Error('Нет доступа к другому преподавателю.')
  const { data: teacher, error: teacherError } = await db.from('profiles').select('id').eq('id', teacherId).eq('role', 'supervisor').maybeSingle()
  if (teacherError || !teacher) throw new Error('Преподаватель не найден.')
 }
 return { db, user, role: actor.role as string }
}
const dbError = 'Не удалось прочитать или изменить AI-архив. Проверьте применение миграции 20261129_ai_teacher_archive.sql и права доступа.'
function message(e: unknown) { return e instanceof Error && /^(Войдите|Нет доступа|Преподаватель|Проверьте|Не удалось|Архив|Сначала)/.test(e.message) ? e.message : 'Не удалось выполнить операцию с архивом.' }
export async function loadArchiveTeachers() {
 try {
  const { db, user, role } = await authorized()
  let q = db.from('profiles').select('id, full_name').eq('role', 'supervisor').eq('is_active', true).order('full_name')
  if (role !== 'deputy') q = q.eq('id', user.id)
  const { data, error } = await q
  if (error) throw new Error(dbError)
  return { ok: true as const, teachers: data ?? [], canConfigure: role === 'deputy' }
 } catch(e) { return { ok: false as const, error: message(e) } }
}
export async function loadTeacherArchive(teacherId: string) {
 try {
  const { db, role } = await authorized(teacherId)
  const { data: settings, error: settingsError } = await db.from('ai_teacher_settings').select('enabled, specialty, profile').eq('teacher_id', teacherId).maybeSingle()
  const { data: rows, error } = await db.from('ai_topic_history').select('id, title, specialty, profile, year, status, description').eq('teacher_id', teacherId).order('year', { ascending: false, nullsFirst: false }).order('created_at', { ascending: false }).limit(501)
  if (error || settingsError) throw new Error(dbError)
  if ((rows?.length ?? 0) > 500) throw new Error('Архив превышает 500 записей; требуется постраничная загрузка.')
  return { ok: true as const, settings: settings ?? { enabled: true, specialty: '', profile: '' }, rows: rows ?? [], canConfigure: role === 'deputy' }
 } catch(e) { return { ok: false as const, error: message(e) } }
}
export async function saveTeacherSettings(teacherId: string, specialty: string, profile: string, enabled: boolean) {
 try {
  const { db, role } = await authorized(teacherId)
  if (typeof specialty !== 'string' || specialty.trim().length > 120 || typeof profile !== 'string' || profile.trim().length > 120 || typeof enabled !== 'boolean') throw new Error('Проверьте специальность и профиль.')
  if (role !== 'deputy') {
   const { data: current, error } = await db.from('ai_teacher_settings').select('enabled').eq('teacher_id', teacherId).maybeSingle()
   if (error) throw new Error(dbError)
   enabled = current?.enabled ?? true
  }
  const { error } = await db.from('ai_teacher_settings').upsert({ teacher_id: teacherId, specialty: specialty.trim(), profile: profile.trim(), enabled }, { onConflict: 'teacher_id' })
  if (error) throw new Error(dbError)
  return { ok: true as const }
 } catch(e) { return { ok: false as const, error: message(e) } }
}
export async function importArchive(teacherId: string, values: unknown[]) {
 try {
  const { db } = await authorized(teacherId)
  if (!Array.isArray(values) || !values.length || values.length > 100) throw new Error('Проверьте файл: от 1 до 100 строк за импорт.')
  // Сначала проверяем весь файл: ошибка строки не приводит к частичной записи.
  const rows = values.map((v, i) => { try { return validateArchiveRow(v) } catch(e) { throw new Error(`Проверьте строку ${i + 1}: ${message(e)}`) } })
  const { data: existing, error: readError } = await db.from('ai_topic_history').select('title').eq('teacher_id', teacherId).limit(501)
  if (readError) throw new Error(dbError)
  if ((existing?.length ?? 0) > 500) throw new Error('Архив превышает 500 тем.')
  const { accepted, skipped } = deduplicateArchive(rows, (existing ?? []).map(t => t.title))
  if ((existing?.length ?? 0) + accepted.length > 500) throw new Error('Архив не должен превышать 500 тем.')
  if (accepted.length) {
   const { error } = await db.from('ai_topic_history').insert(accepted.map(row => ({ ...row, teacher_id: teacherId })))
   if (error) throw new Error(dbError)
  }
  return { ok: true as const, added: accepted.length, skipped }
 } catch(e) { return { ok: false as const, error: message(e) } }
}
export async function deleteArchiveRow(teacherId: string, id: string) {
 try {
  const { db } = await authorized(teacherId)
  const { error } = await db.from('ai_topic_history').delete().eq('teacher_id', teacherId).eq('id', id)
  if (error) throw new Error(dbError)
  return { ok: true as const }
 } catch(e) { return { ok: false as const, error: message(e) } }
}
