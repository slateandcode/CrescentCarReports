"""Generate staging-seed.sql: a realistic, modest October + November 2026 for hands-on testing on STAGING.
Everything seeded is tagged (booking ids DEMO-*, report refs DEMO-*, uuids 00000000-0000-4000-9000-*) so staging-unseed.sql removes exactly it."""
import json

INSP = 'd0b2c719-2f6f-4e65-bfaf-cba702200418'   # Staging Inspector
KH = '6c47e59c-7e12-437e-be5a-100f5106d16e'     # Staging Khalid (manager, also inspects)
TR = '23fe223f-2cc9-4622-ab1e-f25543568f9b'     # Staging Trainee
CEO = '73e6dcae-56c4-48b2-b6ff-4e31d814d832'    # Staging CEO
TODAY = '2026-11-21'

n = 0
def uid():
    global n
    n += 1
    return f'00000000-0000-4000-9000-{n:012d}'

def q(v):
    if v is None:
        return 'null'
    if isinstance(v, bool):
        return 'true' if v else 'false'
    if isinstance(v, (int, float)):
        return str(v)
    return "'" + str(v).replace("'", "''") + "'"

out = []
def ins(table, rows, conflict='do nothing'):
    if not rows:
        return
    cols = list(rows[0].keys())
    vals = ',\n  '.join('(' + ', '.join(q(r.get(c)) for c in cols) + ')' for r in rows)
    out.append(f'insert into public.{table} ({", ".join(cols)}) values\n  {vals}\non conflict {conflict};')

STD = dict(package_id='standard', package_name='Standard', package_price=299, total_price=299)
PRE = dict(package_id='comprehensive', package_name='Comprehensive', package_price=349, total_price=349)

# ── Completed jobs: (id, date, time, inspector, package, payment, source, customer, phone, car(make, model, year), area, extras)
JOBS = [
    # October — the month to close: two cash jobs received, two still owed to the CEO.
    ('DEMO-O01', '2026-10-05', '11:00', INSP, PRE, 'online',  'google',   'Omar Haddad',      '501110001', ('Toyota', 'Land Cruiser', '2021'), 'Dubai Marina, Dubai', {}),
    ('DEMO-O02', '2026-10-07', '10:00', KH,   STD, 'cash',    'tiktok',   'Priya Nair',       '501110002', ('Nissan', 'Patrol', '2019'),       'Al Quoz, Dubai', {'received': True, 'attribution': 'paid'}),
    ('DEMO-O03', '2026-10-09', '14:00', INSP, STD, 'online',  'meta',     'Daniel Cruz',      '501110003', ('Kia', 'Sportage', '2022'),        'Jumeirah Village Circle, Dubai', {'attribution': 'paid'}),
    ('DEMO-O04', '2026-10-12', '12:00', KH,   PRE, 'invoice', 'referral', 'Fatima Al Zaabi',  '501110004', ('Lexus', 'LX', '2020'),            'Downtown Dubai, Dubai', {}),
    ('DEMO-O05', '2026-10-14', '16:00', INSP, STD, 'cash',    'google',   'Ahmed Saleh',      '501110005', ('Honda', 'Accord', '2018'),        'Business Bay, Dubai', {'received': True}),
    ('DEMO-O06', '2026-10-16', '11:00', KH,   STD, 'deposit', 'direct',   'Sara Thompson',    '501110006', ('Mazda', 'CX-5', '2021'),          'Dubai Hills, Dubai', {'deposit': 100, 'balance_paid': True}),
    ('DEMO-O07', '2026-10-20', '10:00', INSP, PRE, 'online',  'google',   'Rashid Al Mansoori', '501110007', ('BMW', 'X5', '2020'),          'Palm Jumeirah, Dubai', {'promo': 314.10, 'trainee': True}),
    ('DEMO-O08', '2026-10-22', '15:00', KH,   STD, 'cash',    'meta',     'Kevin Osei',       '501110008', ('Hyundai', 'Tucson', '2019'),      'Al Barsha, Dubai', {'attribution': 'organic'}),
    ('DEMO-O09', '2026-10-25', '13:00', INSP, STD, 'cash',    'direct',   'Leila Haddad',     '501110009', ('Chevrolet', 'Tahoe', '2018'),     'Motor City, Dubai', {}),
    ('DEMO-O10', '2026-10-28', '11:00', KH,   PRE, 'online',  'tiktok',   'Imran Qureshi',    '501110010', ('Mercedes-Benz', 'GLE', '2021'),   'Arabian Ranches, Dubai', {'attribution': 'paid'}),
    # November so far.
    ('DEMO-N01', '2026-11-03', '11:00', INSP, STD, 'online',  'google',   'Hannah Weber',     '501110011', ('Toyota', 'Camry', '2022'),        'Al Barsha, Dubai', {}),
    ('DEMO-N02', '2026-11-04', '14:00', KH,   PRE, 'cash',    'tiktok',   'Yousef Darwish',   '501110012', ('Nissan', 'Armada', '2020'),       'Al Nahda Dubai, Dubai', {'attribution': 'paid'}),
    ('DEMO-N03', '2026-11-06', '10:00', INSP, PRE, 'deposit', 'meta',     'Mariam Khalil',    '501110013', ('Audi', 'Q7', '2019'),             'Business Bay, Dubai', {'deposit': 100, 'attribution': 'paid'}),
    ('DEMO-N04', '2026-11-09', '12:00', KH,   STD, 'invoice', 'referral', 'Grand Motors LLC', '501110014', ('Ford', 'Explorer', '2021'),       'Ras Al Khor, Dubai', {}),
    ('DEMO-N05', '2026-11-11', '16:00', INSP, STD, 'online',  'meta',     'Chloe Martin',     '501110015', ('Volkswagen', 'Tiguan', '2020'),   'Dubai Marina, Dubai', {'attribution': 'organic'}),
    ('DEMO-N06', '2026-11-13', '11:00', KH,   STD, 'cash',    'google',   'Ali Raza',         '501110016', ('Mitsubishi', 'Pajero', '2018'),   'International City, Dubai', {}),
    ('DEMO-N07', '2026-11-16', '10:00', INSP, PRE, 'online',  'google',   'Noura Al Hashimi', '501110017', ('Range Rover', 'Sport', '2021'),   'Downtown Dubai, Dubai', {'trainee': True}),
    ('DEMO-N08', '2026-11-17', '13:00', KH,   STD, 'online',  'referral', 'Tom Fischer',      '501110018', ('Jeep', 'Wrangler', '2020'),       'Dubai Silicon Oasis, Dubai', {}),
]

