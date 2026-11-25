-- ════════════════════════════════════════════════════════════════════════
-- 043 — Pending payment reserves nothing; First Paid Wins (v591).
--
-- The client's rule: a staff-created booking waiting for payment (card link,
-- deposit, bank transfer) does NOT hold the inspector's time. Two customers can
-- be waiting on the same capacity; whoever's payment commits first gets it
-- (commit_link_payment / confirm_bank_transfer already decide that under the
-- per-date lock). 032 instead gave every pending a 30-minute hard hold.
--
--   1. inspector_is_free: a pending payment blocks only when it's a WEBSITE
--      self-serve checkout (manual_booking = false) still inside its hold —
--      that checkout captures the card at once, so it keeps its ~30 min lock.
--      Staff pendings (manual_booking = true) never block. Otherwise 037's
--      body unchanged (trainee training-session overlap included), service
--      role only.
--   2. expire_stale_holds: also sweeps pendings with no expiry (staff pendings
--      under v591) once their start time has passed.
--   3. create_booking_v3(jsonb): one atomic insert of every field the app
--      sends (deposit, source attribution/detail, timing mode …) — v2 needed a
--      second, non-atomic UPDATE. Pending ⇒ no expiry, tentative inspector,
--      checked only against CONFIRMED work. CEO / Admin, or a booking
--      coordinator (042) who may not assign an inspector.
--   4. cancel_pending_payment(text): CEO / Admin, or the coordinator who
--      created it / is drawn on it. (Under RLS an inspector's cancel silently
--      matched 0 rows.)
--   5. move_booking_time locks BOTH dates (lower first — no deadlock) and, like
--      pay_link_choose_time, restamps hold_created_at on a pending payment (the
--      board's "time lost" notice is keyed on it).
--   6. hold_booking_capacity is obsolete (no caller): execute revoked, kept for rollback.
--   7. An index for the open-pending queries; a one-off backfill of staff
--      pendings to "no expiry" (live had 0 such rows on 2026-11-11).
--
-- DEPLOY WITH THE NEW APP CODE (BACKEND_CONNECTION_PLAN §F Phase 2): after
-- this, the OLD app's staff 30-min holds no longer block anyone. Live had 0
-- open pendings and 0 upcoming bookings on 2026-11-11. The website's calls
-- (booking_slot_availability, create_booking_hold, commit_link_payment,
-- pay_link_*) keep their exact signatures.
-- admin_create_booking_v2 is left untouched (the rollback path).
-- Re-runnable. ROLLBACK: deploy/rollback/043_down.sql.
-- ════════════════════════════════════════════════════════════════════════

begin;

-- 1. Who's free: staff pendings never block; a website checkout keeps its lock.
create or replace function public.inspector_is_free(p_inspector uuid, p_date date, p_start integer, p_dur integer, p_exclude text default null)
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
               and b.manual_booking = false
               and b.hold_expires_at > now())
          or (b.hold_inspector = p_inspector
               and b.assigned_inspector is null
               and b.booking_status in ('paid_new', 'time_confirmed'))
           )
       and public.slot_minutes(b.slot_time) < p_start + p_dur
       and p_start < public.slot_minutes(b.slot_time) + public.booking_minutes(b.customer_source)
  )
  and not exists (
    select 1
      from public.training_sessions s
      join public.bookings b on b.id = s.booking_id
     where s.trainee_id = p_inspector
       and s.cancelled_at is null
       and b.inspection_date = p_date
       and b.id is distinct from p_exclude
       and b.booking_status <> 'cancelled'
       and public.slot_minutes(b.slot_time) < p_start + p_dur
       and p_start < public.slot_minutes(b.slot_time) + public.booking_minutes(b.customer_source)
  );
$$;

revoke all on function public.inspector_is_free(uuid, date, integer, integer, text) from public, anon, authenticated;
grant execute on function public.inspector_is_free(uuid, date, integer, integer, text) to service_role;

-- 2. The sweep: a pending whose time has passed is cancelled, expiry or not.
create or replace function public.expire_stale_holds()
returns void
language sql
security definer
set search_path = public
as $$
  update public.bookings
     set booking_status = 'cancelled',
         payment_status = 'failed',
         cancelled_at   = now()
   where booking_status  = 'pending_payment'
     and payment_status  = 'pending'
     and (hold_expires_at is null or hold_expires_at < now())
     and (inspection_date + slot_time::time) < (now() at time zone 'Asia/Dubai');
$$;

revoke all on function public.expire_stale_holds() from public, anon, authenticated;
grant execute on function public.expire_stale_holds() to service_role;

-- 3. Create a booking in one statement (Finish booking / Manual booking).
create or replace function public.create_booking_v3(p jsonb)
returns public.bookings
language plpgsql
security definer
set search_path = public
as $$
declare
  v_date     date := (p->>'inspection_date')::date;
  v_slot     text := p->>'slot_time';
  v_source   text := nullif(p->>'customer_source', '');
  v_pending  boolean := coalesce((p->>'pending')::boolean, false);
  v_hold_ins uuid := nullif(p->>'hold_inspector', '')::uuid;
  v_assign   uuid := nullif(p->>'assigned_inspector', '')::uuid;
  v_total    integer := (p->>'total_price')::int;
  v_deposit  integer := nullif(p->>'deposit_aed', '')::int;
  v_admin    boolean := public.is_admin();
  v_distance text;
  v_row      public.bookings;
