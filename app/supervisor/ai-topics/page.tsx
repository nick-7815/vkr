'use client'

import Link from 'next/link'
import { useEffect, useState, useTransition } from 'react'
import { Archive, History, Plus, Sparkles } from 'lucide-react'
import NoticeToast, { type Notice } from '@/components/notice-toast'
import { LoadingFrame } from '@/components/journal/loading-frame'
import { loadAiOptions, suggestTopics, saveSuggestedTopic, previewTeacherHistory } from './actions'
import type { Topic } from '@/lib/local-ai/topics'

type Result = Awaited<ReturnType<typeof suggestTopics>>
type Options = Extract<Awaited<ReturnType<typeof loadAiOptions>>, { ok: true }>

function Corners() {
  const base = 'absolute w-4 h-4 border-[#B08D46] pointer-events-none'
  return (
    <>
      <span className={`${base} top-1 left-1 border-t border-l`} />
      <span className={`${base} top-1 right-1 border-t border-r`} />
      <span className={`${base} bottom-1 left-1 border-b border-l`} />
      <span className={`${base} bottom-1 right-1 border-b border-r`} />
    </>
  )
}

/* ── Латунная рамка карточки ── */
function BrassCard({ children, className = '' }: { children: React.ReactNode; className?: string }) {
  return (
    <div className={`relative border border-[#B08D46]/50 bg-card p-1.5 shadow-[0_1px_2px_rgba(43,33,24,0.06),0_18px_44px_-22px_rgba(43,33,24,0.3)] ${className}`}>
      <Corners />
      <div className="border border-border px-6 py-5">{children}</div>
    </div>
  )
}

const FIELD = 'w-full text-sm border border-[#B08D46]/60 bg-card px-3 py-2'
const LABEL = 'block font-display text-[10px] uppercase tracking-[0.18em] text-muted-foreground'

function TopicCard({ index, topic, warnings, canSave, onSave, say }: {
  index: number
  topic: Topic
  warnings: string[]
  canSave: boolean
  onSave: (t: Topic, confirmed: boolean) => ReturnType<typeof saveSuggestedTopic>
  say: (ok: boolean, text: string) => void
}) {
  const [edited, setEdited] = useState(topic)
  const [confirmed, setConfirmed] = useState(false)
  const [saved, setSaved] = useState(false)
  const [matches, setMatches] = useState(warnings)
  const [pending, startTransition] = useTransition()
  return (
    <BrassCard>
      <div className="flex items-center justify-between gap-3">
        <p className="font-display text-[11px] uppercase tracking-[0.2em] text-[#8C2F1B]">Предложеніе № {index + 1}</p>
        {saved && (
          <span className="px-2 py-0.5 text-[10px] font-display uppercase tracking-[0.12em] border border-[#4A6B3A]/50 text-[#3E5A30] bg-[#4A6B3A]/10">
            вписано въ каталогъ
          </span>
        )}
      </div>
      <form className="mt-3 space-y-4" onSubmit={e => {
        e.preventDefault()
        startTransition(async () => {
          try {
            const result = await onSave(edited, confirmed)
            if (result.ok) { setSaved(true); say(true, 'Тема вписана въ каталогъ — откройте «Мои темы».') }
            else {
              say(false, result.error)
              if ('warnings' in result && result.warnings) setMatches(result.warnings)
            }
          } catch { say(false, 'Связь прервалась. Перед повторнымъ сохраненіемъ проверьте каталогъ.') }
        })
      }}>
        {(['title', 'goal', 'result'] as const).map(key => (
          <label key={key} className="block space-y-1.5">
            <span className={LABEL}>{({ title: 'Названіе', goal: 'Цѣль', result: 'Программный результатъ' })[key]}</span>
            <textarea className={`${FIELD} resize-y`} rows={key === 'title' ? 2 : 3} required
              maxLength={key === 'title' ? 300 : 700} value={edited[key]} disabled={saved || pending}
              onChange={e => { setEdited({ ...edited, [key]: e.target.value }); setConfirmed(false); }} />
          </label>
        ))}
        <div className="border-l-2 border-[#B08D46]/60 pl-3">
          <p className={LABEL}>почему подходитъ</p>
          <p className="font-quote italic text-sm text-foreground/80 mt-1">{topic.rationale}</p>
        </div>
        {matches.length > 0 && (
          <div className="border-l-2 border-[#8C2F1B]/60 pl-3 space-y-1">
            <p className={LABEL}>лексически похожие темы</p>
            <p className="text-xs text-muted-foreground">это не доказательство смыслового повтора</p>
            <ul className="list-disc pl-5 text-sm">{matches.map(t => <li key={t}>{t}</li>)}</ul>
          </div>
        )}
        {canSave && !saved && (
          <div className="flex flex-wrap items-center justify-between gap-3 border-t border-border pt-4">
            <label className="flex items-center gap-2 text-sm text-foreground/80">
              <input type="checkbox" className="accent-[#8C2F1B]" checked={confirmed} disabled={pending}
                onChange={e => setConfirmed(e.target.checked)} />
              Я проверил(а) новизну и возможные совпаденія
            </label>
            <button type="submit" disabled={pending || !confirmed}
              className="inline-flex items-center gap-2 h-8 px-3 font-display text-[10px] uppercase tracking-[0.18em] bg-[#8C2F1B] border border-[#6E2415] text-[#F3EDDF] transition-all duration-200 active:scale-[0.99] disabled:opacity-50">
              <Plus className="w-3.5 h-3.5" />
              {pending ? 'вписываемъ…' : 'вписать въ мои темы'}
            </button>
          </div>
        )}
        {!canSave && (
          <p className="font-quote italic text-sm text-muted-foreground border-t border-border pt-4">
            Сохранить тему долженъ самъ руководитель въ активномъ циклѣ — предложеніе можно передать ему для проверки.
          </p>
        )}
      </form>
    </BrassCard>
  )
}

