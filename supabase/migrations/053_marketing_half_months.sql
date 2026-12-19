-- ════════════════════════════════════════════════════════════════════════
-- 053 — Marketing in half months (client handover, 2026-12-19).
--
--   1. marketing_inquiries.quality: Good / Low intent / Irrelevant (optional).
--   2. marketing_period_spend: the ad spend typed for 1–15 and 16–end of each
--      month per channel, and Google's monthly agency fee. A typed figure
--      replaces that half's bank charges (marketing_spend) in every total; a
--      half nobody typed keeps counting its bank charges, so no history is lost.
--      A typed 0 is a real answer ("nothing spent"), not a missing one.
--      Who typed it is stamped by the database, never sent by the app.
--      The agency fee is the CEO's: the admin neither reads nor writes it.
--   3. marketing_report_comments: the CEO's comments printed at the end of a report.
--   4. push_subscriptions: the phones / browsers that asked for the admin's
--      "ad spend is due" notification. Each person sees only their own; the
--      daily reminder reads them with the service role.
--
-- A month finalized under 046 stays locked: typed figures are refused too.
--
-- SAFE FOR THE DEPLOYED APP: only adds (one nullable column, three tables).
-- Re-runnable. ROLLBACK: deploy/rollback/053_down.sql.
-- ════════════════════════════════════════════════════════════════════════

begin;

-- 1. Lead quality.
alter table public.marketing_inquiries add column if not exists quality text;
alter table public.marketing_inquiries drop constraint if exists marketing_inquiries_quality_check;
alter table public.marketing_inquiries
  add constraint marketing_inquiries_quality_check check (quality in ('good', 'low_intent', 'irrelevant'));

-- 2. Typed spend.
create table if not exists public.marketing_period_spend (
  month       date not null check (extract(day from month) = 1),
  channel     text not null check (channel in ('google', 'tiktok', 'meta')),
  -- ads_1 = 1–15, ads_2 = 16 to month end, agency_fee = the whole month.
  line        text not null check (line in ('ads_1', 'ads_2', 'agency_fee')),
  amount_aed  numeric(10, 2) not null check (amount_aed >= 0),
  entered_by  uuid references public.inspector_profiles(id) on delete set null,
  entered_as  text not null default 'admin' check (entered_as in ('admin', 'ceo')),
  entered_at  timestamptz not null default now(),
  primary key (month, channel, line),
  constraint marketing_period_spend_agency_google check (line <> 'agency_fee' or channel = 'google')
);

create or replace function public.stamp_marketing_period_spend()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if not public.closed_write_allowed() then
    if (tg_op in ('UPDATE', 'DELETE') and public.month_is_closed('marketing', old.month))
       or (tg_op in ('INSERT', 'UPDATE') and public.month_is_closed('marketing', new.month)) then
      raise exception 'MONTH_FINALIZED';
    end if;
  end if;
  if tg_op = 'DELETE' then
    return old;
  end if;
  if auth.uid() is not null then
    new.entered_by := auth.uid();
    new.entered_as := case when public.is_ceo() then 'ceo' else 'admin' end;
  end if;
  new.entered_at := now();
  return new;
end;
$$;

drop trigger if exists trg_marketing_period_spend on public.marketing_period_spend;
create trigger trg_marketing_period_spend
  before insert or update or delete on public.marketing_period_spend
  for each row execute function public.stamp_marketing_period_spend();

alter table public.marketing_period_spend enable row level security;
drop policy if exists marketing_period_spend_admin on public.marketing_period_spend;
create policy marketing_period_spend_admin on public.marketing_period_spend
  for all to authenticated
  using ((select public.is_admin()) and (line <> 'agency_fee' or (select public.is_ceo())))
  with check ((select public.is_admin()) and (line <> 'agency_fee' or (select public.is_ceo())));

-- 3. Comments on a report. period: '2026-12:mid' | '2026-12:h2' | '2026-12:end'.
create table if not exists public.marketing_report_comments (
  channel       text not null check (channel in ('google', 'tiktok', 'meta', 'all')),
  period        text not null check (period ~ '^[0-9]{4}-(0[1-9]|1[0-2]):(mid|h2|end)$'),
  lead_quality  text check (lead_quality in ('good', 'mixed', 'poor')),
  lead_note     text,
  notes         text,
  updated_by    uuid references public.inspector_profiles(id) on delete set null,
  updated_at    timestamptz not null default now(),
  primary key (channel, period)
);
alter table public.marketing_report_comments enable row level security;
drop policy if exists marketing_report_comments_ceo on public.marketing_report_comments;
create policy marketing_report_comments_ceo on public.marketing_report_comments
  for all to authenticated
  using ((select public.is_ceo())) with check ((select public.is_ceo()));

-- 4. Phone notifications.
create table if not exists public.push_subscriptions (
  endpoint    text primary key check (endpoint like 'https://%' and length(endpoint) <= 1000),
  user_id     uuid not null default auth.uid() references public.inspector_profiles(id) on delete cascade,
  p256dh      text not null check (length(p256dh) <= 200),
  auth        text not null check (length(auth) <= 100),
  created_at  timestamptz not null default now()
);
create index if not exists push_subscriptions_user_idx on public.push_subscriptions (user_id);
alter table public.push_subscriptions enable row level security;
drop policy if exists push_subscriptions_own on public.push_subscriptions;
create policy push_subscriptions_own on public.push_subscriptions
  for all to authenticated
  using (user_id = (select auth.uid())) with check (user_id = (select auth.uid()));

revoke all on public.marketing_period_spend, public.marketing_report_comments, public.push_subscriptions from anon;
grant select, insert, update, delete on public.marketing_period_spend, public.marketing_report_comments, public.push_subscriptions to authenticated;
grant all on public.marketing_period_spend, public.marketing_report_comments, public.push_subscriptions to service_role;

commit;
notify pgrst, 'reload schema';
