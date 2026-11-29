-- ═══ Шагъ 7. Защита: предзащита, библиотека, дни и запись, оценка ═══
-- По схеме (vkr-to-be_new.bpmn):
--   «Предзащита: три преподавателя очно смотрят работу» → шлюз
--   «Допущен к защите?» («на доработку» — комиссия переводит обратно) →
--   «Отправить список литературы в библиотеку» (sendTask НА ДОРОЖКЕ
--   СТУДЕНТА) → «Список литературы подписан» (библиотека — внешний
--   участникъ, отметку въносит канцелярія) → «Сшить работу» →
--   «Подписать сшитую работу» (зав. кафедрой; въ системѣ — роль 'head',
--   отметку можетъ вънести и канцелярія) → приказ деканата (окно защитъ
--   хранится въ regulation_windows.stage='defense' съ шага 1) →
--   «Открыть запись на защиту: дни и лимит мест» (дни создаётъ канцелярія,
--   заполненный день закрывается) → «Записаться на день защиты» →
--   «Защита ВКР перед комиссией» → «ВКР защищена, оценка выставлена».
-- Предзащита — безъ оценки, только решеніе членовъ комиссии
-- (допуск = всѣ трое «допущенъ»). Комиссия — преподаватели, не
-- руководитель студента (какъ рецензенты на просмотрахъ).

-- ── 1. Комиссія предзащиты и решенія ────────────────────────────────
CREATE TABLE IF NOT EXISTS public.predefense_assignments (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  cycle_id      uuid NOT NULL REFERENCES public.cycles(id) ON DELETE CASCADE,
  student_id    uuid NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  supervisor_id uuid NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  slot          smallint NOT NULL CHECK (slot IN (1, 2, 3)),
  decision      text NOT NULL DEFAULT 'pending'
                CHECK (decision IN ('pending', 'admitted', 'rework')),
  comment       text,                              -- замечанія члена комиссии
  decided_at    timestamptz,
  created_at    timestamptz NOT NULL DEFAULT now(),
  updated_at    timestamptz NOT NULL DEFAULT now(),
  -- одинъ слотъ — одинъ членъ комиссии
  CONSTRAINT predefense_unique_slot
    UNIQUE (cycle_id, student_id, slot),
  CONSTRAINT predefense_unique_member
    UNIQUE (cycle_id, student_id, supervisor_id)
);

CREATE INDEX IF NOT EXISTS predefense_by_cycle_student
  ON public.predefense_assignments (cycle_id, student_id);
CREATE INDEX IF NOT EXISTS predefense_by_member
  ON public.predefense_assignments (supervisor_id);

-- ── 2. Маршрутъ защиты студента: библиотека, сшиваніе, подпись, оценка ──
CREATE TABLE IF NOT EXISTS public.defense_records (
  id                uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  cycle_id          uuid NOT NULL REFERENCES public.cycles(id) ON DELETE CASCADE,
  student_id        uuid NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  library_sent_at   timestamptz,     -- «Отправить список литературы въ библиотеку»
  library_signed_at timestamptz,     -- «Список литературы подписан» (канцелярія)
  bound_at          timestamptz,     -- «Сшить работу» (отмечаетъ студентъ)
  head_signed_at    timestamptz,     -- «Подписать сшитую работу» (зав. кафедрой)
  grade             smallint CHECK (grade IN (2, 3, 4, 5)),
  grade_recorded_by uuid REFERENCES public.profiles(id),
  grade_recorded_at timestamptz,
  created_at        timestamptz NOT NULL DEFAULT now(),
  updated_at        timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT defense_records_unique UNIQUE (cycle_id, student_id)
);

CREATE INDEX IF NOT EXISTS defense_records_by_cycle_student
  ON public.defense_records (cycle_id, student_id);

-- Рейтингъ за защиту въ 100-балльной шкалѣ (приложеніе К методички
-- ВолгГТУ: максимумъ 100 балловъ за этапъ). Итоговая оценка grade
-- выводится изъ балловъ: 90–100 «отлично», 76–89 «хорошо»,
-- 61–75 «удовлетворительно», менѣе 61 — «неудовлетворительно».
ALTER TABLE public.defense_records ADD COLUMN IF NOT EXISTS score smallint
  CHECK (score IS NULL OR (score >= 0 AND score <= 100));

