-- 035 — Cash control v456: two-stage cash custody (client mockup v329–v341).
--
-- Replaces the single 1st / 15th handover of 026 with two stages:
--   stage 1 (weekly)    an inspector hands the cash they hold to the manager
--                       (Khalid) on the weekly handover day — Monday by default.
--                       Only the manager receiving it records it.
--   stage 2 (month-end) the manager hands everything he holds (his own
--                       collections + what he received in stage 1) to the CEO
--                       on the last calendar day of the month. Only the CEO
--                       records it. That is when a booking's cash is RECONCILED.
--
-- A LOT is one booking's cash taken on site: any booking with
-- cash_collected_at (a cash job's price, or a deposit booking's balance paid in
-- cash — cash_collected_amount, 033; NULL on older rows = total_price).
-- Handovers are by AMOUNT, not by booking: partial handovers are allowed (the
-- rest stays with the sender), lots are taken oldest collection first, and the
-- received amount is spread proportionally across them (whole fils), so a
-- shortfall sits on every lot of that handover. Who holds what is never
-- stored — it is replayed from the collection plus the handover lines:
--
--   held(p, lot) = (p collected it ? amount : 0)
--                + Σ received on stage-1 lines to p − Σ sent on lines from p
--
-- lib/cash-batch.ts runs the same rules in the app (and in preview mode).
--
-- 026's cash_handovers rows (single-stage) stay as completed history: their
-- bookings are backfilled as reconciled and are never custody lots. The table
-- is kept; the app no longer writes to it.
--
-- Depends on 024/026 (cash columns, cash_handovers), 028 (day_off), 031
-- (is_manager, is_admin covering the manager, is_ceo) and 033 (cash amount).
-- NOT applied yet — review, then run after 034.

-- 1. Reconciled flag on the booking ─────────────────────────────────────────
-- Set when the last of a lot's cash leaves custody through a stage-2 receipt.
-- Lets "open lots" be one indexed read instead of replaying every cash job ever.
alter table public.bookings
  add column if not exists cash_reconciled_at timestamptz;

-- (Not "bookings_cash_open_idx": 024 already has an index by that name, so
-- `if not exists` would silently skip this one.)
create index if not exists bookings_cash_unreconciled_idx
  on public.bookings (cash_collected_at)
  where cash_collected_at is not null and cash_reconciled_at is null;

-- Single-stage handovers (026) are completed history: reconciled.
update public.bookings b
   set cash_reconciled_at = h.handed_over_at
  from public.cash_handovers h
 where h.booking_id = b.id
   and b.cash_reconciled_at is null;

-- 2. Handovers and their per-booking lines ──────────────────────────────────
create table if not exists public.cash_transfers (
  id             uuid primary key default gen_random_uuid(),
  stage          smallint not null check (stage in (1, 2)),
  from_id        uuid references public.inspector_profiles(id) on delete set null,
  to_id          uuid references public.inspector_profiles(id) on delete set null,
  -- Dubai calendar day the cash physically changed hands (today or earlier).
  transfer_date  date not null,
  sent_aed       numeric(10, 2) not null check (sent_aed > 0),
  -- No overage: what was counted can't exceed what was handed over.
  received_aed   numeric(10, 2) not null check (received_aed >= 0 and received_aed <= sent_aed),
  note           text check (note is null or char_length(note) <= 500),
  recorded_by    uuid references public.inspector_profiles(id) on delete set null,
  created_at     timestamptz not null default now(),
  -- A shortfall needs a reason.
  constraint cash_transfers_shortfall_note check (received_aed = sent_aed or note is not null)
);

create index if not exists cash_transfers_date_idx on public.cash_transfers (transfer_date desc, created_at desc);
create index if not exists cash_transfers_from_idx on public.cash_transfers (from_id, transfer_date desc);

create table if not exists public.cash_transfer_items (
  transfer_id   uuid not null references public.cash_transfers(id) on delete cascade,
  -- RESTRICT: a booking whose cash went through custody keeps its audit trail.
  booking_id    text not null references public.bookings(id) on delete restrict,
  sent_aed      numeric(10, 2) not null check (sent_aed > 0),
  received_aed  numeric(10, 2) not null check (received_aed >= 0 and received_aed <= sent_aed),
  primary key (transfer_id, booking_id)
);

create index if not exists cash_transfer_items_booking_idx on public.cash_transfer_items (booking_id);

alter table public.cash_transfers enable row level security;
alter table public.cash_transfer_items enable row level security;

-- CEO and manager read everything. Writes only go through
-- record_cash_transfer() below, which enforces who may record each stage, the
-- holdings and the no-overage rule — so there are no write policies at all.
drop policy if exists cash_transfers_admin_select on public.cash_transfers;
create policy cash_transfers_admin_select on public.cash_transfers
  for select to authenticated
  using ((select public.is_admin()));

