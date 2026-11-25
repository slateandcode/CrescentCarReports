-- 033 — Payment methods v456: bank transfer and deposit + balance, details the
--        customer gives after paying, and the payment-page RPCs the website uses.
--
-- Methods (bookings.payment_method):
--   online         card / Apple Pay / Google Pay on the booking link (Stripe).
--   deposit        the link takes a deposit (AED 50 / 100 / custom, less than the
--                  price); the balance is paid later on the SAME link, or in
--                  cash to the inspector (then it joins cash custody).
--   bank_transfer  30-minute hold, no card link — the booking ref is the
--                  transfer reference; an admin confirms "funds received".
--   cash           confirmed now (admin override), collected at the inspection.
--   invoice        confirmed now, billed later (Alpha / B2B).
-- Online, deposit and bank transfer hold capacity for 30 minutes (032).
--
-- NOT applied yet — review, then run after 032.

-- 1. Columns ───────────────────────────────────────────────────────────────
alter table public.bookings drop constraint if exists bookings_payment_method_check;
alter table public.bookings add constraint bookings_payment_method_check
  check (payment_method in ('online', 'cash', 'invoice', 'bank_transfer', 'deposit'));

alter table public.bookings
  -- Deposit bookings: what the link took up front (AED). Balance = total_price - deposit_aed.
  add column if not exists deposit_aed integer check (deposit_aed is null or deposit_aed > 0),
  add column if not exists balance_paid_at timestamptz,
  add column if not exists balance_method text check (balance_method in ('online', 'cash')),
  -- Cash actually taken on site (AED): the full price on a cash job, the balance
  -- on a deposit job. NULL on older rows → total_price.
  add column if not exists cash_collected_amount integer check (cash_collected_amount is null or cash_collected_amount >= 0),
  -- Bank transfer: who saw the funds arrive, and when.
  add column if not exists manual_payment_confirmed_at timestamptz,
  add column if not exists manual_payment_confirmed_by uuid references public.inspector_profiles(id) on delete set null,
  -- Given by the customer on the payment page after paying (v306 / v432).
  add column if not exists seller_phone text,
  add column if not exists location_url text,
  add column if not exists details_submitted_at timestamptz;

-- Where the customer came from, in the client's v456 list (Google Ads / Google
-- Organic / TikTok Ads / … / Referral / Direct / Alpha / Other). Stored the way
-- Marketing stores inquiries (023): the channel stays in customer_source, the
-- paid-vs-organic split goes here, so paid-ad ROAS keeps counting paid only.
alter table public.bookings
  add column if not exists source_attribution text check (source_attribution in ('paid', 'organic', 'unsure')),
  -- Referral: who referred them · Other: where exactly · Alpha / B2B: the account.
  add column if not exists source_detail text;

alter table public.bookings drop constraint if exists bookings_deposit_below_total;
alter table public.bookings add constraint bookings_deposit_below_total
  check (deposit_aed is null or deposit_aed < total_price);

-- 2. Bank transfer: "Confirm bank transfer received" (admin / manager) ──────
--    Only once the funds are visible. Marks it paid, then the same capacity
--    commit as a card payment (032 settle_paid_capacity).
create or replace function public.confirm_bank_transfer(p_id text)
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
  update public.bookings
     set payment_status              = 'paid',
         booking_status              = 'paid_new',
         paid_at                     = now(),
         manual_payment_confirmed_at = now(),
         manual_payment_confirmed_by = auth.uid()
   where id = p_id
     and payment_method = 'bank_transfer'
     and booking_status = 'pending_payment'
     and payment_status = 'pending'
  returning * into v_row;
  if v_row.id is null then
    raise exception 'NOT_PENDING';
  end if;
  return public.settle_paid_capacity(p_id);
end;
$$;

-- 3. Deposit balance paid online (website webhook, second payment on the link).
create or replace function public.confirm_balance_paid(p_id text, p_payment_intent text default null)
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
     set balance_paid_at = now(),
         balance_method  = 'online',
         stripe_payment_intent_id = coalesce(p_payment_intent, stripe_payment_intent_id)
   where id = p_id
     and payment_method = 'deposit'
     and paid_at is not null
     and balance_paid_at is null
     and booking_status <> 'cancelled'
  returning * into v_row;
  return v_row;
end;
$$;

-- 4. Deposit balance collected in cash by the inspector (My Jobs). The cash then
--    sits with them in Cash control like any cash job, for the balance amount.
create or replace function public.confirm_balance_cash(p_id text)
returns public.bookings
language plpgsql
volatile
security definer
set search_path = public
as $$
declare
  v_uid uuid := auth.uid();
  v_row public.bookings;
