'use client'

/* ── Шагъ 7. «Защита» наставника: комиссія и маршрутъ своихъ студентовъ ──
   По схеме: наставник въ комиссии предзащиты въноситъ своё решеніе;
   свои студенты видны маршрутомъ (предзащита → библиотека → сшиваніе →
   подпись → запись → оценка) — только для свѣденія, правятъ его
   студентъ и канцелярія. */

import { createClient } from '@/lib/supabase/client'
import NoticeToast, { type Notice } from '@/components/notice-toast'
import { useState, useEffect } from 'react'
import { Loader2, Save, CheckCircle2, PencilLine } from 'lucide-react'
import { savePredefense } from './actions'

type Asg = {
  id: string
  cycle_id: string
  student_id: string
  slot: number
  decision: string
  comment: string | null
  updated_at: string | null
  student: { full_name: string } | null
}
type MyAppRow = { cycle_id: string; student_id: string; final_title: string | null; student: { full_name: string } | null; topic: { title: string } | null }
type Rec = {
  student_id: string
  library_sent_at: string | null
  library_signed_at: string | null
  bound_at: string | null
  head_signed_at: string | null
  score: number | null
  grade: number | null
}
type Pre = { student_id: string; decision: string }
type Booking = { student_id: string; defense_day_id: string }
type Day = { id: string; day_date: string }
type Draft = { decision: string; comment: string }

const fmtDay = (d: string) =>
  new Date(d).toLocaleDateString('ru-RU', { day: 'numeric', month: 'long' })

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

