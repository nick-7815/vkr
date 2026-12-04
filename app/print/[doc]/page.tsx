'use client'

/* ── Шаги 7–8 + печатный проектъ приказа. Печатные документы ──
   Маршрут вне «Журнала» (без меню) — чистый листъ A4 для печати в PDF:
   /print/bibliography?cycle=…        — списокъ литературы по ГОСТ Р 7.0.5-2008
                                        для библиотеки (sendTask на дорожкѣ
                                        студента),
   /print/gradesheet?cycle=…          — вѣдомость защитъ (канцелярія),
   /print/topic-change?change=…       — заявленіе о сменѣ темы (шагъ 8):
                                        студентъ печатаетъ и подписываетъ,
                                        възы руководителя и зав. кафедрой —
                                        на бумагѣ,
   /print/order?order=…               — печатный проектъ основного приказа
                                        (канцелярія) по макету №1750-ст:
                                        шапка Минобрнауки/ВолгГТУ, ПРИКАЗЪ,
                                        городъ/дата/№, преамбула, таблица
                                        № / ФИО / тема / руководитель;
   /print/order-change?co=…           — проектъ приказа-измененія (канцелярія)
                                        въ видѣ №334-ст / №516-ст: пункты =
                                        номера строкъ студентовъ въ основномъ
                                        приказѣ, «изложить въ слѣдующей
                                        редакціи», основаніе — заявленія.
   /print/title-vkr?cycle=…           — титульный листъ пояснительной записки
                                        ВКР (бланкъ кафедры 2019: согласовано/
                                        утверждаю, авторъ, обозначеніе, группа,
                                        направленіе, консультанты, нормоконтролёр),
   /print/title-dp?cycle=…            — то же для ДП/ДР («специальность» въмѣсто
                                        «направленія», «руководитель работы
                                        (проекта)»),
   /print/assignment-vkr?cycle=…      — заданіе на ВКР (2 листа: утверждаю,
                                        студентъ/группа/тема, утверждена
                                        приказомъ, срокъ, исходные данные,
                                        содержаніе; листъ 2 — графматеріалъ
                                        1)…12), консультанты),
   /print/assignment-dp?cycle=…       — то же для ДП/ДР («специальная часть»,
                                        «утверждены приказомъ», «(проекта)»).
   Титулы и задания предзаполняются изъ БД (ФИО, тема, руководитель); графы
   безъ БД (кафедра, группа, направленіе, обозначеніе, исходные данные,
   содержаніе, графматеріалъ) — подчёркнутыя поля, вписываются при печатѣ.
   Оригинальные .doc бланки (public/templates) остаются запаснымъ путёмъ.
   Студент печатает свой списокъ; руководитель — своих студентов (?student=…
   проверяется по темам). Печатные документы — на современной орфографии
   (подачные документы вуза). № и дата реального приказа системой не хранятся —
   на форме это подчёркнутые поля, канцелярія вноситъ ихъ передъ печатью. */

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
type OrderChangeItem = { line: number | null; name: string; newTitle: string; supervisor: string }
type OrderChangeDoc = { orderNo: string | null; orderDate: string | null; items: OrderChangeItem[] }
type OrderRow = { line: number; name: string; title: string; supervisor: string }
type OrderDoc = { rows: OrderRow[] }
type StudDoc = { name: string; title: string; supervisor: string }

type DocKind =
  | 'bibliography' | 'gradesheet' | 'topic-change' | 'order-change' | 'order'
  | 'title-vkr' | 'title-dp' | 'assignment-vkr' | 'assignment-dp'
const DOCS: DocKind[] = [
  'bibliography', 'gradesheet', 'topic-change', 'order-change', 'order',
  'title-vkr', 'title-dp', 'assignment-vkr', 'assignment-dp',
]

/* Канонический порядок строк приказа — алфавитный по ФИО студента (какъ въ №1750-ст).
   Номеръ строки = номеръ пункта въ будущемъ приказе-измененіи, поэтому порядокъ общий
   для обеихъ печатныхъ формъ. */
function sortByName<T extends { name: string }>(rows: T[]): T[] {
  return [...rows].sort((a, b) => a.name.localeCompare(b.name, 'ru'))
}

/* ── бланковые примитивы титульного листа и задания: подчёркнутое поле + мелкая подпись под ним ── */
const ULINE: React.CSSProperties = {
  border: 'none',
  borderBottom: '1px solid #111',
  background: 'transparent',
  font: 'inherit',
  color: 'inherit',
  padding: '0 3pt',
}
const BLAB: React.CSSProperties = { margin: '1pt 0 0', fontSize: '7.5pt', color: '#555', lineHeight: 1.25 }

