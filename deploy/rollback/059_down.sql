-- Undo 059. Refuses while a handover between team members is on record: that cash
-- would silently go back to the person who collected it.
begin;
do $do$
begin
  if exists (select 1 from public.cash_passes where status <> 'cancelled') then
    raise exception '059_down: there are cash handovers. Export them and mark the cash received first.';
  end if;
end;
$do$;
-- 035's guard and 047's receipt function, as they were.
create or replace function public.guard_cash_custody()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if old.cash_collected_at is not null
     and (new.cash_collected_at is distinct from old.cash_collected_at
          or new.cash_collected_by is distinct from old.cash_collected_by
          or new.cash_collected_amount is distinct from old.cash_collected_amount)
     and (exists (select 1 from public.cash_transfer_items i where i.booking_id = old.id)
          or exists (select 1 from public.cash_handovers h where h.booking_id = old.id)) then
    raise exception 'CASH_IN_CUSTODY' using errcode = '23514';
  end if;
  return new;
end;
$$;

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

drop function if exists public.cash_pass_book(text);
drop function if exists public.receive_cash_pass(uuid);
drop function if exists public.cancel_cash_pass(uuid);
drop function if exists public.create_cash_pass(uuid, text[], numeric);
drop function if exists public.can_hold_cash(uuid);
drop function if exists public.cash_write_receipts(uuid, uuid, date, text, text[], bigint[]);
drop function if exists public.cash_passes_settle(text[]);
drop function if exists public.cash_lot_holder(text);
drop table if exists public.cash_pass_items;
drop table if exists public.cash_passes;
commit;
notify pgrst, 'reload schema';
