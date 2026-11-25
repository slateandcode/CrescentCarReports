-- 034 — Travel legs: each inspector's day as a chain of drives (client mockup v456).
--
-- Fuel stops being one "route km" figure per report. Inside the report, after
-- Start report, the inspector answers two questions:
--   * Where did you come from?   (home, the last job, the last stop — or a place)
--   * Where are you going next?  next job · fuel stop · lunch / meal · masjid for
--                                prayers · venue to wait for the next job ·
--                                personal matter · home
-- which writes two legs per job: INCOMING (from → this job) and OUTGOING (this
-- job → next). A day reads e.g. Home → Job 1 → Fuel → Job 2 → Home.
--
-- Fuel allowance = Σ leg km in the month × that car's AED per km (025
-- inspector_cars: tank cost ÷ range, default AED 0.40). Payroll recovers Alaan
-- spend above it (v456 monthly Alaan fuel).
--
-- Saves must be safe to retry on a weak phone signal: one incoming and one
-- outgoing leg per booking PER PERSON (unique indexes), so a re-save replaces
-- them. Per person because a training inspection (037) has two drivers on the
-- same job: the main inspector and the trainee each drive their own car there
-- and record their own legs (client mockup v338: the trainee's shadow job
-- records travel; payment "Training").
--
-- NOT applied yet — review, then run after 033.

create table if not exists public.travel_legs (
  id               uuid primary key default gen_random_uuid(),
  inspector_id     uuid not null references public.inspector_profiles(id) on delete cascade,
  work_date        date not null,
  -- Order within the day (incoming = job index × 2 + 1, outgoing = × 2 + 2).
  seq              integer not null default 0,
  -- 'incoming' = to a job · 'outgoing' = from a job · 'manual' = an extra trip an admin added.
  direction        text not null check (direction in ('incoming', 'outgoing', 'manual')),
  -- Why the leg was driven (the outgoing reason, or 'inspection' for incoming).
  leg_type         text not null check (leg_type in ('inspection', 'next_job', 'fuel', 'meal', 'prayer', 'waiting', 'personal', 'home', 'other')),
  from_label       text not null,
  from_lat         double precision,
  from_lng         double precision,
  to_label         text not null,
  to_lat           double precision,
  to_lng           double precision,
  distance_km      numeric(7, 1) not null check (distance_km >= 0 and distance_km <= 1000),
  -- 'estimate' = the area model, 'maps' = Google Routes, 'manual' = typed in (with a reason).
  distance_source  text not null default 'estimate' check (distance_source in ('estimate', 'maps', 'manual')),
  override_reason  text,
  -- The job this leg belongs to (incoming: arriving at it; outgoing: leaving it).
  booking_id       text references public.bookings(id) on delete set null,
  report_id        uuid references public.inspection_reports(id) on delete set null,
  -- Outgoing to the next job: which one.
  next_booking_id  text references public.bookings(id) on delete set null,
  created_by       uuid references public.inspector_profiles(id) on delete set null,
  created_at       timestamptz not null default now(),
  updated_at       timestamptz not null default now()
);

create index if not exists travel_legs_day_idx on public.travel_legs (inspector_id, work_date, seq);
create index if not exists travel_legs_date_idx on public.travel_legs (work_date);
-- One incoming and one outgoing leg per job and person → re-saving replaces,
-- never duplicates. (An earlier draft keyed these on the booking alone, which
-- would stop a trainee recording their drive to a training inspection.)
drop index if exists public.travel_legs_incoming_uidx;
drop index if exists public.travel_legs_outgoing_uidx;
create unique index if not exists travel_legs_incoming_person_uidx on public.travel_legs (booking_id, inspector_id) where direction = 'incoming' and booking_id is not null;
create unique index if not exists travel_legs_outgoing_person_uidx on public.travel_legs (booking_id, inspector_id) where direction = 'outgoing' and booking_id is not null;

drop trigger if exists trg_travel_legs_updated on public.travel_legs;
create trigger trg_travel_legs_updated
  before update on public.travel_legs
  for each row execute function public.set_updated_at();

alter table public.travel_legs enable row level security;

