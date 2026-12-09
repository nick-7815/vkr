'use server'

/* ── Шагъ 5б. ИИ-ревью кода: дѣйствіе студента ──
   Поверхъ шага 5а (app/student/my-work): архивы загружаются тамъ, здесь
   — только ИИ-проверка версии. Право UPDATE у студента по-прежнему нетъ
   (шапка миграціи 5а): всѣ записи ИИ-полейъ идутъ черезъ SECURITY DEFINER
   функцию code_review_ai_write съ переходами pending → running → done/failed.
   Прогонъ — одно дѣйствіе, какъ генерація темъ въ ai-topics: читаетъ архивъ
   изъ Storage, проверяетъ частями черезъ chatComplete (GigaChat), послѣ
   каждой части пишетъ прогрессъ въ базу — вкладку можно закрыть, прогонъ
   дойдётъ до конца. Списки и прогрессъ страница читаетъ напрямую изъ
   Supabase (RLS), какъ «Моя работа». */

import { createClient } from '@/lib/supabase/server'
import { chatComplete } from '@/lib/local-ai/topics'
import {
  extractCodeFromZip, assembleReport, REVIEW_SYSTEM, buildUserPrompt, MAX_CHUNKS,
} from '@/lib/code-review'

type ActionResult = { ok: boolean; message?: string }

/* Квота ИИ-проверокъ за циклъ — переопределяется въ .env.local: GIGA_REVIEW_MAX_RUNS.
   Стандартно 3: отчёты по версии сохраняются, повторный прогонъ той же версии
   считается отдельной попыткой (SQL-сбросъ въ README-PATCH). */
const MAX_RUNS = Number(process.env.GIGA_REVIEW_MAX_RUNS || 3)
const COOLDOWN_MS = 5 * 60 * 1000 // пауза между прогонами, чтобы не жечь токены

/* Модели, доступные для выбора въ модалкѣ запуска — официальные идентификаторы
   изъ документации GigaChat (developers.sber.ru, поле model въ /v1/chat/completions).
   Порядокъ = порядокъ чиповъ; первая — стандартная модель по умолчанию: Ultra
   (самая мощная). Въ бою ограничьте списокъ подешевле, напримѣръ:
   AI_REVIEW_MODELS=GigaChat-2-Max (списокъ черезъ запятую). */
const REVIEW_MODELS = ['GigaChat-3-Ultra', 'GigaChat-2-Max', 'GigaChat-2-Pro']
/* На сколько минутъ модель автоматически становится недоступной послѣ 429
   (исчерпаны токены пакета или лимитъ запросовъ). Повторная попытка по
   истѣчении окна безопасна: отклонённый запросъ токеновъ не списываетъ. */
const DISABLE_WINDOW_MIN = 30

function allowedModels(): string[] {
  const raw = (process.env.AI_REVIEW_MODELS ?? '').trim()
  if (!raw) return REVIEW_MODELS
  const list = raw.split(',').map((s) => s.trim()).filter(Boolean)
  return list.length > 0 ? list : REVIEW_MODELS
}

type ModelState = { model: string; disabled_until: string | null; reason: string | null }
type Db = Awaited<ReturnType<typeof createClient>>

/* Недоступные сейчас модели — общая для кафедры таблица ai_model_state
   (миграція v4; состояние пакета, не студента). Просроченные строки считаются
   доступными (ленивое устаревание — чистить нечемъ и не нужно). Таблицы можетъ
   ещё не быть — тогда авто-недоступность просто выключена, всѣ модели живы. */
async function disabledModels(db: Db): Promise<Map<string, string>> {
  const out = new Map<string, string>()
  try {
    const { data, error } = await db
      .from('ai_model_state')
      .select('model, disabled_until, reason')
    if (error) throw error
    for (const r of (data as ModelState[] | null) ?? []) {
      if (r.disabled_until && new Date(r.disabled_until).getTime() > Date.now()) {
        out.set(r.model, r.disabled_until)
      }
    }
  } catch {
    /* миграція v4 не применена — работаемъ безъ авто-недоступности */
  }
  return out
}

/* Лимиты, модели и их доступность для интерфейса (квота и пауза считаются
   на странице какъ на сервере) */