# -- Realistic volume around the hand-made jobs above (deterministic): about 37 jobs per inspector in October,
# about 20 each in November up to the 20th. The live team does about 60 a month each, so the month makes a profit.
import random
rng = random.Random(591)
FIRST = ['Ahmed', 'Mohammed', 'Fatima', 'Aisha', 'Omar', 'Yusuf', 'Sara', 'Layla', 'Hassan', 'Mariam', 'John', 'Emma', 'Raj', 'Priya', 'Carlos', 'Anna',
         'Khalid', 'Noor', 'David', 'Sophie', 'Faisal', 'Hind', 'Arjun', 'Meera', 'Tariq', 'Rania', 'Lucas', 'Olivia', 'Bilal', 'Zainab', 'Mark', 'Nadia']
LAST = ['Al Hashimi', 'Khan', 'Patel', 'Smith', 'Haddad', 'Al Suwaidi', 'Fernandes', 'Ivanova', 'Rahman', 'Al Marri', 'Brown', 'Nair', 'Garcia', 'Mansour',
        'Wilson', 'Qureshi', 'Saleh', 'Kumar', 'Haider', 'Thomas']
CARS = [('Toyota', 'Corolla'), ('Toyota', 'Camry'), ('Toyota', 'Land Cruiser'), ('Toyota', 'Fortuner'), ('Nissan', 'Patrol'), ('Nissan', 'Altima'), ('Nissan', 'Kicks'),
        ('Honda', 'Civic'), ('Honda', 'CR-V'), ('Hyundai', 'Sonata'), ('Hyundai', 'Creta'), ('Kia', 'Sorento'), ('Kia', 'Seltos'), ('Mitsubishi', 'Outlander'),
        ('Mazda', 'CX-9'), ('Ford', 'Edge'), ('Chevrolet', 'Malibu'), ('GMC', 'Yukon'), ('Lexus', 'ES'), ('Lexus', 'GX'), ('BMW', '3 Series'), ('Mercedes-Benz', 'C-Class'),
        ('Audi', 'A6'), ('Volkswagen', 'Teramont'), ('Infiniti', 'QX60'), ('Jeep', 'Grand Cherokee'), ('Land Rover', 'Defender'), ('Porsche', 'Macan')]
