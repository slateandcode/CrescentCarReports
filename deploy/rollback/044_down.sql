-- ROLLBACK for migration 044. Hand-written: 044 only ADDS objects (no live definition is replaced),
-- so undoing it means dropping what it created. Run the whole file in one transaction.
-- Order when undoing several: 048 → 047 → 046 → 045 → 044 (newest first).
-- DATA NOTE: Salik/parking rows stay (as plain cost rows; the category check comes back NOT VALID so
-- they don't block the undo), but which inspector each belonged to is lost with the column.
begin;
drop function if exists public.save_alaan_extra(uuid, date, text, numeric);
drop policy if exists operating_costs_own_alaan_select on public.operating_costs;
drop index if exists public.operating_costs_bill_uidx;
drop index if exists public.operating_costs_alaan_uidx;
drop index if exists public.operating_costs_inspector_idx;
alter table public.operating_costs drop constraint if exists operating_costs_alaan_shape;
alter table public.operating_costs drop column if exists bill_key;
alter table public.operating_costs drop column if exists inspector_id;
alter table public.operating_costs drop constraint if exists operating_costs_category_check;
alter table public.operating_costs add constraint operating_costs_category_check
  check (category in ('vehicle', 'tools', 'software', 'phone', 'insurance', 'admin', 'other')) not valid;
commit;
notify pgrst, 'reload schema';
