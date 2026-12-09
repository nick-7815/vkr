'use client'

/* ── Шагъ 5б. ИИ-ревью кода: страница студента ──
   Архивы загружаются на «Моя работа» (шагъ 5а); здесь — ИИ-проверка
   версий, прогрессъ и отчёты. Замечанія руководителя показываются рядомъ:
   ИИ-заключеніе — рекомендация, рѣшаетъ наставникъ. */

import { useState, useEffect, useRef, useCallback } from 'react'
import {
  Loader2, FileCode, Sparkles, CheckCircle2, AlertCircle, ChevronDown, Clock,
  ShieldCheck, XCircle, ExternalLink, Coins,
} from 'lucide-react'
import { getReviewOverview, startAiReview, getReviewProgress } from './actions'

type Submission = {
  id: string
  version: number
  file_name: string | null
  size_bytes: number | null
  note: string | null
  confirmed: boolean
  created_at: string
  review_status: string
  review_text: string | null
  review_model: string | null
  reviewed_at: string | null
  ai_chunks_done: number
  ai_chunks_total: number
  ai_tokens: number
  ai_error: string | null
  supervisor_comment: string | null
}

type Overview = {
  hasCycle: boolean
  windowOpen: boolean
  maxRuns: number
  usedRuns: number
  remaining: number
  cooldownSecondsLeft: number
  activeId: string | null
  submissions: Submission[]
}

type RunState = {
  id: string
  version: number
  file_name: string | null
  review_status: string
  review_text: string | null
  review_model: string | null
  ai_chunks_done: number
  ai_chunks_total: number
  ai_tokens: number
  ai_error: string | null
  reviewed_at: string | null
}

const STATUS_LABELS: Record<string, string> = {
  pending: 'Ожидаетъ ИИ',
  running: 'Проверяется',
  done: 'ИИ готово',
  failed: 'Ошибка ИИ',
}

const STATUS_STYLES: Record<string, string> = {
  pending: 'bg-[#B08D46]/10 text-[#8A6B2F] border-[#B08D46]/40',
  running: 'bg-blue-500/10 text-blue-700 border-blue-500/40',
  done: 'bg-emerald-500/10 text-emerald-700 border-emerald-500/40',
  failed: 'bg-red-500/10 text-red-700 border-red-500/40',
}

/* ── Декоръ (какъ на «Моей работѣ») ── */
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

const fmtSize = (b: number | null) =>
  b == null ? '—' : b < 1024 * 1024 ? `${Math.max(1, Math.round(b / 1024))} КБ` : `${(b / 1024 / 1024).toFixed(1)} МБ`

const fmtStamp = (iso: string) =>
  new Date(iso).toLocaleString('ru-RU', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })

