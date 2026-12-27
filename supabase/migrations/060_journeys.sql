-- ════════════════════════════════════════════════════════════════════════
-- 060 — Today's journey, extra distance and oil changes (client brief, Dec 2026).
--
--   1. road_distances / saved_places: every Google distance and looked-up place
--      is kept for good, so the same drive is only ever asked for once.
--   2. journeys + journey_stops: one row per person per day — the morning and
--      evening odometer, extra stops, unpaid jobs skipped, and why it is higher.
--      Once sent it can't change. A trigger works out the money side:
--        driven = evening − morning · limit = Maps + 10%
--        within the limit → the odometer is paid
--        over it          → a reason is needed; the limit counts until the CEO
--                           approves (the odometer) or declines (the limit).
--   3. oil_changes, and log_oil_change(): the change and its Vehicle cost are
--      saved together. Deleting that cost line removes the change.
--   4. Two settings: journey_limit_pct (10) and oil_plan (5,000 km / 6 months).
--
-- Only adds tables, functions and settings: no existing row changes, and an app
-- deployed before this doesn't notice. Needs 046 and 034. Re-runnable.
-- ROLLBACK: deploy/rollback/060_down.sql.
-- ════════════════════════════════════════════════════════════════════════

begin;

-- 1. Distances and places, kept for good. Server only (no policies).
create table if not exists public.road_distances (
  from_lat    numeric(8, 4) not null,
  from_lng    numeric(8, 4) not null,
  to_lat      numeric(8, 4) not null,
  to_lng      numeric(8, 4) not null,
  km          numeric(6, 1) not null check (km > 0),
  minutes     integer not null check (minutes > 0),
  created_at  timestamptz not null default now(),
  primary key (from_lat, from_lng, to_lat, to_lng)
);
create table if not exists public.saved_places (
  -- The text as written, lower case.
  key         text primary key,
  lat         double precision not null,
  lng         double precision not null,
  created_at  timestamptz not null default now()
);
alter table public.road_distances enable row level security;
alter table public.saved_places enable row level security;
revoke all on public.road_distances, public.saved_places from anon, authenticated;

-- 2. The day's journey.
create table if not exists public.journeys (
  id            uuid primary key default gen_random_uuid(),
  inspector_id  uuid not null references public.inspector_profiles(id) on delete cascade,
  work_date     date not null,
  start_km      integer check (start_km between 0 and 3000000),
  end_km        integer check (end_km between 0 and 3000000),
  -- The distance first entered when it was over the limit (before being asked why).
  first_km      integer,
  reason        text check (length(reason) <= 500),
  -- Unpaid bookings taken out of this journey (they stay in Bookings).
  skips         text[] not null default '{}',
  sent_at       timestamptz,
  -- Fixed when it is sent.
  estimate_km   numeric(7, 1) check (estimate_km >= 0),
  limit_pct     numeric(5, 2) check (limit_pct between 0 and 100),
  legs          jsonb,
  -- The CEO's answer, only for a day over the limit.
  decision      text check (decision in ('approved', 'rejected')),
  decided_by    uuid references public.inspector_profiles(id) on delete set null,
  decided_at    timestamptz,
  -- Worked out by the trigger below, never sent by the app.
  driven_km     integer,
  limit_km      numeric(7, 1),
  status        text not null default 'open' check (status in ('open', 'ok', 'waiting', 'approved', 'rejected')),
  paid_km       numeric(7, 1),
  created_at    timestamptz not null default now(),
  updated_at    timestamptz not null default now(),
  unique (inspector_id, work_date)
);
create index if not exists journeys_date_idx on public.journeys (work_date) where sent_at is not null;

create table if not exists public.journey_stops (
  id          uuid primary key default gen_random_uuid(),
  journey_id  uuid not null references public.journeys(id) on delete cascade,
  -- It comes after the last job starting at or before this minute of the day (0 = after leaving home).
  after_min   integer not null check (after_min between 0 and 1440),
  pos         double precision not null default 0,
  leg_type    text not null check (leg_type in ('fuel', 'meal', 'prayer', 'waiting', 'home', 'other')),
  label       text not null check (length(label) between 1 and 200),
  lat         double precision,
  lng         double precision,
  created_at  timestamptz not null default now()
);
create index if not exists journey_stops_journey_idx on public.journey_stops (journey_id, after_min, pos);

create or replace function public.work_out_journey()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  new.updated_at := now();
  if tg_op = 'UPDATE' and old.sent_at is not null
     and (new.inspector_id, new.work_date, new.start_km, new.end_km, new.first_km, new.reason, new.skips, new.sent_at, new.estimate_km, new.limit_pct, new.legs)
         is distinct from
         (old.inspector_id, old.work_date, old.start_km, old.end_km, old.first_km, old.reason, old.skips, old.sent_at, old.estimate_km, old.limit_pct, old.legs) then
    raise exception 'JOURNEY_SENT';
  end if;

  if new.sent_at is null then
    new.estimate_km := null; new.limit_pct := null; new.legs := null;
    new.decision := null; new.decided_by := null; new.decided_at := null;
    new.driven_km := null; new.limit_km := null; new.paid_km := null;
    new.status := 'open';
    return new;
  end if;

  if (tg_op = 'INSERT' or old.sent_at is null or new.decision is distinct from old.decision)
     and public.month_is_closed('costs', new.work_date) then
    raise exception 'MONTH_FINALIZED';
  end if;
  if new.start_km is null or new.end_km is null then raise exception 'JOURNEY_READINGS'; end if;
  if new.end_km < new.start_km then raise exception 'JOURNEY_LOWER'; end if;
  if new.estimate_km is null or new.limit_pct is null or coalesce(jsonb_typeof(new.legs), '') <> 'array' then raise exception 'JOURNEY_ESTIMATE'; end if;

  new.driven_km := new.end_km - new.start_km;
  new.limit_km := round(new.estimate_km * (1 + new.limit_pct / 100), 1);
  if new.driven_km <= new.limit_km then
    new.decision := null; new.decided_by := null; new.decided_at := null;
    new.status := 'ok';
    new.paid_km := new.driven_km;
  else
    if coalesce(btrim(new.reason), '') = '' then raise exception 'JOURNEY_REASON'; end if;
    new.status := coalesce(new.decision, 'waiting');
    new.paid_km := case when new.decision = 'approved' then new.driven_km else new.limit_km end;
  end if;
  return new;
