-- ════════════════════════════════════════════════════════════════════════
-- 045 — Home tasks & reminders (CEO).
--
-- One row per task. A recurring task's `due` is its next open occurrence; the
-- recurrence maths (weekly / monthly / month-end / last working day) stays in
-- the app (lib/tasks.ts), so the database only stores the result:
--   tick:  update … set due = <next> (or done_at = now() for a one-off)
--          where id = … and due = <the due the CEO saw> and done_at is null
--   undo:  … where id = … and due = <next>
-- — conditional updates, so a double tap or a stale tab can't skip or undo twice.
-- `closes` links a month-end task to Finalize month (046): finalizing ticks that
-- month's occurrence (close_ticked) and reopening restores it (reopened).
--
-- CEO only (both CEO-level users share one list). `due` is a Dubai calendar day
-- computed in the app — never current_date (UTC) here.
-- No seed: the starting list is loaded once by the app after the owner signs it
-- off (v591's list, without "Renew trade licence" — removed 2026-11-11).
--
-- SAFE FOR THE DEPLOYED APP: a new table nothing reads yet. Re-runnable.
-- ROLLBACK: deploy/rollback/045_down.sql.
-- ════════════════════════════════════════════════════════════════════════

begin;

create table if not exists public.ceo_tasks (
  id              uuid primary key default gen_random_uuid(),
  title           text not null check (char_length(btrim(title)) between 1 and 80),
  repeat_kind     text not null check (repeat_kind in ('none', 'weekly', 'monthly', 'month-end', 'last-working-day')),
  repeat_weekday  smallint check (repeat_weekday between 0 and 6),
  repeat_day      smallint check (repeat_day between 1 and 31),
  opens           text check (opens is null or char_length(opens) <= 40),   -- a TaskPage key, validated in the app
  due             date not null,
  done_at         timestamptz,
  closes          text check (closes in ('costs', 'marketing', 'cash')),
  close_ticked    text[] not null default '{}',          -- 'YYYY-MM' months Finalize ticked
  reopened        jsonb not null default '{}'::jsonb,    -- {'YYYY-MM': due} restored by Reopen
  created_by      uuid references public.inspector_profiles(id) on delete set null,
  created_at      timestamptz not null default now(),
  updated_at      timestamptz not null default now(),
  constraint ceo_tasks_repeat_shape check (
    (repeat_kind = 'weekly') = (repeat_weekday is not null)
    and (repeat_kind = 'monthly') = (repeat_day is not null)
  ),
  -- Only a one-off is ever "done"; a recurring task moves its due instead.
  constraint ceo_tasks_done_one_off check (done_at is null or repeat_kind = 'none')
);

create index if not exists ceo_tasks_open_idx on public.ceo_tasks (due) where done_at is null;

drop trigger if exists trg_ceo_tasks_updated on public.ceo_tasks;
create trigger trg_ceo_tasks_updated
  before update on public.ceo_tasks
  for each row execute function public.set_updated_at();

alter table public.ceo_tasks enable row level security;

drop policy if exists ceo_tasks_ceo_all on public.ceo_tasks;
create policy ceo_tasks_ceo_all on public.ceo_tasks
  for all to authenticated
  using ((select public.is_ceo()))
  with check ((select public.is_ceo()));

revoke all on public.ceo_tasks from anon;
grant select, insert, update, delete on public.ceo_tasks to authenticated;

commit;

notify pgrst, 'reload schema';
