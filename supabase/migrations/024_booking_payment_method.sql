-- 024 — How a booking is paid, and on-site cash collection.
--
-- Shared by Bookings (Finish booking: online link / cash / invoice), Cash control
-- (what inspectors still need to collect and are holding) and P&L (revenue).
-- Existing rows default to 'online' — every booking so far came through the
-- website's Stripe checkout or was a manual booking paid offline.

alter table public.bookings
  add column if not exists payment_method text not null default 'online'
    check (payment_method in ('online', 'cash', 'invoice')),
  -- Cash jobs: the inspector confirms collection before starting the report
  -- (the "cash gate"); the money then counts as held by that inspector until a
  -- handover is confirmed in Cash control.
  add column if not exists cash_collected_at timestamptz,
  add column if not exists cash_collected_by uuid references public.inspector_profiles(id) on delete set null,
  -- Where the customer found Crescent (Marketing attribution for manual bookings).
  add column if not exists customer_source text
    check (customer_source in ('google', 'tiktok', 'meta', 'referral', 'alpha', 'direct', 'other'));

create index if not exists bookings_cash_open_idx on public.bookings (payment_method, cash_collected_at)
  where payment_method = 'cash';
