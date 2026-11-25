-- 036 — Meal claims (client mockup v343, confirmed in v456).
--
-- An inspector with a gap of 2 hours or more between jobs, where a home break
-- isn't allowed, may claim what they actually spent on a meal:
--   * up to AED 15, once a day, with a receipt dated that day;
--   * the receipt (JPG / PNG / PDF, 1 MB at most) goes to the private
--     `meal-receipts` bucket, in the claimant's own folder;
--   * the manager (Khalid) reviews everyone else's claims; only the CEO
--     reviews the manager's — and nobody reviews their own;
--   * an approved claim is paid with its own month's payroll, or — when that
--     month is already marked paid (payroll_payments, 029) — the next month
--     that isn't. Net payable = max(0, gross − fuel recovery) + approved meals
--     (lib/payroll.ts).
-- The scheduling engine's verdict for that day (planDay → mealGaps) is stored
-- in gap_minutes at submission, as a hint for the reviewer — it never blocks.
--
-- Depends on 029 (payroll_payments) and 031 (is_admin covers the manager,
-- is_ceo, is_manager). The app reads a missing table as "no claims", so it
-- keeps working until this runs.
--
-- NOT applied yet — review, then run after 031 (and 034–035).

-- 1. Table ─────────────────────────────────────────────────────────────────
create table if not exists public.meal_claims (
  id              uuid primary key default gen_random_uuid(),
  inspector_id    uuid not null references public.inspector_profiles(id) on delete cascade,
  -- The day of the meal (= the receipt's date).
  claim_date      date not null,
  -- The job before the gap, when the claim came from My Jobs (optional).
  booking_id      text references public.bookings(id) on delete set null,
  -- The engine's 2-hour gap that day (minutes); null when none was found.
  gap_minutes     integer check (gap_minutes is null or (gap_minutes >= 0 and gap_minutes <= 1440)),
  -- What the receipt says, and what's reimbursed: least(spent, 15).
  spent_aed       numeric(8, 2) not null check (spent_aed > 0 and spent_aed <= 1000),
  amount_aed      numeric(6, 2) not null check (amount_aed > 0 and amount_aed <= 15),
  -- meal-receipts/<inspector id>/<file>
  receipt_path    text not null check (char_length(receipt_path) between 3 and 200),
  -- SHA-256 of the receipt file: the same receipt can't be claimed twice.
  receipt_sha256  text check (receipt_sha256 is null or receipt_sha256 ~ '^[0-9a-f]{64}$'),
  status          text not null default 'pending' check (status in ('pending', 'approved', 'rejected')),
  reviewed_by     uuid references public.inspector_profiles(id) on delete set null,
  reviewed_at     timestamptz,
  -- The payroll month it's paid in (first day of the month).
  payroll_month   date check (payroll_month is null or extract(day from payroll_month) = 1),
  -- The claimant's note, or the reviewer's reason (a rejection always has one).
  note            text check (note is null or char_length(note) <= 300),
  created_at      timestamptz not null default now(),
  check (amount_aed <= spent_aed),
  check ((status = 'pending') = (reviewed_at is null))
);

create index if not exists meal_claims_inspector_idx on public.meal_claims (inspector_id, claim_date desc);
create index if not exists meal_claims_payroll_idx on public.meal_claims (payroll_month) where status = 'approved';
create index if not exists meal_claims_pending_idx on public.meal_claims (claim_date) where status = 'pending';
-- Once a day: a rejected claim can be filed again.
create unique index if not exists meal_claims_one_per_day_uidx on public.meal_claims (inspector_id, claim_date) where status <> 'rejected';
create unique index if not exists meal_claims_receipt_sha_uidx on public.meal_claims (receipt_sha256) where receipt_sha256 is not null and status <> 'rejected';

-- 2. Inserts are normalised: the amount, the month and a clean review state ──
create or replace function public.meal_claims_before_insert()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  new.amount_aed    := least(15, round(new.spent_aed, 2));
  new.payroll_month := date_trunc('month', new.claim_date)::date;
  new.status        := 'pending';
  new.reviewed_by   := null;
  new.reviewed_at   := null;
  new.created_at    := now();
  return new;
end;
$$;

drop trigger if exists trg_meal_claims_before_insert on public.meal_claims;
create trigger trg_meal_claims_before_insert
  before insert on public.meal_claims
  for each row execute function public.meal_claims_before_insert();

-- 3. RLS ───────────────────────────────────────────────────────────────────
alter table public.meal_claims enable row level security;

-- Read: your own claims; the CEO and the manager read everyone's.
drop policy if exists meal_claims_select on public.meal_claims;
create policy meal_claims_select on public.meal_claims
  for select to authenticated
  using (inspector_id = (select auth.uid()) or (select public.is_admin()));

-- File: only for yourself, for today or earlier (Dubai), with your own receipt.
drop policy if exists meal_claims_insert_own on public.meal_claims;
create policy meal_claims_insert_own on public.meal_claims
  for insert to authenticated
  with check (
    inspector_id = (select auth.uid())
    and claim_date <= (now() at time zone 'Asia/Dubai')::date
    and claim_date >= (now() at time zone 'Asia/Dubai')::date - 45
    and receipt_path like (select auth.uid())::text || '/%'
  );

-- Withdraw: your own claim, while nobody has reviewed it.
drop policy if exists meal_claims_delete_own_pending on public.meal_claims;
create policy meal_claims_delete_own_pending on public.meal_claims
  for delete to authenticated
  using (inspector_id = (select auth.uid()) and status = 'pending');

-- No UPDATE policy: reviews go through review_meal_claim() below.
revoke all on public.meal_claims from anon;

-- 4. Review ────────────────────────────────────────────────────────────────
create or replace function public.review_meal_claim(p_id uuid, p_approve boolean, p_note text default null)
returns public.meal_claims
language plpgsql
volatile
security definer
set search_path = public
as $$
declare
  v_uid     uuid := auth.uid();
  v_claim   public.meal_claims;
  v_manager boolean;
  v_month   date;
  v_note    text := nullif(trim(coalesce(p_note, '')), '');
  i         integer := 0;
begin
  if v_uid is null or not public.is_admin() then
    raise exception 'FORBIDDEN';
  end if;

  select * into v_claim from public.meal_claims where id = p_id for update;
  if not found then
    raise exception 'NOT_FOUND';
  end if;
  if v_claim.status <> 'pending' then
    raise exception 'NOT_PENDING';
  end if;
  if v_claim.inspector_id = v_uid then
    raise exception 'OWN_CLAIM';
  end if;
  select coalesce(is_manager, false) into v_manager from public.inspector_profiles where id = v_claim.inspector_id;
  if coalesce(v_manager, false) and not public.is_ceo() then
    raise exception 'CEO_ONLY';
  end if;
  if not coalesce(p_approve, false) and (v_note is null or char_length(v_note) < 3) then
    raise exception 'REASON_REQUIRED';
  end if;

  v_month := v_claim.payroll_month;
  if coalesce(p_approve, false) then
    -- Its own month, or the next month not yet marked paid for this person.
    v_month := date_trunc('month', v_claim.claim_date)::date;
    while i < 120 and exists (
      select 1 from public.payroll_payments where inspector_id = v_claim.inspector_id and month = v_month
    ) loop
      v_month := (v_month + interval '1 month')::date;
      i := i + 1;
    end loop;
  end if;

  update public.meal_claims
     set status        = case when coalesce(p_approve, false) then 'approved' else 'rejected' end,
         reviewed_by   = v_uid,
         reviewed_at   = now(),
         payroll_month = v_month,
         note          = coalesce(left(v_note, 300), note)
   where id = p_id
  returning * into v_claim;
  return v_claim;
end;
$$;

revoke all on function public.review_meal_claim(uuid, boolean, text) from public, anon;
grant execute on function public.review_meal_claim(uuid, boolean, text) to authenticated;

-- 5. Receipts bucket: private, 1 MB, JPG / PNG / PDF ───────────────────────
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('meal-receipts', 'meal-receipts', false, 1048576, array['image/jpeg', 'image/png', 'application/pdf'])
on conflict (id) do update
  set public = false,
      file_size_limit = excluded.file_size_limit,
      allowed_mime_types = excluded.allowed_mime_types;

-- Upload only into your own folder (meal-receipts/<your id>/…). No overwrite.
drop policy if exists meal_receipts_insert_own on storage.objects;
create policy meal_receipts_insert_own on storage.objects
  for insert to authenticated
  with check (
    bucket_id = 'meal-receipts'
    and (storage.foldername(name))[1] = (select auth.uid())::text
  );

-- Read: your own receipts; the CEO and the manager read everyone's (to review).
drop policy if exists meal_receipts_read on storage.objects;
create policy meal_receipts_read on storage.objects
  for select to authenticated
  using (
    bucket_id = 'meal-receipts'
    and ((storage.foldername(name))[1] = (select auth.uid())::text or (select public.is_admin()))
  );

-- Delete: your own receipt, unless a reviewed claim relies on it (evidence stays).
drop policy if exists meal_receipts_delete_own on storage.objects;
create policy meal_receipts_delete_own on storage.objects
  for delete to authenticated
  using (
    bucket_id = 'meal-receipts'
    and (storage.foldername(name))[1] = (select auth.uid())::text
    and not exists (
      select 1 from public.meal_claims c where c.receipt_path = objects.name and c.status <> 'pending'
    )
  );