AREAS = ['Al Quoz, Dubai', 'Business Bay, Dubai', 'Downtown Dubai, Dubai', 'Dubai Marina, Dubai', 'Jumeirah Village Circle, Dubai', 'Al Barsha, Dubai',
         'Dubai Hills, Dubai', 'Motor City, Dubai', 'Arabian Ranches, Dubai', 'Dubai Silicon Oasis, Dubai', 'International City, Dubai', 'Al Nahda Dubai, Dubai',
         'Ras Al Khor, Dubai', 'Bur Dubai, Dubai', 'Jebel Ali, Dubai', 'Dubai Investment Park, Dubai', 'Souq Al Haraj, Sharjah']
SLOTS = ['10:00', '12:30', '15:00', '17:30']
taken = {(j[3], j[1]) for j in JOBS}


def volume(month, last_day, per_inspector, start_no):
    no = start_no
    for who in (INSP, KH):
        days = [f'{month}-{d:02d}' for d in range(1, last_day + 1)]
        picks = []
        while len(picks) < per_inspector:
            d = rng.choice(days)
            if picks.count(d) < 2 and (who, d) not in taken:
                picks.append(d)
        for d in sorted(picks):
            no += 1
            pkg = PRE if rng.random() < 0.35 else STD
            r = rng.random()
            method = 'online' if r < 0.60 else 'cash' if r < 0.82 else 'invoice' if r < 0.90 else 'deposit'
            src = rng.choices(['google', 'tiktok', 'meta', 'referral', 'direct'], [40, 20, 15, 15, 10])[0]
            x = {}
            if src in ('tiktok', 'meta'):
                x['attribution'] = 'paid' if rng.random() < 0.7 else 'organic'
            if method == 'online' and rng.random() < 0.1:
                x['promo'] = round(pkg['total_price'] * 0.9, 2)
            if method == 'deposit':
                x.update(deposit=100, balance_paid=True)
            if method == 'cash':
                x['vol_cash'] = True
            make, model = rng.choice(CARS)
            slot = [t for t in SLOTS if (who, d, t) not in taken][0]
            taken.add((who, d, slot))
            JOBS.append((f'DEMO-{month[5:]}V{no:03d}', d, slot, who, pkg, method, src, f'{rng.choice(FIRST)} {rng.choice(LAST)}', f'52{rng.randint(1000000, 9999999)}',
                         (make, model, str(rng.randint(2016, 2023))), rng.choice(AREAS), x))
    return no


n_oct = volume('2026-10', 31, 32, 0)
volume('2026-11', 20, 16, n_oct)

bookings, reports, legs, items, transfers = [], [], [], [], []
receipts = {}  # (inspector, date) -> [(booking id, amount)]


def plate():
    return f'Dubai {rng.choice("ABCDEFGHJKLMNOPRSTUVWXYZ")} {rng.randint(10000, 99999)}'
for (bid, day, time, who, pkg, method, source, name, phone, car, area, x) in JOBS:
    rid = uid()
    price = pkg['total_price']
    b = dict(id=bid, customer_name=name, customer_phone='+971' + phone, emirate='Dubai', distance_class='normal', address=area,
             car_make=car[0], car_model=car[1], car_year=car[2], inspection_date=day, slot_time=time, **pkg,
             payment_status='manual', booking_status='report_sent', payment_method=method, assigned_inspector=who, report_id=rid,
             customer_source=source, source_attribution=x.get('attribution'), amount_paid=None, paid_at=None,
             cash_collected_at=None, cash_collected_by=None, cash_collected_amount=None, deposit_aed=None, balance_paid_at=None, balance_method=None,
             cash_reconciled_at=None, created_by=CEO, plate_number=plate())
    if method == 'online':
        b.update(payment_status='paid', amount_paid=int(round(x.get('promo', price) * 100)), paid_at=f'{day} 09:00+04')
    if method == 'cash':
        b.update(cash_collected_at=f'{day} {int(time[:2]) + 1}:00+04', cash_collected_by=who, cash_collected_amount=price)
    if method == 'deposit':
        b.update(payment_status='paid', amount_paid=x['deposit'] * 100, paid_at=f'{day} 09:00+04', deposit_aed=x['deposit'])
        if x.get('balance_paid'):
            b.update(balance_paid_at=f'{day} 18:00+04', balance_method='online')
    bookings.append(b)
    reports.append(dict(id=rid, report_reference=bid, public_id=bid.lower(), package_type='premium' if pkg is PRE else 'standard',
                        vehicle_make=car[0], vehicle_model=car[1], vehicle_year=car[2], status='completed', report_brand='crescent',
                        inspector_id=who, completed_at=f'{day} {int(time[:2]) + 2}:00+04', inspection_date=day, inspection_time=time,
                        customer_name=name, customer_phone='+971' + phone, inspection_location=area, plate_number=b['plate_number']))
    if x.get('trainee'):
        # The trainee shadowed this car: their own training report (never paid, never revenue).
        reports.append(dict(id=uid(), report_reference=bid + '-T', public_id=bid.lower() + '-t', package_type='premium' if pkg is PRE else 'standard',
                            vehicle_make=car[0], vehicle_model=car[1], vehicle_year=car[2], status='completed', report_brand='crescent',
                            inspector_id=TR, completed_at=f'{day} {int(time[:2]) + 2}:30+04', inspection_date=day, inspection_time=time,
                            customer_name=name, customer_phone='+971' + phone, inspection_location=area, report_role='training', plate_number=b['plate_number']))
    # Cash handed to the CEO: October's at month-end (all but two jobs, still owed); November's on the 15th for jobs up to the 14th.
    rdate = None
    if x.get('received') or (x.get('vol_cash') and day < '2026-11-01'):
        rdate = '2026-10-31'
    elif x.get('vol_cash') and day <= '2026-11-14':
        rdate = '2026-11-15'
    if rdate:
        receipts.setdefault((who, rdate), []).append((bid, price))
        b['cash_reconciled_at'] = f'{rdate} 19:00+04'

