-- ════════════════════════════════════════════════════════════════════════
-- 059 — Cash handovers between team members (client brief, 22 Dec 2026).
--
--   Anyone can hand cash to anyone: the giver ticks jobs and picks who gets
--   them. The cash stays the giver's until the receiver presses Mark received;
--   until then the giver can cancel.
--
--   1. cash_passes + cash_pass_items: giver, receiver, day, status and the jobs
--      with the amount of each. No write policies: only the functions below.
--   2. cash_lot_holder(job): the receiver of its last received handover,
--      otherwise the person who collected it.
--   3. create_cash_pass / cancel_cash_pass / receive_cash_pass.
--   4. Reaching the CEO is still a receipt in cash_transfers (047), one per
--      collector, so every report that counts "received" keeps working as is.
--      When the CEO marks a handover received, its jobs are recorded that way.
--   5. record_cash_receipt now takes the cash from whoever HOLDS it. With no
--      handovers the holder is the collector, so nothing changes for old data
--      or for an app deployed before this.
--   6. guard_cash_custody: a collection can't be undone once the cash was
--      passed on; a handover still waiting just loses that job.
--   7. cash_pass_book(month): the handovers, their jobs and first names, for
--      My cash (an inspector can't read a colleague's booking directly).
--
-- Changes no existing row. Needs 047. Re-runnable.
-- ROLLBACK: deploy/rollback/059_down.sql.
-- ════════════════════════════════════════════════════════════════════════

begin;

-- 1. The handovers.
create table if not exists public.cash_passes (
  id           uuid primary key default gen_random_uuid(),
  from_id      uuid not null references public.inspector_profiles(id) on delete restrict,
  to_id        uuid not null references public.inspector_profiles(id) on delete restrict,
  -- First day of the job month: one handover only ever covers one month's jobs.
  month        date not null check (month = date_trunc('month', month)::date),
  status       text not null default 'waiting' check (status in ('waiting', 'received', 'cancelled')),
  day          date not null default (now() at time zone 'Asia/Dubai')::date,
  created_at   timestamptz not null default now(),
  received_at  timestamptz,
  cancelled_at timestamptz,
  check (from_id <> to_id),
  check ((status = 'received') = (received_at is not null))
);
create index if not exists cash_passes_month_idx on public.cash_passes (month, created_at desc);
create index if not exists cash_passes_from_idx on public.cash_passes (from_id, status);
create index if not exists cash_passes_to_idx on public.cash_passes (to_id, status);

create table if not exists public.cash_pass_items (
  pass_id     uuid not null references public.cash_passes(id) on delete cascade,
  booking_id  text not null references public.bookings(id) on delete restrict,
  amount_aed  numeric(10, 2) not null check (amount_aed > 0),
  -- Set when it reached the CEO. Undoing that receipt takes the job out of this
  -- handover, so the cash is with the giver again.
  receipt_id  uuid references public.cash_transfers(id) on delete cascade,
  primary key (pass_id, booking_id)
);
create index if not exists cash_pass_items_booking_idx on public.cash_pass_items (booking_id);
create index if not exists cash_pass_items_receipt_idx on public.cash_pass_items (receipt_id) where receipt_id is not null;

alter table public.cash_passes enable row level security;
alter table public.cash_pass_items enable row level security;
drop policy if exists cash_passes_select on public.cash_passes;
create policy cash_passes_select on public.cash_passes for select to authenticated
  using ((select public.is_admin()) or from_id = (select auth.uid()) or to_id = (select auth.uid()));
drop policy if exists cash_pass_items_select on public.cash_pass_items;
create policy cash_pass_items_select on public.cash_pass_items for select to authenticated
  using (exists (select 1 from public.cash_passes p where p.id = cash_pass_items.pass_id));
revoke all on public.cash_passes, public.cash_pass_items from anon, authenticated;
grant select on public.cash_passes, public.cash_pass_items to authenticated;

-- 2. Who holds a job's cash.
create or replace function public.cash_lot_holder(p_booking_id text)
returns uuid
language sql
stable
security definer
set search_path = public
as $$
  select coalesce(
    (select p.to_id
       from public.cash_pass_items i
       join public.cash_passes p on p.id = i.pass_id
      where i.booking_id = p_booking_id and p.status = 'received'
      order by p.received_at desc, p.created_at desc
      limit 1),
    (select coalesce(b.cash_collected_by, b.assigned_inspector) from public.bookings b where b.id = p_booking_id));
