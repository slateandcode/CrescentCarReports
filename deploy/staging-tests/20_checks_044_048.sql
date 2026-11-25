-- STAGING ONLY. Behaviour checks for 044–048 (run after 00_setup.sql; phase name in :PHASE).
-- People: CEO c1, Khalid a1 (manager), Inspector One b1, Inspector Two b2, Trainee d1.
-- A scenario: later checks build on earlier ones, so run the file top to bottom.

-- ── Reset this file's fixtures (repair bypasses on: these are deliberate test cleanups) ──
select set_config('app.allow_closed_write', 'on', true), set_config('app.allow_paid_write', 'on', true);
delete from public.month_close where month in ('2026-08-01', '2026-09-01', '2026-10-01');
delete from public.month_close_events where month in ('2026-08-01', '2026-09-01', '2026-10-01');
delete from public.operating_costs where description like 'QA %' or description like 'Alaan · QA %' or bill_key = 'qa-bill';
delete from public.marketing_spend where reference like 'QA%';
delete from public.fuel_card_spend where inspector_id in ('00000000-0000-4000-8000-0000000000b1', '00000000-0000-4000-8000-0000000000b2');
delete from public.ceo_tasks where title like 'QA %';
delete from public.payroll_payments where inspector_id in ('00000000-0000-4000-8000-0000000000b1', '00000000-0000-4000-8000-0000000000b2');
delete from public.payroll_adjustments where inspector_id in ('00000000-0000-4000-8000-0000000000b1', '00000000-0000-4000-8000-0000000000b2');
delete from public.payroll_settings where inspector_id in ('00000000-0000-4000-8000-0000000000b1', '00000000-0000-4000-8000-0000000000b2');
delete from public.cash_receipt_voids where transfer->>'from_id' in ('00000000-0000-4000-8000-0000000000b1', '00000000-0000-4000-8000-0000000000b2');
delete from public.cash_transfers where from_id in ('00000000-0000-4000-8000-0000000000b1', '00000000-0000-4000-8000-0000000000b2');
delete from public.bookings where id like 'QA-CASH-%';
select set_config('app.allow_closed_write', '', true), set_config('app.allow_paid_write', '', true);

-- Cash fixtures: Inspector One collected two October jobs (299 on 5 Oct, 399 on 8 Oct) and has one
-- October job still to collect; plus one September job collected (for the finalized-month checks).
insert into public.bookings (id, customer_name, customer_phone, emirate, distance_class, address, car_make, car_model, car_year,
  inspection_date, slot_time, package_id, package_name, package_price, total_price, payment_status, booking_status, payment_method,
  assigned_inspector, cash_collected_at, cash_collected_by, cash_collected_amount)
values
  ('QA-CASH-1', 'QA Cash One', '+971500000101', 'Dubai', 'normal', 'JVC', 'Kia', 'Rio', '2020', '2026-10-05', '10:00', 'standard', 'Standard', 299, 299, 'manual', 'report_sent', 'cash',
   '00000000-0000-4000-8000-0000000000b1', '2026-10-05 12:00+04', '00000000-0000-4000-8000-0000000000b1', 299),
  ('QA-CASH-2', 'QA Cash Two', '+971500000102', 'Dubai', 'normal', 'Marina', 'BMW', 'X5', '2022', '2026-10-08', '14:00', 'premium', 'Premium', 399, 399, 'manual', 'report_sent', 'cash',
   '00000000-0000-4000-8000-0000000000b1', '2026-10-08 16:00+04', '00000000-0000-4000-8000-0000000000b1', 399),
  ('QA-CASH-3', 'QA Cash Three', '+971500000103', 'Dubai', 'normal', 'Barsha', 'Ford', 'Edge', '2019', '2026-10-20', '11:00', 'standard', 'Standard', 299, 299, 'manual', 'time_confirmed', 'cash',
   '00000000-0000-4000-8000-0000000000b1', null, null, null),
  ('QA-CASH-9', 'QA Cash Sept', '+971500000109', 'Dubai', 'normal', 'Deira', 'Audi', 'A4', '2018', '2026-09-10', '10:00', 'standard', 'Standard', 299, 299, 'manual', 'report_sent', 'cash',
   '00000000-0000-4000-8000-0000000000b1', '2026-09-10 12:00+04', '00000000-0000-4000-8000-0000000000b1', 299);

