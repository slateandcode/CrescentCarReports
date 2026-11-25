-- ROLLBACK for migration 051. Hand-written: 051 only ADDS objects, so undoing it drops them.
-- Run the whole file in one transaction. Order when undoing several: newest first (051 before 048 …).
-- DATA NOTE: the typed-in fuel prices and each car's km per litre / grade are dropped.
begin;
drop trigger if exists trg_fuel_prices_month on public.fuel_prices;
drop function if exists public.guard_fuel_prices_month();
drop table if exists public.fuel_prices;
alter table public.inspector_cars drop constraint if exists inspector_cars_fuel_grade_check;
alter table public.inspector_cars drop constraint if exists inspector_cars_km_per_litre_check;
alter table public.inspector_cars drop column if exists fuel_grade;
alter table public.inspector_cars drop column if exists km_per_litre;
commit;
notify pgrst, 'reload schema';
