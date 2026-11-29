'use client'

import Link from 'next/link'
import { useEffect, useState, useTransition } from 'react'
import { loadAiOptions, suggestTopics, saveSuggestedTopic, previewTeacherHistory } from './actions'
import type { Topic } from '@/lib/local-ai/topics'

type Result = Awaited<ReturnType<typeof suggestTopics>>
type Options = Extract<Awaited<ReturnType<typeof loadAiOptions>>, { ok: true }>

function TopicCard({ topic, warnings, canSave, onSave }: { topic: Topic; warnings: string[]; canSave: boolean; onSave: (t: Topic, confirmed: boolean) => ReturnType<typeof saveSuggestedTopic> }) {
  const [edited, setEdited] = useState(topic)
  const [confirmed, setConfirmed] = useState(false)
  const [saved, setSaved] = useState(false)
  const [message, setMessage] = useState('')
  const [matches, setMatches] = useState(warnings)
  const [pending, startTransition] = useTransition()
  return <form className="space-y-3 rounded border p-4" onSubmit={e => {
    e.preventDefault()
    startTransition(async () => {
      try {
        const result = await onSave(edited, confirmed)
        if (result.ok) { setSaved(true); setMessage('Тема добавлена в каталог. Откройте «Мои темы».') }
        else { setMessage(result.error); if ('warnings' in result && result.warnings) setMatches(result.warnings) }
      } catch { setMessage('Связь прервалась. Перед повторным сохранением проверьте каталог.') }
    })
  }}>
    {(['title', 'goal', 'result'] as const).map(key => <label key={key} className="block space-y-1">
      <span>{({ title: 'Название', goal: 'Цель', result: 'Программный результат' })[key]}</span>
      <textarea className="w-full rounded border bg-background p-2" rows={key === 'title' ? 2 : 3} required
        maxLength={key === 'title' ? 300 : 700} value={edited[key]} disabled={saved || pending}
        onChange={e => { setEdited({ ...edited, [key]: e.target.value }); setConfirmed(false); setMessage('') }} />
    </label>)}
    <p><strong>Почему подходит:</strong> {topic.rationale}</p>
    {matches.length > 0 && <div className="space-y-2 border-l-2 pl-3"><p>Лексически похожие темы (это не доказательство смыслового повтора):</p><ul className="list-disc pl-5">{matches.map(t => <li key={t}>{t}</li>)}</ul></div>}
    {canSave && !saved && <>
      <label className="flex gap-2"><input type="checkbox" checked={confirmed} onChange={e => setConfirmed(e.target.checked)} disabled={pending} />Я проверил(а) новизну и возможные совпадения</label>
      <button className="rounded bg-primary px-4 py-2 text-primary-foreground disabled:opacity-50" disabled={pending}>{pending ? 'Сохраняем…' : 'Добавить в мои темы'}</button>
    </>}
    {!canSave && <p>Сохранить тему должен сам руководитель в активном цикле. Предложение можно передать ему для проверки.</p>}
    <p role="status">{message}</p>
  </form>
}