-- An inspector sees the handovers they made ("My cash" history).
drop policy if exists cash_transfers_select_sender on public.cash_transfers;
create policy cash_transfers_select_sender on public.cash_transfers
  for select to authenticated
  using (from_id = (select auth.uid()));

drop policy if exists cash_transfer_items_admin_select on public.cash_transfer_items;
create policy cash_transfer_items_admin_select on public.cash_transfer_items
  for select to authenticated
  using ((select public.is_admin()));

drop policy if exists cash_transfer_items_select_sender on public.cash_transfer_items;
create policy cash_transfer_items_select_sender on public.cash_transfer_items
  for select to authenticated
  using (exists (
    select 1 from public.cash_transfers t
     where t.id = cash_transfer_items.transfer_id
       and t.from_id = (select auth.uid())
  ));

revoke all on public.cash_transfers from anon;
revoke all on public.cash_transfer_items from anon;
revoke insert, update, delete on public.cash_transfers from authenticated;
revoke insert, update, delete on public.cash_transfer_items from authenticated;

-- 3. Settings: the weekly handover day ──────────────────────────────────────
-- A small key/value table for app-wide settings. Today it holds only
-- 'cash_weekly_day' (0 = Sunday … 6 = Saturday, like day_off; default Monday).
create table if not exists public.app_settings (
  key         text primary key,
  value       jsonb not null,
  updated_at  timestamptz not null default now(),
  updated_by  uuid references public.inspector_profiles(id) on delete set null
);

alter table public.app_settings enable row level security;

drop policy if exists app_settings_admin_select on public.app_settings;
create policy app_settings_admin_select on public.app_settings
  for select to authenticated
  using ((select public.is_admin()));

-- Everyone signed in can read the keys the inspector screens need (their next
-- handover date). Any future key stays admin-only unless listed here.
drop policy if exists app_settings_select_shared on public.app_settings;
create policy app_settings_select_shared on public.app_settings
  for select to authenticated
  using (key in ('cash_weekly_day'));

revoke all on public.app_settings from anon;
revoke insert, update, delete on public.app_settings from authenticated;

insert into public.app_settings (key, value)
values ('cash_weekly_day', '1'::jsonb)
on conflict (key) do nothing;

-- 4. Guard: collected cash in custody can't be un-collected or re-attributed ─
-- "Undo collection" (admin) clears cash_collected_at; once any of the lot's
-- cash has been handed over (or it was handed over under 026), the handovers
-- are the record, so the collection fields are frozen.
create or replace function public.guard_cash_custody()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if old.cash_collected_at is not null
     and (new.cash_collected_at is distinct from old.cash_collected_at
          or new.cash_collected_by is distinct from old.cash_collected_by
          or new.cash_collected_amount is distinct from old.cash_collected_amount)
     and (exists (select 1 from public.cash_transfer_items i where i.booking_id = old.id)
          or exists (select 1 from public.cash_handovers h where h.booking_id = old.id)) then
    raise exception 'CASH_IN_CUSTODY' using errcode = '23514';
  end if;
  return new;
end;
$$;

drop trigger if exists trg_bookings_cash_custody on public.bookings;
create trigger trg_bookings_cash_custody
  before update of cash_collected_at, cash_collected_by, cash_collected_amount on public.bookings
  for each row execute function public.guard_cash_custody();

-- 5. record_cash_transfer — the only way a handover is written ──────────────
-- Records one handover atomically: the transfer, its per-booking lines, and
-- (stage 2) the reconciled stamp on every lot nobody holds any more.
--   p_stage          1 = inspector → manager (weekly), 2 = manager → CEO (month-end)
--   p_from           who handed the cash over; the recorder is the receiver
--   p_sent           AED handed over (≤ what p_from held on p_date)
--   p_received       AED counted by the receiver (≤ p_sent; less needs p_note)
--   p_date           Dubai day it changed hands (today or earlier)
--   p_expected_held  what the dialog showed p_from holding; a mismatch means
--                    someone else changed it meanwhile (BALANCE_CHANGED)
-- Who may record:
--   stage 1 — an active manager, receiving from a non-manager inspector;
--   stage 2 — the CEO (is_ceo), receiving from a manager, or from a CEO-level
--             person's own collections (rare: an admin collected the cash).
create or replace function public.record_cash_transfer(
  p_stage smallint,
  p_from uuid,
  p_sent numeric,
  p_received numeric,
  p_date date,
  p_note text default null,
  p_expected_held numeric default null
)
returns uuid
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_uid       uuid := auth.uid();
  v_today     date := (now() at time zone 'Asia/Dubai')::date;
  v_me        public.inspector_profiles;
  v_from      public.inspector_profiles;
  v_note      text := nullif(btrim(coalesce(p_note, '')), '');
  v_sent      bigint;
  v_recv      bigint;
  v_held      bigint := 0;
  v_avail     bigint := 0;
  v_ids       text[] := '{}';
  v_amts      bigint[] := '{}';
  v_touched   text[] := '{}';
  v_remaining bigint;
  v_processed bigint := 0;
  v_allocated bigint := 0;
  v_take      bigint;
  v_share     bigint;
  v_id        uuid;
  r           record;
