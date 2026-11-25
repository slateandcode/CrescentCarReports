-- ════════════════════════════════════════════════════════════════════════
-- 042 — Trainees and booking coordinators (v591).
--
--   1. is_trainee(p_id, p_day): the pay setting in force for that month has
--      pay_role = 'trainee' — the same rule as settingFor() in lib/payroll.ts
--      (the latest payroll_settings row with effective_from <= the month).
--   2. is_booking_coordinator(): an active role='inspector' who isn't a trainee
--      that day — v591 gives them Bookings (043 uses it for their RPC access).
--   3. guard_report_training_link: a trainee's own report no longer needs a
--      training session. v591 removed the Training page, so a trainee's "New
--      report" is report_role='training' with no session; 037's guard raised
--      TRAINING_NEEDS_SESSION on every such insert by a non-admin. Now the
--      insert is allowed when the trainee files it as themselves
--      (inspector_id = auth.uid()). Everything else in the guard is unchanged:
--      session-linked reports keep 037's rules, and only an admin or the
--      service role may change a report's role or session afterwards.
--
-- SAFE FOR THE DEPLOYED APP: the guard only gets MORE permissive in one case
-- (a sessionless training report by its own author), so every insert that
-- works today still works. The two helpers are new names nothing calls yet.
-- Re-runnable. ROLLBACK: deploy/rollback/042_down.sql (live definition,
-- captured read-only before this was written), then drop the two helpers.
-- ════════════════════════════════════════════════════════════════════════

begin;

-- 1. Trainee, by the pay setting in force that month.
create or replace function public.is_trainee(p_id uuid, p_day date default (now() at time zone 'Asia/Dubai')::date)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select coalesce((
    select s.pay_role = 'trainee'
      from public.payroll_settings s
     where s.inspector_id = p_id
       and s.effective_from <= date_trunc('month', p_day)::date
     order by s.effective_from desc
     limit 1
  ), false);
$$;

revoke all on function public.is_trainee(uuid, date) from public, anon;
grant execute on function public.is_trainee(uuid, date) to authenticated, service_role;

-- 2. Booking coordinator: an active inspector (Khalid included) who isn't a trainee today.
create or replace function public.is_booking_coordinator()
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (
    select 1
      from public.inspector_profiles p
     where p.id = auth.uid()
       and p.status = 'active'
       and p.role = 'inspector'
       and not public.is_trainee(p.id)
  );
$$;

revoke all on function public.is_booking_coordinator() from public, anon;
grant execute on function public.is_booking_coordinator() to authenticated, service_role;

-- 3. The report guard: 037's body, with the sessionless-training INSERT allowed for its own author.
create or replace function public.guard_report_training_link()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if auth.uid() is null or public.is_admin() then
    return new;
  end if;
  if tg_op = 'UPDATE' then
    if new.report_role is distinct from old.report_role
       or new.training_session_id is distinct from old.training_session_id then
      raise exception 'TRAINING_LINK_FORBIDDEN';
    end if;
    return new;
  end if;
  -- INSERT
  if new.training_session_id is null then
    -- v591: a trainee files their own training report with no session.
    if new.report_role = 'training' and new.inspector_id is distinct from auth.uid() then
      raise exception 'TRAINING_LINK_FORBIDDEN';
    end if;
    return new;
  end if;
  if not exists (
    select 1
    from public.training_sessions s
    where s.id = new.training_session_id
      and s.cancelled_at is null
      and (
        (new.report_role = 'training' and s.trainee_id = auth.uid() and new.inspector_id = s.trainee_id)
        or (new.report_role = 'customer' and s.main_inspector_id = auth.uid() and new.inspector_id = s.main_inspector_id)
      )
  ) then
    raise exception 'TRAINING_LINK_FORBIDDEN';
  end if;
  return new;
end;
$$;

commit;

notify pgrst, 'reload schema';
