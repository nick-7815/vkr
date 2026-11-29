-- ═══ Шагъ 5а (правка): удаленіе версий архивовъ ═══
-- Студентъ можетъ удалить свою версию, ПОКА руководитель её не подтвердилъ
-- (confirmed = false) — убирает «не тотъ» файлъ.
-- Руководительъ можетъ удалить любую версию своего студента (уборка мусора).
-- Файлъ изъ бакета удаляетъ владелец папки ({student_id}/...) или руководитель.
-- Запускать ПОСЛЕ 20261123_step5_codereview.sql.

-- ── 1. Таблица: студентъ — только неподтверждённые свои версии ──────
DROP POLICY IF EXISTS codereview_student_delete ON public.code_submissions;
CREATE POLICY codereview_student_delete ON public.code_submissions
  FOR DELETE TO authenticated
  USING (student_id = auth.uid() AND confirmed = false);

-- руководительъ — версии своихъ студентовъ
DROP POLICY IF EXISTS codereview_supervisor_delete ON public.code_submissions;
CREATE POLICY codereview_supervisor_delete ON public.code_submissions
  FOR DELETE TO authenticated
  USING (public.student_supervised_by(code_submissions.student_id, auth.uid()));

-- ── 2. Storage: удалить объектъ можетъ владелецъ папки или руководитель ──
DROP POLICY IF EXISTS code_archive_delete ON storage.objects;
CREATE POLICY code_archive_delete ON storage.objects
  FOR DELETE TO authenticated
  USING (
    bucket_id = 'code-archives'
    AND (
      (storage.foldername(name))[1] = auth.uid()::text
      OR EXISTS (
        SELECT 1 FROM public.code_submissions cs
        WHERE cs.storage_path = name
          AND public.student_supervised_by(cs.student_id, auth.uid())
      )
    )
  );
