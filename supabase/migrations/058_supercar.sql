-- ════════════════════════════════════════════════════════════════════════
-- 058: the Supercar package (client brief, 23 Dec 2026)
--
-- Supercar, AED 1,899: 2 h at the car + 30 min for the report, so a booking
-- holds its inspector for 150 minutes. Its report has Premium's sections.
--
--   1. bookings.package_id and inspection_reports.package_type may be 'supercar'.
--   2. booking_minutes(source, package): 150 for a Supercar, unless it's a B2B
--      account's car (those keep the account's 120). The one-argument version
--      stays exactly as it is.
--   3. Every function that checks whether an inspector is free now passes the
--      booking's package too. Without this the database would think a Supercar
--      job ends after 90 minutes and sell its last hour (the pay page checks
--      here, not in the app). Each function is rewritten in place from its own
--      current definition: only that one call changes; owner, grants and
--      security settings are kept.
--
-- SAFE FOR THE DEPLOYED APP: standard, comprehensive and premium bookings get
-- the same minutes as before, no row changes, no signature changes.
-- Re-runnable. ROLLBACK: deploy/rollback/058_down.sql.
-- ════════════════════════════════════════════════════════════════════════

begin;

alter table public.bookings drop constraint if exists bookings_package_id_check;
alter table public.bookings
  add constraint bookings_package_id_check
  check (package_id in ('standard', 'comprehensive', 'premium', 'supercar'));

alter table public.inspection_reports drop constraint if exists inspection_reports_package_type_check;
alter table public.inspection_reports
  add constraint inspection_reports_package_type_check
  check (package_type in ('standard', 'comprehensive', 'premium', 'supercar'));

create or replace function public.booking_minutes(p_source text, p_package text)
returns integer
language sql
immutable
set search_path = public
as $$
  select case
    when p_package = 'supercar' and coalesce(p_source, '') not in ('alpha', 'cashandcars') then 150
    else public.booking_minutes(p_source)
  end;
$$;
revoke all on function public.booking_minutes(text, text) from public, anon;
grant execute on function public.booking_minutes(text, text) to authenticated, service_role;

do $do$
declare
  f     record;
  v_old text;
  v_new text;
begin
  for f in
    select p.oid, p.proname, p.prosrc
      from pg_proc p
     where p.pronamespace = 'public'::regnamespace
       and p.proname <> 'booking_minutes'
       and p.prokind = 'f'
       and p.prosrc like '%booking_minutes(%'
  loop
    v_old := pg_get_functiondef(f.oid);
    v_new := regexp_replace(v_old, 'booking_minutes\((\w+)\.customer_source\)', 'booking_minutes(\1.customer_source, \1.package_id)', 'g');
    v_new := replace(v_new, 'booking_minutes(v_source)', 'booking_minutes(v_source, p->>''package_id'')');
    v_new := replace(v_new, 'booking_minutes(null)', 'booking_minutes(null, p_package_id)');
    -- Any call left with one argument is a shape this migration doesn't know: stop, change nothing.
    if v_new ~ 'booking_minutes\([^,()]*\)' then
      raise exception '058: % calls booking_minutes in a way this migration does not handle', f.proname;
    end if;
    if v_new <> v_old then
      execute v_new;
    end if;
  end loop;
end;
$do$;

commit;

notify pgrst, 'reload schema';
