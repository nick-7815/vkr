-- ═══ Шагъ 5б. ИИ-ревью кода (GigaChat) поверхъ шага 5а ═══
-- Шагъ 5а оставилъ колонки review_status/review_text/review_model/reviewed_at
-- «про запасъ» — ИИ-ревью возвращено въ проектъ, новыхъ таблицъ не требуется.
-- Добавляются только колонки прогресса прогона и SECURITY DEFINER-функция
-- записи ИИ-полейъ: студентъ по-прежнему НЕ имѣетъ права UPDATE на строку
-- (шапка шага 5а) — функция пишетъ только ИИ-колонки и только свою строку.
-- Руководительския поля (supervisor_comment, confirmed) не затрагиваются.

-- ── 1. Колонки прогресса ИИ-прогона ─────────────────────────────────
ALTER TABLE public.code_submissions
  ADD COLUMN IF NOT EXISTS ai_chunks_total int NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS ai_chunks_done  int NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS ai_tokens       int NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS ai_error        text,
  ADD COLUMN IF NOT EXISTS ai_parts        jsonb;

-- ── 2. Запись ИИ-полейъ (вместо UPDATE-политики студента) ───────────
-- Переходы статуса строго контролируются: 'pending' → 'running' →
-- ('done' | 'failed'). Готовый прогонъ перезаписать нельзя — за новымъ
-- ревью студентъ грузитъ новую версию архива (какъ въ схеме BPMN).
CREATE OR REPLACE FUNCTION public.code_review_ai_write(
  p_id     uuid,
  p_status text,   -- 'running' | 'done' | 'failed'
  p_done   int,
  p_total  int,
  p_tokens int,    -- накопленный итогъ (монотонный)
  p_text   text,   -- полный отчётъ (только при 'done')
  p_parts  jsonb,  -- части отчёта (только при 'done')
  p_model  text,
  p_error  text    -- причина отказа (только при 'failed')
) RETURNS boolean
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_student uuid;
  v_prev    text;
BEGIN
  IF p_status NOT IN ('running', 'done', 'failed') THEN
    RETURN false;
  END IF;

  SELECT student_id, review_status INTO v_student, v_prev
  FROM public.code_submissions
  WHERE id = p_id;

  IF NOT FOUND THEN RETURN false; END IF;
  IF v_student <> auth.uid() THEN RETURN false; END IF;

  IF p_status = 'running' AND v_prev NOT IN ('pending', 'running') THEN RETURN false; END IF;
  IF p_status IN ('done', 'failed') AND v_prev <> 'running' THEN RETURN false; END IF;

  UPDATE public.code_submissions SET
    review_status   = p_status,
    review_text     = CASE WHEN p_status = 'done' THEN left(COALESCE(p_text, ''), 100000) ELSE review_text END,
    review_model    = COALESCE(p_model, review_model),
    reviewed_at     = CASE WHEN p_status IN ('done', 'failed') THEN now() ELSE reviewed_at END,
    ai_chunks_done  = COALESCE(p_done, ai_chunks_done),
    ai_chunks_total = COALESCE(p_total, ai_chunks_total),
    ai_tokens       = GREATEST(COALESCE(p_tokens, 0), ai_tokens),
    ai_parts        = CASE WHEN p_status = 'done' THEN p_parts ELSE ai_parts END,
    ai_error        = CASE WHEN p_status = 'failed' THEN left(COALESCE(p_error, ''), 500) ELSE ai_error END
  WHERE id = p_id;

  RETURN true;
END $$;

-- функцию вызываетъ только приложение подъ сессіей пользователя
REVOKE ALL ON FUNCTION public.code_review_ai_write(uuid, text, int, int, int, text, jsonb, text, text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.code_review_ai_write(uuid, text, int, int, int, text, jsonb, text, text) TO authenticated;
