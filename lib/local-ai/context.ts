import type { Topic } from './topics'

export type TopicRequest = { teacherId: string; cycleId: string; specialty: string; profile: string; direction: string; historyIds?: string[] }
export type HistoryTopic = { id: string; title: string; cycle_id: string }
export function validateRequest(value: unknown): TopicRequest {
  if (!value || typeof value !== 'object') throw new Error('Проверьте параметры генерации.')
  const v = value as Record<string, unknown>
  const text = (key: string, min: number, max: number) => {
    if (typeof v[key] !== 'string' || v[key].trim().length < min || v[key].trim().length > max) throw new Error('Проверьте специальность, профиль и пожелания: превышена длина или не заполнено обязательное поле.')
    return v[key].trim()
  }
  if (v.historyIds !== undefined && (!Array.isArray(v.historyIds) || v.historyIds.length > 5 || v.historyIds.some(id => typeof id !== 'string' || id.length > 100))) throw new Error('Проверьте выбор истории: не более пяти тем.')
  return { historyIds: v.historyIds as string[] | undefined, teacherId: text('teacherId', 1, 100), cycleId: text('cycleId', 0, 100), specialty: text('specialty', 5, 120), profile: text('profile', 0, 120), direction: text('direction', 0, 300) }
}
export function normalizeTitle(title: string) {
  return title.normalize('NFKC').toLocaleLowerCase('ru').replace(/ё/g, 'е').replace(/[^\p{L}\p{N}]+/gu, ' ').trim()
}
export function exactDuplicate(title: string, titles: string[]) {
  const key = normalizeTitle(title)
  return titles.find(t => normalizeTitle(t) === key)
}
// Лексический скрининг, не проверка смысловой новизны.
export function similarTitles(title: string, titles: string[]) {
  const words = (t: string) => new Set(normalizeTitle(t).split(' ').filter(w => w.length > 3))
  const a = words(title)
  return titles.filter(t => {
    const b = words(t)
    const intersection = [...a].filter(w => b.has(w)).length
    return a.size > 0 && intersection / new Set([...a, ...b]).size >= 0.45
  }).slice(0, 3)
}
export function selectHistory(history: HistoryTopic[], focus: string) {
  const terms = normalizeTitle(focus).split(' ').filter(w => w.length > 3)
  return history.map((row, index) => ({ row, index, score: terms.filter(w => normalizeTitle(row.title).includes(w)).length }))
    .sort((a, b) => b.score - a.score || a.index - b.index).slice(0, 5).map(x => x.row)
}
export function validateEditedTopic(value: unknown): Topic {
  if (!value || typeof value !== 'object') throw new Error('Проверьте поля темы.')
  const v = value as Record<string, unknown>
  const field = (key: string, max: number) => {
    if (typeof v[key] !== 'string' || !v[key].trim() || v[key].trim().length > max) throw new Error('Заполните название (до 300), цель и результат (до 700 символов).')
    return v[key].trim()
  }
  return { title: field('title', 300), goal: field('goal', 700), result: field('result', 700), rationale: typeof v.rationale === 'string' ? v.rationale.slice(0, 300) : '' }
}

// Отсутствие необязательной таблицы отличается от отказа сети или RLS.
export function optionalTableMissing(error: { code?: string } | null | undefined) {
  return error?.code === 'PGRST205' || error?.code === '42P01'
}
export function teacherVisible(name: string | null, enabled?: boolean) {
  if (enabled !== undefined) return enabled
  const normalized = (name ?? '').trim().replace(/\s+/g, ' ').toLocaleLowerCase('ru')
  return !['леонтьев', 'поляков игорь николаевич'].includes(normalized)
}