-- ── 3. Дни защиты (изъ окна приказа деканата) ───────────────────────
CREATE TABLE IF NOT EXISTS public.defense_days (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  cycle_id    uuid NOT NULL REFERENCES public.cycles(id) ON DELETE CASCADE,
  day_date    date NOT NULL,
  seats_limit smallint NOT NULL CHECK (seats_limit >= 1),
  created_by  uuid REFERENCES public.profiles(id),
  created_at  timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT defense_days_unique UNIQUE (cycle_id, day_date)
);

CREATE INDEX IF NOT EXISTS defense_days_by_cycle
  ON public.defense_days (cycle_id, day_date);

-- ── 4. Запись студентов на дни защиты ───────────────────────────────
CREATE TABLE IF NOT EXISTS public.defense_bookings (
  id             uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  defense_day_id uuid NOT NULL REFERENCES public.defense_days(id) ON DELETE CASCADE,
  cycle_id       uuid NOT NULL REFERENCES public.cycles(id) ON DELETE CASCADE,
  student_id     uuid NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  booked_at      timestamptz NOT NULL DEFAULT now(),
  -- одинъ студентъ — одинъ день защиты
  CONSTRAINT defense_bookings_unique UNIQUE (cycle_id, student_id),
  CONSTRAINT defense_bookings_day_unique UNIQUE (defense_day_id, student_id)
);

CREATE INDEX IF NOT EXISTS defense_bookings_by_day
  ON public.defense_bookings (defense_day_id);
CREATE INDEX IF NOT EXISTS defense_bookings_by_cycle_student
  ON public.defense_bookings (cycle_id, student_id);

-- ── 4а. Явные GRANT (на проекте дефолтныхъ привилегій нетъ — урокъ шага 4) ──
GRANT SELECT, INSERT, UPDATE, DELETE
  ON public.predefense_assignments, public.defense_records,
     public.defense_days, public.defense_bookings
  TO authenticated;

-- ── 4б. Хелперъ «руководитель въ циклѣ» (до политикъ — онъ въ нихъ) ──
-- Руководителю нужны дни цикла, гдѣ есть его студенты; черезъ подачи,
-- какъ student_supervised_by шага 5 (разрываетъ рекурсію RLS).
CREATE OR REPLACE FUNCTION public.student_supervised_by_cycle(p_cycle uuid, p_supervisor uuid)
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
    WHERE a.cycle_id = p_cycle
      AND t.supervisor_id = p_supervisor
  )
$$;

