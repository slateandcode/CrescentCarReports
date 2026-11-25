-- ════════════════════════════════════════════════════════════════════════
-- 052 — Trainees never take customer jobs (Ronit, 2026-11-23).
--
--   free_inspector_for() picks who gets a booking when a payment lands and its
--   held inspector isn't free (commit_link_payment, settle_paid_capacity). It
--   ordered by "fewest jobs that day", so a trainee — usually on 0 — won.
--   Trainees only shadow, so they're now excluded, by the same rule the app
--   uses: the pay setting in force that month says 'trainee' (042 is_trainee).
--   The app's engine (lib/scheduling.ts TRAINEE_BLOCKER) applies the same rule
--   to Quick availability, holds and dispatch.
--
-- SAFE FOR THE DEPLOYED APP: same signature and grants; one more filter.
-- Needs 042 (is_trainee). Re-runnable. ROLLBACK: deploy/rollback/052_down.sql
-- (the 032 definition, which live runs today).
-- ════════════════════════════════════════════════════════════════════════

begin;

create or replace function public.free_inspector_for(
  p_date date, p_start integer, p_dur integer, p_exclude text default null, p_prefer uuid default null)
returns uuid
language sql
stable
security definer
set search_path = public
as $$
  select ip.id
    from public.inspector_profiles ip
   where ip.status = 'active'
     and ip.role = 'inspector'
     and not public.is_trainee(ip.id, p_date)
     and (ip.day_off is null or ip.day_off <> extract(dow from p_date)::int)
     and public.inspector_is_free(ip.id, p_date, p_start, p_dur, p_exclude)
   order by (ip.id = p_prefer) desc nulls last,
            (select count(*) from public.bookings b
              where b.inspection_date = p_date
                and b.assigned_inspector = ip.id
                and b.booking_status in ('paid_new', 'time_confirmed', 'inspection_in_progress', 'report_sent')),
            ip.full_name
   limit 1;
$$;

commit;
notify pgrst, 'reload schema';
