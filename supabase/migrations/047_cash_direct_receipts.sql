-- ════════════════════════════════════════════════════════════════════════
-- 047 — Cash (v591): inspectors hand cash straight to the CEO.
--
--   1. cash_transfers.kind: 'handover' (035's two-stage chain) or 'receipt'
--      (v591: the CEO receives from one person). Receipts are stage-2 lines, so
--      every reader that counts stage 2 as "received" keeps working unchanged.
--   2. record_cash_receipt (CEO): "Receive from" — an amount from one person for
--      one job month, applied to their oldest owed jobs of that month first
--      (inspection date, then time — the order the dialog previews), never to a
--      job collected after the receipt date; or one job ("Record as received").
--      sent = received (no shortfall in v591). A job paid in full is stamped
--      reconciled. Refuses with the codes the app already maps.
--   3. undo_cash_receipt (CEO): deletes a receipt (its lines cascade), keeps a
--      full copy in cash_receipt_voids, and makes those jobs owed again.
--   4. undo_cash_collected (CEO): the "Undo collection" the app did with a direct
--      UPDATE (which Khalid's admin rights could also do). Nothing received yet,
--      month not finalized.
--   5. confirm_cash_collected: refuses in a finalized cash month, and only the
--      CEO or the job's own inspector may mark it (Khalid is read-only on other
--      people's cash in v591; his own jobs still pass).
--   6. record_cash_transfer: stage 1 (inspector → manager, the weekly hop) is
--      retired. Stage 2 stays for draining legacy lots.
--   7. finalize_month('cash', …) refuses while anything of that month is still
--      to collect or owed — recomputed here, not taken from the app.
--   8. Collectors see the receipt lines that cover their jobs (their My cash).
--   9. Re-run 035's reconcile stamp for any legacy handover recorded since.
--
-- NOT HERE (deferred, BACKEND_CONNECTION_PLAN §F Phase 4): making cash_handovers
-- select-only — the deployed app may still write it until v591 goes live.
--
-- SAFE FOR THE DEPLOYED APP: live had 0 cash_transfers and 0 cash_handovers on
-- 2026-11-11, and the deployed app predates 035, so it never calls stage 1.
-- Needs 046 (month_is_closed). Re-runnable. ROLLBACK: deploy/rollback/047_down.sql.
-- ════════════════════════════════════════════════════════════════════════

begin;

-- 1. Receipt vs handover.
alter table public.cash_transfers
  add column if not exists kind text not null default 'handover';
alter table public.cash_transfers drop constraint if exists cash_transfers_kind_check;
alter table public.cash_transfers
  add constraint cash_transfers_kind_check check (kind in ('handover', 'receipt') and (kind = 'handover' or stage = 2));

create table if not exists public.cash_receipt_voids (
  id         uuid primary key default gen_random_uuid(),
  transfer   jsonb not null,     -- the receipt and its lines, as they were
  voided_by  uuid references public.inspector_profiles(id) on delete set null,
  voided_at  timestamptz not null default now()
);
alter table public.cash_receipt_voids enable row level security;
drop policy if exists cash_receipt_voids_ceo on public.cash_receipt_voids;
create policy cash_receipt_voids_ceo on public.cash_receipt_voids for select to authenticated using ((select public.is_ceo()));
revoke all on public.cash_receipt_voids from anon;
grant select on public.cash_receipt_voids to authenticated;

-- The cash book's month read, and a person's open lots.
create index if not exists bookings_cash_month_idx
  on public.bookings (inspection_date)
  where payment_method = 'cash' or cash_collected_at is not null;
create index if not exists bookings_cash_open_by_person_idx
  on public.bookings ((coalesce(cash_collected_by, assigned_inspector)), inspection_date)
  where cash_collected_at is not null and cash_reconciled_at is null;

-- A job month ('YYYY-MM') finalized for cash?
create or replace function public.cash_month_closed(p_month text)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select p_month ~ '^\d{4}-(0[1-9]|1[0-2])$' and public.month_is_closed('cash', (p_month || '-01')::date);
$$;
revoke all on function public.cash_month_closed(text) from public, anon;
grant execute on function public.cash_month_closed(text) to authenticated, service_role;

-- What is still owed on one collected job, in fils: collected − stage-1 shortfalls − everything sent in stage 2 (035's rule).
create or replace function public.cash_lot_outstanding_fils(p_booking_id text)
returns bigint
language sql
stable
security definer
set search_path = public
as $$
  select (round(coalesce(b.cash_collected_amount, b.total_price)::numeric * 100)
          - coalesce((select sum(case when t.stage = 1
                                      then round(i.sent_aed * 100) - round(i.received_aed * 100)
                                      else round(i.sent_aed * 100) end)
                        from public.cash_transfer_items i
                        join public.cash_transfers t on t.id = i.transfer_id
                       where i.booking_id = b.id), 0))::bigint
    from public.bookings b
   where b.id = p_booking_id;
$$;
revoke all on function public.cash_lot_outstanding_fils(text) from public, anon;
grant execute on function public.cash_lot_outstanding_fils(text) to service_role;

-- 2. "Receive from".
create or replace function public.record_cash_receipt(
  p_from          uuid,
  p_month         text,
  p_amount        numeric,
  p_date          date,
  p_note          text default null,
  p_expected_owed numeric default null,
  p_booking_id    text default null
)
returns uuid
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid      uuid := auth.uid();
  v_today    date := (now() at time zone 'Asia/Dubai')::date;
  v_start    date;
  v_end      date;
  v_from     public.inspector_profiles;
  v_amount   bigint;
  v_owed     bigint := 0;
  v_owed_by  bigint := 0;
  v_left     bigint;
  v_take     bigint;
  v_id       uuid;
  v_touched  text[] := '{}';
  r          record;
begin
  if not public.is_ceo() then
    raise exception 'FORBIDDEN' using errcode = '42501';
  end if;
  if p_month is null or p_month !~ '^\d{4}-(0[1-9]|1[0-2])$' then
    raise exception 'BAD_MONTH' using errcode = '22023';
  end if;
  v_start := (p_month || '-01')::date;
  v_end := (v_start + interval '1 month' - interval '1 day')::date;
  select * into v_from from public.inspector_profiles where id = p_from;
  if v_from.id is null or v_from.role <> 'inspector' or v_from.id = v_uid then
    raise exception 'BAD_FROM' using errcode = '22023';
  end if;
  if p_amount is null then
    raise exception 'BAD_AMOUNT' using errcode = '22023';
  end if;
  v_amount := round(p_amount * 100);
  if v_amount <= 0 or v_amount > 50000000 then
    raise exception 'BAD_AMOUNT' using errcode = '22023';
  end if;
  if p_date is null or p_date > v_today or p_date < v_today - 400 then
    raise exception 'BAD_DATE' using errcode = '22023';
  end if;
  if public.cash_month_closed(p_month) then
    raise exception 'MONTH_FINALIZED' using errcode = '22023';
  end if;

  -- Same lock as 035: legacy handovers and receipts never spend the same cash twice.
  perform pg_advisory_xact_lock(hashtext('public.record_cash_transfer'));

  create temporary table if not exists _cash_lots (seq serial, id text, owed bigint, collected_on date) on commit drop;
  truncate _cash_lots;
  for r in
    select b.id, public.cash_lot_outstanding_fils(b.id) as owed, (b.cash_collected_at at time zone 'Asia/Dubai')::date as collected_on
      from public.bookings b
     where coalesce(b.cash_collected_by, b.assigned_inspector) = p_from
       and b.inspection_date between v_start and v_end
       and b.cash_collected_at is not null
       and b.cash_reconciled_at is null
       and b.booking_status <> 'pending_payment'
       and not exists (select 1 from public.cash_handovers h where h.booking_id = b.id)
       and (p_booking_id is null or b.id = p_booking_id)
     order by b.inspection_date, coalesce(b.slot_time, ''), b.id
       for update of b
  loop
    if r.owed > 0 then
      insert into _cash_lots (id, owed, collected_on) values (r.id, r.owed, r.collected_on);
      v_owed := v_owed + r.owed;
      if r.collected_on <= p_date then
        v_owed_by := v_owed_by + r.owed;
      end if;
    end if;
  end loop;

  if p_expected_owed is not null and round(p_expected_owed * 100) <> v_owed then
    raise exception 'BALANCE_CHANGED' using errcode = '40001';
  end if;
  if v_amount > v_owed then
    raise exception 'EXCEEDS_OWED' using errcode = '22023';
  end if;
  if v_amount > v_owed_by then
    raise exception 'NOT_COLLECTED_BY_DATE' using errcode = '22023';
  end if;

  insert into public.cash_transfers (stage, kind, from_id, to_id, transfer_date, sent_aed, received_aed, note, recorded_by)
  values (2, 'receipt', p_from, v_uid, p_date, v_amount / 100.0, v_amount / 100.0, left(nullif(btrim(coalesce(p_note, '')), ''), 500), v_uid)
  returning id into v_id;

  -- Oldest owed jobs first; never a job collected after the receipt date.
  v_left := v_amount;
  for r in select id, owed from _cash_lots where collected_on <= p_date order by seq loop
    exit when v_left <= 0;
    v_take := least(v_left, r.owed);
    insert into public.cash_transfer_items (transfer_id, booking_id, sent_aed, received_aed)
    values (v_id, r.id, v_take / 100.0, v_take / 100.0);
    v_left := v_left - v_take;
    v_touched := v_touched || r.id;
  end loop;

  -- Paid in full → reconciled (for a deposit booking: the balance is in).
  update public.bookings b
     set cash_reconciled_at = now()
   where b.id = any (v_touched)
     and public.cash_lot_outstanding_fils(b.id) <= 0;

  return v_id;
end;
$$;

revoke all on function public.record_cash_receipt(uuid, text, numeric, date, text, numeric, text) from public, anon;
grant execute on function public.record_cash_receipt(uuid, text, numeric, date, text, numeric, text) to authenticated, service_role;

-- 3. Undo a receipt.
create or replace function public.undo_cash_receipt(p_transfer_id uuid)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_t     public.cash_transfers;
  v_ids   text[];
begin
  if not public.is_ceo() then
    raise exception 'FORBIDDEN' using errcode = '42501';
  end if;
  perform pg_advisory_xact_lock(hashtext('public.record_cash_transfer'));
  select * into v_t from public.cash_transfers where id = p_transfer_id for update;
  if v_t.id is null then
    raise exception 'NOT_FOUND' using errcode = 'P0002';
  end if;
  -- A v591 receipt; or (legacy-safe) a stage-2 line from the very person who collected every job it covers.
  if not (v_t.kind = 'receipt'
          or (v_t.stage = 2 and not exists (
                select 1 from public.cash_transfer_items i join public.bookings b on b.id = i.booking_id
                 where i.transfer_id = v_t.id and coalesce(b.cash_collected_by, b.assigned_inspector) is distinct from v_t.from_id))) then
    raise exception 'NOT_A_RECEIPT' using errcode = '22023';
  end if;
  select array_agg(i.booking_id) into v_ids from public.cash_transfer_items i where i.transfer_id = v_t.id;
  if exists (select 1 from public.bookings b where b.id = any (coalesce(v_ids, '{}')) and public.month_is_closed('cash', b.inspection_date)) then
    raise exception 'MONTH_FINALIZED' using errcode = '22023';
  end if;

  insert into public.cash_receipt_voids (transfer, voided_by)
  values (to_jsonb(v_t) || jsonb_build_object('items', (select coalesce(jsonb_agg(to_jsonb(i)), '[]'::jsonb) from public.cash_transfer_items i where i.transfer_id = v_t.id)),
          auth.uid());
  delete from public.cash_transfers where id = v_t.id;   -- its lines cascade
  update public.bookings set cash_reconciled_at = null where id = any (coalesce(v_ids, '{}'));
end;
$$;

revoke all on function public.undo_cash_receipt(uuid) from public, anon;
grant execute on function public.undo_cash_receipt(uuid) to authenticated, service_role;

-- 4. Undo a collection (nothing received yet).
create or replace function public.undo_cash_collected(p_booking_id text)
returns public.bookings
language plpgsql
security definer
set search_path = public
as $$
declare
  v_row public.bookings;
begin
  if not public.is_ceo() then
    raise exception 'FORBIDDEN' using errcode = '42501';
  end if;
  select * into v_row from public.bookings where id = p_booking_id for update;
  if v_row.id is null then
    raise exception 'NOT_FOUND' using errcode = 'P0002';
  end if;
  if v_row.cash_collected_at is null then
    raise exception 'NOT_COLLECTED' using errcode = '22023';
  end if;
  if public.month_is_closed('cash', v_row.inspection_date) then
    raise exception 'MONTH_FINALIZED' using errcode = '22023';
  end if;
  if exists (select 1 from public.cash_transfer_items i where i.booking_id = p_booking_id)
     or exists (select 1 from public.cash_handovers h where h.booking_id = p_booking_id) then
    raise exception 'CASH_IN_CUSTODY' using errcode = '23514';
  end if;
  update public.bookings
     set cash_collected_at     = null,
         cash_collected_by     = null,
         cash_collected_amount = null,
         -- A deposit balance taken in cash is owed again.
         balance_paid_at       = case when balance_method = 'cash' then null else balance_paid_at end,
         balance_method        = case when balance_method = 'cash' then null else balance_method end
   where id = p_booking_id
  returning * into v_row;
  return v_row;
end;
$$;

revoke all on function public.undo_cash_collected(text) from public, anon;
grant execute on function public.undo_cash_collected(text) to authenticated, service_role;

-- 5. Mark collected: month guard; CEO or the job's own inspector.
create or replace function public.confirm_cash_collected(p_booking_id text)
returns public.bookings
language plpgsql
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
  if not (public.is_ceo() or v_row.assigned_inspector = v_uid) then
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
  if public.month_is_closed('cash', v_row.inspection_date) then
    raise exception 'MONTH_FINALIZED' using errcode = '22023';
  end if;
  -- The CEO recording it on the inspector's behalf: the cash is still held by the inspector who was on site.
  update public.bookings
     set cash_collected_at = now(),
         cash_collected_by = case when v_row.assigned_inspector = v_uid then v_uid else coalesce(v_row.assigned_inspector, v_uid) end
   where id = p_booking_id
  returning * into v_row;
  return v_row;
end;
$$;

-- 6. Retire stage 1 — a thin wrapper in front of 035's body (kept unchanged under a new name).
do $$
begin
  if to_regprocedure('public.record_cash_transfer_035(smallint, uuid, numeric, numeric, date, text, numeric)') is null then
    alter function public.record_cash_transfer(smallint, uuid, numeric, numeric, date, text, numeric) rename to record_cash_transfer_035;
  end if;
end $$;
revoke all on function public.record_cash_transfer_035(smallint, uuid, numeric, numeric, date, text, numeric) from public, anon, authenticated;
grant execute on function public.record_cash_transfer_035(smallint, uuid, numeric, numeric, date, text, numeric) to service_role;

create or replace function public.record_cash_transfer(p_stage smallint, p_from uuid, p_sent numeric, p_received numeric, p_date date, p_note text default null, p_expected_held numeric default null)
returns uuid
language plpgsql
security definer
set search_path = public
as $$
begin
  if p_stage = 1 then
    raise exception 'RETIRED' using errcode = '22023', hint = 'v591: inspectors hand cash to the CEO — use record_cash_receipt';
  end if;
  if public.month_is_closed('cash', p_date) then
    raise exception 'MONTH_FINALIZED' using errcode = '22023';
  end if;
  return public.record_cash_transfer_035(p_stage, p_from, p_sent, p_received, p_date, p_note, p_expected_held);
end;
$$;
revoke all on function public.record_cash_transfer(smallint, uuid, numeric, numeric, date, text, numeric) from public, anon;
grant execute on function public.record_cash_transfer(smallint, uuid, numeric, numeric, date, text, numeric) to authenticated, service_role;

-- 7. Finalize cash only when the month is settled (finalize_month from 046, plus the cash check).
create or replace function public.cash_month_outstanding(p_month date)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (
    select 1 from public.bookings b
     where b.inspection_date between date_trunc('month', p_month)::date and (date_trunc('month', p_month) + interval '1 month' - interval '1 day')::date
       and b.booking_status not in ('cancelled', 'pending_payment')
       and (
             -- still to collect (or not happened yet)
             (b.payment_method = 'cash' and b.cash_collected_at is null)
             -- collected but not all received (legacy handovers count as settled)
          or (b.cash_collected_at is not null and b.cash_reconciled_at is null
              and not exists (select 1 from public.cash_handovers h where h.booking_id = b.id)
              and coalesce(b.cash_collected_by, b.assigned_inspector) not in (select id from public.inspector_profiles where role in ('admin', 'developer'))
              and public.cash_lot_outstanding_fils(b.id) > 0)
           )
  );
$$;
revoke all on function public.cash_month_outstanding(date) from public, anon;
grant execute on function public.cash_month_outstanding(date) to authenticated, service_role;

create or replace function public.finalize_month(p_area text, p_month date)
returns boolean
language plpgsql
security definer
set search_path = public
as $$
declare
  v_month date := date_trunc('month', p_month)::date;
  v_new   boolean;
begin
  if not public.is_ceo() then
    raise exception 'FORBIDDEN';
  end if;
  if p_area not in ('costs', 'marketing', 'cash') then
    raise exception 'BAD_AREA';
  end if;
  if p_month is null or v_month > date_trunc('month', (now() at time zone 'Asia/Dubai'))::date then
    raise exception 'FUTURE_MONTH';
  end if;
  if p_area = 'cash' then
    -- Re-checked here under the cash lock, not taken from the app: a receipt in flight can't slip past.
    perform pg_advisory_xact_lock(hashtext('public.record_cash_transfer'));
    if public.cash_month_outstanding(v_month) then
      raise exception 'CASH_OUTSTANDING';
    end if;
  end if;
  insert into public.month_close (area, month, finalized_by)
  values (p_area, v_month, auth.uid())
  on conflict (area, month) do nothing;
  v_new := found;
  if v_new then
    insert into public.month_close_events (area, month, action, by) values (p_area, v_month, 'finalize', auth.uid());
  end if;
  return v_new;
end;
$$;

-- 8. A collector sees the lines (and the receipt) that cover their own jobs.
--    Through security-definer helpers: a policy on cash_transfers that read cash_transfer_items (whose own
--    policy reads cash_transfers) would recurse forever — caught by the staging tests.
create or replace function public.cash_lot_is_mine(p_booking_id text)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (select 1 from public.bookings b
                  where b.id = p_booking_id and coalesce(b.cash_collected_by, b.assigned_inspector) = auth.uid());
$$;
create or replace function public.cash_transfer_has_my_lot(p_transfer_id uuid)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (select 1 from public.cash_transfer_items i join public.bookings b on b.id = i.booking_id
                  where i.transfer_id = p_transfer_id and coalesce(b.cash_collected_by, b.assigned_inspector) = auth.uid());
$$;
revoke all on function public.cash_lot_is_mine(text) from public, anon;
grant execute on function public.cash_lot_is_mine(text) to authenticated, service_role;
revoke all on function public.cash_transfer_has_my_lot(uuid) from public, anon;
grant execute on function public.cash_transfer_has_my_lot(uuid) to authenticated, service_role;

drop policy if exists cash_transfer_items_select_collector on public.cash_transfer_items;
create policy cash_transfer_items_select_collector on public.cash_transfer_items
  for select to authenticated
  using ((select public.cash_lot_is_mine(cash_transfer_items.booking_id)));
drop policy if exists cash_transfers_select_collector on public.cash_transfers;
create policy cash_transfers_select_collector on public.cash_transfers
  for select to authenticated
  using ((select public.cash_transfer_has_my_lot(cash_transfers.id)));

-- 9. 035's reconcile stamp, again, for any legacy handover recorded since.
update public.bookings b
   set cash_reconciled_at = h.handed_over_at
  from public.cash_handovers h
 where h.booking_id = b.id
   and b.cash_reconciled_at is null;

commit;

notify pgrst, 'reload schema';
