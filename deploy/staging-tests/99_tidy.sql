-- STAGING ONLY. After a test run: remove the runs' fixtures and leftovers and suspend the QA accounts,
-- so the hand-testing data (DEMO-*, staging-seed.sql) is all that shows. 00_setup.sql re-activates them next run.
select set_config('app.allow_closed_write', 'on', true), set_config('app.allow_paid_write', 'on', true);

-- Bookings the suites create (QA-*, STG-*, "Staging … Customer", "QA …"), with what hangs off them.
create temp table tidy_b on commit drop as
  select id from public.bookings
   where id like 'QA-%' or id like 'STG-%' or customer_name like 'QA %' or customer_name like 'Staging % Customer' or customer_name in ('Staging Cash Lot', 'QA Travel');
delete from public.cash_transfer_items where booking_id in (select id from tidy_b);
delete from public.cash_transfers t where not exists (select 1 from public.cash_transfer_items i where i.transfer_id = t.id) and (t.note is distinct from 'Month-end cash');
delete from public.customer_notices where booking_id in (select id from tidy_b);
delete from public.travel_legs where booking_id in (select id from tidy_b);
delete from public.meal_claims where booking_id in (select id from tidy_b);
delete from public.bookings where id in (select id from tidy_b);

-- Reports: QA fixtures and the suites' throwaway reports (never the DEMO ones).
delete from public.alpha_invoice_items where report_id in (select id from public.inspection_reports where report_reference like 'QA-%');
delete from public.inspection_reports where report_reference like 'QA-%'
   or (report_reference not like 'DEMO-%' and inspector_id in ('00000000-0000-4000-8000-0000000000a1','00000000-0000-4000-8000-0000000000b1','00000000-0000-4000-8000-0000000000b2','00000000-0000-4000-8000-0000000000d1','23fe223f-2cc9-4622-ab1e-f25543568f9b'));
delete from public.alpha_invoices where invoice_number like 'QA-%' or customer_name like 'QA %';

-- Money rows the suites add.
delete from public.payroll_payments where inspector_id in ('00000000-0000-4000-8000-0000000000a1','00000000-0000-4000-8000-0000000000b1','00000000-0000-4000-8000-0000000000b2','00000000-0000-4000-8000-0000000000d1');
delete from public.payroll_settings where inspector_id in ('00000000-0000-4000-8000-0000000000a1','00000000-0000-4000-8000-0000000000b1','00000000-0000-4000-8000-0000000000b2','00000000-0000-4000-8000-0000000000d1');
delete from public.operating_costs where description like 'QA%' or description like 'Alaan · Staging Inspector%';
delete from public.ceo_tasks where title like 'QA %' or title like 'Staging test task%' or title = 'Demo check task';
delete from public.month_close where finalized_by = '00000000-0000-4000-8000-0000000000c1';
delete from public.meal_claims where note is distinct from 'DEMO' and receipt_path like 'qa/%';

-- QA accounts out of the team lists.
update public.inspector_profiles set status = 'suspended' where id in ('00000000-0000-4000-8000-0000000000c1', '00000000-0000-4000-8000-0000000000a1','00000000-0000-4000-8000-0000000000b1','00000000-0000-4000-8000-0000000000b2','00000000-0000-4000-8000-0000000000d1');

select 'tidy done' as status;
