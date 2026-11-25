-- 037 — Training sessions (client mockup v456: v281–v302, v316–v319, v335–v340).
--
-- Until now a "paired inspection" was inferred after the fact: two completed
-- reports on the same car (lib/training.ts). The client's flow makes the
-- pairing explicit and up front:
--
--   1. The CEO or the manager assigns a TRAINEE to an upcoming, confirmed,
--      already-assigned booking. The booking's inspector is the MAIN
--      inspector. No shadow booking is created: the trainee's schedule reads
--      the session (bookings stay clean for money, dispatch and P&L).
--   2. Both write an independent report on the same car. The main one is the
--      customer's report (report_role 'customer'); the trainee's is internal
--      (report_role 'training'). Every checklist item must be answered on
--      both before either can be submitted (enforced in the app).
--   3. Once both are submitted the app compares them item by item. Per
--      difference the trainer records a decision WITH a reason
--      (training_reviews). A difference counts as reviewed only with both.
--   4. Releasing the feedback (all differences reviewed) snapshots the
--      summary, scorecard and reviewed items (training_feedback_releases).
--      The trainee sees nothing before that. They open it, acknowledge the
--      summary and every reviewed section (training_feedback_acks), then
--      mark it read. Re-releasing creates a new revision, so the
--      acknowledgements start again.
--
-- Historical pairs stay as they are: the app keeps inferring them from
-- completed reports that have no session ("past pairs", read-only).
-- booking_id is nullable so they can be backfilled as sessions later.
--
-- NOT applied yet — review, then run after 036.

-- ── Sessions ────────────────────────────────────────────────────────────────

create table if not exists public.training_sessions (
  id                 uuid primary key default gen_random_uuid(),
  -- The customer booking the pair inspects (null only for backfilled history).
  booking_id         text references public.bookings(id) on delete set null,
  main_inspector_id  uuid not null references public.inspector_profiles(id) on delete cascade,
  trainee_id         uuid not null references public.inspector_profiles(id) on delete cascade,
  main_report_id     uuid unique references public.inspection_reports(id) on delete set null,
  trainee_report_id  uuid unique references public.inspection_reports(id) on delete set null,
  -- The trainer's working draft of the performance summary (AI or typed),
  -- copied into the release snapshot when the feedback is released.
  summary_draft      text,
  summary_source     text check (summary_source in ('ai', 'template', 'edited')),
  summary_updated_at timestamptz,
  created_by         uuid references public.inspector_profiles(id) on delete set null,
  created_at         timestamptz not null default now(),
  cancelled_at       timestamptz,
  constraint training_sessions_two_people check (main_inspector_id <> trainee_id),
  constraint training_sessions_two_reports check (main_report_id is null or trainee_report_id is null or main_report_id <> trainee_report_id)
);

-- One live session per booking (a cancelled one can be replaced).
create unique index if not exists training_sessions_booking_uidx
  on public.training_sessions (booking_id)
  where booking_id is not null and cancelled_at is null;
create index if not exists training_sessions_trainee_idx on public.training_sessions (trainee_id, created_at desc);
create index if not exists training_sessions_main_idx on public.training_sessions (main_inspector_id, created_at desc);

-- ── Reports: customer vs training, and the session they belong to ──────────

alter table public.inspection_reports
  add column if not exists report_role text not null default 'customer',
  add column if not exists training_session_id uuid references public.training_sessions(id) on delete set null;

do $$
begin
  if not exists (select 1 from pg_constraint where conname = 'inspection_reports_report_role_check') then
    alter table public.inspection_reports
      add constraint inspection_reports_report_role_check check (report_role in ('customer', 'training'));
  end if;
end $$;

create index if not exists inspection_reports_training_session_idx
  on public.inspection_reports (training_session_id) where training_session_id is not null;
create index if not exists inspection_reports_training_role_idx
  on public.inspection_reports (inspection_date) where report_role = 'training';

