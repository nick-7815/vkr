-- ═══ Шаг 6. Титульный листъ, заданіе и PDF съ нормоконтролемъ ═══
-- По схеме (vkr-to-be_new.bpmn):
--   «Заполнить титульный лист и задание по шаблонам» (студент) →
--   «Выгрузить работу в PDF и отправить на проверку» (студент) →
--   ручной нормоконтроль руководителя (он же нормоконтролёр — решение заказчика) →
--   «Устранить замечания и пересобрать PDF» (студент, новая версия).
-- Автозадача «LLM-нормоконтроль: содержание разделов по методичке» —
-- отдельным блоком вместе с ключом нейросети; сейчас проверка ручная.
-- Задание и титульник хранятся полем jsonb — шаблон печатается из данных.

-- ── 1. Титульный листъ и заданіе по шаблонам ────────────────────────
CREATE TABLE IF NOT EXISTS public.thesis_docs (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  cycle_id    uuid NOT NULL REFERENCES public.cycles(id) ON DELETE CASCADE,
  student_id  uuid NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  title_page  jsonb NOT NULL DEFAULT '{}'::jsonb,  -- институтъ, факультетъ, кафедра и т.д.
  assignment  jsonb NOT NULL DEFAULT '{}'::jsonb,  -- исходные данные, вопросы, план, сроки
  submitted   boolean NOT NULL DEFAULT false,      -- «заполнено и передано на проверку»
  created_at  timestamptz NOT NULL DEFAULT now(),
  updated_at  timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT thesis_docs_unique UNIQUE (cycle_id, student_id)
);

-- ── 2. Версии PDF диплома ───────────────────────────────────────────
CREATE TABLE IF NOT EXISTS public.pdf_submissions (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  cycle_id      uuid NOT NULL REFERENCES public.cycles(id) ON DELETE CASCADE,
  student_id    uuid NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  version       int NOT NULL DEFAULT 1,
  storage_path  text NOT NULL,
  file_name     text,
  size_bytes    bigint,
  note          text,                            -- что пересобралъ
  status        text NOT NULL DEFAULT 'pending'
                CHECK (status IN ('pending', 'rework', 'approved')),
  review_text   text,                            -- замечанія нормоконтролёра
  reviewer_id   uuid REFERENCES public.profiles(id),
  reviewed_at   timestamptz,
  created_at    timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT pdf_unique_version UNIQUE (cycle_id, student_id, version)
);

CREATE INDEX IF NOT EXISTS pdf_by_cycle_student
  ON public.pdf_submissions (cycle_id, student_id);
CREATE INDEX IF NOT EXISTS pdf_by_student
  ON public.pdf_submissions (student_id);

-- ── 2а. Явные GRANT (на проекте дефолтныхъ привилегій нетъ — урокъ шага 4) ──
GRANT SELECT, INSERT, UPDATE, DELETE ON public.thesis_docs, public.pdf_submissions
  TO authenticated;

-- ── 3. RLS ──────────────────────────────────────────────────────────
ALTER TABLE public.thesis_docs ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.pdf_submissions ENABLE ROW LEVEL SECURITY;

-- студент: заполняет задание и читает своё
DROP POLICY IF EXISTS thesis_docs_student_write ON public.thesis_docs;
CREATE POLICY thesis_docs_student_write ON public.thesis_docs
  FOR ALL TO authenticated
  USING (student_id = auth.uid())
  WITH CHECK (student_id = auth.uid());

-- руководитель: читает документы своих студентов
-- (связка студентъ→тема — черезъ подачи, хелпер шага 5)
DROP POLICY IF EXISTS thesis_docs_supervisor_read ON public.thesis_docs;
CREATE POLICY thesis_docs_supervisor_read ON public.thesis_docs
  FOR SELECT TO authenticated
  USING (public.student_supervised_by(thesis_docs.student_id, auth.uid()));

DROP POLICY IF EXISTS thesis_docs_chancery_read ON public.thesis_docs;
CREATE POLICY thesis_docs_chancery_read ON public.thesis_docs
  FOR SELECT TO authenticated
  USING (
    my_role() = ANY (ARRAY['secretary'::user_role, 'deputy'::user_role,
                           'head'::user_role])
  );

-- студент: загружает PDF и читает свои версии (заполняют нормоконтролёры)
DROP POLICY IF EXISTS pdf_student_insert ON public.pdf_submissions;
CREATE POLICY pdf_student_insert ON public.pdf_submissions
  FOR INSERT TO authenticated
  WITH CHECK (student_id = auth.uid());

DROP POLICY IF EXISTS pdf_student_read ON public.pdf_submissions;
CREATE POLICY pdf_student_read ON public.pdf_submissions
  FOR SELECT TO authenticated
  USING (student_id = auth.uid());

-- руководитель (он же нормоконтролёр): проверяет PDF своих студентов
DROP POLICY IF EXISTS pdf_supervisor_read ON public.pdf_submissions;
CREATE POLICY pdf_supervisor_read ON public.pdf_submissions
  FOR SELECT TO authenticated
  USING (public.student_supervised_by(pdf_submissions.student_id, auth.uid()));

DROP POLICY IF EXISTS pdf_supervisor_update ON public.pdf_submissions;
CREATE POLICY pdf_supervisor_update ON public.pdf_submissions
  FOR UPDATE TO authenticated
  USING (public.student_supervised_by(pdf_submissions.student_id, auth.uid()))
  WITH CHECK (public.student_supervised_by(pdf_submissions.student_id, auth.uid()));

DROP POLICY IF EXISTS pdf_chancery_read ON public.pdf_submissions;
CREATE POLICY pdf_chancery_read ON public.pdf_submissions
  FOR SELECT TO authenticated
  USING (
    my_role() = ANY (ARRAY['secretary'::user_role, 'deputy'::user_role,
                           'head'::user_role])
  );

-- ── 4. Приватный бакет Storage для PDF ──────────────────────────────
INSERT INTO storage.buckets (id, name, public, file_size_limit)
VALUES ('pdf-archives', 'pdf-archives', false, 104857600)  -- 100 МБ
ON CONFLICT (id) DO NOTHING;

DROP POLICY IF EXISTS pdf_archive_student_write ON storage.objects;
CREATE POLICY pdf_archive_student_write ON storage.objects
  FOR INSERT TO authenticated
  WITH CHECK (
    bucket_id = 'pdf-archives'
    AND (storage.foldername(name))[1] = auth.uid()::text
  );

DROP POLICY IF EXISTS pdf_archive_read ON storage.objects;
CREATE POLICY pdf_archive_read ON storage.objects
  FOR SELECT TO authenticated
  USING (
    bucket_id = 'pdf-archives'
    AND (
      (storage.foldername(name))[1] = auth.uid()::text
      OR EXISTS (
        SELECT 1 FROM public.pdf_submissions ps
        WHERE ps.storage_path = name
          AND public.student_supervised_by(ps.student_id, auth.uid())
      )
      OR my_role() = ANY (ARRAY['secretary'::user_role, 'deputy'::user_role,
                                'head'::user_role])
    )
  );