-- ── Regression ──
select qa.try(':PHASE', 'R4 CEO adds an ordinary cost (no inspector)', '00000000-0000-4000-8000-0000000000c1',
  $q$insert into public.operating_costs (cost_date, category, description, amount_aed) values ('2026-10-12', 'tools', 'QA tool', 50)$q$);

-- ── 044: Alaan Salik & parking, bill key ──
select qa.try(':PHASE', '044a CEO saves Salik for an inspector', '00000000-0000-4000-8000-0000000000c1',
  $q$select public.save_alaan_extra('00000000-0000-4000-8000-0000000000b1', '2026-10-17', 'salik', 120)$q$);
select qa.try(':PHASE', '044b saving again updates the same row (one row per month)', '00000000-0000-4000-8000-0000000000c1',
  $q$select public.save_alaan_extra('00000000-0000-4000-8000-0000000000b1', '2026-10-01', 'salik', 150)$q$);
select qa.try(':PHASE', '044c …one row, AED 150, dated the 1st', null,
  $q$select qa.assert((select count(*) = 1 and min(amount_aed) = 150 and min(cost_date) = '2026-10-01' from public.operating_costs where inspector_id = '00000000-0000-4000-8000-0000000000b1' and category = 'salik'), 'one salik row')$q$);
select qa.try(':PHASE', '044d the inspector reads their own Salik', '00000000-0000-4000-8000-0000000000b1',
  $q$select qa.assert((select count(*) from public.operating_costs where category = 'salik') = 1, 'own salik visible')$q$);
select qa.try(':PHASE', '044e another inspector does not see it', '00000000-0000-4000-8000-0000000000b2',
  $q$select qa.assert((select count(*) from public.operating_costs where category = 'salik') = 0, 'not visible to others')$q$);
select qa.try(':PHASE', '044f an inspector cannot save Alaan figures', '00000000-0000-4000-8000-0000000000b1',
  $q$select public.save_alaan_extra('00000000-0000-4000-8000-0000000000b1', '2026-10-01', 'parking', 30)$q$, 'FORBIDDEN');
select qa.try(':PHASE', '044g amount 0 clears the month''s line', '00000000-0000-4000-8000-0000000000c1',
  $q$select public.save_alaan_extra('00000000-0000-4000-8000-0000000000b1', '2026-10-01', 'salik', 0); $q$);
select qa.try(':PHASE', '044h …gone', null,
  $q$select qa.assert((select count(*) from public.operating_costs where inspector_id = '00000000-0000-4000-8000-0000000000b1' and category = 'salik') = 0, 'cleared')$q$);
select qa.try(':PHASE', '044i an ordinary cost cannot carry an inspector', '00000000-0000-4000-8000-0000000000c1',
  $q$insert into public.operating_costs (cost_date, category, description, amount_aed, inspector_id) values ('2026-10-12', 'tools', 'QA bad', 50, '00000000-0000-4000-8000-0000000000b1')$q$, 'operating_costs_alaan_shape');
select qa.try(':PHASE', '044j the same bill twice in one month is refused', '00000000-0000-4000-8000-0000000000c1',
  $q$insert into public.operating_costs (cost_date, category, description, amount_aed, bill_key) values ('2026-10-01', 'software', 'QA bill', 20, 'qa-bill'), ('2026-10-01', 'software', 'QA bill', 20, 'qa-bill')$q$, 'operating_costs_bill_uidx');

-- ── 045: Home tasks ──
select qa.try(':PHASE', '045a CEO adds a monthly task', '00000000-0000-4000-8000-0000000000c1',
  $q$insert into public.ceo_tasks (title, repeat_kind, repeat_day, due, opens) values ('QA Pay agency', 'monthly', 12, '2026-11-12', 'marketing-spend')$q$);
select qa.try(':PHASE', '045b an inspector sees no tasks', '00000000-0000-4000-8000-0000000000b1',
  $q$select qa.assert((select count(*) from public.ceo_tasks) = 0, 'no tasks for inspectors')$q$);
select qa.try(':PHASE', '045c an inspector cannot add one', '00000000-0000-4000-8000-0000000000b1',
  $q$insert into public.ceo_tasks (title, repeat_kind, due) values ('QA nope', 'none', '2026-11-20')$q$, 'row-level security');
