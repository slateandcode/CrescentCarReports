-- ════════════════════════════════════════════════════════════════════════
-- 050 — Cash & Cars as a second B2B account, exactly like Alpha.
--
-- Decided 2026-10-31 ("Like Alpha"): Cash and Cars Auctions LLC jobs are
-- booked, dispatched (Khalid only, enforced in the app), timed (120 min) and
-- invoiced like Alpha Worldwide's. The account id is the report brand (041),
-- the booking source, the job type and the invoice kind (lib/b2b-accounts.ts).
--
--   1. alpha_invoices.kind may be 'cashandcars'.
--   2. bookings.customer_source may be 'cashandcars'.
--   3. booking_minutes(): Cash & Cars jobs last 120 min, like Alpha's — so the
--      website and dispatch never sell the last 30 min of one.
--   4. create_alpha_invoice gains a trailing p_kind ('alpha' default |
--      'cashandcars'): it checks report_brand = p_kind, writes kind = p_kind and
--      defaults the customer name per account. Same name, so the deployed app's
--      9-argument call keeps working unchanged (p_kind defaults to 'alpha').
--   5. create_customer_invoice refuses both B2B brands, not only Alpha.
--
-- SAFE FOR THE DEPLOYED APP: additive checks, same function names, the old
-- call shape still resolves. Live had 0 alpha_invoices and 0 B2B bookings on
-- 2026-11-11, so no existing row is affected. No backfill.
-- Re-runnable. ROLLBACK: deploy/rollback/050_down.sql (live definitions,
-- captured read-only before this was written).
-- ════════════════════════════════════════════════════════════════════════

begin;

-- 1. Invoice kinds.
alter table public.alpha_invoices drop constraint if exists alpha_invoices_kind_check;
alter table public.alpha_invoices
  add constraint alpha_invoices_kind_check check (kind in ('alpha', 'cashandcars', 'customer'));

-- 2. Booking sources (024's list + 'cashandcars'). The constraint name was verified on live.
alter table public.bookings drop constraint if exists bookings_customer_source_check;
alter table public.bookings
  add constraint bookings_customer_source_check
  check (customer_source in ('google', 'tiktok', 'meta', 'referral', 'alpha', 'cashandcars', 'direct', 'other'));

-- 3. Job length (same signature, so every caller — website included — picks it up).
create or replace function public.booking_minutes(p_source text)
returns integer
language sql
immutable
as $$
  select case when p_source in ('alpha', 'cashandcars') then 120 else 90 end;
$$;

-- 4. B2B invoice: one RPC for both accounts. Drop the 9-arg version first so a
--    9-arg call can't be ambiguous between the two.
drop function if exists public.create_alpha_invoice(text, text, date, date, date, text, text, numeric, uuid[]);

create or replace function public.create_alpha_invoice(
  p_invoice_number text,
  p_customer_name  text,
  p_period_from    date,
  p_period_to      date,
  p_issued_on      date,
  p_status         text,
  p_description    text,
  p_rate           numeric,
  p_report_ids     uuid[],
  p_kind           text default 'alpha'
)
returns uuid
language plpgsql
security definer
set search_path = public
as $$
declare
  v_id    uuid;
  v_count integer;
  v_valid integer;
  v_kind  text := coalesce(p_kind, 'alpha');
begin
  if not public.is_admin() then
    raise exception 'FORBIDDEN';
  end if;
  if v_kind not in ('alpha', 'cashandcars') then
    raise exception 'INVALID_KIND';
  end if;

  select count(distinct r) into v_count from unnest(p_report_ids) as r;
  if v_count = 0 or v_count <> coalesce(array_length(p_report_ids, 1), 0) then
    raise exception 'INVALID_REPORTS';
  end if;

  -- Every report must be a completed report of THIS account's brand.
  select count(*) into v_valid
    from public.inspection_reports
   where id = any (p_report_ids)
     and status = 'completed'
     and report_brand = v_kind;
  if v_valid <> v_count then
    raise exception 'INVALID_REPORTS';
  end if;

  insert into public.alpha_invoices (
    invoice_number, customer_name, kind, period_from, period_to, issued_on, status,
    description, rate_aed, total_aed, paid_at, created_by
  ) values (
    btrim(p_invoice_number),
    coalesce(nullif(btrim(p_customer_name), ''), case v_kind when 'cashandcars' then 'Cash and Cars Auctions LLC' else 'Alpha Worldwide' end),
    v_kind,
    p_period_from,
    p_period_to,
    coalesce(p_issued_on, (now() at time zone 'Asia/Dubai')::date),
    p_status,
    nullif(btrim(coalesce(p_description, '')), ''),
    p_rate,
    round(p_rate * v_count, 2),
    case when p_status = 'paid' then now() else null end,
    auth.uid()
  )
  returning id into v_id;

  insert into public.alpha_invoice_items (invoice_id, report_id, amount_aed)
  select v_id, r, p_rate from unnest(p_report_ids) as r;

  return v_id;
end;
$$;

revoke all on function public.create_alpha_invoice(text, text, date, date, date, text, text, numeric, uuid[], text) from public, anon;
grant execute on function public.create_alpha_invoice(text, text, date, date, date, text, text, numeric, uuid[], text) to authenticated, service_role;

-- 5. Customer (retail) invoice: never on a B2B report — those go on the account's invoice.
create or replace function public.create_customer_invoice(
  p_invoice_number text,
  p_customer_name  text,
  p_customer_phone text,
  p_issued_on      date,
  p_status         text,
  p_description    text,
  p_amount         numeric,
  p_report_id      uuid
)
returns uuid
language plpgsql
security definer
set search_path = public
as $$
declare
  v_id     uuid;
  v_report public.inspection_reports%rowtype;
  v_day    date;
begin
  if not public.is_admin() then
    raise exception 'FORBIDDEN';
  end if;

  if p_amount is null or p_amount <= 0 or p_amount > 100000 then
    raise exception 'INVALID_AMOUNT';
  end if;
  if nullif(btrim(coalesce(p_customer_name, '')), '') is null then
    raise exception 'INVALID_CUSTOMER';
  end if;

  select * into v_report from public.inspection_reports where id = p_report_id;
  if not found
     or v_report.status <> 'completed'
     or coalesce(v_report.report_brand, 'crescent') in ('alpha', 'cashandcars')
     or (to_jsonb(v_report) ->> 'report_role') is not distinct from 'training' then
    raise exception 'INVALID_REPORT';
  end if;

  v_day := coalesce(
    v_report.inspection_date,
    (v_report.completed_at at time zone 'Asia/Dubai')::date,
    p_issued_on,
    (now() at time zone 'Asia/Dubai')::date
  );

  insert into public.alpha_invoices (
    invoice_number, customer_name, customer_phone, kind, period_from, period_to,
    issued_on, status, description, rate_aed, total_aed, paid_at, created_by
  ) values (
    btrim(p_invoice_number),
    btrim(p_customer_name),
    nullif(btrim(coalesce(p_customer_phone, '')), ''),
    'customer',
    v_day,
    v_day,
    coalesce(p_issued_on, (now() at time zone 'Asia/Dubai')::date),
    p_status,
    nullif(btrim(coalesce(p_description, '')), ''),
    round(p_amount, 2),
    round(p_amount, 2),
    case when p_status = 'paid' then now() else null end,
    auth.uid()
  )
  returning id into v_id;

  insert into public.alpha_invoice_items (invoice_id, report_id, amount_aed)
  values (v_id, p_report_id, round(p_amount, 2));

  return v_id;
end;
$$;

commit;

notify pgrst, 'reload schema';
