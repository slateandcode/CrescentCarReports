-- ROLLBACK for migration 048. Hand-written: 048 only ADDS objects (no live definition is replaced),
-- so undoing it means dropping what it created. Run the whole file in one transaction.
-- Order when undoing several: 048 → 047 → 046 → 045 → 044 (newest first).
-- DATA NOTE: the payslip snapshots stored at "Mark paid" are dropped with the column.
begin;
drop trigger if exists trg_payroll_settings_paid on public.payroll_settings;
drop trigger if exists trg_payroll_adjustments_paid on public.payroll_adjustments;
drop function if exists public.payroll_paid_month_guard();
drop function if exists public.mark_payroll_paid_bulk(date, jsonb);
alter table public.payroll_payments drop column if exists snapshot;
commit;
notify pgrst, 'reload schema';
