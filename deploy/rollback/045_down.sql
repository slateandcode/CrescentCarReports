-- ROLLBACK for migration 045. Hand-written: 045 only ADDS objects (no live definition is replaced),
-- so undoing it means dropping what it created. Run the whole file in one transaction.
-- Order when undoing several: 048 → 047 → 046 → 045 → 044 (newest first).
-- DATA NOTE: deletes the CEO's task list. Export it first if it matters.
begin;
drop table if exists public.ceo_tasks;
commit;
notify pgrst, 'reload schema';
