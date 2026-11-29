-- ═══ Шагъ 5а. «Архивъ съ кодомъ»: загрузка студента и ручное ревью руководителя ═══
-- По схеме (vkr-to-be_new.bpmn), без ИИ (LLM-ревью отложено отдельным блоком):
--   «Загрузить архив с кодом» (студент) →
--   «Проверить замечания и дополнить своими» (руководитель) →
--   «Устранить замечания по коду» (студент, новая версия архива) →
--   «Подтвердить результат проверки» (руководитель).
-- Окно этапа «code_review» уже заведено в regulation_windows (шаг 1).
-- Колонки review_status/review_text/review_model/reviewed_at оставлены
-- про запас: когда ИИ-ревью вернут в проект, миграция не потребуется
-- (сейчас они не заполняются, статус остаётся 'pending').
-- Замечания вписывает только руководитель, поэтому
-- студент НЕ имеет права UPDATE.

-- ── 1. Таблица версий архивов и ревью ───────────────────────────────
CREATE TABLE IF NOT EXISTS public.code_submissions (
  id                   uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  cycle_id             uuid NOT NULL REFERENCES public.cycles(id) ON DELETE CASCADE,
  student_id           uuid NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  version              int NOT NULL DEFAULT 1,
  storage_path         text NOT NULL,
  file_name            text,
  size_bytes           bigint,
  note                 text,                   -- что исправил в этой версии
  review_status        text NOT NULL DEFAULT 'pending'
                       CHECK (review_status IN ('pending', 'running', 'done', 'failed')),
  review_text          text,                   -- заключение LLM
  review_model         text,
  reviewed_at          timestamptz,
  supervisor_comment   text,                   -- «проверить замечания и дополнить своими»
  supervisor_comment_at timestamptz,
  confirmed            boolean NOT NULL DEFAULT false,  -- «подтвердить результат проверки»
  confirmed_at         timestamptz,
  created_at           timestamptz NOT NULL DEFAULT now(),
  -- одна версия номера на студента в цикле
  CONSTRAINT code_submission_unique_version
    UNIQUE (cycle_id, student_id, version)
);

CREATE INDEX IF NOT EXISTS codereview_by_cycle_student
  ON public.code_submissions (cycle_id, student_id);
CREATE INDEX IF NOT EXISTS codereview_by_student
  ON public.code_submissions (student_id);

-- ── 2. Хелпер «студентъ подъ руководствомъ наставника» ─────────────
-- В схеме проекта студентъ связанъ съ темой черезъ подачи (applications:
-- student_id + topic_id); въ topics есть только supervisor_id.
-- SECURITY DEFINER разрываетъ рекурсію RLS (topics → applications),
-- какъ bib_item_supervisor въ шагѣ 3.
CREATE OR REPLACE FUNCTION public.student_supervised_by(p_student uuid, p_supervisor uuid)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT EXISTS (
    SELECT 1
    FROM public.applications a
    JOIN public.topics t ON t.id = a.topic_id
    WHERE a.student_id = p_student
      AND t.supervisor_id = p_supervisor
  )
$$;

-- ── 3. RLS ──────────────────────────────────────────────────────────
ALTER TABLE public.code_submissions ENABLE ROW LEVEL SECURITY;

-- студент: загружает свои архивы и читает свои ревью (UPDATE нет — см. шапку)
DROP POLICY IF EXISTS codereview_student_insert ON public.code_submissions;
CREATE POLICY codereview_student_insert ON public.code_submissions
  FOR INSERT TO authenticated
  WITH CHECK (student_id = auth.uid());

DROP POLICY IF EXISTS codereview_student_read ON public.code_submissions;
CREATE POLICY codereview_student_read ON public.code_submissions
  FOR SELECT TO authenticated
  USING (student_id = auth.uid());

-- руководитель: видит и заполняет ревью своих студентов
DROP POLICY IF EXISTS codereview_supervisor_read ON public.code_submissions;
CREATE POLICY codereview_supervisor_read ON public.code_submissions
  FOR SELECT TO authenticated
  USING (public.student_supervised_by(code_submissions.student_id, auth.uid()));

DROP POLICY IF EXISTS codereview_supervisor_update ON public.code_submissions;
CREATE POLICY codereview_supervisor_update ON public.code_submissions
  FOR UPDATE TO authenticated
  USING (public.student_supervised_by(code_submissions.student_id, auth.uid()))
  WITH CHECK (public.student_supervised_by(code_submissions.student_id, auth.uid()));

-- канцелярия (секретарь/замзав/заведующий) — надзор
DROP POLICY IF EXISTS codereview_chancery_read ON public.code_submissions;
CREATE POLICY codereview_chancery_read ON public.code_submissions
  FOR SELECT TO authenticated
  USING (
    my_role() = ANY (ARRAY['secretary'::user_role, 'deputy'::user_role,
                           'head'::user_role])
  );

-- ── 4. Приватный бакет Storage ──────────────────────────────────────
INSERT INTO storage.buckets (id, name, public, file_size_limit)
VALUES ('code-archives', 'code-archives', false, 52428800)  -- 50 МБ
ON CONFLICT (id) DO NOTHING;

-- студент кладёт файлы только в свою папку: {student_id}/{cycle_id}/...
DROP POLICY IF EXISTS code_archive_student_write ON storage.objects;
CREATE POLICY code_archive_student_write ON storage.objects
  FOR INSERT TO authenticated
  WITH CHECK (
    bucket_id = 'code-archives'
    AND (storage.foldername(name))[1] = auth.uid()::text
  );

-- читать архив может владелец, его руководитель или канцелярия
DROP POLICY IF EXISTS code_archive_read ON storage.objects;
CREATE POLICY code_archive_read ON storage.objects
  FOR SELECT TO authenticated
  USING (
    bucket_id = 'code-archives'
    AND (
      (storage.foldername(name))[1] = auth.uid()::text
      OR EXISTS (
        SELECT 1 FROM public.code_submissions cs
        WHERE cs.storage_path = name
          AND public.student_supervised_by(cs.student_id, auth.uid())
      )
      OR my_role() = ANY (ARRAY['secretary'::user_role, 'deputy'::user_role,
                                'head'::user_role])
    )
  );
