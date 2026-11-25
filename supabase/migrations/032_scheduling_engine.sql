-- 032 — Scheduling engine: flexible times, holds on an inspector, capacity commit
--        (client mockup v456; EXPANSION_PLAN decision D3).
--
-- What changes
--   * Bookings start at any quarter hour (09:30, 10:15 …), not just the five
--     fixed slots. The website still sends one of the five — they are valid
--     quarter hours, so its calls keep working unchanged.
--   * Capacity is PER INSPECTOR. The company-wide "one booking per slot" index
--     is dropped; instead every write that takes capacity checks the chosen
--     inspector is free, under a per-date advisory lock.
--   * A payment hold sits on ONE inspector (hold_inspector) for 30 minutes —
--     the "hard hold". After 30 minutes unpaid it becomes a "soft hold": it
--     no longer blocks anyone, but the link keeps working (the customer can
--     still pay if the time is still free when they do). It is swept to
--     cancelled only once the requested start time has passed.
--   * Payment no longer assigns Khalid. confirm_booking_paid keeps the hold
--     inspector when they are still free (a hard hold is permission to pay)
--     and assigns them; otherwise the job waits for automatic dispatch (the
--     app's engine, with travel) or lands in Dispatch review.
--
-- What blocks an inspector's time (the "occupies" rule, mockup L24705):
--   1. an active job assigned to them (paid → completed, or confirmed cash /
--      invoice);
--   2. their live hard hold (pending_payment, hold not yet expired);
--   3. a paid job not yet assigned whose provisional inspector they are.
-- Soft holds never block. Durations: Alpha 120 min, everything else 90.
--
-- NOT applied yet — review, then run after 031. The website keeps working:
-- booking_slot_availability / create_booking_hold / confirm_booking_paid /
-- cancel_pending_booking keep their signatures.

-- 1. Times: any quarter hour ─────────────────────────────────────────────────
alter table public.bookings drop constraint if exists bookings_slot_time_check;
alter table public.bookings add constraint bookings_slot_time_check
  check (slot_time ~ '^([01][0-9]|2[0-3]):(00|15|30|45)$');

alter table public.slot_blocks drop constraint if exists slot_blocks_slot_time_check;
alter table public.slot_blocks add constraint slot_blocks_slot_time_check
  check (slot_time ~ '^([01][0-9]|2[0-3]):(00|15|30|45)$');

-- Capacity is per inspector now (checked by the functions below).
drop index if exists public.bookings_active_slot_idx;

-- 2. New booking columns ─────────────────────────────────────────────────────
alter table public.bookings
  -- The inspector whose time a payment hold reserves (and, once paid, the
  -- provisional inspector until dispatch assigns someone).
  add column if not exists hold_inspector uuid references public.inspector_profiles(id) on delete set null,
  -- When the current 30-minute hard hold started (an extension restarts it).
  add column if not exists hold_created_at timestamptz,
  -- When the payment link was first sent (never reset — "link sent 2 h ago").
  add column if not exists payment_link_sent_at timestamptz,
  -- How the customer asked for the time (Quick Availability).
  add column if not exists timing_mode text check (timing_mode in ('exact', 'asap', 'window', 'any')),
  -- The customer's original request, kept when they move to an alternative time.
  add column if not exists original_inspection_date date,
  add column if not exists original_slot_time text,
  -- The customer ticked "I'm flexible" on the payment page.
  add column if not exists flexible_consent_at timestamptz,
  -- A paid / confirmed job automatic dispatch couldn't place (shown in Dispatch review).
  add column if not exists dispatch_review_reason text,
  -- Who assigned the inspector and when (assigned_by NULL = automatic dispatch).
  add column if not exists assigned_at timestamptz,
  add column if not exists assigned_by uuid references public.inspector_profiles(id) on delete set null;

create index if not exists bookings_hold_inspector_idx on public.bookings (hold_inspector) where hold_inspector is not null;
create index if not exists bookings_date_inspector_idx on public.bookings (inspection_date, assigned_inspector);

-- Inspectors see their own payment holds (My Jobs shows them as "don't travel"
-- follow-ups) — the hold has no assigned inspector, so the 006 policy hides it.
drop policy if exists bookings_select_hold_inspector on public.bookings;
create policy bookings_select_hold_inspector on public.bookings
  for select to authenticated
  using (hold_inspector = (select auth.uid()) and booking_status = 'pending_payment');

-- 3. Customer notices — ready-made WhatsApp messages staff must send ────────
create table if not exists public.customer_notices (
  id          uuid primary key default gen_random_uuid(),
  booking_id  text not null references public.bookings(id) on delete cascade,
  kind        text not null check (kind in (
                'original_time_lost',              -- a soft hold's time was taken by a paid booking
                'payment_prevented_no_capacity',   -- paid on an expired link, nobody free (refund / move)
                'simultaneous_payment_conflict',   -- two customers paid for the same capacity
                'recheck_no_capacity')),           -- a recheck found the time gone
  message     text not null,
  created_at  timestamptz not null default now(),
  handled_at  timestamptz,
  handled_by  uuid references public.inspector_profiles(id) on delete set null
);
create unique index if not exists customer_notices_open_idx on public.customer_notices (booking_id, kind) where handled_at is null;
create index if not exists customer_notices_created_idx on public.customer_notices (created_at desc);

alter table public.customer_notices enable row level security;
drop policy if exists customer_notices_admin_all on public.customer_notices;
create policy customer_notices_admin_all on public.customer_notices
  for all to authenticated
  using ((select public.is_admin())) with check ((select public.is_admin()));
revoke all on public.customer_notices from anon;

-- 3b. Automatic activity log (v414 "Recent automatic events"): what dispatch
-- and the hold engine did on their own — auto-assigned, sent to review, a soft
-- hold moved to another inspector (customer time kept) or displaced. Written by
-- the app (service role / admin); read on the Bookings page.
create table if not exists public.dispatch_events (
  id          uuid primary key default gen_random_uuid(),
  booking_id  text references public.bookings(id) on delete cascade,
  kind        text not null check (kind in ('auto_assigned', 'review', 'soft_hold_moved', 'soft_hold_displaced')),
  message     text not null,
  created_at  timestamptz not null default now()
);
create index if not exists dispatch_events_created_idx on public.dispatch_events (created_at desc);

alter table public.dispatch_events enable row level security;
drop policy if exists dispatch_events_admin_all on public.dispatch_events;
create policy dispatch_events_admin_all on public.dispatch_events
  for all to authenticated
  using ((select public.is_admin())) with check ((select public.is_admin()));
revoke all on public.dispatch_events from anon;

-- 4. Helpers ──────────────────────────────────────────────────────────────────
-- Minutes from midnight of a 'HH:MM' slot.
create or replace function public.slot_minutes(p_slot text)
returns integer
language sql
immutable
as $$
  select split_part(p_slot, ':', 1)::int * 60 + split_part(p_slot, ':', 2)::int;
$$;

-- On-site duration: Alpha 120 min, everything else 90.
create or replace function public.booking_minutes(p_source text)
returns integer
language sql
immutable
as $$
  select case when p_source = 'alpha' then 120 else 90 end;
$$;

-- Is the inspector free for [start, start + dur) on that date? Applies the
-- occupies rule above; p_exclude ignores one booking (the one being placed).
create or replace function public.inspector_is_free(
  p_inspector uuid, p_date date, p_start integer, p_dur integer, p_exclude text default null)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select not exists (
    select 1
      from public.bookings b
     where b.inspection_date = p_date
       and b.id is distinct from p_exclude
       and (
             (b.assigned_inspector = p_inspector
               and b.booking_status in ('paid_new', 'time_confirmed', 'inspection_in_progress', 'report_sent'))
          or (b.hold_inspector = p_inspector
               and b.booking_status = 'pending_payment'
               and b.hold_expires_at > now())
          or (b.hold_inspector = p_inspector
               and b.assigned_inspector is null
               and b.booking_status in ('paid_new', 'time_confirmed'))
           )
       and public.slot_minutes(b.slot_time) < p_start + p_dur
       and p_start < public.slot_minutes(b.slot_time) + public.booking_minutes(b.customer_source)
  );
$$;

-- Active inspectors who can take a job that day (not on their day off).
-- Ordered by fewest jobs already that day — the website's simple pick.
create or replace function public.free_inspector_for(
  p_date date, p_start integer, p_dur integer, p_exclude text default null, p_prefer uuid default null)
returns uuid
language sql
stable
security definer
set search_path = public
as $$
  select ip.id
    from public.inspector_profiles ip
   where ip.status = 'active'
     and ip.role = 'inspector'
     and (ip.day_off is null or ip.day_off <> extract(dow from p_date)::int)
     and public.inspector_is_free(ip.id, p_date, p_start, p_dur, p_exclude)
   order by (ip.id = p_prefer) desc nulls last,
            (select count(*) from public.bookings b
              where b.inspection_date = p_date
                and b.assigned_inspector = ip.id
                and b.booking_status in ('paid_new', 'time_confirmed', 'inspection_in_progress', 'report_sent')),
            ip.full_name
   limit 1;
$$;

-- 5. Hold expiry — holds turn SOFT after 30 min (nothing to write: they simply
--    stop blocking). A hold is only cancelled once its requested start has
--    passed unpaid ("expired unpaid"). Called by every RPC below.
create or replace function public.expire_stale_holds()
returns void
language sql
volatile
security definer
set search_path = public
as $$
  update public.bookings
     set booking_status = 'cancelled',
         payment_status = 'failed',
         cancelled_at   = now()
   where booking_status  = 'pending_payment'
     and payment_status  = 'pending'
     and hold_expires_at < now()
     and (inspection_date + slot_time::time) < (now() at time zone 'Asia/Dubai');
$$;

-- 6. Website availability (same signature) ───────────────────────────────────
--    One row per website slot. Available when the slot rules allow it AND at
--    least one inspector is free (per-inspector capacity). NOTE: the v456
--    earliest start (09:30 north / 10:00 Dubai) is NOT applied here — this
--    signature has no emirate, so a Dubai customer still sees 09:30 on the
--    website (pay_link_alternatives does apply it). Long-distance keeps its
--    09:30-only rule (the REQUESTING customer needs an inspector free through
--    the 11:45 travel buffer; an existing long job only occupies its own 90 min).
create or replace function public.booking_slot_availability(p_date date, p_distance text default 'normal')
returns table (slot_time text, available boolean, reason text)
language plpgsql
volatile
security definer
set search_path = public
as $$
declare
  v_slots     text[] := array['09:30','11:45','14:00','16:15','18:30'];
  v_slot      text;
  v_now_dubai timestamp := (now() at time zone 'Asia/Dubai');
  v_blocked   text[];
  v_available boolean;
  v_reason    text;
  v_dur       integer;
begin
  if p_distance not in ('normal','long') then
    raise exception 'INVALID_DISTANCE_CLASS';
  end if;

  perform public.expire_stale_holds();

  select coalesce(array_agg(sb.slot_time), '{}'::text[]) into v_blocked
    from public.slot_blocks sb
   where sb.block_date = p_date;

  foreach v_slot in array v_slots loop
    v_available := true;
    v_reason    := null;
    -- Long distance needs the inspector through the travel buffer too.
    v_dur := case when p_distance = 'long' then 225 else 90 end;

    if v_slot = any(v_blocked) then
      v_available := false; v_reason := 'blocked';
    elsif p_distance = 'long' and v_slot <> '09:30' then
      v_available := false; v_reason := 'long_distance_first_slot_only';
    elsif public.free_inspector_for(p_date, public.slot_minutes(v_slot), v_dur) is null then
      v_available := false; v_reason := 'booked';
    end if;

    if v_available and (p_date + v_slot::time) <= v_now_dubai + interval '1 hour' then
      v_available := false; v_reason := 'cutoff';
    end if;

    return query select v_slot, v_available, v_reason;
  end loop;
end;
$$;

-- 7. Website hold (same signature): the hold sits on the free inspector with
--    the lightest day. Raises SLOT_UNAVAILABLE when nobody is free.
create or replace function public.create_booking_hold(
  p_customer_name    text,
  p_customer_phone   text,
  p_customer_email   text,
  p_emirate          text,
  p_address          text,
  p_location_lat     double precision,
  p_location_lng     double precision,
  p_parking_type     text,
  p_additional_notes text,
  p_car_make         text,
  p_car_model        text,
  p_car_year         text,
  p_vin              text,
  p_plate_number     text,
  p_inspection_date  date,
  p_slot_time        text,
  p_package_id       text,
  p_package_name     text,
  p_package_price    integer,
  p_travel_fee       integer,
  p_total_price      integer
)
returns public.bookings
language plpgsql
volatile
security definer
set search_path = public
as $$
declare
  v_distance  text;
  v_ok        boolean;
  v_inspector uuid;
  v_row       public.bookings;
begin
  v_distance := case
    when p_emirate in ('Abu Dhabi','Ras Al Khaimah','Fujairah','Al Ain') then 'long'
    else 'normal'
  end;

  perform pg_advisory_xact_lock(hashtext('crescent_booking_' || p_inspection_date::text));

  select a.available into v_ok
    from public.booking_slot_availability(p_inspection_date, v_distance) a
   where a.slot_time = p_slot_time;
  if v_ok is distinct from true then
    raise exception 'SLOT_UNAVAILABLE';
  end if;

  v_inspector := public.free_inspector_for(p_inspection_date, public.slot_minutes(p_slot_time),
                   case when v_distance = 'long' then 225 else 90 end);
  if v_inspector is null then
    raise exception 'SLOT_UNAVAILABLE';
  end if;

  insert into public.bookings (
    id, customer_name, customer_phone, customer_email,
    emirate, distance_class, address, location_lat, location_lng,
    parking_type, additional_notes,
    car_make, car_model, car_year, vin, plate_number,
    inspection_date, slot_time,
    package_id, package_name, package_price, travel_fee, total_price,
    payment_status, booking_status, hold_expires_at,
    hold_inspector, hold_created_at, payment_link_sent_at, timing_mode
  ) values (
    public.next_booking_reference(), p_customer_name, p_customer_phone, nullif(p_customer_email, ''),
    p_emirate, v_distance, p_address, p_location_lat, p_location_lng,
    nullif(p_parking_type, ''), nullif(p_additional_notes, ''),
    p_car_make, p_car_model, p_car_year, nullif(p_vin, ''), nullif(p_plate_number, ''),
    p_inspection_date, p_slot_time,
    p_package_id, p_package_name, p_package_price, p_travel_fee, p_total_price,
    'pending', 'pending_payment', now() + interval '30 minutes',
    v_inspector, now(), now(), 'exact'
  )
  returning * into v_row;

  return v_row;
end;
$$;

-- 8. Settling a paid booking's capacity ────────────────────────────────────────
--    The capacity commit every payment path ends with (card, deposit, bank
--    transfer). Under the date lock: keep the hold inspector when they're still
--    free and assign them (a hard hold is permission to pay). A soft hold may
--    have lost its inspector: take any free inspector as the provisional one
--    and leave the final, travel-aware choice to automatic dispatch. Nobody
--    free → paid, but Dispatch review plus a customer notice.
create or replace function public.settle_paid_capacity(p_id text)
returns public.bookings
language plpgsql
volatile
security definer
set search_path = public
as $$
declare
  v_row       public.bookings;
  v_start     integer;
  v_dur       integer;
  v_inspector uuid;
begin
  select * into v_row from public.bookings where id = p_id;
  if v_row.id is null or v_row.assigned_inspector is not null then
    return v_row;
  end if;
  perform pg_advisory_xact_lock(hashtext('crescent_booking_' || v_row.inspection_date::text));

  v_start := public.slot_minutes(v_row.slot_time);
  v_dur   := public.booking_minutes(v_row.customer_source);

  if v_row.hold_inspector is not null
     and public.inspector_is_free(v_row.hold_inspector, v_row.inspection_date, v_start, v_dur, v_row.id) then
    update public.bookings
       set assigned_inspector = hold_inspector,
           assigned_at        = now(),
           assigned_by        = null,
           booking_status     = 'time_confirmed'
     where id = p_id
    returning * into v_row;
    return v_row;
  end if;

  v_inspector := public.free_inspector_for(v_row.inspection_date, v_start, v_dur, v_row.id);
  if v_inspector is not null then
    update public.bookings set hold_inspector = v_inspector where id = p_id returning * into v_row;
  else
    update public.bookings
       set dispatch_review_reason = 'Paid after the hold ran out and nobody is free at that time — call the customer to move it.'
     where id = p_id
    returning * into v_row;
    insert into public.customer_notices (booking_id, kind, message)
    values (p_id, 'payment_prevented_no_capacity',
            'Hi ' || split_part(v_row.customer_name, ' ', 1) || ', thank you for your payment for booking ' || v_row.id
            || '. Unfortunately the time you chose was taken before your payment came through. We will call you shortly to move your inspection to the nearest free time, or refund you in full.')
    on conflict do nothing;
  end if;
  return v_row;
end;
$$;

-- 9. Payment confirmation (same signature, idempotent): card / deposit via the
--    website's Stripe webhook. Then the capacity commit above.
create or replace function public.confirm_booking_paid(p_id text, p_payment_intent text default null)
returns public.bookings
language plpgsql
volatile
security definer
set search_path = public
as $$
declare
  v_row public.bookings;
begin
  update public.bookings
     set payment_status           = 'paid',
         booking_status           = 'paid_new',
         stripe_payment_intent_id = coalesce(p_payment_intent, stripe_payment_intent_id),
         paid_at                  = now()
   where id = p_id
     and booking_status = 'pending_payment'
     and payment_status = 'pending'
  returning * into v_row;

  if v_row.id is null then
    return null;
  end if;
  return public.settle_paid_capacity(p_id);
end;
$$;

-- 10. Admin booking (all methods) ──────────────────────────────────────────────
--    One call so the capacity check and the insert happen under the same lock.
--    p jsonb carries the booking fields plus:
--      hold_minutes  — online / deposit / bank transfer: a hard hold on
--                      p.hold_inspector for this long (30)
--      assign        — cash / invoice: assign p.assigned_inspector now
--    Raises CAPACITY_TAKEN when that inspector is no longer free.
create or replace function public.admin_create_booking_v2(p jsonb)
returns public.bookings
language plpgsql
volatile
security definer
set search_path = public
as $$
declare
  v_date      date := (p->>'inspection_date')::date;
  v_slot      text := p->>'slot_time';
  v_source    text := nullif(p->>'customer_source', '');
  v_hold_min  integer := coalesce((p->>'hold_minutes')::int, 0);
  v_hold_ins  uuid := nullif(p->>'hold_inspector', '')::uuid;
  v_assign    uuid := nullif(p->>'assigned_inspector', '')::uuid;
  v_distance  text;
  v_row       public.bookings;
begin
  if not public.is_admin() then
    raise exception 'FORBIDDEN';
  end if;
  v_distance := case
    when p->>'emirate' in ('Abu Dhabi','Ras Al Khaimah','Fujairah','Al Ain') then 'long'
    else 'normal'
  end;

  perform pg_advisory_xact_lock(hashtext('crescent_booking_' || v_date::text));
  perform public.expire_stale_holds();

  if v_hold_min > 0 and v_hold_ins is not null
     and not public.inspector_is_free(v_hold_ins, v_date, public.slot_minutes(v_slot), public.booking_minutes(v_source)) then
    raise exception 'CAPACITY_TAKEN';
  end if;
  if v_assign is not null
     and not public.inspector_is_free(v_assign, v_date, public.slot_minutes(v_slot), public.booking_minutes(v_source)) then
    raise exception 'CAPACITY_TAKEN';
  end if;

  insert into public.bookings (
    id, customer_name, customer_phone, customer_email,
    emirate, distance_class, address, location_lat, location_lng,
    car_make, car_model, car_year, vin, plate_number,
    inspection_date, slot_time,
    package_id, package_name, package_price, travel_fee, total_price,
    payment_status, booking_status, payment_method, customer_source,
    hold_expires_at, hold_inspector, hold_created_at, payment_link_sent_at,
    timing_mode, original_inspection_date, original_slot_time,
    assigned_inspector, assigned_at, assigned_by,
    admin_notes, additional_notes, manual_booking, created_by, paid_at
  ) values (
    public.next_booking_reference(), p->>'customer_name', p->>'customer_phone', nullif(p->>'customer_email', ''),
    p->>'emirate', v_distance, p->>'address',
    nullif(p->>'location_lat', '')::double precision, nullif(p->>'location_lng', '')::double precision,
    p->>'car_make', p->>'car_model', p->>'car_year', nullif(p->>'vin', ''), nullif(p->>'plate_number', ''),
    v_date, v_slot,
    p->>'package_id', p->>'package_name', (p->>'package_price')::int, coalesce((p->>'travel_fee')::int, 0), (p->>'total_price')::int,
    case when v_hold_min > 0 then 'pending' else 'manual' end,
    case when v_hold_min > 0 then 'pending_payment' when v_assign is not null then 'time_confirmed' else 'paid_new' end,
    coalesce(nullif(p->>'payment_method', ''), 'online'), v_source,
    case when v_hold_min > 0 then now() + make_interval(mins => v_hold_min) end,
    case when v_hold_min > 0 then v_hold_ins end,
    case when v_hold_min > 0 then now() end,
    case when v_hold_min > 0 then now() end,
    nullif(p->>'timing_mode', ''), v_date, v_slot,
    v_assign, case when v_assign is not null then now() end, case when v_assign is not null then auth.uid() end,
    nullif(p->>'admin_notes', ''), nullif(p->>'additional_notes', ''), true, auth.uid(),
    case when v_hold_min > 0 then null else now() end
  )
  returning * into v_row;

  return v_row;
end;
$$;

-- 10b. The 006 manual booking (same signature) — still called by the admin app
--     deployed before this release. It relied on bookings_active_slot_idx
--     (dropped above) to refuse a double booking, so it now runs the
--     per-inspector check under the same date lock: the chosen inspector must be
--     free, or — none chosen — someone must be, who becomes the provisional
--     inspector (occupies rule 3, then automatic dispatch). Same SLOT_UNAVAILABLE
--     error as before. The new app uses admin_create_booking_v2 instead.
create or replace function public.admin_create_booking(
  p_customer_name      text,
  p_customer_phone     text,
  p_customer_email     text,
  p_emirate            text,
  p_address            text,
  p_car_make           text,
  p_car_model          text,
  p_car_year           text,
  p_vin                text,
  p_plate_number       text,
  p_inspection_date    date,
  p_slot_time          text,
  p_package_id         text,
  p_package_name       text,
  p_package_price      integer,
  p_travel_fee         integer,
  p_total_price        integer,
  p_payment_status     text default 'manual',
  p_booking_status     text default 'paid_new',
  p_assigned_inspector uuid default null,
  p_admin_notes        text default null,
  p_additional_notes   text default null
)
returns public.bookings
language plpgsql
volatile
security definer
set search_path = public
as $$
declare
  v_distance text;
  v_start    integer;
  v_prov     uuid;
  v_row      public.bookings;
begin
  if not public.is_admin() then
    raise exception 'FORBIDDEN';
  end if;

  v_distance := case
    when p_emirate in ('Abu Dhabi','Ras Al Khaimah','Fujairah','Al Ain') then 'long'
    else 'normal'
  end;

  perform pg_advisory_xact_lock(hashtext('crescent_booking_' || p_inspection_date::text));
  perform public.expire_stale_holds();

  v_start := public.slot_minutes(p_slot_time);
  if p_assigned_inspector is not null then
    if not public.inspector_is_free(p_assigned_inspector, p_inspection_date, v_start, public.booking_minutes(null)) then
      raise exception 'SLOT_UNAVAILABLE';
    end if;
  else
    v_prov := public.free_inspector_for(p_inspection_date, v_start, public.booking_minutes(null));
    if v_prov is null then
      raise exception 'SLOT_UNAVAILABLE';
    end if;
  end if;

  insert into public.bookings (
    id, customer_name, customer_phone, customer_email,
    emirate, distance_class, address,
    car_make, car_model, car_year, vin, plate_number,
    inspection_date, slot_time,
    package_id, package_name, package_price, travel_fee, total_price,
    payment_status, booking_status,
    assigned_inspector, hold_inspector, assigned_at, assigned_by,
    admin_notes, additional_notes,
    manual_booking, created_by,
    paid_at
  ) values (
    public.next_booking_reference(), p_customer_name, p_customer_phone, nullif(p_customer_email, ''),
    p_emirate, v_distance, p_address,
    p_car_make, p_car_model, p_car_year, nullif(p_vin, ''), nullif(p_plate_number, ''),
    p_inspection_date, p_slot_time,
    p_package_id, p_package_name, p_package_price, p_travel_fee, p_total_price,
    p_payment_status, p_booking_status,
    p_assigned_inspector, coalesce(p_assigned_inspector, v_prov),
    case when p_assigned_inspector is not null then now() end,
    case when p_assigned_inspector is not null then auth.uid() end,
    nullif(p_admin_notes, ''), nullif(p_additional_notes, ''),
    true, auth.uid(),
    case when p_payment_status in ('paid','manual') then now() end
  )
  returning * into v_row;

  return v_row;
end;
$$;

-- 11. Assign (dispatch commit) ────────────────────────────────────────────────
--     Automatic dispatch and the admin's manual assign both go through here:
--     the inspector must still be free (no double booking, ever). Clears the
--     review flag. p_inspector NULL unassigns.
create or replace function public.commit_booking_assignment(p_id text, p_inspector uuid)
returns public.bookings
language plpgsql
volatile
security definer
set search_path = public
as $$
declare
  v_row public.bookings;
begin
  if not (public.is_admin() or coalesce(auth.role(), '') = 'service_role') then
    raise exception 'FORBIDDEN';
  end if;
  select * into v_row from public.bookings where id = p_id;
  if v_row.id is null then
    raise exception 'NOT_FOUND';
  end if;
  perform pg_advisory_xact_lock(hashtext('crescent_booking_' || v_row.inspection_date::text));

  if p_inspector is not null and not public.inspector_is_free(
       p_inspector, v_row.inspection_date, public.slot_minutes(v_row.slot_time),
       public.booking_minutes(v_row.customer_source), v_row.id) then
    raise exception 'CAPACITY_TAKEN';
  end if;

  update public.bookings
     set assigned_inspector     = p_inspector,
         hold_inspector         = coalesce(p_inspector, hold_inspector),
         assigned_at            = case when p_inspector is not null then now() end,
         assigned_by            = case when p_inspector is not null then auth.uid() end,
         dispatch_review_reason = case when p_inspector is not null then null else dispatch_review_reason end,
         booking_status         = case when p_inspector is not null and booking_status = 'paid_new' then 'time_confirmed' else booking_status end
   where id = p_id
  returning * into v_row;
  return v_row;
end;
$$;

-- 12. (Re)hold — the manager's "Extend hold by 30 mins" and the hold placed on a
--     new inspector. A fresh 30-minute hard hold, only if they're free.
create or replace function public.hold_booking_capacity(p_id text, p_inspector uuid, p_minutes integer default 30)
returns public.bookings
language plpgsql
volatile
security definer
set search_path = public
as $$
declare
  v_row public.bookings;
begin
  if not public.is_admin() then
    raise exception 'FORBIDDEN';
  end if;
  -- A hold on nobody would block nothing (inspector_is_free(NULL) is true).
  if p_inspector is null then
    raise exception 'NO_INSPECTOR';
  end if;
  select * into v_row from public.bookings where id = p_id;
  if v_row.id is null then
    raise exception 'NOT_FOUND';
  end if;
  if v_row.booking_status not in ('pending_payment', 'cancelled') or v_row.paid_at is not null then
    raise exception 'NOT_A_HOLD';
  end if;
  perform pg_advisory_xact_lock(hashtext('crescent_booking_' || v_row.inspection_date::text));
  if (v_row.inspection_date + v_row.slot_time::time) <= (now() at time zone 'Asia/Dubai') then
    raise exception 'TIME_PASSED';
  end if;
  if not public.inspector_is_free(p_inspector, v_row.inspection_date, public.slot_minutes(v_row.slot_time),
                                  public.booking_minutes(v_row.customer_source), v_row.id) then
    raise exception 'CAPACITY_TAKEN';
  end if;

  update public.bookings
     set booking_status  = 'pending_payment',
         payment_status  = 'pending',
         cancelled_at    = null,
         hold_inspector  = p_inspector,
         hold_created_at = now(),
         hold_expires_at = now() + make_interval(mins => greatest(5, least(coalesce(p_minutes, 30), 60))),
         payment_link_sent_at = coalesce(payment_link_sent_at, now())
   where id = p_id
     -- Re-checked here: the status test above ran before the date lock, and a
     -- payment committed meanwhile must never be flipped back to a hold.
     and paid_at is null
     and booking_status in ('pending_payment', 'cancelled')
  returning * into v_row;
  if v_row.id is null then
    raise exception 'NOT_A_HOLD';
  end if;
  return v_row;
end;
$$;

-- 13. Move a booking to another time (an alternative the customer accepted).
--     Keeps the same booking and link; the original request stays recorded.
create or replace function public.move_booking_time(p_id text, p_date date, p_slot text, p_inspector uuid)
returns public.bookings
language plpgsql
volatile
security definer
set search_path = public
as $$
declare
  v_row public.bookings;
begin
  if not (public.is_admin() or coalesce(auth.role(), '') = 'service_role') then
    raise exception 'FORBIDDEN';
  end if;
  select * into v_row from public.bookings where id = p_id;
  if v_row.id is null then
    raise exception 'NOT_FOUND';
  end if;
  perform pg_advisory_xact_lock(hashtext('crescent_booking_' || p_date::text));
  if p_inspector is not null and not public.inspector_is_free(
       p_inspector, p_date, public.slot_minutes(p_slot), public.booking_minutes(v_row.customer_source), v_row.id) then
    raise exception 'CAPACITY_TAKEN';
  end if;

  update public.bookings
     set original_inspection_date = coalesce(original_inspection_date, inspection_date),
         original_slot_time       = coalesce(original_slot_time, slot_time),
         inspection_date          = p_date,
         slot_time                = p_slot,
         -- The booking occupies only the capacity checked above: a hold's (or a
         -- paid, not-yet-assigned job's provisional) inspector becomes p_inspector;
         -- NULL leaves it to dispatch instead of keeping an unchecked old one.
         hold_inspector           = p_inspector,
         assigned_inspector       = case when booking_status <> 'pending_payment' and assigned_inspector is not null then p_inspector else assigned_inspector end
   where id = p_id
  returning * into v_row;
  return v_row;
end;
$$;

-- 14. Grants ──────────────────────────────────────────────────────────────────
revoke all on function public.slot_minutes(text) from public, anon;
revoke all on function public.booking_minutes(text) from public, anon;
-- authenticated too: Supabase's default privileges grant it EXECUTE on every new
-- public function (see 006), and these two are service-role / internal only.
revoke all on function public.inspector_is_free(uuid, date, integer, integer, text) from public, anon, authenticated;
revoke all on function public.free_inspector_for(date, integer, integer, text, uuid) from public, anon, authenticated;
revoke all on function public.admin_create_booking_v2(jsonb) from public, anon;
revoke all on function public.commit_booking_assignment(text, uuid) from public, anon;
revoke all on function public.hold_booking_capacity(text, uuid, integer) from public, anon;
revoke all on function public.move_booking_time(text, date, text, uuid) from public, anon;
revoke all on function public.settle_paid_capacity(text) from public, anon, authenticated;

grant execute on function public.slot_minutes(text) to authenticated, service_role;
grant execute on function public.booking_minutes(text) to authenticated, service_role;
grant execute on function public.inspector_is_free(uuid, date, integer, integer, text) to service_role;
grant execute on function public.free_inspector_for(date, integer, integer, text, uuid) to service_role;
grant execute on function public.admin_create_booking_v2(jsonb) to authenticated, service_role;
grant execute on function public.commit_booking_assignment(text, uuid) to authenticated, service_role;
grant execute on function public.hold_booking_capacity(text, uuid, integer) to authenticated;
grant execute on function public.move_booking_time(text, date, text, uuid) to authenticated, service_role;
grant execute on function public.settle_paid_capacity(text) to service_role;

-- Re-apply the 006 grants for the replaced website functions (CREATE OR
-- REPLACE keeps them, but a fresh apply should be self-contained).
revoke all on function public.expire_stale_holds() from public, anon, authenticated;
grant execute on function public.expire_stale_holds() to service_role;
revoke all on function public.booking_slot_availability(date, text) from public, anon;
grant execute on function public.booking_slot_availability(date, text) to service_role, authenticated;
revoke all on function public.confirm_booking_paid(text, text) from public, anon, authenticated;
grant execute on function public.confirm_booking_paid(text, text) to service_role;
revoke all on function public.create_booking_hold(text,text,text,text,text,double precision,double precision,text,text,text,text,text,text,text,date,text,text,text,integer,integer,integer) from public, anon, authenticated;
grant execute on function public.create_booking_hold(text,text,text,text,text,double precision,double precision,text,text,text,text,text,text,text,date,text,text,text,integer,integer,integer) to service_role;
