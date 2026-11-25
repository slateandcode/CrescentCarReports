-- 025 — Business → Operating costs: running-cost ledger, inspector car settings,
-- and Alaan (company card) petrol spend per inspector per month.
--
-- Admin-only throughout: running costs, car economics and card spend are owner
-- data. Every table is RLS-gated on public.is_admin().
--
-- Recurrence is expanded in the app (lib/operating-costs.ts), not stored per
-- month: a 'monthly' cost counts once in every month from cost_date's month up
-- to and including ends_on's month (or forever while ends_on is null); a
-- 'one_off' cost counts in its own month only.
--
-- Fuel credit = route km × the car's cost per km (tank_cost_aed ÷ range_km).
-- Route km per completed inspection are not recorded yet (Phase 2 inspector
-- flow), so the app shows the credit as "–" until they are.

create table if not exists public.operating_costs (
  id           uuid primary key default gen_random_uuid(),
  cost_date    date not null,
  category     text not null check (category in ('vehicle', 'tools', 'software', 'phone', 'insurance', 'admin', 'other')),
  description  text not null check (btrim(description) <> ''),
  amount_aed   numeric(10, 2) not null check (amount_aed > 0),
  recurrence   text not null default 'one_off' check (recurrence in ('one_off', 'monthly')),
  -- Stops a monthly cost: the month containing ends_on is the last one charged.
  ends_on      date,
  created_by   uuid references public.inspector_profiles(id) on delete set null,
  created_at   timestamptz not null default now(),
  constraint operating_costs_ends_on
    check (ends_on is null or (recurrence = 'monthly' and ends_on >= cost_date))
);

create index if not exists operating_costs_date_idx on public.operating_costs (cost_date desc);

-- One car per inspector: cost per km = tank_cost_aed ÷ range_km.
create table if not exists public.inspector_cars (
  inspector_id   uuid primary key references public.inspector_profiles(id) on delete cascade,
  car_label      text,
  tank_cost_aed  numeric(10, 2) check (tank_cost_aed is null or tank_cost_aed > 0),
  range_km       numeric(10, 1) check (range_km is null or range_km > 0),
  updated_at     timestamptz not null default now()
);

-- Petrol actually paid on each inspector's Alaan card, one figure per month.
create table if not exists public.fuel_card_spend (
  id            uuid primary key default gen_random_uuid(),
  inspector_id  uuid not null references public.inspector_profiles(id) on delete cascade,
  -- Always the first day of the month.
  month         date not null check (extract(day from month) = 1),
  amount_aed    numeric(10, 2) not null check (amount_aed >= 0),
  updated_at    timestamptz not null default now(),
  unique (inspector_id, month)
);

create index if not exists fuel_card_spend_month_idx on public.fuel_card_spend (month);

create or replace function public.operating_costs_touch_updated_at()
returns trigger language plpgsql set search_path = '' as $$
begin
  new.updated_at := now();
  return new;
end $$;

drop trigger if exists inspector_cars_touch on public.inspector_cars;
create trigger inspector_cars_touch before update on public.inspector_cars
  for each row execute function public.operating_costs_touch_updated_at();

drop trigger if exists fuel_card_spend_touch on public.fuel_card_spend;
create trigger fuel_card_spend_touch before update on public.fuel_card_spend
  for each row execute function public.operating_costs_touch_updated_at();

alter table public.operating_costs enable row level security;
alter table public.inspector_cars enable row level security;
alter table public.fuel_card_spend enable row level security;

create policy "operating_costs_admin_all" on public.operating_costs
  for all to authenticated
  using ((select public.is_admin())) with check ((select public.is_admin()));

create policy "inspector_cars_admin_all" on public.inspector_cars
  for all to authenticated
  using ((select public.is_admin())) with check ((select public.is_admin()));

create policy "fuel_card_spend_admin_all" on public.fuel_card_spend
  for all to authenticated
  using ((select public.is_admin())) with check ((select public.is_admin()));

revoke all on public.operating_costs, public.inspector_cars, public.fuel_card_spend from anon;
