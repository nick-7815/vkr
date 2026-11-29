'use client'

/* ── Шагъ 6. «Документы» студента: титульный листъ, заданіе и PDF ──
   По схеме: «Заполнить титульный лист и задание по шаблонам» →
   «Выгрузить работу в PDF и отправить на проверку» → руководитель
   (он же нормоконтролёр) одобряет или возвращает на доработку →
   «Устранить замечания и пересобрать PDF» новой версией.
   Печать — отдельные страницы /print/titlepage и /print/assignment. */

import { createClient } from '@/lib/supabase/client'
import NoticeToast from '@/components/notice-toast'
import { useState, useEffect, useRef } from 'react'
import {
  Loader2, Upload, FileText, ChevronDown, ChevronUp, BookUser,
  Printer, ScrollText, CheckCircle, X, Download,
} from 'lucide-react'
import { saveThesisDocs, submitPdf } from './actions'

type MyApp = {
  final_title: string | null
  topic: { title: string; supervisor: { full_name: string } | null } | null
}
type PdfSub = {
  id: string
  version: number
  storage_path: string
  file_name: string | null
  size_bytes: number | null
  note: string | null
  status: string
  review_text: string | null
  reviewed_at: string | null
  created_at: string
}

const PDF_STATUS: Record<string, { label: string; cls: string }> = {
  pending: { label: 'на проверкѣ', cls: 'border-[#B08D46]/60 text-muted-foreground' },
  rework: { label: 'въ доработкѣ', cls: 'border-[#8C2F1B]/60 text-[#8C2F1B] bg-[#8C2F1B]/10' },
  approved: { label: 'одобрено нормоконтролёмъ', cls: 'border-[#4A6B3A]/50 text-[#3E5A30] bg-[#4A6B3A]/10' },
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

/* ── Плавное раскрытие (как въ «Литературе» и «Моей работе») ── */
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

/* Поле редактора документов */
function DocField({ label, value, onChange, rows = 2 }: {
  label: string
  value: string
  onChange: (v: string) => void
  rows?: number
}) {
  return (
    <label className="block">
      <span className="font-display text-[10px] uppercase tracking-[0.18em] text-muted-foreground">{label}</span>
      <textarea
        value={value}
        onChange={(e) => onChange(e.target.value)}
        rows={rows}
        className="mt-1 w-full text-sm border border-[#B08D46]/60 bg-card px-3 py-2 resize-none"
      />
    </label>
  )
}

const fmtStamp = (iso: string) =>
  new Date(iso).toLocaleString('ru-RU', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })

const fmtSize = (b: number | null) =>
  b == null ? '—' : b < 1048576 ? `${Math.round(b / 1024)} КБ` : `${(b / 1048576).toFixed(1)} МБ`

