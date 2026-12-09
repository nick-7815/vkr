/* ── Шагъ 5б. Исполненіе ИИ-прогона ревью кода ─────────────────
   Страница запускаетъ прогонъ (startAiReview: pending → running
   черезъ code_review_ai_write), затемъ вызываетъ этотъ маршрутъ и
   опрашиваетъ getReviewProgress. После каждой части прогрессъ пишется
   въ базу — студентъ видитъ «Часть 2 изъ 3…», даже если закрылъ вкладку.
   Провайдеръ — chatComplete изъ lib/local-ai/topics.ts (GigaChat,
   общіе ключи съ генерацией темъ; service-role не используется). */
import { NextResponse } from 'next/server'
import { createClient } from '@/lib/supabase/server'
import { chatComplete } from '@/lib/local-ai/topics'
import {
  extractCodeFromZip, assembleReport, REVIEW_SYSTEM, buildUserPrompt,
} from '@/lib/code-review'

export const runtime = 'nodejs'

/* Понятные тексты ошибокъ — какъ въ ai-topics/actions.ts */
function friendlyError(e: unknown): string {
  const raw = e instanceof Error ? e.message : 'Неизвестная ошибка ревью'
  if (/самоподписанн|INSECURE_TLS|не найден локальный issuer|самоподписа/i.test(raw)) {
    return 'Сертификатъ dev-шлюза Сбера отклонёнъ. Задайте GIGACHAT_INSECURE_TLS=1 въ .env.local и перезапустите dev-серверъ (флагъ читается только при старте процесса; просто сохранить файлъ мало). Либо добавьте Sber CA черезъ NODE_EXTRA_CA_CERTS.'
  }
  if (/fetch failed|ECONNREFUSED/i.test(raw)) {
    return 'Нетъ подключения къ модели. Проверьте адресъ AI и соединеніе.'
  }
  return raw
}

export async function POST(request: Request) {
  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) return NextResponse.json({ ok: false, message: 'Не авторизованъ' }, { status: 401 })

  const { data: profile } = await supabase
    .from('profiles')
    .select('role, is_active')
    .eq('id', user.id)
    .single()
  if (!profile || profile.role !== 'student' || profile.is_active === false) {
    return NextResponse.json({ ok: false, message: 'Доступъ только для студентовъ' }, { status: 403 })
  }

  const body = (await request.json().catch(() => null)) as { id?: string } | null
  if (!body?.id) {
    return NextResponse.json({ ok: false, message: 'Нетъ идентификатора прогона' }, { status: 400 })
  }

  /* свой прогонъ въ состоянии running (RLS отсекаетъ чужіе строки) */
  const { data: row } = await supabase
    .from('code_submissions')
    .select('id, version, file_name, storage_path, review_status')
    .eq('id', body.id)
    .eq('review_status', 'running')
    .maybeSingle()
  const sub = row as unknown as
    { id: string; version: number; file_name: string | null; storage_path: string } | null
  if (!sub) {
    return NextResponse.json({ ok: false, message: 'Прогонъ не найденъ или уже завершёнъ' }, { status: 409 })
  }

  try {
    /* архивъ изъ своей папки въ Storage (RLS читаетъ владельца) */
    const { data: blob, error: dlErr } = await supabase.storage.from('code-archives').download(sub.storage_path)
    if (dlErr || !blob) throw new Error('Архивъ не найденъ въ хранилище')

    const extracted = extractCodeFromZip(await blob.arrayBuffer())
    const chunks = extracted.chunks

    /* своя модель на каждый чанъкъ: списокъ черезъ запятую въ AI_REVIEW_MODEL (Ultra/Pro/Max), по кругу */
    const reviewModels = ((process.env.AI_REVIEW_MODEL ?? '').trim() || 'GigaChat-2-Max')
      .split(',').map((m) => m.trim()).filter(Boolean)
    let tokensUsed = 0
    let modelName = reviewModels[0] ?? 'GigaChat-2-Max'
    const parts: { label: string; files: string[]; review_md: string; model?: string }[] = []

    for (let i = 0; i < chunks.length; i++) {
      const picked = reviewModels[i % reviewModels.length] ?? modelName
      const result = await chatComplete(
        [
          { role: 'system', content: REVIEW_SYSTEM },
          { role: 'user', content: buildUserPrompt(chunks[i], i + 1, chunks.length) },
        ],
        { model: picked, maxTokens: 2048 },
      )
      tokensUsed += result.tokensIn + result.tokensOut
      modelName = result.model || picked
      parts.push({ label: chunks[i].label, files: chunks[i].files, review_md: result.content, model: result.model || picked })

      /* прогрессъ: running → running (тикъ) черезъ SECURITY DEFINER функцию */
      const { data: written, error: rpcErr } = await supabase.rpc('code_review_ai_write', {
        p_id: sub.id, p_status: 'running', p_done: i + 1, p_total: chunks.length,
        p_tokens: tokensUsed, p_text: null, p_parts: null, p_model: result.model || picked, p_error: null,
      })
      if (rpcErr || !written) throw new Error('Не удалось записать прогрессъ прогона')
    }

    const report = assembleReport(
      {
        fileName: sub.file_name || 'archive.zip',
        model: modelName,
        filesCount: extracted.files.length,
        lines: extracted.totalLines,
        tokens: tokensUsed,
        version: sub.version,
      },
      parts,
    )

    const { data: done, error: doneErr } = await supabase.rpc('code_review_ai_write', {
      p_id: sub.id, p_status: 'done', p_done: chunks.length, p_total: chunks.length,
      p_tokens: tokensUsed, p_text: report, p_parts: parts, p_model: modelName, p_error: null,
    })
    if (doneErr || !done) throw new Error('Не удалось сохранить отчётъ')

    return NextResponse.json({ ok: true })
  } catch (e) {
    const message = friendlyError(e)
    await supabase.rpc('code_review_ai_write', {
      p_id: sub.id, p_status: 'failed',
      p_done: null, p_total: null, p_tokens: null,
      p_text: null, p_parts: null, p_model: null, p_error: message.slice(0, 500),
    })
    return NextResponse.json({ ok: false, message }, { status: 500 })
  }
}
