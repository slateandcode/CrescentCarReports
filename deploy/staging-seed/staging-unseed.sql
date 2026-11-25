-- STAGING ONLY. Remove exactly what staging-seed.sql added (DEMO-* and 00000000-0000-4000-9000-* rows).
select set_config('app.allow_closed_write', 'on', true), set_config('app.allow_paid_write', 'on', true);
delete from public.cash_transfer_items where booking_id like 'DEMO-%';
delete from public.cash_transfers where id::text like '00000000-0000-4000-9000-%';
delete from public.marketing_inquiries where id::text like '00000000-0000-4000-9000-%';
delete from public.travel_legs where id::text like '00000000-0000-4000-9000-%';
delete from public.customer_notices where booking_id like 'DEMO-%';
delete from public.bookings where id like 'DEMO-%';
delete from public.alpha_invoice_items where report_id in (select id from public.inspection_reports where report_reference like 'DEMO-%');
delete from public.inspection_reports where report_reference like 'DEMO-%';
delete from public.meal_claims where id::text like '00000000-0000-4000-9000-%';
delete from public.marketing_spend where reference = 'DEMO';
delete from public.operating_costs where id::text like '00000000-0000-4000-9000-%';
delete from public.ceo_tasks where id::text like '00000000-0000-4000-9000-%';
delete from public.fuel_card_spend where month = '2026-10-01';
delete from public.payroll_adjustments where month = '2026-10-01' and reason = 'Covered an extra Saturday';
select 'staging unseeded' as status;