for (who, rdate), lines in sorted(receipts.items()):
    tid = uid()
    total = sum(a for _, a in lines)
    transfers.append(dict(id=tid, stage=2, kind='receipt', from_id=who, to_id=CEO, transfer_date=rdate, sent_aed=total, received_aed=total,
                          note='Month-end cash' if rdate.endswith('31') else 'Mid-month cash', recorded_by=CEO, created_at=f'{rdate} 19:00+04'))
    for bid, a in lines:
        items.append(dict(transfer_id=tid, booking_id=bid, sent_aed=a, received_aed=a))

# Recorded travel on some days (others count 90 km a job, "estimated").
HOME = {INSP: 'Al Barsha, Dubai', KH: 'Al Nahda Dubai, Dubai', TR: 'International City, Dubai'}
TRAVEL = [('DEMO-O01', 24.6, 22.1), ('DEMO-O03', 11.8, 13.0), ('DEMO-O05', 15.2, 14.9), ('DEMO-O02', 21.4, 20.7), ('DEMO-O04', 19.8, 18.6),
          ('DEMO-N01', 4.1, 4.3), ('DEMO-N05', 22.0, 21.5), ('DEMO-N02', 3.2, 3.0)]
by_id = {b['id']: b for b in bookings}
for bid, km_in, km_out in TRAVEL:
    b = by_id[bid]
    who = b['assigned_inspector']
    legs.append(dict(id=uid(), inspector_id=who, work_date=b['inspection_date'], seq=1, direction='incoming', leg_type='inspection',
                     from_label=HOME[who], to_label=b['address'], distance_km=km_in, distance_source='estimate', booking_id=bid, report_id=b['report_id']))
    legs.append(dict(id=uid(), inspector_id=who, work_date=b['inspection_date'], seq=2, direction='outgoing', leg_type='home',
                     from_label=b['address'], to_label=HOME[who], distance_km=km_out, distance_source='estimate', booking_id=bid, report_id=b['report_id']))

# ── Today and the days ahead (Bookings page, Today board, Awaiting payment, dispatch) ──
def upcoming(bid, day, time, who, pkg, method, source, name, phone, car, area, status, pay_status, hold=None, attribution=None):
    b = dict(id=bid, customer_name=name, customer_phone='+971' + phone, emirate='Dubai', distance_class='normal', address=area,
             car_make=car[0], car_model=car[1], car_year=car[2], inspection_date=day, slot_time=time, **pkg,
             payment_status=pay_status, booking_status=status, payment_method=method, assigned_inspector=who, report_id=None,
             customer_source=source, source_attribution=attribution, amount_paid=pkg['total_price'] * 100 if pay_status == 'paid' else None,
             paid_at=f'{TODAY} 08:00+04' if pay_status == 'paid' else None, cash_collected_at=None, cash_collected_by=None, cash_collected_amount=None,
             deposit_aed=None, balance_paid_at=None, balance_method=None, cash_reconciled_at=None, created_by=CEO)
    if hold:
        b['hold_inspector'] = hold
    return b

