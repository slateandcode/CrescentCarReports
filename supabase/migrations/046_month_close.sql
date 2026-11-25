-- ════════════════════════════════════════════════════════════════════════
-- 046 — Finalize month (Operating costs, Marketing, Cash).
--
--   1. month_close: one row per (area, month) once the CEO finalizes it, with
--      the frozen figures (snapshot). month_close_private holds the CEO-only
--      part (Alaan per inspector). month_close_events keeps every finalize and
--      reopen — reopening never destroys history.
--   2. RPCs (CEO only): finalize_month → the app captures the figures →
--      save_month_snapshot; reopen_month. The close row is inserted FIRST, so
--      the locks below engage before the capture and no edit can slip in
--      between. A failed capture leaves the month locked with no snapshot, which
--      the app already reads as "live figures".
--   3. month_is_closed(area, day), and BEFORE triggers that refuse writes into a
--      finalized month with MONTH_FINALIZED (the app maps it to "<Month> is
--      finalized — reopen it first"):
--        operating_costs   (costs: a one-off by its month; a monthly cost by
--                           every month it has charged; stopping one only
--                           checks the months it stops charging)
--        fuel_card_spend   (costs, its month)
--        inspector_cars    (costs, the current Dubai month — the rate in force)
--        marketing_spend   (marketing, by charge date)
--      Cash fields are guarded by the cash RPCs in 047.
--      A deliberate repair can bypass the triggers with
--      set_config('app.allow_closed_write', 'on', true) inside one transaction.
--
-- The Home task tick (ceo_tasks.closes, 045) stays in the app's finalize action:
-- the recurrence maths lives there. A failure there leaves the task unticked —
-- harmless, it can be ticked by hand.
--
-- SAFE FOR THE DEPLOYED APP: no month is finalized until the new app finalizes
-- one, so every trigger passes. Live had 0 rows in all four locked tables on
-- 2026-11-11. Re-runnable. ROLLBACK: deploy/rollback/046_down.sql.
-- ════════════════════════════════════════════════════════════════════════

begin;

-- 1. Tables.
create table if not exists public.month_close (
  area           text not null check (area in ('costs', 'marketing', 'cash')),
  month          date not null check (extract(day from month) = 1),
  finalized_at   timestamptz not null default now(),
  finalized_by   uuid not null references public.inspector_profiles(id),
  schema_version smallint not null default 1,
  snapshot       jsonb,   -- null = locked without figures (readers stay live)
  primary key (area, month)
);

create table if not exists public.month_close_private (
  area      text not null,
  month     date not null,
  snapshot  jsonb not null,
  primary key (area, month),
  foreign key (area, month) references public.month_close (area, month) on delete cascade
);

create table if not exists public.month_close_events (
  id        uuid primary key default gen_random_uuid(),
  area      text not null,
  month     date not null,
  action    text not null check (action in ('finalize', 'reopen')),
  by        uuid references public.inspector_profiles(id) on delete set null,
  at        timestamptz not null default now(),
  snapshot  jsonb
);
create index if not exists month_close_events_area_month_idx on public.month_close_events (area, month, at desc);

alter table public.month_close enable row level security;
alter table public.month_close_private enable row level security;
alter table public.month_close_events enable row level security;

-- CEO / Admin read the closes (their snapshots hold company figures). Inspectors' "finalized" banners
-- ask month_is_closed() instead, which says yes/no without exposing any figures.
drop policy if exists month_close_read on public.month_close;
drop policy if exists month_close_admin_read on public.month_close;
create policy month_close_admin_read on public.month_close for select to authenticated using ((select public.is_admin()));
drop policy if exists month_close_private_ceo on public.month_close_private;
create policy month_close_private_ceo on public.month_close_private for select to authenticated using ((select public.is_ceo()));
drop policy if exists month_close_events_ceo on public.month_close_events;
create policy month_close_events_ceo on public.month_close_events for select to authenticated using ((select public.is_ceo()));
-- No insert / update / delete policies: writes only through the RPCs below.
revoke all on public.month_close, public.month_close_private, public.month_close_events from anon;
grant select on public.month_close, public.month_close_private, public.month_close_events to authenticated;

-- 2. The lock helpers.
create or replace function public.month_is_closed(p_area text, p_day date)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (select 1 from public.month_close where area = p_area and month = date_trunc('month', p_day)::date);
$$;

-- Any finalized month of p_area from p_from's month to p_to's month (inclusive)?
create or replace function public.months_closed_between(p_area text, p_from date, p_to date)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select p_from is not null and p_to is not null and p_to >= p_from and exists (
    select 1 from public.month_close
     where area = p_area
       and month between date_trunc('month', p_from)::date and date_trunc('month', p_to)::date
  );
$$;

revoke all on function public.month_is_closed(text, date) from public, anon;
grant execute on function public.month_is_closed(text, date) to authenticated, service_role;
revoke all on function public.months_closed_between(text, date, date) from public, anon;
grant execute on function public.months_closed_between(text, date, date) to authenticated, service_role;

-- 3. Finalize / snapshot / reopen.
create or replace function public.finalize_month(p_area text, p_month date)
returns boolean
language plpgsql
security definer
set search_path = public
as $$
declare
  v_month date := date_trunc('month', p_month)::date;
  v_new   boolean;
begin
  if not public.is_ceo() then
    raise exception 'FORBIDDEN';
  end if;
  if p_area not in ('costs', 'marketing', 'cash') then
    raise exception 'BAD_AREA';
  end if;
  if p_month is null or v_month > date_trunc('month', (now() at time zone 'Asia/Dubai'))::date then
    raise exception 'FUTURE_MONTH';
  end if;
  insert into public.month_close (area, month, finalized_by)
  values (p_area, v_month, auth.uid())
  on conflict (area, month) do nothing;
  v_new := found;
  if v_new then
    insert into public.month_close_events (area, month, action, by) values (p_area, v_month, 'finalize', auth.uid());
  end if;
  return v_new;  -- false = it was already finalized (the first close and its figures are kept)
end;
$$;

create or replace function public.save_month_snapshot(p_area text, p_month date, p_snapshot jsonb, p_private jsonb default null, p_version smallint default 1)
returns boolean
language plpgsql
security definer
set search_path = public
as $$
declare
  v_month date := date_trunc('month', p_month)::date;
begin
  if not public.is_ceo() then
    raise exception 'FORBIDDEN';
  end if;
  update public.month_close
     set snapshot = p_snapshot, schema_version = coalesce(p_version, 1)
   where area = p_area and month = v_month and snapshot is null;
  if not found then
    return false;  -- not finalized, or its figures were already saved (never overwritten)
  end if;
  if p_private is not null then
    insert into public.month_close_private (area, month, snapshot) values (p_area, v_month, p_private)
    on conflict (area, month) do nothing;
  end if;
  update public.month_close_events
     set snapshot = p_snapshot
   where id = (select id from public.month_close_events where area = p_area and month = v_month and action = 'finalize' order by at desc limit 1);
  return true;
end;
$$;

create or replace function public.reopen_month(p_area text, p_month date)
returns boolean
language plpgsql
security definer
set search_path = public
as $$
declare
  v_month date := date_trunc('month', p_month)::date;
  v_row   public.month_close;
begin
  if not public.is_ceo() then
    raise exception 'FORBIDDEN';
  end if;
  select * into v_row from public.month_close where area = p_area and month = v_month for update;
  if v_row.area is null then
    return false;
  end if;
  -- History first: the frozen figures survive the reopen.
  insert into public.month_close_events (area, month, action, by, snapshot)
  values (p_area, v_month, 'reopen', auth.uid(), v_row.snapshot);
  delete from public.month_close where area = p_area and month = v_month;
  return true;
end;
$$;

revoke all on function public.finalize_month(text, date) from public, anon;
grant execute on function public.finalize_month(text, date) to authenticated, service_role;
revoke all on function public.save_month_snapshot(text, date, jsonb, jsonb, smallint) from public, anon;
grant execute on function public.save_month_snapshot(text, date, jsonb, jsonb, smallint) to authenticated, service_role;
revoke all on function public.reopen_month(text, date) from public, anon;
grant execute on function public.reopen_month(text, date) to authenticated, service_role;

-- 4. The locks.
create or replace function public.closed_write_allowed()
returns boolean
language sql
stable
as $$
  select coalesce(current_setting('app.allow_closed_write', true), '') = 'on';
$$;

-- The last month a monthly cost has charged up to (never beyond today, Dubai).
create or replace function public.cost_charged_until(p_ends_on date)
returns date
language sql
stable
as $$
  select least(coalesce(p_ends_on, (now() at time zone 'Asia/Dubai')::date), (now() at time zone 'Asia/Dubai')::date);
$$;

create or replace function public.guard_operating_costs_month()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_closed boolean := false;
begin
  if public.closed_write_allowed() then
    return coalesce(new, old);
  end if;
  if tg_op in ('UPDATE', 'DELETE') then
    if tg_op = 'UPDATE' and old.recurrence = 'monthly' and new.recurrence = 'monthly'
       and new.cost_date = old.cost_date and new.amount_aed = old.amount_aed
       and new.category = old.category and new.description = old.description
       and new.ends_on is distinct from old.ends_on then
      -- Stop / un-stop a monthly cost: only the months it stops (or starts again) charging change.
      v_closed := public.months_closed_between('costs',
                    least(public.cost_charged_until(old.ends_on), public.cost_charged_until(new.ends_on)) + 1,
                    greatest(public.cost_charged_until(old.ends_on), public.cost_charged_until(new.ends_on)));
      if v_closed then
        raise exception 'MONTH_FINALIZED';
      end if;
      return new;
    end if;
    v_closed := case when old.recurrence = 'monthly'
                     then public.months_closed_between('costs', old.cost_date, public.cost_charged_until(old.ends_on))
                     else public.month_is_closed('costs', old.cost_date) end;
  end if;
  if not v_closed and tg_op in ('INSERT', 'UPDATE') then
    v_closed := case when new.recurrence = 'monthly'
                     then public.months_closed_between('costs', new.cost_date, public.cost_charged_until(new.ends_on))
                     else public.month_is_closed('costs', new.cost_date) end;
  end if;
  if v_closed then
    raise exception 'MONTH_FINALIZED';
  end if;
  return coalesce(new, old);
end;
$$;

drop trigger if exists trg_operating_costs_month on public.operating_costs;
create trigger trg_operating_costs_month
  before insert or update or delete on public.operating_costs
  for each row execute function public.guard_operating_costs_month();

create or replace function public.guard_fuel_card_spend_month()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if public.closed_write_allowed() then
    return coalesce(new, old);
  end if;
  if (tg_op in ('UPDATE', 'DELETE') and public.month_is_closed('costs', old.month))
     or (tg_op in ('INSERT', 'UPDATE') and public.month_is_closed('costs', new.month)) then
    raise exception 'MONTH_FINALIZED';
  end if;
  return coalesce(new, old);
end;
$$;

drop trigger if exists trg_fuel_card_spend_month on public.fuel_card_spend;
create trigger trg_fuel_card_spend_month
  before insert or update or delete on public.fuel_card_spend
  for each row execute function public.guard_fuel_card_spend_month();

create or replace function public.guard_inspector_cars_month()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if public.closed_write_allowed() then
    return coalesce(new, old);
  end if;
  -- A car's rate applies from now on: changing it while the current month is finalized would move frozen fuel.
  if public.month_is_closed('costs', (now() at time zone 'Asia/Dubai')::date) then
    raise exception 'MONTH_FINALIZED';
  end if;
  return coalesce(new, old);
end;
$$;

drop trigger if exists trg_inspector_cars_month on public.inspector_cars;
create trigger trg_inspector_cars_month
  before insert or update or delete on public.inspector_cars
  for each row execute function public.guard_inspector_cars_month();

create or replace function public.guard_marketing_spend_month()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if public.closed_write_allowed() then
    return coalesce(new, old);
  end if;
  if (tg_op in ('UPDATE', 'DELETE') and public.month_is_closed('marketing', old.charge_date))
     or (tg_op in ('INSERT', 'UPDATE') and public.month_is_closed('marketing', new.charge_date)) then
    raise exception 'MONTH_FINALIZED';
  end if;
  return coalesce(new, old);
end;
$$;

drop trigger if exists trg_marketing_spend_month on public.marketing_spend;
create trigger trg_marketing_spend_month
  before insert or update or delete on public.marketing_spend
  for each row execute function public.guard_marketing_spend_month();

commit;

notify pgrst, 'reload schema';