begin
  if v_uid is null then
    raise exception 'FORBIDDEN';
  end if;
  select * into v_row from public.bookings where id = p_id for update;
  if v_row.id is null then
    raise exception 'NOT_FOUND';
  end if;
  if not (public.is_admin() or v_row.assigned_inspector = v_uid) then
    raise exception 'FORBIDDEN';
  end if;
  if v_row.payment_method is distinct from 'deposit' or v_row.paid_at is null then
    raise exception 'NOT_A_DEPOSIT';
  end if;
  if v_row.balance_paid_at is not null then
    raise exception 'ALREADY_PAID';
  end if;
  if v_row.booking_status = 'cancelled' then
    raise exception 'CANCELLED';
  end if;
  if v_row.inspection_date > (now() at time zone 'Asia/Dubai')::date then
    raise exception 'NOT_YET';
  end if;
  update public.bookings
     set balance_paid_at       = now(),
         balance_method        = 'cash',
         cash_collected_at     = now(),
         cash_collected_by     = case when v_row.assigned_inspector = v_uid then v_uid else coalesce(v_row.assigned_inspector, v_uid) end,
         cash_collected_amount = v_row.total_price - coalesce(v_row.deposit_aed, 0)
   where id = p_id
  returning * into v_row;
  return v_row;
end;
$$;

-- confirm_cash_collected (026) on a full cash job also records the amount.
create or replace function public.stamp_cash_amount()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if new.cash_collected_at is not null and old.cash_collected_at is null and new.cash_collected_amount is null then
    new.cash_collected_amount := case when new.payment_method = 'deposit'
                                      then new.total_price - coalesce(new.deposit_aed, 0)
                                      else new.total_price end;
  end if;
  return new;
end;
$$;
drop trigger if exists trg_bookings_cash_amount on public.bookings;
create trigger trg_bookings_cash_amount
  before update of cash_collected_at on public.bookings
  for each row execute function public.stamp_cash_amount();

-- 5. Payment page (website, service role) ──────────────────────────────────
--    What the customer's link shows. Safe fields only — no inspector names
--    beyond first names, no internal notes.
create or replace function public.pay_link_state(p_id text)
returns jsonb
language plpgsql
volatile
security definer
set search_path = public
as $$
declare
  v_row   public.bookings;
  v_now   timestamp := (now() at time zone 'Asia/Dubai');
  v_state text;
  v_free  boolean;
begin
  perform public.expire_stale_holds();
  select * into v_row from public.bookings where id = p_id;
  if v_row.id is null then
    return jsonb_build_object('state', 'not_found');
  end if;

  if v_row.booking_status = 'cancelled' then
    v_state := 'cancelled';
  elsif v_row.paid_at is not null then
    v_state := case
      when v_row.payment_method = 'deposit' and v_row.balance_paid_at is null and v_row.details_submitted_at is not null then 'balance_due'
      when v_row.details_submitted_at is null then 'details_needed'
      else 'done'
    end;
  elsif v_row.payment_method not in ('online', 'deposit') then
    v_state := 'offline';           -- bank transfer / cash / invoice: nothing to pay here
  elsif v_row.hold_expires_at > now() then
    v_state := 'hold_active';       -- pay now, the time is reserved
  else
    -- Soft hold: no new hold. Is the time still free right now?
    v_free := public.free_inspector_for(v_row.inspection_date, public.slot_minutes(v_row.slot_time),
                public.booking_minutes(v_row.customer_source), v_row.id, v_row.hold_inspector) is not null;
    v_state := case when v_free then 'available_unreserved' else 'time_taken' end;
  end if;

  return jsonb_build_object(
    'state', v_state,
    'id', v_row.id,
    'customer_first_name', split_part(v_row.customer_name, ' ', 1),
    'package_name', v_row.package_name,
    'vehicle', trim(concat_ws(' ', v_row.car_year, v_row.car_make, v_row.car_model)),
    'inspection_date', v_row.inspection_date,
    'slot_time', v_row.slot_time,
    'original_inspection_date', v_row.original_inspection_date,
    'original_slot_time', v_row.original_slot_time,
    'area', split_part(v_row.address, ',', 1),
    'emirate', v_row.emirate,
    'total_aed', v_row.total_price,
    'deposit_aed', v_row.deposit_aed,
    'balance_aed', case when v_row.payment_method = 'deposit' then v_row.total_price - coalesce(v_row.deposit_aed, 0) end,
    'due_now_aed', case
       when v_row.paid_at is null and v_row.payment_method = 'deposit' then v_row.deposit_aed
       when v_row.paid_at is null then v_row.total_price
       when v_row.payment_method = 'deposit' and v_row.balance_paid_at is null then v_row.total_price - coalesce(v_row.deposit_aed, 0)
       else 0 end,
    'payment_method', v_row.payment_method,
    'hold_expires_at', v_row.hold_expires_at,
    'paid_at', v_row.paid_at,
    'balance_paid_at', v_row.balance_paid_at,
    'details_submitted_at', v_row.details_submitted_at,
    'seller_phone_hint', case when v_row.seller_phone is not null then right(regexp_replace(v_row.seller_phone, '\D', '', 'g'), 3) end,
    'pin_received', (v_row.location_url is not null or v_row.location_lat is not null),
    'now_dubai', v_now
  );