export async function loadReviewLimits(): Promise<{
  maxRuns: number; cooldownMs: number;
  models: { id: string; disabledUntil: string | null }[];
  defaultModel: string;
}> {
  const models = allowedModels()
  const db = await createClient()
  const disabled = await disabledModels(db)
  const envModel = (process.env.AI_REVIEW_MODEL ?? '').trim()
  const available = models.filter((m) => !disabled.has(m))
  const defaultModel = models.includes(envModel) && !disabled.has(envModel)
    ? envModel
    : available.find((m) => m === 'GigaChat-3-Ultra') ?? available[0] ?? models[0]
  return {
    maxRuns: MAX_RUNS, cooldownMs: COOLDOWN_MS,
    models: models.map((m) => ({ id: m, disabledUntil: disabled.get(m) ?? null })),
    defaultModel,
  }
}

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

/* Понятные тексты ошибокъ модели — какъ въ ai-topics/actions */
function friendlyError(e: unknown): string {
  const raw = e instanceof Error ? e.message : 'Неизвестная ошибка ревью'
  if (/fetch failed|ECONNREFUSED/i.test(raw)) {
    return 'Нетъ подключения къ модели. Проверьте адресъ AI и соединеніе.'
  }
  return raw
}

/* ── Запустить ИИ-ревью версии архива ──
   Всѣ отказы — до перевода строки въ running, токены не тратятся.
   model — выборъ изъ модалки (валидируется по AI_REVIEW_MODELS/REVIEW_MODELS);
   безъ него работаетъ AI_REVIEW_MODEL изъ .env.local. */
