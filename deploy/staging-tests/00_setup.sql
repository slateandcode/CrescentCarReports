-- STAGING ONLY. Test harness + fixtures for migrations 042 / 043 / 050.
-- Never run against live: deploy scripts refuse the live ref; this file also checks it's not live data.
do $$ begin
  -- The seeded hand-test data (deploy/staging-seed, DEMO-*) doesn't count; live has 500+ real reports.
  if (select count(*) from public.inspection_reports where report_reference not like 'DEMO-%') > 100 then
    raise exception 'REFUSED: this database has real reports — staging tests must never run here';
  end if;
end $$;

create schema if not exists qa;
create table if not exists qa.results (id serial primary key, phase text, name text, ok boolean, detail text, at timestamptz default now());
create table if not exists qa.vars (k text primary key, v text);
grant usage on schema qa to authenticated;
grant select on qa.vars to authenticated;

-- Act as a signed-in user for the rest of the current (sub)transaction.
create or replace function qa.act_as(p uuid) returns void language plpgsql as $$
begin
  perform set_config('request.jwt.claims', json_build_object('sub', p, 'role', 'authenticated')::text, true);
  perform set_config('request.jwt.claim.sub', p::text, true);
  execute 'set local role authenticated';
end $$;

create or replace function qa.assert(p boolean, p_what text) returns void language plpgsql as $$
begin
  if p is distinct from true then raise exception 'ASSERT FAILED: %', p_what; end if;
end $$;

-- Run p_sql (as p_user, or as postgres when null) and record whether the outcome matched p_expect:
-- 'ok' = must succeed; anything else = a regex the error message must match.
create or replace function qa.try(p_phase text, p_name text, p_user uuid, p_sql text, p_expect text default 'ok') returns void language plpgsql as $$
declare v_err text;
begin
  begin
    if p_user is not null then perform qa.act_as(p_user); end if;
    execute p_sql;
    execute 'reset role';
  exception when others then
    v_err := sqlerrm;
  end;
  execute 'reset role';
  insert into qa.results (phase, name, ok, detail)
  values (p_phase, p_name,
          case when p_expect = 'ok' then v_err is null else coalesce(v_err ~ p_expect, false) end,
          coalesce(v_err, 'succeeded'));
end $$;

-- Reset the fixtures so every phase starts from the same state.
delete from public.alpha_invoice_items where invoice_id in (select id from public.alpha_invoices where invoice_number like 'QA-%');
delete from public.alpha_invoices where invoice_number like 'QA-%';
delete from public.alpha_invoice_items where report_id in (select id from public.inspection_reports where report_reference like 'QA-%');
delete from public.inspection_reports where report_reference like 'QA-%';
do $$ begin
  if to_regclass('public.cash_receipt_voids') is not null then
    delete from public.cash_receipt_voids where transfer->>'from_id' like '00000000-0000-4000-8000-0000000000%';
  end if;
end $$;
delete from public.cash_transfers where from_id::text like '00000000-0000-4000-8000-0000000000%';
delete from public.cash_transfer_items where booking_id like 'QA-%';
delete from public.bookings where id like 'QA-%' or customer_name like 'QA %';

-- Fixture people (fixed ids). auth.users rows are minimal test accounts.
insert into auth.users (id, email) values
  ('00000000-0000-4000-8000-0000000000c1', 'qa-ceo@staging.test'),
  ('00000000-0000-4000-8000-0000000000a1', 'qa-khalid@staging.test'),
  ('00000000-0000-4000-8000-0000000000b1', 'qa-insp1@staging.test'),
  ('00000000-0000-4000-8000-0000000000b2', 'qa-insp2@staging.test'),
  ('00000000-0000-4000-8000-0000000000d1', 'qa-trainee@staging.test')
on conflict (id) do nothing;

insert into public.inspector_profiles (id, full_name, email, role, status, is_manager) values
  ('00000000-0000-4000-8000-0000000000c1', 'QA CEO', 'qa-ceo@staging.test', 'admin', 'active', false),
  ('00000000-0000-4000-8000-0000000000a1', 'QA Khalid', 'qa-khalid@staging.test', 'inspector', 'active', true),
  ('00000000-0000-4000-8000-0000000000b1', 'QA Inspector One', 'qa-insp1@staging.test', 'inspector', 'active', false),
  ('00000000-0000-4000-8000-0000000000b2', 'QA Inspector Two', 'qa-insp2@staging.test', 'inspector', 'active', false),
  ('00000000-0000-4000-8000-0000000000d1', 'QA Trainee', 'qa-trainee@staging.test', 'inspector', 'active', false)
-- 99_tidy.sql suspends them after each run (out of the way of hand testing); a run re-activates them.
on conflict (id) do update set status = 'active';

