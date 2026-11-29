'use server'

/* ── Шаг 6. Нормоконтроль: действия руководителя (он же нормоконтролёр) ──
   По схеме: «Разобрать PDF: разделы, поля, шрифты, интервалы, ссылки на
   источники» + «LLM-нормоконтроль» (отложено до ключа нейросети) —
   сейчас решение вручную: одобрить / вернуть на доработку съ замечаніями.
   Руководитель правит только PDF своих студентов. */

import { createClient } from '@/lib/supabase/server'

type ActionResult = { ok: boolean; message?: string }

async function requireSupervisor() {
  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) throw new Error('Не авторизован')

  const { data: profile } = await supabase
    .from('profiles')
    .select('role, is_active')
    .eq('id', user.id)
    .single()

  if (!profile || profile.role !== 'supervisor') {
    throw new Error('Доступ только для наставников')
  }
  if (profile.is_active === false) {
    throw new Error('Учетная запись отключена')
  }
  return user.id
}

/* ── Владение: студент под руководством этого наставника? ──
   Связка студентъ→тема идётъ черезъ подачи (applications), какъ въ шагахъ 3–4. */
async function ownsSubmission(supabase: Awaited<ReturnType<typeof createClient>>, id: string, uid: string) {
  const { data: apps } = await supabase
    .from('applications')
    .select('student_id, topic:topics(supervisor_id)')
    .in('status', ['submitted', 'approved', 'published', 'in_order'])
  const ids = (apps as { student_id: string; topic: { supervisor_id: string } | null }[] | null)
    ?.filter((a) => a.topic?.supervisor_id === uid)
    .map((a) => a.student_id) ?? []
  if (ids.length === 0) return false

  const { data: row } = await supabase
    .from('pdf_submissions')
    .select('id')
    .eq('id', id)
    .in('student_id', ids)
    .limit(1)
    .maybeSingle()
  return !!row
}

/* ── Решение нормоконтроля по версии PDF ── */
export async function saveNormcontrol(
  id: string,
  status: 'approved' | 'rework' | 'pending',
  comment: string,
): Promise<ActionResult> {
  const uid = await requireSupervisor()
  const supabase = await createClient()

  if (!(await ownsSubmission(supabase, id, uid))) {
    return { ok: false, message: 'Версія не найдена среди ваших студентов' }
  }

  const { error } = await supabase
    .from('pdf_submissions')
    .update({
      status,
      review_text: comment.trim() || null,
      reviewer_id: uid,
      reviewed_at: new Date().toISOString(),
    })
    .eq('id', id)
  if (error) return { ok: false, message: error.message }

  if (status === 'approved') return { ok: true, message: 'Нормоконтроль пройденъ — одобрено' }
  if (status === 'rework') return { ok: true, message: 'Возвращено на доработку съ замечаніями' }
  return { ok: true, message: 'Версія снова на проверкѣ' }
}