-- Inspectors READ their own legs; they write them only through save_job_travel
-- below (which enforces the job, the person and the draft report). A direct
-- write policy would let anyone add or inflate km via PostgREST — and leg km
-- is money (the fuel allowance offsets the Alaan recovery in payroll). Admins
-- and the manager see and correct everyone's.
drop policy if exists travel_legs_admin_all on public.travel_legs;
create policy travel_legs_admin_all on public.travel_legs
  for all to authenticated
  using ((select public.is_admin())) with check ((select public.is_admin()));

drop policy if exists travel_legs_own on public.travel_legs;
create policy travel_legs_own on public.travel_legs
  for select to authenticated
  using (inspector_id = (select auth.uid()));

revoke all on public.travel_legs from anon;

-- Save a job's travel in one go (the report's Travel card): replaces that
-- person's incoming + outgoing legs on the job atomically, so a retry on a
-- weak signal is safe.
--   * The job's report: the assigned inspector (while the report is a draft)
--     or an admin; the legs are the assigned inspector's.
--   * A trainee's training report on the job (p.training_report_id, 037): the
--     session's trainee (while that report is a draft) or an admin; the legs
--     are the trainee's — they drive their own car to the session. This branch
--     only runs when a training report id is passed, so it needs 037 only then.
create or replace function public.save_job_travel(p jsonb)
returns void
language plpgsql
volatile
security definer
set search_path = public
as $$
declare
  v_booking   text := p->>'booking_id';
  v_training  uuid := nullif(p->>'training_report_id', '')::uuid;
  v_inspector uuid;
  v_report    uuid;
  v_status    text;
  v_leg       jsonb;
begin
  select assigned_inspector, report_id into v_inspector, v_report from public.bookings where id = v_booking;
  if not found then
    raise exception 'NOT_FOUND';
  end if;

  if v_training is not null then
    -- The trainee of a live session on this booking, writing their own training report.
    select r.inspector_id, r.status into v_inspector, v_status
    from public.inspection_reports r
    join public.training_sessions s on s.id = r.training_session_id
    where r.id = v_training
      and r.report_role = 'training'
      and s.booking_id = v_booking
      and s.cancelled_at is null
      and s.trainee_id = r.inspector_id;
    if v_inspector is null then
      raise exception 'NOT_THIS_JOB';
    end if;
    v_report := v_training;
  else
    if v_inspector is null then
      raise exception 'NOT_ASSIGNED';
    end if;
    if v_report is not null then
      select status into v_status from public.inspection_reports where id = v_report;
    end if;
  end if;

  if not (public.is_admin() or v_inspector = auth.uid()) then
    raise exception 'FORBIDDEN';
  end if;
  if v_status = 'completed' and not public.is_admin() then
    raise exception 'REPORT_COMPLETED';
  end if;

  delete from public.travel_legs where booking_id = v_booking and inspector_id = v_inspector and direction in ('incoming', 'outgoing');
  for v_leg in select * from jsonb_array_elements(coalesce(p->'legs', '[]'::jsonb)) loop
    -- Only the job's own two legs: they are what the delete above replaces, so
    -- a 'manual' leg sent here would pile up on every retry. (Admins add manual
    -- trips straight into the table.)
    if coalesce(v_leg->>'direction', '') not in ('incoming', 'outgoing') then
      raise exception 'BAD_LEG';
    end if;
    insert into public.travel_legs (
      inspector_id, work_date, seq, direction, leg_type,
      from_label, from_lat, from_lng, to_label, to_lat, to_lng,
      distance_km, distance_source, override_reason,
      booking_id, report_id, next_booking_id, created_by
    ) values (
      v_inspector, (v_leg->>'work_date')::date, coalesce((v_leg->>'seq')::int, 0), v_leg->>'direction', v_leg->>'leg_type',
      v_leg->>'from_label', nullif(v_leg->>'from_lat', '')::double precision, nullif(v_leg->>'from_lng', '')::double precision,
      v_leg->>'to_label', nullif(v_leg->>'to_lat', '')::double precision, nullif(v_leg->>'to_lng', '')::double precision,
      (v_leg->>'distance_km')::numeric, coalesce(v_leg->>'distance_source', 'estimate'), nullif(v_leg->>'override_reason', ''),
      v_booking, v_report, nullif(v_leg->>'next_booking_id', ''), auth.uid()
    );
  end loop;
end;
$$;

revoke all on function public.save_job_travel(jsonb) from public, anon;
grant execute on function public.save_job_travel(jsonb) to authenticated;
