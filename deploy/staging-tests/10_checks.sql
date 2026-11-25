-- STAGING ONLY. Behaviour checks for 042 / 043 / 050. Run with the phase name substituted for :PHASE
-- ('before' = on 001–041, 'after' = once 042/043/050 are applied). Each line records what happened;
-- 20_report.sql compares the two phases against what each rule should do.
-- People: CEO c1, Khalid a1 (manager), Inspector One b1, Inspector Two b2, Trainee d1.

-- ── Regression: the daily paths that work today must keep working ──
select qa.try(':PHASE', 'R1 inspector creates a normal customer report', '00000000-0000-4000-8000-0000000000b1',
  $q$insert into public.inspection_reports (report_reference, public_id, package_type, vehicle_make, vehicle_model, inspector_id)
     values ('QA-R1-' || floor(random()*1e9)::text, 'qa-r1-' || floor(random()*1e9)::text, 'standard', 'Kia', 'Rio', '00000000-0000-4000-8000-0000000000b1')$q$);
select qa.try(':PHASE', 'R2 CEO creates a report for an inspector', '00000000-0000-4000-8000-0000000000c1',
  $q$insert into public.inspection_reports (report_reference, public_id, package_type, vehicle_make, vehicle_model, inspector_id)
     values ('QA-R2-' || floor(random()*1e9)::text, 'qa-r2-' || floor(random()*1e9)::text, 'premium', 'BMW', 'X5', '00000000-0000-4000-8000-0000000000b2')$q$);
select qa.try(':PHASE', 'R3 Alpha 9-argument invoice call (the deployed app''s shape)', '00000000-0000-4000-8000-0000000000c1',
  $q$select public.create_alpha_invoice('QA-INV-A-' || floor(random()*1e9)::text, null, '2026-11-01', '2026-11-15', null, 'sent', null, 399,
     array['00000000-0000-4000-8000-00000000aa01']::uuid[])$q$);

-- ── 042: trainee reports, helpers ──
select qa.try(':PHASE', '042a trainee files own training report with no session', '00000000-0000-4000-8000-0000000000d1',
  $q$insert into public.inspection_reports (report_reference, public_id, package_type, vehicle_make, vehicle_model, inspector_id, report_role)
     values ('QA-T1-' || floor(random()*1e9)::text, 'qa-t1-' || floor(random()*1e9)::text, 'standard', 'Kia', 'Rio', '00000000-0000-4000-8000-0000000000d1', 'training')$q$);
select qa.try(':PHASE', '042b trainee files a training report as someone else', '00000000-0000-4000-8000-0000000000d1',
  $q$insert into public.inspection_reports (report_reference, public_id, package_type, vehicle_make, vehicle_model, inspector_id, report_role)
     values ('QA-T2-' || floor(random()*1e9)::text, 'qa-t2-' || floor(random()*1e9)::text, 'standard', 'Kia', 'Rio', '00000000-0000-4000-8000-0000000000b1', 'training')$q$,
  'TRAINING_LINK_FORBIDDEN|TRAINING_NEEDS_SESSION|row-level security');
select qa.try(':PHASE', '042c is_trainee(trainee) true, (inspector) false', null,
  $q$select qa.assert(public.is_trainee('00000000-0000-4000-8000-0000000000d1') and not public.is_trainee('00000000-0000-4000-8000-0000000000b1'), 'is_trainee')$q$);
select qa.try(':PHASE', '042d is_booking_coordinator: inspector yes', '00000000-0000-4000-8000-0000000000b1',
  $q$select qa.assert(public.is_booking_coordinator(), 'inspector is coordinator')$q$);
select qa.try(':PHASE', '042e is_booking_coordinator: trainee no', '00000000-0000-4000-8000-0000000000d1',
  $q$select qa.assert(not public.is_booking_coordinator(), 'trainee is not coordinator')$q$);

-- ── 050: Cash & Cars ──
select qa.try(':PHASE', '050a booking_minutes: cashandcars 120, alpha 120, direct 90', null,
  $q$select qa.assert(public.booking_minutes('cashandcars') = 120 and public.booking_minutes('alpha') = 120 and public.booking_minutes('direct') = 90, 'minutes')$q$);
select qa.try(':PHASE', '050b a booking with source cashandcars is accepted', null,
  $q$insert into public.bookings (id, customer_name, customer_phone, emirate, distance_class, address, car_make, car_model, car_year, inspection_date, slot_time, package_id, package_name, package_price, total_price, customer_source)
     values ('QA-CNC-' || floor(random()*1e9)::text, 'QA CNC', '+971500000009', 'Dubai', 'normal', 'Al Quoz', 'Toyota', 'LC', '2022', '2026-12-05', '10:00', 'premium', 'Premium', 399, 399, 'cashandcars')$q$);
