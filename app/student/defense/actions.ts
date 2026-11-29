'use server'

/* ── Шагъ 7. «Защита»: дѣйствія студента ──
   По схеме (vkr-to-be_new.bpmn): sendTask «Отправить список литературы
   в библиотеку» и manualTask «Сшить работу» — бумажный маршрутъ вне
   системы (печатная форма /print/bibliography, студентъ сшиваетъ работу
   и лично передаётъ зав. кафедрой). Система фиксируетъ только результаты:
   «подписано библиотекой» и «подписано зав. кафедрой» въноситъ канцелярія.
   Дальше: «Записаться на день защиты» (послѣ подписи зав. кафедрой;
   заполненный день закрывается). */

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

/* ── Записаться на день защиты (послѣ подписи зав. кафедрой) ── */
export async function bookDefense(cycleId: string, dayId: string): Promise<ActionResult> {
  const uid = await requireStudent()
  const supabase = await createClient()

  const { data: rec } = await supabase
    .from('defense_records')
    .select('head_signed_at')
    .eq('cycle_id', cycleId)
    .eq('student_id', uid)
    .limit(1)
    .maybeSingle()
  if (!rec?.head_signed_at) {
    return { ok: false, message: 'Запись откроется послѣ подписи зав. кафедрой' }
  }

  const { data: day } = await supabase
    .from('defense_days')
    .select('id, day_date, seats_limit')
    .eq('id', dayId)
    .eq('cycle_id', cycleId)
    .limit(1)
    .maybeSingle()
  if (!day) {
    return { ok: false, message: 'День защиты не найденъ' }
  }

  const { count, error: cntErr } = await supabase
    .from('defense_bookings')
    .select('id', { count: 'exact', head: true })
    .eq('defense_day_id', dayId)
  if (cntErr) return { ok: false, message: cntErr.message }
  if ((count ?? 0) >= day.seats_limit) {
    return { ok: false, message: 'День заполненъ — местъ больше нетъ' }
  }

  const { data: mine } = await supabase
    .from('defense_bookings')
    .select('id')
    .eq('cycle_id', cycleId)
    .eq('student_id', uid)
    .limit(1)
    .maybeSingle()
  if (mine) {
    return { ok: false, message: 'Вы уже записаны — сначала отмените запись' }
  }

  const { error } = await supabase
    .from('defense_bookings')
    .insert({ defense_day_id: dayId, cycle_id: cycleId, student_id: uid })
  if (error) return { ok: false, message: error.message }

  const fmtDay = new Date(day.day_date).toLocaleDateString('ru-RU', { day: 'numeric', month: 'long' })
  return { ok: true, message: `Записаны на ${fmtDay}` }
}

/* ── Отменить запись на защиту ── */
export async function cancelBooking(cycleId: string): Promise<ActionResult> {
  const uid = await requireStudent()
  const supabase = await createClient()

  const { error } = await supabase
    .from('defense_bookings')
    .delete()
    .eq('cycle_id', cycleId)
    .eq('student_id', uid)
  if (error) return { ok: false, message: error.message }

  return { ok: true, message: 'Запись отменена — можно выбрать другой день' }
}