end;
$$;

-- Alternative start times on the booking's day (and the next two days) where
-- someone is free, nearest first — the payment page's "pick another time".
-- Overlap-only (the app's engine adds travel when it dispatches).
create or replace function public.pay_link_alternatives(p_id text, p_limit integer default 3)
returns table (inspection_date date, slot_time text)
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_row   public.bookings;
  v_now   timestamp := (now() at time zone 'Asia/Dubai');
  v_req   integer;
  v_dur   integer;
  v_first integer;
begin
  select * into v_row from public.bookings where id = p_id;
  if v_row.id is null then
    return;
  end if;
  v_req   := public.slot_minutes(v_row.slot_time);
  v_dur   := public.booking_minutes(v_row.customer_source);
  -- v456 earliest start: 9:30 in the north (Sharjah / Ajman / UAQ), 10:00 elsewhere.
  v_first := case when v_row.emirate in ('Sharjah', 'Ajman', 'Umm Al Quwain') then 570 else 600 end;

  return query
    with days as (
      select (v_row.inspection_date + d)::date as day, d as day_offset
        from generate_series(0, 2) as d
    ), grid as (
      select days.day, days.day_offset, m as start_min
        from days, generate_series(v_first, 21 * 60, 15) as m
    )
    select g.day, lpad((g.start_min / 60)::text, 2, '0') || ':' || lpad((g.start_min % 60)::text, 2, '0')
      from grid g
     where (g.day + make_interval(mins => g.start_min)) > v_now + interval '1 hour'
       and not (g.day = v_row.inspection_date and g.start_min = v_req)
       and public.free_inspector_for(g.day, g.start_min, v_dur, v_row.id) is not null
     order by g.day_offset * 1440 + abs(g.start_min - v_req), g.start_min desc
     limit greatest(1, least(coalesce(p_limit, 3), 6));
end;
$$;

-- The customer picks another time on the payment page (same booking, same
-- link). No new hold (v443) — payment commits the capacity. `p_flexible` = the
-- "I'm flexible" consent: Crescent may adjust the time.
create or replace function public.pay_link_choose_time(p_id text, p_date date, p_slot text, p_flexible boolean default false)
returns public.bookings
language plpgsql
volatile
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

-- After paying: the exact pin and the seller / showroom number (both required).
create or replace function public.pay_link_submit_details(
  p_id text, p_seller_phone text, p_location_url text, p_lat double precision, p_lng double precision, p_address text)
returns public.bookings
language plpgsql
volatile
security definer
set search_path = public
as $$
declare
  v_row public.bookings;
begin
  if coalesce(trim(p_seller_phone), '') = '' then
    raise exception 'SELLER_PHONE_REQUIRED';
  end if;
  if coalesce(trim(p_location_url), '') = '' and (p_lat is null or p_lng is null) and coalesce(trim(p_address), '') = '' then
    raise exception 'LOCATION_REQUIRED';
  end if;
  update public.bookings
     set seller_phone         = trim(p_seller_phone),
         location_url         = nullif(trim(p_location_url), ''),
         location_lat         = coalesce(p_lat, location_lat),
         location_lng         = coalesce(p_lng, location_lng),
         address              = coalesce(nullif(trim(p_address), ''), address),
         details_submitted_at = now()
   where id = p_id and paid_at is not null
  returning * into v_row;
  if v_row.id is null then
    raise exception 'NOT_PAID';
  end if;
  return v_row;
end;
$$;

-- Staff can record the same details for cash / bank / invoice bookings (or when
-- the customer never filled them in).
create or replace function public.admin_set_booking_details(p_id text, p_seller_phone text, p_location_url text)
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
  update public.bookings
     set seller_phone = nullif(trim(p_seller_phone), ''),
         location_url = nullif(trim(p_location_url), ''),
         details_submitted_at = coalesce(details_submitted_at, case when nullif(trim(p_seller_phone), '') is not null then now() end)
   where id = p_id
  returning * into v_row;
  return v_row;
end;
$$;

-- The payment page's commit (website webhook, BEFORE the card is captured —
-- the link checkout authorises with manual capture). Under the date lock: is
-- the time still free (the hold's inspector, or anyone)? Then mark it paid and
-- settle the capacity; otherwise leave it unpaid and queue the customer notice,
-- and the website cancels the authorisation so the card is never charged
-- ("first to pay wins", v443). Returns 'ok' | 'already_paid' | 'no_capacity' |
-- 'not_payable'.
create or replace function public.commit_link_payment(p_id text, p_payment_intent text default null)
returns text
language plpgsql
volatile
security definer
set search_path = public
as $$
declare
  v_row   public.bookings;
  v_date  date;
  v_start integer;
  v_dur   integer;
begin
  select * into v_row from public.bookings where id = p_id;
  if v_row.id is null then
    return 'not_payable';
  end if;
  v_date := v_row.inspection_date;
  perform pg_advisory_xact_lock(hashtext('crescent_booking_' || v_date::text));
  select * into v_row from public.bookings where id = p_id for update;
  -- Moved to another day between the two reads (pay_link_choose_time /
  -- move_booking_time lock only the NEW day): the capacity check below must run
  -- under that day's lock. The row lock now keeps the date from changing again.
  if v_row.inspection_date is distinct from v_date then
    perform pg_advisory_xact_lock(hashtext('crescent_booking_' || v_row.inspection_date::text));
  end if;
  if v_row.paid_at is not null then
    return 'already_paid';
  end if;
  if v_row.booking_status <> 'pending_payment' or (v_row.inspection_date + v_row.slot_time::time) <= (now() at time zone 'Asia/Dubai') then
    return 'not_payable';
  end if;

  v_start := public.slot_minutes(v_row.slot_time);
  v_dur   := public.booking_minutes(v_row.customer_source);
  if not (
       (v_row.hold_inspector is not null and public.inspector_is_free(v_row.hold_inspector, v_row.inspection_date, v_start, v_dur, v_row.id))
    or public.free_inspector_for(v_row.inspection_date, v_start, v_dur, v_row.id) is not null
  ) then
    insert into public.customer_notices (booking_id, kind, message)
    values (p_id, 'payment_prevented_no_capacity',
            'Hi ' || split_part(v_row.customer_name, ' ', 1) || ', the selected time is no longer available. Your card should not be charged. Please choose another available time.')
    on conflict do nothing;
    return 'no_capacity';
  end if;

  update public.bookings
     set payment_status           = 'paid',
         booking_status           = 'paid_new',
         stripe_payment_intent_id = coalesce(p_payment_intent, stripe_payment_intent_id),
         paid_at                  = now()
   where id = p_id;
  perform public.settle_paid_capacity(p_id);
  return 'ok';
end;
$$;

-- 6. Grants ────────────────────────────────────────────────────────────────
revoke all on function public.confirm_bank_transfer(text) from public, anon;
revoke all on function public.confirm_balance_paid(text, text) from public, anon, authenticated;
revoke all on function public.confirm_balance_cash(text) from public, anon;
revoke all on function public.pay_link_state(text) from public, anon, authenticated;
revoke all on function public.pay_link_alternatives(text, integer) from public, anon, authenticated;
revoke all on function public.pay_link_choose_time(text, date, text, boolean) from public, anon, authenticated;
revoke all on function public.pay_link_submit_details(text, text, text, double precision, double precision, text) from public, anon, authenticated;
revoke all on function public.admin_set_booking_details(text, text, text) from public, anon;
revoke all on function public.commit_link_payment(text, text) from public, anon, authenticated;

grant execute on function public.confirm_bank_transfer(text) to authenticated;
grant execute on function public.confirm_balance_paid(text, text) to service_role;
grant execute on function public.confirm_balance_cash(text) to authenticated;
grant execute on function public.pay_link_state(text) to service_role;
grant execute on function public.pay_link_alternatives(text, integer) to service_role;
grant execute on function public.pay_link_choose_time(text, date, text, boolean) to service_role;
grant execute on function public.pay_link_submit_details(text, text, text, double precision, double precision, text) to service_role;
grant execute on function public.admin_set_booking_details(text, text, text) to authenticated;
grant execute on function public.commit_link_payment(text, text) to service_role;
