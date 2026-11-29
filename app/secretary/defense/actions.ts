'use server'

/* ── Шагъ 7. «Защита»: дѣйствія канцеляріи (секретарь/замзав) ──
   По схеме: канцелярія формируетъ комиссію предзащиты (три преподавателя,
   не руководитель студента — какъ рецензенты на просмотрахъ), ставитъ
   отметку «список литературы подписан» (библиотека — внешний участникъ),
   «Подписать сшитую работу» (зав. кафедрой), заводитъ дни защиты съ
   лимитомъ мѣстъ и выставляетъ итоговую оценку. */

import { createClient } from '@/lib/supabase/server'

type ActionResult = { ok: boolean; message?: string }

async function requireChancery() {
  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) throw new Error('Не авторизован')

  const { data: profile } = await supabase
    .from('profiles')
    .select('role, is_active')
    .eq('id', user.id)
    .single()

  if (!profile || !['secretary', 'deputy', 'head'].includes(profile.role)) {
    throw new Error('Доступ только для канцеляріи')
  }
  if (profile.is_active === false) {
    throw new Error('Учетная запись отключена')
  }
  return user.id
}

/* ── Назначить члена комиссии въ слотъ ── */
export async function assignPredefense(
  cycleId: string,
  studentId: string,
  slot: number,
  supervisorId: string,
): Promise<ActionResult> {
  await requireChancery()
  const supabase = await createClient()

  if (![1, 2, 3].includes(slot)) {
    return { ok: false, message: 'Слотъ — 1, 2 или 3' }
  }
  if (!supervisorId) {
    return { ok: false, message: 'Сначала выберите преподавателя' }
  }

  const { data: teacher } = await supabase
    .from('profiles')
    .select('role, is_active')
    .eq('id', supervisorId)
    .limit(1)
    .maybeSingle()
  if (!teacher || teacher.role !== 'supervisor' || teacher.is_active === false) {
    return { ok: false, message: 'Это не активный преподаватель' }
  }

  /* членъ комиссии — не руководитель этого студента (какъ на просмотрахъ) */
  const { data: own } = await supabase
    .from('applications')
    .select('id, topic:topics!inner(supervisor_id)')
    .eq('cycle_id', cycleId)
    .eq('student_id', studentId)
    .eq('topic.supervisor_id', supervisorId)
    .limit(1)
    .maybeSingle()
  if (own) {
    return { ok: false, message: 'Руководитель студента не смотритъ свою работу' }
  }

  const { data: existing } = await supabase
    .from('predefense_assignments')
    .select('id, slot, supervisor_id, decision')
    .eq('cycle_id', cycleId)
    .eq('student_id', studentId)

  const rows = existing ?? []
  const slotRow = rows.find((r) => r.slot === slot)
  if (slotRow && slotRow.supervisor_id === supervisorId) {
    return { ok: true, message: 'Этотъ преподаватель уже въ этомъ слотѣ' }
  }
  if (slotRow && slotRow.decision !== 'pending') {
    return { ok: false, message: 'У этого члена комиссии уже есть решеніе — сначала онъ долженъ сбросить его въ своей карточкѣ (селектъ «—»)' }
  }
  if (rows.some((r) => r.supervisor_id === supervisorId)) {
    return { ok: false, message: 'Этотъ преподаватель уже въ другомъ слотѣ комиссии' }
  }

  if (slotRow) {
    const { error } = await supabase
      .from('predefense_assignments')
      .update({
        supervisor_id: supervisorId,
        decision: 'pending',
        comment: null,
        decided_at: null,
        updated_at: new Date().toISOString(),
      })
      .eq('id', slotRow.id)
    if (error) return { ok: false, message: error.message }
    return { ok: true, message: 'Слотъ переназначенъ' }
  }

  if (rows.length >= slot) {
    return { ok: false, message: 'Слоты заполняются по порядку' }
  }

  const { error } = await supabase
    .from('predefense_assignments')
    .insert({
      cycle_id: cycleId,
      student_id: studentId,
      supervisor_id: supervisorId,
      slot: rows.length + 1,
    })
  if (error) return { ok: false, message: error.message }
  return { ok: true, message: `Членъ комиссии назначенъ въ слотъ ${rows.length + 1}` }
}

