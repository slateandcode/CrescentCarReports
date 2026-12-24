-- ════════════════════════════════════════════════════════════════════════
-- 055 — Saved "What if" scenarios on Profit & Loss (client update, Dec 2026).
--
--   pnl_scenarios: one row per saved scenario. `data` holds everything typed in
--   the forecast (every box, team, pay, fixed costs, gateway settings) and the
--   result it showed. It changes no real figure anywhere.
--
--   Who: the CEO only, read and write (it holds salaries).
--
-- SAFE FOR THE DEPLOYED APP: adds one table. Re-runnable.
-- ROLLBACK: deploy/rollback/055_down.sql (deletes the saved scenarios).
-- ════════════════════════════════════════════════════════════════════════

begin;

create table if not exists public.pnl_scenarios (
  id         uuid primary key default gen_random_uuid(),
  name       text not null check (char_length(btrim(name)) between 1 and 80),
  data       jsonb not null check (jsonb_typeof(data) = 'object' and pg_column_size(data) < 100000),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

alter table public.pnl_scenarios enable row level security;

drop policy if exists pnl_scenarios_ceo on public.pnl_scenarios;
create policy pnl_scenarios_ceo on public.pnl_scenarios
  for all to authenticated
  using ((select public.is_ceo())) with check ((select public.is_ceo()));

revoke all on public.pnl_scenarios from anon, authenticated;
grant select, insert, update, delete on public.pnl_scenarios to authenticated;
grant all on public.pnl_scenarios to service_role;

commit;
notify pgrst, 'reload schema';
