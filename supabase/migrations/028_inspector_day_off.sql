-- 028 — Inspector weekly day off (Bookings v2 dispatch).
--
-- One fixed weekday off per inspector, used by Bookings → Today / Schedule /
-- Assign: an inspector on their day off is never recommended, shows "Day off"
-- in the capacity pills and gets a greyed column on the team timeline.
-- 0 = Sunday … 6 = Saturday (JavaScript getUTCDay / Postgres extract(dow)).
-- NULL = works every day. The app treats a missing column as "no day off", so
-- this migration can land after the UI ships.

alter table public.inspector_profiles
  add column if not exists day_off smallint
    check (day_off between 0 and 6);

-- inspector_profiles UPDATE is column-granted to `authenticated` (012) only for
-- the self-editable columns, so an inspector cannot set their own day off via
-- PostgREST. Admins change it through this SECURITY DEFINER function instead.
create or replace function public.admin_set_day_off(p_id uuid, p_day smallint)
returns void
language plpgsql
volatile
security definer
set search_path = public
as $$
begin
  if not public.is_admin() then
    raise exception 'FORBIDDEN';
  end if;
  if p_day is not null and (p_day < 0 or p_day > 6) then
    raise exception 'INVALID_DAY';
  end if;
  update public.inspector_profiles set day_off = p_day where id = p_id;
end;
$$;

revoke all on function public.admin_set_day_off(uuid, smallint) from public, anon;
grant execute on function public.admin_set_day_off(uuid, smallint) to authenticated;
