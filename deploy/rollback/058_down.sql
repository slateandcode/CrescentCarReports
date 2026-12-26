-- Undo 058. Refuses while any Supercar booking or report exists: they would break the old checks.
begin;
do $do$
declare
  f     record;
  v_new text;
begin
  if exists (select 1 from public.bookings where package_id = 'supercar')
     or exists (select 1 from public.inspection_reports where package_type = 'supercar') then
    raise exception '058_down: there are Supercar bookings or reports. Change their package first.';
  end if;
  for f in
    select p.oid
      from pg_proc p
     where p.pronamespace = 'public'::regnamespace
       and p.proname <> 'booking_minutes'
       and p.prokind = 'f'
       and p.prosrc like '%booking_minutes(%'
  loop
    v_new := pg_get_functiondef(f.oid);
    v_new := regexp_replace(v_new, 'booking_minutes\((\w+)\.customer_source, \w+\.package_id\)', 'booking_minutes(\1.customer_source)', 'g');
    v_new := replace(v_new, 'booking_minutes(v_source, p->>''package_id'')', 'booking_minutes(v_source)');
    v_new := replace(v_new, 'booking_minutes(null, p_package_id)', 'booking_minutes(null)');
    execute v_new;
  end loop;
end;
$do$;
drop function if exists public.booking_minutes(text, text);
alter table public.bookings drop constraint if exists bookings_package_id_check;
alter table public.bookings
  add constraint bookings_package_id_check check (package_id in ('standard', 'comprehensive', 'premium'));
alter table public.inspection_reports drop constraint if exists inspection_reports_package_type_check;
alter table public.inspection_reports
  add constraint inspection_reports_package_type_check check (package_type in ('standard', 'comprehensive', 'premium'));
commit;
notify pgrst, 'reload schema';
