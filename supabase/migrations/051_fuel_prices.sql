-- ════════════════════════════════════════════════════════════════════════
-- 051 — Fuel: the month's pump price × each car's average.
--
--   1. fuel_prices: the UAE Fuel Price Committee's price per litre for each
--      grade, one row per (month, grade). Published at the end of the month
--      before; the office types it in (Operating costs → Inspector fuel).
--      A month without a price uses the latest earlier month's (lib/fuel.ts).
--   2. inspector_cars.km_per_litre + fuel_grade: the car's real-world average
--      and the petrol it takes. With both (and a price), the fuel rate is
--        AED per km = that month's price for the grade ÷ km per litre
--      so the allowance follows the pump price month by month. Without them the
--      old rate stands (full-tank cost ÷ range, else AED 0.40).
--   3. A finalized costs month refuses price edits (MONTH_FINALIZED), like
--      Alaan spend (046). Bypass: set_config('app.allow_closed_write','on',true).
--
-- Who: everyone signed in reads prices (a payslip shows the rate); only the
-- office (is_admin: CEO + manager) writes them, as with car settings.
--
-- SAFE FOR THE DEPLOYED APP: a new table and two nullable columns; nothing
-- the current app reads changes. Needs 046 (month_is_closed,
-- closed_write_allowed). Re-runnable. ROLLBACK: deploy/rollback/051_down.sql.
-- ════════════════════════════════════════════════════════════════════════

begin;

-- 1. The month's pump prices.
create table if not exists public.fuel_prices (
  month          date not null check (extract(day from month) = 1),
  grade          text not null check (grade in ('super98', 'special95', 'eplus91', 'diesel')),
  aed_per_litre  numeric(6, 2) not null check (aed_per_litre > 0 and aed_per_litre < 50),
  updated_by     uuid references public.inspector_profiles(id) on delete set null,
  updated_at     timestamptz not null default now(),
  primary key (month, grade)
);

alter table public.fuel_prices enable row level security;

drop policy if exists "fuel_prices_read" on public.fuel_prices;
create policy "fuel_prices_read" on public.fuel_prices
  for select to authenticated using (true);

drop policy if exists "fuel_prices_admin_write" on public.fuel_prices;
create policy "fuel_prices_admin_write" on public.fuel_prices
  for all to authenticated
  using ((select public.is_admin())) with check ((select public.is_admin()));

revoke all on public.fuel_prices from anon;
grant select, insert, update, delete on public.fuel_prices to authenticated;

drop trigger if exists fuel_prices_touch on public.fuel_prices;
create trigger fuel_prices_touch before update on public.fuel_prices
  for each row execute function public.operating_costs_touch_updated_at();

-- 2. The car's average and grade.
alter table public.inspector_cars
  add column if not exists km_per_litre numeric(5, 2);
alter table public.inspector_cars
  add column if not exists fuel_grade text;
alter table public.inspector_cars drop constraint if exists inspector_cars_km_per_litre_check;
alter table public.inspector_cars
  add constraint inspector_cars_km_per_litre_check check (km_per_litre is null or (km_per_litre > 0 and km_per_litre <= 60));
alter table public.inspector_cars drop constraint if exists inspector_cars_fuel_grade_check;
alter table public.inspector_cars
  add constraint inspector_cars_fuel_grade_check check (fuel_grade is null or fuel_grade in ('super98', 'special95', 'eplus91', 'diesel'));

-- 3. A finalized month's prices stay as they were.
create or replace function public.guard_fuel_prices_month()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if public.closed_write_allowed() then
    return coalesce(new, old);
  end if;
  if (tg_op in ('UPDATE', 'DELETE') and public.month_is_closed('costs', old.month))
     or (tg_op in ('INSERT', 'UPDATE') and public.month_is_closed('costs', new.month)) then
    raise exception 'MONTH_FINALIZED';
  end if;
  return coalesce(new, old);
end;
$$;

revoke all on function public.guard_fuel_prices_month() from public, anon;

drop trigger if exists trg_fuel_prices_month on public.fuel_prices;
create trigger trg_fuel_prices_month
  before insert or update or delete on public.fuel_prices
  for each row execute function public.guard_fuel_prices_month();

commit;
notify pgrst, 'reload schema';
