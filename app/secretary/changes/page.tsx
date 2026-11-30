'use client'
import { createClient } from '@/lib/supabase/client'
import NoticeToast from '@/components/notice-toast'
import { useState, useEffect } from 'react'
import {
  generateChangeOrder, markHeadOk, rejectChangeRequest,
  deleteChangeOrder, setChangeOrderSigned, applyChangeOrder,
} from './actions'
import {
  Loader2, Plus, AlertCircle, CheckCircle2, X,
  FileText, PenLine, Trash2, ChevronDown, ChevronUp, Ban, Stamp,
} from 'lucide-react'

/* ── Типы ── */
type ChangeRequest = {
  id: string
  status: string
  old_title: string
  new_title: string
  reason: string
  decided_note: string | null
  created_at: string
  student: { full_name: string } | null
}
type ChangeOrder = {
  id: string
  cycle_id: string
  order_no: string | null
  order_date: string | null
  status: string
  created_at: string
  cycle: { name: string } | null
}

const CHANGE_STATUS_LABELS: Record<string, string> = {
  pending: 'Подано · ждёт визы руководителя',
  supervisor_ok: 'Подписано руководителемъ',
  head_ok: 'Согласовано зав. кафедрой',
  in_order: 'Въ приказѣ-измененіи',
  applied: 'Изменено приказомъ',
  rejected: 'Отклонено',
}

