-- Daybook accounts and anonymous step counts.
-- Run this once in your Supabase project: SQL Editor, New query, paste, Run.
-- It is safe to run again.

-- 1. One row per person: their whole Daybook, as it is stored in the browser.
create table if not exists public.daybook_state (
  user_id    uuid primary key references auth.users (id) on delete cascade,
  data       jsonb not null default '{}'::jsonb,   -- tasks, events, habits ticks, pomodoros ...
  ui         jsonb not null default '{}'::jsonb,   -- layout, tiles, habits, plug-in choices
  settings   jsonb not null default '{}'::jsonb,   -- timer and sound settings
  device     text,
  updated_at timestamptz not null default now()
);

alter table public.daybook_state enable row level security;

-- Each person can only see and change their own row.
drop policy if exists "own row: read"   on public.daybook_state;
drop policy if exists "own row: insert" on public.daybook_state;
drop policy if exists "own row: update" on public.daybook_state;
drop policy if exists "own row: delete" on public.daybook_state;
create policy "own row: read"   on public.daybook_state for select to authenticated using (auth.uid() = user_id);
create policy "own row: insert" on public.daybook_state for insert to authenticated with check (auth.uid() = user_id);
create policy "own row: update" on public.daybook_state for update to authenticated using (auth.uid() = user_id) with check (auth.uid() = user_id);
create policy "own row: delete" on public.daybook_state for delete to authenticated using (auth.uid() = user_id);

-- 2. "Delete my account" in Daybook calls this. It removes the sign-in and,
--    through the cascade above, every piece of synced data.
create or replace function public.delete_my_account()
returns void
language plpgsql
security definer
set search_path = public, auth
as $$
begin
  if auth.uid() is null then
    raise exception 'Not signed in';
  end if;
  delete from auth.users where id = auth.uid();
end;
$$;
revoke all on function public.delete_my_account() from public, anon;
grant execute on function public.delete_my_account() to authenticated;

-- 3. Anonymous step counts: which steps people reach, counted once per browser.
--    No user id, no email, no IP address, no task content. Only the step name and the day.
create table if not exists public.daybook_events (
  id    bigint generated always as identity primary key,
  event text not null check (event in (
          'app_opened', 'layout_picked', 'task_added', 'installed',
          'notion_connected', 'calendar_connected', 'account_created')),
  day   date not null default current_date
);

alter table public.daybook_events enable row level security;

-- Anyone may add a count. Nobody can read them through the app; you read them in Supabase.
drop policy if exists "anyone can add a count" on public.daybook_events;
create policy "anyone can add a count" on public.daybook_events for insert to anon, authenticated with check (day = current_date);

-- 4. Views for you, in Supabase (Table Editor or SQL Editor). Not reachable from the app.
create or replace view public.daybook_funnel with (security_invoker = true) as
select event, count(*) as browsers
from public.daybook_events
group by event
order by case event
  when 'app_opened' then 1 when 'layout_picked' then 2 when 'task_added' then 3
  when 'installed' then 4 when 'calendar_connected' then 5 when 'notion_connected' then 6
  when 'account_created' then 7 end;

create or replace view public.daybook_by_week with (security_invoker = true) as
select date_trunc('week', day)::date as week, event, count(*) as browsers
from public.daybook_events
group by 1, 2
order by 1 desc, 2;

create or replace view public.daybook_accounts with (security_invoker = true) as
select count(*) as accounts,
       count(*) filter (where created_at > now() - interval '7 days')  as new_last_7_days,
       count(*) filter (where last_sign_in_at > now() - interval '7 days') as active_last_7_days
from auth.users;

revoke all on public.daybook_funnel, public.daybook_by_week, public.daybook_accounts from anon, authenticated;
