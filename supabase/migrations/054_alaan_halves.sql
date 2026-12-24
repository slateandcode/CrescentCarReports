-- ════════════════════════════════════════════════════════════════════════
-- 054 — Alaan spend per inspector, per half month (client update, Dec 2026).
--
--   alaan_half_spend: Fuel, Salik and Parking typed from the Alaan statement
--   for 1–15 (half 1) and 16–month end (half 2). An empty column is "not typed
--   yet"; a typed 0 is a real answer.
--
--   Everything that already reads the month (Payroll's fuel recovery, P&L's
--   Salik / Parking lines, "My costs", month close) keeps reading the tables it
--   read before: a trigger writes each month's total, the two halves added up,
--   into fuel_card_spend (025) and the salik / parking rows of operating_costs
--   (044). A month nobody types halves for keeps the figures it has.
--
--   Who: the CEO and the admin (is_admin), as the client asked. The admin still
--   cannot read fuel_card_spend itself. Who typed it is stamped by the database.
--   A month finalized under 046 refuses changes.
--
-- SAFE FOR THE DEPLOYED APP: adds one table; nothing existing changes until a
-- half is typed. Re-runnable. ROLLBACK: deploy/rollback/054_down.sql.
-- ════════════════════════════════════════════════════════════════════════

begin;

create table if not exists public.alaan_half_spend (
  inspector_id uuid not null references public.inspector_profiles(id) on delete cascade,
  month        date not null check (extract(day from month) = 1),
  -- 1 = 1–15, 2 = 16 to month end.
  half         smallint not null check (half in (1, 2)),
  fuel_aed     numeric(10, 2) check (fuel_aed between 0 and 100000),
  salik_aed    numeric(10, 2) check (salik_aed between 0 and 100000),
  parking_aed  numeric(10, 2) check (parking_aed between 0 and 100000),
  entered_by   uuid references public.inspector_profiles(id) on delete set null,
  entered_as   text not null default 'admin' check (entered_as in ('admin', 'ceo')),
  entered_at   timestamptz not null default now(),
  primary key (inspector_id, month, half)
);
create index if not exists alaan_half_spend_month_idx on public.alaan_half_spend (month);

create or replace function public.stamp_alaan_half_spend()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if not public.closed_write_allowed() then
    if (tg_op in ('UPDATE', 'DELETE') and public.month_is_closed('costs', old.month))
       or (tg_op in ('INSERT', 'UPDATE') and public.month_is_closed('costs', new.month)) then
      raise exception 'MONTH_FINALIZED';
    end if;
  end if;
  if tg_op = 'DELETE' then
    return old;
  end if;
  if auth.uid() is not null then
    new.entered_by := auth.uid();
    new.entered_as := case when public.is_ceo() then 'ceo' else 'admin' end;
  end if;
  new.entered_at := now();
  return new;
end;
$$;

drop trigger if exists trg_alaan_half_spend_stamp on public.alaan_half_spend;
create trigger trg_alaan_half_spend_stamp
  before insert or update or delete on public.alaan_half_spend
  for each row execute function public.stamp_alaan_half_spend();

-- The month's totals, where the rest of the app reads them.
create or replace function public.sync_alaan_month()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_id     uuid := coalesce(new.inspector_id, old.inspector_id);
  v_month  date := coalesce(new.month, old.month);
  v_name   text;
  v_fuel   numeric;
  v_kind   text;
  v_amount numeric;
begin
  select full_name into v_name from public.inspector_profiles where id = v_id;
  -- The person is being deleted: their rows go with them.
  if v_name is null then
    return null;
  end if;

  select sum(fuel_aed) into v_fuel from public.alaan_half_spend where inspector_id = v_id and month = v_month;
  if v_fuel is null then
    delete from public.fuel_card_spend where inspector_id = v_id and month = v_month;
  else
    insert into public.fuel_card_spend (inspector_id, month, amount_aed)
    values (v_id, v_month, v_fuel)
    on conflict (inspector_id, month) do update set amount_aed = excluded.amount_aed;
  end if;

  foreach v_kind in array array['salik', 'parking'] loop
    select sum(case v_kind when 'salik' then salik_aed else parking_aed end)
      into v_amount
      from public.alaan_half_spend
     where inspector_id = v_id and month = v_month;
    if coalesce(v_amount, 0) = 0 then
      delete from public.operating_costs where inspector_id = v_id and category = v_kind and cost_date = v_month;
    else
      insert into public.operating_costs (cost_date, category, description, amount_aed, recurrence, inspector_id, created_by)
      values (v_month, v_kind, 'Alaan · ' || v_name || ' · ' || case v_kind when 'salik' then 'Salik' else 'Parking' end,
              v_amount, 'one_off', v_id, auth.uid())
      on conflict (inspector_id, category, cost_date) where category in ('salik', 'parking')
      do update set amount_aed = excluded.amount_aed, description = excluded.description;
    end if;
  end loop;
  return null;
end;
$$;

drop trigger if exists trg_alaan_half_spend_sync on public.alaan_half_spend;
create trigger trg_alaan_half_spend_sync
  after insert or update or delete on public.alaan_half_spend
  for each row execute function public.sync_alaan_month();

alter table public.alaan_half_spend enable row level security;
drop policy if exists alaan_half_spend_admin on public.alaan_half_spend;
create policy alaan_half_spend_admin on public.alaan_half_spend
  for all to authenticated
  using ((select public.is_admin())) with check ((select public.is_admin()));

revoke all on public.alaan_half_spend from anon;
grant select, insert, update, delete on public.alaan_half_spend to authenticated;
grant all on public.alaan_half_spend to service_role;

commit;
notify pgrst, 'reload schema';
