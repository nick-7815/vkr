-- ══════════════════════════════════════════════════════════════════
-- Шагъ 8 «Измененіе темы»
-- Заявление студента о смене темы → виза руководителя → виза зав.
-- кафедрой (отметку ставит канцелярия) → общий приказ-изменение
-- (как №334-ст / №516-ст) → «применить» перезаписывает подачу:
-- старая тема возвращается въ каталогъ, новая утверждается.
-- Визы = отметки факта подписи бумаги; печатные формы (заявление,
-- проектъ приказа-измененія) генерирует /print. Официальный приказ
-- подписывает ректорат — въ системѣ только № и дата.
-- Применить в SQL Editor; повторное применение безопасно.
-- ══════════════════════════════════════════════════════════════════

-- ── Приказ-измененіе (общій, на партию заявленій) ──
CREATE TABLE IF NOT EXISTS public.change_orders (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  cycle_id uuid NOT NULL REFERENCES public.cycles(id),
  order_no text,
  order_date date,
  status text NOT NULL DEFAULT 'draft'
    CHECK (status IN ('draft','signed','applied')),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

-- ── Заявленіе о сменѣ темы ──
CREATE TABLE IF NOT EXISTS public.topic_changes (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  cycle_id uuid NOT NULL REFERENCES public.cycles(id),
  student_id uuid NOT NULL REFERENCES public.profiles(id),
  application_id uuid NOT NULL REFERENCES public.applications(id),
  old_topic_id uuid REFERENCES public.topics(id),
  old_title text NOT NULL,
  new_topic_id uuid REFERENCES public.topics(id),
  new_title text NOT NULL,
  reason text NOT NULL,
  status text NOT NULL DEFAULT 'pending'
    CHECK (status IN ('pending','supervisor_ok','head_ok','in_order','applied','rejected')),
  supervisor_signed_at timestamptz,
  head_signed_at timestamptz,
  decided_note text,
  change_order_id uuid REFERENCES public.change_orders(id),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

-- одно активное заявленіе на студента цикла (applied/rejected не считаются —
-- за циклъ возможны два приказа-измененія, какъ въ реальномъ процессѣ)
CREATE UNIQUE INDEX IF NOT EXISTS topic_changes_one_active
  ON public.topic_changes (cycle_id, student_id)
  WHERE status NOT IN ('applied','rejected');
CREATE INDEX IF NOT EXISTS topic_changes_cycle_idx
  ON public.topic_changes (cycle_id, status);
CREATE INDEX IF NOT EXISTS topic_changes_order_idx
  ON public.topic_changes (change_order_id);

-- явные права (урокъ шага 4: безъ GRANT политика не спасаетъ)
GRANT SELECT, INSERT, UPDATE, DELETE ON public.change_orders TO authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.topic_changes TO authenticated;

ALTER TABLE public.change_orders ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.topic_changes ENABLE ROW LEVEL SECURITY;

-- ── канцелярія (secretary | deputy | head) ──
DROP POLICY IF EXISTS change_orders_chancery ON public.change_orders;
CREATE POLICY change_orders_chancery ON public.change_orders
  FOR ALL TO authenticated
  USING (my_role() = ANY(ARRAY['secretary','deputy','head']::user_role[]))
  WITH CHECK (my_role() = ANY(ARRAY['secretary','deputy','head']::user_role[]));

DROP POLICY IF EXISTS topic_changes_chancery ON public.topic_changes;
CREATE POLICY topic_changes_chancery ON public.topic_changes
  FOR ALL TO authenticated
  USING (my_role() = ANY(ARRAY['secretary','deputy','head']::user_role[]))
  WITH CHECK (my_role() = ANY(ARRAY['secretary','deputy','head']::user_role[]));

-- ── студентъ: своё заявленіе ──
DROP POLICY IF EXISTS topic_changes_student_insert ON public.topic_changes;
CREATE POLICY topic_changes_student_insert ON public.topic_changes
  FOR INSERT TO authenticated
  WITH CHECK (
    student_id = auth.uid()
    AND status = 'pending'
    AND supervisor_signed_at IS NULL
    AND head_signed_at IS NULL
    AND decided_note IS NULL
    AND change_order_id IS NULL
    AND EXISTS (
      SELECT 1 FROM public.applications a
      WHERE a.id = application_id AND a.student_id = auth.uid()
        AND a.cycle_id = cycle_id AND a.status = 'published'
    )
    AND EXISTS (
      SELECT 1 FROM public.cycles c
      WHERE c.id = cycle_id AND c.status = 'active'
    )
  );

DROP POLICY IF EXISTS topic_changes_student_select ON public.topic_changes;
CREATE POLICY topic_changes_student_select ON public.topic_changes
  FOR SELECT TO authenticated
  USING (student_id = auth.uid());

-- править формулировку и причину можно только пока «подано»
DROP POLICY IF EXISTS topic_changes_student_update ON public.topic_changes;
CREATE POLICY topic_changes_student_update ON public.topic_changes
  FOR UPDATE TO authenticated
  USING (student_id = auth.uid() AND status = 'pending')
  WITH CHECK (student_id = auth.uid() AND status = 'pending');

DROP POLICY IF EXISTS topic_changes_student_delete ON public.topic_changes;
CREATE POLICY topic_changes_student_delete ON public.topic_changes
  FOR DELETE TO authenticated
  USING (student_id = auth.uid() AND status = 'pending');

-- ── руководитель своих студентовъ ──
DROP POLICY IF EXISTS topic_changes_supervisor_select ON public.topic_changes;
CREATE POLICY topic_changes_supervisor_select ON public.topic_changes
  FOR SELECT TO authenticated
  USING (public.student_supervised_by(student_id, auth.uid()));

DROP POLICY IF EXISTS topic_changes_supervisor_update ON public.topic_changes;
CREATE POLICY topic_changes_supervisor_update ON public.topic_changes
  FOR UPDATE TO authenticated
  USING (public.student_supervised_by(student_id, auth.uid()))
  WITH CHECK (public.student_supervised_by(student_id, auth.uid()));

-- ── приказ-измененіе видятъ участники ──
DROP POLICY IF EXISTS change_orders_student_select ON public.change_orders;
CREATE POLICY change_orders_student_select ON public.change_orders
  FOR SELECT TO authenticated
  USING (EXISTS (
    SELECT 1 FROM public.topic_changes tc
    WHERE tc.change_order_id = change_orders.id AND tc.student_id = auth.uid()
  ));

DROP POLICY IF EXISTS change_orders_supervisor_select ON public.change_orders;
CREATE POLICY change_orders_supervisor_select ON public.change_orders
  FOR SELECT TO authenticated
  USING (EXISTS (
    SELECT 1 FROM public.topic_changes tc
    JOIN public.applications a ON a.id = tc.application_id
    JOIN public.topics t ON t.id = a.topic_id
    WHERE tc.change_order_id = change_orders.id AND t.supervisor_id = auth.uid()
  ));

-- ── guardъ: студентъ не можетъ самъ ставить визы и статусы ──
CREATE OR REPLACE FUNCTION public.topic_changes_student_guard()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  IF my_role() = 'student' AND (
    NEW.status IS DISTINCT FROM OLD.status
    OR NEW.supervisor_signed_at IS DISTINCT FROM OLD.supervisor_signed_at
    OR NEW.head_signed_at IS DISTINCT FROM OLD.head_signed_at
    OR NEW.decided_note IS DISTINCT FROM OLD.decided_note
    OR NEW.change_order_id IS DISTINCT FROM OLD.change_order_id
    OR NEW.old_title IS DISTINCT FROM OLD.old_title
    OR NEW.old_topic_id IS DISTINCT FROM OLD.old_topic_id
    OR NEW.application_id IS DISTINCT FROM OLD.application_id
    OR NEW.student_id IS DISTINCT FROM OLD.student_id
    OR NEW.cycle_id IS DISTINCT FROM OLD.cycle_id
  ) THEN
    RAISE EXCEPTION 'Студент не может менять статус заявления и отметки виз';
  END IF;
  -- руководитель въходитъ только въ свои въхи и только до визы зав. кафедрой
  IF my_role() = 'supervisor' AND (
    OLD.status NOT IN ('pending','supervisor_ok')
    OR NEW.status NOT IN ('pending','supervisor_ok','rejected')
    OR NEW.head_signed_at IS DISTINCT FROM OLD.head_signed_at
    OR NEW.change_order_id IS DISTINCT FROM OLD.change_order_id
    OR NEW.old_title IS DISTINCT FROM OLD.old_title
    OR NEW.old_topic_id IS DISTINCT FROM OLD.old_topic_id
    OR NEW.new_title IS DISTINCT FROM OLD.new_title
    OR NEW.new_topic_id IS DISTINCT FROM OLD.new_topic_id
    OR NEW.reason IS DISTINCT FROM OLD.reason
    OR NEW.application_id IS DISTINCT FROM OLD.application_id
    OR NEW.student_id IS DISTINCT FROM OLD.student_id
    OR NEW.cycle_id IS DISTINCT FROM OLD.cycle_id
  ) THEN
    RAISE EXCEPTION 'Руководитель может ставить только свою визу или отказ';
  END IF;
  RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION public.topic_changes_student_guard() FROM PUBLIC;

DROP TRIGGER IF EXISTS topic_changes_student_guard_trg ON public.topic_changes;
CREATE TRIGGER topic_changes_student_guard_trg
  BEFORE UPDATE ON public.topic_changes
  FOR EACH ROW EXECUTE FUNCTION public.topic_changes_student_guard();

-- ── каналцелия создаётъ тему изъ «своей формулировки» при примѣненіи ──
-- (пермиссивно; если базовая схема уже даётъ право — дубль безвреденъ)
DROP POLICY IF EXISTS topics_chancery_insert ON public.topics;
CREATE POLICY topics_chancery_insert ON public.topics
  FOR INSERT TO authenticated
  WITH CHECK (my_role() = ANY(ARRAY['secretary','deputy','head']::user_role[]));

DROP POLICY IF EXISTS topics_chancery_update ON public.topics;
CREATE POLICY topics_chancery_update ON public.topics
  FOR UPDATE TO authenticated
  USING (my_role() = ANY(ARRAY['secretary','deputy','head']::user_role[]))
  WITH CHECK (my_role() = ANY(ARRAY['secretary','deputy','head']::user_role[]));