export default function StudentCodeReviewPage() {
  const [loading, setLoading] = useState(true)
  const [overview, setOverview] = useState<Overview | null>(null)
  const [notice, setNotice] = useState<{ type: 'ok' | 'err'; text: string } | null>(null)
  const [busyId, setBusyId] = useState<string | null>(null)
  const [active, setActive] = useState<RunState | null>(null)
  const [openId, setOpenId] = useState<string | null>(null)
  const pollRef = useRef<ReturnType<typeof setInterval> | null>(null)

  const stopPolling = useCallback(() => {
    if (pollRef.current) { clearInterval(pollRef.current); pollRef.current = null }
  }, [])

  const loadOverview = useCallback(async () => {
    const res = await getReviewOverview()
    if (res.ok) setOverview(res as unknown as Overview)
    setLoading(false)
    return res
  }, [])

  /* опросъ прогона каждые 3 секунды, пока онъ идётъ */
  const watchRun = useCallback((runId: string) => {
    stopPolling()
    pollRef.current = setInterval(async () => {
      const res = await getReviewProgress(runId)
      if (!res.ok) { stopPolling(); return }
      setActive(res.run)
      if (res.run.review_status === 'done' || res.run.review_status === 'failed') {
        stopPolling()
        if (res.run.review_status === 'done') {
          setNotice({ type: 'ok', text: `Ревью версии №${res.run.version} готово — отчётъ ниже` })
          setOpenId(res.run.id)
        } else {
          setNotice({ type: 'err', text: res.run.ai_error || 'Прогонъ не удался' })
        }
        setActive(null)
        await loadOverview()
      }
    }, 3000)
  }, [stopPolling, loadOverview])

  useEffect(() => {
    (async () => {
      const res = await loadOverview()
      if (res.ok && res.activeId) watchRun(res.activeId) // перезагрузка въ серединѣ прогона
    })()
    return stopPolling
  }, [loadOverview, watchRun, stopPolling])

  const start = async (id: string) => {
    setBusyId(id)
    setNotice(null)
    const res = await startAiReview(id)
    setBusyId(null)
    if (!res.ok) {
      setNotice({ type: 'err', text: res.message || 'Не удалось начать прогонъ' })
      return
    }
    setNotice({ type: 'ok', text: res.message || 'ИИ-ревью запущено' })
    if (res.id) watchRun(res.id)
  }

  const canRun = (s: Submission) =>
    overview?.hasCycle && overview.windowOpen && overview.remaining > 0 &&
    overview.cooldownSecondsLeft === 0 && !overview.activeId && !busyId

  const blockedReason = !overview?.hasCycle
    ? 'Нетъ активного цикла'
    : !overview.windowOpen
      ? 'Окно «Ревью кода» закрыто'
      : overview.activeId
        ? 'Идётъ прогонъ…'
        : overview.remaining === 0
          ? `Лимитъ исчерпанъ (${overview.maxRuns} ИИ-проверокъ за циклъ)`
          : overview.cooldownSecondsLeft > 0
            ? `Следующий прогонъ черезъ ${overview.cooldownSecondsLeft} с.`
            : null

  return (
    <div className="max-w-4xl mx-auto p-4 lg:p-8 space-y-6">
      {/* заголовокъ */}
      <div className="relative border border-[#B08D46]/40 bg-[#B08D46]/5 p-5">
        <Corners />
        <h1 className="text-2xl font-semibold flex items-center gap-2">
          <FileCode className="w-6 h-6 text-[#8A6B2F]" />
          Ревью кода
        </h1>
        <p className="mt-2 text-sm text-muted-foreground">
          ИИ проверяетъ загруженные версии архива: ошибки, уязвимости, обработку
          ошибокъ и чистоту кода. Заключеніе — рекомендация, рѣшаетъ наставникъ.
          Архивы загружаются на{' '}
          <a href="/student/my-work" className="inline-flex items-center gap-0.5 text-[#8A6B2F] underline">
            «Моей работѣ» <ExternalLink className="w-3 h-3" />
          </a>.
        </p>
      </div>

      {/* квота */}
      {overview && (
        <div className="flex flex-wrap items-center gap-x-6 gap-y-1 text-sm text-muted-foreground">
          <span className="flex items-center gap-1.5">
            <Sparkles className="w-4 h-4 text-[#8A6B2F]" />
            Осталось ИИ-проверокъ: <b className="text-foreground">{overview.remaining}</b> изъ {overview.maxRuns}
          </span>
          <span className="flex items-center gap-1.5">
            <Coins className="w-4 h-4 text-[#8A6B2F]" />
            Токеновъ израсходовано: <b className="text-foreground">{overview.submissions.reduce((s, r) => s + (r.ai_tokens || 0), 0).toLocaleString('ru-RU')}</b>
          </span>
          {blockedReason && <span className="text-[#8A6B2F]">— {blockedReason}</span>}
        </div>
      )}

      {notice && (
        <p className={`text-sm flex items-center gap-1.5 ${notice.type === 'ok' ? 'text-emerald-700' : 'text-red-700'}`}>
          {notice.type === 'ok' ? <CheckCircle2 className="w-4 h-4" /> : <AlertCircle className="w-4 h-4" />}
          {notice.text}
        </p>
      )}

      {/* активный прогонъ */}
      {active && (
        <div className="relative border border-blue-500/40 bg-blue-500/5 p-5 space-y-2">
          <div className="flex items-center gap-2 text-sm font-medium text-blue-700">
            <Loader2 className="w-4 h-4 animate-spin" />
            Проверяется версия №{active.version}: часть {Math.max(1, active.ai_chunks_done)} изъ {active.ai_chunks_total || '…'}
          </div>
          <div className="h-1.5 w-full rounded bg-blue-500/15 overflow-hidden">
            <div
              className="h-full bg-blue-500 transition-all"
              style={{ width: `${active.ai_chunks_total ? (active.ai_chunks_done / active.ai_chunks_total) * 100 : 8}%` }}
            />
          </div>
        </div>
      )}

      {/* версии архивовъ */}
      <div className="space-y-3">
        <h2 className="text-sm font-medium text-muted-foreground flex items-center gap-1.5">
          <Clock className="w-4 h-4" /> Версии архива и ИИ-заключенія
        </h2>
        {loading && (
          <p className="text-sm text-muted-foreground flex items-center gap-2">
            <Loader2 className="w-4 h-4 animate-spin" /> Загрузка…
          </p>
        )}
        {!loading && (!overview || overview.submissions.length === 0) && (
          <p className="text-sm text-muted-foreground">
            Архива ещё нетъ — загрузите его на странице «Моя работа».
          </p>
        )}
        {overview?.submissions.map((s) => (
          <div key={s.id} className="relative border border-border bg-card">
            <Corners />
            <button
              className="w-full flex flex-wrap items-center gap-x-4 gap-y-1 p-4 text-left"
              onClick={() => setOpenId(openId === s.id ? null : s.id)}
            >
              <span className={`px-2 py-0.5 rounded text-xs border ${STATUS_STYLES[s.review_status] || ''}`}>
                {STATUS_LABELS[s.review_status] || s.review_status}
              </span>
              <span className="text-sm font-medium">Версія №{s.version} — {s.file_name ?? '—'}</span>
              <span className="text-xs text-muted-foreground">{fmtSize(s.size_bytes)} · {fmtStamp(s.created_at)}</span>
              {s.confirmed && (
                <span className="text-xs text-emerald-700 flex items-center gap-1">
                  <ShieldCheck className="w-3.5 h-3.5" /> подтверждена
                </span>
              )}
              {s.ai_tokens > 0 && (
                <span className="text-xs text-muted-foreground">токеновъ: {s.ai_tokens.toLocaleString('ru-RU')}</span>
              )}
              <ChevronDown className={`w-4 h-4 ml-auto text-muted-foreground transition-transform ${openId === s.id ? 'rotate-180' : ''}`} />
            </button>

            {openId === s.id && (
              <div className="border-t border-border p-4 space-y-4">
                {/* кнопка запуска */}
                {s.review_status === 'pending' && (
                  <div className="flex items-center gap-3">
                    <button
                      onClick={() => start(s.id)}
                      disabled={!canRun(s)}
                      className="inline-flex items-center gap-2 px-4 py-2 rounded bg-[#4A3F35] text-white text-sm font-medium hover:bg-[#3B322B] transition-colors disabled:opacity-50 disabled:cursor-not-allowed"
                    >
                      {busyId === s.id ? <Loader2 className="w-4 h-4 animate-spin" /> : <Sparkles className="w-4 h-4" />}
                      Проверить кодъ ИИ
                    </button>
                    <span className="text-xs text-muted-foreground">
                      Одна ИИ-проверка на версию; за исправлениями — новая версия въ «Моей работѣ»
                    </span>
                  </div>
                )}

                {/* ошибка ИИ */}
                {s.review_status === 'failed' && (
                  <p className="text-sm text-red-700 flex items-start gap-1.5">
                    <XCircle className="w-4 h-4 shrink-0 mt-0.5" />
                    {s.ai_error || 'Прогонъ не удался.'}
                  </p>
                )}

                {/* отчётъ ИИ */}
                {s.review_text && (
                  <pre className="whitespace-pre-wrap font-mono text-[13px] leading-relaxed max-h-[32rem] overflow-auto border border-border rounded p-3 bg-muted/30">
                    {s.review_text}
                  </pre>
                )}

                {/* замечанія руководителя */}
                {s.supervisor_comment && (
                  <div className="border-l-2 border-[#B08D46] pl-3">
                    <p className="text-xs font-medium text-[#8A6B2F] mb-1">Замечанія руководителя</p>
                    <p className="text-sm whitespace-pre-wrap">{s.supervisor_comment}</p>
                  </div>
                )}
              </div>
            )}
          </div>
        ))}
      </div>
    </div>
  )
}
