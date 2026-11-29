'use server'

/* ── Шагъ 6. «Документы»: действия студента ──
   По схеме: «Заполнить титульный лист и задание по шаблонам» (upsert
   thesis_docs) → «Выгрузить работу в PDF и отправить на проверку»
   (pdf_submissions). Без ИИ: разбор PDF и LLM-нормоконтроль отложены,
   решение принимает руководитель вручную.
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

/* ── Передать PDF диплома на нормоконтроль ── */
export async function submitPdf(
  cycleId: string,
  storagePath: string,
  fileName: string,
  sizeBytes: number,
  note: string,
): Promise<ActionResult> {
  const uid = await requireStudent()
  const supabase = await createClient()

  const { data: app } = await supabase
    .from('applications')
    .select('id')
    .eq('cycle_id', cycleId)
    .eq('student_id', uid)
    .in('status', ['approved', 'published'])
    .limit(1)
    .maybeSingle()
  if (!app) {
    return { ok: false, message: 'Подача не утверждена — PDF загрузить нельзя' }
  }

  const { data: prev } = await supabase
    .from('pdf_submissions')
    .select('version')
    .eq('cycle_id', cycleId)
    .eq('student_id', uid)
    .order('version', { ascending: false })
    .limit(1)
    .maybeSingle()
  const version = (prev?.version ?? 0) + 1

  const { error } = await supabase
    .from('pdf_submissions')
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

  return { ok: true, message: `Версія ${version} передана на нормоконтроль` }
}

/* ── Отметка «титульный листъ и заданіе заполнены и подписаны» ──
   Бланки кафедры (официальные .doc файлы) студентъ заполняетъ въ Word;
   въ системѣ фиксируется только готовность документовъ — руководитель
   видитъ чипъ «заданіе заполнено» на Нормоконтроле. */
export async function setDocsSubmitted(
  cycleId: string,
  submitted: boolean,
): Promise<ActionResult> {
  const uid = await requireStudent()
  const supabase = await createClient()

  const { error } = await supabase
    .from('thesis_docs')
    .upsert(
      {
        cycle_id: cycleId,
        student_id: uid,
        submitted,
        updated_at: new Date().toISOString(),
      },
      { onConflict: 'cycle_id,student_id' },
    )
  if (error) return { ok: false, message: error.message }

  return {
    ok: true,
    message: submitted
      ? 'Документы готовы — руководитель уведомлёнъ (чипъ «заданіе заполнено» на Нормоконтроле)'
      : 'Отметка снята — руководитель увидитъ «заданіе не заполнено»',
  }
}
