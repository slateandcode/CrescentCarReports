-- 029 — Business → Payroll: salaries, commission per car, monthly adjustments
-- and who has been paid.
--
-- The money rule lives in the app (lib/payroll.ts), from the client's mockup:
--   commission     = eligible cars × commission_rate_aed (pay_role 'inspector' only)
--   gross          = base salary + commission + bonus − deduction
--   fuel recovery  = max(0, Alaan petrol − fuel credit)   (fuel_card_spend, 025)
--   net payable    = max(0, gross − fuel recovery)
--   staff cost     = gross + fuel credit                   (goes to P&L)
-- Eligible cars are completed inspection_reports where the person is the
-- PRIMARY inspector of the car (lib/same-car.ts groups duplicate reports).
-- Trainee and shadow reports never earn commission.
--
-- inspector_profiles.role is only admin | inspector, so trainee status is a
-- pay setting here (pay_role), and changes over time like the salary does.
--
-- Admins have full access. Inspectors can read their own rows ("My salary").

-- ── Pay settings, with history ──────────────────────────────────────────────
-- A change applies from effective_from's month onward; earlier months keep the
-- row that was effective then. The row for a month is the latest one with
-- effective_from <= that month. Saving twice in the same month overwrites that
-- month's row (unique below).
create table if not exists public.payroll_settings (
  id                   uuid primary key default gen_random_uuid(),
  inspector_id         uuid not null references public.inspector_profiles(id) on delete cascade,
  -- Always the first day of the month.
  effective_from       date not null check (extract(day from effective_from) = 1),
  base_salary_aed      numeric(10, 2) not null default 0 check (base_salary_aed >= 0),
  commission_rate_aed  numeric(10, 2) not null default 0 check (commission_rate_aed >= 0),
  pay_role             text not null default 'inspector' check (pay_role in ('inspector', 'trainee')),
  updated_by           uuid references public.inspector_profiles(id) on delete set null,
  updated_at           timestamptz not null default now(),
  unique (inspector_id, effective_from)
);

create index if not exists payroll_settings_effective_idx on public.payroll_settings (effective_from);

-- ── This month only: bonus / deduction (+ the reason printed on the payslip) ─
create table if not exists public.payroll_adjustments (
  id             uuid primary key default gen_random_uuid(),
  inspector_id   uuid not null references public.inspector_profiles(id) on delete cascade,
  month          date not null check (extract(day from month) = 1),
  bonus_aed      numeric(10, 2) not null default 0 check (bonus_aed >= 0),
  deduction_aed  numeric(10, 2) not null default 0 check (deduction_aed >= 0),
  reason         text check (reason is null or char_length(reason) <= 200),
  updated_by     uuid references public.inspector_profiles(id) on delete set null,
  updated_at     timestamptz not null default now(),
  unique (inspector_id, month)
);

create index if not exists payroll_adjustments_month_idx on public.payroll_adjustments (month);

-- ── Paid flag per (month, person) ───────────────────────────────────────────
-- Unique so a double-clicked "Mark paid" can't record the same payslip twice.
-- net_paid_aed is the net payable at the moment it was marked paid.
create table if not exists public.payroll_payments (
  id            uuid primary key default gen_random_uuid(),
  inspector_id  uuid not null references public.inspector_profiles(id) on delete cascade,
  month         date not null check (extract(day from month) = 1),
  net_paid_aed  numeric(10, 2) not null check (net_paid_aed >= 0),
  paid_at       timestamptz not null default now(),
  paid_by       uuid references public.inspector_profiles(id) on delete set null,
  unique (inspector_id, month)
);

create index if not exists payroll_payments_month_idx on public.payroll_payments (month);

create or replace function public.payroll_touch_updated_at()
returns trigger language plpgsql set search_path = '' as $$
begin
  new.updated_at := now();
  return new;
end $$;

drop trigger if exists trg_payroll_settings_updated on public.payroll_settings;
create trigger trg_payroll_settings_updated
  before update on public.payroll_settings
  for each row execute function public.payroll_touch_updated_at();

drop trigger if exists trg_payroll_adjustments_updated on public.payroll_adjustments;
create trigger trg_payroll_adjustments_updated
  before update on public.payroll_adjustments
  for each row execute function public.payroll_touch_updated_at();

-- ── RLS ─────────────────────────────────────────────────────────────────────
alter table public.payroll_settings enable row level security;
alter table public.payroll_adjustments enable row level security;
alter table public.payroll_payments enable row level security;

create policy "payroll_settings_admin_all" on public.payroll_settings
  for all to authenticated
  using ((select public.is_admin())) with check ((select public.is_admin()));
create policy "payroll_settings_select_own" on public.payroll_settings
  for select to authenticated
  using (inspector_id = (select auth.uid()));

create policy "payroll_adjustments_admin_all" on public.payroll_adjustments
  for all to authenticated
  using ((select public.is_admin())) with check ((select public.is_admin()));
create policy "payroll_adjustments_select_own" on public.payroll_adjustments
  for select to authenticated
  using (inspector_id = (select auth.uid()));

create policy "payroll_payments_admin_all" on public.payroll_payments
  for all to authenticated
  using ((select public.is_admin())) with check ((select public.is_admin()));
create policy "payroll_payments_select_own" on public.payroll_payments
  for select to authenticated
  using (inspector_id = (select auth.uid()));

revoke all on public.payroll_settings from anon;
revoke all on public.payroll_adjustments from anon;
revoke all on public.payroll_payments from anon;