select qa.try(':PHASE', '045d a weekly task needs its weekday', '00000000-0000-4000-8000-0000000000c1',
  $q$insert into public.ceo_tasks (title, repeat_kind, due) values ('QA weekly', 'weekly', '2026-11-16')$q$, 'ceo_tasks_repeat_shape');
select qa.try(':PHASE', '045e ticking is one-shot: the first tick moves it, a stale second tick does nothing', '00000000-0000-4000-8000-0000000000c1',
  $q$with t1 as (update public.ceo_tasks set due = '2026-12-12' where title = 'QA Pay agency' and due = '2026-11-12' and done_at is null returning 1)
     select qa.assert((select count(*) from t1) = 1, 'first tick')$q$);
select qa.try(':PHASE', '045f …the same tick again changes nothing', '00000000-0000-4000-8000-0000000000c1',
  $q$with t2 as (update public.ceo_tasks set due = '2026-12-12' where title = 'QA Pay agency' and due = '2026-11-12' and done_at is null returning 1)
     select qa.assert((select count(*) from t2) = 0, 'stale tick ignored')$q$);

-- ── 046: Finalize month ──
select qa.try(':PHASE', '046a CEO finalizes September costs', '00000000-0000-4000-8000-0000000000c1',
  $q$select qa.assert(public.finalize_month('costs', '2026-09-01'), 'new close')$q$);
select qa.try(':PHASE', '046b finalizing again keeps the first close', '00000000-0000-4000-8000-0000000000c1',
  $q$select qa.assert(not public.finalize_month('costs', '2026-09-15'), 'already closed')$q$);
select qa.try(':PHASE', '046c a cost dated in September is refused', '00000000-0000-4000-8000-0000000000c1',
  $q$insert into public.operating_costs (cost_date, category, description, amount_aed) values ('2026-09-15', 'tools', 'QA late', 10)$q$, 'MONTH_FINALIZED');
select qa.try(':PHASE', '046d a cost dated in October still works', '00000000-0000-4000-8000-0000000000c1',
  $q$insert into public.operating_costs (cost_date, category, description, amount_aed) values ('2026-10-15', 'tools', 'QA ok', 10)$q$);
select qa.try(':PHASE', '046e a monthly cost from August (it charges September) is refused', '00000000-0000-4000-8000-0000000000c1',
  $q$insert into public.operating_costs (cost_date, category, description, amount_aed, recurrence) values ('2026-08-05', 'software', 'QA monthly', 10, 'monthly')$q$, 'MONTH_FINALIZED');
select qa.try(':PHASE', '046f Alaan fuel for September is refused', '00000000-0000-4000-8000-0000000000c1',
  $q$insert into public.fuel_card_spend (inspector_id, month, amount_aed) values ('00000000-0000-4000-8000-0000000000b1', '2026-09-01', 300)$q$, 'MONTH_FINALIZED');
select qa.try(':PHASE', '046g Salik for September is refused too (through the RPC)', '00000000-0000-4000-8000-0000000000c1',
  $q$select public.save_alaan_extra('00000000-0000-4000-8000-0000000000b1', '2026-09-01', 'salik', 50)$q$, 'MONTH_FINALIZED');
select qa.try(':PHASE', '046h CEO finalizes September marketing; a September charge is refused', '00000000-0000-4000-8000-0000000000c1',
  $q$select public.finalize_month('marketing', '2026-09-01'); $q$);
select qa.try(':PHASE', '046i …the charge', '00000000-0000-4000-8000-0000000000c1',
  $q$insert into public.marketing_spend (channel, kind, charge_date, amount_aed, reference) values ('google', 'ads', '2026-09-10', 100, 'QA-1')$q$, 'MONTH_FINALIZED');
select qa.try(':PHASE', '046j the frozen figures are saved once and never overwritten', '00000000-0000-4000-8000-0000000000c1',
  $q$select qa.assert(public.save_month_snapshot('costs', '2026-09-01', '{"total": 1234}'::jsonb, '{"alaan": []}'::jsonb, 1::smallint)
       and not public.save_month_snapshot('costs', '2026-09-01', '{"total": 9}'::jsonb, null, 1::smallint), 'snapshot once')$q$);
select qa.try(':PHASE', '046k an inspector cannot finalize', '00000000-0000-4000-8000-0000000000b1',
  $q$select public.finalize_month('costs', '2026-08-01')$q$, 'FORBIDDEN');