export default function StudentDocumentsPage() {
  const [loading, setLoading] = useState(true)
  const [busy, setBusy] = useState('')
  const [toast, setToast] = useState<{ type: 'ok' | 'err'; text: string } | null>(null)

  const [cycle, setCycle] = useState<{ id: string; name: string } | null>(null)
  const [app, setApp] = useState<MyApp | null>(null)
  const [pdfs, setPdfs] = useState<PdfSub[]>([])
  const [docsSubmitted, setDocsSubmitted] = useState(false)
  const [titlePage, setTitlePage] = useState<Record<string, string>>({})
  const [assignment, setAssignment] = useState<Record<string, string>>({})
  const [showDocs, setShowDocs] = useState(false)
  const [pdfFile, setPdfFile] = useState<File | null>(null)
  const [pdfNote, setPdfNote] = useState('')
  const [openPdfId, setOpenPdfId] = useState<string | null>(null)
  const pdfRef = useRef<HTMLInputElement>(null)

  /* «не тотъ файлъ» — отмена выбора: сбрасываемъ и стейтъ, и input */
  const clearPdfFile = () => {
    setPdfFile(null)
    if (pdfRef.current) pdfRef.current.value = ''
  }

  const say = (ok: boolean, text: string) => {
    setToast({ type: ok ? 'ok' : 'err', text })
  }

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

    const { data: me } = await supabase
      .from('profiles')
      .select('full_name')
      .eq('id', user.id)
      .single()

    const [a, p, d] = await Promise.all([
      supabase
        .from('applications')
        .select('final_title, topic:topics(title, supervisor:profiles(full_name))')
        .eq('cycle_id', c.id)
        .eq('student_id', user.id)
        .in('status', ['approved', 'published'])
        .limit(1)
        .maybeSingle(),
      supabase
        .from('pdf_submissions')
        .select('id, version, storage_path, file_name, size_bytes, note, status, review_text, reviewed_at, created_at')
        .eq('cycle_id', c.id)
        .eq('student_id', user.id)
        .order('version', { ascending: false }),
      supabase
        .from('thesis_docs')
        .select('title_page, assignment, submitted')
        .eq('cycle_id', c.id)
        .eq('student_id', user.id)
        .limit(1)
        .maybeSingle(),
    ])

    const aRow = a.data as unknown as MyApp | null
    setApp(aRow)
    setPdfs((p.data as PdfSub[]) ?? [])

    /* предзаполнение документов: изъ сохранённого или изъ данныхъ подачи */
    const dRow = d.data as {
      title_page: Record<string, string> | null
      assignment: Record<string, string> | null
      submitted: boolean
    } | null
    setDocsSubmitted(dRow?.submitted ?? false)
    setTitlePage({
      institute: dRow?.title_page?.institute ?? '',
      faculty: dRow?.title_page?.faculty ?? '',
      department: dRow?.title_page?.department ?? '',
      program: dRow?.title_page?.program ?? '',
      author: dRow?.title_page?.author ?? me?.full_name ?? '',
      supervisor: dRow?.title_page?.supervisor ?? aRow?.topic?.supervisor?.full_name ?? '',
      city: dRow?.title_page?.city ?? '',
      year: dRow?.title_page?.year ?? String(new Date().getFullYear()),
    })
    setAssignment({
      source_data: dRow?.assignment?.source_data ?? '',
      questions: dRow?.assignment?.questions ?? '',
      calendar_plan: dRow?.assignment?.calendar_plan ?? '',
      issued_on: dRow?.assignment?.issued_on ?? '',
      due_on: dRow?.assignment?.due_on ?? '',
    })
    setLoading(false)
  }

  useEffect(() => {
    loadAll()
  }, [])

  const nextPdf = (pdfs[0]?.version ?? 0) + 1

  /* ── Загрузка PDF: Storage изъ браузера → серверное дѣйствіе ── */
  const uploadPdf = async () => {
    if (!cycle || !pdfFile) return
    if (pdfFile.size > 104857600) {
      say(false, 'PDF больше 100 МБ — Storage не приметъ')
      return
    }
    setBusy('pdf')
    const supabase = createClient()
    const { data: { user } } = await supabase.auth.getUser()
    const path = `${user?.id}/${cycle.id}/pdf_v${nextPdf}_${Date.now()}.pdf`
    const { error } = await supabase.storage.from('pdf-archives').upload(path, pdfFile, { upsert: false })
    if (error) {
      say(false, 'Storage: ' + error.message)
      setBusy('')
      return
    }
    const res = await submitPdf(cycle.id, path, pdfFile.name, pdfFile.size, pdfNote)
    say(res.ok, res.message ?? (res.ok ? 'Готово' : 'Ошибка'))
    if (res.ok) {
      clearPdfFile()
      setPdfNote('')
    }
    await loadAll()
    setBusy('')
  }

  /* ── Скачать свой PDF: Storage (RLS пропускаетъ владельца) → файлъ на дискъ ── */
  const downloadPdf = async (s: PdfSub) => {
    setBusy(`dl-${s.id}`)
    const supabase = createClient()
    const { data, error } = await supabase.storage.from('pdf-archives').download(s.storage_path)
    if (error || !data) {
      say(false, 'PDF скачать не удалось: ' + (error?.message || 'файлъ не найденъ'))
      setBusy('')
      return
    }
    const url = URL.createObjectURL(data)
    const a = document.createElement('a')
    a.href = url
    a.download = s.file_name || `diplom_v${s.version}.pdf`
    document.body.appendChild(a)
    a.click()
    a.remove()
    URL.revokeObjectURL(url)
    say(true, `PDF «${s.file_name}» скачанъ`)
    setBusy('')
  }

  /* ── Сохранить титульный листъ и заданіе ── */
  const saveDocs = async (submitted: boolean) => {
    if (!cycle) return
    setBusy('docs')
    const res = await saveThesisDocs(cycle.id, titlePage, assignment, submitted)
    say(res.ok, res.message ?? (res.ok ? 'Готово' : 'Ошибка'))
    await loadAll()
    setBusy('')
  }

  if (loading) {
    return (
      <div
        className="flex flex-col items-center justify-center gap-4 animate-fade-in"
        style={{ minHeight: 'calc(100vh - 6rem)' }}
      >
        <Loader2 className="w-6 h-6 animate-spin text-[#8C2F1B]" />
        <p className="font-quote italic text-muted-foreground">Открываю документы...</p>
      </div>
    )
  }

  return (
    <div className="space-y-8">
      {/* ── Шапка ── */}
      <div className="flex flex-wrap items-start justify-between gap-4 animate-fade-up">
        <div className="pt-1">
          <p className="font-display text-[10px] tracking-[0.36em] text-muted-foreground">
            РАЗДЕЛЪ VI · ДОКУМЕНТЫ
          </p>
          <h1 className="font-display text-3xl font-bold tracking-tight mt-2 [text-shadow:0_1px_0_rgba(255,255,255,0.6)]">
            Документы
          </h1>
          <p className="font-quote italic text-muted-foreground mt-2">
            титульный листъ, заданіе по шаблонамъ и дипломъ (PDF) на нормоконтроле
          </p>
        </div>
      </div>

      <NoticeToast notice={toast} onClose={() => setToast(null)} />

      {!cycle ? (
        <div className="relative border border-[#B08D46]/50 bg-card p-1.5 shadow-[0_1px_2px_rgba(43,33,24,0.06),0_18px_44px_-22px_rgba(43,33,24,0.3)] animate-fade-up">
          <Corners />
          <div className="border border-border px-7 py-10 text-center">
            <p className="font-quote italic text-muted-foreground">Активного цикла нетъ — документы появятся после открытія цикла.</p>
          </div>
        </div>
      ) : (
        <>
          {/* ── Карточка темы ── */}
          <div className="relative border border-[#B08D46]/50 bg-card p-1.5 shadow-[0_1px_2px_rgba(43,33,24,0.06),0_18px_44px_-22px_rgba(43,33,24,0.3)] animate-fade-up">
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
                  руководитель (он же нормоконтролёр): {app?.topic?.supervisor?.full_name ?? '—'}
                </p>
              </div>
              {pdfs[0] && (
                <span className={`px-2.5 py-1 text-[10px] font-display uppercase tracking-[0.12em] border ${(PDF_STATUS[pdfs[0].status] ?? PDF_STATUS.pending).cls}`}>
                  PDF №{pdfs[0].version} · {(PDF_STATUS[pdfs[0].status] ?? PDF_STATUS.pending).label}
                </span>
              )}
            </div>
          </div>

          {/* ── Титульный листъ и заданіе (шаблоны кафедры) ── */}
          <div className="relative border border-[#B08D46]/50 bg-card p-1.5 shadow-[0_1px_2px_rgba(43,33,24,0.06),0_18px_44px_-22px_rgba(43,33,24,0.3)] animate-fade-up">
            <Corners />
            <div className="border border-border px-7 py-6">
              <p className="font-display text-[10px] uppercase tracking-[0.3em] text-muted-foreground pb-3 border-b border-border flex items-center gap-1.5">
                <ScrollText className="w-3.5 h-3.5" />
                Титульный листъ и заданіе · шаблоны кафедры
                {docsSubmitted && (
                  <span className="ml-2 px-2 py-0.5 text-[10px] font-display uppercase tracking-[0.12em] border border-[#4A6B3A]/50 text-[#3E5A30] bg-[#4A6B3A]/10">
                    заполнено и передано
                  </span>
                )}
              </p>
              {app ? (
                <>
                  <div className="mt-4 flex flex-wrap items-center gap-2">
                    <a
                      href={`/print/titlepage?cycle=${cycle.id}`}
                      target="_blank"
                      rel="noreferrer"
                      title="Готовый титульный листъ А4 въ новой вкладкѣ — данными изъ формы и подачи; внизу кнопка «печать / сохранить какъ PDF»"
                      className="inline-flex items-center gap-1.5 h-8 px-3 font-display text-[10px] uppercase tracking-[0.18em] border border-[#B08D46]/60 bg-card text-foreground hover:border-[#8C2F1B] hover:text-[#8C2F1B] transition-all duration-200"
                    >
                      <Printer className="w-3.5 h-3.5" />
                      титульный листъ
                    </a>
                    <a
                      href={`/print/assignment?cycle=${cycle.id}`}
                      target="_blank"
                      rel="noreferrer"
                      title="Бланкъ заданія А4 въ новой вкладкѣ — данными изъ формы и подачи"
                      className="inline-flex items-center gap-1.5 h-8 px-3 font-display text-[10px] uppercase tracking-[0.18em] border border-[#B08D46]/60 bg-card text-foreground hover:border-[#8C2F1B] hover:text-[#8C2F1B] transition-all duration-200"
                    >
                      <Printer className="w-3.5 h-3.5" />
                      заданіе
                    </a>
                    <button
                      onClick={() => setShowDocs(!showDocs)}
                      title={showDocs ? 'Скрыть редакторъ полейъ' : 'Открыть редакторъ полейъ титульного листа и заданія'}
                      className="inline-flex items-center gap-1.5 h-8 px-3 font-display text-[10px] uppercase tracking-[0.18em] border border-[#6E2415] bg-[#8C2F1B] text-[#F3EDDF] transition-all duration-200 hover:bg-[#7A2715]"
                    >
                      {showDocs ? <ChevronUp className="w-3.5 h-3.5" /> : <FileText className="w-3.5 h-3.5" />}
                      {showDocs ? 'скрыть редакторъ' : 'заполнить документы'}
                    </button>
                  </div>
                  <p className="font-quote italic text-xs text-muted-foreground mt-2.5">
                    порядокъ такой: сначала заполните поля и сохраните — потомъ печатайте; шаблоны А4 открываются въ
                    новой вкладкѣ съ данными изъ этой формы и утверждённой подачи, а файлъ остаётся только на вашемъ
                    компьютерѣ (въ систему не попадаетъ)
                  </p>

                  <Collapse open={showDocs}>
                    <div className="pt-5 space-y-5">
                      <div>
                        <p className="font-display text-[10px] uppercase tracking-[0.3em] text-muted-foreground mb-3">
                          Титульный листъ
                        </p>
                        <div className="grid sm:grid-cols-2 gap-3">
                          <DocField label="Институтъ / университетъ" value={titlePage.institute ?? ''} onChange={(v) => setTitlePage({ ...titlePage, institute: v })} rows={1} />
                          <DocField label="Факультетъ" value={titlePage.faculty ?? ''} onChange={(v) => setTitlePage({ ...titlePage, faculty: v })} rows={1} />
                          <DocField label="Кафедра" value={titlePage.department ?? ''} onChange={(v) => setTitlePage({ ...titlePage, department: v })} rows={1} />
                          <DocField label="Направленіе / специальность" value={titlePage.program ?? ''} onChange={(v) => setTitlePage({ ...titlePage, program: v })} rows={1} />
                          <DocField label="Студентъ (ФИО)" value={titlePage.author ?? ''} onChange={(v) => setTitlePage({ ...titlePage, author: v })} rows={1} />
                          <DocField label="Руководитель (ФИО, степень)" value={titlePage.supervisor ?? ''} onChange={(v) => setTitlePage({ ...titlePage, supervisor: v })} rows={1} />
                          <DocField label="Городъ" value={titlePage.city ?? ''} onChange={(v) => setTitlePage({ ...titlePage, city: v })} rows={1} />
                          <DocField label="Годъ" value={titlePage.year ?? ''} onChange={(v) => setTitlePage({ ...titlePage, year: v })} rows={1} />
                        </div>
                      </div>
                      <div>
                        <p className="font-display text-[10px] uppercase tracking-[0.3em] text-muted-foreground mb-3">
                          Заданіе
                        </p>
                        <div className="grid sm:grid-cols-2 gap-3">
                          <DocField label="Дата выдачи" value={assignment.issued_on ?? ''} onChange={(v) => setAssignment({ ...assignment, issued_on: v })} rows={1} />
                          <DocField label="Срокъ сдачи работы" value={assignment.due_on ?? ''} onChange={(v) => setAssignment({ ...assignment, due_on: v })} rows={1} />
                        </div>
                        <div className="mt-3 space-y-3">
                          <DocField label="Исходные данные къ работе" value={assignment.source_data ?? ''} onChange={(v) => setAssignment({ ...assignment, source_data: v })} rows={3} />
                          <DocField label="Перечень подлежащихъ разработкѣ вопросовъ (по строкамъ)" value={assignment.questions ?? ''} onChange={(v) => setAssignment({ ...assignment, questions: v })} rows={5} />
                          <DocField label="Календарный планъ (по строкамъ: этапъ — срокъ)" value={assignment.calendar_plan ?? ''} onChange={(v) => setAssignment({ ...assignment, calendar_plan: v })} rows={5} />
                        </div>
                      </div>
                      <div className="flex flex-wrap gap-2">
                        <button
                          onClick={() => saveDocs(true)}
                          disabled={busy !== ''}
                          title="Сохранить поля и пометить «передано» — руководитель увидитъ чип «заданіе заполнено» на Нормоконтроле"
                          className="inline-flex items-center gap-1.5 h-8 px-3 font-display text-[10px] uppercase tracking-[0.18em] border border-[#4A6B3A]/60 bg-[#4A6B3A]/10 text-[#3E5A30] transition-all duration-200 hover:bg-[#4A6B3A]/20 disabled:opacity-40"
                        >
                          {busy === 'docs' ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <CheckCircle className="w-3.5 h-3.5" />}
                          сохранить и передать на проверку
                        </button>
                        <button
                          onClick={() => saveDocs(false)}
                          disabled={busy !== ''}
                          title="Сохранить безъ пометки «передано» — данные останутся у васъ, можно продолжить позже"
                          className="inline-flex items-center gap-1.5 h-8 px-3 font-display text-[10px] uppercase tracking-[0.18em] border bg-card border-border text-muted-foreground hover:border-[#8C2F1B] hover:text-[#8C2F1B] transition-all duration-200 disabled:opacity-40"
                        >
                          сохранить черновикъ
                        </button>
                      </div>
                    </div>
                  </Collapse>
                </>
              ) : (
                <p className="font-quote italic text-sm text-muted-foreground py-6 text-center">
                  Документы заполнять нельзя: подача въ этомъ цикле не утверждена.
                </p>
              )}
            </div>
          </div>

          {/* ── Дипломъ (PDF) · нормоконтроль ── */}
          <div className="relative border border-[#B08D46]/50 bg-card p-1.5 shadow-[0_1px_2px_rgba(43,33,24,0.06),0_18px_44px_-22px_rgba(43,33,24,0.3)] animate-fade-up">
            <Corners />
            <div className="border border-border px-7 py-6">
              <p className="font-display text-[10px] uppercase tracking-[0.3em] text-muted-foreground pb-3 border-b border-border">
                Дипломъ (PDF) · нормоконтроль
              </p>
              {app ? (
                <div className="mt-4 space-y-4">
                  <div className="space-y-3">
                    <p className="font-quote italic text-sm text-muted-foreground">
                      только .pdf до 100 МБ · проверяетъ руководитель, решеніе увидите въ спискѣ ниже
                    </p>
                    <div className="flex flex-wrap items-center gap-3">
                      <label className="inline-flex items-center gap-1.5 h-8 px-3 cursor-pointer select-none font-display text-[10px] uppercase tracking-[0.18em] border border-[#B08D46]/60 bg-card text-foreground transition-all duration-200 hover:border-[#8C2F1B] hover:text-[#8C2F1B]">
                        <FileText className="w-3.5 h-3.5" />
                        выбрать файлъ
                        <input
                          type="file"
                          accept=".pdf"
                          ref={pdfRef}
                          onChange={(e) => setPdfFile(e.target.files?.[0] ?? null)}
                          title="Дипломъ въ PDF"
                          className="sr-only"
                        />
                      </label>
                      {pdfFile ? (
                        <>
                          <span className="font-quote italic text-sm text-foreground min-w-0 truncate">
                            {pdfFile.name} · {fmtSize(pdfFile.size)}
                          </span>
                          <button
                            onClick={clearPdfFile}
                            disabled={busy !== ''}
                            title="Отменить выбор файла"
                            className="inline-flex items-center justify-center w-7 h-7 shrink-0 border border-[#B08D46]/60 bg-card text-muted-foreground transition-all duration-200 hover:border-[#8C2F1B] hover:text-[#8C2F1B] disabled:opacity-40 disabled:cursor-not-allowed"
                          >
                            <X className="w-3.5 h-3.5" />
                          </button>
                        </>
                      ) : (
                        <span className="font-quote italic text-sm text-muted-foreground">файлъ не выбранъ</span>
                      )}
                    </div>
                    <textarea
                      value={pdfNote}
                      onChange={(e) => setPdfNote(e.target.value)}
                      placeholder={pdfs.length === 0 ? 'Комментарій къ работе (необязательно)' : 'Что пересобралъ по замечаніямъ…'}
                      rows={2}
                      className="w-full text-sm border border-[#B08D46]/60 bg-card px-3 py-2 resize-none"
                    />
                    <button
                      onClick={uploadPdf}
                      disabled={busy !== '' || !pdfFile}
                      title="Файл уйдётъ въ Storage и появится у руководителя на «Нормоконтроле» какъ новая версія на проверкѣ"
                      className="inline-flex items-center gap-1.5 h-10 px-6 font-display text-[10px] uppercase tracking-[0.18em] border border-[#6E2415] bg-[#8C2F1B] text-[#F3EDDF] transition-all duration-200 hover:bg-[#7A2715] active:scale-[0.99] disabled:opacity-40 disabled:cursor-not-allowed"
                    >
                      {busy === 'pdf' ? <Loader2 className="w-4 h-4 animate-spin" /> : <Upload className="w-4 h-4" />}
                      выгрузить и отправить на проверку
                    </button>
                  </div>

                  {pdfs.length === 0 ? (
                    <p className="font-quote italic text-sm text-muted-foreground py-4 text-center border-t border-border">
                      PDF ещё не загружался.
                    </p>
                  ) : (
                    <div className="space-y-3 border-t border-border pt-4">
                      {pdfs.map((s) => {
                        const st = PDF_STATUS[s.status] ?? PDF_STATUS.pending
                        const open = openPdfId === s.id
                        return (
                          <div key={s.id} className="border border-[#B08D46]/50 bg-background/40 px-5 py-4 animate-fade-up">
                            {/* шапка карточки целиком кликабельна (идиома «Ревью кода») */}
                            <div
                              role="button"
                              tabIndex={0}
                              onClick={() => setOpenPdfId(open ? null : s.id)}
                              onKeyDown={(e) => {
                                if (e.key === 'Enter' || e.key === ' ') {
                                  e.preventDefault()
                                  setOpenPdfId(open ? null : s.id)
                                }
                              }}
                              aria-expanded={open}
                              className="flex flex-wrap items-center gap-2 cursor-pointer select-none group/ver"
                            >
                              <span className="font-display text-[10px] uppercase tracking-[0.18em] text-[#8C2F1B] group-hover/ver:text-[#6E2415]">
                                Версія №{s.version}
                              </span>
                              <span className="text-xs text-muted-foreground font-quote italic flex items-center gap-1 min-w-0">
                                <FileText className="w-3 h-3 shrink-0" />
                                <span className="truncate max-w-[220px]" title={s.file_name ?? undefined}>{s.file_name ?? '—'}</span>
                                <span className="shrink-0">· {fmtSize(s.size_bytes)} · {fmtStamp(s.created_at)}</span>
                              </span>
                              <span className={`px-2 py-0.5 text-[10px] font-display uppercase tracking-[0.12em] border ${st.cls}`}>
                                {st.label}
                              </span>
                              <span className="flex items-center gap-2 ml-auto">
                                <button
                                  onClick={(e) => {
                                    e.stopPropagation()
                                    downloadPdf(s)
                                  }}
                                  onKeyDown={(e) => e.stopPropagation()}
                                  disabled={busy !== ''}
                                  title="Скачать PDF на дискъ"
                                  className="inline-flex items-center gap-1.5 h-8 px-3 font-display text-[10px] uppercase tracking-[0.18em] border border-[#B08D46]/60 bg-card text-foreground transition-all duration-200 hover:border-[#8C2F1B] hover:text-[#8C2F1B] disabled:opacity-40 disabled:cursor-not-allowed"
                                >
                                  {busy === `dl-${s.id}` ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Download className="w-3.5 h-3.5" />}
                                  скачать pdf
                                </button>
                                <span
                                  title={open ? 'Свернуть' : 'Показать замечанія'}
                                  className="p-1.5 border border-[#B08D46]/50 text-muted-foreground group-hover/ver:text-[#8C2F1B] group-hover/ver:border-[#8C2F1B] transition-colors"
                                >
                                  <ChevronDown className={`w-4 h-4 transition-transform duration-500 ${open ? 'rotate-180' : ''}`} />
                                </span>
                              </span>
                            </div>
                            {s.note && (
                              <p className="font-quote italic text-xs text-muted-foreground mt-2">
                                комментарийъ студента: {s.note}
                              </p>
                            )}
                            <Collapse open={open}>
                              <div className="pt-3">
                                {s.review_text ? (
                                  <div className="border border-border bg-card px-4 py-3">
                                    <p className="font-display text-[10px] uppercase tracking-[0.3em] text-muted-foreground mb-2">
                                      Замечанія нормоконтролёра
                                      {s.reviewed_at ? ` · ${fmtStamp(s.reviewed_at)}` : ''}
                                    </p>
                                    <p className="text-sm whitespace-pre-line leading-relaxed">{s.review_text}</p>
                                  </div>
                                ) : (
                                  <p className="font-quote italic text-sm text-muted-foreground">
                                    Замечаній пока нетъ — руководитель ещё не смотрѣлъ эту версію.
                                  </p>
                                )}
                              </div>
                            </Collapse>
                          </div>
                        )
                      })}
                    </div>
                  )}
                </div>
              ) : (
                <p className="font-quote italic text-sm text-muted-foreground py-6 text-center">
                  PDF загрузить нельзя: подача въ этомъ цикле не утверждена.
                </p>
              )}
            </div>
          </div>
        </>
      )}
    </div>
  )
}