function Uin(props: { value?: string; on?: (v: string) => void; w?: string; ph?: string }) {
  return (
    <input
      value={props.value ?? ''}
      onChange={(e) => props.on?.(e.target.value)}
      placeholder={props.ph}
      style={{ ...ULINE, width: props.w ?? '100%', display: 'inline-block' }}
    />
  )
}
function Uta(props: { value: string; on: (v: string) => void; rows: number }) {
  return (
    <textarea
      value={props.value}
      onChange={(e) => props.on(e.target.value)}
      rows={props.rows}
      style={{ ...ULINE, width: '100%', resize: 'none', lineHeight: 1.6 }}
    />
  )
}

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
  const orderParam = search?.get('order') ?? ''

  const [loading, setLoading] = useState(true)
  const [denied, setDenied] = useState(false)
  const [topicTitle, setTopicTitle] = useState('')
  const [authorName, setAuthorName] = useState('')
  const [bibLines, setBibLines] = useState<string[]>([])
  const [sheetRows, setSheetRows] = useState<SheetRow[]>([])
  const [cycleName, setCycleName] = useState('')
  const [changeDoc, setChangeDoc] = useState<ChangeDoc | null>(null)
  const [orderChangeDoc, setOrderChangeDoc] = useState<OrderChangeDoc | null>(null)
  const [orderDoc, setOrderDoc] = useState<OrderDoc | null>(null)

  /* редактируемые реквизиты печатной формы (система №/дату не хранитъ):
     форма /print/order — №, дата, группа, преамбула, основаніе */
  const [orderNoInput, setOrderNoInput] = useState('')
  const [orderDateInput, setOrderDateInput] = useState('')
  const [orderGroup, setOrderGroup] = useState('ИВТ-463')
  const [orderPreamble, setOrderPreamble] = useState(
    'Студентам 4 курса очно-нормативной формы обучения по направлению 09.03.01 «Информатика и вычислительная техника» профиль «Системная инженерия» для подготовки выпускной квалификационной работы, в соответствии с темами, поданными студентами.'
  )
  const [orderBasis, setOrderBasis] = useState(
    'Основание: служебная записка заведующего кафедрой САПРиПК Щербакова М.В.'
  )
  /* форма /print/order-change — ссылка на основной приказъ (№ и дата) */
  const [changeRefNo, setChangeRefNo] = useState('')
  const [changeRefDate, setChangeRefDate] = useState('')

  /* ── титульный листъ и заданіе (?cycle=, опц. ?student=): ФИО/тема/руководитель изъ БД,
     остальныя графы — подчёркнутыя поля при печатѣ (въ БД ихъ нѣтъ) ── */
  const [studDoc, setStudDoc] = useState<StudDoc | null>(null)
  const [tWorkKind, setTWorkKind] = useState(
    doc === 'title-dp' ? 'дипломному проекту (работе)'
      : doc === 'assignment-dp' ? 'дипломный проект (работу)'
      : doc === 'assignment-vkr' ? 'выпускную квалификационную работу бакалавра'
      : 'выпускной квалификационной работе бакалавра'
  )
  const [tMeta, setTMeta] = useState({
    fac: '', dep: '', depCode: '', group: '', dir: '', desig: '',
    orderDate: '', orderNo: '', deadline: '', specPart: '', source: '', content: '',
    graph: Array<string>(12).fill(''),
  })
  const setM = (k: keyof typeof tMeta, v: string) => setTMeta((p) => ({ ...p, [k]: v }))
  const setG = (i: number, v: string) => setTMeta((p) => ({ ...p, graph: p.graph.map((x, j) => (j === i ? v : x)) }))

  useEffect(() => {
    const load = async () => {
      const supabase = createClient()
      if (!doc) {
        setDenied(true)
        setLoading(false)
        return
      }
      const { data: { user } } = await supabase.auth.getUser()
      const personal = doc === 'bibliography' || doc === 'title-vkr' || doc === 'title-dp' || doc === 'assignment-vkr' || doc === 'assignment-dp'
      const needCycle = personal || doc === 'gradesheet'
      const hasParam =
        (personal || doc === 'gradesheet') ? !!cycleId
        : doc === 'topic-change' ? !!changeParam
        : doc === 'order-change' ? !!coParam
        : doc === 'order' ? !!orderParam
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

      /* ── Приказъ-измененіе: только канцелярія ──
         Номера пунктовъ = номера строкъ студентовъ въ основномъ
         (опубликованномъ) приказѣ цикла — тотъ же алфавитный порядокъ,
         что и въ /print/order. Приказа съ этимъ составомъ нѣтъ на стендѣ —
         пунктъ печатается съ пустымъ номеромъ «____». */
      if (doc === 'order-change') {
        if (!chancery) {
          setDenied(true)
          setLoading(false)
          return
        }
        const { data: co } = await supabase
          .from('change_orders')
          .select('order_no, order_date, cycle_id')
          .eq('id', coParam)
          .maybeSingle()

        const coRow = co as unknown as {
          order_no: string | null
          order_date: string | null
          cycle_id: string
        } | null
        if (!coRow) {
          setDenied(true)
          setLoading(false)
          return
        }

        /* номера строкъ основного приказа: опубликованные приказы цикла →
           ихъ строки → студенты → алфавитный порядокъ → index app → строка */
        const { data: pubOrders } = await supabase
          .from('orders')
          .select('id')
          .eq('cycle_id', coRow.cycle_id)
          .eq('status', 'published')
        const pubIds = (pubOrders ?? []).map((o) => o.id)
        const lineIndex = new Map<string, number>()
        if (pubIds.length > 0) {
          const { data: oiRows } = await supabase
            .from('order_items')
            .select('application_id')
            .in('order_id', pubIds)
          const oiAppIds = [...new Set((oiRows ?? []).map((r) => r.application_id))]
          if (oiAppIds.length > 0) {
            const { data: pubApps } = await supabase
              .from('applications')
              .select('id, student:profiles!applications_student_id_fkey(full_name)')
              .in('id', oiAppIds)
            const sorted = sortByName(
              ((pubApps as unknown as { id: string; student: { full_name: string } | null }[]) ?? [])
                .map((r) => ({ id: r.id, name: r.student?.full_name ?? '—' }))
            )
            sorted.forEach((r, i) => lineIndex.set(r.id, i + 1))
          }
        }

        const { data: itemsData } = await supabase
          .from('topic_changes')
          .select('id, application_id, new_title, student:profiles!topic_changes_student_id_fkey(full_name)')
          .eq('change_order_id', coParam)
          .order('created_at')

        const rawItems = (itemsData as unknown as {
          id: string
          application_id: string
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
            line: lineIndex.get(it.application_id) ?? null,
            name: it.student?.full_name ?? '—',
            newTitle: it.new_title,
            supervisor: supName,
          })
        }
        out.sort((a, b) => (a.line ?? 9999) - (b.line ?? 9999))

        setOrderChangeDoc({
          orderNo: coRow.order_no,
          orderDate: coRow.order_date,
          items: out,
        })
        setLoading(false)
        return
      }

      /* ── Печатный проектъ основного приказа: только канцелярія ──
         Строки — собственный составъ приказа (order_items), порядокъ
         алфавитный; реквизиты №/дата — пустыя поля подъ вносъ. */
      if (doc === 'order') {
        if (!chancery) {
          setDenied(true)
          setLoading(false)
          return
        }
        const { data: ord } = await supabase
          .from('orders')
          .select('id')
          .eq('id', orderParam)
          .maybeSingle()
        if (!ord) {
          setDenied(true)
          setLoading(false)
          return
        }

        const { data: oiRows } = await supabase
          .from('order_items')
          .select('application_id')
          .eq('order_id', orderParam)
        const appIds = [...new Set((oiRows ?? []).map((r) => r.application_id))]

        const rows: OrderRow[] = []
        if (appIds.length > 0) {
          const { data: appsRows } = await supabase
            .from('applications')
            .select('id, final_title, student:profiles!applications_student_id_fkey(full_name), topic:topics(title, supervisor_id)')
            .in('id', appIds)

          const list = (appsRows as unknown as {
            id: string
            final_title: string | null
            student: { full_name: string } | null
            topic: { title: string; supervisor_id: string | null } | null
          }[]) ?? []

          const supIds = [...new Set(list.map((r) => r.topic?.supervisor_id).filter(Boolean))] as string[]
          const supNames = new Map<string, string>()
          if (supIds.length > 0) {
            const { data: sups } = await supabase
              .from('profiles')
              .select('id, full_name')
              .in('id', supIds)
            for (const p of (sups ?? [])) supNames.set(p.id, p.full_name)
          }

          for (const r of list) {
            rows.push({
              line: 0,
              name: r.student?.full_name ?? '—',
              title: r.final_title || r.topic?.title || '—',
              supervisor: r.topic?.supervisor_id ? supNames.get(r.topic.supervisor_id) ?? '—' : '—',
            })
          }
        }
        const sortedRows = sortByName(rows)
        sortedRows.forEach((r, i) => { r.line = i + 1 })

        setOrderDoc({ rows: sortedRows })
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
          .select('final_title, topic:topics(title, supervisor_id)')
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

      const aRow = a.data as unknown as { final_title: string | null; topic: { title: string; supervisor_id: string | null } | null } | null
      const docTitle = aRow?.final_title || aRow?.topic?.title || ''
      setAuthorName(me2.data?.full_name ?? '')
      setTopicTitle(docTitle)
      /* ФИО руководителя — для титульного листа и задания */
      let supName = ''
      if (aRow?.topic?.supervisor_id) {
        const { data: sup } = await supabase.from('profiles').select('full_name').eq('id', aRow.topic.supervisor_id).maybeSingle()
        supName = sup?.full_name ?? ''
      }
      setStudDoc({ name: me2.data?.full_name ?? '', title: docTitle, supervisor: supName })
      const lines = ((bib.data as unknown as BibItem[]) ?? [])
        .sort((x, y) => x.position - y.position)
        .map((it) => buildGostLine(it))
      setBibLines(lines)
      setLoading(false)
    }
    load()
  }, [cycleId, studentParam, doc])

  /* ДП/ДР (специалисты) въмѣсто ВКР: «специальность», «руководитель работы (проекта)» и т.д. */
  const isDp = doc === 'title-dp' || doc === 'assignment-dp'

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

      {/* ── Титульный листъ пояснительной записки (бланкъ кафедры 2019, poyasnitelnaya_zapiska_…) ──
         вёрстка уплотнена: бланкъ умещается въ ОДИНЪ листъ A4 (иначе «Волгоградъ 20__ г.» уезжаетъ на стр. 2) ── */}
      {(doc === 'title-vkr' || doc === 'title-dp') && studDoc && (
        <div style={{ ...A4, fontSize: '11pt', lineHeight: 1.3, padding: '18mm 16mm' }}>
          <div style={{ textAlign: 'center', fontSize: '10.5pt', lineHeight: 1.3 }}>
            <p style={{ margin: 0 }}>Минобрнауки России</p>
            <p style={{ margin: '2pt 0 0' }}>Федеральное государственное бюджетное образовательное учреждение</p>
            <p style={{ margin: 0 }}>высшего образования</p>
            <p style={{ margin: '2pt 0 0', fontWeight: 700 }}>«Волгоградский государственный технический университет»</p>
          </div>
          <div style={{ marginTop: '5mm', fontSize: '11pt' }}>
            <p style={{ margin: '0 0 3mm' }}>Факультет <Uin value={tMeta.fac} on={(v) => setM('fac', v)} /></p>
            <p style={{ margin: 0 }}>Кафедра <Uin value={tMeta.dep} on={(v) => setM('dep', v)} /></p>
          </div>
          <div style={{ display: 'flex', justifyContent: 'space-between', marginTop: '4mm', fontSize: '10.5pt' }}>
            <div style={{ width: '46%' }}>
              <p style={{ margin: 0, textIndent: '22mm' }}>Согласовано</p>
              <p style={{ margin: '3mm 0 0' }}><Uin /></p>
              <p style={BLAB}>(должность гл. специалиста предприятия)</p>
              <div style={{ display: 'flex', gap: '8mm', marginTop: '3mm' }}>
                <div style={{ flex: 1 }}><Uin /><p style={BLAB}>(подпись)</p></div>
                <div style={{ flex: 1.4 }}><Uin /><p style={BLAB}>(инициалы, фамилия)</p></div>
              </div>
              <p style={{ margin: '3mm 0 0' }}>«______» ________________ 20___ г.</p>
            </div>
            <div style={{ width: '46%' }}>
              <p style={{ margin: 0 }}>Утверждаю</p>
              <p style={{ margin: '2mm 0 0' }}>Зав. кафедрой</p>
              <div style={{ display: 'flex', gap: '8mm', marginTop: '4mm' }}>
                <div style={{ flex: 1 }}><Uin /><p style={BLAB}>(подпись)</p></div>
                <div style={{ flex: 1.4 }}><Uin /><p style={BLAB}>(инициалы, фамилия)</p></div>
              </div>
              <p style={{ margin: '3mm 0 0' }}>«______» ________________ 20___ г.</p>
            </div>
          </div>
          <p style={{ margin: '4mm 0 0', textAlign: 'center', fontWeight: 700, fontSize: '12.5pt', letterSpacing: '1pt' }}>
            ПОЯСНИТЕЛЬНАЯ ЗАПИСКА
          </p>
          <div style={{ marginTop: '2mm', fontSize: '11pt' }}>
            <p style={{ margin: 0 }}>
              к <Uin value={tWorkKind} on={setTWorkKind} w="78mm" /> на тему
            </p>
            <p style={{ ...BLAB, marginLeft: '5mm' }}>(наименование вида работы)</p>
            <div style={{ marginTop: '2mm' }}>
              <Uta value={studDoc.title} on={(v) => setStudDoc({ ...studDoc, title: v })} rows={2} />
            </div>
            <div style={{ marginTop: '3mm', display: 'flex', alignItems: 'flex-end', gap: '10mm' }}>
              <span style={{ whiteSpace: 'nowrap' }}>Автор</span>
              <div style={{ flex: 1 }}><Uin /><p style={BLAB}>(подпись и дата подписания)</p></div>
              <div style={{ flex: 1.6 }}>
                <div style={{ borderBottom: '1px solid #111', paddingBottom: '1pt', fontWeight: 700 }}>{studDoc.name || ' '}</div>
                <p style={BLAB}>(фамилия, имя, отчество)</p>
              </div>
            </div>
            <p style={{ margin: '2.5mm 0 0' }}>
              Обозначение <Uin value={tMeta.desig} on={(v) => setM('desig', v)} w="65mm" />
              <span style={{ fontSize: '7.5pt', color: '#555' }}>(код документа)</span>
            </p>
            <p style={{ margin: '2.5mm 0 0' }}>
              Группа <Uin value={tMeta.group} on={(v) => setM('group', v)} w="48mm" />
              <span style={{ fontSize: '7.5pt', color: '#555' }}>(шифр группы)</span>
            </p>
            <div style={{ marginTop: '2.5mm' }}>
              <p style={{ margin: 0 }}>{isDp ? 'Специальность' : 'Направление'} <Uin value={tMeta.dir} on={(v) => setM('dir', v)} /></p>
              <p style={BLAB}>
                {isDp ? '(код по ОКСО, наименование специальности и специализации)' : '(код и наименование направления, наименование программы (профиля))'}
              </p>
              <div style={{ marginTop: '1.5mm' }}><Uin /></div>
              <div style={{ marginTop: '1.5mm' }}><Uin /></div>
            </div>
            <div style={{ marginTop: '3mm', display: 'flex', alignItems: 'flex-end', gap: '8mm' }}>
              <span style={{ whiteSpace: 'nowrap' }}>{isDp ? 'Руководитель работы (проекта)' : 'Руководитель работы'}</span>
              <div style={{ flex: 1 }}><Uin /><p style={BLAB}>(подпись и дата подписания)</p></div>
              <div style={{ flex: 1.3 }}>
                <div style={{ borderBottom: '1px solid #111', paddingBottom: '1pt' }}>{studDoc.supervisor || ' '}</div>
                <p style={BLAB}>(инициалы и фамилия)</p>
              </div>
            </div>
            <div style={{ marginTop: '3mm' }}>
              <p style={{ margin: 0 }}>Консультанты по разделам:</p>
              {[0, 1, 2].map((i) => (
                <div key={i} style={{ display: 'flex', alignItems: 'flex-end', gap: '5mm', marginTop: '3mm' }}>
                  <div style={{ flex: 2 }}><Uin /><p style={BLAB}>(краткое наименование раздела)</p></div>
                  <div style={{ flex: 1.2 }}><Uin /><p style={BLAB}>(подпись и дата подписания)</p></div>
                  <div style={{ flex: 1.2 }}><Uin /><p style={BLAB}>(инициалы и фамилия)</p></div>
                </div>
              ))}
            </div>
            <div style={{ marginTop: '3mm', display: 'flex', alignItems: 'flex-end', gap: '8mm' }}>
              <span style={{ whiteSpace: 'nowrap' }}>Нормоконтролер</span>
              <div style={{ flex: 1 }}><Uin /><p style={BLAB}>(подпись, дата подписания)</p></div>
              <div style={{ flex: 1.3 }}><Uin /><p style={BLAB}>(инициалы и фамилия)</p></div>
            </div>
            <p style={{ margin: '3mm 0 0', textAlign: 'center' }}>Волгоград 20___ г.</p>
          </div>
        </div>
      )}

      {/* ── Заданіе на работу (бланкъ кафедры 2019, zadanie_na_…): листъ 1 — реквизиты и содержаніе, листъ 2 — графматеріалъ.
         вёрстка уплотнена: каждый листъ умещается въ A4 (листъ 1 иначе переливаетъ «Содержаніе» на стр. 2) ── */}
      {(doc === 'assignment-vkr' || doc === 'assignment-dp') && studDoc && (
        <>
          <div style={{ ...A4, fontSize: '11.5pt', lineHeight: 1.35, padding: '18mm 16mm' }}>
            <div style={{ textAlign: 'center', fontSize: '11pt', lineHeight: 1.3 }}>
              <p style={{ margin: 0 }}>Минобрнауки России</p>
              <p style={{ margin: '2pt 0 0' }}>Федеральное государственное бюджетное образовательное учреждение</p>
              <p style={{ margin: 0 }}>высшего образования</p>
              <p style={{ margin: '2pt 0 0', fontWeight: 700 }}>«Волгоградский государственный технический университет»</p>
            </div>
            <p style={{ margin: '5mm 0 0', fontSize: '11pt' }}>Кафедра <Uin value={tMeta.dep} on={(v) => setM('dep', v)} /></p>
            <div style={{ display: 'flex', justifyContent: 'flex-end', marginTop: '4mm', fontSize: '10.5pt' }}>
              <div style={{ width: '62mm' }}>
                <p style={{ margin: 0 }}>Утверждаю</p>
                <p style={{ margin: '1.5mm 0 0' }}>Зав. кафедрой</p>
                <div style={{ display: 'flex', gap: '5mm', marginTop: '4mm' }}>
                  <div style={{ flex: 1 }}><Uin /><p style={BLAB}>(подпись)</p></div>
                  <div style={{ flex: 1.4 }}><Uin /><p style={BLAB}>(инициалы, фамилия)</p></div>
                </div>
                <p style={{ margin: '3mm 0 0' }}>«____»___________20___ г.</p>
              </div>
            </div>
            {isDp ? (
              <div style={{ marginTop: '5mm', textAlign: 'center' }}>
                <p style={{ margin: 0, fontWeight: 700, fontSize: '13pt' }}>Задание</p>
                <p style={{ margin: '2mm 0 0' }}>на <Uin value={tWorkKind} on={setTWorkKind} /></p>
              </div>
            ) : (
              <p style={{ margin: '7mm 0 0' }}>
                Задание на <Uin value={tWorkKind} on={setTWorkKind} />
              </p>
            )}
            <div style={{ marginTop: '4mm', fontSize: '11pt' }}>
              <div style={{ display: 'flex', alignItems: 'flex-end', gap: '8mm' }}>
                <span style={{ whiteSpace: 'nowrap' }}>Студент</span>
                <div style={{ flex: 1 }}>
                  <div style={{ borderBottom: '1px solid #111', paddingBottom: '1pt', fontWeight: 700 }}>{studDoc.name || ' '}</div>
                  <p style={BLAB}>(фамилия, имя, отчество)</p>
                </div>
              </div>
              <div style={{ display: 'flex', gap: '18mm', marginTop: '3.5mm' }}>
                <span>Код кафедры <Uin value={tMeta.depCode} on={(v) => setM('depCode', v)} w="32mm" /></span>
                <span>Группа <Uin value={tMeta.group} on={(v) => setM('group', v)} w="32mm" /></span>
              </div>
              <div style={{ marginTop: '3.5mm' }}>
                <p style={{ margin: 0 }}>Тема</p>
                <div style={{ marginTop: '1.5mm' }}>
                  <Uta value={studDoc.title} on={(v) => setStudDoc({ ...studDoc, title: v })} rows={isDp ? 2 : 3} />
                </div>
                {isDp && (
                  <p style={{ margin: '3mm 0 0' }}>Специальная часть <Uin value={tMeta.specPart} on={(v) => setM('specPart', v)} /></p>
                )}
                <p style={{ margin: '4mm 0 0' }}>
                  {isDp ? 'Утверждены' : 'Утверждена'} приказом по университету от{' '}
                  <Uin value={tMeta.orderDate} on={(v) => setM('orderDate', v)} w="30mm" ph="24.12.2025" /> №{' '}
                  <Uin value={tMeta.orderNo} on={(v) => setM('orderNo', v)} w="24mm" ph="1750-ст" />
                </p>
                <p style={{ margin: '3.5mm 0 0' }}>
                  Срок представления готовой работы{isDp ? ' (проекта)' : ''}{' '}
                  <Uin value={tMeta.deadline} on={(v) => setM('deadline', v)} w="42mm" />
                </p>
                <p style={{ ...BLAB, marginLeft: '5mm' }}>(дата, подпись студента)</p>
              </div>
              <div style={{ marginTop: '5mm' }}>
                <p style={{ margin: 0, fontWeight: 700 }}>Исходные данные для выполнения работы{isDp ? ' (проекта)' : ''}</p>
                <div style={{ marginTop: '2mm' }}><Uta value={tMeta.source} on={(v) => setM('source', v)} rows={3} /></div>
              </div>
              <div style={{ marginTop: '4mm' }}>
                <p style={{ margin: 0, fontWeight: 700 }}>Содержание основной части пояснительной записки</p>
                <div style={{ marginTop: '2mm' }}><Uta value={tMeta.content} on={(v) => setM('content', v)} rows={7} /></div>
              </div>
            </div>
          </div>
          <div style={{ ...A4, fontSize: '11.5pt', lineHeight: 1.3, padding: '18mm 16mm', marginTop: '10mm' }}>
            <p style={{ margin: 0, textAlign: 'center', fontWeight: 700, fontSize: '12.5pt' }}>
              Перечень графического материала
            </p>
            {tMeta.graph.map((g, i) => (
              <div key={i} style={{ marginTop: '2mm' }}>
                <div style={{ display: 'flex', gap: '4mm', alignItems: 'flex-end' }}>
                  <span style={{ whiteSpace: 'nowrap' }}>{i + 1})</span>
                  <Uin value={g} on={(v) => setG(i, v)} />
                </div>
                <div style={{ marginTop: '1.5mm', marginLeft: '9mm' }}><Uin /></div>
              </div>
            ))}
            <div style={{ marginTop: '6mm', display: 'flex', alignItems: 'flex-end', gap: '8mm', fontSize: '11.5pt' }}>
              <span style={{ whiteSpace: 'nowrap' }}>{isDp ? 'Руководитель работы (проекта)' : 'Руководитель работы'}</span>
              <div style={{ flex: 1 }}><Uin /><p style={BLAB}>(подпись и дата подписания)</p></div>
              <div style={{ flex: 1.3 }}>
                <div style={{ borderBottom: '1px solid #111', paddingBottom: '1pt' }}>{studDoc.supervisor || ' '}</div>
                <p style={BLAB}>(инициалы и фамилия)</p>
              </div>
            </div>
            <div style={{ marginTop: '4mm', fontSize: '11.5pt' }}>
              <p style={{ margin: 0 }}>Консультанты по разделам:</p>
              {[0, 1, 2, 3].map((i) => (
                <div key={i} style={{ display: 'flex', alignItems: 'flex-end', gap: '5mm', marginTop: '3.5mm' }}>
                  <div style={{ flex: 2 }}><Uin /><p style={BLAB}>(краткое наименование раздела)</p></div>
                  <div style={{ flex: 1.2 }}><Uin /><p style={BLAB}>(подпись и дата подписания)</p></div>
                  <div style={{ flex: 1.2 }}><Uin /><p style={BLAB}>(инициалы и фамилия)</p></div>
                </div>
              ))}
            </div>
          </div>
        </>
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
            <p style={{ margin: 0, fontWeight: 700 }}>МИНОБРНАУКИ РОССИИ</p>
            <p style={{ margin: '4pt 0 0' }}>Федеральное государственное бюджетное</p>
            <p style={{ margin: 0 }}>образовательное учреждение</p>
            <p style={{ margin: 0 }}>высшего образования</p>
            <p style={{ margin: '4pt 0 0', fontWeight: 700, fontSize: '12pt' }}>«ВОЛГОГРАДСКИЙ ГОСУДАРСТВЕННЫЙ</p>
            <p style={{ margin: 0, fontWeight: 700, fontSize: '12pt' }}>ТЕХНИЧЕСКИЙ УНИВЕРСИТЕТ»</p>
            <p style={{ margin: '2pt 0 0' }}>(ВолгГТУ)</p>
          </div>
          <div style={{ width: '40mm', borderBottom: '1px solid #111', margin: '5mm auto 0' }} />
          <p style={{ margin: '12mm 0 0', textAlign: 'center', fontSize: '14pt', letterSpacing: '3pt' }}>
            ПРИКАЗ
          </p>
          <p style={{ margin: '2mm 0 0', textAlign: 'center', fontSize: '12pt' }}>Волгоград</p>
          <div style={{ marginTop: '6mm', fontSize: '12pt', paddingLeft: '14mm' }}>
            <p style={{ margin: 0 }}>
              {orderChangeDoc.orderDate
                ? (() => {
                    const d = new Date(orderChangeDoc.orderDate)
                    return `« ${String(d.getDate()).padStart(2, '0')} »  ${String(d.getMonth() + 1).padStart(2, '0')}  20 ${String(d.getFullYear()).slice(-2)}  г.`
                  })()
                : '«____» ______________ 20____ г.'}
            </p>
            <p style={{ margin: '2mm 0 0', paddingLeft: '10mm' }}>№ {orderChangeDoc.orderNo ?? '______________'}</p>
          </div>
          <p style={{ margin: '10mm 0 0', fontSize: '13pt' }}>[О внесении изменений в приказ]</p>
          <p style={{ margin: '10mm 0 0', fontSize: '13pt', textIndent: '15mm' }}>ПРИКАЗЫВАЮ:</p>
          <p style={{ margin: '6mm 0 0', fontSize: '13pt', lineHeight: 1.55, textAlign: 'justify' }}>
            В связи с заявлениями студентов:{' '}
            {(() => {
              const known = orderChangeDoc.items.filter((it) => it.line != null).map((it) => it.line as number)
              const label = orderChangeDoc.items.length > 1 ? 'пункты' : 'пункт'
              return `${label} ${known.length > 0 ? known.join(', ') : '____'}`
            })()}{' '}
            приказа №{' '}
            <input
              value={changeRefNo}
              onChange={(e) => setChangeRefNo(e.target.value)}
              placeholder="1750-ст"
              style={{ border: 'none', borderBottom: '1px dotted #666', background: 'transparent', font: 'inherit', color: 'inherit', width: '32mm', padding: '0 2pt' }}
            />{' '}
            от{' '}
            <input
              value={changeRefDate}
              onChange={(e) => setChangeRefDate(e.target.value)}
              placeholder="дата"
              style={{ border: 'none', borderBottom: '1px dotted #666', background: 'transparent', font: 'inherit', color: 'inherit', width: '26mm', padding: '0 2pt' }}
            />{' '}
            г. «Об утверждении тем ВКР бакалавров и закреплении руководителей» изложить в следующей редакции:
          </p>
          <div style={{ marginTop: '6mm', fontSize: '13pt', lineHeight: 1.55, textAlign: 'justify' }}>
            {orderChangeDoc.items.map((it, i) => (
              <p key={i} style={{ margin: '0 0 6pt', textIndent: '14pt' }}>
                {i === 0 ? '«' : ''}
                {it.line ?? '____'}. {it.name} «{it.newTitle}» руководитель {it.supervisor}
                {i === orderChangeDoc.items.length - 1 ? '».' : ';'}
              </p>
            ))}
          </div>
          <p style={{ margin: '10mm 0 0', fontSize: '13pt', textIndent: '15mm' }}>Основание: заявления студентов.</p>
          <div style={{ marginTop: '28mm', fontSize: '12pt', display: 'flex', justifyContent: 'space-between', alignItems: 'flex-end', paddingRight: '15%' }}>
            <span>И.о. ректора университета</span>
            <span>Навроцкий А.В.</span>
          </div>
        </div>
      )}

      {doc === 'order' && orderDoc && (
        <div style={{ ...A4, fontSize: '12pt' }}>
          <div style={{ textAlign: 'center', fontSize: '10pt', lineHeight: 1.4 }}>
            <p style={{ margin: 0, fontWeight: 700 }}>МИНОБРНАУКИ РОССИИ</p>
            <p style={{ margin: '4pt 0 0' }}>Федеральное государственное бюджетное</p>
            <p style={{ margin: 0 }}>образовательное учреждение</p>
            <p style={{ margin: 0 }}>высшего образования</p>
            <p style={{ margin: '4pt 0 0', fontWeight: 700, fontSize: '12pt' }}>«ВОЛГОГРАДСКИЙ ГОСУДАРСТВЕННЫЙ</p>
            <p style={{ margin: 0, fontWeight: 700, fontSize: '12pt' }}>ТЕХНИЧЕСКИЙ УНИВЕРСИТЕТ»</p>
            <p style={{ margin: '2pt 0 0' }}>(ВолгГТУ)</p>
          </div>
          <div style={{ width: '40mm', borderBottom: '1px solid #111', margin: '5mm auto 0' }} />
          <p style={{ margin: '12mm 0 0', textAlign: 'center', fontSize: '14pt', letterSpacing: '3pt' }}>
            ПРИКАЗ
          </p>
          <p style={{ margin: '2mm 0 0', textAlign: 'center', fontSize: '12pt' }}>Волгоград</p>
          <div style={{ marginTop: '6mm', fontSize: '12pt', paddingLeft: '14mm' }}>
            <p style={{ margin: 0 }}>« ____ » ______________ 20____ г.</p>
            <p style={{ margin: '2mm 0 0', paddingLeft: '10mm' }}>
              №{' '}
              <input
                value={orderNoInput}
                onChange={(e) => setOrderNoInput(e.target.value)}
                placeholder="1750-ст"
                style={{ border: 'none', borderBottom: '1px dotted #666', background: 'transparent', font: 'inherit', color: 'inherit', width: '32mm', padding: '0 2pt' }}
              />
            </p>
          </div>
          <p style={{ margin: '10mm 0 0', fontSize: '13pt' }}>
            [Об утверждении тем ВКР бакалавров
            <br />
            и закреплении руководителей]
          </p>
          <p style={{ margin: '10mm 0 0', fontSize: '13pt', textIndent: '15mm' }}>ПРИКАЗЫВАЮ:</p>
          <textarea
            value={orderPreamble}
            onChange={(e) => setOrderPreamble(e.target.value)}
            rows={4}
            style={{ border: 'none', borderBottom: '1px dotted #666', background: 'transparent', font: 'inherit', color: 'inherit', width: '100%', marginTop: '4mm', padding: '0 2pt', resize: 'none', textIndent: '15mm' }}
          />
          <p style={{ margin: '8mm 0 0', fontSize: '13pt', textIndent: '15mm', textAlign: 'justify' }}>
            Закрепить темы выпускной квалификационной работы и назначить руководителей:
          </p>
          <p style={{ margin: '8mm 0 4mm', fontSize: '13pt', paddingLeft: '15mm' }}>
            <input
              value={orderGroup}
              onChange={(e) => setOrderGroup(e.target.value)}
              placeholder="группа"
              style={{ border: 'none', borderBottom: '1px dotted #666', background: 'transparent', font: 'inherit', color: 'inherit', fontWeight: 700, width: '40mm', padding: '0 2pt' }}
            />
          </p>
          <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: '11pt' }}>
            <thead>
              <tr>
                {['№', 'ФИО студентов', 'Наименование темы', 'ФИО и должность руководителя'].map((h) => (
                  <th key={h} style={{ border: '1px solid #111', padding: '4pt 5pt', fontWeight: 700, textAlign: 'left' }}>
                    {h}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {(orderDoc.rows.length > 0 ? orderDoc.rows : [{ line: 0, name: '', title: '', supervisor: '' }]).map((r, i) => (
                <tr key={i}>
                  <td style={{ border: '1px solid #111', padding: '4pt 5pt', textAlign: 'center', width: '8mm' }}>{orderDoc.rows.length > 0 ? `${r.line}.` : ''}</td>
                  <td style={{ border: '1px solid #111', padding: '4pt 5pt', width: '32%' }}>{r.name}</td>
                  <td style={{ border: '1px solid #111', padding: '4pt 5pt' }}>{r.title}</td>
                  <td style={{ border: '1px solid #111', padding: '4pt 5pt', width: '24%' }}>{r.supervisor}</td>
                </tr>
              ))}
            </tbody>
          </table>
          <textarea
            value={orderBasis}
            onChange={(e) => setOrderBasis(e.target.value)}
            rows={2}
            style={{ border: 'none', borderBottom: '1px dotted #666', background: 'transparent', font: 'inherit', color: 'inherit', width: '100%', marginTop: '8mm', padding: '0 2pt', resize: 'none', textIndent: '15mm' }}
          />
          <div style={{ marginTop: '22mm', fontSize: '12pt', display: 'flex', justifyContent: 'space-between', alignItems: 'flex-end', paddingRight: '15%' }}>
            <span>И.о. ректора университета</span>
            <span>А.В. Навроцкий</span>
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
