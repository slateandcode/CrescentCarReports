-- Undo 055. Deletes every saved P&L scenario.
begin;
drop table if exists public.pnl_scenarios;
commit;
notify pgrst, 'reload schema';
