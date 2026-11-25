-- 027 — Business → Alpha: B2B invoices for Alpha Worldwide.
--
-- Alpha jobs are COMPLETED inspection_reports with report_brand = 'alpha'
-- (migration 022). Reports carry no price, so each invoice stores the rate it
-- was billed at and every line stores its own amount.
--
-- Billing cycle (app-side, lib/alpha.ts): an invoice dated the 1st covers the
-- 15th → end of the previous month; one dated the 15th covers the 1st → 14th.
--
-- NO DOUBLE BILLING: alpha_invoice_items.report_id is UNIQUE, so a report can
-- sit on at most one invoice. Deleting a draft invoice cascades its items and
-- frees the reports again; a report on an invoice cannot be deleted (restrict).
--
-- Admin-only throughout (RLS on public.is_admin()); anon has no access.

create table if not exists public.alpha_invoices (
  id              uuid primary key default gen_random_uuid(),
  invoice_number  text not null unique check (btrim(invoice_number) <> ''),
  customer_name   text not null default 'Alpha Worldwide' check (btrim(customer_name) <> ''),
  period_from     date not null,
  period_to       date not null,
  issued_on       date not null default ((now() at time zone 'Asia/Dubai')::date),
  status          text not null default 'draft' check (status in ('draft', 'sent', 'paid')),
  description     text,
  rate_aed        numeric(10, 2) not null check (rate_aed > 0),
  total_aed       numeric(10, 2) not null default 0 check (total_aed >= 0),
  paid_at         timestamptz,
  created_by      uuid references public.inspector_profiles(id) on delete set null,
  created_at      timestamptz not null default now(),
  constraint alpha_invoices_period check (period_to >= period_from),
  constraint alpha_invoices_paid_at check (status = 'paid' or paid_at is null)
);

create index if not exists alpha_invoices_issued_idx on public.alpha_invoices (issued_on desc, created_at desc);

create table if not exists public.alpha_invoice_items (
  id          uuid primary key default gen_random_uuid(),
  invoice_id  uuid not null references public.alpha_invoices(id) on delete cascade,
  report_id   uuid not null unique references public.inspection_reports(id) on delete restrict,
  amount_aed  numeric(10, 2) not null check (amount_aed >= 0)
);

create index if not exists alpha_invoice_items_invoice_idx on public.alpha_invoice_items (invoice_id);

alter table public.alpha_invoices enable row level security;
alter table public.alpha_invoice_items enable row level security;

create policy "alpha_invoices_admin_all" on public.alpha_invoices
  for all to authenticated
  using ((select public.is_admin())) with check ((select public.is_admin()));

create policy "alpha_invoice_items_admin_all" on public.alpha_invoice_items
  for all to authenticated
  using ((select public.is_admin())) with check ((select public.is_admin()));

revoke all on public.alpha_invoices, public.alpha_invoice_items from anon;

-- ─── Atomic create: invoice + its lines in one transaction ────────────────
-- Any failure (a report already invoiced → unique_violation on report_id, a
-- duplicate invoice number, a report that is not a completed Alpha job) rolls
-- the whole invoice back, so a half-written invoice can never exist.
create or replace function public.create_alpha_invoice(
  p_invoice_number text,
  p_customer_name  text,
  p_period_from    date,
  p_period_to      date,
  p_issued_on      date,
  p_status         text,
  p_description    text,
  p_rate           numeric,
  p_report_ids     uuid[]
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
begin
  if not public.is_admin() then
    raise exception 'FORBIDDEN';
  end if;

  select count(distinct r) into v_count from unnest(p_report_ids) as r;
  if v_count = 0 or v_count <> coalesce(array_length(p_report_ids, 1), 0) then
    raise exception 'INVALID_REPORTS';
  end if;

  select count(*) into v_valid
    from public.inspection_reports
   where id = any (p_report_ids)
     and status = 'completed'
     and report_brand = 'alpha';
  if v_valid <> v_count then
    raise exception 'INVALID_REPORTS';
  end if;

  insert into public.alpha_invoices (
    invoice_number, customer_name, period_from, period_to, issued_on, status,
    description, rate_aed, total_aed, paid_at, created_by
  ) values (
    btrim(p_invoice_number),
    coalesce(nullif(btrim(p_customer_name), ''), 'Alpha Worldwide'),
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

revoke all on function public.create_alpha_invoice(text, text, date, date, date, text, text, numeric, uuid[]) from public, anon;
grant execute on function public.create_alpha_invoice(text, text, date, date, date, text, text, numeric, uuid[]) to authenticated, service_role;