select qa.try(':PHASE', '050c Cash & Cars invoice (p_kind) is created', '00000000-0000-4000-8000-0000000000c1',
  $q$select public.create_alpha_invoice('QA-INV-C-:PHASE', null, '2026-11-01', '2026-11-15', null, 'sent', null, 399,
     array['00000000-0000-4000-8000-00000000cc01']::uuid[], 'cashandcars')$q$);
select qa.try(':PHASE', '050c2 …with kind cashandcars and the account''s name', null,
  $q$select qa.assert((select kind = 'cashandcars' and customer_name = 'Cash and Cars Auctions LLC' from public.alpha_invoices where invoice_number = 'QA-INV-C-:PHASE'), 'kind + name')$q$);
select qa.try(':PHASE', '050d an unknown invoice kind is refused', '00000000-0000-4000-8000-0000000000c1',
  $q$select public.create_alpha_invoice('QA-INV-X-' || floor(random()*1e9)::text, null, '2026-11-01', '2026-11-15', null, 'sent', null, 399,
     array['00000000-0000-4000-8000-00000000cc02']::uuid[], 'foo')$q$, 'INVALID_KIND');
select qa.try(':PHASE', '050e an Alpha report on a Cash & Cars invoice is refused', '00000000-0000-4000-8000-0000000000c1',
  $q$select public.create_alpha_invoice('QA-INV-Y-' || floor(random()*1e9)::text, null, '2026-11-01', '2026-11-15', null, 'sent', null, 399,
     array['00000000-0000-4000-8000-00000000aa01']::uuid[], 'cashandcars')$q$, 'INVALID_REPORTS');
select qa.try(':PHASE', '050f customer invoice on a Cash & Cars report is refused', '00000000-0000-4000-8000-0000000000c1',
  $q$select public.create_customer_invoice('QA-INV-Z-' || floor(random()*1e9)::text, 'Someone', null, null, 'sent', null, 399, '00000000-0000-4000-8000-00000000cc02')$q$,
  'INVALID_REPORT');
select qa.try(':PHASE', '050g customer invoice on a Crescent report still works', '00000000-0000-4000-8000-0000000000c1',
  $q$select public.create_customer_invoice('QA-INV-W-' || floor(random()*1e9)::text, 'Someone', null, null, 'sent', null, 399, '00000000-0000-4000-8000-00000000c501')$q$);

-- ── 043: pending payment reserves nothing; First Paid Wins ──
select qa.try(':PHASE', '043a a staff pending does NOT block its inspector', null,
  $q$select qa.assert(public.inspector_is_free('00000000-0000-4000-8000-0000000000b1', '2026-12-01', 600, 90), 'staff pending must not block')$q$);
select qa.try(':PHASE', '043a2 a staff pending made with the OLD 30-min expiry no longer blocks', null,
  $q$select qa.assert(public.inspector_is_free('00000000-0000-4000-8000-0000000000b1', '2026-12-01', 960, 90), 'old-style staff hold must not block')$q$);
select qa.try(':PHASE', '043b a website checkout inside its lock still blocks', null,
  $q$select qa.assert(not public.inspector_is_free('00000000-0000-4000-8000-0000000000b2', '2026-12-01', 720, 90), 'website lock must block')$q$);
select qa.try(':PHASE', '043c a confirmed job still blocks', null,
  $q$select qa.assert(not public.inspector_is_free('00000000-0000-4000-8000-0000000000a1', '2026-12-01', 840, 90), 'confirmed job must block')$q$);
select qa.try(':PHASE', '043d inspector (coordinator) creates a pending on a time another customer waits for (First Paid Wins)', '00000000-0000-4000-8000-0000000000b1',
  $q$select public.create_booking_v3(jsonb_build_object('customer_name','QA FPW','customer_phone','+971500000010','emirate','Dubai','address','Marina',
     'car_make','Audi','car_model','Q7','car_year','2021','inspection_date','2026-12-01','slot_time','10:30','package_id','premium','package_name','Premium',
     'package_price',399,'total_price',399,'payment_method','online','pending',true,'hold_inspector','00000000-0000-4000-8000-0000000000b1','source_attribution','paid','customer_source','google'))$q$);
select qa.try(':PHASE', '043e a coordinator may not assign an inspector', '00000000-0000-4000-8000-0000000000b1',
  $q$select public.create_booking_v3(jsonb_build_object('customer_name','QA X','customer_phone','+971500000011','emirate','Dubai','address','JVC',
     'car_make','Audi','car_model','Q5','car_year','2021','inspection_date','2026-12-02','slot_time','10:00','package_id','premium','package_name','Premium',
     'package_price',399,'total_price',399,'payment_method','cash','assigned_inspector','00000000-0000-4000-8000-0000000000b1'))$q$, 'FORBIDDEN');