end;
$$;
drop trigger if exists trg_journeys_work_out on public.journeys;
create trigger trg_journeys_work_out before insert or update on public.journeys
  for each row execute function public.work_out_journey();

create or replace function public.guard_journey_stops()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_sent timestamptz;
begin
  -- Locks the day, so a stop can't slip in while it is being sent.
  select sent_at into v_sent from public.journeys where id = coalesce(new.journey_id, old.journey_id) for update;
  if found and v_sent is not null then raise exception 'JOURNEY_SENT'; end if;
  if found then update public.journeys set updated_at = now() where id = coalesce(new.journey_id, old.journey_id); end if;
  return coalesce(new, old);
end;
$$;
drop trigger if exists trg_journey_stops_guard on public.journey_stops;
create trigger trg_journey_stops_guard before insert or update or delete on public.journey_stops
  for each row execute function public.guard_journey_stops();

-- Km is money: everyone reads their own day, admins read all, and only the
-- server writes.
alter table public.journeys enable row level security;
alter table public.journey_stops enable row level security;
drop policy if exists journeys_read on public.journeys;
create policy journeys_read on public.journeys for select to authenticated
  using (inspector_id = (select auth.uid()) or (select public.is_admin()));
drop policy if exists journey_stops_read on public.journey_stops;
create policy journey_stops_read on public.journey_stops for select to authenticated
  using (exists (select 1 from public.journeys j where j.id = journey_id));
revoke all on public.journeys, public.journey_stops from anon, authenticated;
grant select on public.journeys, public.journey_stops to authenticated;

-- 3. Oil changes.
create table if not exists public.oil_changes (
  id            uuid primary key default gen_random_uuid(),
  inspector_id  uuid not null references public.inspector_profiles(id) on delete cascade,
  changed_on    date not null,
  odometer_km   integer not null check (odometer_km between 1 and 3000000),
  cost_aed      numeric(10, 2) not null check (cost_aed > 0),
  note          text check (length(note) <= 80),
  -- Its line under Vehicle costs.
  cost_id       uuid references public.operating_costs(id) on delete cascade,
  created_by    uuid references public.inspector_profiles(id) on delete set null,
  created_at    timestamptz not null default now()
);
create index if not exists oil_changes_car_idx on public.oil_changes (inspector_id, changed_on desc, odometer_km desc);
alter table public.oil_changes enable row level security;
drop policy if exists oil_changes_read on public.oil_changes;
create policy oil_changes_read on public.oil_changes for select to authenticated using ((select public.is_admin()));
revoke all on public.oil_changes from anon, authenticated;
grant select on public.oil_changes to authenticated;

create or replace function public.log_oil_change(p_inspector uuid, p_day date, p_odometer integer, p_cost numeric, p_note text default null)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_name  text;
  v_last  integer;
  v_cost  uuid;
  v_id    uuid;
begin
  if not public.is_admin() then raise exception 'FORBIDDEN'; end if;
  -- One at a time per car: a double tap must not save it twice.
  select split_part(btrim(full_name), ' ', 1) into v_name from public.inspector_profiles where id = p_inspector for update;
  if not found then raise exception 'NOT_FOUND'; end if;
  if p_day is null or p_day > (now() at time zone 'Asia/Dubai')::date then raise exception 'BAD_DATE'; end if;
  select max(odometer_km) into v_last from public.oil_changes where inspector_id = p_inspector;
  if coalesce(p_odometer, 0) <= coalesce(v_last, 0) then raise exception 'ODOMETER_LOW'; end if;
  if coalesce(p_cost, 0) <= 0 then raise exception 'BAD_COST'; end if;
  -- operating_costs' own guard refuses a finalized month.
  insert into public.operating_costs (cost_date, category, description, amount_aed, recurrence, created_by)
    values (p_day, 'vehicle', v_name || '’s car — oil change', round(p_cost, 2), 'one_off', (select auth.uid()))
    returning id into v_cost;
  insert into public.oil_changes (inspector_id, changed_on, odometer_km, cost_aed, note, cost_id, created_by)
    values (p_inspector, p_day, p_odometer, round(p_cost, 2), nullif(left(btrim(p_note), 80), ''), v_cost, (select auth.uid()))
    returning id into v_id;
  return v_id;
end;
$$;
revoke all on function public.log_oil_change(uuid, date, integer, numeric, text) from public, anon;
grant execute on function public.log_oil_change(uuid, date, integer, numeric, text) to authenticated;
revoke all on function public.work_out_journey(), public.guard_journey_stops() from public, anon, authenticated;

-- 4. Settings (app_settings, 035).
insert into public.app_settings (key, value)
values ('journey_limit_pct', '10'::jsonb), ('oil_plan', '{"km": 5000, "months": 6}'::jsonb)
on conflict (key) do nothing;

commit;

notify pgrst, 'reload schema';
