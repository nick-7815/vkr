'use server'

/* ── Шагъ 7. «Защита»: дѣйствія наставника ──
   По схеме: «Предзащита: три преподавателя очно смотрят работу» —
   членъ комиссии въноситъ своё решеніе («допущенъ» / «на доработку»)
   и замечанія въ свою карточку. Остальное (библиотека, подписи,
   дни, оценка) — студентъ и канцелярія. */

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

/* ── Решеніе члена комиссии по предзащитѣ ──
   decision: 'admitted' | 'rework' | null (сбросъ на «ожидаетъ»). */
export async function savePredefense(
  id: string,
  decision: 'admitted' | 'rework' | null,
  comment: string,
): Promise<ActionResult> {
  const uid = await requireSupervisor()
  const supabase = await createClient()

  if (decision !== null && decision !== 'admitted' && decision !== 'rework') {
    return { ok: false, message: 'Решеніе — «допущенъ» или «на доработку»' }
  }

  /* владение карточкой: членъ комиссии правитъ только своё */
  const { data: row } = await supabase
    .from('predefense_assignments')
    .select('id')
    .eq('id', id)
    .eq('supervisor_id', uid)
    .limit(1)
    .maybeSingle()
  if (!row) {
    return { ok: false, message: 'Карточка комиссии не найдена' }
  }

  const { error } = await supabase
    .from('predefense_assignments')
    .update({
      decision: decision ?? 'pending',
      comment: comment.trim() || null,
      decided_at: decision ? new Date().toISOString() : null,
      updated_at: new Date().toISOString(),
    })
    .eq('id', id)

  if (error) return { ok: false, message: error.message }
  return {
    ok: true,
    message: decision === 'admitted'
      ? 'Отмѣтка «допущенъ» сохранена'
      : decision === 'rework'
        ? 'Отмѣтка «на доработку» сохранена'
        : 'Решеніе сброшено на «ожидаетъ»',
  }
}
