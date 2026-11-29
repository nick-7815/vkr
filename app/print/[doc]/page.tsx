'use client'

/* ── Шаг 6. Печатные документы: титульный листъ и заданіе по шаблонам ──
   Маршрут вне «Журнала» (без меню) — чистый листъ A4 для печати в PDF:
   /print/titlepage?cycle=… и /print/assignment?cycle=…
   Студент печатает свои документы; руководитель — своих студентов
   (?student=… проверяется по темам). Данные — из thesis_docs и подачи. */

import { createClient } from '@/lib/supabase/client'
import { useState, useEffect, Suspense } from 'react'
import { useParams, useSearchParams } from 'next/navigation'
import { Loader2, Printer } from 'lucide-react'

type Docs = {
  title_page: Record<string, string> | null
  assignment: Record<string, string> | null
  submitted: boolean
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
  const doc = params?.doc === 'assignment' ? 'assignment' : 'titlepage'
  const cycleId = search?.get('cycle') ?? ''
  const studentParam = search?.get('student') ?? ''

  const [loading, setLoading] = useState(true)
  const [denied, setDenied] = useState(false)
  const [docs, setDocs] = useState<Docs | null>(null)
  const [topicTitle, setTopicTitle] = useState('')

  useEffect(() => {
    const load = async () => {
      const supabase = createClient()
      const { data: { user } } = await supabase.auth.getUser()
      if (!user || !cycleId) {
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

      /* чей документ печатаем: студент — свой, руководитель — своего */
      let studentId = user.id
      if (me.role === 'supervisor') {
        if (!studentParam) {
          setDenied(true)
          setLoading(false)
          return
        }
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
      } else if (me.role !== 'student') {
        setDenied(true)
        setLoading(false)
        return
      } else if (studentParam && studentParam !== user.id) {
        setDenied(true)
        setLoading(false)
        return
      }

      const [d, a] = await Promise.all([
        supabase
          .from('thesis_docs')
          .select('title_page, assignment, submitted')
          .eq('cycle_id', cycleId)
          .eq('student_id', studentId)
          .limit(1)
          .maybeSingle(),
        supabase
          .from('applications')
          .select('final_title, topic:topics(title)')
          .eq('cycle_id', cycleId)
          .eq('student_id', studentId)
          .in('status', ['approved', 'published'])
          .limit(1)
          .maybeSingle(),
      ])

      const aRow = a.data as unknown as { final_title: string | null; topic: { title: string } | null } | null
      setTopicTitle(aRow?.final_title || aRow?.topic?.title || '')
      setDocs((d.data as Docs | null) ?? { title_page: null, assignment: null, submitted: false })
      setLoading(false)
    }
    load()
  }, [cycleId, studentParam])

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

  const tp = docs?.title_page ?? {}
  const asg = docs?.assignment ?? {}
  const questions = (asg.questions ?? '').split('\n').map((x) => x.trim()).filter(Boolean)
  const plan = (asg.calendar_plan ?? '').split('\n').map((x) => x.trim()).filter(Boolean)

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

      {doc === 'titlepage' ? (
        <div style={A4}>
          <div style={{ textAlign: 'center', fontSize: '12pt', lineHeight: 1.5 }}>
            <p style={{ margin: 0 }}>{tp.institute || '________________________'}</p>
            <p style={{ margin: 0 }}>({tp.faculty || 'факультетъ'}</p>
            <p style={{ margin: 0 }}>кафедра {tp.department || '________________________'})</p>
          </div>
          <div style={{ textAlign: 'center', marginTop: '90mm' }}>
            <p style={{ margin: 0, fontSize: '13pt' }}>ВЫПУСКНАЯ КВАЛИФИКАЦИОННАЯ РАБОТА</p>
            <p style={{ margin: '8pt 0 0' }}>на тему:</p>
            <p style={{ margin: '8pt 0 0', fontWeight: 700, fontSize: '16pt' }}>
              «{topicTitle || '________________________'}»
            </p>
            <p style={{ margin: '6pt 0 0', fontSize: '12pt' }}>
              {tp.program ? `по направленію ${tp.program}` : ''}
            </p>
          </div>
          <div style={{ marginTop: '70mm', marginLeft: '60mm', fontSize: '12pt', lineHeight: 1.8 }}>
            <p style={{ margin: 0 }}>Выполнилъ: {tp.author || '________________________'}</p>
            <p style={{ margin: 0 }}>Руководитель: {tp.supervisor || '________________________'}</p>
          </div>
          <div style={{ textAlign: 'center', marginTop: '60mm', fontSize: '12pt' }}>
            <p style={{ margin: 0 }}>{tp.city || '________'}</p>
            <p style={{ margin: 0 }}>{tp.year || '____'}</p>
          </div>
        </div>
      ) : (
        <div style={A4}>
          <div style={{ textAlign: 'center', fontWeight: 700, fontSize: '15pt' }}>ЗАДАНИЕ</div>
          <div style={{ textAlign: 'center', fontSize: '13pt', marginTop: '4pt' }}>
            на выпускную квалификационную работу студента
          </div>
          <div style={{ textAlign: 'center', fontSize: '13pt', marginTop: '4pt' }}>
            {tp.author || '________________________'}
          </div>
          <div style={{ marginTop: '24pt', fontSize: '13pt' }}>
            <p style={{ margin: 0 }}><b>1. Тема работы:</b> «{topicTitle || '________________________'}»</p>
            <p style={{ margin: '12pt 0 0' }}><b>2. Исходные данные къ работе:</b></p>
            <p style={{ margin: '4pt 0 0', whiteSpace: 'pre-line' }}>{asg.source_data || '________________________'}</p>
            <p style={{ margin: '12pt 0 0' }}><b>3. Перечень подлежащихъ разработкѣ вопросовъ:</b></p>
            <ol style={{ margin: '4pt 0 0 20pt', padding: 0 }}>
              {questions.length > 0
                ? questions.map((q, i) => <li key={i} style={{ marginBottom: '4pt' }}>{q}</li>)
                : <li>________________________</li>}
            </ol>
            <p style={{ margin: '12pt 0 0' }}><b>4. Календарный планъ:</b></p>
            <table style={{ width: '100%', borderCollapse: 'collapse', marginTop: '4pt', fontSize: '12pt' }}>
              <tbody>
                {plan.length > 0
                  ? plan.map((row, i) => {
                      const [stage, term] = row.split('—')
                      return (
                        <tr key={i}>
                          <td style={{ border: '1px solid #111', padding: '4pt 8pt' }}>{(stage ?? '').trim()}</td>
                          <td style={{ border: '1px solid #111', padding: '4pt 8pt', width: '35%' }}>{(term ?? '').trim()}</td>
                        </tr>
                      )
                    })
                  : (
                    <tr>
                      <td style={{ border: '1px solid #111', padding: '4pt 8pt' }}>________________________</td>
                      <td style={{ border: '1px solid #111', padding: '4pt 8pt', width: '35%' }}>________</td>
                    </tr>
                  )}
              </tbody>
            </table>
            <p style={{ margin: '12pt 0 0' }}><b>5. Сроки:</b> дата выдачи — {asg.issued_on || '________'}; сдача работы — {asg.due_on || '________'}.</p>
          </div>
          <div style={{ marginTop: '50mm', fontSize: '12pt' }}>
            <p style={{ margin: 0 }}>Студентъ ____________________ / {tp.author || ''} /</p>
            <p style={{ margin: '16pt 0 0' }}>Руководитель ____________________ / {tp.supervisor || ''} /</p>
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
