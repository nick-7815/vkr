'use client'

/* ── Шагъ 7. «Защита» канцеляріи: комиссія, отметки, дни, оценка ──
   По схеме: канцелярія набираетъ комиссію предзащиты (3 слота, шаффлъ
   безъ повторовъ, руководитель исключёнъ), ставитъ отметку «списокъ
   литературы подписанъ» и «подписано зав. кафедрой», заводитъ дни
   защиты съ лимитомъ мѣстъ и выставляетъ итоговую оценку.
   Ведомость — печатная страница /print/gradesheet. */

import { createClient } from '@/lib/supabase/client'
import NoticeToast, { type Notice } from '@/components/notice-toast'
import { useState, useEffect } from 'react'
import {
  Loader2, CalendarDays, Printer, Shuffle, Save,
  ChevronDown, X, CheckCircle,
} from 'lucide-react'
import {
  assignPredefense, shufflePredefense, markLibrarySigned,
  markHeadSigned, createDefenseDay, deleteDefenseDay, setDefenseResult,
} from './actions'

type AppRow = {
  cycle_id: string
  student_id: string
  final_title: string | null
  student: { full_name: string } | null
  topic: { title: string } | null
}
type Teacher = { id: string; full_name: string }
type Pre = { id: string; student_id: string; slot: number; supervisor_id: string; supervisor: { full_name: string } | null; decision: string }
type Pdf = { student_id: string; version: number; status: string }
type Rec = {
  student_id: string
  library_sent_at: string | null
  library_signed_at: string | null
  bound_at: string | null
  head_signed_at: string | null
  score: number | null
  grade: number | null
}
type DayRow = { day_id: string; day_date: string; seats_limit: number; taken: number }
type Day = { id: string; day_date: string; seats_limit: number; taken: number }
type Booking = { student_id: string; defense_day_id: string }

const fmtDay = (d: string) =>
  new Date(d).toLocaleDateString('ru-RU', { weekday: 'short', day: 'numeric', month: 'long', year: 'numeric' })

/* итоговая оценка изъ балловъ: 90–100 «5», 76–89 «4», 61–75 «3», менѣе 61 «2» */
const scoreToGrade = (score: number): number => {
  if (score >= 90) return 5
  if (score >= 76) return 4
  if (score >= 61) return 3
  return 2
}

const fmtStamp = (iso: string) =>
  new Date(iso).toLocaleString('ru-RU', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })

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

const Chip = ({ label, cls }: { label: string; cls: string }) => (
  <span className={`px-2 py-0.5 text-[10px] font-display uppercase tracking-[0.12em] border ${cls}`}>
    {label}
  </span>
)

const OK = 'border-[#4A6B3A]/50 text-[#3E5A30] bg-[#4A6B3A]/10'
const WARN = 'border-[#8C2F1B]/60 text-[#8C2F1B] bg-[#8C2F1B]/10'
const NEUTRAL = 'border-[#B08D46]/60 text-muted-foreground'

const CARD = 'relative border border-[#B08D46]/50 bg-card p-1.5 shadow-[0_1px_2px_rgba(43,33,24,0.06),0_18px_44px_-22px_rgba(43,33,24,0.3)] animate-fade-up'
const BTN_LATUN = 'inline-flex items-center gap-1.5 h-8 px-3 font-display text-[10px] uppercase tracking-[0.18em] border border-[#B08D46]/60 bg-card text-foreground transition-all duration-200 hover:border-[#8C2F1B] hover:text-[#8C2F1B] disabled:opacity-40 disabled:cursor-not-allowed'
const BTN_RED_SM = 'inline-flex items-center gap-1.5 h-8 px-3 font-display text-[10px] uppercase tracking-[0.18em] border border-[#6E2415] bg-[#8C2F1B] text-[#F3EDDF] transition-all duration-200 hover:bg-[#7A2715] active:scale-[0.99] disabled:opacity-40 disabled:cursor-not-allowed'

