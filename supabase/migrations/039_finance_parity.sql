-- 039 — Finance parity: single customer-report invoices.
--
-- The client's invoice dialog has a "Manual report / inspection" option: pick
-- one completed customer report (not Alpha) and bill it to that customer at its
-- price. Those invoices live in the same table as the Alpha batches (027), so
-- they share the numbering and — through alpha_invoice_items.report_id UNIQUE —
-- the rule that a report sits on at most one invoice. They are marked
-- kind = 'customer' so the Alpha figures (outstanding, paid, billable) leave
-- them out; every existing row is an Alpha batch (kind 'alpha').
--
-- create_alpha_invoice (027) still accepts Alpha reports only; customer
-- invoices go through create_customer_invoice below. Both are admin-only.
--
-- Idempotent: safe to run more than once. The app hides the customer option
-- until this migration is applied (lib/alpha.ts customerInvoicesSupported).

alter table public.alpha_invoices
  add column if not exists kind text not null default 'alpha';

alter table public.alpha_invoices
  add column if not exists customer_phone text;

do $$
begin
  if not exists (select 1 from pg_constraint where conname = 'alpha_invoices_kind_check') then
    alter table public.alpha_invoices
      add constraint alpha_invoices_kind_check check (kind in ('alpha', 'customer'));
  end if;
  if not exists (select 1 from pg_constraint where conname = 'alpha_invoices_customer_phone_check') then
    alter table public.alpha_invoices
      add constraint alpha_invoices_customer_phone_check check (customer_phone is null or char_length(customer_phone) <= 40);
  end if;
end;
$$;

-- ─── Atomic create: one customer report on one invoice ────────────────────
-- The report must be completed and not Alpha (report_brand), and not a
-- trainee's shadow report (report_role, migration 037 — read through to_jsonb
-- so this also runs where 037 isn't applied). A report already invoiced fails
-- on the UNIQUE report_id (23505) and nothing is written. Whether its booking
-- is paid is checked by the app just before (lib/alpha.ts getCustomerJob).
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
volatile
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
     or coalesce(v_report.report_brand, 'crescent') = 'alpha'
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

revoke all on function public.create_customer_invoice(text, text, text, date, text, text, numeric, uuid) from public, anon;
grant execute on function public.create_customer_invoice(text, text, text, date, text, text, numeric, uuid) to authenticated, service_role;
