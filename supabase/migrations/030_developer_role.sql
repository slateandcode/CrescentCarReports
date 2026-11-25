-- 030 · Developer role
--
-- The person who builds and maintains the app (Fahad) gets CEO-level access
-- without counting as an inspector: no dispatch, capacity, payroll or cash
-- lists, no job assignment. In the app a developer session is treated as an
-- admin (lib/auth.ts getSessionUser); in the database is_admin() accepts it, so
-- every admin RLS policy applies unchanged.
--
-- NOT applied yet — review, then run after 023–029.

-- 1. Allow the role (the original inline checks are auto-named *_role_check).
alter table public.inspector_profiles drop constraint if exists inspector_profiles_role_check;
alter table public.inspector_profiles
  add constraint inspector_profiles_role_check check (role in ('admin', 'inspector', 'developer'));

alter table public.inspector_invites drop constraint if exists inspector_invites_role_check;
alter table public.inspector_invites
  add constraint inspector_invites_role_check check (role in ('admin', 'inspector', 'developer'));

-- 2. Admin-level access for developers (same body as 001, plus 'developer').
create or replace function public.is_admin()
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (
    select 1 from public.inspector_profiles
    where id = auth.uid() and role in ('admin', 'developer') and status = 'active'
  );
$$;

-- 3. Move the developer's account out of the inspectors.
--    CHECK THE EMAIL before running — it must be the account to convert.
update public.inspector_profiles
   set role = 'developer'
 where lower(email) = 'fahadbaber821@gmail.com';