export default function SecretaryDefensePage() {
  const [loading, setLoading] = useState(true)
  const [busy, setBusy] = useState('')
  const [toast, setToast] = useState<Notice>(null)

  const [cycle, setCycle] = useState<{ id: string; name: string } | null>(null)
  const [apps, setApps] = useState<AppRow[]>([])
  const [teachers, setTeachers] = useState<Teacher[]>([])
  const [pres, setPres] = useState<Pre[]>([])
  const [recs, setRecs] = useState<Map<string, Rec>>(new Map())
  const [pdfOk, setPdfOk] = useState<Set<string>>(new Set())
  const [days, setDays] = useState<Day[]>([])
  const [bookings, setBookings] = useState<Booking[]>([])
  const [openId, setOpenId] = useState<string | null>(null)
  const [grades, setGrades] = useState<Record<string, string>>({})

  const [newDay, setNewDay] = useState('')
  const [newSeats, setNewSeats] = useState('')

  const say = (ok: boolean, text: string) => setToast({ type: ok ? 'ok' : 'err', text })

  const loadAll = async () => {
    const supabase = createClient()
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

    const [a, t, p, pdf, r, ov, bk] = await Promise.all([
      supabase
        .from('applications')
        .select('cycle_id, student_id, final_title, student:profiles!applications_student_id_fkey(full_name), topic:topics(title)')
        .eq('cycle_id', c.id)
        .in('status', ['approved', 'published']),
      supabase
        .from('profiles')
        .select('id, full_name')
        .eq('role', 'supervisor')
        .eq('is_active', true)
        .order('full_name'),
      supabase
        .from('predefense_assignments')
        .select('id, student_id, slot, supervisor_id, supervisor:profiles!predefense_assignments_supervisor_id_fkey(full_name), decision')
        .eq('cycle_id', c.id)
        .order('slot'),
      supabase
        .from('pdf_submissions')
        .select('student_id, version, status')
        .eq('cycle_id', c.id)
        .order('version', { ascending: false }),
      supabase
        .from('defense_records')
        .select('student_id, library_signed_at, bound_at, head_signed_at, score, grade')
        .eq('cycle_id', c.id),
      /* дни съ счётчикомъ: SECURITY DEFINER-обзоръ */
      supabase.rpc('defense_days_overview', { p_cycle: c.id }),
      supabase
        .from('defense_bookings')
        .select('student_id, defense_day_id')
        .eq('cycle_id', c.id),
    ])

    const appList = (a.data as unknown as AppRow[]) ?? []
    setApps(appList)
    setTeachers((t.data as unknown as Teacher[]) ?? [])
    setPres((p.data as unknown as Pre[]) ?? [])

    /* «PDF одобренъ» = самая поздняя версія студента имеетъ статусъ approved */
    const seen = new Set<string>()
    const latestOk = new Set<string>()
    for (const s of (pdf.data as unknown as Pdf[]) ?? []) {
      if (!seen.has(s.student_id)) {
        seen.add(s.student_id)
        if (s.status === 'approved') latestOk.add(s.student_id)
      }
    }
    setPdfOk(latestOk)

    const recMap = new Map<string, Rec>()
    for (const row of (r.data as unknown as Rec[]) ?? []) recMap.set(row.student_id, row)
    setRecs(recMap)
    const g: Record<string, string> = {}
    for (const row of recMap.values()) {
      if (row.grade != null) g[row.student_id] = String(row.grade)
    }
    setGrades(g)

    setDays(
      ((ov.data as unknown as DayRow[]) ?? [])
        .map((row) => ({ id: row.day_id, day_date: row.day_date, seats_limit: row.seats_limit, taken: row.taken }))
        .sort((x, y) => x.day_date.localeCompare(y.day_date)),
    )
    setBookings((bk.data as unknown as Booking[]) ?? [])
    setLoading(false)
  }

  useEffect(() => {
    loadAll()
  }, [])

  /* ── Комиссія ── */
  const assign = async (studentId: string, slot: number, supervisorId: string) => {
    if (!cycle) return
    setBusy(`pre-${studentId}-${slot}`)
    const res = await assignPredefense(cycle.id, studentId, slot, supervisorId)
    say(res.ok, res.message ?? (res.ok ? 'Готово' : 'Ошибка'))
    if (res.ok) await loadAll()
    setBusy('')
  }

  const shuffle = async (studentId: string) => {
    if (!cycle) return
    setBusy(`sh-${studentId}`)
    const res = await shufflePredefense(cycle.id, studentId)
    say(res.ok, res.message ?? (res.ok ? 'Готово' : 'Ошибка'))
    if (res.ok) await loadAll()
    setBusy('')
  }

  /* ── Отметки и оценка ── */
  const library = async (studentId: string) => {
    if (!cycle) return
    setBusy(`lib-${studentId}`)
    const res = await markLibrarySigned(cycle.id, studentId)
    say(res.ok, res.message ?? (res.ok ? 'Готово' : 'Ошибка'))
    if (res.ok) await loadAll()
    setBusy('')
  }

  const headSign = async (studentId: string) => {
    if (!cycle) return
    setBusy(`head-${studentId}`)
    const res = await markHeadSigned(cycle.id, studentId)
    say(res.ok, res.message ?? (res.ok ? 'Готово' : 'Ошибка'))
    if (res.ok) await loadAll()
    setBusy('')
  }

  const grade = async (studentId: string) => {
    if (!cycle) return
    const g = grades[studentId] ?? ''
    setBusy(`gr-${studentId}`)
    const res = await setDefenseResult(cycle.id, studentId, g === '' ? null : Number(g))
    say(res.ok, res.message ?? (res.ok ? 'Готово' : 'Ошибка'))
    if (res.ok) await loadAll()
    setBusy('')
  }

  /* ── Дни защиты ── */
  const addDay = async () => {
    if (!cycle) return
    if (!newDay || !newSeats) {
      say(false, 'Укажите дату и лимитъ мѣстъ')
      return
    }
    setBusy('day-add')
    const res = await createDefenseDay(cycle.id, newDay, Number(newSeats))
    say(res.ok, res.message ?? (res.ok ? 'Готово' : 'Ошибка'))
    if (res.ok) {
      setNewDay('')
      setNewSeats('')
    }
    await loadAll()
    setBusy('')
  }

  const dropDay = async (dayId: string) => {
    setBusy(`day-${dayId}`)
    const res = await deleteDefenseDay(dayId)
    say(res.ok, res.message ?? (res.ok ? 'Готово' : 'Ошибка'))
    if (res.ok) await loadAll()
    setBusy('')
  }

  if (loading) {
    return (
      <div
        className="flex flex-col items-center justify-center gap-4 animate-fade-in"
        style={{ minHeight: 'calc(100vh - 6rem)' }}
      >
        <Loader2 className="w-6 h-6 animate-spin text-[#8C2F1B]" />
        <p className="font-quote italic text-muted-foreground">Загружаю защиту...</p>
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
            комиссія предзащиты, отметки, дни защиты и вѣдомость
          </p>
        </div>
        {cycle && (
          <a
            href={`/print/gradesheet?cycle=${cycle.id}`}
            target="_blank"
            rel="noreferrer"
            title="Вѣдомость защитъ А4 — всѣ студенты цикла и оценки"
            className={BTN_LATUN}
          >
            <Printer className="w-3.5 h-3.5" />
            вѣдомость (печать)
          </a>
        )}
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
          {/* ── Дни защиты ── */}
          <div className={CARD}>
            <Corners />
            <div className="border border-border px-7 py-6">
              <p className="font-display text-[10px] uppercase tracking-[0.3em] text-muted-foreground pb-3 border-b border-border flex items-center gap-1.5">
                <CalendarDays className="w-3.5 h-3.5" />
                Дни защиты · циклъ «{cycle.name}»
              </p>
              <div className="mt-4 flex flex-wrap items-end gap-2">
                <label className="block">
                  <span className="font-display text-[10px] uppercase tracking-[0.18em] text-muted-foreground">дата</span>
                  <input
                    type="date"
                    value={newDay}
                    onChange={(e) => setNewDay(e.target.value)}
                    title="День защиты въ окнѣ регламента"
                    className="mt-1 block h-9 text-sm border border-[#B08D46]/60 bg-card px-3"
                  />
                </label>
                <label className="block">
                  <span className="font-display text-[10px] uppercase tracking-[0.18em] text-muted-foreground">лимитъ мѣстъ</span>
                  <input
                    type="number"
                    min={1}
                    max={50}
                    value={newSeats}
                    onChange={(e) => setNewSeats(e.target.value)}
                    placeholder="напр. 6"
                    title="Сколько защитъ въ этотъ день"
                    className="mt-1 block h-9 w-28 text-sm border border-[#B08D46]/60 bg-card px-3"
                  />
                </label>
                <button
                  onClick={addDay}
                  disabled={busy !== ''}
                  title="Завести день — студенты увидятъ его въ разделѣ «Защита» и смогутъ записаться"
                  className={BTN_RED_SM}
                >
                  {busy === 'day-add' ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <CalendarDays className="w-3.5 h-3.5" />}
                  завести деньъ
                </button>
              </div>
              <p className="font-quote italic text-xs text-muted-foreground mt-2.5">
                по схемѣ: окно защитъ — изъ приказа деканата (регламентъ «Защита» на «Циклахъ»); заполненный день
                закрывается самъ.
              </p>

              {days.length === 0 ? (
                <p className="font-quote italic text-sm text-muted-foreground py-4 text-center border-t border-border">
                  Дней защиты ещё нетъ.
                </p>
              ) : (
                <div className="mt-4 space-y-2 border-t border-border pt-4">
                  {days.map((d) => {
                    const taken = d.taken
                    const full = taken >= d.seats_limit
                    return (
                      <div key={d.id} className="border border-[#B08D46]/50 bg-background/40 px-5 py-3 flex flex-wrap items-center gap-2 animate-fade-up">
                        <span className="font-quote text-[15px] font-bold">{fmtDay(d.day_date)}</span>
                        <span className="text-xs text-muted-foreground font-quote italic">
                          записей {taken} изъ {d.seats_limit}
                        </span>
                        {full ? (
                          <Chip label="заполненъ" cls={WARN} />
                        ) : (
                          <Chip label="есть мѣста" cls={NEUTRAL} />
                        )}
                        <button
                          onClick={() => dropDay(d.id)}
                          disabled={busy !== ''}
                          title="Удалить день — записи на него удалятся"
                          className={`ml-auto inline-flex items-center justify-center w-7 h-7 shrink-0 border border-[#B08D46]/60 bg-card text-muted-foreground transition-all duration-200 hover:border-[#8C2F1B] hover:text-[#8C2F1B] disabled:opacity-40 disabled:cursor-not-allowed`}
                        >
                          {busy === `day-${d.id}` ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <X className="w-3.5 h-3.5" />}
                        </button>
                      </div>
                    )
                  })}
                </div>
              )}
            </div>
          </div>

          {/* ── Студенты цикла ── */}
          <div className={CARD}>
            <Corners />
            <div className="border border-border px-7 py-6">
              <p className="font-display text-[10px] uppercase tracking-[0.3em] text-muted-foreground pb-3 border-b border-border">
                Студенты цикла · комиссія, отметки, оценка
              </p>
              {apps.length === 0 ? (
                <p className="font-quote italic text-sm text-muted-foreground py-8 text-center">
                  Утверждённыхъ студентовъ въ этомъ циклѣ нетъ.
                </p>
              ) : (
                <div className="mt-4 space-y-3">
                  {apps.map((s, i) => {
                    const myPre = pres.filter((p) => p.student_id === s.student_id)
                    const rec = recs.get(s.student_id) ?? null
                    const allAdmitted = myPre.length >= 3 && myPre.every((p) => p.decision === 'admitted')
                    const anyRework = myPre.some((p) => p.decision === 'rework')
                    const hasDecisions = myPre.some((p) => p.decision !== 'pending')
                    const verdictChip = allAdmitted
                      ? { label: 'допущенъ къ защите', cls: OK }
                      : anyRework
                        ? { label: 'на доработку', cls: WARN }
                        : myPre.length > 0
                          ? { label: 'ожидаетъ решеній', cls: NEUTRAL }
                          : { label: 'комиссія не назначена', cls: NEUTRAL }
                    const day = bookings.find((b) => b.student_id === s.student_id)
                    const open = openId === s.student_id

                    return (
                      <div
                        key={s.student_id}
                        className="border border-[#B08D46]/50 bg-background/40 animate-fade-up"
                        style={{ animationDelay: `${i * 80}ms` }}
                      >
                        {/* шапка карточки целиком кликабельна (идиома «Ревью кода») */}
                        <div
                          role="button"
                          tabIndex={0}
                          onClick={() => setOpenId(open ? null : s.student_id)}
                          onKeyDown={(e) => {
                            if (e.key === 'Enter' || e.key === ' ') {
                              e.preventDefault()
                              setOpenId(open ? null : s.student_id)
                            }
                          }}
                          aria-expanded={open}
                          className="flex flex-wrap items-center gap-2 px-5 py-4 cursor-pointer select-none group/st"
                        >
                          <span className="font-quote text-[15px] font-bold group-hover/st:text-[#8C2F1B] transition-colors">
                            {s.student?.full_name ?? '—'}
                          </span>
                          <span className="text-xs text-muted-foreground font-quote italic truncate max-w-[280px]" title={s.final_title || s.topic?.title || undefined}>
                            {s.final_title || s.topic?.title || '—'}
                          </span>
                          <span className="flex flex-wrap items-center gap-2 ml-auto">
                            {pdfOk.has(s.student_id) && <Chip label="PDF одобренъ" cls={OK} />}
                            <Chip label={verdictChip.label} cls={verdictChip.cls} />
                            {rec?.grade != null && (
                              <Chip label={rec.score != null ? `оценка ${rec.grade} · ${rec.score} б.` : `оценка ${rec.grade}`} cls={OK} />
                            )}
                            <span
                              title={open ? 'Свернуть' : 'Раскрыть карточку'}
                              className="p-1.5 border border-[#B08D46]/50 text-muted-foreground group-hover/st:text-[#8C2F1B] group-hover/st:border-[#8C2F1B] transition-colors"
                            >
                              <ChevronDown className={`w-4 h-4 transition-transform duration-500 ${open ? 'rotate-180' : ''}`} />
                            </span>
                          </span>
                        </div>

                        <Collapse open={open}>
                          <div className="px-5 pb-4 space-y-4">
                            {/* комиссія предзащиты */}
                            <div className="border border-border bg-card px-4 py-3">
                              <div className="flex flex-wrap items-center gap-2">
                                <p className="font-display text-[10px] uppercase tracking-[0.3em] text-muted-foreground">
                                  Комиссія предзащиты · 3 слота
                                </p>
                                <button
                                  onClick={(e) => {
                                    e.stopPropagation()
                                    shuffle(s.student_id)
                                  }}
                                  onKeyDown={(e) => e.stopPropagation()}
                                  disabled={busy !== '' || hasDecisions}
                                  title={
                                    hasDecisions
                                      ? 'У членовъ комиссии уже есть решенія — шаффлъ заблокированъ, пока они не сбросятъ отмѣтки (селектъ «—» въ ихъ карточкахъ)'
                                      : 'Случайные трое преподавателей безъ повторовъ, руководитель исключёнъ'
                                  }
                                  className={`${BTN_LATUN} ml-auto`}
                                >
                                  {busy === `sh-${s.student_id}` ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Shuffle className="w-3.5 h-3.5" />}
                                  шаффлъ
                                </button>
                              </div>
                              <div className="mt-2 grid md:grid-cols-3 gap-2">
                                {[1, 2, 3].map((slot) => {
                                  const row = myPre.find((p) => p.slot === slot)
                                  return (
                                    <select
                                      key={slot}
                                      value={row?.supervisor_id ?? ''}
                                      onChange={(e) => assign(s.student_id, slot, e.target.value)}
                                      disabled={busy !== ''}
                                      title={`Слотъ №${slot}: выберите преподавателя${row ? ` · сейчасъ: ${row.supervisor?.full_name ?? ''}` : ''}`}
                                      className="h-9 text-sm border border-[#B08D46]/60 bg-card px-2"
                                    >
                                      <option value="">
                                        слотъ №{slot}{row ? ` · ${row.supervisor?.full_name ?? ''}` : ' · пусто'}
                                      </option>
                                      {teachers
                                        .filter((t) => !myPre.some((p) => p.supervisor_id === t.id && p.slot !== slot))
                                        .map((t) => (
                                          <option key={t.id} value={t.id}>{t.full_name}</option>
                                        ))}
                                    </select>
                                  )
                                })}
                              </div>
                              {myPre.length > 0 && (
                                <p className="font-quote italic text-xs text-muted-foreground mt-2">
                                  решенія: {myPre.map((p) => `${p.supervisor?.full_name ?? '—'} — ${
                                    p.decision === 'admitted' ? 'допущенъ' : p.decision === 'rework' ? 'на доработку' : 'ожидаетъ'
                                  }`).join('; ')}
                                </p>
                              )}
                            </div>

                            {/* отметки: кнопка видна только когда её можно нажать */}
                            <div className="border border-border bg-card px-4 py-3 space-y-2">
                              <div className="flex flex-wrap items-center gap-2">
                                <p className="font-display text-[10px] uppercase tracking-[0.3em] text-muted-foreground">
                                  Отметки маршрута
                                </p>
                                {rec?.library_signed_at ? (
                                  <span className="inline-flex items-center gap-1.5 font-quote italic text-sm text-[#3E5A30]">
                                    <CheckCircle className="w-3.5 h-3.5" />
                                    списокъ подписанъ библиотекой · {fmtStamp(rec.library_signed_at)}
                                  </span>
                                ) : (
                                  <button
                                    onClick={(e) => {
                                      e.stopPropagation()
                                      library(s.student_id)
                                    }}
                                    onKeyDown={(e) => e.stopPropagation()}
                                    disabled={busy !== ''}
                                    title="Библиотека подписала бумажный списокъ — отметьте, чтобы у студента открылось сшиваніе"
                                    className={BTN_LATUN}
                                  >
                                    {busy === `lib-${s.student_id}` ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <CheckCircle className="w-3.5 h-3.5" />}
                                    списокъ подписанъ библиотекой
                                  </button>
                                )}
                                {rec?.head_signed_at ? (
                                  <span className="inline-flex items-center gap-1.5 font-quote italic text-sm text-[#3E5A30]">
                                    <CheckCircle className="w-3.5 h-3.5" />
                                    работа подписана зав. кафедрой · {fmtStamp(rec.head_signed_at)}
                                  </span>
                                ) : rec?.library_signed_at ? (
                                  <button
                                    onClick={(e) => {
                                      e.stopPropagation()
                                      headSign(s.student_id)
                                    }}
                                    onKeyDown={(e) => e.stopPropagation()}
                                    disabled={busy !== ''}
                                    title="Зав. кафедрой подписал сшитую работу — отметьте, чтобы открылась запись на защиту"
                                    className={BTN_LATUN}
                                  >
                                    {busy === `head-${s.student_id}` ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <CheckCircle className="w-3.5 h-3.5" />}
                                    работа подписана зав. кафедрой
                                  </button>
                                ) : (
                                  <span className="inline-flex items-center gap-1.5 font-quote italic text-sm text-muted-foreground" title="Сначала — подпись библиотекой списка литературы">
                                    <CheckCircle className="w-3.5 h-3.5" />
                                    работа подписана зав. кафедрой · ждёмъ подписи библиотеки
                                  </span>
                                )}
                              </div>
                              <p className="font-quote italic text-xs text-muted-foreground">
                                зелёные строки — уже сделано; кнопка появляетсяъ только когда её можно нажать: принесли
                                подписанный библиотекой списокъ — первая; студентъ сшилъ и передалъ работу, зав.
                                кафедрой подписалъ — вторая.
                              </p>
                            </div>

                            {/* итогъ защиты: баллы по рейтинговой шкалѣ (0–100) */}
                            <div className="border border-border bg-card px-4 py-3 flex flex-wrap items-center gap-2">
                              <p className="font-display text-[10px] uppercase tracking-[0.3em] text-muted-foreground">
                                Итогъ защиты · баллы (0–100)
                              </p>
                              <input
                                type="number"
                                min={0}
                                max={100}
                                value={grades[s.student_id] ?? ''}
                                onChange={(e) => setGrades((g) => ({ ...g, [s.student_id]: e.target.value }))}
                                disabled={busy !== ''}
                                placeholder="0–100"
                                title="Баллы за защиту по критеріямъ (приложеніе К методички); итоговая оценка выводится изъ балловъ автоматически"
                                className="h-9 w-24 text-sm border border-[#B08D46]/60 bg-card px-2"
                              />
                              {(grades[s.student_id] ?? '') !== '' && !Number.isNaN(Number(grades[s.student_id])) && (
                                <span className="font-quote italic text-sm text-[#3E5A30]">
                                  итоговая оценка: {scoreToGrade(Number(grades[s.student_id]))}
                                </span>
                              )}
                              <button
                                onClick={(e) => {
                                  e.stopPropagation()
                                  grade(s.student_id)
                                }}
                                onKeyDown={(e) => e.stopPropagation()}
                                disabled={busy !== ''}
                                title="Сохранить баллы и итоговую оценку въ вѣдомость защиты"
                                className={BTN_LATUN}
                              >
                                {busy === `gr-${s.student_id}` ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Save className="w-3.5 h-3.5" />}
                                сохранить
                              </button>
                              {day && (
                                <span className="text-xs text-muted-foreground font-quote italic ml-auto">
                                  записанъ на {fmtDay(days.find((d) => d.id === day.defense_day_id)?.day_date ?? '')}
                                </span>
                              )}
                            </div>
                          </div>
                        </Collapse>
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
