-- Undo 060. Refuses once a journey was sent: its km is what that day's fuel was paid on.
begin;
do $do$
begin
  if exists (select 1 from public.journeys where sent_at is not null) then
    raise exception '060_down: journeys were sent. Export public.journeys first, then delete them.';
  end if;
end;
$do$;
drop function if exists public.log_oil_change(uuid, date, integer, numeric, text);
drop table if exists public.oil_changes, public.journey_stops, public.journeys, public.road_distances, public.saved_places;
drop function if exists public.work_out_journey();
drop function if exists public.guard_journey_stops();
delete from public.app_settings where key in ('journey_limit_pct', 'oil_plan');
commit;
notify pgrst, 'reload schema';
