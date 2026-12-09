'use server'

/* ── Шагъ 5б. ИИ-ревью кода: действия студента ──
   Поверхъ шага 5а (app/student/my-work): архивы уже загружаются тамъ,
   здесь — только ИИ-проверка версий съ GigaChat и отчёты.
   Право UPDATE у студента по-прежнему нетъ (шапка 5а): все записи
   ИИ-полейъ идутъ черезъ SECURITY DEFINER функцию code_review_ai_write. */

import { createClient } from '@/lib/supabase/server'
import { extractCodeFromZip, MAX_CHUNKS } from '@/lib/code-review'

type ActionResult = { ok: boolean; message?: string }

type Db = Awaited<ReturnType<typeof createClient>>

/* Квота ИИ-проверокъ за циклъ — переопределяется въ .env.local: GIGA_REVIEW_MAX_RUNS */
const MAX_RUNS = Number(process.env.GIGA_REVIEW_MAX_RUNS || 6)
const COOLDOWN_MS = 5 * 60 * 1000 // пауза между прогонами, чтобы не жечь токены

async function requireStudent() {
  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) throw new Error('Не авторизован')

  const { data: profile } = await supabase
    .from('profiles')
    .select('role, is_active')
    .eq('id', user.id)
    .single()

  if (!profile || profile.role !== 'student') {
    throw new Error('Доступ только для студентов')
  }
  if (profile.is_active === false) {
    throw new Error('Учетная запись отключена')
  }
  return user.id
}

/* Окно этапа «code_review» открыто? (какъ въ подачѣ темы, stage другой) */
async function isCodeReviewWindowOpen(supabase: Db, cycleId: string): Promise<boolean> {
  const { data: win } = await supabase
    .from('regulation_windows')
    .select('starts_on, ends_on')
    .eq('cycle_id', cycleId)
    .eq('stage', 'code_review')
    .limit(1)
    .maybeSingle()

  if (!win) return false

  const n = new Date()
  const today = `${n.getFullYear()}-${String(n.getMonth() + 1).padStart(2, '0')}-${String(n.getDate()).padStart(2, '0')}`
  return win.starts_on <= today && win.ends_on >= today
}

/* ── Состояніе раздела: окно, квота, версии и их ревью ── */
export async function getReviewOverview() {
  const uid = await requireStudent()
  const supabase = await createClient()

  const { data: cycle } = await supabase
    .from('cycles')
    .select('id, name')
    .eq('status', 'active')
    .order('created_at', { ascending: false })
    .limit(1)
    .maybeSingle()

  const { data: subs } = await supabase
    .from('code_submissions')
    .select(`id, version, file_name, size_bytes, note, confirmed, created_at,
             review_status, review_text, review_model, reviewed_at,
             ai_chunks_done, ai_chunks_total, ai_tokens, ai_error,
             supervisor_comment`)
    .eq('cycle_id', cycle?.id ?? '00000000-0000-0000-0000-000000000000')
    .order('version', { ascending: false })

  const rows = (subs as unknown as {
    id: string; version: number; file_name: string | null; size_bytes: number | null
    note: string | null; confirmed: boolean; created_at: string
    review_status: string; review_text: string | null; review_model: string | null
    reviewed_at: string | null; ai_chunks_done: number; ai_chunks_total: number
    ai_tokens: number; ai_error: string | null; supervisor_comment: string | null
  }[]) || []

  /* квота: сколько версий цикла уже прошло ИИ-проверку */
  let usedRuns = 0
  if (cycle) {
    const { count } = await supabase
      .from('code_submissions')
      .select('id', { count: 'exact', head: true })
      .eq('cycle_id', cycle.id)
      .neq('review_status', 'pending')
    usedRuns = count ?? 0
  }

  /* пауза между прогонами — по послѣднему завершенному ИИ-ревью */
  let cooldownLeft = 0
  const finished = rows.filter((r) => r.reviewed_at).map((r) => new Date(r.reviewed_at!).getTime())
  const activeId = rows.find((r) => r.review_status === 'running')?.id ?? null
  if (finished.length > 0) {
    const left = Math.max(...finished) + COOLDOWN_MS - Date.now()
    if (left > 0) cooldownLeft = Math.ceil(left / 1000)
  }
  if (activeId) cooldownLeft = 0 // активный прогонъ самъ держитъ кнопку

  return {
    ok: true as const,
    hasCycle: !!cycle,
    windowOpen: cycle ? await isCodeReviewWindowOpen(supabase, cycle.id) : false,
    maxRuns: MAX_RUNS,
    usedRuns,
    remaining: Math.max(0, MAX_RUNS - usedRuns),
    cooldownSecondsLeft: cooldownLeft,
    activeId,
    submissions: rows,
  }
}

