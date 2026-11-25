-- 026 — Business → Cash control: on-site cash collection and the 1st / 15th handovers.
--
-- Builds on 024 (bookings.payment_method / cash_collected_at / cash_collected_by).
-- The lifecycle of a cash job (payment_method = 'cash', not cancelled):
--   1. To collect  — cash_collected_at is null.
--   2. Held        — collected (by cash_collected_by), no cash_handovers row yet.
--   3. Handed over — one cash_handovers row per booking: what was expected vs
--                    what the company physically received, and who received it.
--
-- Inspectors cannot UPDATE bookings (admin-only RLS from 006), so marking cash
-- as collected goes through the confirm_cash_collected() RPC below, which only
-- lets the assigned inspector (or an admin) stamp an open cash job.

create table if not exists public.cash_handovers (
  id              uuid primary key default gen_random_uuid(),
  -- One handover per booking; unique so a double-submitted confirm can't
  -- reconcile the same cash twice.
  booking_id      text not null unique references public.bookings(id) on delete cascade,
  -- Who held the cash (bookings.cash_collected_by at handover time).
  collector_id    uuid references public.inspector_profiles(id) on delete set null,
  -- Booking total_price (AED) at handover time.
  expected_aed    numeric(10, 2) not null check (expected_aed >= 0),
  -- Physically counted by the company. received - expected = the difference
  -- kept in the audit trail (negative = short).
  received_aed    numeric(10, 2) not null check (received_aed >= 0),
  received_by     uuid references public.inspector_profiles(id) on delete set null,
  handed_over_at  timestamptz not null default now(),
  note            text,
  created_at      timestamptz not null default now()
);

create index if not exists cash_handovers_handed_over_idx on public.cash_handovers (handed_over_at desc);
create index if not exists cash_handovers_collector_idx on public.cash_handovers (collector_id, handed_over_at desc);

alter table public.cash_handovers enable row level security;

create policy "cash_handovers_admin_all" on public.cash_handovers
  for all to authenticated
  using ((select public.is_admin())) with check ((select public.is_admin()));

-- An inspector sees the handovers of cash they collected ("My recent handovers").
create policy "cash_handovers_select_collector" on public.cash_handovers
  for select to authenticated
  using (collector_id = (select auth.uid()));

revoke all on public.cash_handovers from anon;

-- ════════════════════════════════════════════════════════════════════════
-- confirm_cash_collected — the interim cash gate. The assigned inspector (or an
-- admin) confirms the customer paid cash on site. Idempotency: an already
-- collected job raises ALREADY_COLLECTED rather than moving the timestamp.
-- ════════════════════════════════════════════════════════════════════════
create or replace function public.confirm_cash_collected(p_booking_id text)
returns public.bookings
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
  v_row public.bookings;
begin
  if v_uid is null then
    raise exception 'FORBIDDEN' using errcode = '42501';
  end if;

  select * into v_row from public.bookings where id = p_booking_id for update;

  if v_row.id is null then
    raise exception 'NOT_FOUND' using errcode = 'P0002';
  end if;
  if not (public.is_admin() or v_row.assigned_inspector = v_uid) then
    raise exception 'FORBIDDEN' using errcode = '42501';
  end if;
  if v_row.payment_method is distinct from 'cash' then
    raise exception 'NOT_CASH' using errcode = '22023';
  end if;
  if v_row.booking_status = 'cancelled' then
    raise exception 'CANCELLED' using errcode = '22023';
  end if;
  if v_row.cash_collected_at is not null then
    raise exception 'ALREADY_COLLECTED' using errcode = '22023';
  end if;
  -- No collecting for a job that hasn't happened yet (Dubai calendar day).
  if v_row.inspection_date > (now() at time zone 'Asia/Dubai')::date then
    raise exception 'NOT_YET' using errcode = '22023';
  end if;

  -- An admin recording it on the inspector's behalf: the cash is still held by
  -- the inspector who was on site, not by the admin.
  update public.bookings
     set cash_collected_at = now(),
         cash_collected_by = case when v_row.assigned_inspector = v_uid then v_uid else coalesce(v_row.assigned_inspector, v_uid) end
   where id = p_booking_id
  returning * into v_row;

  return v_row;
end;
$$;

-- Supabase grants EXECUTE on new public functions to anon/authenticated by
-- default; lock it to signed-in users only (the body re-checks who they are).
revoke all on function public.confirm_cash_collected(text) from public, anon;
grant execute on function public.confirm_cash_collected(text) to authenticated;

-- An inspector keeps seeing a booking whose cash they hold even after it is
-- reassigned to someone else (bookings RLS otherwise only shows assigned jobs).
drop policy if exists bookings_select_cash_holder on public.bookings;
create policy bookings_select_cash_holder on public.bookings
  for select to authenticated
  using (cash_collected_by = (select auth.uid()));