insert into public.payroll_settings (inspector_id, effective_from, pay_role) values
  ('00000000-0000-4000-8000-0000000000d1', date_trunc('month', now() at time zone 'Asia/Dubai')::date, 'trainee')
on conflict (inspector_id, effective_from) do nothing;

-- Fixture bookings on a future day (2026-12-01).
insert into public.bookings (id, customer_name, customer_phone, emirate, distance_class, address, car_make, car_model, car_year,
  inspection_date, slot_time, package_id, package_name, package_price, total_price, payment_status, booking_status,
  payment_method, customer_source, assigned_inspector, hold_inspector, manual_booking, hold_expires_at, hold_created_at)
values
  -- Khalid's confirmed job 14:00–15:30.
  ('QA-CONFIRMED', 'QA Confirmed', '+971500000001', 'Dubai', 'normal', 'JVC', 'Toyota', 'Camry', '2022',
   '2026-12-01', '14:00', 'premium', 'Premium', 399, 399, 'paid', 'time_confirmed', 'online', 'direct',
   '00000000-0000-4000-8000-0000000000a1', null, true, null, null),
  -- A STAFF pending payment on Inspector One, 10:00 (no expiry, v591 style).
  ('QA-STAFFPEND', 'QA Staff Pending', '+971500000002', 'Dubai', 'normal', 'Marina', 'Nissan', 'Patrol', '2021',
   '2026-12-01', '10:00', 'premium', 'Premium', 399, 399, 'pending', 'pending_payment', 'online', 'direct',
   null, '00000000-0000-4000-8000-0000000000b1', true, null, now() - interval '3 hours'),
  -- A STAFF pending made by the OLD app (30-min expiry, still inside it) on Inspector One, 16:00.
  ('QA-STAFFOLD', 'QA Staff Old Hold', '+971500000006', 'Dubai', 'normal', 'Barsha', 'Honda', 'Accord', '2020',
   '2026-12-01', '16:00', 'standard', 'Standard', 299, 299, 'pending', 'pending_payment', 'online', 'direct',
   null, '00000000-0000-4000-8000-0000000000b1', true, now() + interval '25 minutes', now()),
  -- A WEBSITE self-serve checkout on Inspector Two, 12:00, inside its 30-min lock.
  ('QA-WEBPEND', 'QA Website Pending', '+971500000003', 'Dubai', 'normal', 'Business Bay', 'BMW', 'X5', '2023',
   '2026-12-01', '12:00', 'premium', 'Premium', 399, 399, 'pending', 'pending_payment', 'online', null,
   null, '00000000-0000-4000-8000-0000000000b2', false, now() + interval '25 minutes', now()),
  -- A paid booking (cancel_pending_payment must refuse it).
  ('QA-PAID', 'QA Paid', '+971500000004', 'Dubai', 'normal', 'Al Quoz', 'Kia', 'Sportage', '2020',
   '2026-12-03', '11:00', 'standard', 'Standard', 299, 299, 'paid', 'paid_new', 'online', 'direct',
   null, null, true, null, null),
  -- A staff pending whose time has passed (the sweep must cancel it even with no expiry).
  ('QA-STALE', 'QA Stale', '+971500000005', 'Dubai', 'normal', 'Deira', 'Ford', 'Edge', '2019',
   '2026-11-01', '11:00', 'standard', 'Standard', 299, 299, 'pending', 'pending_payment', 'online', 'direct',
   null, '00000000-0000-4000-8000-0000000000b1', true, null, now() - interval '20 days')
on conflict (id) do nothing;

-- Fixture completed reports: one Alpha, one Cash & Cars, one Crescent.
insert into public.inspection_reports (id, report_reference, public_id, package_type, vehicle_make, vehicle_model, status, report_brand, inspector_id, completed_at, inspection_date)
values
  ('00000000-0000-4000-8000-00000000aa01', 'QA-ALPHA-1', 'qa-alpha-1', 'premium', 'Lexus', 'RX', 'completed', 'alpha', '00000000-0000-4000-8000-0000000000a1', now(), '2026-11-10'),
  ('00000000-0000-4000-8000-00000000cc01', 'QA-CNC-1', 'qa-cnc-1', 'premium', 'Toyota', 'LC', 'completed', 'cashandcars', '00000000-0000-4000-8000-0000000000a1', now(), '2026-11-10'),
  ('00000000-0000-4000-8000-00000000cc02', 'QA-CNC-2', 'qa-cnc-2', 'premium', 'Nissan', 'GTR', 'completed', 'cashandcars', '00000000-0000-4000-8000-0000000000a1', now(), '2026-11-10'),
  ('00000000-0000-4000-8000-00000000c501', 'QA-CRES-1', 'qa-cres-1', 'standard', 'Kia', 'Rio', 'completed', 'crescent', '00000000-0000-4000-8000-0000000000b1', now(), '2026-11-10')
on conflict (id) do nothing;

select 'setup done' as status;
