'use client'

/* ── Ревью кода студента: шагъ 5б (ИИ-проверка архива) ──
   Поверхъ «Моей работы» (шагъ 5а): версии архивовъ грузятся тамъ, здесь
   — ИИ-проверка версии, прогрессъ прогона и отчёты. Заключеніе ИИ —
   рекомендация: рѣшеніе и подтвержденіе принимаетъ руководитель.
   Данные страница читаетъ напрямую изъ Supabase (RLS), какъ «Моя работа»;
   мутация одна — startAiReview (долгое дѣйствіе, какъ генерація темъ). */

import { createClient } from '@/lib/supabase/client'
import NoticeToast, { type Notice } from '@/components/notice-toast'
import { LoadingFrame } from '@/components/journal/loading-frame'
import { useState, useEffect, useCallback } from 'react'
import Link from 'next/link'
import {
  Loader2, FileArchive, ChevronDown, ChevronUp, Sparkles, Stamp, X, BookUser,
} from 'lucide-react'
import { loadReviewLimits, startAiReview } from './actions'

type Win = { starts_on: string; ends_on: string }
type MyApp = {
  final_title: string | null
  topic: { title: string; supervisor: { full_name: string } | null } | null
}
type Sub = {
  id: string
  version: number
  file_name: string | null
  size_bytes: number | null
  note: string | null
  supervisor_comment: string | null
  confirmed: boolean
  confirmed_at: string | null
  created_at: string
  review_status: string
  review_text: string | null
  review_model: string | null
  reviewed_at: string | null
  ai_chunks_done: number
  ai_chunks_total: number
  ai_tokens: number
  ai_error: string | null
}

/* ── Декор ── */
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
      <div className="border border-border px-7 py-6">{children}</div>
    </div>
  )
}

/* ── Плавное раскрытие (как въ «Литературе» и «Моей работѣ») ── */
function Collapse({ open, children }: { open: boolean; children: React.ReactNode }) {
  const [render, setRender] = useState(open)
  const [expanded, setExpanded] = useState(open)

  useEffect(() => {
    if (open) {
      setRender(true)
      // двойной кадр: сначала рендер в свернутом виде, потом раскрытие
      const raf = requestAnimationFrame(() => {
        requestAnimationFrame(() => setExpanded(true))
      })
      return () => cancelAnimationFrame(raf)
    } else {
      setExpanded(false)
      const t = setTimeout(() => setRender(false), 500)
      return () => clearTimeout(t)
    }
  }, [open])

  if (!render) return null

  return (
    <div
      aria-hidden={!open}
      className={`grid transition-all duration-500 ease-out ${
        expanded ? 'grid-rows-[1fr] opacity-100' : 'grid-rows-[0fr] opacity-0'
      }`}
    >
      <div className="overflow-hidden min-h-0">{children}</div>
    </div>
  )
}

function localToday(): string {
  const n = new Date()
  return `${n.getFullYear()}-${String(n.getMonth() + 1).padStart(2, '0')}-${String(n.getDate()).padStart(2, '0')}`
}

const fmtDate = (d: string) =>
  new Date(d).toLocaleDateString('ru-RU', { day: 'numeric', month: 'short' })

const fmtStamp = (iso: string) =>
  new Date(iso).toLocaleString('ru-RU', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })

const fmtSize = (b: number | null) =>
  b == null ? '—' : b < 1048576 ? `${Math.round(b / 1024)} КБ` : `${(b / 1048576).toFixed(1)} МБ`

/* ── Статусъ ИИ-проверки версии ── */
const AI_STATUS: Record<string, { label: string; cls: string }> = {
  pending: { label: 'ждётъ ИИ', cls: 'border-[#B08D46]/50 text-[#8A6B2F] bg-[#B08D46]/10' },
  running: { label: 'проверяется', cls: 'border-[#8C2F1B]/40 text-[#8C2F1B] bg-[#8C2F1B]/10' },
  done: { label: 'ИИ готово', cls: 'border-[#4A6B3A]/50 text-[#3E5A30] bg-[#4A6B3A]/10' },
  failed: { label: 'ошибка ИИ', cls: 'border-[#8C2F1B]/50 text-[#8C2F1B] bg-[#8C2F1B]/10' },
}

