'use client'

/* ── Шаги 7–8. Печатные документы ──
   Маршрут вне «Журнала» (без меню) — чистый листъ A4 для печати в PDF:
   /print/bibliography?cycle=…        — списокъ литературы по ГОСТ Р 7.0.5-2008
                                        для библиотеки (sendTask на дорожкѣ
                                        студента),
   /print/gradesheet?cycle=…          — вѣдомость защитъ (канцелярія),
   /print/topic-change?change=…       — заявленіе о сменѣ темы (шагъ 8):
                                        студентъ печатаетъ и подписываетъ,
                                        възы руководителя и зав. кафедрой —
                                        на бумагѣ,
   /print/order-change?co=…           — проектъ приказа-измененія (канцелярія)
                                        въ видѣ №334-ст / №516-ст.
   Титульный листъ и заданіе — официальные .doc бланки кафедры
   (public/templates), въ системѣ не генерируются. Студент печатает
   свой списокъ; руководитель — своих студентов (?student=… проверяется
   по темам). Печатные документы — на современной орфографии (подачные
   документы вуза). */

import { createClient } from '@/lib/supabase/client'
import { useState, useEffect, Suspense } from 'react'
import { useParams, useSearchParams } from 'next/navigation'
import { Loader2, Printer } from 'lucide-react'
import { buildGostLine } from '@/lib/gost'

type BibItem = {
  position: number
  kind: string
  authors: string
  title: string
  source: string | null
  year: number | null
  url: string | null
}
type SheetRow = { name: string; title: string; supervisor: string; day: string | null; score: number | null; grade: number | null }
type ChangeDoc = { studentName: string; oldTitle: string; newTitle: string; reason: string }
type OrderChangeItem = { name: string; oldTitle: string; newTitle: string; supervisor: string }
type OrderChangeDoc = { cycleName: string; orderNo: string | null; orderDate: string | null; items: OrderChangeItem[] }

type DocKind = 'bibliography' | 'gradesheet' | 'topic-change' | 'order-change'
const DOCS: DocKind[] = ['bibliography', 'gradesheet', 'topic-change', 'order-change']

const A4: React.CSSProperties = {
  width: '210mm',
  minHeight: '297mm',
  padding: '25mm 20mm',
  margin: '0 auto',
  background: '#fff',
  color: '#111',
  fontFamily: 'var(--font-journal-body), Georgia, serif',
  fontSize: '14pt',
  lineHeight: 1.6,
}