function PageHeader() {
  return (
    <div className="flex flex-wrap items-start justify-between gap-4 animate-fade-up">
      <div className="pt-1">
        <p className="font-display text-[10px] tracking-[0.36em] text-muted-foreground">
          РАЗДЕЛЪ VII · ЗАЩИТА
        </p>
        <h1 className="font-display text-3xl font-bold tracking-tight mt-2 [text-shadow:0_1px_0_rgba(255,255,255,0.6)]">
          Защита
        </h1>
        <p className="font-quote italic text-muted-foreground mt-2">
          комиссія предзащиты и маршрутъ своихъ студентовъ
        </p>
      </div>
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

export default function SupervisorDefensePage() {
  const [loading, setLoading] = useState(true)
  const [busy, setBusy] = useState('')
  const [toast, setToast] = useState<Notice>(null)

  const [asgs, setAsgs] = useState<Asg[]>([])
  const [cycleNames, setCycleNames] = useState<Map<string, string>>(new Map())
  const [students, setStudents] = useState<Map<string, {
    name: string
    cycleId: string
    title: string
    verdict: string
    rec: Rec | null
    day: string | null
  }>>(new Map())
  const [drafts, setDrafts] = useState<Record<string, Draft>>({})

  const say = (ok: boolean, text: string) => setToast({ type: ok ? 'ok' : 'err', text })

  const loadAll = async () => {
    const supabase = createClient()
    const { data: { user } } = await supabase.auth.getUser()
    if (!user) {
      setLoading(false)
      return
    }

    /* ── 1. Мои карточки комиссіи ── */
    const { data: rows } = await supabase
      .from('predefense_assignments')
      .select('id, cycle_id, student_id, slot, decision, comment, updated_at, student:profiles!predefense_assignments_student_id_fkey(full_name)')
      .eq('supervisor_id', user.id)
    const list = (rows as unknown as Asg[]) ?? []
    setAsgs(list)

    const draftState: Record<string, Draft> = {}
    for (const r of list) {
      draftState[r.id] = { decision: r.decision ?? 'pending', comment: r.comment ?? '' }
    }
    setDrafts(draftState)

    /* ── 2. Мои студенты и ихъ маршрутъ ── */
    const { data: apps } = await supabase
      .from('applications')
      .select('cycle_id, student_id, final_title, student:profiles!applications_student_id_fkey(full_name), topic:topics!inner(title, supervisor_id)')
      .eq('topic.supervisor_id', user.id)
      .in('status', ['approved', 'published'])
    const appList = (apps as unknown as MyAppRow[]) ?? []
    const studentIds = [...new Set(appList.map((a) => a.student_id))]
    const cycleIds = [...new Set([...appList.map((a) => a.cycle_id), ...list.map((a) => a.cycle_id)])]

    if (studentIds.length > 0) {
      const [recs, pres, books, cys, dys] = await Promise.all([
        supabase.from('defense_records')
          .select('student_id, library_sent_at, library_signed_at, bound_at, head_signed_at, score, grade')
          .in('student_id', studentIds),
        supabase.from('predefense_assignments')
          .select('student_id, decision')
          .in('student_id', studentIds),
        supabase.from('defense_bookings')
          .select('student_id, defense_day_id')
          .in('student_id', studentIds),
        supabase.from('cycles').select('id, name').in('id', cycleIds),
        supabase.from('defense_days').select('id, day_date'),
      ])

      const recMap = new Map<string, Rec>()
      for (const r of (recs.data as unknown as Rec[]) ?? []) recMap.set(r.student_id, r)
      const preMap = new Map<string, string[]>()
      for (const p of (pres.data as unknown as Pre[]) ?? []) {
        preMap.set(p.student_id, [...(preMap.get(p.student_id) ?? []), p.decision])
      }
      const bookMap = new Map<string, string>()
      for (const b of (books.data as unknown as Booking[]) ?? []) bookMap.set(b.student_id, b.defense_day_id)
      const dayMap = new Map<string, string>()
      for (const d of (dys.data as unknown as Day[]) ?? []) dayMap.set(d.id, d.day_date)
      const nameMap = new Map<string, string>()
      for (const c of cys.data ?? []) nameMap.set(c.id, c.name)
      setCycleNames(nameMap)

      const sm = new Map<string, {
        name: string
        cycleId: string
        title: string
        verdict: string
        rec: Rec | null
        day: string | null
      }>()
      for (const a of appList) {
        const decisions = preMap.get(a.student_id) ?? []
        const v = decisions.length >= 3 && decisions.every((x) => x === 'admitted')
          ? 'admitted'
          : decisions.some((x) => x === 'rework')
            ? 'rework'
            : decisions.length > 0 ? 'pending' : 'none'
        const booking = bookMap.get(a.student_id)
        sm.set(`${a.cycle_id}:${a.student_id}`, {
          name: a.student?.full_name ?? '—',
          cycleId: a.cycle_id,
          title: a.final_title || a.topic?.title || '',
          verdict: v,
          rec: recMap.get(a.student_id) ?? null,
          day: booking ? dayMap.get(booking) ?? null : null,
        })
      }
      setStudents(sm)
    } else {
      setStudents(new Map())
      const cys = await supabase.from('cycles').select('id, name').in('id', cycleIds)
      const nameMap = new Map<string, string>()
      for (const c of cys.data ?? []) nameMap.set(c.id, c.name)
      setCycleNames(nameMap)
    }

    setLoading(false)
  }

  useEffect(() => {
    loadAll()
  }, [])

  const save = async (id: string) => {
    const d = drafts[id]
    if (!d) return
    setBusy(id)
    const decision = d.decision === 'admitted' ? 'admitted' : d.decision === 'rework' ? 'rework' : null
    const res = await savePredefense(id, decision, d.comment)
    say(res.ok, res.message ?? (res.ok ? 'Сохранено' : 'Ошибка'))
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
      <PageHeader />
      <NoticeToast notice={toast} onClose={() => setToast(null)} />

      {/* ── Мои карточки комиссіи ── */}
      <div className="relative border border-[#B08D46]/50 bg-card p-1.5 shadow-[0_1px_2px_rgba(43,33,24,0.06),0_18px_44px_-22px_rgba(43,33,24,0.3)] animate-fade-up">
        <Corners />
        <div className="border border-border px-7 py-6">
          <p className="font-display text-[10px] tracking-[0.3em] text-muted-foreground uppercase pb-3 border-b border-border">
            Предзащита · мои карточки комиссіи
          </p>
          {asgs.length === 0 ? (
            <p className="font-quote italic text-sm text-muted-foreground py-8 text-center">
              Канцелярія ещё не назначила васъ въ комиссию предзащиты.
            </p>
          ) : (
            <div className="mt-4 space-y-3">
              {asgs.map((a) => {
                const d = drafts[a.id]
                const savedDecision = a.decision ?? 'pending'
                const dirty = !!d && (d.decision !== savedDecision || (d.comment ?? '') !== (a.comment ?? ''))
                return (
                  <div
                    key={a.id}
                    className="border border-[#B08D46]/50 bg-background/40 px-5 py-4 animate-fade-up"
                    style={{ animationDelay: `${Math.max(0, asgs.findIndex((x) => x.id === a.id)) * 80}ms` }}
                  >
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="font-display text-[10px] uppercase tracking-[0.18em] text-[#8C2F1B]">
                        слотъ №{a.slot}
                      </span>
                      <span className="font-quote text-[15px] font-bold">{a.student?.full_name ?? '—'}</span>
                      {cycleNames.get(a.cycle_id) && (
                        <span className="text-xs text-muted-foreground font-quote italic">
                          циклъ «{cycleNames.get(a.cycle_id)}»
                        </span>
                      )}
                      {a.decision === 'admitted' ? (
                        <Chip label="допущенъ" cls={OK} />
                      ) : a.decision === 'rework' ? (
                        <Chip label="на доработку" cls={WARN} />
                      ) : (
                        <Chip label="ожидаетъ" cls={NEUTRAL} />
                      )}
                    </div>

                    <div className="mt-3 grid md:grid-cols-[180px_1fr] gap-2">
                      <select
                        value={d?.decision ?? 'pending'}
                        onChange={(e) => setDrafts((s) => ({ ...s, [a.id]: { ...s[a.id], decision: e.target.value } }))}
                        title="Решеніе по предзащитѣ"
                        className="h-9 text-sm border border-[#B08D46]/60 bg-card px-2"
                      >
                        <option value="pending">—</option>
                        <option value="admitted">допущенъ</option>
                        <option value="rework">на доработку</option>
                      </select>
                      <textarea
                        value={d?.comment ?? ''}
                        onChange={(e) => setDrafts((s) => ({ ...s, [a.id]: { ...s[a.id], comment: e.target.value } }))}
                        placeholder="Замечанія (доработка передъ защитой)"
                        rows={2}
                        className="text-sm border border-[#B08D46]/60 bg-card px-3 py-2 resize-none"
                      />
                    </div>

                    {/* индикаторъ сохраненія (идиома «Ревью кода») */}
                    {dirty ? (
                      <p className="font-quote italic text-xs text-[#8A6B2F] mt-1.5 flex items-center gap-1.5">
                        <PencilLine className="w-3.5 h-3.5" />
                        въ полѣ есть несохранённые правки — нажмите «сохранить»
                      </p>
                    ) : savedDecision !== 'pending' ? (
                      <p className="font-quote italic text-xs text-[#3E5A30] mt-1.5 flex items-center gap-1.5">
                        <CheckCircle2 className="w-3.5 h-3.5" />
                        решеніе сохранено{a.updated_at ? ` · ${fmtStamp(a.updated_at)}` : ''}
                      </p>
                    ) : null}

                    <button
                      onClick={() => save(a.id)}
                      disabled={busy !== ''}
                      title="Сохранить решеніе — студентъ увидитъ его въ разделѣ «Защита»"
                      className="mt-2 inline-flex items-center gap-1.5 h-8 px-3 font-display text-[10px] uppercase tracking-[0.18em] border border-[#6E2415] bg-[#8C2F1B] text-[#F3EDDF] transition-all duration-200 hover:bg-[#7A2715] active:scale-[0.99] disabled:opacity-40 disabled:cursor-not-allowed"
                    >
                      {busy === a.id ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Save className="w-3.5 h-3.5" />}
                      сохранить
                    </button>
                  </div>
                )
              })}
            </div>
          )}
        </div>
      </div>

      {/* ── Маршрутъ моихъ студентовъ ── */}
      <div className="relative border border-[#B08D46]/50 bg-card p-1.5 shadow-[0_1px_2px_rgba(43,33,24,0.06),0_18px_44px_-22px_rgba(43,33,24,0.3)] animate-fade-up">
        <Corners />
        <div className="border border-border px-7 py-6">
          <p className="font-display text-[10px] tracking-[0.3em] text-muted-foreground uppercase pb-3 border-b border-border">
            Защита · маршрутъ моихъ студентовъ
          </p>
          {students.size === 0 ? (
            <p className="font-quote italic text-sm text-muted-foreground py-8 text-center">
              Утверждённыхъ студентовъ въ этомъ циклѣ нетъ.
            </p>
          ) : (
            <div className="mt-4 space-y-3">
              {[...students.entries()].map(([key, s], i) => {
                const r = s.rec
                return (
                  <div
                    key={key}
                    className="border border-[#B08D46]/50 bg-background/40 px-5 py-4 animate-fade-up"
                    style={{ animationDelay: `${i * 80}ms` }}
                  >
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="font-quote text-[15px] font-bold">{s.name}</span>
                      {cycleNames.get(s.cycleId) && (
                        <span className="text-xs text-muted-foreground font-quote italic">
                          циклъ «{cycleNames.get(s.cycleId)}»
                        </span>
                      )}
                    </div>
                    <p className="text-xs text-muted-foreground mt-1">{s.title}</p>
                    <div className="mt-3 flex flex-wrap items-center gap-2">
                      {s.verdict === 'admitted' ? (
                        <Chip label="предзащита: допущенъ" cls={OK} />
                      ) : s.verdict === 'rework' ? (
                        <Chip label="предзащита: на доработку" cls={WARN} />
                      ) : s.verdict === 'pending' ? (
                        <Chip label="предзащита: ожидаетъ" cls={NEUTRAL} />
                      ) : (
                        <Chip label="предзащита: комиссія не назначена" cls={NEUTRAL} />
                      )}
                      <Chip
                        label={r?.library_signed_at ? 'библиотека: подписано' : 'библиотека: —'}
                        cls={r?.library_signed_at ? OK : NEUTRAL}
                      />
                      <Chip label={r?.head_signed_at ? 'подписано зав. кафедрой' : 'подписи нетъ'} cls={r?.head_signed_at ? OK : NEUTRAL} />
                      <Chip label={s.day ? `записанъ: ${fmtDay(s.day)}` : 'не записанъ'} cls={s.day ? OK : NEUTRAL} />
                      <Chip
                        label={r?.grade != null ? `оценка: ${r.grade}${r.score != null ? ` (${r.score} б.)` : ''}` : 'оценки нетъ'}
                        cls={r?.grade != null ? OK : NEUTRAL}
                      />
                    </div>
                  </div>
                )
              })}
            </div>
          )}
        </div>
      </div>
    </div>
  )
}