ahead = [
    upcoming('DEMO-T01', TODAY, '18:00', INSP, STD, 'online', 'google', 'Michael Brown', '501110021', ('Toyota', 'RAV4', '2021'), 'Al Quoz, Dubai', 'time_confirmed', 'paid'),
    upcoming('DEMO-T02', TODAY, '19:00', KH, PRE, 'cash', 'tiktok', 'Aisha Rahman', '501110022', ('Lexus', 'RX', '2020'), 'Dubai Marina, Dubai', 'time_confirmed', 'manual', attribution='paid'),
    upcoming('DEMO-U01', '2026-11-22', '11:00', INSP, PRE, 'online', 'meta', 'Jonas Becker', '501110023', ('Porsche', 'Cayenne', '2019'), 'Palm Jumeirah, Dubai', 'time_confirmed', 'paid', attribution='paid'),
    upcoming('DEMO-U02', '2026-11-23', '15:00', KH, STD, 'cash', 'direct', 'Rania Saeed', '501110024', ('Nissan', 'X-Trail', '2020'), 'Business Bay, Dubai', 'time_confirmed', 'manual'),
    # Card bookings waiting for the customer to pay the link (Awaiting payment).
    upcoming('DEMO-P01', '2026-11-24', '12:00', None, STD, 'online', 'google', 'Victor Lima', '501110025', ('Honda', 'Civic', '2021'), 'Jumeirah Village Circle, Dubai', 'pending_payment', 'pending', hold=INSP),
    upcoming('DEMO-P02', '2026-11-25', '10:00', None, PRE, 'online', 'tiktok', 'Sana Mirza', '501110026', ('BMW', '5 Series', '2020'), 'Downtown Dubai, Dubai', 'pending_payment', 'pending'),
    # Paid on the website; the dispatcher assigned it (v591 has no "unassigned" lane — a paid job is always placed).
    upcoming('DEMO-U03', '2026-11-26', '13:00', KH, STD, 'online', 'google', 'Ethan Clarke', '501110027', ('Kia', 'Telluride', '2022'), 'Dubai Hills, Dubai', 'time_confirmed', 'paid'),
]
for k, (d, t, who) in enumerate([('2026-11-22', '14:30', KH), ('2026-11-22', '16:00', INSP), ('2026-11-23', '10:30', INSP), ('2026-11-24', '15:30', KH),
                                ('2026-11-25', '13:00', INSP), ('2026-11-25', '17:00', KH), ('2026-11-26', '10:00', INSP), ('2026-11-27', '11:30', KH)]):
    make, model = rng.choice(CARS)
    paid = k % 3 != 2
    ahead.append(upcoming(f'DEMO-U{10 + k}', d, t, who, PRE if k % 3 == 0 else STD, 'online' if paid else 'cash', rng.choice(['google', 'tiktok', 'meta', 'referral']),
                          f'{rng.choice(FIRST)} {rng.choice(LAST)}', f'52{rng.randint(1000000, 9999999)}', (make, model, str(rng.randint(2017, 2023))),
                          rng.choice(AREAS[:12]), 'time_confirmed', 'paid' if paid else 'manual'))
ahead[4]['payment_link_sent_at'] = f'{TODAY} 09:30+04'
ahead[5]['payment_link_sent_at'] = f'{TODAY} 10:15+04'
cols = sorted({k for b in bookings + ahead for k in b})
bookings_all = [{c: b.get(c) for c in cols} for b in bookings + ahead]