export async function startAiReview(submissionId: string, model?: string): Promise<ActionResult> {
  const uid = await requireStudent()
  const supabase = await createClient()

  /* активный циклъ и окно этапа «Ревью кода» */
  const { data: cycle } = await supabase
    .from('cycles')
    .select('id')
    .eq('status', 'active')
    .order('created_at', { ascending: false })
    .limit(1)
    .maybeSingle()
  if (!cycle) return { ok: false, message: 'Активного цикла нетъ — ревью недоступно' }

  const { data: win } = await supabase
    .from('regulation_windows')
    .select('starts_on, ends_on')
    .eq('cycle_id', cycle.id)
    .eq('stage', 'code_review')
    .limit(1)
    .maybeSingle()
  const n = new Date()
  const today = `${n.getFullYear()}-${String(n.getMonth() + 1).padStart(2, '0')}-${String(n.getDate()).padStart(2, '0')}`
  if (!win || win.starts_on > today || win.ends_on < today) {
    return { ok: false, message: 'Окно «Ревью кода» закрыто — ИИ-проверка недоступна' }
  }

  /* своя строка (RLS) */
  const { data: row } = await supabase
    .from('code_submissions')
    .select('id, version, file_name, storage_path, review_status, confirmed')
    .eq('id', submissionId)
    .maybeSingle()
  const sub = row as unknown as
    { id: string; version: number; file_name: string | null; storage_path: string; review_status: string; confirmed: boolean } | null
  if (!sub) return { ok: false, message: 'Версія не найдена' }
  if (sub.confirmed) {
    return { ok: false, message: 'Версія подтверждена руководителемъ — ИИ-проверка закрыта' }
  }
  if (sub.review_status !== 'pending') {
    return { ok: false, message: 'ИИ-ревью этой версии уже было — загрузите новую версию въ «Моей работѣ»' }
  }

  /* параллельный прогонъ запрещёнъ */
  const { data: runningRows } = await supabase
    .from('code_submissions')
    .select('id')
    .eq('review_status', 'running')
    .limit(1)
  if (runningRows && runningRows.length > 0) {
    return { ok: false, message: 'Дождитесь завершенія текущего прогона' }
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

  /* модель доступна? — авто-недоступность при исчерпаніи токеновъ пакета (429),
     состояние общее для кафедры: таблица ai_model_state (миграція v4) */
  const envModel = (process.env.AI_REVIEW_MODEL ?? '').trim()
  const allowed = allowedModels()
  const chosenModel = model && allowed.includes(model) ? model : envModel || allowed[0]
  const disabled = await disabledModels(supabase)
  const blockedUntil = disabled.get(chosenModel)
  if (blockedUntil) {
    const until = new Date(blockedUntil).toLocaleTimeString('ru-RU', { hour: '2-digit', minute: '2-digit' })
    return { ok: false, message: `Модель ${chosenModel} сейчас недоступна (исчерпаны токены пакета или лимитъ запросовъ) до ${until} — выберите другую модель` }
  }

  /* архивъ изъ своей папки въ Storage — валидация содержимого до статуса running */
  const { data: blob, error: dlErr } = await supabase.storage.from('code-archives').download(sub.storage_path)
  if (dlErr || !blob) return { ok: false, message: 'Архивъ не найденъ въ хранилище' }

  let chunks: ReturnType<typeof extractCodeFromZip>['chunks']
  let filesCount = 0
  let linesTotal = 0
  try {
    const extracted = extractCodeFromZip(await blob.arrayBuffer())
    if (extracted.chunks.length > MAX_CHUNKS) {
      return {
        ok: false,
        message: `Кодъ слишкомъ большой: ${extracted.chunks.length} частей при лимитѣ ${MAX_CHUNKS}. Уберите сгенерированныя папки и зависимости`,
      }
    }
    chunks = extracted.chunks
    filesCount = extracted.files.length
    linesTotal = extracted.totalLines
  } catch (e) {
    return { ok: false, message: e instanceof Error ? e.message : 'Архивъ не читается' }
  }

  /* pending → running черезъ SECURITY DEFINER функцию; вторая попытка вернётъ false.
     Модель выбрана изъ белого списка и провѣрена на доступность выше. */
  const { data: started, error: rpcErr } = await supabase.rpc('code_review_ai_write', {
    p_id: sub.id, p_status: 'running', p_done: 0, p_total: chunks.length,
    p_tokens: 0, p_text: null, p_parts: null, p_model: chosenModel, p_error: null,
  })
  if (rpcErr || !started) {
    return { ok: false, message: 'Прогонъ уже начатъ въ другомъ окнѣ — дождитесь его завершенія' }
  }

  /* прогона по частямъ: запросъ модели → прогрессъ въ базу */
  try {
    let tokensUsed = 0
    let modelName = ''
    const parts: { label: string; files: string[]; review_md: string }[] = []

    for (let i = 0; i < chunks.length; i++) {
      const result = await chatComplete(
        [
          { role: 'system', content: REVIEW_SYSTEM },
          { role: 'user', content: buildUserPrompt(chunks[i], i + 1, chunks.length) },
        ],
        { maxTokens: 2048, model: chosenModel },
      )
      tokensUsed += result.tokensIn + result.tokensOut
      if (!modelName) modelName = result.model
      parts.push({ label: chunks[i].label, files: chunks[i].files, review_md: result.content })

      const { data: tick, error: tickErr } = await supabase.rpc('code_review_ai_write', {
        p_id: sub.id, p_status: 'running', p_done: i + 1, p_total: chunks.length,
        p_tokens: tokensUsed, p_text: null, p_parts: null, p_model: modelName, p_error: null,
      })
      if (tickErr || !tick) throw new Error('Не удалось записать прогрессъ прогона')
    }

    const report = assembleReport(
      {
        fileName: sub.file_name || 'archive.zip',
        model: modelName,
        filesCount,
        lines: linesTotal,
        tokens: tokensUsed,
        version: sub.version,
      },
      parts,
    )

    const { data: done, error: doneErr } = await supabase.rpc('code_review_ai_write', {
      p_id: sub.id, p_status: 'done', p_done: chunks.length, p_total: chunks.length,
      p_tokens: tokensUsed, p_text: report, p_parts: parts, p_model: chosenModel, p_error: null,
    })
    if (doneErr || !done) throw new Error('Не удалось сохранить отчётъ')

    return { ok: true, message: `ИИ-ревью версіи №${sub.version} готово — отчётъ въ карточкѣ версии` }
  } catch (e) {
    const message = friendlyError(e).slice(0, 500)
    /* best-effort: строка остаётся въ failed, студентъ грузитъ новую версию;
       модель пишемъ въ строку — по ней ai_model_set_state валидируетъ отключеніе */
    await supabase.rpc('code_review_ai_write', {
      p_id: sub.id, p_status: 'failed',
      p_done: null, p_total: null, p_tokens: null,
      p_text: null, p_parts: null, p_model: chosenModel, p_error: message,
    })
    /* 429 — исчерпаны токены пакета или лимитъ: модель автоматически становится
       недоступной для всѣхъ на DISABLE_WINDOW_MIN минутъ. Функция ai_model_set_state
       сама провѣряетъ, что у вызывающаго только что упалъ прогонъ именно этой
       модели съ 429 — вызвать её изъ консоли «просто такъ» не дадутъ. Отклонённый
       запросъ токеновъ не списываетъ, повторить по истѣчении окна безопасно. */
    if (/429/.test(message)) {
      const until = new Date(Date.now() + DISABLE_WINDOW_MIN * 60_000).toISOString()
      await supabase.rpc('ai_model_set_state', { p_model: chosenModel, p_until: until, p_reason: message })
      return { ok: false, message: `${message} Модель ${chosenModel} автоматически недоступна ~${DISABLE_WINDOW_MIN} мин. — выберите другую или повторите позже.` }
    }
    return { ok: false, message }
  }
}
