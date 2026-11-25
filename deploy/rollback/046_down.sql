-- ROLLBACK for migration 046. Hand-written: 046 only ADDS objects (no live definition is replaced),
-- so undoing it means dropping what it created. Run the whole file in one transaction.
-- Order when undoing several: 048 → 047 → 046 → 045 → 044 (newest first).
-- DATA NOTE: deletes every finalized month and its frozen figures (and the finalize/reopen history).
-- Copy month_close / month_close_events out first if they matter. Undo 047 before this one.
begin;
drop trigger if exists trg_operating_costs_month on public.operating_costs;
drop trigger if exists trg_fuel_card_spend_month on public.fuel_card_spend;
drop trigger if exists trg_inspector_cars_month on public.inspector_cars;
drop trigger if exists trg_marketing_spend_month on public.marketing_spend;
drop function if exists public.guard_operating_costs_month();
drop function if exists public.guard_fuel_card_spend_month();
drop function if exists public.guard_inspector_cars_month();
drop function if exists public.guard_marketing_spend_month();
drop function if exists public.cost_charged_until(date);
drop function if exists public.closed_write_allowed();
drop function if exists public.finalize_month(text, date);
drop function if exists public.save_month_snapshot(text, date, jsonb, jsonb, smallint);
drop function if exists public.reopen_month(text, date);
drop function if exists public.months_closed_between(text, date, date);
drop function if exists public.month_is_closed(text, date);
drop table if exists public.month_close_private;
drop table if exists public.month_close_events;
drop table if exists public.month_close;
commit;
notify pgrst, 'reload schema';