# B2B jobs (no booking): two Alpha in October and one Cash & Cars in November — not invoiced yet ("Bill Alpha" to test).
for ref, day, brand, car, who in [('DEMO-A01', '2026-10-18', 'alpha', ('Toyota', 'Prado', '2020'), KH), ('DEMO-A02', '2026-10-26', 'alpha', ('Nissan', 'Sunny', '2021'), INSP),
                                  ('DEMO-A03', '2026-10-04', 'alpha', ('Hyundai', 'Accent', '2020'), INSP), ('DEMO-A04', '2026-10-11', 'alpha', ('Toyota', 'Yaris', '2019'), KH),
                                  ('DEMO-A05', '2026-10-21', 'alpha', ('Kia', 'Pegas', '2022'), INSP), ('DEMO-A06', '2026-10-29', 'alpha', ('Nissan', 'Sentra', '2021'), KH),
                                  ('DEMO-A07', '2026-11-05', 'alpha', ('Toyota', 'Hilux', '2020'), INSP), ('DEMO-A08', '2026-11-12', 'alpha', ('Mitsubishi', 'Attrage', '2021'), KH),
                                  ('DEMO-C02', '2026-11-18', 'cashandcars', ('Nissan', 'Patrol', '2018'), INSP),
                                  ('DEMO-C01', '2026-11-12', 'cashandcars', ('Hyundai', 'Elantra', '2019'), KH)]:
    reports.append(dict(id=uid(), report_reference=ref, public_id=ref.lower(), package_type='premium', vehicle_make=car[0], vehicle_model=car[1], vehicle_year=car[2],
                        status='completed', report_brand=brand, inspector_id=who, completed_at=f'{day} 15:00+04', inspection_date=day, inspection_time='12:00',
                        customer_name='Alpha Worldwide' if brand == 'alpha' else 'Cash and Cars Auctions LLC', inspection_location='Souq Al Haraj, Sharjah'))
for r in reports:
    r.setdefault('report_role', 'customer')
rcols = sorted({k for r in reports for k in r})
reports_all = [{c: r.get(c) for c in rcols} for r in reports]

out.append("select set_config('app.allow_closed_write', 'on', true), set_config('app.allow_paid_write', 'on', true);")

# People: homes, cars, pay.
out.append(f"update public.inspector_profiles set home_label = 'Al Barsha, Dubai' where id = '{INSP}';")
out.append(f"update public.inspector_profiles set home_label = 'Al Nahda Dubai, Dubai' where id = '{KH}';")
out.append(f"update public.inspector_profiles set home_label = 'International City, Dubai' where id = '{TR}';")
ins('inspector_cars', [
    dict(inspector_id=INSP, car_label='Corolla 2019', km_per_litre=14.5, fuel_grade='special95', tank_cost_aed=None, range_km=None),
    dict(inspector_id=KH, car_label='Sunny 2021', km_per_litre=16, fuel_grade='eplus91', tank_cost_aed=None, range_km=None),
    dict(inspector_id=TR, car_label='Yaris 2018', km_per_litre=15, fuel_grade='special95', tank_cost_aed=None, range_km=None),
], conflict='(inspector_id) do update set car_label = excluded.car_label, km_per_litre = excluded.km_per_litre, fuel_grade = excluded.fuel_grade, tank_cost_aed = null, range_km = null')
ins('payroll_settings', [
    dict(inspector_id=INSP, effective_from='2026-10-01', base_salary_aed=3000, commission_rate_aed=40, pay_role='inspector'),
    dict(inspector_id=KH, effective_from='2026-10-01', base_salary_aed=4000, commission_rate_aed=50, pay_role='inspector'),
    dict(inspector_id=TR, effective_from='2026-10-01', base_salary_aed=2000, commission_rate_aed=0, pay_role='trainee'),
], conflict='(inspector_id, effective_from) do update set base_salary_aed = excluded.base_salary_aed, commission_rate_aed = excluded.commission_rate_aed, pay_role = excluded.pay_role')
out.append(f"update public.payroll_settings set base_salary_aed = 2000 where inspector_id = '{TR}' and effective_from = '2026-11-01';")
# One bonus in October (Khalid, extra Saturday) — shows adjustments in Payroll and the P&L.
ins('payroll_adjustments', [dict(inspector_id=KH, month='2026-10-01', bonus_aed=250, deduction_aed=0, reason='Covered an extra Saturday')],
    conflict='(inspector_id, month) do update set bonus_aed = excluded.bonus_aed, reason = excluded.reason')

ins('inspection_reports', reports_all)
ins('bookings', bookings_all)
ins('travel_legs', legs)
ins('cash_transfers', transfers)
ins('cash_transfer_items', items)

# Fuel prices: September–November already on staging (real). Alaan fuel for October: Imran a little under his allowance, Khalid a little over (recovered from pay).
ins('fuel_card_spend', [dict(inspector_id=INSP, month='2026-10-01', amount_aed=945), dict(inspector_id=KH, month='2026-10-01', amount_aed=1085)],
    conflict='(inspector_id, month) do update set amount_aed = excluded.amount_aed')

