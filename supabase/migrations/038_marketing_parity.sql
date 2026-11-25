-- 038 — Marketing parity with the client mockup (v456): other marketing costs.
--
-- The mockup's "Add marketing cost" has four cost types (Ad spend · Agency fee ·
-- Creative / content · Other marketing) and four channels (Google · Meta ·
-- TikTok · Shared). 023 only allowed ads / agency_fee on google / tiktok / meta.
--
--   kind     + 'creative' (Creative / content) and 'other' (Other marketing)
--   channel  + 'shared'  (not tied to one channel: it comes off the blended
--                         "All channels" contribution, never a single channel's)
--
-- A shared cost is never an ad charge or the agency fee — those always belong to
-- a channel. Idempotent; the app reads and writes the 023 values unchanged, and
-- until this runs it refuses the new kinds / Shared with a clear message.

alter table public.marketing_spend drop constraint if exists marketing_spend_channel_check;
alter table public.marketing_spend
  add constraint marketing_spend_channel_check check (channel in ('google', 'tiktok', 'meta', 'shared'));

alter table public.marketing_spend drop constraint if exists marketing_spend_kind_check;
alter table public.marketing_spend
  add constraint marketing_spend_kind_check check (kind in ('ads', 'agency_fee', 'creative', 'other'));

alter table public.marketing_spend drop constraint if exists marketing_spend_shared_kind;
alter table public.marketing_spend
  add constraint marketing_spend_shared_kind check (channel <> 'shared' or kind in ('creative', 'other'));
