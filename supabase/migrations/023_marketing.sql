-- 023 — Business → Marketing: daily inquiry log, its follow-up history, and ad spend.
--
-- Admin-only throughout: marketing numbers and lead phone numbers are owner data,
-- inspectors never see them. Every table is RLS-gated on public.is_admin().
--
-- Attribution is computed in the app, not stored: an inquiry counts as "booked"
-- when its phone matches a paid booking made after it (or an admin marks it
-- booked). The optional booking_id records an explicit link.

create table if not exists public.marketing_inquiries (
  id                uuid primary key default gen_random_uuid(),
  received_at       timestamptz not null default now(),
  -- Digits-only, country code included (971501234567) — see lib/marketing.ts normalizePhone.
  phone             text not null check (phone ~ '^[0-9]{7,15}$'),
  source            text not null check (source in ('google', 'tiktok', 'meta', 'referral', 'other')),
  -- Only meaningful for social sources; paid-ad CAC counts 'paid' alone.
  ad_attribution    text check (ad_attribution in ('paid', 'organic', 'unsure')),
  contact_method    text not null check (contact_method in ('whatsapp', 'call', 'tiktok_dm', 'instagram_dm')),
  follow_up         text check (follow_up in ('called', 'no_answer', 'prefers_whatsapp', 'not_called_other')),
  follow_up_note    text,
  outcome           text not null default 'open' check (outcome in ('open', 'booked', 'lost')),
  lost_reason       text check (lost_reason in ('price', 'timing', 'booked_elsewhere', 'no_reply', 'other')),
  booking_id        text references public.bookings(id) on delete set null,
  -- Set at log time when the phone already belongs to a customer; such inquiries
  -- are kept but excluded from new-lead counts (CPL) and acquisition.
  is_returning      boolean not null default false,
  notes             text,
  created_by        uuid references public.inspector_profiles(id) on delete set null,
  created_at        timestamptz not null default now(),
  updated_at        timestamptz not null default now(),
  constraint marketing_inquiries_follow_up_note
    check (follow_up is distinct from 'not_called_other' or coalesce(btrim(follow_up_note), '') <> ''),
  constraint marketing_inquiries_lost_reason
    check (outcome = 'lost' or lost_reason is null)
);

create index if not exists marketing_inquiries_received_idx on public.marketing_inquiries (received_at desc);
create index if not exists marketing_inquiries_phone_idx on public.marketing_inquiries (phone);

-- Timeline: every follow-up change is a call attempt, plus outcome/edit stamps.
create table if not exists public.marketing_inquiry_events (
  id          uuid primary key default gen_random_uuid(),
  inquiry_id  uuid not null references public.marketing_inquiries(id) on delete cascade,
  kind        text not null check (kind in ('logged', 'follow_up', 'outcome', 'edit')),
  value       text,
  note        text,
  at          timestamptz not null default now(),
  by          uuid references public.inspector_profiles(id) on delete set null
);

create index if not exists marketing_inquiry_events_inquiry_idx on public.marketing_inquiry_events (inquiry_id, at);

-- Ad spend exactly as it appears on the bank statement, plus the agency retainer.
create table if not exists public.marketing_spend (
  id           uuid primary key default gen_random_uuid(),
  channel      text not null check (channel in ('google', 'tiktok', 'meta')),
  kind         text not null default 'ads' check (kind in ('ads', 'agency_fee')),
  charge_date  date not null,
  amount_aed   numeric(10, 2) not null check (amount_aed > 0),
  reference    text,
  created_by   uuid references public.inspector_profiles(id) on delete set null,
  created_at   timestamptz not null default now()
);

create index if not exists marketing_spend_date_idx on public.marketing_spend (charge_date desc);

create or replace function public.marketing_touch_updated_at()
returns trigger language plpgsql set search_path = '' as $$
begin
  new.updated_at := now();
  return new;
end $$;

drop trigger if exists marketing_inquiries_touch on public.marketing_inquiries;
create trigger marketing_inquiries_touch before update on public.marketing_inquiries
  for each row execute function public.marketing_touch_updated_at();

alter table public.marketing_inquiries enable row level security;
alter table public.marketing_inquiry_events enable row level security;
alter table public.marketing_spend enable row level security;

create policy "marketing_inquiries_admin_all" on public.marketing_inquiries
  for all to authenticated
  using ((select public.is_admin())) with check ((select public.is_admin()));

create policy "marketing_inquiry_events_admin_all" on public.marketing_inquiry_events
  for all to authenticated
  using ((select public.is_admin())) with check ((select public.is_admin()));

create policy "marketing_spend_admin_all" on public.marketing_spend
  for all to authenticated
  using ((select public.is_admin())) with check ((select public.is_admin()));

revoke all on public.marketing_inquiries, public.marketing_inquiry_events, public.marketing_spend from anon;
