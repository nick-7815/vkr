-- Дополнительные таблицы AI. Выполнить один раз в SQL Editor того Supabase,
-- к которому подключён сайт. Существующие таблицы/политики не меняются.
begin;
create table if not exists public.ai_teacher_settings (
 teacher_id uuid primary key references public.profiles(id) on delete cascade,
 enabled boolean not null default true,
 specialty text not null default '' check (char_length(specialty) <= 120),
 profile text not null default '' check (char_length(profile) <= 120)
);
create table if not exists public.ai_topic_history (
 id uuid primary key default gen_random_uuid(),
 teacher_id uuid not null references public.profiles(id) on delete cascade,
 title text not null check (char_length(trim(title)) between 5 and 300),
 specialty text not null default '' check (char_length(specialty) <= 120),
 profile text not null default '' check (char_length(profile) <= 120),
 year integer check (year between 1950 and 2100),
 status text not null default 'proposed' check (status in ('proposed','approved','defended')),
 description text not null default '' check (char_length(description) <= 1000),
 created_at timestamptz not null default now()
);
create unique index if not exists ai_topic_history_teacher_title_unique
 on public.ai_topic_history (teacher_id, lower(regexp_replace(trim(title), '\s+', ' ', 'g')));
-- SECURITY DEFINER читает роль без рекурсии через RLS profiles.
create or replace function public.ai_archive_can_manage(p_teacher uuid)
returns boolean language sql stable security definer set search_path = '' as $$
 select exists(select 1 from public.profiles p where p.id = auth.uid()
 and p.is_active = true and (p.role = 'deputy' or (p.role = 'supervisor' and p.id = p_teacher)))
$$;
revoke all on function public.ai_archive_can_manage(uuid) from public;
grant execute on function public.ai_archive_can_manage(uuid) to authenticated;
alter table public.ai_teacher_settings enable row level security;
alter table public.ai_topic_history enable row level security;
grant select, insert, update on public.ai_teacher_settings to authenticated;
grant select, insert, update, delete on public.ai_topic_history to authenticated;
drop policy if exists ai_settings_read on public.ai_teacher_settings;
create policy ai_settings_read on public.ai_teacher_settings for select to authenticated using (public.ai_archive_can_manage(teacher_id));
drop policy if exists ai_settings_insert on public.ai_teacher_settings;
create policy ai_settings_insert on public.ai_teacher_settings for insert to authenticated with check (public.ai_archive_can_manage(teacher_id) and
 (enabled = true or exists (select 1 from public.profiles p where p.id = auth.uid() and p.role = 'deputy')));
drop policy if exists ai_settings_update on public.ai_teacher_settings;
create policy ai_settings_update on public.ai_teacher_settings for update to authenticated using (public.ai_archive_can_manage(teacher_id)) with check (public.ai_archive_can_manage(teacher_id));
-- Только заместитель переключает enabled; преподаватель может править профиль.
create or replace function public.ai_guard_teacher_enabled()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
 if TG_OP = 'UPDATE' and new.enabled is distinct from old.enabled and auth.uid() is not null
 and not exists(select 1 from public.profiles where id = auth.uid() and role = 'deputy' and is_active = true)
 then raise exception 'Only deputy can change AI visibility'; end if;
 return new;
end;
$$;
revoke all on function public.ai_guard_teacher_enabled() from public;
drop trigger if exists ai_guard_teacher_enabled on public.ai_teacher_settings;
create trigger ai_guard_teacher_enabled before update on public.ai_teacher_settings for each row execute function public.ai_guard_teacher_enabled();
drop policy if exists ai_history_access on public.ai_topic_history;
create policy ai_history_access on public.ai_topic_history for all to authenticated using (public.ai_archive_can_manage(teacher_id)) with check (public.ai_archive_can_manage(teacher_id));
-- Исключаем только две указанные записи; привязка сохраняется по UUID.
insert into public.ai_teacher_settings(teacher_id, enabled)
 select id, false from public.profiles where role = 'supervisor'
 and lower(trim(regexp_replace(full_name, '\s+', ' ', 'g'))) in ('леонтьев', 'поляков игорь николаевич')
 on conflict (teacher_id) do nothing;
commit;