# Marketing spend.
ins('marketing_spend', [dict(id=uid(), channel=c, kind=k, charge_date=d, amount_aed=a, reference='DEMO') for c, k, d, a in [
    ('google', 'ads', '2026-10-31', 1800), ('tiktok', 'ads', '2026-10-31', 800), ('meta', 'ads', '2026-10-31', 400),
    ('meta', 'agency_fee', '2026-10-20', 500), ('shared', 'creative', '2026-10-15', 250),
    ('google', 'ads', '2026-11-15', 1100), ('tiktok', 'ads', '2026-11-15', 450), ('meta', 'agency_fee', '2026-11-18', 500)]])

# Operating costs: monthly subscriptions, a few one-offs, Alaan Salik + parking per inspector (October's statement).
ins('operating_costs', [dict(id=uid(), cost_date=d, category=c, description=t, amount_aed=a, recurrence=r, inspector_id=i, bill_key=bk) for d, c, t, a, r, i, bk in [
    ('2026-10-01', 'software', 'Netlify', 75, 'monthly', None, 'netlify'),
    ('2026-10-01', 'software', 'Claude', 80, 'monthly', None, 'claude'),
    ('2026-10-01', 'phone', 'Phone bill', 180, 'monthly', None, 'phone bill'),
    ('2026-10-01', 'insurance', 'Car insurance (company share)', 350, 'monthly', None, None),
    ('2026-10-09', 'tools', 'OBD scanner', 420, 'one_off', None, None),
    ('2026-10-21', 'vehicle', 'Tyres — Corolla', 640, 'one_off', None, None),
    ('2026-11-06', 'tools', 'Paint thickness gauge batteries', 45, 'one_off', None, None),
    ('2026-10-01', 'salik', 'Alaan · Salik', 96, 'one_off', INSP, None),
    ('2026-10-01', 'parking', 'Alaan · Parking', 34, 'one_off', INSP, None),
    ('2026-10-01', 'salik', 'Alaan · Salik', 128, 'one_off', KH, None),
    ('2026-10-01', 'parking', 'Alaan · Parking', 52, 'one_off', KH, None)]])

# Marketing inquiries: a believable funnel (booked ones link to their booking).
inq = [
    ('2026-10-03 10:12+04', '501110001', 'google', 'paid', 'whatsapp', 'called', 'booked', None, 'DEMO-O01'),
    ('2026-10-06 18:40+04', '501110002', 'tiktok', 'paid', 'tiktok_dm', 'prefers_whatsapp', 'booked', None, 'DEMO-O02'),
    ('2026-10-08 12:05+04', '501110003', 'meta', 'paid', 'instagram_dm', 'called', 'booked', None, 'DEMO-O03'),
    ('2026-10-10 09:30+04', '501119901', 'google', 'paid', 'call', 'called', 'lost', 'price', None),
    ('2026-10-15 20:15+04', '501119902', 'tiktok', 'paid', 'tiktok_dm', 'no_answer', 'lost', 'no_reply', None),
    ('2026-10-19 11:00+04', '501110007', 'google', 'paid', 'whatsapp', 'called', 'booked', None, 'DEMO-O07'),
    ('2026-10-27 16:45+04', '501110010', 'tiktok', 'paid', 'tiktok_dm', 'called', 'booked', None, 'DEMO-O10'),
    ('2026-11-02 13:20+04', '501110011', 'google', 'paid', 'whatsapp', 'called', 'booked', None, 'DEMO-N01'),
    ('2026-11-08 19:05+04', '501119903', 'meta', 'organic', 'instagram_dm', 'prefers_whatsapp', 'lost', 'booked_elsewhere', None),
    ('2026-11-15 10:40+04', '501110017', 'google', 'paid', 'call', 'called', 'booked', None, 'DEMO-N07'),
    ('2026-11-03 18:20+04', '501110012', 'tiktok', 'paid', 'tiktok_dm', 'prefers_whatsapp', 'booked', None, 'DEMO-N02'),
    ('2026-11-05 11:45+04', '501110013', 'meta', 'paid', 'instagram_dm', 'called', 'booked', None, 'DEMO-N03'),
    ('2026-11-10 15:10+04', '501110015', 'meta', 'organic', 'instagram_dm', 'called', 'booked', None, 'DEMO-N05'),
    ('2026-11-12 09:55+04', '501110016', 'google', 'paid', 'call', 'called', 'booked', None, 'DEMO-N06'),
    ('2026-11-12 21:30+04', '501119906', 'tiktok', 'paid', 'tiktok_dm', 'no_answer', 'lost', 'no_reply', None),
    ('2026-11-14 12:15+04', '501119907', 'google', 'paid', 'whatsapp', 'called', 'lost', 'timing', None),
    ('2026-11-18 08:40+04', '501110021', 'google', 'paid', 'whatsapp', 'called', 'booked', None, 'DEMO-T01'),
    ('2026-10-21 10:05+04', '501119908', 'meta', 'paid', 'instagram_dm', 'called', 'lost', 'price', None),
    ('2026-10-24 19:40+04', '501119909', 'google', 'paid', 'call', 'not_called_other', 'lost', 'other', None),
    ('2026-11-17 17:30+04', '501119904', 'tiktok', 'paid', 'tiktok_dm', None, 'open', None, None),
    ('2026-11-18 09:10+04', '501119905', 'google', 'paid', 'whatsapp', None, 'open', None, None),
]
# Every ad-channel customer came in as an inquiry (logged a day or two before the job), plus the ones that didn't book,
# so conversion reads like a real funnel (~70%), not "400%".
linked = {r[8] for r in inq if r[8]}
LOST = ['price', 'timing', 'booked_elsewhere', 'no_reply']
extra = []
for b in bookings_all:
    src = b['customer_source']
    if src not in ('google', 'tiktok', 'meta') or b['id'] in linked or b['booking_status'] == 'pending_payment':
        continue
    day = b['inspection_date']
    back = 1 + (int(b['customer_phone'][-2:]) % 2)
    d0 = f"{day[:8]}{max(1, int(day[8:]) - back):02d}"
    att = b.get('source_attribution') or ('paid' if src == 'google' else 'organic')
    method = 'whatsapp' if src == 'google' else 'tiktok_dm' if src == 'tiktok' else 'instagram_dm'
    extra.append((f'{d0} {10 + back}:{15 * back:02d}+04', b['customer_phone'].replace('+971', ''), src, att, method, 'called', 'booked', None, b['id']))
    if len(extra) % 3 == 0:  # one that didn't book for every ~2.5 that did
        lost_day = f"{day[:8]}{max(1, int(day[8:]) - 1):02d}"
        extra.append((f'{lost_day} 20:{len(extra) % 60:02d}+04', f'50{9000000 + len(extra)}', src, att, method,
                      'no_answer' if len(extra) % 2 else 'called', 'lost', LOST[len(extra) % 4], None))