export default function AiTopicsPage() {
  const [options, setOptions] = useState<Options | null>(null)
  const [loadError, setLoadError] = useState('')
  const [teacherId, setTeacherId] = useState('')
  const [cycleId, setCycleId] = useState('')
  const [specialty, setSpecialty] = useState('09.03.01 Информатика и вычислительная техника')
  const [profile, setProfile] = useState('')
  const [direction, setDirection] = useState('')
  const [result, setResult] = useState<Extract<Result, { ok: true }> | null>(null)
  const [pending, startTransition] = useTransition()
  const [preview, setPreview] = useState<Extract<Awaited<ReturnType<typeof previewTeacherHistory>>, { ok: true }> | null>(null)
  const [historyIds, setHistoryIds] = useState<string[]>([])
  const [previewBusy, setPreviewBusy] = useState(false)
  const [notice, setNotice] = useState<Notice>(null)
  const say = (ok: boolean, text: string) => setNotice({ type: ok ? 'ok' : 'err', text })

  useEffect(() => {
    let cancelled = false
    loadAiOptions().then(r => {
      if (cancelled) return
      if (!r.ok) { setLoadError(r.error); return }
      setOptions(r); setTeacherId(r.teachers[0]?.id ?? ''); if (r.teachers[0]?.specialty) setSpecialty(r.teachers[0].specialty); setProfile(r.teachers[0]?.profile ?? ''); setCycleId(r.cycles[0]?.id ?? '')
    }).catch(() => { if (!cancelled) setLoadError('Не удалось загрузить форму. Обновите страницу.') })
    return () => { cancelled = true }
  }, [])

  if (!options && !loadError) return <LoadingFrame>Загружаемъ преподавателей и циклы…</LoadingFrame>

  return (
    <div className="space-y-8">
      <NoticeToast notice={notice} onClose={() => setNotice(null)} />

      {/* ── Шапка ── */}
      <div className="animate-fade-up pt-1">
        <p className="font-display text-[10px] tracking-[0.36em] text-muted-foreground">РАЗДЕЛЪ IX · ИИ-ТЕМЫ</p>
        <h1 className="font-display text-3xl font-bold tracking-tight mt-2 [text-shadow:0_1px_0_rgba(255,255,255,0.6)]">
          Помощникъ по темамъ ВКР
        </h1>
        <p className="font-quote italic text-muted-foreground mt-2">
          ИИ учитываетъ отдельный архивъ и темы выбранного преподавателя изъ закрытыхъ учебныхъ цикловъ;
          если доступной истории нетъ — предлагаетъ темы по специальности. Прошлыя записи не означаютъ
          подтверждённую защиту.
        </p>
        {options?.warning && (
          <p className="font-quote italic text-sm text-[#8C6D1F] mt-3">{options.warning}</p>
        )}
      </div>

      {loadError && (
        <BrassCard>
          <p className="font-quote italic text-sm text-[#8C2F1B]">{loadError}</p>
        </BrassCard>
      )}
      {options && (
        <BrassCard className="animate-fade-up">
          <form className="space-y-5" onSubmit={e => {
            e.preventDefault(); if (pending || previewBusy) return; setResult(null)
            startTransition(async () => {
              try {
                const r = await suggestTopics({ teacherId, cycleId, specialty, profile, direction, historyIds: preview ? historyIds : undefined })
                if (r.ok) setResult(r)
                else say(false, r.error)
              } catch { say(false, 'Связь прервалась. Обновите страницу и повторите запросъ.') }
            })
          }}>
            <fieldset disabled={pending || previewBusy} className="space-y-4">
              <label className="block space-y-1.5">
                <span className={LABEL}>преподаватель</span>
                <select required className={FIELD} value={teacherId} onChange={e => {
                  const t = options.teachers.find(t => t.id === e.target.value); setTeacherId(e.target.value)
                  if (t?.specialty) setSpecialty(t.specialty); setProfile(t?.profile ?? ''); setPreview(null)
                }}>
                  {!options.teachers.length && <option value="">Нетъ доступныхъ активныхъ преподавателей</option>}
                  {options.teachers.map(t => <option key={t.id} value={t.id}>{t.full_name || 'Безъ имени'}</option>)}
                </select>
              </label>
              <label className="block space-y-1.5">
                <span className={LABEL}>учебный циклъ</span>
                <select className={FIELD} value={cycleId} onChange={e => { setCycleId(e.target.value); setPreview(null) }}>
                  <option value="">Только генерация, безъ сохраненія</option>
                  {options.cycles.map(c => <option key={c.id} value={c.id}>{c.name}</option>)}
                </select>
              </label>
              <label className="block space-y-1.5">
                <span className={LABEL}>специальность</span>
                <input className={FIELD} value={specialty} minLength={5} maxLength={120} required
                  onChange={e => { setSpecialty(e.target.value); setPreview(null) }} />
              </label>
              <label className="block space-y-1.5">
                <span className={LABEL}>профиль (необязательно)</span>
                <input className={FIELD} value={profile} maxLength={120}
                  onChange={e => { setProfile(e.target.value); setPreview(null) }}
                  placeholder="Напримеръ: программное обеспечение вычислительныхъ системъ" />
              </label>
              <label className="block space-y-1.5">
                <span className={LABEL}>пожеланія (необязательно)</span>
                <textarea className={`${FIELD} resize-y`} value={direction} maxLength={300} rows={3}
                  onChange={e => { setDirection(e.target.value); setPreview(null) }}
                  placeholder="Интересы студента, ограниченія, желаемый результатъ" />
              </label>

              <div className="flex flex-wrap items-center gap-3 border-t border-border pt-4">
                <button type="button"
                  className="inline-flex items-center gap-2 h-8 px-3 font-display text-[10px] uppercase tracking-[0.18em] bg-card border border-[#B08D46]/60 text-foreground hover:border-[#8C2F1B] hover:text-[#8C2F1B] transition-all duration-200 active:scale-[0.99] disabled:opacity-50"
                  disabled={!teacherId || specialty.trim().length < 5}
                  onClick={async () => {
                    setPreviewBusy(true)
                    try {
                      const r = await previewTeacherHistory({ teacherId, cycleId, specialty, profile, direction })
                      if (r.ok) { setPreview(r); setHistoryIds(r.suggestedIds) } else { setPreview(null); say(false, r.error) }
                    } catch { say(false, 'Не удалось загрузить историю.') }
                    finally { setPreviewBusy(false) }
                  }}>
                  <History className="w-3.5 h-3.5" />
                  {previewBusy ? 'загружаемъ историю…' : 'посмотрѣть и выбрать прошлые темы'}
                </button>
                <button type="submit" disabled={!teacherId}
                  className="inline-flex items-center gap-2 h-8 px-3 font-display text-[10px] uppercase tracking-[0.18em] bg-[#8C2F1B] border border-[#6E2415] text-[#F3EDDF] transition-all duration-200 active:scale-[0.99] disabled:opacity-50">
                  <Sparkles className="w-3.5 h-3.5" />
                  {pending ? 'генерируемъ…' : 'предложить три темы'}
                </button>
              </div>

              {preview && (
                <div className="max-h-64 space-y-2 overflow-auto border border-[#B08D46]/40 bg-background px-4 py-3">
                  <p className="text-xs text-muted-foreground">
                    Выберите до пяти темъ. Снявъ всѣ отметки, можно генерировать только по специальности.
                  </p>
                  {!preview.history.length && <p className="font-quote italic text-sm">Доступныхъ прошлыхъ темъ нетъ.</p>}
                  {preview.history.map(t => (
                    <label key={t.id} className="flex items-center gap-2 text-sm">
                      <input type="checkbox" className="accent-[#8C2F1B]" checked={historyIds.includes(t.id)}
                        disabled={!historyIds.includes(t.id) && historyIds.length >= 5}
                        onChange={e => setHistoryIds(e.target.checked ? [...historyIds, t.id] : historyIds.filter(id => id !== t.id))} />
                      {t.title}
                    </label>
                  ))}
                </div>
              )}
            </fieldset>
            {pending && (
              <p className="font-quote italic text-sm text-muted-foreground animate-pulse">
                Загружаемъ историю и ожидаемъ модель — запросъ можетъ занять до трёхъ минутъ.
              </p>
            )}
          </form>
        </BrassCard>
      )}

      {/* ── Результатъ ── */}
      {result && (
        <div className="space-y-5">
          <BrassCard className="animate-fade-up">
            <p className="font-display text-[11px] uppercase tracking-[0.2em] text-[#8C2F1B]">Основаніе генерации</p>
            <p className="mt-2 text-sm">
              <strong>{result.basis.teacherName}</strong> · {result.basis.specialty}
              {result.basis.profile && ` · ${result.basis.profile}`}
            </p>
            <p className="font-quote italic text-sm text-foreground/80 mt-2">
              {result.mode === 'history'
                ? `Использована история: ${result.history.length} изъ ${result.historyTotal} доступныхъ темъ прошлыхъ цикловъ.`
                : 'История не использована: нетъ доступныхъ темъ либо всѣ темы сняты съ выбора — предложенія сформированы по специальности.'}
            </p>
            {result.history.length > 0 && (
              <details className="mt-3">
                <summary className="cursor-pointer font-display text-[10px] uppercase tracking-[0.18em] text-[#8C6D1F] hover:text-[#8C2F1B]">
                  какие прошлые темы учтены
                </summary>
                <ul className="list-disc pl-5 text-sm mt-2">{result.history.map(t => <li key={t.id}>{t.title}</li>)}</ul>
                <p className="text-xs text-muted-foreground mt-2">
                  Сначала отбираются названія съ совпаденіями словъ профиля и пожеланій, затемъ более свежіе записи.
                  История не размечена по специальностямъ — проверьте её соответствіе выбранному профилю.
                </p>
              </details>
            )}
            {result.archiveWarning && <p className="font-quote italic text-sm text-[#8C6D1F] mt-3">{result.archiveWarning}</p>}
            <p className="font-display text-[10px] uppercase tracking-[0.14em] text-muted-foreground border-t border-border mt-4 pt-3">
              модель: {result.model} · промптъ: {result.promptVersion} · время: {(result.latencyMs / 1000).toFixed(1)} с.
            </p>
            <p className="text-xs text-muted-foreground mt-2">
              Форматъ и точные повторы проверяются программно; смысловую новизну и выполнимость проверяетъ руководитель.
              Измененіе формы не меняетъ уже полученныя предложенія — для нихъ сохранены исходные параметры.
            </p>
            {!options?.canSave && (
              <p className="font-quote italic text-sm text-muted-foreground mt-2">
                Сохраненіе недоступно: вы вошли заместителемъ — темы вноситъ самъ руководитель.
              </p>
            )}
            {options?.canSave && !result.basis.cycleId && (
              <p className="font-quote italic text-sm text-muted-foreground mt-2">
                Сохраненіе недоступно: не выбранъ активный циклъ.
              </p>
            )}
          </BrassCard>

          {result.topics.map((topic, i) => (
            <TopicCard key={`${result.latencyMs}-${i}`} index={i} topic={topic} warnings={topic.warnings}
              canSave={Boolean(options?.canSave && result.basis.cycleId)}
              onSave={(edited, confirmed) => saveSuggestedTopic(result.basis, edited, confirmed)} say={say} />
          ))}
        </div>
      )}

      {/* ── Переходы ── */}
      <div className="flex flex-wrap gap-3 animate-fade-up">
        <Link href="/supervisor/ai-history"
          className="inline-flex items-center gap-2 h-8 px-3 font-display text-[10px] uppercase tracking-[0.18em] bg-card border border-[#B08D46]/60 text-foreground hover:border-[#8C2F1B] hover:text-[#8C2F1B] transition-all duration-200">
          <Archive className="w-3.5 h-3.5" />
          преподаватели и архивъ прошлыхъ темъ
        </Link>
        <Link href="/supervisor/topics"
          className="inline-flex items-center gap-2 h-8 px-3 font-display text-[10px] uppercase tracking-[0.18em] bg-card border border-[#B08D46]/60 text-foreground hover:border-[#8C2F1B] hover:text-[#8C2F1B] transition-all duration-200">
          перейти въ «Мои темы»
        </Link>
      </div>
    </div>
  )
}