export default function AiTopicsPage() {
  const [options, setOptions] = useState<Options | null>(null)
  const [loadError, setLoadError] = useState('')
  const [teacherId, setTeacherId] = useState('')
  const [cycleId, setCycleId] = useState('')
  const [specialty, setSpecialty] = useState('09.03.01 Информатика и вычислительная техника')
  const [profile, setProfile] = useState('')
  const [direction, setDirection] = useState('')
  const [result, setResult] = useState<Result | null>(null)
  const [pending, startTransition] = useTransition()
  const [preview, setPreview] = useState<Extract<Awaited<ReturnType<typeof previewTeacherHistory>>, { ok: true }> | null>(null)
  const [historyIds, setHistoryIds] = useState<string[]>([])
  const [previewMessage, setPreviewMessage] = useState('')
  const [previewBusy, setPreviewBusy] = useState(false)
  useEffect(() => {
    let cancelled = false
    loadAiOptions().then(r => {
      if (cancelled) return
      if (!r.ok) { setLoadError(r.error); return }
      setOptions(r); setTeacherId(r.teachers[0]?.id ?? ''); if (r.teachers[0]?.specialty) setSpecialty(r.teachers[0].specialty); setProfile(r.teachers[0]?.profile ?? ''); setCycleId(r.cycles[0]?.id ?? '')
    }).catch(() => { if (!cancelled) setLoadError('Не удалось загрузить форму. Обновите страницу.') })
    return () => { cancelled = true }
  }, [])
  return <main className="mx-auto max-w-3xl space-y-6 p-6">
    <h1 className="text-3xl font-semibold">Помощник по темам ВКР</h1>
    <p>AI учитывает отдельный архив и темы выбранного преподавателя из закрытых учебных циклов. Если доступной истории нет, предлагает темы по специальности. Прошлые записи не означают подтверждённую защиту.</p>
    {loadError && <p role="alert">{loadError}</p>}
    {!options && !loadError && <p role="status">Загружаем преподавателей и циклы…</p>}
    {options?.warning && <p role="status">{options.warning}</p>}
    {options && <form className="space-y-4" onSubmit={e => {
      e.preventDefault(); if (pending || previewBusy) return; setResult(null)
      startTransition(async () => {
        try { setResult(await suggestTopics({ teacherId, cycleId, specialty, profile, direction, historyIds: preview ? historyIds : undefined })) }
        catch { setResult({ ok: false, error: 'Связь прервалась. Обновите страницу и повторите запрос.' }) }
      })
    }}>
      <fieldset disabled={pending || previewBusy} className="space-y-4">
        <label className="block">Преподаватель<select required className="mt-1 block w-full rounded border bg-background p-2" value={teacherId} onChange={e => { const t = options.teachers.find(t => t.id === e.target.value); setTeacherId(e.target.value); if (t?.specialty) setSpecialty(t.specialty); setProfile(t?.profile ?? ''); setPreview(null); setPreviewMessage('') }}>
          {!options.teachers.length && <option value="">Нет доступных активных преподавателей</option>}
          {options.teachers.map(t => <option key={t.id} value={t.id}>{t.full_name || 'Без имени'}</option>)}
        </select></label>
        <label className="block">Учебный цикл<select className="mt-1 block w-full rounded border bg-background p-2" value={cycleId} onChange={e => { setCycleId(e.target.value); setPreview(null) }}>
          <option value="">Только генерация, без сохранения</option>{options.cycles.map(c => <option key={c.id} value={c.id}>{c.name}</option>)}
        </select></label>
        <label className="block">Специальность<input className="mt-1 block w-full rounded border bg-background p-2" value={specialty} minLength={5} maxLength={120} required onChange={e => { setSpecialty(e.target.value); setPreview(null) }} /></label>
        <label className="block">Профиль (необязательно)<input className="mt-1 block w-full rounded border bg-background p-2" value={profile} maxLength={120} onChange={e => { setProfile(e.target.value); setPreview(null) }} placeholder="Например: программное обеспечение вычислительных систем" /></label>
        <label className="block">Пожелания (необязательно)<textarea className="mt-1 block w-full rounded border bg-background p-2" value={direction} maxLength={300} rows={3} onChange={e => { setDirection(e.target.value); setPreview(null) }} placeholder="Интересы студента, ограничения, желаемый результат" /></label>
        <button type="button" className="rounded border px-4 py-2" disabled={!teacherId || specialty.trim().length < 5} onClick={async () => {
          setPreviewBusy(true); setPreviewMessage('')
          try { const r = await previewTeacherHistory({ teacherId, cycleId, specialty, profile, direction }); if (r.ok) { setPreview(r); setHistoryIds(r.suggestedIds); setPreviewMessage(r.warning) } else { setPreview(null); setPreviewMessage(r.error) } }
          catch { setPreviewMessage('Не удалось загрузить историю.') } finally { setPreviewBusy(false) }
        }}>Посмотреть и выбрать прошлые темы</button>
        {preview && <div className="max-h-64 space-y-2 overflow-auto rounded border p-3"><p>Выберите до пяти тем. Сняв все отметки, можно генерировать только по специальности.</p>
          {!preview.history.length && <p>Доступных прошлых тем нет.</p>}
          {preview.history.map(t => <label key={t.id} className="flex gap-2"><input type="checkbox" checked={historyIds.includes(t.id)} disabled={!historyIds.includes(t.id) && historyIds.length >= 5} onChange={e => setHistoryIds(e.target.checked ? [...historyIds, t.id] : historyIds.filter(id => id !== t.id))} />{t.title}</label>)}
        </div>}
        <button disabled={!teacherId} className="rounded bg-primary px-5 py-3 text-primary-foreground disabled:opacity-50">{pending ? 'Генерируем…' : 'Предложить три темы'}</button>
      </fieldset>
      {previewBusy && <p role="status">Загружаем историю…</p>}{previewMessage && <p role="alert">{previewMessage}</p>}
      {pending && <p role="status">Загружаем историю и ожидаем модель. Запрос может занять до трёх минут.</p>}
    </form>}
    <div aria-live="polite" className="space-y-4">
      {result && !result.ok && <p role="alert">{result.error}</p>}
      {result?.ok && <>
        {result.archiveWarning && <p role="status">{result.archiveWarning}</p>}
        <p><strong>{result.basis.teacherName}</strong> · {result.basis.specialty}{result.basis.profile && ` · ${result.basis.profile}`}</p>
        <p>{result.mode === 'history' ? `Использована история: ${result.history.length} из ${result.historyTotal} доступных тем прошлых циклов.` : 'История не использована: нет доступных тем либо все темы сняты с выбора. Предложения сформированы по специальности.'}</p>
        {result.history.length > 0 && <details><summary className="cursor-pointer underline">Какие прошлые темы учтены</summary><ul className="list-disc pl-5">{result.history.map(t => <li key={t.id}>{t.title}</li>)}</ul><p>Сначала отбираются названия с совпадениями слов профиля и пожеланий, затем более свежие записи. История не размечена по специальностям — проверьте её соответствие выбранному профилю.</p></details>}
        {result.topics.map((topic, i) => <TopicCard key={`${result.latencyMs}-${i}`} topic={topic} warnings={topic.warnings} canSave={Boolean(options?.canSave && result.basis.cycleId)} onSave={(edited, confirmed) => saveSuggestedTopic(result.basis, edited, confirmed)} />)}
        <p className="text-sm">Модель: {result.model}; промпт: {result.promptVersion}; время: {(result.latencyMs / 1000).toFixed(1)} с.</p>
        <p>Формат и точные повторы проверяются программно. Смысловую новизну и выполнимость проверяет руководитель. Изменение формы не меняет уже полученные предложения — для них сохранены исходные параметры.</p>
        {!options?.canSave && <p>Сохранение недоступно: вы вошли заместителем. Темы вносит сам руководитель.</p>}
        {options?.canSave && !result.basis.cycleId && <p>Сохранение недоступно: не выбран активный цикл.</p>}
      </>}
    </div>
    <p><Link href="/supervisor/ai-history" className="underline">Преподаватели и архив прошлых тем</Link></p>
    <Link href="/supervisor/topics" className="underline">Перейти в «Мои темы»</Link>
  </main>
}
