-- 031 — Manager role + inspector home bases (client mockup v456).
--
-- Roles in v456: CEO (Ronit), Admin/Trainer (Khalid), Inspector, Trainee.
--   * CEO      = role 'admin' (and the developer, 030). Everything.
--   * Manager  = an INSPECTOR with is_manager = true (Khalid). He keeps doing
--                inspections (dispatch, payroll, cash and fuel still list him as
--                an inspector) and gets the admin console for Bookings, Cash
--                (he receives the weekly stage-1 handovers), Marketing,
--                Operating costs, Alpha, Training review and meal approvals —
--                but NOT Payroll, P&L, Alaan entry or role changes.
--   * Trainee  = payroll pay_role 'trainee' (029) — unchanged.
--
-- In the database:
--   * is_admin() also accepts an active manager, so every admin RLS policy
--     (bookings, cash, marketing, costs, alpha, reports…) covers him.
--   * is_ceo() is the stricter check. Payroll and Alaan (fuel_card_spend) move
--     to it, and only the CEO can make or unmake a manager.
--
-- Home bases: where each inspector starts and ends the day. Dispatch, the team
-- timeline and the travel legs all start from here (mockup v456 defaults:
-- Khalid Ajman, Fahad Ajman, Abdullah Sharjah). inspector_profiles UPDATE is
-- column-granted (012), so these go through admin RPCs like day_off (028).
--
-- NOT applied yet — review, then run after 023–030.

-- 1. Columns ───────────────────────────────────────────────────────────────
alter table public.inspector_profiles
  add column if not exists is_manager boolean not null default false,
  add column if not exists home_label text,
  add column if not exists home_lat double precision,
  add column if not exists home_lng double precision;

-- 2. Access checks ─────────────────────────────────────────────────────────
create or replace function public.is_admin()
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (
    select 1 from public.inspector_profiles
    where id = auth.uid()
      and status = 'active'
      and (role in ('admin', 'developer') or (role = 'inspector' and is_manager))
  );
$$;

create or replace function public.is_ceo()
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (
    select 1 from public.inspector_profiles
    where id = auth.uid() and role in ('admin', 'developer') and status = 'active'
  );
$$;

revoke all on function public.is_ceo() from public, anon;
grant execute on function public.is_ceo() to authenticated, service_role;

-- 3. CEO-only data: payroll (029) and the Alaan fuel-card totals (025) ─────
--    (Each new policy is dropped first too, so the file can be re-run.)
drop policy if exists "payroll_settings_admin_all" on public.payroll_settings;
drop policy if exists "payroll_settings_ceo_all" on public.payroll_settings;
create policy "payroll_settings_ceo_all" on public.payroll_settings
  for all to authenticated
  using ((select public.is_ceo())) with check ((select public.is_ceo()));

drop policy if exists "payroll_adjustments_admin_all" on public.payroll_adjustments;
drop policy if exists "payroll_adjustments_ceo_all" on public.payroll_adjustments;
create policy "payroll_adjustments_ceo_all" on public.payroll_adjustments
  for all to authenticated
  using ((select public.is_ceo())) with check ((select public.is_ceo()));

drop policy if exists "payroll_payments_admin_all" on public.payroll_payments;
drop policy if exists "payroll_payments_ceo_all" on public.payroll_payments;
create policy "payroll_payments_ceo_all" on public.payroll_payments
  for all to authenticated
  using ((select public.is_ceo())) with check ((select public.is_ceo()));

drop policy if exists "fuel_card_spend_admin_all" on public.fuel_card_spend;
drop policy if exists "fuel_card_spend_ceo_all" on public.fuel_card_spend;
create policy "fuel_card_spend_ceo_all" on public.fuel_card_spend
  for all to authenticated
  using ((select public.is_ceo())) with check ((select public.is_ceo()));

-- Invite tokens are CEO-only. redeemInvite creates the account with the
-- invite's role from the token alone, so a manager who could read a pending
-- admin invite's token (005 policy is is_admin(), which now covers him) could
-- redeem it and become CEO. The app already shows invites to the CEO only.
drop policy if exists "invites_admin_select" on public.inspector_invites;
create policy "invites_admin_select"
  on public.inspector_invites for select to authenticated
  using ((select public.is_ceo()));

-- 4. Admin RPCs (inspector_profiles UPDATE is column-granted) ─────────────
create or replace function public.admin_set_home(p_id uuid, p_label text, p_lat double precision, p_lng double precision)
returns void
language plpgsql
volatile
security definer
set search_path = public
as $$
begin
  if not public.is_admin() then
    raise exception 'FORBIDDEN';
  end if;
  if (p_lat is null) <> (p_lng is null) then
    raise exception 'INVALID_POINT';
  end if;
  update public.inspector_profiles
     set home_label = nullif(trim(p_label), ''),
         home_lat   = p_lat,
         home_lng   = p_lng
   where id = p_id;
end;
$$;

create or replace function public.ceo_set_manager(p_id uuid, p_manager boolean)
returns void
language plpgsql
volatile
security definer
set search_path = public
as $$
begin
  if not public.is_ceo() then
    raise exception 'FORBIDDEN';
  end if;
  update public.inspector_profiles
     set is_manager = coalesce(p_manager, false)
   where id = p_id and role = 'inspector';
  if not found then
    raise exception 'NOT_AN_INSPECTOR';
  end if;
end;
$$;

revoke all on function public.admin_set_home(uuid, text, double precision, double precision) from public, anon;
grant execute on function public.admin_set_home(uuid, text, double precision, double precision) to authenticated;
revoke all on function public.ceo_set_manager(uuid, boolean) from public, anon;
grant execute on function public.ceo_set_manager(uuid, boolean) to authenticated;

-- 5. Khalid is the mockup's Admin/Trainer. CHECK the name matches one person. ─
update public.inspector_profiles set is_manager = true
 where role = 'inspector' and status = 'active' and full_name ilike 'khalid%';

-- 6. Seed the mockup's home areas where nothing is set yet (first names). ──
update public.inspector_profiles set home_label = 'Ajman'
 where home_label is null and role = 'inspector' and full_name ilike 'khalid%';
update public.inspector_profiles set home_label = 'Ajman'
 where home_label is null and role = 'inspector' and full_name ilike 'fahad%';
update public.inspector_profiles set home_label = 'Sharjah'
 where home_label is null and role = 'inspector' and full_name ilike 'abdullah%';