/* ── Шаффлъ: случайные трое безъ повторовъ (руководитель исключёнъ) ──
   Если у членовъ комиссии уже есть решенія — шаффлъ заблокированъ:
   перетасовка стёрла бы чужіе отмѣтки. Сбросъ — только самим членомъ
   комиссии въ своей карточкѣ (селектъ «—»). */
export async function shufflePredefense(
  cycleId: string,
  studentId: string,
): Promise<ActionResult> {
  await requireChancery()
  const supabase = await createClient()

  const { data: current } = await supabase
    .from('predefense_assignments')
    .select('decision')
    .eq('cycle_id', cycleId)
    .eq('student_id', studentId)
  if ((current ?? []).some((r) => r.decision !== 'pending')) {
    return { ok: false, message: 'У членовъ комиссии уже есть решенія — шаффлъ ихъ стёр бы; сначала пусть сбросятъ отмѣтки въ своихъ карточкахъ' }
  }

  const { data: app } = await supabase
    .from('applications')
    .select('id, topic:topics!inner(supervisor_id)')
    .eq('cycle_id', cycleId)
    .eq('student_id', studentId)
    .limit(1)
    .maybeSingle()
  if (!app) {
    return { ok: false, message: 'Подача студента не найдена' }
  }
  const ownSupervisor = (app as unknown as { topic: { supervisor_id: string } }).topic.supervisor_id

  const { data: teachers, error } = await supabase
    .from('profiles')
    .select('id')
    .eq('role', 'supervisor')
    .eq('is_active', true)
  if (error) return { ok: false, message: error.message }

  const pool = (teachers ?? []).map((t) => t.id).filter((id) => id !== ownSupervisor)
  if (pool.length < 3) {
    return { ok: false, message: 'Активныхъ преподавателей меньше трёхъ' }
  }

  /* шаффлъ Фишера — Йетса */
  for (let i = pool.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1))
    ;[pool[i], pool[j]] = [pool[j], pool[i]]
  }
  const picked = pool.slice(0, 3)

  const { error: delErr } = await supabase
    .from('predefense_assignments')
    .delete()
    .eq('cycle_id', cycleId)
    .eq('student_id', studentId)
  if (delErr) return { ok: false, message: delErr.message }

  const { error: insErr } = await supabase
    .from('predefense_assignments')
    .insert(
      picked.map((supervisor_id, i) => ({
        cycle_id: cycleId,
        student_id: studentId,
        supervisor_id,
        slot: i + 1,
      })),
    )
  if (insErr) return { ok: false, message: insErr.message }

  return { ok: true, message: 'Комиссія набрана случайно — составъ виденъ въ карточкѣ' }
}

/* ── Отметка «список литературы подписанъ» (за библиотеку) ──
   Списокъ студентъ относитъ въ библиотеку бумажный (печатная форма
   /print/bibliography); въ систему попадаетъ только фактъ подписи. */
export async function markLibrarySigned(
  cycleId: string,
  studentId: string,
): Promise<ActionResult> {
  await requireChancery()
  const supabase = await createClient()

  const { data: rec } = await supabase
    .from('defense_records')
    .select('id, library_signed_at')
    .eq('cycle_id', cycleId)
    .eq('student_id', studentId)
    .limit(1)
    .maybeSingle()

  if (rec?.library_signed_at) {
    return { ok: false, message: 'Списокъ уже подписанъ' }
  }

  const { error } = await supabase
    .from('defense_records')
    .upsert(
      {
        cycle_id: cycleId,
        student_id: studentId,
        library_signed_at: new Date().toISOString(),
        updated_at: new Date().toISOString(),
      },
      { onConflict: 'cycle_id,student_id' },
    )
  if (error) return { ok: false, message: error.message }

  return { ok: true, message: 'Списокъ литературы отмеченъ какъ подписанный библиотекой' }
}

/* ── Отметка «подписано зав. кафедрой» ──
   Студентъ сшиваетъ работу и лично передаётъ её зав. кафедрой (manualTask
   вне системы); въ систему попадаетъ только фактъ подписи. */