const ORDER_STATUS_LABELS: Record<string, string> = {
  draft: 'Проектъ',
  signed: 'Подписанъ',
  applied: 'Примененъ',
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

function StatusBadge({ status }: { status: string }) {
  const label = ORDER_STATUS_LABELS[status] ?? status
  const applied = status === 'applied'
  const signed = status === 'signed'
  return (
    <span
      className={`inline-block font-display text-[9px] uppercase tracking-[0.18em] px-2.5 py-1 border ${
        applied
          ? 'bg-[#8C2F1B] border-[#6E2415] text-[#F3EDDF] shadow-[inset_0_0_0_1px_rgba(243,237,223,0.2)]'
          : signed
            ? 'border-[#B08D46]/60 bg-[#B08D46]/10 text-[#8A6B2F]'
            : 'border-border bg-secondary text-muted-foreground'
      }`}
    >
      {label}
    </span>
  )
}

function ChangeBadge({ status }: { status: string }) {
  return (
    <span
      className={`inline-block font-display text-[9px] uppercase tracking-[0.18em] px-2.5 py-1 border ${
        status === 'rejected'
          ? 'border-[#8C2F1B]/60 bg-[#8C2F1B]/5 text-[#8C2F1B]'
          : status === 'applied'
            ? 'border-[#3E5A30]/60 bg-[#3E5A30]/10 text-[#3E5A30]'
            : status === 'pending'
              ? 'border-border bg-secondary text-muted-foreground'
              : 'border-[#B08D46]/60 bg-[#B08D46]/10 text-[#8A6B2F]'
      }`}
    >
      {CHANGE_STATUS_LABELS[status] ?? status}
    </span>
  )
}

function WaxButton({ children, className = '' }: { children: React.ReactNode; className?: string }) {
  return (
    <span className={`group relative block overflow-hidden border border-[#6E2415] bg-[#8C2F1B] text-[#F3EDDF] text-[12px] font-semibold uppercase tracking-[0.22em] shadow-[inset_0_0_0_1px_rgba(243,237,223,0.25)] transition-all duration-200 hover:bg-[#7A2715] hover:shadow-[0_8px_22px_-8px_rgba(140,47,27,0.6),inset_0_0_0_1px_rgba(243,237,223,0.25)] active:scale-[0.99] ${className}`}>
      <span
        className="absolute inset-y-0 left-0 w-1/3 -translate-x-[160%] group-hover:translate-x-[380%] transition-transform duration-700 ease-out bg-gradient-to-r from-transparent via-[#C9A45C]/35 to-transparent pointer-events-none"
        aria-hidden
      />
      <span className="relative z-10 flex items-center justify-center gap-2.5 h-full">{children}</span>
    </span>
  )
}

export default function SecretaryChangesPage() {
  const [requests, setRequests] = useState<ChangeRequest[]>([])
  const [orders, setOrders] = useState<ChangeOrder[]>([])
  const [cycle, setCycle] = useState<{ id: string; name: string } | null>(null)
  const [loading, setLoading] = useState(true)
  const [notice, setNotice] = useState<{ type: 'ok' | 'err'; text: string } | null>(null)

  // приказы-измененія: составъ + busy
  const [expandedId, setExpandedId] = useState<string | null>(null)
  const [items, setItems] = useState<Record<string, ChangeRequest[]>>({})
  const [itemsLoading, setItemsLoading] = useState<string | null>(null)
  const [busyId, setBusyId] = useState<string | null>(null)

  // подписаніе (модаль: № + дата)
  const [signingOrder, setSigningOrder] = useState<ChangeOrder | null>(null)
  const [orderNo, setOrderNo] = useState('')
  const [orderDate, setOrderDate] = useState('')
  const [signBusy, setSignBusy] = useState(false)
  const [signError, setSignError] = useState<string | null>(null)

  // отказ (модаль)
  const [rejecting, setRejecting] = useState<ChangeRequest | null>(null)
  const [rejectNote, setRejectNote] = useState('')
  const [rejectBusy, setRejectBusy] = useState(false)

  // удаленіе проекта (модаль)
  const [deletingOrder, setDeletingOrder] = useState<ChangeOrder | null>(null)
  const [deleteBusy, setDeleteBusy] = useState(false)

  useEffect(() => {
    loadAll()
  }, [])

  const loadAll = async () => {
    const supabase = createClient()

    const { data: cycleData } = await supabase
      .from('cycles')
      .select('id, name')
      .eq('status', 'active')
      .maybeSingle()
    setCycle(cycleData)

    const { data: reqData } = await supabase
      .from('topic_changes')
      .select('id, status, old_title, new_title, reason, decided_note, created_at, student:profiles!topic_changes_student_id_fkey(full_name)')
      .order('created_at', { ascending: false })
    setRequests((reqData as unknown as ChangeRequest[]) || [])

    const { data: ordData, error } = await supabase
      .from('change_orders')
      .select('id, cycle_id, order_no, order_date, status, created_at, cycle:cycles(name)')
      .order('created_at', { ascending: false })
    if (error) {
      setNotice({ type: 'err', text: 'Ошибка загрузки приказов: ' + error.message })
    } else {
      setOrders((ordData as unknown as ChangeOrder[]) || [])
    }
    setLoading(false)
  }

  const toggleExpand = async (order: ChangeOrder) => {
    if (expandedId === order.id) {
      setExpandedId(null)
      return
    }
    setExpandedId(order.id)
    setItemsLoading(order.id)

    const supabase = createClient()
    const { data } = await supabase
      .from('topic_changes')
      .select('id, status, old_title, new_title, student:profiles!topic_changes_student_id_fkey(full_name)')
      .eq('change_order_id', order.id)
      .order('created_at')
    setItems((prev) => ({ ...prev, [order.id]: (data as unknown as ChangeRequest[]) || [] }))
    setItemsLoading(null)
  }

  const handleGenerate = async () => {
    if (!cycle) return
    setBusyId('generate')
    setNotice(null)
    const result = await generateChangeOrder(cycle.id)
    setBusyId(null)

    if (!result.success) {
      setNotice({ type: 'err', text: result.error || 'Ошибка сборки' })
      return
    }
    setNotice({ type: 'ok', text: `Проектъ приказа-измененія собранъ: заявленій въ приказѣ — ${(result as any).count}. Проверьте составъ и распечатайте.` })
    loadAll()
  }

  const handleHeadOk = async (id: string) => {
    setBusyId(id)
    setNotice(null)
    const result = await markHeadOk(id)
    setBusyId(null)
    if (!result.success) {
      setNotice({ type: 'err', text: result.error || 'Ошибка визы' })
      return
    }
    setNotice({ type: 'ok', text: 'Виза зав. кафедрой отмечена' })
    loadAll()
  }

  const doReject = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!rejecting) return

    setRejectBusy(true)
    const result = await rejectChangeRequest(rejecting.id, rejectNote)
    setRejectBusy(false)

    if (!result.success) {
      setNotice({ type: 'err', text: result.error || 'Ошибка отказа' })
      return
    }
    setRejecting(null)
    setNotice({ type: 'ok', text: 'Заявление отклонено — студент увидит причину' })
    loadAll()
  }

  const doSign = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!signingOrder) return

    if (!orderNo.trim()) {
      setSignError('Укажите номер приказа ректората')
      return
    }

    setSignBusy(true)
    setSignError(null)
    const result = await setChangeOrderSigned(signingOrder.id, orderNo, orderDate || null)
    setSignBusy(false)

    if (!result.success) {
      setSignError(result.error || 'Ошибка')
      return
    }
    setSigningOrder(null)
    setNotice({ type: 'ok', text: 'Приказъ подписанъ — можно применять и печатать съ номеромъ' })
    loadAll()
  }

  const handleApply = async (order: ChangeOrder) => {
    setBusyId(order.id)
    setNotice(null)
    const result = await applyChangeOrder(order.id)
    setBusyId(null)

    if (!result.success) {
      setNotice({ type: 'err', text: result.error || 'Ошибка применения' })
      return
    }
    setNotice({ type: 'ok', text: `Приказъ примененъ: темъ изменено — ${(result as any).count}. Студенты видят новые темы.` })
    loadAll()
  }

  const doDeleteOrder = async () => {
    if (!deletingOrder) return
    setDeleteBusy(true)
    const result = await deleteChangeOrder(deletingOrder.id)
    setDeleteBusy(false)

    if (!result.success) {
      setNotice({ type: 'err', text: result.error || 'Ошибка удаления' })
      setDeletingOrder(null)
      return
    }
    if (expandedId === deletingOrder.id) setExpandedId(null)
    setDeletingOrder(null)
    loadAll()
  }

  const headOkCount = requests.filter((r) => r.status === 'head_ok').length
  const hasOpenOrder = orders.some((o) => o.status === 'draft' || o.status === 'signed')

  if (loading) {
    return (
      <div
        className="flex flex-col items-center justify-center gap-4 animate-fade-in"
        style={{ minHeight: 'calc(100vh - 6rem)' }}
      >
        <Loader2 className="w-6 h-6 animate-spin text-[#8C2F1B]" />
        <p className="font-quote italic text-muted-foreground">Канцелярия готовит измененія...</p>
      </div>
    )
  }

  return (
    <div className="space-y-8">
      {/* ── Шапка ── */}
      <div className="animate-fade-up">
        <p className="font-display text-[10px] tracking-[0.36em] text-muted-foreground">
          РАЗДЕЛЪ V · ИЗМЕНЕНІЯ ТЕМЪ
        </p>
        <h1 className="font-display text-3xl font-bold tracking-tight mt-2 [text-shadow:0_1px_0_rgba(255,255,255,0.6)]">
          Измененія темъ
        </h1>
        <p className="font-quote italic text-muted-foreground mt-2">
          заявление → виза руководителя → виза зав. кафедрой → общий приказъ-измененіе
        </p>
      </div>

      {/* ── Уведомление-тост ── */}
      <NoticeToast notice={notice} onClose={() => setNotice(null)} />

      {/* ── Сборка проекта ── */}
      {cycle ? (
        <div className="relative border border-[#B08D46]/50 bg-card p-1.5 shadow-[0_1px_2px_rgba(43,33,24,0.06),0_18px_44px_-22px_rgba(43,33,24,0.35)] animate-fade-up">
          <Corners />
          <div className="border border-border px-7 py-6 flex flex-wrap items-center justify-between gap-4">
            <div>
              <p className="font-display text-[10px] uppercase tracking-[0.3em] text-muted-foreground">
                Активный циклъ · {cycle.name}
              </p>
              <p className="font-quote italic text-sm text-muted-foreground mt-1">
                согласовано зав. кафедрой: {headOkCount} · въ приказа́хъ дальше — № и дата ректората
              </p>
            </div>
            <button
              onClick={handleGenerate}
              disabled={busyId === 'generate' || headOkCount === 0 || hasOpenOrder}
              className="disabled:opacity-60"
              title={
                hasOpenOrder
                  ? 'Открытый приказ-изменение уже есть'
                  : headOkCount === 0
                    ? 'Нет заявлений с визой зав. кафедрой'
                    : 'Собрать проектъ приказа-измененія'
              }
            >
              <WaxButton className="h-12 px-8">
                {busyId === 'generate' ? (
                  <>
                    <Loader2 className="w-4 h-4 animate-spin" />
                    Собирается...
                  </>
                ) : (
                  <>
                    <Plus className="w-4 h-4" />
                    Собрать проектъ
                  </>
                )}
              </WaxButton>
            </button>
          </div>
        </div>
      ) : (
        <div className="relative border border-[#B08D46]/50 bg-card p-1.5 shadow-[0_1px_2px_rgba(43,33,24,0.06),0_18px_44px_-22px_rgba(43,33,24,0.3)] animate-fade-up">
          <Corners />
          <div className="border border-border px-6 py-12 text-center">
            <FileText className="w-8 h-8 mx-auto text-[#B08D46]/60 mb-4" />
            <p className="font-display text-lg font-bold">Активного цикла нет</p>
            <p className="font-quote italic text-sm text-muted-foreground mt-2">
              Измененія формируются для активного цикла
            </p>
          </div>
        </div>
      )}

      {/* ── Заявленія ── */}
      <div className="relative">
        <div className="relative border border-[#B08D46]/50 bg-card p-1.5 shadow-[0_1px_2px_rgba(43,33,24,0.06),0_18px_44px_-22px_rgba(43,33,24,0.3)] animate-fade-up [animation-delay:100ms]">
          <Corners />
          <div className="border border-border px-6 py-5">
            <p className="text-center text-[10px] uppercase tracking-[0.3em] text-muted-foreground pb-3 border-b border-border mb-2">
              Заявленія студентовъ · {requests.length}
            </p>

            {requests.length === 0 ? (
              <p className="font-quote italic text-sm text-muted-foreground text-center py-6">
                Заявлений нет — студенты подаютъ ихъ въ «Выборѣ темы» после приказа
              </p>
            ) : (
              <div className="space-y-3">
                {requests.map((r, i) => (
                  <div
                    key={r.id}
                    className="border border-border px-5 py-4 flex items-start gap-4 animate-fade-up"
                    style={{ animationDelay: `${Math.min(i, 10) * 40}ms` }}
                  >
                    <div className="min-w-0 flex-1">
                      <p className="font-display text-[15px] font-bold">
                        {r.student?.full_name || 'Студентъ'}
                      </p>
                      <p className="text-sm mt-1 font-quote">
                        <span className="text-muted-foreground line-through decoration-[#8C2F1B]/40">«{r.old_title}»</span>
                        {' → '}
                        <span className="font-bold">«{r.new_title}»</span>
                      </p>
                      <p className="font-quote italic text-xs text-muted-foreground mt-1">
                        причина: {r.reason}
                      </p>
                      {r.status === 'rejected' && r.decided_note && (
                        <div className="mt-2 inline-block border border-[#8C2F1B]/50 bg-[#8C2F1B]/5 px-3 py-1.5 -rotate-1">
                          <p className="font-display text-[9px] uppercase tracking-[0.18em] text-[#8C2F1B]">Отказъ</p>
                          <p className="font-quote italic text-xs text-red-900 mt-0.5 whitespace-pre-wrap">{r.decided_note}</p>
                        </div>
                      )}
                    </div>
                    <div className="flex flex-col items-end gap-2 shrink-0">
                      <ChangeBadge status={r.status} />
                      {r.status === 'pending' && (
                        <p className="font-quote italic text-[10px] text-muted-foreground">
                          ждёмъ визы руководителя
                        </p>
                      )}
                      {r.status === 'supervisor_ok' && (
                        <button
                          onClick={() => handleHeadOk(r.id)}
                          disabled={busyId === r.id}
                          title="Зав. кафедрой подписал — отметить визу"
                          className="inline-flex items-center gap-1.5 border border-[#6E2415] bg-[#8C2F1B] text-[#F3EDDF] font-display text-[10px] uppercase tracking-[0.15em] px-3 py-2 transition-all duration-200 hover:bg-[#7A2715] active:scale-[0.99] disabled:opacity-50"
                        >
                          <Stamp className="w-3.5 h-3.5" />
                          {busyId === r.id ? 'Ставится...' : 'Виза зав. кафедрой'}
                        </button>
                      )}
                      {['pending', 'supervisor_ok', 'head_ok'].includes(r.status) && (
                        <button
                          onClick={() => { setRejecting(r); setRejectNote('') }}
                          title="Отклонить заявление"
                          className="inline-flex items-center gap-1.5 border border-[#8C2F1B]/60 text-[#8C2F1B] bg-[#8C2F1B]/5 px-3 py-2 font-display text-[10px] uppercase tracking-[0.15em] hover:bg-[#8C2F1B] hover:text-[#F3EDDF] transition-colors"
                        >
                          <Ban className="w-3.5 h-3.5" />
                          Отказъ
                        </button>
                      )}
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      </div>

      {/* ── Реестр приказов-измененій ── */}
      <div className="relative">
        <span
          className="absolute -top-8 -right-2 font-display text-[9rem] leading-none text-[#B08D46]/[0.06] select-none pointer-events-none"
          aria-hidden
        >
          Δ
        </span>

        {orders.length === 0 ? (
          <div className="relative border border-[#B08D46]/50 bg-card p-1.5 shadow-[0_1px_2px_rgba(43,33,24,0.06),0_18px_44px_-22px_rgba(43,33,24,0.3)] animate-fade-up [animation-delay:150ms]">
            <Corners />
            <div className="border border-border px-6 py-12 text-center">
              <FileText className="w-8 h-8 mx-auto text-[#B08D46]/60 mb-4" />
              <p className="font-display text-lg font-bold">Приказов-измененій нетъ</p>
              <p className="font-quote italic text-sm text-muted-foreground mt-2">
                Соберите проектъ изъ согласованныхъ заявленій
              </p>
            </div>
          </div>
        ) : (
          <div className="space-y-4">
            {orders.map((order, i) => {
              const isExpanded = expandedId === order.id
              const orderItems = items[order.id]
              return (
                <div
                  key={order.id}
                  className="relative border border-[#B08D46]/50 bg-card p-1.5 shadow-[0_1px_2px_rgba(43,33,24,0.06),0_18px_44px_-22px_rgba(43,33,24,0.3)] animate-fade-up"
                  style={{ animationDelay: `${Math.min(i, 10) * 60}ms` }}
                >
                  <Corners />
                  <div className="border border-border">
                    {/* шапка приказа */}
                    <div className="px-6 py-4 flex flex-wrap items-center gap-3">
                      <button
                        onClick={() => toggleExpand(order)}
                        className="p-1.5 border border-[#B08D46]/50 text-muted-foreground hover:text-[#8C2F1B] hover:border-[#8C2F1B] transition-colors"
                        title={isExpanded ? 'Свернуть составъ' : 'Составъ приказа'}
                      >
                        {isExpanded ? <ChevronUp className="w-4 h-4" /> : <ChevronDown className="w-4 h-4" />}
                      </button>

                      <div className="min-w-0 flex-1">
                        <p className="font-display text-lg font-bold tracking-tight [text-shadow:0_1px_0_rgba(255,255,255,0.6)]">
                          Приказъ-измененіе{order.order_no ? ` №${order.order_no}` : ''}
                          {order.order_date
                            ? ` отъ ${new Date(`${order.order_date}T00:00:00`).toLocaleDateString('ru-RU')}`
                            : ''}
                        </p>
                        <p className="font-quote italic text-sm text-muted-foreground mt-0.5">
                          циклъ «{order.cycle?.name || '—'}»{!order.order_no ? ` · отъ ${new Date(order.created_at).toLocaleDateString('ru-RU')}` : ''}
                        </p>
                      </div>

                      <StatusBadge status={order.status} />

                      {/* кнопки lifecycle */}
                      <div className="flex items-center gap-1.5">
                        <a
                          href={`/print/order-change?co=${order.id}&cycle=${order.cycle_id}`}
                          target="_blank"
                          rel="noreferrer"
                          title="Печать приказа-измененія"
                          className="p-2 border border-[#B08D46]/50 text-muted-foreground hover:text-[#8C2F1B] hover:border-[#8C2F1B] transition-colors"
                        >
                          <FileText className="w-3.5 h-3.5" />
                        </a>
                        {order.status === 'draft' && (
                          <>
                            <button
                              onClick={() => { setSigningOrder(order); setOrderNo(''); setOrderDate(''); setSignError(null) }}
                              title="Ректорат подписал — внести № и дату"
                              className="p-2 border border-[#8C2F1B]/60 text-[#8C2F1B] bg-[#8C2F1B]/5 hover:bg-[#8C2F1B] hover:text-[#F3EDDF] transition-colors"
                            >
                              <PenLine className="w-3.5 h-3.5" />
                            </button>
                            <button
                              onClick={() => setDeletingOrder(order)}
                              title="Удалить проектъ"
                              className="p-2 border border-[#B08D46]/50 text-muted-foreground hover:text-[#8C2F1B] hover:border-[#8C2F1B] transition-colors"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          </>
                        )}
                        {order.status === 'signed' && (
                          <button
                            onClick={() => handleApply(order)}
                            disabled={busyId === order.id}
                            title="Применить: перезаписать темы"
                            className="p-2 border border-[#8C2F1B]/60 text-[#8C2F1B] bg-[#8C2F1B]/5 hover:bg-[#8C2F1B] hover:text-[#F3EDDF] transition-colors disabled:opacity-50"
                          >
                            {busyId === order.id ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <CheckCircle2 className="w-3.5 h-3.5" />}
                          </button>
                        )}
                      </div>
                    </div>

                    {/* составъ приказа */}
                    {isExpanded && (
                      <div className="border-t border-border px-6 py-5 bg-secondary/30">
                        <p className="font-display text-[10px] uppercase tracking-[0.3em] text-muted-foreground mb-4">
                          Составъ приказа · пункты измененій
                        </p>

                        {itemsLoading === order.id ? (
                          <div className="flex items-center gap-2.5 py-4 justify-center">
                            <Loader2 className="w-4 h-4 animate-spin text-[#8C2F1B]" />
                            <p className="font-quote italic text-sm text-muted-foreground">Канцелярия готовитъ составъ...</p>
                          </div>
                        ) : orderItems && orderItems.length > 0 ? (
                          <div className="space-y-3">
                            {orderItems.map((it, j) => (
                              <div
                                key={it.id}
                                className="border border-border px-5 py-4 flex items-start gap-4 animate-fade-up"
                                style={{ animationDelay: `${j * 40}ms` }}
                              >
                                <div className="min-w-0 flex-1">
                                  <p className="font-display text-[15px] font-bold">
                                    {j + 1}. {it.student?.full_name || 'Студентъ'}
                                  </p>
                                  <p className="text-sm text-muted-foreground mt-1 font-quote">
                                    <span className="line-through decoration-[#8C2F1B]/40">«{it.old_title}»</span>
                                    {' → '}
                                    <span className="text-foreground font-bold">«{it.new_title}»</span>
                                  </p>
                                </div>
                                <ChangeBadge status={it.status} />
                              </div>
                            ))}
                          </div>
                        ) : (
                          <p className="font-quote italic text-sm text-muted-foreground text-center py-4">
                            Составъ пустъ
                          </p>
                        )}
                      </div>
                    )}
                  </div>
                </div>
              )
            })}
          </div>
        )}
      </div>

      {/* ── Подписаніе приказа (модаль) ── */}
      {signingOrder && (
        <div
          className="fixed inset-0 z-50 bg-black/40 flex items-center justify-center p-4 animate-fade-in"
          onClick={() => setSigningOrder(null)}
        >
          <div
            className="relative w-full max-w-md bg-card border border-[#B08D46]/50 p-1.5 shadow-[0_24px_60px_-20px_rgba(43,33,24,0.5)] animate-fade-up"
            onClick={(e) => e.stopPropagation()}
          >
            <Corners />
            <div className="border border-border px-7 py-6">
              <button
                onClick={() => setSigningOrder(null)}
                className="absolute top-3 right-3 text-muted-foreground hover:text-foreground transition-colors"
                aria-label="Закрыть"
              >
                <X className="w-4 h-4" />
              </button>

              <p className="text-center text-[10px] uppercase tracking-[0.3em] text-muted-foreground">
                Подписаніе ректоратомъ
              </p>
              <h2 className="font-display text-lg font-bold tracking-tight text-center mt-2 leading-snug">
                № и дата приказа
              </h2>
              <p className="font-quote italic text-sm text-muted-foreground text-center mt-3">
                Внесите номеръ и дату подписанного приказа-измененія — какъ въ документе ректората
              </p>

              {signError && (
                <div className="mt-4 flex items-start gap-2.5 border-l-2 border-[#8C2F1B] bg-red-50 px-4 py-3 animate-fade-up">
                  <AlertCircle className="w-4 h-4 text-[#8C2F1B] mt-0.5 shrink-0" />
                  <p className="text-sm text-red-800">{signError}</p>
                </div>
              )}

              <form onSubmit={doSign} className="mt-6 space-y-5">
                <div className="space-y-1.5">
                  <label htmlFor="co-no" className="block text-[11px] uppercase tracking-[0.18em] text-muted-foreground">
                    Номеръ (например 334-ст)
                  </label>
                  <input
                    id="co-no"
                    type="text"
                    value={orderNo}
                    onChange={(e) => setOrderNo(e.target.value)}
                    required
                    maxLength={40}
                    disabled={signBusy}
                    placeholder="334-ст"
                    className="w-full h-11 bg-[#FAF5E8] border border-input px-3.5 text-sm outline-none transition-all duration-200 focus:border-[#8C2F1B] focus:ring-3 focus:ring-[#8C2F1B]/10 disabled:opacity-50 placeholder:text-muted-foreground/50"
                  />
                </div>
                <div className="space-y-1.5">
                  <label htmlFor="co-date" className="block text-[11px] uppercase tracking-[0.18em] text-muted-foreground">
                    Дата подписанія
                  </label>
                  <input
                    id="co-date"
                    type="date"
                    value={orderDate}
                    onChange={(e) => setOrderDate(e.target.value)}
                    disabled={signBusy}
                    className="w-full h-11 bg-[#FAF5E8] border border-input px-3.5 text-sm outline-none transition-all duration-200 focus:border-[#8C2F1B] focus:ring-3 focus:ring-[#8C2F1B]/10 disabled:opacity-50"
                  />
                </div>

                <div className="grid grid-cols-2 gap-3">
                  <button
                    type="button"
                    onClick={() => setSigningOrder(null)}
                    className="h-11 border border-[#B08D46]/60 bg-card text-foreground font-display text-[11px] uppercase tracking-[0.2em] transition-all hover:border-[#8C2F1B] active:scale-[0.99]"
                  >
                    Отмена
                  </button>
                  <button
                    type="submit"
                    disabled={signBusy}
                    className="h-11 border border-[#6E2415] bg-[#8C2F1B] text-[#F3EDDF] font-display text-[11px] uppercase tracking-[0.2em] transition-all hover:bg-[#7A2715] active:scale-[0.99] disabled:opacity-60 flex items-center justify-center gap-2"
                  >
                    {signBusy ? <Loader2 className="w-4 h-4 animate-spin" /> : 'Подписанъ'}
                  </button>
                </div>
              </form>
            </div>
          </div>
        </div>
      )}

      {/* ── Отказ (модаль) ── */}
      {rejecting && (
        <div
          className="fixed inset-0 z-50 bg-black/40 flex items-center justify-center p-4 animate-fade-in"
          onClick={() => setRejecting(null)}
        >
          <div
            className="relative w-full max-w-md bg-card border border-[#B08D46]/50 p-1.5 shadow-[0_24px_60px_-20px_rgba(43,33,24,0.5)] animate-fade-up"
            onClick={(e) => e.stopPropagation()}
          >
            <Corners />
            <div className="border border-border px-7 py-6">
              <button
                onClick={() => setRejecting(null)}
                className="absolute top-3 right-3 text-muted-foreground hover:text-foreground transition-colors"
                aria-label="Закрыть"
              >
                <X className="w-4 h-4" />
              </button>

              <p className="text-center text-[10px] uppercase tracking-[0.3em] text-muted-foreground">
                Отказъ на заявленіе
              </p>
              <h2 className="font-display text-lg font-bold tracking-tight text-center mt-2 leading-snug">
                {rejecting.student?.full_name}
              </h2>
              <p className="font-quote italic text-sm text-muted-foreground text-center mt-2">
                «{rejecting.old_title}» → «{rejecting.new_title}»
              </p>

              <form onSubmit={doReject} className="mt-5 space-y-1.5">
                <label htmlFor="sec-reject-note" className="block text-[11px] uppercase tracking-[0.18em] text-muted-foreground">
                  Причина отказа (студент её увидит)
                </label>
                <textarea
                  id="sec-reject-note"
                  value={rejectNote}
                  onChange={(e) => setRejectNote(e.target.value)}
                  rows={3}
                  maxLength={1000}
                  required
                  placeholder="Почему тема не меняется..."
                  className="w-full bg-[#FAF5E8] border border-input px-3.5 py-2.5 text-sm outline-none transition-all duration-200 focus:border-[#8C2F1B] focus:ring-3 focus:ring-[#8C2F1B]/10 disabled:opacity-50 resize-none"
                />

                <div className="mt-4 grid grid-cols-2 gap-3">
                  <button
                    type="button"
                    onClick={() => setRejecting(null)}
                    className="h-11 border border-[#B08D46]/60 bg-card text-foreground font-display text-[11px] uppercase tracking-[0.2em] transition-all hover:border-[#8C2F1B] active:scale-[0.99]"
                  >
                    Отмена
                  </button>
                  <button
                    type="submit"
                    disabled={rejectBusy}
                    className="h-11 border border-[#6E2415] bg-[#8C2F1B] text-[#F3EDDF] font-display text-[11px] uppercase tracking-[0.2em] transition-all hover:bg-[#7A2715] active:scale-[0.99] disabled:opacity-60 flex items-center justify-center gap-2"
                  >
                    {rejectBusy ? <Loader2 className="w-4 h-4 animate-spin" /> : 'Отклонить'}
                  </button>
                </div>
              </form>
            </div>
          </div>
        </div>
      )}

      {/* ── Удаленіе проекта (модаль) ── */}
      {deletingOrder && (
        <div
          className="fixed inset-0 z-50 bg-black/40 flex items-center justify-center p-4 animate-fade-in"
          onClick={() => setDeletingOrder(null)}
        >
          <div
            className="relative w-full max-w-md bg-card border border-[#B08D46]/50 p-1.5 shadow-[0_24px_60px_-20px_rgba(43,33,24,0.5)] animate-fade-up"
            onClick={(e) => e.stopPropagation()}
          >
            <Corners />
            <div className="border border-border px-7 py-6">
              <button
                onClick={() => setDeletingOrder(null)}
                className="absolute top-3 right-3 text-muted-foreground hover:text-foreground transition-colors"
                aria-label="Закрыть"
              >
                <X className="w-4 h-4" />
              </button>

              <p className="text-center text-[10px] uppercase tracking-[0.3em] text-muted-foreground">
                Удаленіе проекта
              </p>
              <h2 className="font-display text-lg font-bold tracking-tight text-center mt-2 leading-snug">
                Проектъ приказа-измененія
              </h2>
              <p className="font-quote italic text-sm text-muted-foreground text-center mt-3">
                Заявления вернутся въ статус «согласовано зав. кафедрой» — можно собрать новый проектъ.
              </p>

              <div className="mt-6 grid grid-cols-2 gap-3">
                <button
                  onClick={() => setDeletingOrder(null)}
                  className="h-11 border border-[#B08D46]/60 bg-card text-foreground font-display text-[11px] uppercase tracking-[0.2em] transition-all hover:border-[#8C2F1B] active:scale-[0.99]"
                >
                  Отмена
                </button>
                <button
                  onClick={doDeleteOrder}
                  disabled={deleteBusy}
                  className="h-11 border border-[#6E2415] bg-[#8C2F1B] text-[#F3EDDF] font-display text-[11px] uppercase tracking-[0.2em] transition-all hover:bg-[#7A2715] active:scale-[0.99] disabled:opacity-60 flex items-center justify-center gap-2"
                >
                  {deleteBusy ? <Loader2 className="w-4 h-4 animate-spin" /> : 'Удалить'}
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* ── Подпись ── */}
      <p className="text-right font-quote italic text-xs text-muted-foreground/80 animate-fade-in [animation-delay:600ms]">
        Порядокъ по документамъ: заявленія → визы → приказъ-измененіе (№334-ст, №516-ст)
      </p>
    </div>
  )
}