begin
  if v_uid is null then
    raise exception 'FORBIDDEN' using errcode = '42501';
  end if;
  if p_stage is null or p_stage not in (1, 2) then
    raise exception 'BAD_STAGE' using errcode = '22023';
  end if;

  select * into v_me from public.inspector_profiles where id = v_uid and status = 'active';
  if v_me.id is null then
    raise exception 'FORBIDDEN' using errcode = '42501';
  end if;
  select * into v_from from public.inspector_profiles where id = p_from;
  if v_from.id is null then
    raise exception 'BAD_FROM' using errcode = '22023';
  end if;

  if p_stage = 1 then
    if not (v_me.role = 'inspector' and v_me.is_manager) then
      raise exception 'NOT_MANAGER' using errcode = '42501';
    end if;
    if v_from.id = v_uid or v_from.role <> 'inspector' or v_from.is_manager then
      raise exception 'BAD_FROM' using errcode = '22023';
    end if;
  else
    if v_me.role not in ('admin', 'developer') then
      raise exception 'NOT_CEO' using errcode = '42501';
    end if;
    if not ((v_from.role = 'inspector' and v_from.is_manager) or v_from.role in ('admin', 'developer')) then
      raise exception 'BAD_FROM' using errcode = '22023';
    end if;
  end if;

  if p_sent is null or p_received is null then
    raise exception 'BAD_AMOUNT' using errcode = '22023';
  end if;
  v_sent := round(p_sent * 100);
  v_recv := round(p_received * 100);
  if v_sent <= 0 or v_recv < 0 or v_sent > 50000000 then
    raise exception 'BAD_AMOUNT' using errcode = '22023';
  end if;
  if v_recv > v_sent then
    raise exception 'OVERAGE' using errcode = '22023';
  end if;
  if p_date is null or p_date > v_today or p_date < v_today - 400 then
    raise exception 'BAD_DATE' using errcode = '22023';
  end if;
  if v_recv < v_sent and v_note is null then
    raise exception 'NOTE_REQUIRED' using errcode = '22023';
  end if;
  v_note := left(v_note, 500);

  -- One handover at a time, company-wide: holdings are replayed below and two
  -- concurrent handovers from the same person must not both spend the same cash.
  perform pg_advisory_xact_lock(hashtext('public.record_cash_transfer'));

  -- What p_from holds of each open lot, oldest collection first. Locks the
  -- bookings so an "Undo collection" can't slip in underneath.
  for r in
    select b.id,
           (case when coalesce(b.cash_collected_by, b.assigned_inspector) = p_from
                 then round(coalesce(b.cash_collected_amount, b.total_price)::numeric * 100) else 0 end
            + coalesce((select sum(round(i.received_aed * 100))
                          from public.cash_transfer_items i
                          join public.cash_transfers t on t.id = i.transfer_id
                         where i.booking_id = b.id and t.stage = 1 and t.to_id = p_from), 0)
            - coalesce((select sum(round(i.sent_aed * 100))
                          from public.cash_transfer_items i
                          join public.cash_transfers t on t.id = i.transfer_id
                         where i.booking_id = b.id and t.from_id = p_from), 0))::bigint as held,
           greatest(
             case when coalesce(b.cash_collected_by, b.assigned_inspector) = p_from
                  then (b.cash_collected_at at time zone 'Asia/Dubai')::date end,
             (select max(t.transfer_date)
                from public.cash_transfer_items i
                join public.cash_transfers t on t.id = i.transfer_id
               where i.booking_id = b.id and t.stage = 1 and t.to_id = p_from)
           ) as available_from
      from public.bookings b
     where b.cash_collected_at is not null
       and b.cash_reconciled_at is null
       and not exists (select 1 from public.cash_handovers h where h.booking_id = b.id)
       and (coalesce(b.cash_collected_by, b.assigned_inspector) = p_from
            or exists (select 1
                         from public.cash_transfer_items i
                         join public.cash_transfers t on t.id = i.transfer_id
                        where i.booking_id = b.id and t.to_id = p_from))
     order by b.cash_collected_at, b.id
       for update of b
  loop
    if r.held > 0 then
      v_held := v_held + r.held;
      if r.available_from is not null and r.available_from <= p_date then
        v_avail := v_avail + r.held;
        v_ids := v_ids || r.id::text;
        v_amts := v_amts || r.held;
      end if;
    end if;
  end loop;

  if p_expected_held is not null and round(p_expected_held * 100) <> v_held then
    raise exception 'BALANCE_CHANGED' using errcode = '40001';
  end if;
  if v_sent > v_held then
    raise exception 'EXCEEDS_HELD' using errcode = '22023';
  end if;
  if v_sent > v_avail then
    raise exception 'NOT_HELD_ON_DATE' using errcode = '22023';
  end if;

  insert into public.cash_transfers (stage, from_id, to_id, transfer_date, sent_aed, received_aed, note, recorded_by)
  values (p_stage, p_from, v_uid, p_date, v_sent / 100.0, v_recv / 100.0, v_note, v_uid)
  returning id into v_id;

  -- Oldest lots first; received spread proportionally (running floor in fils,
  -- so the lines add up to exactly what was handed over and received).
  v_remaining := v_sent;
  for k in 1 .. coalesce(array_length(v_ids, 1), 0) loop
    exit when v_remaining <= 0;
    v_take := least(v_remaining, v_amts[k]);
    continue when v_take <= 0;
    v_processed := v_processed + v_take;
    v_share := floor(v_processed::numeric * v_recv / v_sent)::bigint - v_allocated;
    v_allocated := v_allocated + v_share;
    v_remaining := v_remaining - v_take;
    insert into public.cash_transfer_items (transfer_id, booking_id, sent_aed, received_aed)
    values (v_id, v_ids[k], v_take / 100.0, v_share / 100.0);
    v_touched := v_touched || v_ids[k];
  end loop;

  -- Stage 2: a lot nobody holds any more has reached the CEO — reconciled
  -- (for a deposit booking: paid in full). Outstanding = collected − stage-1
  -- shortfalls − everything sent in stage 2.
  if p_stage = 2 then
    update public.bookings b
       set cash_reconciled_at = now()
     where b.id = any (v_touched)
       and round(coalesce(b.cash_collected_amount, b.total_price)::numeric * 100)
           - coalesce((select sum(case when t.stage = 1
                                       then round(i.sent_aed * 100) - round(i.received_aed * 100)
                                       else round(i.sent_aed * 100) end)
                         from public.cash_transfer_items i
                         join public.cash_transfers t on t.id = i.transfer_id
                        where i.booking_id = b.id), 0) <= 0;
  end if;

  return v_id;
