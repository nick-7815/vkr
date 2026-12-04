'use client'

/* ── Шагъ 7. «Защита» студента: предзащита, библиотека, сшиваніе, запись ──
   По схеме: комиссія изъ трёхъ преподавателей решаетъ допускъ → студентъ
   отправляетъ списокъ литературы въ библиотеку (печатная форма —
   /print/bibliography) → сшиваетъ работу → послѣ подписи зав. кафедрой
   записывается на день защиты (дни съ лимитомъ местъ создаётъ канцелярія)
   → защита и оценка. */

import { createClient } from '@/lib/supabase/client'
import NoticeToast, { type Notice } from '@/components/notice-toast'
import { useState, useEffect } from 'react'
import {
  Loader2, Scissors, CalendarDays, Printer, CheckCircle,
  X, ChevronDown, BookUser, Download,
} from 'lucide-react'
import { buildGostLine } from '@/lib/gost'
import { bookDefense, cancelBooking, markLibrarySent, markBound } from './actions'

type MyApp = {
  final_title: string | null
  topic: { title: string; supervisor: { full_name: string } | null } | null
}
type PreAsg = {
  id: string
  slot: number
  decision: string
  comment: string | null
  decided_at: string | null
  supervisor: { full_name: string } | null
}
type Rec = {
  library_sent_at: string | null
  library_signed_at: string | null
  bound_at: string | null
  head_signed_at: string | null
  score: number | null
  grade: number | null
  grade_recorded_at: string | null
}
type DayRow = { day_id: string; day_date: string; seats_limit: number; taken: number }
type Day = { id: string; day_date: string; seats_limit: number; taken: number }
type Booking = { defense_day_id: string }
type BibItem = {
  position: number
  kind: string
  authors: string
  title: string
  source: string | null
  year: number | null
  url: string | null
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

/* ── Плавное раскрытие (идиома проекта) ── */
function Collapse({ open, children }: { open: boolean; children: React.ReactNode }) {
  const [render, setRender] = useState(open)
  const [expanded, setExpanded] = useState(open)

  useEffect(() => {
    if (open) {
      setRender(true)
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

const fmtStamp = (iso: string) =>
  new Date(iso).toLocaleString('ru-RU', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })

const fmtDay = (d: string) =>
  new Date(d).toLocaleDateString('ru-RU', { weekday: 'short', day: 'numeric', month: 'long', year: 'numeric' })

const DECISION: Record<string, { label: string; cls: string }> = {
  pending: { label: 'ожидаетъ', cls: 'border-[#B08D46]/60 text-muted-foreground' },
  admitted: { label: 'допущенъ', cls: 'border-[#4A6B3A]/50 text-[#3E5A30] bg-[#4A6B3A]/10' },
  rework: { label: 'на доработку', cls: 'border-[#8C2F1B]/60 text-[#8C2F1B] bg-[#8C2F1B]/10' },
}

const Chip = ({ label, cls }: { label: string; cls: string }) => (
  <span className={`px-2 py-0.5 text-[10px] font-display uppercase tracking-[0.12em] border ${cls}`}>
    {label}
  </span>
)

const CARD = 'relative border border-[#B08D46]/50 bg-card p-1.5 shadow-[0_1px_2px_rgba(43,33,24,0.06),0_18px_44px_-22px_rgba(43,33,24,0.3)] animate-fade-up'
const BTN = 'inline-flex items-center gap-1.5 h-8 px-3 font-display text-[10px] uppercase tracking-[0.18em] border transition-all duration-200 disabled:opacity-40 disabled:cursor-not-allowed'
const BTN_LATUN = `${BTN} border-[#B08D46]/60 bg-card text-foreground hover:border-[#8C2F1B] hover:text-[#8C2F1B]`
const BTN_RED = 'inline-flex items-center gap-1.5 h-9 px-6 font-display text-[10px] uppercase tracking-[0.18em] border border-[#6E2415] bg-[#8C2F1B] text-[#F3EDDF] transition-all duration-200 hover:bg-[#7A2715] active:scale-[0.99] disabled:opacity-40 disabled:cursor-not-allowed'

export default function StudentDefensePage() {
  const [loading, setLoading] = useState(true)
  const [busy, setBusy] = useState('')
  const [toast, setToast] = useState<Notice>(null)

  const [cycle, setCycle] = useState<{ id: string; name: string } | null>(null)
  const [app, setApp] = useState<MyApp | null>(null)
  const [asgs, setAsgs] = useState<PreAsg[]>([])
  const [rec, setRec] = useState<Rec | null>(null)
  const [days, setDays] = useState<Day[]>([])
  const [myBooking, setMyBooking] = useState<Booking | null>(null)
  const [openPre, setOpenPre] = useState(false)
  const [bibItems, setBibItems] = useState<BibItem[]>([])
  const [myName, setMyName] = useState('')

  const say = (ok: boolean, text: string) => setToast({ type: ok ? 'ok' : 'err', text })

  const loadAll = async () => {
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

    const [a, p, r, d, b, bib, prof] = await Promise.all([
      supabase
        .from('applications')
        .select('final_title, topic:topics(title, supervisor:profiles(full_name))')
        .eq('cycle_id', c.id)
        .eq('student_id', user.id)
        .in('status', ['approved', 'published'])
        .limit(1)
        .maybeSingle(),
      supabase
        .from('predefense_assignments')
        .select('id, slot, decision, comment, decided_at, supervisor:profiles!predefense_assignments_supervisor_id_fkey(full_name)')
        .eq('cycle_id', c.id)
        .eq('student_id', user.id)
        .order('slot'),
      supabase
        .from('defense_records')
        .select('library_sent_at, library_signed_at, bound_at, head_signed_at, score, grade, grade_recorded_at')
        .eq('cycle_id', c.id)
        .eq('student_id', user.id)
        .limit(1)
        .maybeSingle(),
      /* дни съ счётчикомъ: SECURITY DEFINER-обзоръ (RLS считаетъ агрегатъ
         только по своимъ бронямъ — потому счётчикъ шёлъ въ 0) */
      supabase.rpc('defense_days_overview', { p_cycle: c.id }),
      supabase
        .from('defense_bookings')
        .select('defense_day_id')
        .eq('cycle_id', c.id)
        .eq('student_id', user.id)
        .limit(1)
        .maybeSingle(),
      /* списокъ литературы для печатной формы и .doc */
      supabase
        .from('bibliography_items')
        .select('position, kind, authors, title, source, year, url')
        .eq('cycle_id', c.id)
        .eq('student_id', user.id)
        .order('position'),
      supabase.from('profiles').select('full_name').eq('id', user.id).maybeSingle(),
    ])

    setApp((a.data as unknown as MyApp | null) ?? null)
    setAsgs((p.data as unknown as PreAsg[]) ?? [])
    setRec((r.data as unknown as Rec | null) ?? null)

    setDays(
      ((d.data as unknown as DayRow[]) ?? [])
        .map((row) => ({ id: row.day_id, day_date: row.day_date, seats_limit: row.seats_limit, taken: row.taken }))
        .sort((x, y) => x.day_date.localeCompare(y.day_date)),
    )

    setBibItems((bib.data as unknown as BibItem[]) ?? [])
    setMyName(prof.data?.full_name ?? '')
    setMyBooking((b.data as unknown as Booking | null) ?? null)
    setLoading(false)
  }

  useEffect(() => {
    loadAll()
  }, [])

  /* списокъ литературы по ГОСТъ — для печатной формы и .doc */
  const bibLines = [...bibItems].sort((x, y) => x.position - y.position).map((it) => buildGostLine(it))

  /* итогъ предзащиты */
  const verdict: 'none' | 'pending' | 'admitted' | 'rework' =
    asgs.length === 0 ? 'none'
      : asgs.length >= 3 && asgs.every((x) => x.decision === 'admitted') ? 'admitted'
        : asgs.some((x) => x.decision === 'rework') ? 'rework'
          : 'pending'
  const VERDICT_CHIP = {
    none: { label: 'комиссія не назначена', cls: 'border-[#B08D46]/60 text-muted-foreground' },
    pending: { label: 'ожидаетъ решеній', cls: 'border-[#B08D46]/60 text-muted-foreground' },
    admitted: { label: 'допущенъ къ защите', cls: 'border-[#4A6B3A]/50 text-[#3E5A30] bg-[#4A6B3A]/10' },
    rework: { label: 'на доработку', cls: 'border-[#8C2F1B]/60 text-[#8C2F1B] bg-[#8C2F1B]/10' },
  }[verdict]

  /* ── Дѣйствія ── */
  const doBook = async (dayId: string) => {
    if (!cycle) return
    setBusy(`day-${dayId}`)
    const res = await bookDefense(cycle.id, dayId)
    say(res.ok, res.message ?? (res.ok ? 'Готово' : 'Ошибка'))
    if (res.ok) await loadAll()
    setBusy('')
  }

  const doCancel = async () => {
    if (!cycle) return
    setBusy('cancel')
    const res = await cancelBooking(cycle.id)
    say(res.ok, res.message ?? (res.ok ? 'Готово' : 'Ошибка'))
    if (res.ok) await loadAll()
    setBusy('')
  }

  const doMarkSent = async () => {
    if (!cycle) return
    setBusy('sent')
    const res = await markLibrarySent(cycle.id)
    say(res.ok, res.message ?? (res.ok ? 'Готово' : 'Ошибка'))
    if (res.ok) await loadAll()
    setBusy('')
  }

  const doMarkBound = async () => {
    if (!cycle) return
    setBusy('bound')
    const res = await markBound(cycle.id)
    say(res.ok, res.message ?? (res.ok ? 'Готово' : 'Ошибка'))
    if (res.ok) await loadAll()
    setBusy('')
  }

  /* ── Скачать списокъ литературы въ Word (.doc) ── */
  const downloadBibDoc = () => {
    if (bibLines.length === 0) return
    setBusy('bib')
    const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
    const topicTitle = app?.final_title || app?.topic?.title || ''
    const rows = bibLines.map((line, i) => `<p style="margin:0 0 8pt">${i + 1}. ${esc(line)}</p>`).join('')
    const html = `<html xmlns:o="urn:schemas-microsoft-com:office:office" xmlns:w="urn:schemas-microsoft-com:office:word" xmlns="http://www.w3.org/TR/REC-html40"><head><meta charset="utf-8"><title>Список литературы</title></head><body style="font-family:'Times New Roman',serif;font-size:14pt;line-height:1.5">
<p style="text-align:center;font-weight:bold;margin:0">СПИСОК ЛИТЕРАТУРЫ</p>
<p style="text-align:center;margin:6pt 0 0">к выпускной квалификационной работе бакалавра</p>
<p style="text-align:center;margin:4pt 0 0;font-weight:bold">${esc(myName)}</p>
<p style="text-align:center;margin:4pt 0 0">на тему: «${esc(topicTitle)}»</p>
<div style="margin-top:24pt">${rows}</div>
<p style="margin-top:48pt">Список проверен и подписан библиотекой: ____________ / ____________________________ /</p>
<p style="margin-top:10pt">Дата: «____» ______________ 20____ г.</p>
</body></html>`
    const blob = new Blob(['\ufeff', html], { type: 'application/msword' })
    const url = URL.createObjectURL(blob)
    const a = document.createElement('a')
    a.href = url
    a.download = 'Список литературы (библиотека).doc'
    document.body.appendChild(a)
    a.click()
    a.remove()
    URL.revokeObjectURL(url)
    say(true, 'Списокъ литературы скачанъ (.doc) — открывается въ Word')
    setBusy('')
  }

  if (loading) {
    return (
      <div
        className="flex flex-col items-center justify-center gap-4 animate-fade-in"
        style={{ minHeight: 'calc(100vh - 6rem)' }}
      >
        <Loader2 className="w-6 h-6 animate-spin text-[#8C2F1B]" />
        <p className="font-quote italic text-muted-foreground">Открываю защиту...</p>
      </div>
    )
  }

  return (
    <div className="space-y-8">
      {/* ── Шапка ── */}
      <div className="flex flex-wrap items-start justify-between gap-4 animate-fade-up">
        <div className="pt-1">
          <p className="font-display text-[10px] tracking-[0.36em] text-muted-foreground">
            РАЗДЕЛЪ VII · ЗАЩИТА
          </p>
          <h1 className="font-display text-3xl font-bold tracking-tight mt-2 [text-shadow:0_1px_0_rgba(255,255,255,0.6)]">
            Защита
          </h1>
          <p className="font-quote italic text-muted-foreground mt-2">
            предзащита, библиотека, сшиваніе и запись на деньъ защиты
          </p>
        </div>
      </div>

      <NoticeToast notice={toast} onClose={() => setToast(null)} />

      {!cycle ? (
        <div className={CARD}>
          <div className="border border-border px-7 py-10 text-center">
            <p className="font-quote italic text-muted-foreground">Активного цикла нетъ — защита появится после открытія цикла.</p>
          </div>
        </div>
      ) : (
        <>
          {/* ── Карточка темы ── */}
          <div className={CARD}>
            <Corners />
            <div className="border border-border px-7 py-6 flex flex-wrap items-center justify-between gap-4">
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
              {rec?.grade != null && (
                <Chip
                  label={`защита сдана · оценка ${rec.grade}${rec.score != null ? ` · ${rec.score} балл.` : ''}`}
                  cls="border-[#4A6B3A]/50 text-[#3E5A30] bg-[#4A6B3A]/10"
                />
              )}
            </div>
          </div>

          {/* ── Предзащита · комиссія ── */}
          <div className={CARD}>
            <Corners />
            <div className="border border-border px-7 py-6">
              <p className="font-display text-[10px] uppercase tracking-[0.3em] text-muted-foreground pb-3 border-b border-border flex flex-wrap items-center gap-2">
                Предзащита · комиссія изъ трёхъ преподавателей
                <Chip label={VERDICT_CHIP.label} cls={VERDICT_CHIP.cls} />
              </p>
              {asgs.length === 0 ? (
                <p className="font-quote italic text-sm text-muted-foreground py-5 text-center">
                  Канцелярія ещё не назначила комиссію.
                </p>
              ) : (
                <div className="mt-4 space-y-3">
                  <button
                    onClick={() => setOpenPre(!openPre)}
                    className={`${BTN_LATUN} select-none cursor-pointer`}
                    title={openPre ? 'Скрыть карточки комиссии' : 'Показать карточки комиссии'}
                  >
                    <ChevronDown className={`w-3.5 h-3.5 transition-transform duration-500 ${openPre ? 'rotate-180' : ''}`} />
                    {openPre ? 'скрыть комиссію' : 'показать комиссію'}
                  </button>
                  <Collapse open={openPre}>
                    <div className="pt-3 space-y-2">
                      {asgs.map((a) => {
                        const st = DECISION[a.decision] ?? DECISION.pending
                        return (
                          <div key={a.id} className="border border-[#B08D46]/50 bg-background/40 px-5 py-3 flex flex-wrap items-center gap-2 animate-fade-up">
                            <span className="font-display text-[10px] uppercase tracking-[0.18em] text-muted-foreground">
                              слотъ №{a.slot}
                            </span>
                            <span className="font-quote text-[15px] font-bold">{a.supervisor?.full_name ?? '—'}</span>
                            <span className="ml-auto">
                              <Chip label={st.label} cls={st.cls} />
                            </span>
                            {a.comment && (
                              <p className="w-full text-xs text-muted-foreground whitespace-pre-line">{a.comment}</p>
                            )}
                          </div>
                        )
                      })}
                    </div>
                  </Collapse>
                  {verdict === 'rework' && (
                    <p className="font-quote italic text-sm text-[#8C2F1B]">
                      Комиссія вернула работу на доработку — устраните замечанія и договоритесь о повторной предзащите.
                    </p>
                  )}
                </div>
              )}
            </div>
          </div>

          {/* ── Библиотека ── */}
          <div className={CARD}>
            <Corners />
            <div className="border border-border px-7 py-6">
              <p className="font-display text-[10px] uppercase tracking-[0.3em] text-muted-foreground pb-3 border-b border-border flex flex-wrap items-center gap-2">
                Списокъ литературы · библиотека
                {rec?.library_signed_at ? (
                  <Chip label={`подписано · ${fmtStamp(rec.library_signed_at)}`} cls="border-[#4A6B3A]/50 text-[#3E5A30] bg-[#4A6B3A]/10" />
                ) : rec?.library_sent_at ? (
                  <Chip label="въ библиотекѣ · ждётъ подписи" cls="border-[#B08D46]/60 text-muted-foreground" />
                ) : verdict === 'admitted' ? (
                  <Chip label="нужно отнести въ библиотеку" cls="border-[#B08D46]/60 text-muted-foreground" />
                ) : (
                  <Chip label="послѣ допуска предзащиты" cls="border-[#B08D46]/60 text-muted-foreground" />
                )}
              </p>
              {verdict === 'admitted' ? (
                <>
                  <div className="mt-4 flex flex-wrap items-center gap-2">
                    {app && (
                      <a
                        href={`/print/bibliography?cycle=${cycle.id}`}
                        target="_blank"
                        rel="noreferrer"
                        title="Списокъ литературы по ГОСТъ Р 7.0.5-2008 въ печатномъ видѣ А4 — распечатать и отнести въ библиотеку"
                        className={`${BTN_RED}`}
                      >
                        <Printer className="w-4 h-4" />
                        списокъ въ печатномъ видѣ ↗
                      </a>
                    )}
                    <button
                      onClick={downloadBibDoc}
                      disabled={busy !== '' || bibLines.length === 0}
                      title={
                        bibLines.length === 0
                          ? 'Списокъ пустъ — сначала добавьте источники въ разделе «Литература»'
                          : 'Скачать списокъ въ Word (.doc) — можно поправить форматъ передъ сдачей въ библиотеку'
                      }
                      className={BTN_LATUN}
                    >
                      {busy === 'bib' ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Download className="w-3.5 h-3.5" />}
                      скачать спискомъ (.doc)
                    </button>
                    {rec?.library_sent_at ? (
                      <Chip label={`сданъ · ${fmtStamp(rec.library_sent_at)}`} cls="border-[#4A6B3A]/50 text-[#3E5A30] bg-[#4A6B3A]/10" />
                    ) : (
                      <button
                        onClick={doMarkSent}
                        disabled={busy !== ''}
                        title="Отметить: списокъ переданъ въ библиотеку — распечатайте/скачайте его и отнесите"
                        className={BTN_LATUN}
                      >
                        {busy === 'sent' ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <BookUser className="w-3.5 h-3.5" />}
                        отметить «сданъ въ библиотеку»
                      </button>
                    )}
                  </div>
                  <p className="font-quote italic text-xs text-muted-foreground mt-2.5">
                    распечатайте списокъ по ГОСТъ (или скачайте .doc и поправьте въ Word), отнесите его въ
                    библиотеку и отметьте это кнопкой; когда списокъ подпишутъ, канцелярія поставитъ отметку
                    «подписано» — откроется сшиваніе.
                  </p>
                </>
              ) : (
                <p className="font-quote italic text-sm text-muted-foreground mt-4">
                  Печатный списокъ появится здѣсь послѣ допуска предзащиты.
                </p>
              )}
            </div>
          </div>

          {/* ── Сшиваніе и подпись зав. кафедрой ── */}
          <div className={CARD}>
            <Corners />
            <div className="border border-border px-7 py-6">
              <p className="font-display text-[10px] uppercase tracking-[0.3em] text-muted-foreground pb-3 border-b border-border flex flex-wrap items-center gap-2">
                Сшиваніе и подпись зав. кафедрой
                {rec?.head_signed_at ? (
                  <Chip label={`подписано · ${fmtStamp(rec.head_signed_at)}`} cls="border-[#4A6B3A]/50 text-[#3E5A30] bg-[#4A6B3A]/10" />
                ) : rec?.library_signed_at ? (
                  <Chip label="на подписи у зав. кафедрой" cls="border-[#B08D46]/60 text-muted-foreground" />
                ) : (
                  <Chip label="послѣ подписи библиотеки" cls="border-[#B08D46]/60 text-muted-foreground" />
                )}
              </p>
              <div className="mt-4 space-y-2.5">
                {rec?.head_signed_at ? (
                  <p className="font-quote italic text-sm text-[#3E5A30] flex items-center gap-1.5">
                    <CheckCircle className="w-3.5 h-3.5" />
                    работа сшита и подписана зав. кафедрой · {fmtStamp(rec.head_signed_at)} — запись на защиту открыта
                  </p>
                ) : rec?.library_signed_at ? (
                  <div className="space-y-3">
                    {rec?.bound_at ? (
                      <p className="font-quote italic text-sm text-[#3E5A30] flex items-center gap-1.5">
                        <CheckCircle className="w-3.5 h-3.5" />
                        отмечено: работа сшита · {fmtStamp(rec.bound_at)} — отнесите её зав. кафедрой на подпись;
                        послѣ подписи откроется запись на защиту.
                      </p>
                    ) : (
                      <>
                        <p className="font-quote italic text-sm text-muted-foreground flex items-center gap-1.5">
                          <Scissors className="w-3.5 h-3.5" />
                          сшейте работу (подписанный библиотекой списокъ — въ составъ работы) и лично отнесите её
                          зав. кафедрой на подпись (не позднее, чемъ за недѣлю до начала защитъ); какъ только
                          подпись будетъ поставлена, канцелярія отметитъ это въ системѣ — откроется запись на защиту.
                        </p>
                        <button
                          onClick={doMarkBound}
                          disabled={busy !== ''}
                          title="Отметить: работа сшита и готова къ передаче зав. кафедрой"
                          className={BTN_LATUN}
                        >
                          {busy === 'bound' ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Scissors className="w-3.5 h-3.5" />}
                          отметить «работа сшита»
                        </button>
                      </>
                    )}
                  </div>
                ) : (
                  <p className="font-quote italic text-sm text-muted-foreground">
                    Шагъ откроется послѣ подписи библиотекой списка литературы.
                  </p>
                )}
              </div>
            </div>
          </div>

          {/* ── Запись на защиту ── */}
          <div className={CARD}>
            <Corners />
            <div className="border border-border px-7 py-6">
              <p className="font-display text-[10px] uppercase tracking-[0.3em] text-muted-foreground pb-3 border-b border-border flex flex-wrap items-center gap-2">
                <CalendarDays className="w-3.5 h-3.5" />
                Запись на защиту · дни и лимитъ местъ
                {myBooking ? (
                  <Chip
                    label={`записаны на ${fmtDay(days.find((x) => x.id === myBooking.defense_day_id)?.day_date ?? '—')}`}
                    cls="border-[#4A6B3A]/50 text-[#3E5A30] bg-[#4A6B3A]/10"
                  />
                ) : rec?.head_signed_at ? (
                  <Chip label="запись открыта" cls="border-[#B08D46]/60 text-muted-foreground" />
                ) : (
                  <Chip label="запись ещё закрыта" cls="border-[#B08D46]/60 text-muted-foreground" />
                )}
              </p>
              {!rec?.head_signed_at && (
                <p className="font-quote italic text-sm text-muted-foreground mt-3">
                  Запись откроется послѣ подписи зав. кафедрой.
                </p>
              )}
              {days.length === 0 ? (
                <p className="font-quote italic text-sm text-muted-foreground py-4 text-center border-t border-border">
                  Канцелярія ещё не завела дни защиты для цикла.
                </p>
              ) : (
                <div className="mt-4 space-y-2 border-t border-border pt-4">
                  {days.map((d) => {
                    const taken = d.taken
                    const full = taken >= d.seats_limit
                    const mine = myBooking?.defense_day_id === d.id
                    return (
                      <div key={d.id} className="border border-[#B08D46]/50 bg-background/40 px-5 py-3 flex flex-wrap items-center gap-2 animate-fade-up">
                        <span className="font-quote text-[15px] font-bold">{fmtDay(d.day_date)}</span>
                        <span className="text-xs text-muted-foreground font-quote italic">
                          мѣстъ занято {taken} изъ {d.seats_limit}
                        </span>
                        {full ? (
                          <Chip label="заполненъ" cls="border-[#8C2F1B]/60 text-[#8C2F1B] bg-[#8C2F1B]/10" />
                        ) : mine ? (
                          <Chip label="ваша запись" cls="border-[#4A6B3A]/50 text-[#3E5A30] bg-[#4A6B3A]/10" />
                        ) : (
                          <Chip label="есть мѣста" cls="border-[#B08D46]/60 text-muted-foreground" />
                        )}
                        <span className="ml-auto flex items-center gap-2">
                          {mine ? (
                            <button
                              onClick={doCancel}
                              disabled={busy !== ''}
                              title="Отменить запись — потомъ можно выбрать другой день"
                              className={BTN_LATUN}
                            >
                              {busy === 'cancel' ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <X className="w-3.5 h-3.5" />}
                              отменить запись
                            </button>
                          ) : rec?.head_signed_at && !full && !myBooking ? (
                            <button
                              onClick={() => doBook(d.id)}
                              disabled={busy !== ''}
                              title="Записаться на этотъ день"
                              className={BTN_LATUN}
                            >
                              {busy === `day-${d.id}` ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <CalendarDays className="w-3.5 h-3.5" />}
                              записаться
                            </button>
                          ) : null}
                        </span>
                      </div>
                    )
                  })}
                </div>
              )}
            </div>
          </div>
        </>
      )}
    </div>
  )
}
