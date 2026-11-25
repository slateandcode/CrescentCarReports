-- ════════════════════════════════════════════════════════════════════════
-- 044 — Operating costs: Alaan Salik & parking per inspector; one row per bill-month.
--
--   1. operating_costs.inspector_id + categories 'salik' and 'parking'. An Alaan
--      line is ONE row per (inspector, kind, month): one-off, dated the 1st.
--      Every other cost has no inspector. A unique index enforces "one row".
--   2. Inspectors and trainees can read their own Salik/parking rows ("My
--      costs"); the CEO / Admin policy (025) is unchanged.
--   3. save_alaan_extra(inspector, month, kind, amount): CEO / Admin. Upserts the
--      month's row, or deletes it when the amount is empty or 0 (the grid's
--      behaviour). A finalized costs month is refused by 046's trigger.
--   4. operating_costs.bill_key: the recurring-bills grid (Netlify, Claude,
--      ChatGPT, Phone bill) writes one row per bill per month. A unique index
--      stops a double submit (two tabs, a flaky phone) counting a bill twice.
--      Existing bill rows are keyed by a one-off backfill — duplicates are
--      checked first and the migration stops if any exist, rather than guessing.
--
-- SAFE FOR THE DEPLOYED APP: new nullable columns and a wider category list;
-- the deployed app never writes inspector_id or bill_key, and its rows (no
-- inspector, normal categories) satisfy the new shape check. Live had 0
-- operating_costs rows on 2026-11-11. Re-runnable.
-- ROLLBACK: deploy/rollback/044_down.sql.
-- ════════════════════════════════════════════════════════════════════════

begin;

-- 1. Who an Alaan line belongs to, and the two Alaan categories.
alter table public.operating_costs
  add column if not exists inspector_id uuid references public.inspector_profiles(id) on delete set null;

alter table public.operating_costs drop constraint if exists operating_costs_category_check;
alter table public.operating_costs
  add constraint operating_costs_category_check
  check (category in ('vehicle', 'tools', 'software', 'phone', 'insurance', 'admin', 'salik', 'parking', 'other'));

-- An Alaan line has an inspector, is one-off and dated the 1st; nothing else has an inspector.
alter table public.operating_costs drop constraint if exists operating_costs_alaan_shape;
alter table public.operating_costs
  add constraint operating_costs_alaan_shape check (
    (category in ('salik', 'parking')) = (inspector_id is not null)
    and (category not in ('salik', 'parking') or (recurrence = 'one_off' and extract(day from cost_date) = 1))
  );

create unique index if not exists operating_costs_alaan_uidx
  on public.operating_costs (inspector_id, category, cost_date)
  where category in ('salik', 'parking');

create index if not exists operating_costs_inspector_idx
  on public.operating_costs (inspector_id, cost_date)
  where inspector_id is not null;

-- 2. "My costs": a person reads their own Salik / parking.
drop policy if exists operating_costs_own_alaan_select on public.operating_costs;
create policy operating_costs_own_alaan_select on public.operating_costs
  for select to authenticated
  using (inspector_id = (select auth.uid()) and category in ('salik', 'parking'));

-- 3. The Alaan grid's write.
create or replace function public.save_alaan_extra(p_inspector uuid, p_month date, p_kind text, p_amount numeric)
returns uuid
language plpgsql
security definer
set search_path = public
as $$
declare
  v_month date := date_trunc('month', p_month)::date;
  v_name  text;
  v_id    uuid;
begin
  if not public.is_admin() then
    raise exception 'FORBIDDEN';
  end if;
  if p_kind not in ('salik', 'parking') then
    raise exception 'BAD_KIND';
  end if;
  if p_month is null then
    raise exception 'BAD_MONTH';
  end if;
  if p_amount is not null and (p_amount < 0 or p_amount > 100000) then
    raise exception 'BAD_AMOUNT';
  end if;
  select full_name into v_name from public.inspector_profiles where id = p_inspector;
  if v_name is null then
    raise exception 'BAD_INSPECTOR';
  end if;

  -- Empty or 0 clears the month's line.
  if p_amount is null or p_amount = 0 then
    delete from public.operating_costs
     where inspector_id = p_inspector and category = p_kind and cost_date = v_month;
    return null;
  end if;

  insert into public.operating_costs (cost_date, category, description, amount_aed, recurrence, inspector_id, created_by)
  values (v_month, p_kind, 'Alaan · ' || v_name || ' · ' || case p_kind when 'salik' then 'Salik' else 'Parking' end,
          round(p_amount, 2), 'one_off', p_inspector, auth.uid())
  on conflict (inspector_id, category, cost_date) where category in ('salik', 'parking')
  do update set amount_aed = excluded.amount_aed, description = excluded.description
  returning id into v_id;
  return v_id;
end;
$$;

revoke all on function public.save_alaan_extra(uuid, date, text, numeric) from public, anon;
grant execute on function public.save_alaan_extra(uuid, date, text, numeric) to authenticated, service_role;

-- 4. One row per recurring bill per month.
alter table public.operating_costs add column if not exists bill_key text;

-- Key the existing bill rows (one-offs dated the 1st, named after a bill) — but never guess on duplicates.
do $$
begin
  if exists (
    select 1
      from public.operating_costs
     where bill_key is null
       and recurrence = 'one_off'
       and extract(day from cost_date) = 1
       and (lower(btrim(description)), category) in (('netlify', 'software'), ('claude', 'software'), ('chatgpt', 'software'), ('phone bill', 'phone'))
     group by lower(btrim(description)), cost_date
    having count(*) > 1
  ) then
    raise exception 'DUPLICATE_BILL_ROWS: two rows for the same bill and month exist — merge them by hand, then re-run 044';
  end if;
end $$;

update public.operating_costs
   set bill_key = lower(btrim(description))
 where bill_key is null
   and recurrence = 'one_off'
   and extract(day from cost_date) = 1
   and (lower(btrim(description)), category) in (('netlify', 'software'), ('claude', 'software'), ('chatgpt', 'software'), ('phone bill', 'phone'));

create unique index if not exists operating_costs_bill_uidx
  on public.operating_costs (bill_key, cost_date)
  where bill_key is not null;

commit;

notify pgrst, 'reload schema';