select qa.try(':PHASE', '046l an inspector can ask whether a month is finalized, but not read the figures', '00000000-0000-4000-8000-0000000000b1',
  $q$select qa.assert(public.month_is_closed('costs', '2026-09-20') and (select count(*) from public.month_close) = 0, 'banner yes, figures no')$q$);
select qa.try(':PHASE', '046m a future month cannot be finalized', '00000000-0000-4000-8000-0000000000c1',
  $q$select public.finalize_month('costs', '2027-01-01')$q$, 'FUTURE_MONTH');
select qa.try(':PHASE', '046n reopening unlocks the month', '00000000-0000-4000-8000-0000000000c1',
  $q$select qa.assert(public.reopen_month('costs', '2026-09-01'), 'reopened')$q$);
select qa.try(':PHASE', '046n2 …and keeps the frozen figures in its history', null,
  $q$select qa.assert((select snapshot->>'total' from public.month_close_events where area = 'costs' and month = '2026-09-01' and action = 'reopen' order by at desc limit 1) = '1234', 'history kept')$q$);
select qa.try(':PHASE', '046o …and a September cost can be added again', '00000000-0000-4000-8000-0000000000c1',
  $q$insert into public.operating_costs (cost_date, category, description, amount_aed) values ('2026-09-15', 'tools', 'QA after reopen', 10)$q$);
-- Stopping a monthly cost: only the months it stops charging are checked.
select qa.try(':PHASE', '046p (setup) a monthly cost from 5 Oct, then October finalized', '00000000-0000-4000-8000-0000000000c1',
  $q$insert into public.operating_costs (cost_date, category, description, amount_aed, recurrence) values ('2026-10-05', 'software', 'QA sub', 10, 'monthly'); $q$);
select qa.try(':PHASE', '046q (setup) finalize October costs', '00000000-0000-4000-8000-0000000000c1',
  $q$select public.finalize_month('costs', '2026-10-01')$q$);
select qa.try(':PHASE', '046r stopping it from 1 Nov (only November stops) is allowed', '00000000-0000-4000-8000-0000000000c1',
  $q$update public.operating_costs set ends_on = '2026-11-01' where description = 'QA sub'$q$);
select qa.try(':PHASE', '046s stopping it from 10 Oct (October would change) is refused', '00000000-0000-4000-8000-0000000000c1',
  $q$update public.operating_costs set ends_on = '2026-10-10' where description = 'QA sub'$q$, 'MONTH_FINALIZED');
select qa.try(':PHASE', '046t a deliberate repair can bypass the lock', null,
  $q$select set_config('app.allow_closed_write', 'on', true); insert into public.operating_costs (cost_date, category, description, amount_aed) values ('2026-10-20', 'tools', 'QA repair', 5)$q$);
select set_config('app.allow_closed_write', '', true);
select qa.try(':PHASE', '046u (cleanup) reopen October', '00000000-0000-4000-8000-0000000000c1',
  $q$select public.reopen_month('costs', '2026-10-01')$q$);

-- ── 047: Cash ──
select qa.try(':PHASE', '047a CEO receives AED 350 from Inspector One for October (oldest job first)', '00000000-0000-4000-8000-0000000000c1',
  $q$select public.record_cash_receipt('00000000-0000-4000-8000-0000000000b1', '2026-10', 350, '2026-10-20', null, 698)$q$);
select qa.try(':PHASE', '047b …the 5 Oct job is fully received and reconciled; 8 Oct has 51 of 399', null,
  $q$select qa.assert((select cash_reconciled_at is not null from public.bookings where id = 'QA-CASH-1')
       and (select cash_reconciled_at is null from public.bookings where id = 'QA-CASH-2')
       and public.cash_lot_outstanding_fils('QA-CASH-2') = 34800
       and (select kind from public.cash_transfers where from_id = '00000000-0000-4000-8000-0000000000b1' order by created_at desc limit 1) = 'receipt', 'allocation')$q$);
select qa.try(':PHASE', '047c a stale "expected owed" is refused', '00000000-0000-4000-8000-0000000000c1',
  $q$select public.record_cash_receipt('00000000-0000-4000-8000-0000000000b1', '2026-10', 10, '2026-10-20', null, 698)$q$, 'BALANCE_CHANGED');
