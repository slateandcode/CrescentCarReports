-- ════════════════════════════════════════════════════════════════════════
-- 056 — B2B accounts: a price list per client, and what each inspection is
--       billed as (client update, Dec 2026).
--
--   1. b2b_prices: one price per client, location and type of car. A location
--      without a row uses the app's default (AED 399 for a regular car; a
--      supercar price has to be typed).
--   2. b2b_inspections: what the B2B page holds for one inspection until it is
--      invoiced: the car as written on the invoice, the location, the type of
--      car, and a hand-typed price. The report itself is never changed.
--   3. alpha_invoice_items gains vehicle, location and car_type: each line's own
--      copy, so an issued invoice never changes. Older lines stay null and keep
--      reading the report.
--   4. create_b2b_invoice(): one invoice whose lines each have their own price,
--      in one transaction. create_alpha_invoice stays for the deployed app.
--
--   Who: CEO, admin and manager (is_admin), as for the invoices themselves.
--
-- SAFE FOR THE DEPLOYED APP: adds tables, nullable columns and a new function;
-- nothing that exists is changed. Re-runnable.
-- ROLLBACK: deploy/rollback/056_down.sql (deletes the price lists).
-- ════════════════════════════════════════════════════════════════════════

begin;

create table if not exists public.b2b_prices (
  account    text not null check (account in ('alpha', 'cashandcars')),
  location   text not null check (char_length(btrim(location)) between 1 and 60),
  car_type   text not null check (car_type in ('regular', 'super')),
  price_aed  numeric(10, 2) not null check (price_aed > 0 and price_aed <= 100000),
  updated_at timestamptz not null default now(),
  updated_by uuid references public.inspector_profiles(id) on delete set null,
  primary key (account, location, car_type)
);

create table if not exists public.b2b_inspections (
  report_id  uuid primary key references public.inspection_reports(id) on delete cascade,
  vehicle    text check (char_length(btrim(vehicle)) between 1 and 160),
  location   text check (char_length(btrim(location)) between 1 and 60),
  car_type   text check (car_type in ('regular', 'super')),
  price_aed  numeric(10, 2) check (price_aed > 0 and price_aed <= 100000),
  updated_at timestamptz not null default now(),
  updated_by uuid references public.inspector_profiles(id) on delete set null
);

alter table public.b2b_prices enable row level security;
alter table public.b2b_inspections enable row level security;

drop policy if exists b2b_prices_admin on public.b2b_prices;
create policy b2b_prices_admin on public.b2b_prices
  for all to authenticated
  using ((select public.is_admin())) with check ((select public.is_admin()));

drop policy if exists b2b_inspections_admin on public.b2b_inspections;
create policy b2b_inspections_admin on public.b2b_inspections
  for all to authenticated
  using ((select public.is_admin())) with check ((select public.is_admin()));

revoke all on public.b2b_prices, public.b2b_inspections from anon, authenticated;
grant select, insert, update, delete on public.b2b_prices, public.b2b_inspections to authenticated;
grant all on public.b2b_prices, public.b2b_inspections to service_role;

alter table public.alpha_invoice_items
  add column if not exists vehicle  text,
  add column if not exists location text,
  add column if not exists car_type text;
alter table public.alpha_invoice_items drop constraint if exists alpha_invoice_items_car_type_check;
alter table public.alpha_invoice_items
  add constraint alpha_invoice_items_car_type_check check (car_type in ('regular', 'super'));

-- p_items: [{"report_id": uuid, "amount": 399, "vehicle": "…", "location": "…", "car_type": "regular"}, …]
create or replace function public.create_b2b_invoice(
  p_kind           text,
  p_invoice_number text,
  p_customer_name  text,
  p_period_from    date,
  p_period_to      date,
  p_issued_on      date,
  p_items          jsonb
)
returns uuid
language plpgsql
volatile
security definer
set search_path = public
as $$
declare
  v_id    uuid;
  v_count integer;
  v_valid integer;
  v_total numeric(10, 2);
begin
  if not public.is_admin() then
    raise exception 'FORBIDDEN';
  end if;
  if p_kind is null or p_kind not in ('alpha', 'cashandcars') then
    raise exception 'INVALID_KIND';
  end if;
  if p_items is null or jsonb_typeof(p_items) <> 'array' or jsonb_array_length(p_items) not between 1 and 1000 then
    raise exception 'INVALID_REPORTS';
  end if;

  select count(distinct i.report_id), sum(round(i.amount, 2))
    into v_count, v_total
    from jsonb_to_recordset(p_items) as i(report_id uuid, amount numeric)
   where i.amount > 0 and i.amount <= 100000;
  if v_count <> jsonb_array_length(p_items) then
    raise exception 'INVALID_REPORTS';
  end if;

  -- Every report must be a completed report of THIS account's brand.
  select count(*) into v_valid
    from public.inspection_reports r
   where r.id in (select i.report_id from jsonb_to_recordset(p_items) as i(report_id uuid))
     and r.status = 'completed'
     and r.report_brand = p_kind;
  if v_valid <> v_count then
    raise exception 'INVALID_REPORTS';
  end if;

  -- rate_aed is the average here: every line has its own price.
  insert into public.alpha_invoices (
    invoice_number, customer_name, kind, period_from, period_to, issued_on,
    status, rate_aed, total_aed, created_by
  ) values (
    btrim(p_invoice_number), btrim(p_customer_name), p_kind, p_period_from, p_period_to,
    coalesce(p_issued_on, (now() at time zone 'Asia/Dubai')::date),
    'draft', round(v_total / v_count, 2), v_total, auth.uid()
  )
  returning id into v_id;

  -- report_id is unique: a car invoiced meanwhile fails the whole invoice.
  insert into public.alpha_invoice_items (invoice_id, report_id, amount_aed, vehicle, location, car_type)
  select v_id, i.report_id, round(i.amount, 2), nullif(btrim(i.vehicle), ''), nullif(btrim(i.location), ''), i.car_type
    from jsonb_to_recordset(p_items) as i(report_id uuid, amount numeric, vehicle text, location text, car_type text);

  return v_id;
end;
$$;

revoke all on function public.create_b2b_invoice(text, text, text, date, date, date, jsonb) from public, anon;
grant execute on function public.create_b2b_invoice(text, text, text, date, date, date, jsonb) to authenticated, service_role;

commit;
notify pgrst, 'reload schema';