$$;
revoke all on function public.cash_lot_holder(text) from public, anon, authenticated;
grant execute on function public.cash_lot_holder(text) to service_role;

-- After cash of these jobs moved: a waiting handover keeps only what is still owed; an empty one is closed.
create or replace function public.cash_passes_settle(p_ids text[])
returns void
language plpgsql
security definer
set search_path = public
as $$
begin
  delete from public.cash_pass_items i
   using public.cash_passes p
   where p.id = i.pass_id and p.status = 'waiting' and i.booking_id = any (p_ids)
     and public.cash_lot_outstanding_fils(i.booking_id) <= 0;
  update public.cash_pass_items i
     set amount_aed = public.cash_lot_outstanding_fils(i.booking_id) / 100.0
    from public.cash_passes p
   where p.id = i.pass_id and p.status = 'waiting' and i.booking_id = any (p_ids);
  update public.cash_passes p
     set status = 'cancelled', cancelled_at = now()
   where p.status = 'waiting' and not exists (select 1 from public.cash_pass_items i where i.pass_id = p.id);
end;
$$;
revoke all on function public.cash_passes_settle(text[]) from public, anon, authenticated;
grant execute on function public.cash_passes_settle(text[]) to service_role;

-- 4. Write the CEO's receipt: one per collector (047's shape). The caller holds the cash lock and checked everything.
create or replace function public.cash_write_receipts(p_holder uuid, p_ceo uuid, p_date date, p_note text, p_ids text[], p_fils bigint[])
returns uuid
language plpgsql
security definer
set search_path = public
as $$
declare
  v_note text := left(nullif(btrim(coalesce(p_note, '')), ''), 500);
  v_id   uuid;
  r      record;
begin
  for r in
    select coalesce(b.cash_collected_by, b.assigned_inspector) as collector, sum(x.fils) as fils, array_agg(x.id) as ids, array_agg(x.fils) as each
      from unnest(p_ids, p_fils) as x(id, fils)
      join public.bookings b on b.id = x.id
     group by 1
     order by (coalesce(b.cash_collected_by, b.assigned_inspector) = p_holder)
  loop
    insert into public.cash_transfers (stage, kind, from_id, to_id, transfer_date, sent_aed, received_aed, note, recorded_by)
    values (2, 'receipt', r.collector, p_ceo, p_date, r.fils / 100.0, r.fils / 100.0,
            coalesce(v_note, case when r.collector is distinct from p_holder
                                  then 'Handed over by ' || (select split_part(btrim(full_name), ' ', 1) from public.inspector_profiles where id = p_holder) end),
            p_ceo)
    returning id into v_id;
    insert into public.cash_transfer_items (transfer_id, booking_id, sent_aed, received_aed)
    select v_id, x.id, x.fils / 100.0, x.fils / 100.0 from unnest(r.ids, r.each) as x(id, fils);
  end loop;
  -- Paid in full → reconciled (047).
  update public.bookings b set cash_reconciled_at = now()
   where b.id = any (p_ids) and public.cash_lot_outstanding_fils(b.id) <= 0;
  perform public.cash_passes_settle(p_ids);
  return v_id;
end;
$$;
revoke all on function public.cash_write_receipts(uuid, uuid, date, text, text[], bigint[]) from public, anon, authenticated;
grant execute on function public.cash_write_receipts(uuid, uuid, date, text, text[], bigint[]) to service_role;

-- May this person be handed cash? The CEO, or an active inspector who isn't a trainee.
create or replace function public.can_hold_cash(p_id uuid)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (select 1 from public.inspector_profiles p
                  where p.id = p_id and p.status = 'active'
                    and (p.role = 'admin' or (p.role = 'inspector' and not public.is_trainee(p.id))));
$$;
revoke all on function public.can_hold_cash(uuid) from public, anon, authenticated;
grant execute on function public.can_hold_cash(uuid) to service_role;

