-- Undo 054. The month totals it wrote into fuel_card_spend and operating_costs stay.
begin;
drop table if exists public.alaan_half_spend;
drop function if exists public.sync_alaan_month();
drop function if exists public.stamp_alaan_half_spend();
commit;
notify pgrst, 'reload schema';