function PrintInner() {
  const params = useParams<{ doc: string }>()
  const search = useSearchParams()
  const rawDoc = params?.doc ?? ''
  const doc: DocKind | null = DOCS.includes(rawDoc as DocKind) ? (rawDoc as DocKind) : null
  const cycleId = search?.get('cycle') ?? ''
  const studentParam = search?.get('student') ?? ''
  const changeParam = search?.get('change') ?? ''
  const coParam = search?.get('co') ?? ''

  const [loading, setLoading] = useState(true)
  const [denied, setDenied] = useState(false)
  const [topicTitle, setTopicTitle] = useState('')
  const [authorName, setAuthorName] = useState('')
  const [bibLines, setBibLines] = useState<string[]>([])
  const [sheetRows, setSheetRows] = useState<SheetRow[]>([])
  const [cycleName, setCycleName] = useState('')
  const [changeDoc, setChangeDoc] = useState<ChangeDoc | null>(null)
  const [orderChangeDoc, setOrderChangeDoc] = useState<OrderChangeDoc | null>(null)

  useEffect(() => {
    const load = async () => {
      const supabase = createClient()
      if (!doc) {
        setDenied(true)
        setLoading(false)
        return
      }
      const { data: { user } } = await supabase.auth.getUser()
      const needCycle = doc === 'bibliography' || doc === 'gradesheet'
      const hasParam =
        (doc === 'bibliography' || doc === 'gradesheet') ? !!cycleId
        : doc === 'topic-change' ? !!changeParam
        : doc === 'order-change' ? !!coParam
        : false
      if (!user || !hasParam || (needCycle && !cycleId)) {
        setDenied(true)
        setLoading(false)
        return
      }

      const { data: me } = await supabase
        .from('profiles')
        .select('role')
        .eq('id', user.id)
        .single()
      if (!me) {
        setDenied(true)
        setLoading(false)
        return
      }
      const role = me.role ?? 'student'
      const chancery = role === 'secretary' || role === 'deputy' || role === 'head'

      /* ── Вѣдомость защитъ: только канцелярія ── */
      if (doc === 'gradesheet') {
        if (!chancery) {
          setDenied(true)
          setLoading(false)
          return
        }
        const [apps, cy, recs, books, dys] = await Promise.all([
          supabase
            .from('applications')
            .select('student_id, final_title, student:profiles!applications_student_id_fkey(full_name), topic:topics(title, supervisor_id)')
            .eq('cycle_id', cycleId)
            .in('status', ['approved', 'published']),
          supabase.from('cycles').select('name').eq('id', cycleId).maybeSingle(),
          supabase.from('defense_records').select('student_id, score, grade').eq('cycle_id', cycleId),
          supabase.from('defense_bookings').select('student_id, defense_day_id').eq('cycle_id', cycleId),
          supabase.from('defense_days').select('id, day_date').eq('cycle_id', cycleId),
        ])

        const list = (apps.data as unknown as {
          student_id: string
          final_title: string | null
          student: { full_name: string } | null
          topic: { title: string; supervisor_id: string | null } | null
        }[]) ?? []

        /* ФИО руководителей — догрузка по profiles */
        const supIds = [...new Set(list.map((r) => r.topic?.supervisor_id).filter(Boolean))] as string[]
        let supNames = new Map<string, string>()
        if (supIds.length > 0) {
          const { data: sups } = await supabase
            .from('profiles')
            .select('id, full_name')
            .in('id', supIds)
          supNames = new Map((sups ?? []).map((p) => [p.id, p.full_name]))
        }

        const recList: { student_id: string; score: number | null; grade: number | null }[] =
          (recs.data as { student_id: string; score: number | null; grade: number | null }[]) ?? []
        const dayList: { id: string; day_date: string }[] =
          (dys.data as { id: string; day_date: string }[]) ?? []
        const bookList: { student_id: string; defense_day_id: string }[] =
          (books.data as { student_id: string; defense_day_id: string }[]) ?? []
        const recMap = new Map(recList.map((r) => [r.student_id, r]))
        const dayMap = new Map(dayList.map((d) => [d.id, d.day_date]))
        const bookMap = new Map(bookList.map((b) => [b.student_id, b.defense_day_id]))
        const fmtDay = (d: string) =>
          new Date(d).toLocaleDateString('ru-RU', { day: 'numeric', month: 'long', year: 'numeric' })

        const rows: SheetRow[] = list.map((r) => {
          const rec = recMap.get(r.student_id)
          return {
            name: r.student?.full_name ?? '—',
            title: r.final_title || r.topic?.title || '—',
            supervisor: r.topic?.supervisor_id ? supNames.get(r.topic.supervisor_id) ?? '—' : '—',
            day: bookMap.has(r.student_id) ? fmtDay(dayMap.get(bookMap.get(r.student_id) ?? '') ?? '') : null,
            score: rec?.score ?? null,
            grade: rec?.grade ?? null,
          }
        }).sort((a, b) => a.name.localeCompare(b.name, 'ru'))

        setSheetRows(rows)
        setCycleName(cy.data?.name ?? '')
        setLoading(false)
        return
      }

      /* ── Заявленіе о сменѣ темы: свой студентъ / канцелярія / самъ студентъ ── */
      if (doc === 'topic-change') {
        const { data: row } = await supabase
          .from('topic_changes')
          .select('student_id, old_title, new_title, reason, student:profiles!topic_changes_student_id_fkey(full_name)')
          .eq('id', changeParam)
          .maybeSingle()

        const rec = row as unknown as {
          student_id: string
          old_title: string
          new_title: string
          reason: string
          student: { full_name: string } | null
        } | null

        if (!rec) {
          setDenied(true)
          setLoading(false)
          return
        }
        if (rec.student_id !== user.id && !chancery) {
          if (role === 'supervisor') {
            /* свой ли студентъ: связка студентъ→тема черезъ подачи */
            const { data: own } = await supabase
              .from('applications')
              .select('id, topic:topics(supervisor_id)')
              .eq('student_id', rec.student_id)
              .limit(20)
            const ownRow = (own as { topic: { supervisor_id: string } | null }[] | null)
              ?.find((r) => r.topic?.supervisor_id === user.id) ?? null
            if (!ownRow) {
              setDenied(true)
              setLoading(false)
              return
            }
          } else {
            setDenied(true)
            setLoading(false)
            return
          }
        }

        setChangeDoc({
          studentName: rec.student?.full_name ?? '',
          oldTitle: rec.old_title,
          newTitle: rec.new_title,
          reason: rec.reason,
        })
        setLoading(false)
        return
      }

      /* ── Приказъ-измененіе: только канцелярія ── */
      if (doc === 'order-change') {
        if (!chancery) {
          setDenied(true)
          setLoading(false)
          return
        }
        const { data: co } = await supabase
          .from('change_orders')
          .select('order_no, order_date, cycle:cycles(name)')
          .eq('id', coParam)
          .maybeSingle()

        const coRow = co as unknown as {
          order_no: string | null
          order_date: string | null
          cycle: { name: string } | null
        } | null
        if (!coRow) {
          setDenied(true)
          setLoading(false)
          return
        }

        const { data: itemsData } = await supabase
          .from('topic_changes')
          .select('id, application_id, old_title, new_title, student:profiles!topic_changes_student_id_fkey(full_name)')
          .eq('change_order_id', coParam)
          .order('created_at')

        const rawItems = (itemsData as unknown as {
          id: string
          application_id: string
          old_title: string
          new_title: string
          student: { full_name: string } | null
        }[]) ?? []

        /* руководитель пункта — черезъ подачу → тему */
        const out: OrderChangeItem[] = []
        for (const it of rawItems) {
          const { data: app } = await supabase
            .from('applications')
            .select('topic:topics(supervisor_id)')
            .eq('id', it.application_id)
            .maybeSingle()
          const supId = (app as { topic: { supervisor_id: string } | null } | null)?.topic?.supervisor_id
          let supName = '—'
          if (supId) {
            const { data: p } = await supabase
              .from('profiles')
              .select('full_name')
              .eq('id', supId)
              .maybeSingle()
            supName = p?.full_name ?? '—'
          }
          out.push({
            name: it.student?.full_name ?? '—',
            oldTitle: it.old_title,
            newTitle: it.new_title,
            supervisor: supName,
          })
        }

        setOrderChangeDoc({
          cycleName: coRow.cycle?.name ?? '',
          orderNo: coRow.order_no,
          orderDate: coRow.order_date,
          items: out,
        })
        setLoading(false)
        return
      }

      /* ── Списокъ литературы: студентъ свой, наставникъ и канцелярія — своихъ (?student=) ── */
      let studentId = user.id
      if (studentParam && studentParam !== user.id) {
        if (chancery) {
          studentId = studentParam
        } else if (role === 'supervisor') {
          /* свой ли студентъ: связка студентъ→тема черезъ подачи (шаги 3–4) */
          const { data: own } = await supabase
            .from('applications')
            .select('id, topic:topics(supervisor_id)')
            .eq('student_id', studentParam)
            .limit(20)
          const ownRow = (own as { topic: { supervisor_id: string } | null }[] | null)
            ?.find((r) => r.topic?.supervisor_id === user.id) ?? null
          if (!ownRow) {
            setDenied(true)
            setLoading(false)
            return
          }
          studentId = studentParam
        } else {
          setDenied(true)
          setLoading(false)
          return
        }
      } else if (role !== 'student' && !chancery) {
        setDenied(true)
        setLoading(false)
        return
      }

      const [a, bib, me2] = await Promise.all([
        supabase
          .from('applications')
          .select('final_title, topic:topics(title)')
          .eq('cycle_id', cycleId)
          .eq('student_id', studentId)
          .in('status', ['approved', 'published'])
          .limit(1)
          .maybeSingle(),
        supabase
          .from('bibliography_items')
          .select('position, kind, authors, title, source, year, url')
          .eq('cycle_id', cycleId)
          .eq('student_id', studentId)
          .order('position'),
        supabase.from('profiles').select('full_name').eq('id', studentId).maybeSingle(),
      ])

      const aRow = a.data as unknown as { final_title: string | null; topic: { title: string } | null } | null
      setAuthorName(me2.data?.full_name ?? '')
      setTopicTitle(aRow?.final_title || aRow?.topic?.title || '')
      const lines = ((bib.data as unknown as BibItem[]) ?? [])
        .sort((x, y) => x.position - y.position)
        .map((it) => buildGostLine(it))
      setBibLines(lines)
      setLoading(false)
    }
    load()
  }, [cycleId, studentParam, doc])

  if (loading) {
    return (
      <div className="flex items-center justify-center py-24 gap-3">
        <Loader2 className="w-5 h-5 animate-spin text-[#8C2F1B]" />
        <span className="text-sm text-muted-foreground">Готовлю документъ…</span>
      </div>
    )
  }

  if (denied) {
    return (
      <div className="flex items-center justify-center py-24">
        <p className="text-sm text-muted-foreground">Документъ не доступенъ: нетъ правъ или не указанъ циклъ.</p>
      </div>
    )
  }

  return (
    <div style={{ background: '#E8E3D8', minHeight: '100vh', padding: '24px 0' }}>
      <div className="no-print" style={{ maxWidth: '210mm', margin: '0 auto 16px', display: 'flex', justifyContent: 'flex-end' }}>
        <button
          onClick={() => window.print()}
          className="inline-flex items-center gap-1.5 h-9 px-4 font-display text-[10px] uppercase tracking-[0.18em] border border-[#6E2415] bg-[#8C2F1B] text-[#F3EDDF] transition-all duration-200 hover:bg-[#7A2715]"
        >
          <Printer className="w-3.5 h-3.5" />
          печать / сохранить какъ PDF
        </button>
      </div>

      {doc === 'bibliography' && (
        <div style={A4}>
          <div style={{ textAlign: 'center', fontSize: '13pt' }}>
            <p style={{ margin: 0, fontWeight: 700, fontSize: '15pt' }}>СПИСОК ЛИТЕРАТУРЫ</p>
            <p style={{ margin: '8pt 0 0' }}>к выпускной квалификационной работе бакалавра</p>
            <p style={{ margin: '4pt 0 0', fontWeight: 700 }}>{authorName || '________________________'}</p>
            <p style={{ margin: '4pt 0 0' }}>на тему: «{topicTitle || '________________________'}»</p>
          </div>
          <div style={{ marginTop: '18mm', fontSize: '13pt' }}>
            {bibLines.length > 0 ? (
              <ol style={{ margin: 0, paddingLeft: '20pt' }}>
                {bibLines.map((line, i) => (
                  <li key={i} style={{ marginBottom: '8pt', lineHeight: 1.5 }}>{line}</li>
                ))}
              </ol>
            ) : (
              <p style={{ margin: 0 }}>________________________</p>
            )}
          </div>
          <div style={{ marginTop: '45mm', fontSize: '12pt' }}>
            <p style={{ margin: 0 }}>
              Список проверен и подписан библиотекой:
            </p>
            <p style={{ margin: '10pt 0 0' }}>
              ____________________ / ______________________________ /
            </p>
            <p style={{ margin: '10pt 0 0' }}>Дата: «____» ______________ 20____ г.</p>
          </div>
        </div>
      )}

      {doc === 'topic-change' && changeDoc && (
        <div style={A4}>
          <div style={{ display: 'flex', justifyContent: 'flex-end' }}>
            <div style={{ width: '48%', fontSize: '12pt', lineHeight: 1.45 }}>
              <p style={{ margin: 0 }}>Заведующему кафедрой САПРиПК</p>
              <p style={{ margin: 0 }}>Волгоградского государственного</p>
              <p style={{ margin: 0 }}>технического университета</p>
              <p style={{ margin: '8pt 0 0' }}>студента группы ______________</p>
              <p style={{ margin: 0 }}>{changeDoc.studentName || '________________________________'}</p>
            </div>
          </div>
          <p style={{ margin: '20mm 0 0', textAlign: 'center', fontWeight: 700, fontSize: '15pt', letterSpacing: '2pt' }}>
            ЗАЯВЛЕНИЕ
          </p>
          <div style={{ marginTop: '14mm', fontSize: '13pt' }}>
            <p style={{ margin: 0 }}>Прошу изменить тему выпускной квалификационной работы</p>
            <p style={{ margin: '8pt 0 0' }}>с «{changeDoc.oldTitle}»</p>
            <p style={{ margin: '8pt 0 0' }}>на «{changeDoc.newTitle}»</p>
            <p style={{ margin: '8pt 0 0' }}>в связи с {changeDoc.reason}</p>
            <p style={{ margin: '14pt 0 0' }}>Тема закреплена приказом № ____________ от «____» ____________ 20____ г.</p>
          </div>
          <div style={{ marginTop: '32mm', fontSize: '12pt' }}>
            <p style={{ margin: 0 }}>
              Студент&nbsp;&nbsp;______________________ / {changeDoc.studentName || '______________________'} /&nbsp;&nbsp;«____» ____________ 20____ г.
            </p>
            <p style={{ margin: '14pt 0 0' }}>
              Руководитель&nbsp;&nbsp;______________________ / ______________________________ /
            </p>
            <p style={{ margin: '14pt 0 0' }}>
              Заведующий кафедрой&nbsp;&nbsp;______________________ / ______________________________ /
            </p>
          </div>
        </div>
      )}

      {doc === 'order-change' && orderChangeDoc && (
        <div style={{ ...A4, fontSize: '12pt' }}>
          <div style={{ textAlign: 'center', fontSize: '10pt', lineHeight: 1.4 }}>
            <p style={{ margin: 0, fontWeight: 700 }}>МИНИСТЕРСТВО НАУКИ И ВЫСШЕГО ОБРАЗОВАНИЯ РОССИЙСКОЙ ФЕДЕРАЦИИ</p>
            <p style={{ margin: '4pt 0 0' }}>Федеральное государственное бюджетное образовательное учреждение высшего образования</p>
            <p style={{ margin: '4pt 0 0', fontWeight: 700, fontSize: '12pt' }}>«Волгоградский государственный технический университет»</p>
          </div>
          <p style={{ margin: '18mm 0 0', textAlign: 'center', fontWeight: 700, fontSize: '16pt', letterSpacing: '2pt' }}>
            ПРИКАЗ
          </p>
          <div style={{ display: 'flex', justifyContent: 'space-between', marginTop: '8mm', fontSize: '12pt' }}>
            <span>«____» ______________ 20____ г.</span>
            <span>№ {orderChangeDoc.orderNo ?? '______________'}</span>
          </div>
          <p style={{ margin: '12mm 0 0', textAlign: 'center', fontWeight: 700, fontSize: '13pt' }}>
            О внесении изменений в приказ об утверждении тем<br />
            выпускных квалификационных работ
          </p>
          <div style={{ marginTop: '12mm', fontSize: '13pt' }}>
            <p style={{ margin: 0 }}>
              Внести в приказ № ____________ от «____» ____________ 20____ г. следующие изменения:
            </p>
            <ol style={{ margin: '10pt 0 0', paddingLeft: '22pt', lineHeight: 1.55 }}>
              {orderChangeDoc.items.map((it, i) => (
                <li key={i} style={{ marginBottom: '8pt' }}>
                  Студенту(ке) {it.name} исключить тему «{it.oldTitle}» и включить тему «{it.newTitle}» (руководитель {it.supervisor}).
                </li>
              ))}
            </ol>
            <p style={{ margin: '14pt 0 0' }}>
              Основание: заявления студентов, согласование заведующего кафедрой.
            </p>
          </div>
          <div style={{ marginTop: '34mm', fontSize: '12pt' }}>
            <p style={{ margin: 0 }}>
              И.о. ректора ____________________ / ______________________________ /
            </p>
          </div>
        </div>
      )}

      {doc === 'gradesheet' && (
        <div style={{ ...A4, fontSize: '12pt' }}>
          <div style={{ textAlign: 'center' }}>
            <p style={{ margin: 0, fontWeight: 700, fontSize: '14pt' }}>ВЕДОМОСТЬ ЗАЩИТЫ</p>
            <p style={{ margin: '6pt 0 0' }}>выпускных квалификационных работ</p>
            <p style={{ margin: '4pt 0 0' }}>цикл «{cycleName || '________________________'}»</p>
          </div>
          <table style={{ width: '100%', borderCollapse: 'collapse', marginTop: '14mm', fontSize: '11pt' }}>
            <thead>
              <tr>
                {['№', 'Студент', 'Тема', 'Руководитель', 'Дата защиты', 'Баллы', 'Оценка'].map((h) => (
                  <th key={h} style={{ border: '1px solid #111', padding: '5pt 6pt', fontWeight: 700, textAlign: 'left' }}>
                    {h}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {(sheetRows.length > 0 ? sheetRows : [{ name: '', title: '', supervisor: '', day: null, score: null, grade: null }]).map((r, i) => (
                <tr key={i}>
                  <td style={{ border: '1px solid #111', padding: '5pt 6pt' }}>{sheetRows.length > 0 ? i + 1 : ''}</td>
                  <td style={{ border: '1px solid #111', padding: '5pt 6pt' }}>{r.name}</td>
                  <td style={{ border: '1px solid #111', padding: '5pt 6pt' }}>{r.title}</td>
                  <td style={{ border: '1px solid #111', padding: '5pt 6pt' }}>{r.supervisor}</td>
                  <td style={{ border: '1px solid #111', padding: '5pt 6pt' }}>{r.day ?? '—'}</td>
                  <td style={{ border: '1px solid #111', padding: '5pt 6pt' }}>{r.score ?? '____'}</td>
                  <td style={{ border: '1px solid #111', padding: '5pt 6pt' }}>{r.grade ?? '____'}</td>
                </tr>
              ))}
            </tbody>
          </table>
          <div style={{ marginTop: '40mm', fontSize: '12pt' }}>
            <p style={{ margin: 0 }}>Заведующий кафедрой ____________________ / ______________________________ /</p>
            <p style={{ margin: '16pt 0 0' }}>Секретарь ____________________ / ______________________________ /</p>
          </div>
        </div>
      )}
    </div>
  )
}

export default function PrintPage() {
  return (
    <Suspense fallback={
      <div className="flex items-center justify-center py-24">
        <Loader2 className="w-5 h-5 animate-spin text-[#8C2F1B]" />
      </div>
    }>
      <PrintInner />
    </Suspense>
  )
}
