ШАГЪ 5Б — ИИ-РЕВЬЮ КОДА ЧЕРЕЗЪ GIGACHAT — патчъ отъ 09.12.2026
==============================================================

Архивъ структурированъ отъ корня репо: Expand-Archive -Force кладётъ
файлы на место сразу, копировать вручную ничего не нужно.

ЧТО ДЕЛАЕТЪ
- components/journal/shell.tsx — добавлена 1 строка: пунктъ меню
  студента «Ревью кода» (проверка: git diff components/journal/shell.tsx)
- app/student/code/ — страница студента: ИИ-проверка версий архива,
  прогрессъ «Часть 2 изъ 3», отчёты, замечанія руководителя рядомъ
- app/api/code-review/run/route.ts — маршрутъ прогона: архивъ разбирается
  въ памяти, проверяется частями, прогрессъ пишется въ базу
- lib/code-review.ts — новый: валидация .zip (50 МБ, zip-slip, белый
  списокъ расширений, фильтръ node_modules), чанки по 48k символовъ
- lib/local-ai/topics.ts — добавленъ аддитивный экспортъ chatComplete
  (GigaChat OAuth и TLS переиспользуются; generateTopics не тронутъ —
  git diff lib/local-ai/topics.ts показываетъ только добавленіе)
- supabase/migrations/20261208_step5b_ai_review.sql — миграція: колонки
  ai_* къ code_submissions + SECURITY DEFINER функция code_review_ai_write
  (UPDATE у студента по-прежнему нетъ, service-role не используется)

ПОСЛѢ РАСПАКОВКИ (одинъ разъ)
1. npm install fflate
2. Supabase Dashboard → SQL Editor → вставить содержимое
   supabase/migrations/20261208_step5b_ai_review.sql → Run
   (или: supabase db push)
3. Въ .env.local добавитьъ три строки:
     AI_REVIEW_MODEL=GigaChat-2-Max
     AI_REVIEW_PROVIDER=gigachat
     GIGA_REVIEW_MAX_RUNS=6
   Имя модели взять точно изъ кабинета GigaChat (какой пакетъ активенъ:
   GigaChat-2-Max / GigaChat-2-Pro / GigaChat-3-Ultra). Ключи GIGACHAT_*
   общіе съ AI-темами; перемѣнныя темъ (AI_PROVIDER/AI_MODEL) не трогать.
4. npm run build, npm run dev (послѣ правки .env.local перезапустить).

СМОУКЪ-ТЕСТЪ
Студентъ → «Моя работа» → загрузить .zip съ парой файловъ .ts/.py →
«Ревью кода» → «Проверить кодъ ИИ» → прогрессъ → отчётъ «Итогъ: N изъ 5».
Отказы: повторный кликъ по той же версии; второй прогонъ сразу (кулдаунъ
5 минъ); архивъ съ node_modules (отфильтруется); закрытое окно этапа.

ЭТОТЪ ФАЙЛЪ ПОСЛѢ УСТАНОВКИ МОЖНО УДАЛИТЬ.
Полная інструкція и валидация: README-VKR-REVIEW.md