-- Only the CEO / manager (or the app's service role) may change which session
-- a report belongs to, or turn a customer report into a training one. An
-- inspector inserting their own report may only link it to a live session
-- they are part of, on their own side.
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
    if new.report_role = 'training' then
      raise exception 'TRAINING_NEEDS_SESSION';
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

revoke all on function public.guard_report_training_link() from public, anon;

drop trigger if exists trg_inspection_reports_training_link on public.inspection_reports;
create trigger trg_inspection_reports_training_link
  before insert or update of report_role, training_session_id on public.inspection_reports
  for each row execute function public.guard_report_training_link();

-- ── Trainer decisions (one per differing checklist item) ───────────────────

create table if not exists public.training_reviews (
  id          uuid primary key default gen_random_uuid(),
  session_id  uuid not null references public.training_sessions(id) on delete cascade,
  -- '<section id>:<item id>', e.g. 'engine-bay:oil-leak' or 'exterior-paint:bonnet'.
  item_key    text not null check (char_length(item_key) between 3 and 160),
  decision    text not null check (decision in ('main', 'trainee', 'both', 'recheck')),
  -- Why: required. A row exists only once the trainer has given both.
  reason      text not null check (char_length(btrim(reason)) > 0 and char_length(reason) <= 2000),
  decided_by  uuid references public.inspector_profiles(id) on delete set null,
  updated_at  timestamptz not null default now(),
  unique (session_id, item_key)
);

drop trigger if exists trg_training_reviews_updated on public.training_reviews;
create trigger trg_training_reviews_updated
  before update on public.training_reviews
  for each row execute function public.set_updated_at();

-- ── Released feedback ──────────────────────────────────────────────────────

create table if not exists public.training_feedback_releases (
  id                 uuid primary key default gen_random_uuid(),
  session_id         uuid not null references public.training_sessions(id) on delete cascade,
  revision           integer not null check (revision > 0),
  released_by        uuid references public.inspector_profiles(id) on delete set null,
  released_at        timestamptz not null default now(),
  -- Exactly what the trainee reads: summary, scorecard and every reviewed
  -- difference with the trainer's decision and reason, frozen at release.
  summary_snapshot   jsonb not null default '{}'::jsonb,
  -- What must be acknowledged before it counts as read: 'summary' plus
  -- 'section:<section id>' for every section with a reviewed difference.
  required_sections  text[] not null default '{}',
  opened_at          timestamptz,
  read_at            timestamptz,
  unique (session_id, revision)
);

create index if not exists training_feedback_releases_session_idx
  on public.training_feedback_releases (session_id, revision desc);

create table if not exists public.training_feedback_acks (
  release_id       uuid not null references public.training_feedback_releases(id) on delete cascade,
  section_key      text not null check (char_length(section_key) between 1 and 120),
  acknowledged_at  timestamptz not null default now(),
  primary key (release_id, section_key)
);

-- The trainee marks their latest release opened / read. Read needs every
-- required section acknowledged first. Returns the stamp it set.
create or replace function public.training_feedback_mark(p_release uuid, p_state text)
returns timestamptz
language plpgsql
security definer
set search_path = public
as $$
declare
  v_session   uuid;
  v_trainee   uuid;
  v_revision  integer;
  v_opened    timestamptz;
  v_required  text[];
  v_missing   integer;
  v_at        timestamptz;
begin
  select r.session_id, s.trainee_id, r.revision, r.opened_at, r.required_sections
    into v_session, v_trainee, v_revision, v_opened, v_required
  from public.training_feedback_releases r
  join public.training_sessions s on s.id = r.session_id
  where r.id = p_release;

  if v_session is null or v_trainee is distinct from auth.uid() then
    raise exception 'FORBIDDEN';
  end if;
  if exists (
    select 1 from public.training_feedback_releases x
    where x.session_id = v_session and x.revision > v_revision
  ) then
    raise exception 'SUPERSEDED';
  end if;

  if p_state = 'opened' then
    update public.training_feedback_releases
       set opened_at = coalesce(opened_at, now())
     where id = p_release
    returning opened_at into v_at;
    return v_at;
  elsif p_state = 'read' then
    if v_opened is null then
      raise exception 'NOT_OPENED';
    end if;
    select count(*) into v_missing
    from unnest(v_required) as k(key)
    where not exists (
      select 1 from public.training_feedback_acks a
      where a.release_id = p_release and a.section_key = k.key
    );
    if v_missing > 0 then
      raise exception 'ACK_MISSING';
    end if;
    update public.training_feedback_releases
       set read_at = coalesce(read_at, now())
     where id = p_release
    returning read_at into v_at;
    return v_at;
  end if;
  raise exception 'BAD_STATE';
end;
$$;

revoke all on function public.training_feedback_mark(uuid, text) from public, anon;
grant execute on function public.training_feedback_mark(uuid, text) to authenticated, service_role;

-- ── Row-level security ─────────────────────────────────────────────────────

alter table public.training_sessions enable row level security;
alter table public.training_reviews enable row level security;
alter table public.training_feedback_releases enable row level security;
alter table public.training_feedback_acks enable row level security;

-- CEO and manager: everything.
drop policy if exists training_sessions_admin_all on public.training_sessions;
create policy training_sessions_admin_all on public.training_sessions
  for all to authenticated
  using ((select public.is_admin())) with check ((select public.is_admin()));

drop policy if exists training_reviews_admin_all on public.training_reviews;
create policy training_reviews_admin_all on public.training_reviews
  for all to authenticated
  using ((select public.is_admin())) with check ((select public.is_admin()));

drop policy if exists training_releases_admin_all on public.training_feedback_releases;
create policy training_releases_admin_all on public.training_feedback_releases
  for all to authenticated
  using ((select public.is_admin())) with check ((select public.is_admin()));

drop policy if exists training_acks_admin_all on public.training_feedback_acks;
create policy training_acks_admin_all on public.training_feedback_acks
  for all to authenticated
  using ((select public.is_admin())) with check ((select public.is_admin()));

-- The main inspector and the trainee read their own sessions.
drop policy if exists training_sessions_people_read on public.training_sessions;
create policy training_sessions_people_read on public.training_sessions
  for select to authenticated
  using (main_inspector_id = (select auth.uid()) or trainee_id = (select auth.uid()));

-- The main inspector reads the trainer's decisions on their sessions. The
-- trainee never reads live decisions: they get the released snapshot.
drop policy if exists training_reviews_main_read on public.training_reviews;
create policy training_reviews_main_read on public.training_reviews
  for select to authenticated
  using (exists (
    select 1 from public.training_sessions s
    where s.id = session_id and s.main_inspector_id = (select auth.uid())
  ));

-- Releases are, by definition, released feedback: the trainee and the main
-- inspector of the session can read them.
drop policy if exists training_releases_people_read on public.training_feedback_releases;
create policy training_releases_people_read on public.training_feedback_releases
  for select to authenticated
  using (exists (
    select 1 from public.training_sessions s
    where s.id = session_id
      and (s.trainee_id = (select auth.uid()) or s.main_inspector_id = (select auth.uid()))
  ));

-- The trainee reads and adds acknowledgements on their own, opened, unread,
-- latest release — only for sections that release asks for.
drop policy if exists training_acks_trainee_read on public.training_feedback_acks;
create policy training_acks_trainee_read on public.training_feedback_acks
  for select to authenticated
  using (exists (
    select 1
    from public.training_feedback_releases r
    join public.training_sessions s on s.id = r.session_id
    where r.id = release_id and s.trainee_id = (select auth.uid())
  ));

drop policy if exists training_acks_trainee_insert on public.training_feedback_acks;
create policy training_acks_trainee_insert on public.training_feedback_acks
  for insert to authenticated
  with check (exists (
    select 1
    from public.training_feedback_releases r
    join public.training_sessions s on s.id = r.session_id
    where r.id = release_id
      and s.trainee_id = (select auth.uid())
      and r.opened_at is not null
      and r.read_at is null
      and section_key = any (r.required_sections)
      and not exists (
        select 1 from public.training_feedback_releases x
        where x.session_id = r.session_id and x.revision > r.revision
      )
  ));

revoke all on public.training_sessions from anon;
revoke all on public.training_reviews from anon;
revoke all on public.training_feedback_releases from anon;
revoke all on public.training_feedback_acks from anon;

-- inspector_is_free (032) for the website and settle_paid_capacity: a trainee
-- shadowing a session is busy for that job's time too (the app's engine already
-- knows — lib/schedule-data.ts adds training-busy items). Same signature as 032.
create or replace function public.inspector_is_free(
  p_inspector uuid, p_date date, p_start integer, p_dur integer, p_exclude text default null)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select not exists (
    select 1
      from public.bookings b
     where b.inspection_date = p_date
       and b.id is distinct from p_exclude
       and (
             (b.assigned_inspector = p_inspector
               and b.booking_status in ('paid_new', 'time_confirmed', 'inspection_in_progress', 'report_sent'))
          or (b.hold_inspector = p_inspector
               and b.booking_status = 'pending_payment'
               and b.hold_expires_at > now())
          or (b.hold_inspector = p_inspector
               and b.assigned_inspector is null
               and b.booking_status in ('paid_new', 'time_confirmed'))
           )
       and public.slot_minutes(b.slot_time) < p_start + p_dur
       and p_start < public.slot_minutes(b.slot_time) + public.booking_minutes(b.customer_source)
  )
  and not exists (
    select 1
      from public.training_sessions s
      join public.bookings b on b.id = s.booking_id
     where s.trainee_id = p_inspector
       and s.cancelled_at is null
       and b.inspection_date = p_date
       and b.id is distinct from p_exclude
       and b.booking_status <> 'cancelled'
       and public.slot_minutes(b.slot_time) < p_start + p_dur
       and p_start < public.slot_minutes(b.slot_time) + public.booking_minutes(b.customer_source)
  );
$$;
revoke all on function public.inspector_is_free(uuid, date, integer, integer, text) from public, anon, authenticated;