select qa.try(':PHASE', '043f a trainee may not create bookings', '00000000-0000-4000-8000-0000000000d1',
  $q$select public.create_booking_v3(jsonb_build_object('customer_name','QA X','customer_phone','+971500000012','emirate','Dubai','address','JVC',
     'car_make','Audi','car_model','Q5','car_year','2021','inspection_date','2026-12-02','slot_time','10:00','package_id','premium','package_name','Premium',
     'package_price',399,'total_price',399,'payment_method','online','pending',true))$q$, 'FORBIDDEN');
select qa.try(':PHASE', '043g CEO assigning over a confirmed job is refused', '00000000-0000-4000-8000-0000000000c1',
  $q$select public.create_booking_v3(jsonb_build_object('customer_name','QA X','customer_phone','+971500000013','emirate','Dubai','address','JVC',
     'car_make','Audi','car_model','Q5','car_year','2021','inspection_date','2026-12-01','slot_time','14:30','package_id','premium','package_name','Premium',
     'package_price',399,'total_price',399,'payment_method','cash','assigned_inspector','00000000-0000-4000-8000-0000000000a1'))$q$, 'CAPACITY_TAKEN');
select qa.try(':PHASE', '043h CEO cash booking assigned to a free time is confirmed', '00000000-0000-4000-8000-0000000000c1',
  $q$select qa.assert((public.create_booking_v3(jsonb_build_object('customer_name','QA Cash','customer_phone','+971500000014','emirate','Dubai','address','JVC',
     'car_make','Audi','car_model','Q5','car_year','2021','inspection_date','2026-12-01','slot_time','17:00','package_id','premium','package_name','Premium',
     'package_price',399,'total_price',399,'payment_method','cash','assigned_inspector','00000000-0000-4000-8000-0000000000a1'))).booking_status = 'time_confirmed', 'confirmed')$q$);
select qa.try(':PHASE', '043i a deposit not below the total is refused', '00000000-0000-4000-8000-0000000000c1',
  $q$select public.create_booking_v3(jsonb_build_object('customer_name','QA X','customer_phone','+971500000015','emirate','Dubai','address','JVC',
     'car_make','Audi','car_model','Q5','car_year','2021','inspection_date','2026-12-02','slot_time','11:00','package_id','premium','package_name','Premium',
     'package_price',399,'total_price',399,'deposit_aed',399,'payment_method','deposit','pending',true))$q$, 'INVALID_DEPOSIT');
select qa.try(':PHASE', '043j a time that has passed is refused', '00000000-0000-4000-8000-0000000000c1',
  $q$select public.create_booking_v3(jsonb_build_object('customer_name','QA X','customer_phone','+971500000016','emirate','Dubai','address','JVC',
     'car_make','Audi','car_model','Q5','car_year','2021','inspection_date','2026-10-01','slot_time','11:00','package_id','premium','package_name','Premium',
     'package_price',399,'total_price',399,'payment_method','online','pending',true))$q$, 'TIME_PASSED');
-- Remember the pending Inspector One just created, for the cancel checks.
insert into qa.vars (k, v)
select ':PHASE-pend', id from public.bookings where customer_name = 'QA FPW' and booking_status = 'pending_payment' order by created_at desc limit 1
on conflict (k) do update set v = excluded.v;
select qa.try(':PHASE', '043k another inspector cannot cancel someone else''s pending', '00000000-0000-4000-8000-0000000000b2',
  $q$select public.cancel_pending_payment((select v from qa.vars where k = ':PHASE-pend'))$q$, 'FORBIDDEN');
select qa.try(':PHASE', '043l the inspector who made it can cancel it', '00000000-0000-4000-8000-0000000000b1',
  $q$select qa.assert((public.cancel_pending_payment((select v from qa.vars where k = ':PHASE-pend'))).booking_status = 'cancelled', 'cancelled')$q$);
select qa.try(':PHASE', '043m a paid booking cannot be cancelled as a pending', '00000000-0000-4000-8000-0000000000c1',
  $q$select public.cancel_pending_payment('QA-PAID')$q$, 'NOT_PENDING');
select public.expire_stale_holds();
select qa.try(':PHASE', '043n the sweep cancels a past pending with no expiry', null,
  $q$select qa.assert((select booking_status from public.bookings where id = 'QA-STALE') = 'cancelled', 'stale cancelled')$q$);
select qa.try(':PHASE', '043o moving a pending restamps its placement time', '00000000-0000-4000-8000-0000000000c1',
  $q$select qa.assert((public.move_booking_time('QA-STAFFPEND', '2026-12-02', '11:00', '00000000-0000-4000-8000-0000000000b1')).hold_created_at > now() - interval '1 minute', 'restamped')$q$);
select qa.try(':PHASE', '043p users can no longer call hold_booking_capacity', '00000000-0000-4000-8000-0000000000c1',
  $q$select public.hold_booking_capacity('QA-STAFFPEND', '00000000-0000-4000-8000-0000000000b1', 30)$q$, 'permission denied');

select phase, count(*) filter (where ok) as passed, count(*) filter (where not ok) as failed from qa.results where phase = ':PHASE' group by phase;