-- 3a. Hand over: the giver, with cash they hold right now.
create or replace function public.create_cash_pass(p_to uuid, p_booking_ids text[], p_expected numeric default null)
returns uuid
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid   uuid := auth.uid();
  v_ids   text[];
  v_owed  bigint;
  v_total bigint := 0;
  v_month date;
  v_id    uuid;
  v_n     int := 0;
  r       record;
begin
  if v_uid is null or not exists (select 1 from public.inspector_profiles where id = v_uid and status = 'active' and role = 'inspector') then
    raise exception 'FORBIDDEN' using errcode = '42501';
  end if;
  if p_to is null or p_to = v_uid or not public.can_hold_cash(p_to) then
    raise exception 'BAD_RECEIVER' using errcode = '22023';
  end if;
  select array_agg(distinct x) into v_ids from unnest(p_booking_ids) x where x is not null;
  if v_ids is null or cardinality(v_ids) > 300 then
    raise exception 'NO_JOBS' using errcode = '22023';
  end if;

  perform pg_advisory_xact_lock(hashtext('public.record_cash_transfer'));

  insert into public.cash_passes (from_id, to_id, month)
  values (v_uid, p_to, date_trunc('month', now())::date)
  returning id into v_id;
  for r in select b.* from public.bookings b where b.id = any (v_ids) order by b.inspection_date, b.id for update of b loop
    v_owed := public.cash_lot_outstanding_fils(r.id);
    if r.cash_collected_at is null or r.cash_reconciled_at is not null or r.booking_status = 'pending_payment' or v_owed <= 0
       or public.cash_lot_holder(r.id) is distinct from v_uid
       or exists (select 1 from public.cash_handovers h where h.booking_id = r.id)
       or exists (select 1 from public.cash_pass_items i join public.cash_passes p on p.id = i.pass_id
                   where i.booking_id = r.id and p.status = 'waiting') then
      raise exception 'NOT_HELD' using errcode = '40001';
    end if;
    if v_month is not null and v_month <> date_trunc('month', r.inspection_date)::date then
      raise exception 'MIXED_MONTHS' using errcode = '22023';
    end if;
    v_month := date_trunc('month', r.inspection_date)::date;
    insert into public.cash_pass_items (pass_id, booking_id, amount_aed) values (v_id, r.id, v_owed / 100.0);
    v_total := v_total + v_owed;
    v_n := v_n + 1;
  end loop;
  if v_n <> cardinality(v_ids) then
    raise exception 'NOT_HELD' using errcode = '40001';
  end if;
  if public.month_is_closed('cash', v_month) then
    raise exception 'MONTH_FINALIZED' using errcode = '22023';
  end if;
  if p_expected is not null and round(p_expected * 100) <> v_total then
    raise exception 'BALANCE_CHANGED' using errcode = '40001';
  end if;
  update public.cash_passes set month = v_month where id = v_id;
  return v_id;
end;
$$;
revoke all on function public.create_cash_pass(uuid, text[], numeric) from public, anon;
grant execute on function public.create_cash_pass(uuid, text[], numeric) to authenticated, service_role;

-- 3b. Cancel: the giver, while it is still waiting. Cancelling twice is fine (a lost reply on a weak signal).
create or replace function public.cancel_cash_pass(p_id uuid)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_p public.cash_passes;
begin
  perform pg_advisory_xact_lock(hashtext('public.record_cash_transfer'));
  select * into v_p from public.cash_passes where id = p_id for update;
  if v_p.id is null or v_p.from_id is distinct from auth.uid() then
    raise exception 'NOT_FOUND' using errcode = 'P0002';
  end if;
  if v_p.status = 'received' then
    raise exception 'ALREADY_RECEIVED' using errcode = '22023';
  end if;
  update public.cash_passes set status = 'cancelled', cancelled_at = coalesce(cancelled_at, now()) where id = p_id;
end;
$$;
revoke all on function public.cancel_cash_pass(uuid) from public, anon;
grant execute on function public.cancel_cash_pass(uuid) to authenticated, service_role;

-- 3c. Mark received: the receiver. Pressing it twice is fine. The CEO's also records each job as received.
create or replace function public.receive_cash_pass(p_id uuid)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid  uuid := auth.uid();
  v_p    public.cash_passes;
  v_ids  text[];
  v_fils bigint[];
