-- Шагъ 5б (v4): авто-недоступность модели ИИ при исчерпаніи токеновъ пакета / лимитѣ (429).
-- Состояние ОБЩЕЕ для кафедры (пакеты общіе), хранится въ ai_model_state.
-- Чтение — любымъ authenticated (RLS select); запись — ТОЛЬКО черезъ SECURITY DEFINER
-- функцию ai_model_set_state, и только если у вызывающаго студента только что
-- (≤15 мин) упалъ прогонъ именно этой модели съ 429 въ ai_error — изъ консоли
-- «просто такъ» отключить модель не дадутъ. Окно недоступности ограничено 2 часами;
-- серверъ ставитъ 30 минутъ. Просроченные строки считаются доступными (лениво).

create table if not exists public.ai_model_state (
  model          text primary key,
  disabled_until timestamptz,
  reason         text,
  updated_at     timestamptz not null default now()
);

alter table public.ai_model_state enable row level security;

drop policy if exists "ai_model_state_read" on public.ai_model_state;
create policy "ai_model_state_read"
  on public.ai_model_state for select
  to authenticated
  using (true);
-- политикъ записи нѣтъ — INSERT/UPDATE прямыми запросами запрещены всемъ ролямъ.

create or replace function public.ai_model_set_state(p_model text, p_until timestamptz, p_reason text)
returns boolean
language plpgsql
security definer
set search_path = public
as $$
begin
  -- окно недоступности не длинъше 2 часовъ (защита отъ накрутки)
  if p_until is null or p_until > now() + interval '2 hours' then
    p_until := now() + interval '2 hours';
  end if;

  -- валидация: у вызывающаго есть его собственный свежій упавший прогонъ
  -- именно этой модели съ 429 въ ошибкѣ (строка пишется code_review_ai_write)
  if not exists (
    select 1 from public.code_submissions s
    where s.student_id = auth.uid()
      and s.review_model = p_model
      and s.review_status = 'failed'
      and s.reviewed_at > now() - interval '15 minutes'
      and s.ai_error ilike '%429%'
  ) then
    return false;
  end if;

  insert into public.ai_model_state (model, disabled_until, reason, updated_at)
  values (p_model, p_until, left(coalesce(p_reason, ''), 300), now())
  on conflict (model) do update
    set disabled_until = excluded.disabled_until,
        reason         = excluded.reason,
        updated_at     = now();

  return true;
end $$;

grant execute on function public.ai_model_set_state(text, timestamptz, text) to authenticated;