export async function markHeadSigned(
  cycleId: string,
  studentId: string,
): Promise<ActionResult> {
  await requireChancery()
  const supabase = await createClient()

  const { data: rec } = await supabase
    .from('defense_records')
    .select('id, library_signed_at, head_signed_at')
    .eq('cycle_id', cycleId)
    .eq('student_id', studentId)
    .limit(1)
    .maybeSingle()

  if (!rec?.library_signed_at) {
    return { ok: false, message: 'Сначала — подпись библиотеки по списку литературы' }
  }
  if (rec.head_signed_at) {
    return { ok: false, message: 'Работа уже подписана' }
  }

  const { error } = await supabase
    .from('defense_records')
    .update({ head_signed_at: new Date().toISOString(), updated_at: new Date().toISOString() })
    .eq('id', rec.id)
  if (error) return { ok: false, message: error.message }

  return { ok: true, message: 'Работа отмечена какъ подписанная зав. кафедрой — запись на защиту открыта' }
}

/* ── Завести день защиты ── */
export async function createDefenseDay(
  cycleId: string,
  dayDate: string,
  seatsLimit: number,
): Promise<ActionResult> {
  await requireChancery()
  const supabase = await createClient()

  if (!/^\d{4}-\d{2}-\d{2}$/.test(dayDate)) {
    return { ok: false, message: 'Дата — въ форматѣ ГГГГ-ММ-ДД' }
  }
  if (!Number.isInteger(seatsLimit) || seatsLimit < 1 || seatsLimit > 50) {
    return { ok: false, message: 'Лимитъ мѣстъ — цѣлое отъ 1 до 50' }
  }

  const { error } = await supabase
    .from('defense_days')
    .insert({ cycle_id: cycleId, day_date: dayDate, seats_limit: seatsLimit })
  if (error) {
    if (error.code === '23505') {
      return { ok: false, message: 'Такой день уже заведёнъ въ этомъ циклѣ' }
    }
    return { ok: false, message: error.message }
  }

  return { ok: true, message: 'День защиты заведёнъ — запись у студентовъ открыта' }
}

/* ── Удалить день защиты (записи на него удалятся каскадомъ) ── */
export async function deleteDefenseDay(dayId: string): Promise<ActionResult> {
  await requireChancery()
  const supabase = await createClient()

  const { error } = await supabase
    .from('defense_days')
    .delete()
    .eq('id', dayId)
  if (error) return { ok: false, message: error.message }

  return { ok: true, message: 'День защиты удалёнъ съ записями на него' }
}

/* ── Итогъ защиты: баллы по рейтинговой шкалѣ (0–100) и оценка ──
   Приложеніе К методички ВолгГТУ: работа оценивается въ 100-балльной
   рейтинговой системѣ (максимумъ 100 балловъ за этапъ). Итоговая
   оценка выводится изъ балловъ: 90–100 «отлично», 76–89 «хорошо»,
   61–75 «удовлетворительно», менѣе 61 — «неудовлетворительно». */
function scoreToGrade(score: number): 2 | 3 | 4 | 5 {
  if (score >= 90) return 5
  if (score >= 76) return 4
  if (score >= 61) return 3
  return 2
}

export async function setDefenseResult(
  cycleId: string,
  studentId: string,
  score: number | null,
): Promise<ActionResult> {
  const uid = await requireChancery()
  const supabase = await createClient()

  if (score !== null && (!Number.isInteger(score) || score < 0 || score > 100)) {
    return { ok: false, message: 'Баллы — цѣлое число отъ 0 до 100' }
  }
  const grade = score === null ? null : scoreToGrade(score)

  const { error } = await supabase
    .from('defense_records')
    .upsert(
      {
        cycle_id: cycleId,
        student_id: studentId,
        score,
        grade,
        grade_recorded_by: grade ? uid : null,
        grade_recorded_at: grade ? new Date().toISOString() : null,
        updated_at: new Date().toISOString(),
      },
      { onConflict: 'cycle_id,student_id' },
    )
  if (error) return { ok: false, message: error.message }

  return {
    ok: true,
    message: grade ? `Баллы ${score} сохранены — итоговая оценка «${grade}»` : 'Результатъ защиты сброшенъ',
  }
}