begin
  if not (v_admin or public.is_booking_coordinator()) then
    raise exception 'FORBIDDEN';
  end if;
  -- Only the CEO / Admin dispatch: a coordinator's booking is pending or left to dispatch.
  if v_assign is not null and not v_admin then
    raise exception 'FORBIDDEN';
  end if;
  if v_date is null or public.slot_minutes(v_slot) is null then
    raise exception 'BAD_TIME';
  end if;
  if (v_date + v_slot::time) <= (now() at time zone 'Asia/Dubai') then
    raise exception 'TIME_PASSED';
  end if;
  if v_total is null or v_total <= 0 then
    raise exception 'INVALID_AMOUNT';
  end if;
  if v_deposit is not null and (v_deposit <= 0 or v_deposit >= v_total) then
    raise exception 'INVALID_DEPOSIT';
  end if;
  v_distance := case when p->>'emirate' in ('Abu Dhabi', 'Ras Al Khaimah', 'Fujairah', 'Al Ain') then 'long' else 'normal' end;

  perform pg_advisory_xact_lock(hashtext('crescent_booking_' || v_date::text));
  perform public.expire_stale_holds();

  -- A pending payment reserves nothing, so it's checked against confirmed work only
  -- (inspector_is_free ignores other staff pendings — those become First Paid Wins).
  if v_pending and v_hold_ins is not null
     and not public.inspector_is_free(v_hold_ins, v_date, public.slot_minutes(v_slot), public.booking_minutes(v_source)) then
    raise exception 'CAPACITY_TAKEN';
  end if;
  if not v_pending and v_assign is not null
     and not public.inspector_is_free(v_assign, v_date, public.slot_minutes(v_slot), public.booking_minutes(v_source)) then
    raise exception 'CAPACITY_TAKEN';
  end if;

  insert into public.bookings (
    id, customer_name, customer_phone, customer_email,
    emirate, distance_class, address, location_lat, location_lng,
    car_make, car_model, car_year, vin, plate_number,
    inspection_date, slot_time,
    package_id, package_name, package_price, travel_fee, total_price, deposit_aed,
    payment_status, booking_status, payment_method,
    customer_source, source_attribution, source_detail,
    hold_expires_at, hold_inspector, hold_created_at, payment_link_sent_at,
    timing_mode, original_inspection_date, original_slot_time,
    assigned_inspector, assigned_at, assigned_by,
    admin_notes, additional_notes, manual_booking, walk_in, created_by, paid_at
  ) values (
    public.next_booking_reference(), p->>'customer_name', p->>'customer_phone', nullif(p->>'customer_email', ''),
    p->>'emirate', v_distance, p->>'address',
    nullif(p->>'location_lat', '')::double precision, nullif(p->>'location_lng', '')::double precision,
    p->>'car_make', p->>'car_model', p->>'car_year', nullif(p->>'vin', ''), nullif(p->>'plate_number', ''),
    v_date, v_slot,
    p->>'package_id', p->>'package_name', (p->>'package_price')::int, coalesce((p->>'travel_fee')::int, 0), v_total, v_deposit,
    case when v_pending then 'pending' else 'manual' end,
    case when v_pending then 'pending_payment' when v_assign is not null then 'time_confirmed' else 'paid_new' end,
    coalesce(nullif(p->>'payment_method', ''), 'online'),
    v_source, nullif(p->>'source_attribution', ''), nullif(p->>'source_detail', ''),
    null,
    case when v_pending then v_hold_ins end,
    case when v_pending then now() end,
    case when v_pending then now() end,
    nullif(p->>'timing_mode', ''), v_date, v_slot,
    case when v_pending then null else v_assign end,
    case when not v_pending and v_assign is not null then now() end,
    case when not v_pending and v_assign is not null then auth.uid() end,
    nullif(p->>'admin_notes', ''), nullif(p->>'additional_notes', ''), true, false, auth.uid(),
    case when v_pending then null else now() end
  )
  returning * into v_row;

  return v_row;
end;
$$;

revoke all on function public.create_booking_v3(jsonb) from public, anon;
grant execute on function public.create_booking_v3(jsonb) to authenticated, service_role;