inq = inq + extra
ins('marketing_inquiries', [dict(id=uid(), received_at=r, phone='971' + p, source=s, ad_attribution=a, contact_method=c, follow_up=f, follow_up_note='Wrong number' if f == 'not_called_other' else None, outcome=o, lost_reason=l,
                                 booking_id=b, is_returning=False, notes='DEMO', created_by=CEO) for r, p, s, a, c, f, o, l, b in inq])

# Home tasks (the v591 list): October's month-end close is still open, so those show overdue until finalized.
ins('ceo_tasks', [dict(id=uid(), title=t, repeat_kind=k, repeat_weekday=wd, repeat_day=rd, opens=op, due=due, closes=cl, created_by=CEO) for t, k, wd, rd, op, due, cl in [
    ('Bill Alpha', 'monthly', None, 1, 'alpha', '2026-12-01', None),
    ('Bill Alpha', 'monthly', None, 15, 'alpha', '2026-11-15', None),
    ('Bill Cash & Cars', 'monthly', None, 1, 'cashandcars', '2026-12-01', None),
    ('Bill Cash & Cars', 'monthly', None, 15, 'cashandcars', '2026-11-15', None),
    ('Pay marketing agency', 'monthly', None, 20, 'marketing-spend', '2026-11-20', None),
    ('Check Google & TikTok ads are running', 'weekly', 1, None, 'google', '2026-11-23', None),
    ('Pay salaries', 'last-working-day', None, None, 'payroll', '2026-11-30', None),
    ('Review marketing', 'month-end', None, None, 'marketing', '2026-11-30', None),
    ('Upload ad spend', 'month-end', None, None, 'marketing-spend', '2026-10-31', 'marketing'),
    ('Upload Alaan totals (Salik + parking)', 'month-end', None, None, 'operating-costs', '2026-10-31', 'costs'),
    ('Reconcile cash', 'month-end', None, None, 'cash', '2026-10-31', 'cash')]])

out.append("select 'staging seeded' as status;")
open('staging-seed.sql', 'w', encoding='utf-8').write('-- STAGING ONLY. Generated by make-staging-seed.py — a realistic October + November 2026 to test with.\n' + '\n\n'.join(out) + '\n')
print('ok', len(bookings_all), 'bookings', len(reports_all), 'reports', len(legs), 'legs')