begin
  perform pg_advisory_xact_lock(hashtext('public.record_cash_transfer'));
  select * into v_p from public.cash_passes where id = p_id for update;
  if v_p.id is null or v_p.to_id is distinct from v_uid or not public.can_hold_cash(v_uid) then
    raise exception 'NOT_FOUND' using errcode = 'P0002';
  end if;
  if v_p.status = 'received' then
    return;
  end if;
  if v_p.status = 'cancelled' then
    raise exception 'CANCELLED' using errcode = '22023';
  end if;
  if public.month_is_closed('cash', v_p.month) then
    raise exception 'MONTH_FINALIZED' using errcode = '22023';
  end if;
  perform 1 from public.bookings b join public.cash_pass_items i on i.booking_id = b.id where i.pass_id = p_id for update of b;
  select array_agg(i.booking_id order by i.booking_id), array_agg(public.cash_lot_outstanding_fils(i.booking_id) order by i.booking_id)
    into v_ids, v_fils
    from public.cash_pass_items i where i.pass_id = p_id;
  if v_ids is null or 0 >= any (v_fils) then
    raise exception 'BALANCE_CHANGED' using errcode = '40001';
  end if;
  update public.cash_pass_items i set amount_aed = public.cash_lot_outstanding_fils(i.booking_id) / 100.0 where i.pass_id = p_id;
  -- Received first, so settling waiting handovers leaves this one alone.
  update public.cash_passes set status = 'received', received_at = clock_timestamp() where id = p_id;
  if public.is_ceo() then
    perform public.cash_write_receipts(v_p.from_id, v_uid, (now() at time zone 'Asia/Dubai')::date, null, v_ids, v_fils);
    update public.cash_pass_items i
       set receipt_id = (select t.id from public.cash_transfer_items ti join public.cash_transfers t on t.id = ti.transfer_id
                          where ti.booking_id = i.booking_id and t.kind = 'receipt'
                          order by t.created_at desc, t.id limit 1)
     where i.pass_id = p_id;
  end if;
end;
$$;
revoke all on function public.receive_cash_pass(uuid) from public, anon;
grant execute on function public.receive_cash_pass(uuid) to authenticated, service_role;

-- 5. "Receive from": the CEO, from whoever holds the cash now (047's rules otherwise unchanged).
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
  v_all      text[] := '{}';
  v_ids      text[] := '{}';
  v_fils     bigint[] := '{}';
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

  -- Same lock as 035 and the handovers: nothing spends the same cash twice.
  perform pg_advisory_xact_lock(hashtext('public.record_cash_transfer'));

  v_left := v_amount;
  -- Oldest owed jobs first; never a job collected after the receipt date.
  for r in
    select b.id, public.cash_lot_outstanding_fils(b.id) as owed, (b.cash_collected_at at time zone 'Asia/Dubai')::date as collected_on
      from public.bookings b
     where b.inspection_date between v_start and v_end
       and b.cash_collected_at is not null
       and b.cash_reconciled_at is null
       and b.booking_status <> 'pending_payment'
       and public.cash_lot_holder(b.id) = p_from
       and not exists (select 1 from public.cash_handovers h where h.booking_id = b.id)
       and (p_booking_id is null or b.id = p_booking_id)
     order by b.inspection_date, coalesce(b.slot_time, ''), b.id
       for update of b
  loop
    continue when r.owed <= 0;
    v_owed := v_owed + r.owed;
    continue when r.collected_on > p_date;
    v_owed_by := v_owed_by + r.owed;
    continue when v_left <= 0;
    v_take := least(v_left, r.owed);
    v_ids := v_ids || r.id;
    v_fils := v_fils || v_take;
    v_left := v_left - v_take;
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
  return public.cash_write_receipts(p_from, v_uid, p_date, p_note, v_ids, v_fils);
end;
$$;

-- 6. Collected cash that was passed on can't be un-collected or re-attributed.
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
          or new.cash_collected_amount is distinct from old.cash_collected_amount) then
    if exists (select 1 from public.cash_transfer_items i where i.booking_id = old.id)
       or exists (select 1 from public.cash_handovers h where h.booking_id = old.id)
       or exists (select 1 from public.cash_pass_items i join public.cash_passes p on p.id = i.pass_id
                   where i.booking_id = old.id and p.status = 'received') then
      raise exception 'CASH_IN_CUSTODY' using errcode = '23514';
    end if;
    -- Still waiting to be received: that handover no longer has this job.
    delete from public.cash_pass_items i using public.cash_passes p
     where p.id = i.pass_id and p.status = 'waiting' and i.booking_id = old.id;
    if found then
      update public.cash_passes p set status = 'cancelled', cancelled_at = now()
       where p.status = 'waiting' and not exists (select 1 from public.cash_pass_items i where i.pass_id = p.id);
    end if;
  end if;
  return new;