REVOKE ALL ON FUNCTION public.student_supervised_by_cycle(uuid, uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.student_supervised_by_cycle(uuid, uuid) TO authenticated;

-- ── 7. Обзоръ дней защиты съ счётчикомъ записей ─────────────────────
-- Подъ RLS студентъ видитъ только свои брони, поэтому агрегатъ count
-- съчиталъ бы «0». Функция SECURITY DEFINER отдаётъ дни съ числомъ
-- занятыхъ мѣстъ (безъ ФИО — записавшихся друг отъ друга студентамъ
-- не видно), но только участникамъ цикла: канцеляріи, студенту съ
-- подачей въ циклѣ или руководителю этого цикла.
-- Возвратъ менялся (ранѣе были ФИО) — потому передъ созданіемъ DROP.
DROP FUNCTION IF EXISTS public.defense_days_overview(uuid);
CREATE OR REPLACE FUNCTION public.defense_days_overview(p_cycle uuid)
RETURNS TABLE (
  day_id      uuid,
  day_date    date,
  seats_limit smallint,
  taken       bigint
)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT dd.id, dd.day_date, dd.seats_limit,
         count(b.id)::bigint AS taken
  FROM public.defense_days dd
  LEFT JOIN public.defense_bookings b ON b.defense_day_id = dd.id
  WHERE dd.cycle_id = p_cycle
    AND (
      my_role() = ANY (ARRAY['secretary'::user_role, 'deputy'::user_role,
                             'head'::user_role])
      OR EXISTS (
        SELECT 1 FROM public.applications a
        WHERE a.cycle_id = p_cycle AND a.student_id = auth.uid()
      )
      OR public.student_supervised_by_cycle(p_cycle, auth.uid())
    )
  GROUP BY dd.id, dd.day_date, dd.seats_limit
  ORDER BY dd.day_date
$$;

REVOKE ALL ON FUNCTION public.defense_days_overview(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.defense_days_overview(uuid) TO authenticated;

-- ── 4в. Guardъ маршрута защиты: студентъ не мѣняетъ чужіе отметки ──
-- Студентъ ведётъ свою строку (отправка въ библиотеку, «сшито»), но
-- подписи канцеляріи и итоговую оценку вънести мимо экшеновъ нельзя.
CREATE OR REPLACE FUNCTION public.defense_records_student_guard()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  IF my_role() = 'student'::user_role THEN
    IF TG_OP = 'INSERT' AND (
         NEW.library_signed_at IS NOT NULL
         OR NEW.head_signed_at IS NOT NULL
         OR NEW.grade IS NOT NULL
         OR NEW.grade_recorded_by IS NOT NULL
       ) THEN
      RAISE EXCEPTION 'Отметки канцеляріи въноситъ только канцелярія';
    END IF;
    IF TG_OP = 'UPDATE' AND (
         NEW.library_signed_at IS DISTINCT FROM OLD.library_signed_at
         OR NEW.head_signed_at IS DISTINCT FROM OLD.head_signed_at
         OR NEW.grade IS DISTINCT FROM OLD.grade
         OR NEW.grade_recorded_by IS DISTINCT FROM OLD.grade_recorded_by
         OR NEW.grade_recorded_at IS DISTINCT FROM OLD.grade_recorded_at
       ) THEN
      RAISE EXCEPTION 'Отметки канцеляріи въноситъ только канцелярія';
    END IF;
  END IF;
  RETURN NEW;
END $$;

DROP TRIGGER IF EXISTS defense_records_student_guard_trg ON public.defense_records;
CREATE TRIGGER defense_records_student_guard_trg
  BEFORE INSERT OR UPDATE ON public.defense_records
  FOR EACH ROW EXECUTE FUNCTION public.defense_records_student_guard();

-- ── 5. RLS ──────────────────────────────────────────────────────────
ALTER TABLE public.predefense_assignments ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.defense_records       ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.defense_days          ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.defense_bookings      ENABLE ROW LEVEL SECURITY;

-- канцелярія (секретарь/замзав/заведующий) — полное управление комиссіей
DROP POLICY IF EXISTS predefense_chancery ON public.predefense_assignments;
CREATE POLICY predefense_chancery ON public.predefense_assignments
  FOR ALL TO authenticated
  USING (
    my_role() = ANY (ARRAY['secretary'::user_role, 'deputy'::user_role,
                           'head'::user_role])
  )
  WITH CHECK (
    my_role() = ANY (ARRAY['secretary'::user_role, 'deputy'::user_role,
                           'head'::user_role])
  );

-- членъ комиссии: видитъ свои карточки и въноситъ решеніе
DROP POLICY IF EXISTS predefense_member_read ON public.predefense_assignments;
CREATE POLICY predefense_member_read ON public.predefense_assignments
  FOR SELECT TO authenticated
  USING (supervisor_id = auth.uid());

DROP POLICY IF EXISTS predefense_member_update ON public.predefense_assignments;
CREATE POLICY predefense_member_update ON public.predefense_assignments
  FOR UPDATE TO authenticated
  USING (supervisor_id = auth.uid())
  WITH CHECK (supervisor_id = auth.uid());

-- студентъ: видитъ комиссію и решенія по себе
DROP POLICY IF EXISTS predefense_student_read ON public.predefense_assignments;
CREATE POLICY predefense_student_read ON public.predefense_assignments
  FOR SELECT TO authenticated
  USING (student_id = auth.uid());

-- руководитель: видитъ статусъ предзащиты своихъ студентовъ
DROP POLICY IF EXISTS predefense_supervisor_read ON public.predefense_assignments;
CREATE POLICY predefense_supervisor_read ON public.predefense_assignments
  FOR SELECT TO authenticated
  USING (public.student_supervised_by(predefense_assignments.student_id, auth.uid()));

-- маршрутъ защиты: студентъ ведётъ свою строку (отправка, сшиваніе)
DROP POLICY IF EXISTS defense_records_student_write ON public.defense_records;
CREATE POLICY defense_records_student_write ON public.defense_records
  FOR ALL TO authenticated
  USING (student_id = auth.uid())
  WITH CHECK (student_id = auth.uid());

-- руководитель: видитъ маршрутъ своихъ студентовъ
DROP POLICY IF EXISTS defense_records_supervisor_read ON public.defense_records;
CREATE POLICY defense_records_supervisor_read ON public.defense_records
  FOR SELECT TO authenticated
  USING (public.student_supervised_by(defense_records.student_id, auth.uid()));

-- канцелярія: подпись библиотеки, подпись зав. кафедрой, оценка
DROP POLICY IF EXISTS defense_records_chancery ON public.defense_records;
CREATE POLICY defense_records_chancery ON public.defense_records
  FOR ALL TO authenticated
  USING (
    my_role() = ANY (ARRAY['secretary'::user_role, 'deputy'::user_role,
                           'head'::user_role])
  )
  WITH CHECK (
    my_role() = ANY (ARRAY['secretary'::user_role, 'deputy'::user_role,
                           'head'::user_role])
  );

-- дни защиты: создаётъ канцелярія
DROP POLICY IF EXISTS defense_days_chancery ON public.defense_days;
CREATE POLICY defense_days_chancery ON public.defense_days
  FOR ALL TO authenticated
  USING (
    my_role() = ANY (ARRAY['secretary'::user_role, 'deputy'::user_role,
                           'head'::user_role])
  )
  WITH CHECK (
    my_role() = ANY (ARRAY['secretary'::user_role, 'deputy'::user_role,
                           'head'::user_role])
  );

-- дни защиты: участники цикла видятъ дни (студентъ — по своей подачѣ)
DROP POLICY IF EXISTS defense_days_student_read ON public.defense_days;
CREATE POLICY defense_days_student_read ON public.defense_days
  FOR SELECT TO authenticated
  USING (
    EXISTS (
      SELECT 1 FROM public.applications a
      WHERE a.cycle_id = defense_days.cycle_id
        AND a.student_id = auth.uid()
    )
    OR public.student_supervised_by_cycle(defense_days.cycle_id, auth.uid())
  );

-- запись на защиту: студентъ записывается самъ и можетъ отменить
-- (день обязанъ принадлежать его циклу)
DROP POLICY IF EXISTS defense_bookings_student_write ON public.defense_bookings;
CREATE POLICY defense_bookings_student_write ON public.defense_bookings
  FOR ALL TO authenticated
  USING (student_id = auth.uid())
  WITH CHECK (
    student_id = auth.uid()
    AND EXISTS (
      SELECT 1 FROM public.defense_days dd
      WHERE dd.id = defense_bookings.defense_day_id
        AND dd.cycle_id = defense_bookings.cycle_id
    )
  );

-- запись на защиту: руководитель видитъ запись своихъ студентовъ
DROP POLICY IF EXISTS defense_bookings_supervisor_read ON public.defense_bookings;
CREATE POLICY defense_bookings_supervisor_read ON public.defense_bookings
  FOR SELECT TO authenticated
  USING (public.student_supervised_by(defense_bookings.student_id, auth.uid()));

-- запись на защиту: канцелярія ведётъ запись
DROP POLICY IF EXISTS defense_bookings_chancery ON public.defense_bookings;
CREATE POLICY defense_bookings_chancery ON public.defense_bookings
  FOR ALL TO authenticated
  USING (
    my_role() = ANY (ARRAY['secretary'::user_role, 'deputy'::user_role,
                           'head'::user_role])
  )
  WITH CHECK (
    my_role() = ANY (ARRAY['secretary'::user_role, 'deputy'::user_role,
                           'head'::user_role])
  );
