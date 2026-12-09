-- Шагъ 5б (v5): точечные индексы подъ горячіе запросы страницъ «Моя работа» и «Ревью кода».
-- База уже покрыта шагами 1–8 (cycle/student, screenings, defense, pdf, bibliography,
-- topic_changes). Здесь только то, чего не было:

-- 1) Окно этапа читается при КАЖДОЙ загрузкѣ страницъ студента и руководителя:
--    ... from regulation_windows where cycle_id = ... and stage = 'code_review' limit 1
--    Въ шагѣ 1 индекса на regulation_windows нѣтъ.
CREATE INDEX IF NOT EXISTS regulation_windows_cycle_stage_idx
  ON public.regulation_windows (cycle_id, stage);

-- 2) Глобальная пауза между ИИ-прогонами (партія кафедры, не студента):
--    ... where reviewed_at is not null order by reviewed_at desc limit 1
--    выполняется на каждый кликъ «проверить ИИ» и на подсчётъ квоты.
CREATE INDEX IF NOT EXISTS code_review_cooldown_idx
  ON public.code_submissions (reviewed_at DESC);
