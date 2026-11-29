'use server'

/* ── Шагъ 5а. «Архивъ съ кодомъ»: действия студента ──
   По схеме: «Загрузить архив с кодом»; «Устранить замечания по коду» —
   новая версия архива с комментарием. Без ИИ: LLM-ревью отложено
   отдельным блоком, замечания вписывает руководитель вручную.
   Файл кладёт браузер студента в Storage (RLS: своя папка). */

import { createClient } from '@/lib/supabase/server'

type ActionResult = { ok: boolean; message?: string }

async function requireStudent() {
  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) throw new Error('Не авторизован')

  const { data: profile } = await supabase
    .from('profiles')
    .select('role, is_active')
    .eq('id', user.id)
    .single()

  if (!profile || profile.role !== 'student') {
    throw new Error('Доступ только для студентов')
  }
  if (profile.is_active === false) {
    throw new Error('Учетная запись отключена')
  }
  return user.id
}

/* ── Зафиксировать загруженный архив ── */
export async function submitArchive(
  cycleId: string,
  storagePath: string,
  fileName: string,
  sizeBytes: number,
  note: string,
): Promise<ActionResult> {
  const uid = await requireStudent()
  const supabase = await createClient()

  /* архив можно загрузить только по утверждённой подаче */
  const { data: app } = await supabase
    .from('applications')
    .select('id')
    .eq('cycle_id', cycleId)
    .eq('student_id', uid)
    .in('status', ['approved', 'published'])
    .limit(1)
    .maybeSingle()
  if (!app) {
    return { ok: false, message: 'Подача не утверждена — архивъ загрузить нельзя' }
  }

  const { data: prev } = await supabase
    .from('code_submissions')
    .select('version')
    .eq('cycle_id', cycleId)
    .eq('student_id', uid)
    .order('version', { ascending: false })
    .limit(1)
    .maybeSingle()
  const version = (prev?.version ?? 0) + 1

  const { error } = await supabase
    .from('code_submissions')
    .insert({
      cycle_id: cycleId,
      student_id: uid,
      version,
      storage_path: storagePath,
      file_name: fileName,
      size_bytes: sizeBytes,
      note: note.trim() || null,
    })
  if (error) return { ok: false, message: error.message }

  return { ok: true, message: `Версія ${version} загружена — теперь смотритъ руководитель` }
}

/* ── Удалить свою версию: файлъ изъ Storage + строку изъ таблицы ──
   Пока руководитель не подтвердилъ — можно убрать «не тотъ» архивъ. */
export async function deleteArchive(id: string): Promise<ActionResult> {
  const uid = await requireStudent()
  const supabase = await createClient()

  const { data: row } = await supabase
    .from('code_submissions')
    .select('version, storage_path, confirmed')
    .eq('id', id)
    .eq('student_id', uid)
    .limit(1)
    .maybeSingle()
  if (!row) return { ok: false, message: 'Версія не найдена' }
  if (row.confirmed) {
    return { ok: false, message: 'Версія подтверждена руководителемъ — сначала попросите его снять подтверждение' }
  }

  const { error: stErr } = await supabase.storage.from('code-archives').remove([row.storage_path])
  if (stErr) return { ok: false, message: 'Файлъ изъ хранилища удалить не удалось: ' + stErr.message }

  const { error } = await supabase.from('code_submissions').delete().eq('id', id)
  if (error) return { ok: false, message: error.message }

  return { ok: true, message: `Версія №${row.version} удалена` }
}
