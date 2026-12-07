'use server'

import { createClient } from '@/lib/supabase/server'
import { createTopic } from '@/app/supervisor/topics/actions'
import { generateTopics } from '@/lib/local-ai/topics'
import { optionalTableMissing, teacherVisible, exactDuplicate, similarTitles, selectHistory, validateRequest, validateEditedTopic, type TopicRequest, type HistoryTopic } from '@/lib/local-ai/context'

let busy = false
async function authorize() {
  const db = await createClient()
  const { data: { user }, error } = await db.auth.getUser()
  if (error || !user) throw new Error('Войдите в систему.')
  const { data: profile, error: profileError } = await db.from('profiles').select('role, is_active').eq('id', user.id).single()
  if (profileError || !profile || profile.is_active === false || !['supervisor', 'deputy'].includes(profile.role)) throw new Error('Доступ разрешён активному руководителю или заместителю.')
  return { db, user, role: profile.role as string }
}
function failure(error: unknown) {
  const name = error instanceof Error ? error.name : ''
  const message = error instanceof Error ? error.message : ''
  if (/timeout|abort/i.test(name)) return 'Модель не ответила за 3 минуты. Повторите с более короткими пожеланиями.'
  if (/fetch failed|ECONNREFUSED/i.test(message)) return 'Нет подключения к модели. Проверьте адрес AI (LOCAL_AI_BASE_URL или GIGACHAT_BASE_URL) и соединение.'
  // Только контролируемые ошибки; SQL, адреса и тексты провайдера не возвращаются.
  if (/^(Войдите|Доступ|Проверьте|Не удалось прочитать|Нет доступа|История|Каталог|Модель|Ответ|Локальная|Выберите|Сохранение|Заполните|Активный|Тема|Преподаватель)/.test(message)) return message
  return 'Не удалось выполнить действие. Проверьте соединение с базой и моделью.'
}
export async function loadAiOptions() {
  try {
    const { db, user, role } = await authorize()
    let query = db.from('profiles').select('id, full_name').eq('role', 'supervisor').eq('is_active', true).order('full_name')
    if (role === 'supervisor') query = query.eq('id', user.id)
    const { data: teachers, error: teachersError } = await query
    const { data: cycles, error: cyclesError } = await db.from('cycles').select('id, name').eq('status', 'active').order('created_at', { ascending: false })
    const { data: settings, error: settingsError } = await db.from('ai_teacher_settings').select('teacher_id, enabled, specialty, profile')
    if (settingsError && !optionalTableMissing(settingsError)) throw new Error('Не удалось прочитать настройки AI. Проверьте соединение и права доступа.')
    if (teachersError || cyclesError) throw new Error('Не удалось прочитать преподавателей или учебные циклы. Проверьте права доступа.')
    return { ok: true as const, teachers: (teachers ?? []).filter(t => teacherVisible(t.full_name, settings?.find(s => s.teacher_id === t.id)?.enabled)).map(t => ({ ...t, specialty: settings?.find(s => s.teacher_id === t.id)?.specialty ?? '', profile: settings?.find(s => s.teacher_id === t.id)?.profile ?? '' })), cycles: cycles ?? [], warning: optionalTableMissing(settingsError) ? 'Отдельный архив и сохранение настроек пока не подключены. Генерация по специальности работает без миграции.' : '', canSave: role === 'supervisor' }
  } catch (e) { return { ok: false as const, error: failure(e) } }
}
async function contextFor(input: TopicRequest) {
  const auth = await authorize()
  const { db, user, role } = auth
  if (role === 'supervisor' && input.teacherId !== user.id) throw new Error('Нет доступа к генерации от имени другого преподавателя.')
  const { data: teacher, error: teacherError } = await db.from('profiles').select('id, full_name').eq('id', input.teacherId).eq('role', 'supervisor').eq('is_active', true).maybeSingle()
  if (teacherError || !teacher) throw new Error('Преподаватель не найден или недоступен.')
  const { data: config, error: configError } = await db.from('ai_teacher_settings').select('enabled').eq('teacher_id', teacher.id).maybeSingle()
  if (configError && !optionalTableMissing(configError)) throw new Error('Не удалось прочитать настройки AI. Проверьте соединение и права доступа.')
  if (!teacherVisible(teacher.full_name, config?.enabled)) throw new Error('Преподаватель исключён из AI-генератора.')
  if (input.cycleId) {
    const { data: cycle, error } = await db.from('cycles').select('id').eq('id', input.cycleId).eq('status', 'active').maybeSingle()
    if (error || !cycle) throw new Error('Активный цикл недоступен. Обновите страницу.')
  }
  // Только закрытые циклы. Утверждение темы не выдаём за факт защиты.
  const { data: closed, error: closedError } = await db.from('cycles').select('id').eq('status', 'closed').limit(501)
  if (closedError) throw new Error('Не удалось прочитать прошлые циклы. Генерация остановлена.')
  if ((closed?.length ?? 0) > 500) throw new Error('История слишком большая: требуется постраничная загрузка циклов.')
  let history: HistoryTopic[] = []
  if (closed?.length) {
    const { data, error } = await db.from('topics').select('id, title, cycle_id').eq('supervisor_id', teacher.id).in('cycle_id', closed.map(c => c.id)).order('created_at', { ascending: false }).limit(501)
    if (error) throw new Error('Не удалось прочитать историю тем. Генерация остановлена.')
    if ((data?.length ?? 0) > 500) throw new Error('История превышает 500 тем. Нужна постраничная загрузка.')
    history = data ?? []
  }
  const { data: archived, error: archiveError } = await db.from('ai_topic_history').select('id, title, specialty, profile').eq('teacher_id', teacher.id).order('year', { ascending: false, nullsFirst: false }).order('created_at', { ascending: false }).limit(501)
  if (archiveError && !optionalTableMissing(archiveError)) throw new Error('Не удалось прочитать AI-архив. Проверьте соединение и права доступа.')
  if ((archived?.length ?? 0) > 500) throw new Error('История архива превышает 500 тем.')
  const extra = (archived ?? []).filter(t => !t.specialty || t.specialty.toLocaleLowerCase('ru') === input.specialty.toLocaleLowerCase('ru')).map(t => ({ id: `archive:${t.id}`, title: t.title, cycle_id: 'archive' }))
  // Все названия архива участвуют в проверке повторов; для контекста фильтруем специальность.
  const duplicateHistory = [...history.map(t => t.title), ...(archived ?? []).map(t => t.title)]
  history = [...extra, ...history]
  let catalogue: string[] = []
  if (input.cycleId) {
    const { data, error } = await db.from('topics').select('title').eq('cycle_id', input.cycleId).limit(501)
    if (error) throw new Error('Не удалось прочитать каталог текущего цикла.')
    if ((data?.length ?? 0) > 500) throw new Error('Каталог превышает 500 тем. Нужна постраничная загрузка.')
    catalogue = (data ?? []).map(t => t.title)
  }
  return { ...auth, teacher, history, catalogue, duplicateHistory, archiveWarning: optionalTableMissing(archiveError) || optionalTableMissing(configError) ? 'Отдельный AI-архив ещё не подключён. Используются доступные темы закрытых циклов; при их отсутствии — специальность.' : '' }
}
export async function suggestTopics(value: unknown) {
  try {
    const input = validateRequest(value)
    const ctx = await contextFor(input)
    const selected = input.historyIds === undefined ? selectHistory(ctx.history, `${input.specialty} ${input.profile} ${input.direction}`) : ctx.history.filter(t => input.historyIds?.includes(t.id))
    if (input.historyIds?.some(id => !ctx.history.some(t => t.id === id))) throw new Error('История изменилась или недоступна. Обновите список перед генерацией.')
    if (busy) return { ok: false as const, error: 'Модель занята другим запросом. Повторите позже.' }
    busy = true
    try {
      const generated = await generateTopics(input.direction || 'Предложить темы по выбранной специальности и профилю', fetch, {
        specialty: input.specialty, profile: input.profile, history: selected.map(t => t.title.slice(0, 100)),
      })
      const allTitles = [...ctx.duplicateHistory, ...ctx.catalogue]
      if (generated.topics.some(t => exactDuplicate(t.title, allTitles))) throw new Error('Модель повторила существующую тему. Повторите генерацию.')
      return { ok: true as const, ...generated, topics: generated.topics.map(t => ({ ...t, warnings: similarTitles(t.title, [...allTitles, ...generated.topics.filter(x => x !== t).map(x => x.title)]) })),
        basis: { ...input, teacherName: ctx.teacher.full_name ?? 'Руководитель' }, history: selected, historyTotal: ctx.history.length,
        archiveWarning: ctx.archiveWarning, mode: selected.length ? 'history' as const : 'specialty' as const }
    } finally { busy = false }
  } catch (e) { return { ok: false as const, error: failure(e) } }
}
export async function saveSuggestedTopic(request: unknown, value: unknown, acknowledgeSimilarity: boolean) {
  try {
    const input = validateRequest(request)
    const topic = validateEditedTopic(value)
    const ctx = await contextFor(input)
    if (ctx.role !== 'supervisor' || ctx.user.id !== ctx.teacher.id) throw new Error('Сохранение доступно только самому руководителю, как в существующем каталоге.')
    if (!input.cycleId) throw new Error('Выберите активный цикл для сохранения.')
    const titles = [...ctx.duplicateHistory, ...ctx.catalogue]
    if (exactDuplicate(topic.title, titles)) throw new Error('Тема с таким названием уже существует в истории или каталоге.')
    const warnings = similarTitles(topic.title, titles)
    if (warnings.length && acknowledgeSimilarity !== true) return { ok: false as const, error: 'Тема похожа на существующие. Проверьте совпадения и подтвердите сохранение.', warnings }
    const result = await createTopic({ cycle_id: input.cycleId, supervisor_id: ctx.user.id, title: topic.title,
      description: `Специальность: ${input.specialty}\nПрофиль: ${input.profile || 'не указан'}\nЦель: ${topic.goal}\nРезультат: ${topic.result}`, source: 'new' })
    if (!result.success) return { ok: false as const, error: result.error ?? 'Не удалось сохранить тему.' }
    return { ok: true as const }
  } catch (e) { return { ok: false as const, error: failure(e) } }
}

export async function previewTeacherHistory(value: unknown) {
 try {
  const input = validateRequest(value); const ctx = await contextFor(input)
  const selected = selectHistory(ctx.history, `${input.specialty} ${input.profile} ${input.direction}`)
  return { ok: true as const, history: ctx.history, warning: ctx.archiveWarning, suggestedIds: selected.map(t => t.id) }
 } catch(e) { return { ok: false as const, error: failure(e) } }
}
