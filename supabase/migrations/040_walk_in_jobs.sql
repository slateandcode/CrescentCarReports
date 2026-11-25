-- 040 — Walk-in jobs (decision D1: every customer report links to a job).
--
-- A report started from "Choose a package" without a booking now creates its
-- job implicitly: price, how the customer paid, the inspector, today's time.
-- Revenue, cash custody, the source question and the Travel card then work
-- exactly as for a booked job. The customer and vehicle are filled from the
-- report when it's completed (the inspector types them in the report).
--
-- Needs 032 first (any quarter-hour slot_time, no single-slot index).

alter table public.bookings add column if not exists walk_in boolean not null default false;

comment on column public.bookings.walk_in is
  'Created implicitly by a report started without a booking (D1). Customer + vehicle are copied from the report on completion.';