select qa.try(':PHASE', '047d more than is owed is refused', '00000000-0000-4000-8000-0000000000c1',
  $q$select public.record_cash_receipt('00000000-0000-4000-8000-0000000000b1', '2026-10', 1000, '2026-10-20')$q$, 'EXCEEDS_OWED');
select qa.try(':PHASE', '047e a receipt dated before the cash was collected is refused', '00000000-0000-4000-8000-0000000000c1',
  $q$select public.record_cash_receipt('00000000-0000-4000-8000-0000000000b1', '2026-10', 100, '2026-10-06')$q$, 'NOT_COLLECTED_BY_DATE');
select qa.try(':PHASE', '047f the CEO cannot receive from himself', '00000000-0000-4000-8000-0000000000c1',
  $q$select public.record_cash_receipt('00000000-0000-4000-8000-0000000000c1', '2026-10', 10, '2026-10-20')$q$, 'BAD_FROM');
select qa.try(':PHASE', '047g an inspector cannot record receipts', '00000000-0000-4000-8000-0000000000b1',
  $q$select public.record_cash_receipt('00000000-0000-4000-8000-0000000000b2', '2026-10', 10, '2026-10-20')$q$, 'FORBIDDEN');
select qa.try(':PHASE', '047h the collector sees the receipt line on their own job', '00000000-0000-4000-8000-0000000000b1',
  $q$select qa.assert((select count(*) from public.cash_transfer_items where booking_id = 'QA-CASH-1') = 1, 'collector sees line')$q$);
select qa.try(':PHASE', '047i another inspector does not', '00000000-0000-4000-8000-0000000000b2',
  $q$select qa.assert((select count(*) from public.cash_transfer_items where booking_id = 'QA-CASH-1') = 0, 'hidden from others')$q$);
select qa.try(':PHASE', '047j undoing the receipt makes both jobs owed again, with an audit copy', '00000000-0000-4000-8000-0000000000c1',
  $q$select public.undo_cash_receipt((select id from public.cash_transfers where from_id = '00000000-0000-4000-8000-0000000000b1' order by created_at desc limit 1))$q$);
select qa.try(':PHASE', '047k …owed again, audit row kept', null,
  $q$select qa.assert((select cash_reconciled_at is null from public.bookings where id = 'QA-CASH-1')
       and public.cash_lot_outstanding_fils('QA-CASH-1') = 29900
       and exists (select 1 from public.cash_receipt_voids where transfer->>'from_id' = '00000000-0000-4000-8000-0000000000b1'), 'undone')$q$);
select qa.try(':PHASE', '047l the weekly inspector → manager hop is retired', '00000000-0000-4000-8000-0000000000a1',
  $q$select public.record_cash_transfer(1::smallint, '00000000-0000-4000-8000-0000000000b1', 100, 100, '2026-10-20')$q$, 'RETIRED');
select qa.try(':PHASE', '047m Khalid cannot mark someone else''s cash collected', '00000000-0000-4000-8000-0000000000a1',
  $q$select public.confirm_cash_collected('QA-CASH-3')$q$, 'FORBIDDEN');
select qa.try(':PHASE', '047n the job''s own inspector can', '00000000-0000-4000-8000-0000000000b1',
  $q$select public.confirm_cash_collected('QA-CASH-3')$q$);
select qa.try(':PHASE', '047o CEO can undo a collection nothing was received on', '00000000-0000-4000-8000-0000000000c1',
  $q$select qa.assert((public.undo_cash_collected('QA-CASH-3')).cash_collected_at is null, 'undone')$q$);
select qa.try(':PHASE', '047p …but not one that has a receipt line', '00000000-0000-4000-8000-0000000000c1',
  $q$select public.record_cash_receipt('00000000-0000-4000-8000-0000000000b1', '2026-10', 100, '2026-10-20'); select public.undo_cash_collected('QA-CASH-1')$q$, 'CASH_IN_CUSTODY');
select qa.try(':PHASE', '047q October cash cannot be finalized while cash is outstanding', '00000000-0000-4000-8000-0000000000c1',
  $q$select public.finalize_month('cash', '2026-10-01')$q$, 'CASH_OUTSTANDING');
select qa.try(':PHASE', '047r September: receive the one job in full, then finalize', '00000000-0000-4000-8000-0000000000c1',
  $q$select public.record_cash_receipt('00000000-0000-4000-8000-0000000000b1', '2026-09', 299, '2026-09-20'); select qa.assert(public.finalize_month('cash', '2026-09-01'), 'sept finalized')$q$);
