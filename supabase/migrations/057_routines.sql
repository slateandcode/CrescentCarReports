-- ════════════════════════════════════════════════════════════════════════
-- 057 — Routines, reminders and invoice follow-ups (client update, Dec 2026).
--
--   1. routines: one person's repeating list (daily, weekly, mid-month,
--      month-end, agency payment). `due` is the round still open; when every
--      step is ticked it moves to the next round and `prev_due` keeps the one
--      just finished, so un-ticking can go back.
--   2. routine_steps: its steps. A step is done for the round in `done_for`, so
--      a new round starts un-ticked by itself. `due_on` is a date picked by
--      hand for the round in `due_for`.
--   3. routine_reminders: "Other reminders", once, weekly or monthly. The CEO's
--      own open tasks (045) are copied in; ceo_tasks itself is not touched.
--   4. invoice_chases: each time an unpaid B2B invoice was chased, and when to
--      follow up next.
--
--   Who: everyone sees and changes only their own routines and reminders;
--   invoice follow-ups are the CEO's.
--
-- SAFE FOR THE DEPLOYED APP: adds tables only. Re-runnable.
-- ROLLBACK: deploy/rollback/057_down.sql (deletes routines, reminders, chases).
-- ════════════════════════════════════════════════════════════════════════

begin;

create table if not exists public.routines (
  id         uuid primary key default gen_random_uuid(),
  user_id    uuid not null references public.inspector_profiles(id) on delete cascade,
  role       text not null check (role in ('ceo', 'manager', 'inspector')),
  kind       text not null check (kind in ('day', 'week', 'mid', 'end', 'ag')),
  due        date not null,
  prev_due   date check (prev_due < due),
  created_at timestamptz not null default now(),
  unique (user_id, role, kind)
);

create table if not exists public.routine_steps (
  id         uuid primary key default gen_random_uuid(),
  routine_id uuid not null references public.routines(id) on delete cascade,
  -- The built-in step it is (lib/routines.ts); null for one typed by hand.
  key        text check (char_length(key) <= 40),
  heading    text not null check (char_length(btrim(heading)) between 1 and 30),
  title      text not null check (char_length(btrim(title)) between 1 and 80),
  sort       integer not null default 0,
  done_for   date,
  done_at    timestamptz,
  -- The round it was un-ticked for by hand: it isn't ticked again by itself.
  kept_open  date,
  due_on     date,
  due_for    date,
  created_at timestamptz not null default now()
);
create index if not exists routine_steps_routine_idx on public.routine_steps (routine_id, sort);
create unique index if not exists routine_steps_key_idx on public.routine_steps (routine_id, key) where key is not null;

create table if not exists public.routine_reminders (
  id         uuid primary key default gen_random_uuid(),
  user_id    uuid not null references public.inspector_profiles(id) on delete cascade,
  title      text not null check (char_length(btrim(title)) between 1 and 80),
  due        date not null,
  repeats    text not null default 'once' check (repeats in ('once', 'weekly', 'monthly')),
  -- Monthly: the day it was set on, so 31 comes back after a short month.
  month_day  integer check (month_day between 1 and 31),
  done_at    timestamptz,
  created_at timestamptz not null default now()
);
create index if not exists routine_reminders_open_idx on public.routine_reminders (user_id, due) where done_at is null;

create table if not exists public.invoice_chases (
  id         uuid primary key default gen_random_uuid(),
  invoice_id uuid not null references public.alpha_invoices(id) on delete cascade,
  chased_on  date not null,
  next_on    date not null check (next_on >= chased_on),
  created_by uuid references public.inspector_profiles(id) on delete set null,
  created_at timestamptz not null default now()
);
create index if not exists invoice_chases_invoice_idx on public.invoice_chases (invoice_id, chased_on);

alter table public.routines enable row level security;
alter table public.routine_steps enable row level security;
alter table public.routine_reminders enable row level security;
alter table public.invoice_chases enable row level security;

drop policy if exists routines_own on public.routines;
create policy routines_own on public.routines
  for all to authenticated
  using (user_id = (select auth.uid())) with check (user_id = (select auth.uid()));

drop policy if exists routine_steps_own on public.routine_steps;
create policy routine_steps_own on public.routine_steps
  for all to authenticated
  using (exists (select 1 from public.routines r where r.id = routine_id and r.user_id = (select auth.uid())))
  with check (exists (select 1 from public.routines r where r.id = routine_id and r.user_id = (select auth.uid())));

drop policy if exists routine_reminders_own on public.routine_reminders;
create policy routine_reminders_own on public.routine_reminders
  for all to authenticated
  using (user_id = (select auth.uid())) with check (user_id = (select auth.uid()));

drop policy if exists invoice_chases_ceo on public.invoice_chases;
create policy invoice_chases_ceo on public.invoice_chases
  for all to authenticated
  using ((select public.is_ceo())) with check ((select public.is_ceo()));

revoke all on public.routines, public.routine_steps, public.routine_reminders, public.invoice_chases from anon, authenticated;
grant select, insert, update, delete on public.routines, public.routine_steps, public.routine_reminders, public.invoice_chases to authenticated;
grant all on public.routines, public.routine_steps, public.routine_reminders, public.invoice_chases to service_role;

-- The CEO's own open tasks become reminders. The built-in ones (seeded by 045)
-- are steps of the routines now, so they are left out. Only on the first run.
insert into public.routine_reminders (user_id, title, due, repeats, month_day, created_at)
select p.id, left(btrim(t.title), 80), t.due,
       case t.repeat_kind when 'none' then 'once' when 'weekly' then 'weekly' else 'monthly' end,
       case when t.repeat_kind = 'monthly' then t.repeat_day when t.repeat_kind in ('month-end', 'last-working-day') then 31 end,
       t.created_at
from public.ceo_tasks t
cross join public.inspector_profiles p
where p.role = 'admin' and p.status = 'active'
  and t.done_at is null and t.closes is null
  and t.title not in ('Bill Alpha', 'Bill Cash & Cars', 'Pay marketing agency', 'Check Google & TikTok ads are running', 'Review marketing', 'Pay salaries')
  and not exists (select 1 from public.routine_reminders)
  and not exists (select 1 from public.routines);

commit;
notify pgrst, 'reload schema';