/* ── Запустить ИИ-ревью версии архива ── */
export async function startAiReview(submissionId: string): Promise<ActionResult & { id?: string }> {
  const uid = await requireStudent()
  const supabase = await createClient()

  const { data: cycle } = await supabase
    .from('cycles')
    .select('id')
    .eq('status', 'active')
    .order('created_at', { ascending: false })
    .limit(1)
    .maybeSingle()
  if (!cycle) return { ok: false, message: 'Активного цикла нетъ — ревью недоступно' }

  const open = await isCodeReviewWindowOpen(supabase, cycle.id)
  if (!open) {
    return { ok: false, message: 'Окно «Ревью кода» закрыто — ИИ-проверка недоступна' }
  }

  /* своя строка (RLS) и статусъ */
  const { data: row } = await supabase
    .from('code_submissions')
    .select('id, version, storage_path, review_status, confirmed')
    .eq('id', submissionId)
    .maybeSingle()
  const sub = row as unknown as
    { id: string; version: number; storage_path: string; review_status: string; confirmed: boolean } | null
  if (!sub) return { ok: false, message: 'Версія не найдена' }
  if (sub.confirmed) {
    return { ok: false, message: 'Версія подтверждена руководителемъ — ИИ-проверка закрыта' }
  }
  if (sub.review_status !== 'pending') {
    return { ok: false, message: `ИИ-ревью этой версии уже было (${sub.review_status}) — загрузите новую версию въ «Моей работѣ»` }
  }

  /* параллельный прогонъ запрещёнъ */
  const { data: runningRows } = await supabase
    .from('code_submissions')
    .select('id')
    .eq('review_status', 'running')
    .limit(1)
  if (runningRows && runningRows.length > 0) {
    return { ok: false, message: 'Дождитесь завершения текущего прогона' }
  }

  /* квота за циклъ */
  const { count } = await supabase
    .from('code_submissions')
    .select('id', { count: 'exact', head: true })
    .eq('cycle_id', cycle.id)
    .neq('review_status', 'pending')
  if ((count ?? 0) >= MAX_RUNS) {
    return { ok: false, message: `Лимитъ ИИ-проверокъ исчерпанъ — ${MAX_RUNS} за циклъ` }
  }

  /* пауза между прогонами */
  const { data: lastRows } = await supabase
    .from('code_submissions')
    .select('reviewed_at')
    .not('reviewed_at', 'is', null)
    .order('reviewed_at', { ascending: false })
    .limit(1)
  const last = (lastRows as unknown as { reviewed_at: string }[] | null)?.[0]
  if (last && Date.now() - new Date(last.reviewed_at).getTime() < COOLDOWN_MS) {
    const min = Math.max(1, Math.ceil((new Date(last.reviewed_at).getTime() + COOLDOWN_MS - Date.now()) / 60000))
    return { ok: false, message: `Подождите ещё ${min} мин. между прогонами` }
  }

  /* архивъ изъ своей папки въ Storage — и валидация содержимого до статуса running */
  const { data: blob, error: dlErr } = await supabase.storage.from('code-archives').download(sub.storage_path)
  if (dlErr || !blob) return { ok: false, message: 'Архивъ не найденъ въ хранилище' }

  let chunksTotal: number
  try {
    const extracted = extractCodeFromZip(await blob.arrayBuffer())
    if (extracted.chunks.length > MAX_CHUNKS) {
      return {
        ok: false,
        message: `Кодъ слишкомъ большой: ${extracted.chunks.length} частей при лимитѣ ${MAX_CHUNKS}. Уберите сгенерированныя папки и зависимости`,
      }
    }
    chunksTotal = extracted.chunks.length
  } catch (e) {
    return { ok: false, message: e instanceof Error ? e.message : 'Архивъ не читается' }
  }

  /* pending → running черезъ SECURITY DEFINER функцию (студентъ UPDATE не имѣетъ) */
  const model = (process.env.AI_REVIEW_MODEL ?? '').trim() || 'GigaChat-2-Max'
  const { data: written, error: rpcErr } = await supabase.rpc('code_review_ai_write', {
    p_id: sub.id, p_status: 'running', p_done: 0, p_total: chunksTotal,
    p_tokens: 0, p_text: null, p_parts: null, p_model: model, p_error: null,
  })
  if (rpcErr || !written) {
    return { ok: false, message: rpcErr?.message || 'Не удалось начать прогонъ (версія уже проверяется?)' }
  }

  return { ok: true, message: `ИИ-ревью версии №${sub.version} запущено`, id: sub.id }
}

/* ── Прогрессъ прогона (опросъ со страницы) ── */
export async function getReviewProgress(id: string) {
  await requireStudent()
  const supabase = await createClient()

  const { data: row } = await supabase
    .from('code_submissions')
    .select(`id, version, file_name, review_status, review_text, review_model,
             ai_chunks_done, ai_chunks_total, ai_tokens, ai_error, reviewed_at`)
    .eq('id', id)
    .maybeSingle()

  if (!row) return { ok: false as const, message: 'Прогонъ не найденъ' }
  return { ok: true as const, run: row as unknown as {
    id: string; version: number; file_name: string | null; review_status: string
    review_text: string | null; review_model: string | null
    ai_chunks_done: number; ai_chunks_total: number; ai_tokens: number
    ai_error: string | null; reviewed_at: string | null
  } }
}
