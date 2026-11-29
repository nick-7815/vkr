'use server'

/* ── Шагъ 5а. Ревью кода: действия руководителя ──
   По схеме: «Проверить замечания и дополнить своими» →
   «Подтвердить результат проверки».
   Без ИИ: руководитель смотрит архив и вписывает замечания целиком сам.
   Руководитель правит только ревью своих студентов (тем, где он supervisor). */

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
    .from('code_submissions')
    .select('id')
    .eq('id', id)
    .in('student_id', ids)
    .limit(1)
    .maybeSingle()
  return !!row
}

/* ── Проверить замечания и дополнить своими ── */
export async function saveSupervisorComment(id: string, comment: string): Promise<ActionResult> {
  const uid = await requireSupervisor()
  const supabase = await createClient()

  if (!(await ownsSubmission(supabase, id, uid))) {
    return { ok: false, message: 'Архивъ не найденъ среди вашихъ студентовъ' }
  }

  const { error } = await supabase
    .from('code_submissions')
    .update({
      supervisor_comment: comment.trim() || null,
      supervisor_comment_at: new Date().toISOString(),
    })
    .eq('id', id)
  if (error) return { ok: false, message: error.message }
  return { ok: true, message: 'Замечанія сохранены' }
}

/* ── Подтвердить результат проверки ──
   «Подтвердить» одним нажатием сохраняет и то, что набрано в поле, —
   черновик замечаний не теряется. «Снять» — только флаг, текст остаётся. */
export async function confirmResult(id: string, confirmed: boolean, comment = ''): Promise<ActionResult> {
  const uid = await requireSupervisor()
  const supabase = await createClient()

  if (!(await ownsSubmission(supabase, id, uid))) {
    return { ok: false, message: 'Архивъ не найденъ среди вашихъ студентовъ' }
  }

  const patch: Record<string, unknown> = {
    confirmed,
    confirmed_at: confirmed ? new Date().toISOString() : null,
  }
  if (confirmed) {
    patch.supervisor_comment = comment.trim() || null
    patch.supervisor_comment_at = new Date().toISOString()
  }

  const { error } = await supabase
    .from('code_submissions')
    .update(patch)
    .eq('id', id)
  if (error) return { ok: false, message: error.message }
  return { ok: true, message: confirmed ? 'Результатъ подтверждёнъ — замечанія сохранены' : 'Подтверждение снято' }
}
