-- ════════════════════════════════════════════════════════════════════════
-- 048 — Payroll: a paid month stays as it was paid.
--
--   1. payroll_payments.snapshot: the payslip line at the moment of "Mark paid"
--      (base, rate, cars, commission, bonus/deduction, gross, Alaan, km, fuel
--      credit/recovery, meals, net). Payslips and My Salary read it for paid
--      months, so a late report, a leg edit or a new car rate can't silently
--      change a payslip that was already paid.
--   2. A guard on pay settings and on bonus/deduction: refused with PAID_MONTH
--      once that person's month is paid —
--        payroll_settings     a row applies from effective_from onward, so it's
--                             refused while any payment exists from that month on
--                             (a NEW rate effective from an unpaid month is fine);
--        payroll_adjustments  refused for a paid (person, month).
--      "Undo paid" (delete the payment) unlocks it again. A deliberate repair can
--      bypass with set_config('app.allow_paid_write', 'on', true).
--   3. mark_payroll_paid_bulk (CEO): "Mark all paid" in one transaction instead
--      of one request per person; already-paid people are skipped (idempotent).
--
-- SAFE FOR THE DEPLOYED APP: a new nullable column; the guard only refuses edits
-- to a month that has a payment. Live had 0 payroll_payments on 2026-11-11.
-- Re-runnable. ROLLBACK: deploy/rollback/048_down.sql.
-- ════════════════════════════════════════════════════════════════════════

begin;

-- 1. The payslip as paid.
alter table public.payroll_payments add column if not exists snapshot jsonb;

-- 2. Paid months are locked.
create or replace function public.payroll_paid_month_guard()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_paid boolean := false;
begin
  if coalesce(current_setting('app.allow_paid_write', true), '') = 'on' then
    return coalesce(new, old);
  end if;
  if tg_table_name = 'payroll_settings' then
    if tg_op in ('UPDATE', 'DELETE') then
      v_paid := exists (select 1 from public.payroll_payments p where p.inspector_id = old.inspector_id and p.month >= old.effective_from);
    end if;
    if not v_paid and tg_op in ('INSERT', 'UPDATE') then
      v_paid := exists (select 1 from public.payroll_payments p where p.inspector_id = new.inspector_id and p.month >= new.effective_from);
    end if;
  else  -- payroll_adjustments
    if tg_op in ('UPDATE', 'DELETE') then
      v_paid := exists (select 1 from public.payroll_payments p where p.inspector_id = old.inspector_id and p.month = old.month);
    end if;
    if not v_paid and tg_op in ('INSERT', 'UPDATE') then
      v_paid := exists (select 1 from public.payroll_payments p where p.inspector_id = new.inspector_id and p.month = new.month);
    end if;
  end if;
  if v_paid then
    raise exception 'PAID_MONTH';
  end if;
  return coalesce(new, old);
end;
$$;

drop trigger if exists trg_payroll_settings_paid on public.payroll_settings;
create trigger trg_payroll_settings_paid
  before insert or update or delete on public.payroll_settings
  for each row execute function public.payroll_paid_month_guard();

drop trigger if exists trg_payroll_adjustments_paid on public.payroll_adjustments;
create trigger trg_payroll_adjustments_paid
  before insert or update or delete on public.payroll_adjustments
  for each row execute function public.payroll_paid_month_guard();

-- 3. Mark all paid, atomically. p_rows: [{"inspector_id": uuid, "net_paid_aed": number, "snapshot": {...}}, …]
create or replace function public.mark_payroll_paid_bulk(p_month date, p_rows jsonb)
returns integer
language plpgsql
security definer
set search_path = public
as $$
declare
  v_month date := date_trunc('month', p_month)::date;
  v_n     integer;
begin
  if not public.is_ceo() then
    raise exception 'FORBIDDEN';
  end if;
  if p_month is null or jsonb_typeof(p_rows) <> 'array' then
    raise exception 'BAD_INPUT';
  end if;
  if exists (select 1 from jsonb_array_elements(p_rows) e
              where (e->>'inspector_id') is null or (e->>'net_paid_aed') is null or (e->>'net_paid_aed')::numeric < 0) then
    raise exception 'BAD_INPUT';
  end if;
  insert into public.payroll_payments (inspector_id, month, net_paid_aed, paid_by, snapshot)
  select (e->>'inspector_id')::uuid, v_month, round((e->>'net_paid_aed')::numeric, 2), auth.uid(), e->'snapshot'
    from jsonb_array_elements(p_rows) e
  on conflict (inspector_id, month) do nothing;
  get diagnostics v_n = row_count;
  return v_n;  -- how many were newly marked paid
end;
$$;

revoke all on function public.mark_payroll_paid_bulk(date, jsonb) from public, anon;
grant execute on function public.mark_payroll_paid_bulk(date, jsonb) to authenticated, service_role;

commit;

notify pgrst, 'reload schema';