-- 4. Cancel a pending payment (the app's Cancel on an Awaiting payment card).
create or replace function public.cancel_pending_payment(p_id text)
returns public.bookings
language plpgsql
security definer
set search_path = public
as $$
declare
  v_row public.bookings;
begin
  select * into v_row from public.bookings where id = p_id;
  if v_row.id is null then
    raise exception 'NOT_FOUND';
  end if;
  if not (
    public.is_admin()
    or coalesce(auth.role(), '') = 'service_role'
    or (public.is_booking_coordinator() and (v_row.created_by = auth.uid() or v_row.hold_inspector = auth.uid()))
  ) then
    raise exception 'FORBIDDEN';
  end if;

  update public.bookings
     set booking_status = 'cancelled',
         payment_status = 'failed',
         cancelled_at   = now()
   where id = p_id
     and booking_status = 'pending_payment'
     and paid_at is null
  returning * into v_row;
  if v_row.id is null then
    raise exception 'NOT_PENDING';
  end if;
  return v_row;
end;
$$;

revoke all on function public.cancel_pending_payment(text) from public, anon;
grant execute on function public.cancel_pending_payment(text) to authenticated, service_role;

-- 5a. Move (drag / Change time): both dates locked, lower first; a pending's placement restamped.
create or replace function public.move_booking_time(p_id text, p_date date, p_slot text, p_inspector uuid)
returns public.bookings
language plpgsql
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
  perform pg_advisory_xact_lock(hashtext('crescent_booking_' || least(p_date, v_row.inspection_date)::text));
  if greatest(p_date, v_row.inspection_date) <> least(p_date, v_row.inspection_date) then
    perform pg_advisory_xact_lock(hashtext('crescent_booking_' || greatest(p_date, v_row.inspection_date)::text));
  end if;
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
         assigned_inspector       = case when booking_status <> 'pending_payment' and assigned_inspector is not null then p_inspector else assigned_inspector end,
         hold_created_at          = case when booking_status = 'pending_payment' then now() else hold_created_at end
   where id = p_id
  returning * into v_row;
  return v_row;
end;
$$;

revoke all on function public.move_booking_time(text, date, text, uuid) from public, anon;
grant execute on function public.move_booking_time(text, date, text, uuid) to authenticated, service_role;

-- 5b. The customer picks another time on their payment page: same rules, placement restamped.
create or replace function public.pay_link_choose_time(p_id text, p_date date, p_slot text, p_flexible boolean default false)
returns public.bookings
language plpgsql
security definer
set search_path = public
as $$
declare
  v_row   public.bookings;
  v_ins   uuid;
  v_start integer;
  v_first integer;
begin
  select * into v_row from public.bookings where id = p_id;
  if v_row.id is null or v_row.paid_at is not null or v_row.booking_status <> 'pending_payment' then
    raise exception 'NOT_PAYABLE';
  end if;
  -- The website passes whatever date / quarter hour the request body holds, so
  -- only the window pay_link_alternatives offers is accepted: the booking's day
  -- or the next two, from the area's earliest start to 21:00, > 1 h from now.
  v_start := public.slot_minutes(p_slot);
  v_first := case when v_row.emirate in ('Sharjah', 'Ajman', 'Umm Al Quwain') then 570 else 600 end;
  if p_date is null or v_start is null
     or p_date < v_row.inspection_date or p_date > v_row.inspection_date + 2
     or v_start < v_first or v_start > 21 * 60
     or (p_date + make_interval(mins => v_start)) <= (now() at time zone 'Asia/Dubai') + interval '1 hour' then
    raise exception 'BAD_TIME';
  end if;
  perform pg_advisory_xact_lock(hashtext('crescent_booking_' || p_date::text));
  v_ins := public.free_inspector_for(p_date, v_start, public.booking_minutes(v_row.customer_source), v_row.id);
  if v_ins is null then
    raise exception 'CAPACITY_TAKEN';
  end if;
  update public.bookings
     set original_inspection_date = coalesce(original_inspection_date, inspection_date),
         original_slot_time       = coalesce(original_slot_time, slot_time),
         inspection_date          = p_date,
         slot_time                = p_slot,
         hold_inspector           = v_ins,
         hold_created_at          = now(),
         flexible_consent_at      = case when p_flexible then now() else flexible_consent_at end
   where id = p_id
     -- Re-checked under the row lock: a payment committed meanwhile (webhook)
     -- must not have its paid job moved to an unchecked time.
     and paid_at is null
     and booking_status = 'pending_payment'
  returning * into v_row;
  if v_row.id is null then
    raise exception 'NOT_PAYABLE';
  end if;
  return v_row;
end;
$$;

revoke all on function public.pay_link_choose_time(text, date, text, boolean) from public, anon, authenticated;
grant execute on function public.pay_link_choose_time(text, date, text, boolean) to service_role;

-- 6. Obsolete: nothing calls it in v591. Kept (rollback path), no longer callable by users.
revoke execute on function public.hold_booking_capacity(text, uuid, integer) from authenticated;

-- 7. The open-pending queries (board horizon, sweep, nav count).
create index if not exists bookings_pending_idx on public.bookings (inspection_date) where booking_status = 'pending_payment';

-- One-off: staff pendings still in the future become v591 pending payments (no expiry).
-- Website self-serve pendings are left alone — their Checkout session is still open.
update public.bookings
   set hold_expires_at = null
 where booking_status = 'pending_payment'
   and paid_at is null
   and manual_booking = true
   and hold_expires_at is not null
   and (inspection_date + slot_time::time) > (now() at time zone 'Asia/Dubai');

select public.expire_stale_holds();

commit;

notify pgrst, 'reload schema';