end;
$$;

-- 7. The handovers a person may see, with their jobs and first names. p_month null = every month.
--    An inspector: the ones they gave or got. The CEO and the admin: all of them.
create or replace function public.cash_pass_book(p_month text default null)
returns jsonb
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_uid   uuid := auth.uid();
  v_all   boolean := public.is_admin();
  v_month date;
  v_out   jsonb;
begin
  if v_uid is null then
    raise exception 'FORBIDDEN' using errcode = '42501';
  end if;
  if p_month is not null then
    if p_month !~ '^\d{4}-(0[1-9]|1[0-2])$' then
      raise exception 'BAD_MONTH' using errcode = '22023';
    end if;
    v_month := (p_month || '-01')::date;
  end if;
  with p as (
    select * from public.cash_passes
     where status <> 'cancelled'
       and (v_month is null or month = v_month)
       and (v_all or from_id = v_uid or to_id = v_uid)
  ),
  i as (select it.* from public.cash_pass_items it join p on p.id = it.pass_id),
  j as (
    select b.id, b.inspection_date, b.slot_time, b.customer_name, b.car_make, b.car_model, b.car_year, b.payment_method, b.booking_status,
           b.cash_collected_at, coalesce(b.cash_collected_by, b.assigned_inspector) as collector_id,
           coalesce(b.cash_collected_amount, case when b.payment_method = 'deposit' then b.total_price - coalesce(b.deposit_aed, 0) else b.total_price end) as amount,
           case when b.cash_reconciled_at is not null then 0 else greatest(0, public.cash_lot_outstanding_fils(b.id)) / 100.0 end as owed,
           public.cash_lot_holder(b.id) as holder_id,
           (select jsonb_agg(p2.to_id order by p2.created_at, p2.id)
              from public.cash_pass_items i2 join public.cash_passes p2 on p2.id = i2.pass_id
             where i2.booking_id = b.id and p2.status <> 'cancelled') as path
      from public.bookings b where b.id in (select booking_id from i)
  )
  select jsonb_build_object(
    'passes', coalesce((select jsonb_agg(jsonb_build_object(
                 'id', p.id, 'from', p.from_id, 'to', p.to_id, 'status', p.status, 'day', p.day, 'at', p.created_at, 'received_at', p.received_at,
                 'items', (select jsonb_agg(jsonb_build_object('id', i.booking_id, 'amount', i.amount_aed)) from i where i.pass_id = p.id))
                 order by p.created_at desc, p.id)
               from p where exists (select 1 from i where i.pass_id = p.id)), '[]'::jsonb),
    'jobs', coalesce((select jsonb_agg(to_jsonb(j)) from j), '[]'::jsonb),
    -- Anyone who may be handed cash, and anyone named in a path.
    'people', coalesce((select jsonb_agg(jsonb_build_object('id', x.id, 'name', split_part(btrim(x.full_name), ' ', 1), 'ceo', x.role = 'admin', 'receives', public.can_hold_cash(x.id)) order by x.full_name)
                 from public.inspector_profiles x
                where public.can_hold_cash(x.id)
                   or x.id in (select from_id from p union select to_id from p union select collector_id from j)
                   or x.id::text in (select jsonb_array_elements_text(j.path) from j)), '[]'::jsonb)
  ) into v_out;
  return v_out;
end;
$$;
revoke all on function public.cash_pass_book(text) from public, anon;
grant execute on function public.cash_pass_book(text) to authenticated, service_role;

commit;

notify pgrst, 'reload schema';