end;
$$;

revoke all on function public.record_cash_transfer(smallint, uuid, numeric, numeric, date, text, numeric) from public, anon;
grant execute on function public.record_cash_transfer(smallint, uuid, numeric, numeric, date, text, numeric) to authenticated;

-- 6. set_cash_weekly_day — CEO or manager; never a team member's day off ─────
create or replace function public.set_cash_weekly_day(p_day smallint)
returns void
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_names text;
begin
  if not public.is_admin() then
    raise exception 'FORBIDDEN' using errcode = '42501';
  end if;
  if p_day is null or p_day < 0 or p_day > 6 then
    raise exception 'INVALID_DAY' using errcode = '22023';
  end if;
  select string_agg(split_part(btrim(full_name), ' ', 1), ', ' order by full_name)
    into v_names
    from public.inspector_profiles
   where status = 'active' and role = 'inspector' and day_off = p_day;
  if v_names is not null then
    raise exception 'DAY_OFF_CONFLICT: %', v_names using errcode = '22023';
  end if;
  insert into public.app_settings (key, value, updated_at, updated_by)
  values ('cash_weekly_day', to_jsonb(p_day), now(), auth.uid())
  on conflict (key) do update
    set value = excluded.value, updated_at = excluded.updated_at, updated_by = excluded.updated_by;
end;
$$;

revoke all on function public.set_cash_weekly_day(smallint) from public, anon;
grant execute on function public.set_cash_weekly_day(smallint) to authenticated;

-- 7. cash_custody_contacts — who receives the cash, by first name ───────────
-- Inspectors can only read their own profile (001), but "My cash" needs to say
-- who they hand over to. Returns just the active managers (stage-1 receivers)
-- and CEO-role admins (stage-2 receivers).
create or replace function public.cash_custody_contacts()
returns table (id uuid, name text, manager boolean, ceo boolean)
language sql
stable
security definer
set search_path = ''
as $$
  select p.id,
         split_part(btrim(p.full_name), ' ', 1),
         (p.role = 'inspector' and p.is_manager),
         (p.role = 'admin')
    from public.inspector_profiles p
   where auth.uid() is not null
     and p.status = 'active'
     and ((p.role = 'inspector' and p.is_manager) or p.role = 'admin')
   order by p.full_name;
$$;

revoke all on function public.cash_custody_contacts() from public, anon;
grant execute on function public.cash_custody_contacts() to authenticated;