/* ── Выборъ модели въ модалкѣ запуска (идентификаторы изъ доковъ GigaChat) ── */
const MODEL_LABELS: Record<string, string> = {
  'GigaChat-2-Pro': 'Pro',
  'GigaChat-2-Max': 'Max',
  'GigaChat-3-Ultra': 'Ultra',
}
const MODEL_HINTS: Record<string, string> = {
  'GigaChat-2-Pro': 'GigaChat-2-Pro — быстрее и дешевле, для лёгкихъ проверокъ',
  'GigaChat-2-Max': 'GigaChat-2-Max — качественнее, рекомендуемая для ревью кода',
  'GigaChat-3-Ultra': 'GigaChat-3-Ultra — самая мощная и самая дорогая по токенамъ',
}

export default function StudentCodeReviewPage() {
  const [loading, setLoading] = useState(true)
  const [busy, setBusy] = useState('')
  const [notice, setNotice] = useState<Notice>(null)
  const say = (ok: boolean, text: string) => setNotice({ type: ok ? 'ok' : 'err', text })

  const [cycle, setCycle] = useState<{ id: string; name: string } | null>(null)
  const [win, setWin] = useState<Win | null>(null)
  const [app, setApp] = useState<MyApp | null>(null)
  const [subs, setSubs] = useState<Sub[]>([])
  const [limits, setLimits] = useState<{ maxRuns: number; cooldownMs: number; models: { id: string; disabledUntil: string | null }[]; defaultModel: string } | null>(null)

  const [openId, setOpenId] = useState<string | null>(null)
  const [runTarget, setRunTarget] = useState<Sub | null>(null)
  const [runModel, setRunModel] = useState('')

  const loadAll = useCallback(async () => {
    const supabase = createClient()
    const { data: { user } } = await supabase.auth.getUser()
    if (!user) {
      setLoading(false)
      return
    }

    const { data: c } = await supabase
      .from('cycles')
      .select('id, name')
      .eq('status', 'active')
      .order('created_at', { ascending: false })
      .limit(1)
      .maybeSingle()
    setCycle(c)
    if (!c) {
      setLoading(false)
      return
    }

    const [w, a, s] = await Promise.all([
      supabase.from('regulation_windows').select('starts_on, ends_on').eq('cycle_id', c.id).eq('stage', 'code_review').limit(1).maybeSingle(),
      supabase
        .from('applications')
        .select('final_title, topic:topics(title, supervisor:profiles(full_name))')
        .eq('cycle_id', c.id)
        .eq('student_id', user.id)
        .in('status', ['approved', 'published'])
        .limit(1)
        .maybeSingle(),
      supabase
        .from('code_submissions')
        .select(`id, version, file_name, size_bytes, note, supervisor_comment, confirmed, confirmed_at, created_at,
                 review_status, review_text, review_model, reviewed_at,
                 ai_chunks_done, ai_chunks_total, ai_tokens, ai_error`)
        .eq('cycle_id', c.id)
        .eq('student_id', user.id)
        .order('version', { ascending: false }),
    ])

    setWin((w.data as Win | null) ?? null)
    setApp((a.data as unknown as MyApp | null) ?? null)
    setSubs((s.data as unknown as Sub[]) ?? [])
    setLoading(false)
  }, [])

  /* только версии — для опроса прогона */
  const refreshSubs = useCallback(async () => {
    const supabase = createClient()
    const { data: { user } } = await supabase.auth.getUser()
    if (!user || !cycle) return
    const { data: s } = await supabase
      .from('code_submissions')
      .select(`id, version, file_name, size_bytes, note, supervisor_comment, confirmed, confirmed_at, created_at,
               review_status, review_text, review_model, reviewed_at,
               ai_chunks_done, ai_chunks_total, ai_tokens, ai_error`)
      .eq('cycle_id', cycle.id)
      .eq('student_id', user.id)
      .order('version', { ascending: false })
    setSubs((s as unknown as Sub[] | null) ?? [])
  }, [cycle])

  useEffect(() => {
    loadAll()
    loadReviewLimits().then(setLimits).catch(() => setLimits({
      maxRuns: 6, cooldownMs: 5 * 60 * 1000,
      models: [
        { id: 'GigaChat-3-Ultra', disabledUntil: null },
        { id: 'GigaChat-2-Max', disabledUntil: null },
        { id: 'GigaChat-2-Pro', disabledUntil: null },
      ],
      defaultModel: 'GigaChat-3-Ultra',
    }))
  }, [loadAll])

  const today = localToday()
  const winOpen = !!win && win.starts_on <= today && win.ends_on >= today
  const late = !!win && win.ends_on < today

  const runningRow = subs.find((r) => r.review_status === 'running') ?? null
  const runningId = runningRow?.id ?? null
  const usedRuns = subs.filter((r) => r.review_status !== 'pending').length
  const tokensTotal = subs.reduce((sum, r) => sum + (r.ai_tokens || 0), 0)

  /* пауза между прогонами — по послѣднему завершенному ИИ-ревью */
  const finishedStamps = subs.filter((r) => r.reviewed_at).map((r) => new Date(r.reviewed_at!).getTime())
  const cooldownLeft = limits && finishedStamps.length > 0 && !runningId
    ? Math.max(0, Math.max(...finishedStamps) + limits.cooldownMs - Date.now())
    : 0

  /* опросъ: пока идётъ прогонъ — каждые 3 с; на паузѣ — разъ въ 30 с */
  const pollPeriod = runningId ? 3000 : cooldownLeft > 0 ? 30000 : 0
  useEffect(() => {
    if (!pollPeriod) return
    const t = setInterval(refreshSubs, pollPeriod)
    return () => clearInterval(t)
  }, [pollPeriod, refreshSubs])

  const blockedReason = !cycle
    ? ''
    : !winOpen
      ? late
        ? 'окно «Ревью кода» закрылось'
        : 'окно «Ревью кода» ещё не открылось'
      : runningId
        ? 'идётъ прогонъ'
        : limits && usedRuns >= limits.maxRuns
          ? `лимитъ исчерпанъ (${limits.maxRuns} ИИ-проверокъ за циклъ)`
          : cooldownLeft > 0
            ? `следующий прогонъ черезъ ${Math.ceil(cooldownLeft / 60000)} мин.`
            : ''

  const canRun = (s: Sub) =>
    !!cycle && winOpen && !!limits && usedRuns < limits.maxRuns &&
    cooldownLeft === 0 && !runningId && busy === '' &&
    s.review_status === 'pending' && !s.confirmed

  /* ── Запускъ ИИ-ревью: модалка → долгое дѣйствіе → отчётъ ── */
  const confirmRun = async () => {
    if (!runTarget) return
    const target = runTarget
    setBusy(`run-${target.id}`)
    setRunTarget(null)
    setOpenId(target.id)
    try {
      const res = await startAiReview(target.id, runModel || undefined)
      say(res.ok, res.message ?? (res.ok ? 'Готово' : 'Ошибка'))
    } catch {
      say(false, 'Связь прервалась. Прогонъ продолжится на сервере — обновите страницу черезъ минуту.')
    }
    await loadAll()
    setBusy('')
  }

  if (loading) {
    return <LoadingFrame>Открываю ревью кода...</LoadingFrame>
  }

  return (
    <div className="space-y-8">
      {/* ── Шапка ── */}
      <div className="animate-fade-up pt-1">
        <p className="font-display text-[10px] tracking-[0.36em] text-muted-foreground">
          РАЗДЕЛЪ V · РЕВЬЮ КОДА
        </p>
        <h1 className="font-display text-3xl font-bold tracking-tight mt-2 [text-shadow:0_1px_0_rgba(255,255,255,0.6)]">
          Ревью кода
        </h1>
        <p className="font-quote italic text-muted-foreground mt-2">
          ИИ проверяетъ загруженный архивъ: ошибки, уязвимости, обработку ошибокъ и чистоту кода.
          Заключеніе — рекомендация: рѣшеніе и подтвержденіе принимаетъ руководитель.
          Архивы загружаются въ разделе «Моя работа».
        </p>
      </div>

      <NoticeToast notice={notice} onClose={() => setNotice(null)} />

      {!cycle ? (
        <BrassCard className="animate-fade-up">
          <p className="font-quote italic text-muted-foreground py-6 text-center">
            Активного цикла нетъ — ревью появится после открытія цикла.
          </p>
        </BrassCard>
      ) : (
        <>
          {/* ── Карточка темы, окна и квоты ── */}
          <BrassCard className="animate-fade-up">
            <div className="flex flex-wrap items-center justify-between gap-4">
              <div>
                <p className="font-display text-[10px] uppercase tracking-[0.3em] text-muted-foreground">
                  Тема ВКР · циклъ «{cycle.name}»
                </p>
                <p className="font-display text-xl font-bold tracking-tight mt-1 [text-shadow:0_1px_0_rgba(255,255,255,0.6)]">
                  {app?.final_title || app?.topic?.title || '—'}
                </p>
                <p className="font-quote italic text-sm text-muted-foreground mt-1 flex items-center gap-1.5">
                  <BookUser className="w-3.5 h-3.5" />
                  руководитель: {app?.topic?.supervisor?.full_name ?? '—'}
                </p>
              </div>
              <div className="text-right">
                <p className="font-display text-[10px] uppercase tracking-[0.3em] text-muted-foreground">Окно «Ревью кода»</p>
                <p className="font-quote italic text-sm mt-1">
                  {win ? (
                    <>
                      {fmtDate(win.starts_on)} — {fmtDate(win.ends_on)}
                      {late && <span className="ml-2 text-[#8C2F1B] font-bold uppercase tracking-[0.12em] text-[10px] font-display">окно закрылось</span>}
                    </>
                  ) : (
                    <span className="italic text-muted-foreground">даты не заданы</span>
                  )}
                </p>
                <p className="font-display text-[10px] uppercase tracking-[0.3em] text-muted-foreground mt-3">
                  ИИ-проверки
                </p>
                <p className="font-quote italic text-sm mt-1">
                  {limits ? (
                    <>
                      использовано {usedRuns} изъ {limits.maxRuns}
                      {tokensTotal > 0 && ` · токеновъ: ${tokensTotal.toLocaleString('ru-RU')}`}
                    </>
                  ) : (
                    <span className="italic text-muted-foreground">—</span>
                  )}
                </p>
              </div>
            </div>
          </BrassCard>

          {/* ── Версии и ИИ-заключенія ── */}
          <BrassCard className="animate-fade-up">
            <div className="flex flex-wrap items-center justify-between gap-2 pb-3 border-b border-border">
              <p className="font-display text-[10px] uppercase tracking-[0.3em] text-muted-foreground">
                Версии архивовъ {subs.length > 0 && `· ${subs.length}`}
              </p>
              {blockedReason && (
                <p className="font-quote italic text-xs text-[#8C6D1F]">{blockedReason}</p>
              )}
            </div>
            {subs.length === 0 ? (
              <div className="py-8 text-center space-y-4">
                <p className="font-quote italic text-sm text-muted-foreground">
                  Архивовъ ещё нетъ — загрузите первую версию въ разделе «Моя работа».
                </p>
                <Link
                  href="/student/my-work"
                  className="inline-flex items-center gap-2 h-8 px-3 font-display text-[10px] uppercase tracking-[0.18em] bg-card border border-[#B08D46]/60 text-foreground hover:border-[#8C2F1B] hover:text-[#8C2F1B] transition-all duration-200"
                >
                  <FileArchive className="w-3.5 h-3.5" />
                  перейти въ «Мою работу»
                </Link>
              </div>
            ) : (
              <div className="mt-4 space-y-3">
                {subs.map((s) => {
                  const open = openId === s.id
                  const status = AI_STATUS[s.review_status] ?? { label: s.review_status, cls: 'border-border text-muted-foreground' }
                  const hasReport = (s.review_status === 'done' && !!s.review_text) || (s.review_status === 'failed' && !!s.ai_error) || !!s.supervisor_comment
                  const showProgress = s.review_status === 'running'
                  return (
                    <div key={s.id} className="border border-[#B08D46]/50 bg-background/40 px-5 py-4 animate-fade-up">
                      <div
                        tabIndex={0}
                        aria-expanded={open}
                        onClick={() => setOpenId(open ? null : s.id)}
                        onKeyDown={(e) => {
                          if (e.key === 'Enter' || e.key === ' ') {
                            e.preventDefault()
                            setOpenId(open ? null : s.id)
                          }
                        }}
                        className="flex flex-wrap items-center gap-2 cursor-pointer select-none group/ver"
                      >
                        <span className="font-display text-[10px] uppercase tracking-[0.18em] text-[#8C2F1B]">
                          Версія №{s.version}
                        </span>
                        <span className="text-xs text-muted-foreground font-quote italic flex items-center gap-1 transition-colors group-hover/ver:text-[#8C2F1B]">
                          <FileArchive className="w-3 h-3" />
                          {s.file_name ?? '—'} · {fmtSize(s.size_bytes)} · {fmtStamp(s.created_at)}
                        </span>
                        <span className={`px-2 py-0.5 text-[10px] font-display uppercase tracking-[0.12em] border ${status.cls}`}>
                          {status.label}
                        </span>
                        {s.confirmed && (
                          <span className="px-2 py-0.5 text-[10px] font-display uppercase tracking-[0.12em] border border-[#4A6B3A]/50 text-[#3E5A30] bg-[#4A6B3A]/10">
                            подтверждено руководителемъ
                          </span>
                        )}
                        <span className="flex items-center gap-2 ml-auto">
                          {s.review_status === 'pending' && !s.confirmed && (
                            <button
                              onClick={(e) => {
                                e.stopPropagation()
                                setRunTarget(s)
                                setRunModel(limits?.defaultModel ?? '')
                              }}
                              onKeyDown={(e) => e.stopPropagation()}
                              disabled={!canRun(s)}
                              title={canRun(s) ? 'Запустить ИИ-проверку этой версии' : blockedReason || 'ИИ-проверка недоступна'}
                              className="inline-flex items-center gap-1.5 h-7 px-2 font-display text-[10px] uppercase tracking-[0.18em] border border-[#B08D46]/60 bg-card text-foreground transition-all duration-200 hover:border-[#8C2F1B] hover:text-[#8C2F1B] disabled:opacity-40 disabled:cursor-not-allowed"
                            >
                              <Sparkles className="w-3.5 h-3.5" />
                              проверить ИИ
                            </button>
                          )}
                          {showProgress && (
                            <span className="inline-flex items-center gap-1.5 h-7 px-2 font-display text-[10px] uppercase tracking-[0.18em] text-[#8C2F1B]">
                              <Loader2 className="w-3.5 h-3.5 animate-spin" />
                              проверяемъ…
                            </span>
                          )}
                          {hasReport && (
                            <button
                              onClick={(e) => {
                                e.stopPropagation()
                                setOpenId(open ? null : s.id)
                              }}
                              onKeyDown={(e) => e.stopPropagation()}
                              className="p-1 text-muted-foreground hover:text-[#8C2F1B]"
                              title={open ? 'Свернуть' : 'Показать заключеніе'}
                            >
                              {open ? <ChevronUp className="w-4 h-4" /> : <ChevronDown className="w-4 h-4" />}
                            </button>
                          )}
                        </span>
                      </div>

                      {s.note && (
                        <p className="font-quote italic text-xs text-muted-foreground mt-2">
                          комментарийъ студента: {s.note}
                        </p>
                      )}

                      <Collapse open={open}>
                        <div className="mt-3 space-y-3">
                          {/* прогрессъ прогона */}
                          {showProgress && (
                            <div className="border border-[#B08D46]/50 bg-card px-4 py-3">
                              <p className="font-display text-[10px] uppercase tracking-[0.3em] text-[#8C2F1B] mb-2 flex items-center gap-1.5">
                                <Loader2 className="w-3.5 h-3.5 animate-spin" />
                                проверяется — часть {Math.max(1, s.ai_chunks_done)} изъ {s.ai_chunks_total || '…'}
                              </p>
                              <div className="h-1.5 w-full bg-[#B08D46]/25">
                                <div
                                  className="h-full bg-[#8C2F1B] transition-all duration-500"
                                  style={{ width: `${s.ai_chunks_total ? Math.round((s.ai_chunks_done / s.ai_chunks_total) * 100) : 8}%` }}
                                />
                              </div>
                              <p className="font-quote italic text-xs text-muted-foreground mt-2 animate-pulse">
                                запросы къ модели идутъ по частямъ; вкладку можно закрыть — прогонъ дойдётъ до конца.
                              </p>
                            </div>
                          )}

                          {/* заключеніе ИИ */}
                          {s.review_status === 'done' && s.review_text && (
                            <div className="border border-[#B08D46]/50 bg-card px-4 py-3">
                              <p className="font-display text-[10px] uppercase tracking-[0.3em] text-[#8A6B2F] mb-2 flex items-center gap-1.5">
                                <Sparkles className="w-3.5 h-3.5" />
                                Заключеніе ИИ
                                {s.reviewed_at ? ` · ${fmtStamp(s.reviewed_at)}` : ''}
                              </p>
                              <div className="text-sm whitespace-pre-line leading-relaxed max-h-[36rem] overflow-auto">
                                {s.review_text}
                              </div>
                              <p className="font-display text-[10px] uppercase tracking-[0.14em] text-muted-foreground border-t border-border mt-3 pt-2">
                                модель: {s.review_model ?? '—'}
                                {s.ai_tokens > 0 && ` · токеновъ: ${s.ai_tokens.toLocaleString('ru-RU')}`}
                              </p>
                              <p className="font-quote italic text-xs text-muted-foreground mt-1">
                                Исправили кодъ — загрузите новую версию въ «Моей работѣ»; ту же версию повторно проверить нельзя.
                              </p>
                            </div>
                          )}

                          {/* ошибка прогона */}
                          {s.review_status === 'failed' && (
                            <div className="border-l-2 border-[#8C2F1B]/60 pl-3">
                              <p className="font-display text-[10px] uppercase tracking-[0.3em] text-[#8C2F1B] mb-1">
                                ошибка прогона
                                {s.reviewed_at ? ` · ${fmtStamp(s.reviewed_at)}` : ''}
                              </p>
                              <p className="text-sm text-foreground/80">{s.ai_error || 'Прогонъ не удался.'}</p>
                              <p className="font-quote italic text-xs text-muted-foreground mt-1">
                                Токены за не удавшийся прогонъ списаны не полностью; повторите проверку на новой версии.
                              </p>
                            </div>
                          )}

                          {/* замечанія руководителя */}
                          {s.supervisor_comment && (
                            <div className="border border-[#4A6B3A]/50 bg-[#4A6B3A]/5 px-4 py-3">
                              <p className="font-display text-[10px] uppercase tracking-[0.3em] text-[#3E5A30] mb-2 flex items-center gap-1.5">
                                <Stamp className="w-3.5 h-3.5" />
                                Замечанія руководителя
                                {s.confirmed_at ? ` · ${fmtStamp(s.confirmed_at)}` : ''}
                              </p>
                              <p className="text-sm whitespace-pre-line leading-relaxed">{s.supervisor_comment}</p>
                            </div>
                          )}
                        </div>
                      </Collapse>
                    </div>
                  )
                })}
              </div>
            )}
          </BrassCard>
        </>
      )}

      {/* ── Модалка запуска ИИ-ревью (какъ подтверждение удаления) ── */}
      {runTarget && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-[#2B2118]/50 animate-fade-in"
          onClick={() => setRunTarget(null)}
        >
          <div
            role="dialog"
            aria-modal="true"
            className="relative w-full max-w-md border border-[#B08D46]/60 bg-card p-1.5 shadow-[0_1px_2px_rgba(43,33,24,0.06),0_30px_70px_-20px_rgba(43,33,24,0.5)] animate-fade-up"
            onClick={(e) => e.stopPropagation()}
          >
            <Corners />
            <div className="border border-border px-6 py-5">
              <div className="flex items-center justify-between pb-3 border-b border-border mb-4">
                <p className="text-[10px] uppercase tracking-[0.3em] text-muted-foreground">
                  ИИ-ревью версіи
                </p>
                <button
                  onClick={() => setRunTarget(null)}
                  title="Закрыть"
                  className="p-1.5 border border-border text-muted-foreground hover:text-[#8C2F1B] hover:border-[#8C2F1B]/50 transition-colors"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>

              <p className="font-quote text-sm text-foreground leading-relaxed">
                Запустить ИИ-ревью <b className="text-[#8C2F1B]">версіи №{runTarget.version}</b> — {runTarget.file_name ?? '—'} ({fmtSize(runTarget.size_bytes)})?
              </p>
              <p className="font-quote text-sm text-muted-foreground mt-2">
                Архивъ будетъ проверенъ по частямъ: ошибки, уязвимости, обработка ошибокъ, чистота кода.
                Токены расходуются изъ пакетовъ кафедры{limits ? `; осталось ИИ-проверокъ: ${limits.maxRuns - usedRuns} изъ ${limits.maxRuns}` : ''}.
              </p>

              {limits && limits.models.length > 0 && (
                <div className="mt-3">
                  <p className="font-display text-[10px] uppercase tracking-[0.18em] text-muted-foreground">
                    модель ИИ
                  </p>
                  <div className="flex flex-wrap gap-2 mt-1.5">
                    {limits.models.map((m) => {
                      const out = !!m.disabledUntil && new Date(m.disabledUntil).getTime() > Date.now()
                      const active = !out && (runModel || limits.defaultModel) === m.id
                      return (
                        <button
                          key={m.id}
                          type="button"
                          onClick={() => setRunModel(m.id)}
                          disabled={busy !== '' || out}
                          title={out
                            ? `${m.id} недоступна до ${fmtStamp(m.disabledUntil!)} — исчерпаны токены/лимитъ пакета, вернётся автоматически`
                            : (MODEL_HINTS[m.id] ?? m.id)}
                          className={`px-2.5 py-1 text-[10px] font-display uppercase tracking-[0.12em] border transition-all duration-200 disabled:cursor-not-allowed ${
                            active
                              ? 'border-[#8C2F1B] text-[#8C2F1B] bg-[#8C2F1B]/10'
                              : out
                                ? 'border-border/60 bg-card/40 text-muted-foreground/60 line-through'
                                : 'border-[#B08D46]/60 bg-card text-muted-foreground hover:border-[#8C2F1B]/50 hover:text-[#8C2F1B]'
                          }`}
                        >
                          {MODEL_LABELS[m.id] ?? m.id}
                        </button>
                      )
                    })}
                  </div>
                  <p className="font-quote italic text-xs text-muted-foreground mt-1.5">
                    расходъ токеновъ растётъ отъ Pro къ Ultra; модели дѣлятъ общіе пакеты кафедры —
                    кончатся токены у модели, она сама станет недоступной и вернётся черезъ ~30 мин.
                  </p>
                </div>
              )}

              <p className="font-quote italic text-xs text-[#8C2F1B]/80 mt-3">
                Вниманіе: одну версию проверяютъ одинъ разъ — за исправлениями грузится новая версия.
              </p>

              <div className="flex items-center justify-end gap-4 mt-5">
                <button
                  onClick={() => setRunTarget(null)}
                  className="text-xs font-quote italic text-muted-foreground hover:text-[#8C2F1B] transition-colors"
                >
                  отмѣнить
                </button>
                <button
                  onClick={confirmRun}
                  disabled={busy !== ''}
                  className="inline-flex items-center gap-1.5 border border-[#6E2415] bg-[#8C2F1B] text-[#F3EDDF] font-display text-[10px] uppercase tracking-[0.18em] px-5 py-2 transition-all duration-200 hover:bg-[#7A2715] active:scale-[0.99] disabled:opacity-40 disabled:cursor-not-allowed"
                >
                  {busy === `run-${runTarget.id}` ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Sparkles className="w-3.5 h-3.5" />}
                  запустить проверку
                </button>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  )
}