select qa.try(':PHASE', '047s a finalized month''s receipt cannot be undone', '00000000-0000-4000-8000-0000000000c1',
  $q$select public.undo_cash_receipt((select t.id from public.cash_transfers t join public.cash_transfer_items i on i.transfer_id = t.id where i.booking_id = 'QA-CASH-9' limit 1))$q$, 'MONTH_FINALIZED');
select qa.try(':PHASE', '047t …nor can a new receipt be recorded for it', '00000000-0000-4000-8000-0000000000c1',
  $q$select public.record_cash_receipt('00000000-0000-4000-8000-0000000000b1', '2026-09', 1, '2026-09-20')$q$, 'MONTH_FINALIZED');

-- ── 048: Payroll ──
select qa.try(':PHASE', '048a (setup) October paid for Inspector One', '00000000-0000-4000-8000-0000000000c1',
  $q$insert into public.payroll_payments (inspector_id, month, net_paid_aed, snapshot) values ('00000000-0000-4000-8000-0000000000b1', '2026-10-01', 4500, '{"net": 4500}')$q$);
select qa.try(':PHASE', '048b a bonus for the paid month is refused', '00000000-0000-4000-8000-0000000000c1',
  $q$insert into public.payroll_adjustments (inspector_id, month, bonus_aed) values ('00000000-0000-4000-8000-0000000000b1', '2026-10-01', 100)$q$, 'PAID_MONTH');
select qa.try(':PHASE', '048c a bonus for November (unpaid) is fine', '00000000-0000-4000-8000-0000000000c1',
  $q$insert into public.payroll_adjustments (inspector_id, month, bonus_aed) values ('00000000-0000-4000-8000-0000000000b1', '2026-11-01', 100)$q$);
select qa.try(':PHASE', '048d a pay setting from October (would change the paid payslip) is refused', '00000000-0000-4000-8000-0000000000c1',
  $q$insert into public.payroll_settings (inspector_id, effective_from, base_salary_aed, commission_rate_aed) values ('00000000-0000-4000-8000-0000000000b1', '2026-10-01', 3000, 50)$q$, 'PAID_MONTH');
select qa.try(':PHASE', '048e a new rate from November is fine', '00000000-0000-4000-8000-0000000000c1',
  $q$insert into public.payroll_settings (inspector_id, effective_from, base_salary_aed, commission_rate_aed) values ('00000000-0000-4000-8000-0000000000b1', '2026-11-01', 3200, 55)$q$);
select qa.try(':PHASE', '048f Mark all paid: two people in one go', '00000000-0000-4000-8000-0000000000c1',
  $q$select qa.assert(public.mark_payroll_paid_bulk('2026-11-01', '[{"inspector_id":"00000000-0000-4000-8000-0000000000b1","net_paid_aed":4700,"snapshot":{"net":4700}},{"inspector_id":"00000000-0000-4000-8000-0000000000b2","net_paid_aed":4100}]'::jsonb) = 2, 'two paid')$q$);
select qa.try(':PHASE', '048g …doing it again marks nobody twice', '00000000-0000-4000-8000-0000000000c1',
  $q$select qa.assert(public.mark_payroll_paid_bulk('2026-11-01', '[{"inspector_id":"00000000-0000-4000-8000-0000000000b1","net_paid_aed":4700}]'::jsonb) = 0, 'idempotent')$q$);
select qa.try(':PHASE', '048h an inspector cannot mark payroll paid', '00000000-0000-4000-8000-0000000000b1',
  $q$select public.mark_payroll_paid_bulk('2026-12-01', '[]'::jsonb)$q$, 'FORBIDDEN');
select qa.try(':PHASE', '048i "Undo paid" unlocks the month again', '00000000-0000-4000-8000-0000000000c1',
  $q$delete from public.payroll_payments where inspector_id = '00000000-0000-4000-8000-0000000000b1' and month = '2026-10-01';
     insert into public.payroll_adjustments (inspector_id, month, bonus_aed) values ('00000000-0000-4000-8000-0000000000b1', '2026-10-01', 100)$q$);

select phase, count(*) filter (where ok) as passed, count(*) filter (where not ok) as failed from qa.results where phase = ':PHASE' group by phase;
