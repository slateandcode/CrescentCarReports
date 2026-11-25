"""Apply migrations 050, 042–048, 051, 052 to the LIVE database — the go-live step (GO_LIVE.md).

usage:  SBP=<personal access token> python deploy/apply-live.py <backup-dir> [--check]

Refuses unless:
  • <backup-dir> holds a deploy/export-live.py backup taken TODAY with every table complete;
  • live is in the expected starting state: 041 applied, none of 042–052 yet (re-running after a
    partial apply is refused too — finish by hand from the printed state);
  • the target is the live reports project (never the website project).
Each migration file is its own transaction (begin … commit), applied in order, one request each. On the
first failure it stops and prints which migrations went in and the rollback files to run (newest first).
--check  runs every precondition and prints the plan, applying nothing.
The token comes from SBP only; it is never printed or saved.
"""
import datetime
import json
import os
import sys
import urllib.error
import urllib.request

sys.stdout.reconfigure(encoding='utf-8', errors='replace')  # Windows consoles default to cp1252

LIVE = 'jwslaqufrdoodsxasxnr'
ORDER = ['050_b2b_cash_and_cars', '042_roles_trainee', '043_pending_payment_fpw', '044_costs_alaan_extras_bill_key', '045_ceo_tasks',
         '046_month_close', '047_cash_direct_receipts', '048_payroll_lock_snapshot', '051_fuel_prices', '052_no_trainee_dispatch']
# One object each migration creates (or changes) that wasn't on live before — the starting-state check.
MARK = {
    '042_roles_trainee': "select to_regprocedure('public.is_trainee(uuid,date)') is not null",
    '045_ceo_tasks': "select to_regclass('public.ceo_tasks') is not null",
    '046_month_close': "select to_regclass('public.month_close') is not null",
    '051_fuel_prices': "select to_regclass('public.fuel_prices') is not null",
    '048_payroll_lock_snapshot': "select exists (select 1 from information_schema.columns where table_name = 'payroll_payments' and column_name = 'snapshot')",
    '047_cash_direct_receipts': "select exists (select 1 from information_schema.columns where table_name = 'cash_transfers' and column_name = 'kind')",
}

here = os.path.dirname(os.path.abspath(__file__))
repo = os.path.dirname(here)
args = [a for a in sys.argv[1:] if not a.startswith('--')]
check_only = '--check' in sys.argv
if not args:
    sys.exit(__doc__)
backup = args[0]
token = os.environ.get('SBP') or sys.exit('SBP not set')


def sql(q: str, read_only: bool = False):
    body = json.dumps({'query': f'begin transaction read only; {q};' if read_only else q, **({'read_only': True} if read_only else {})}).encode()
    req = urllib.request.Request(f'https://api.supabase.com/v1/projects/{LIVE}/database/query', data=body, method='POST')
    req.add_header('Authorization', f'Bearer {token}')
    req.add_header('Content-Type', 'application/json')
    with urllib.request.urlopen(req, timeout=300) as r:
        t = r.read().decode()
        return json.loads(t) if t else None


# 1. The backup: today's, every table complete.
man = os.path.join(backup, '_manifest.json')
if not os.path.exists(man):
    sys.exit(f'REFUSED: no backup manifest at {man} — run deploy/export-live.py first.')
m = json.load(open(man, encoding='utf-8'))
DUBAI = datetime.timezone(datetime.timedelta(hours=4))
try:
    taken = datetime.datetime.strptime(str(m.get('taken_at')), '%Y-%m-%dT%H:%M:%SZ').replace(tzinfo=datetime.timezone.utc).astimezone(DUBAI).strftime('%Y-%m-%d')
except ValueError:
    taken = ''
today = datetime.datetime.now(DUBAI).strftime('%Y-%m-%d')
tables = m.get('tables') or {}
incomplete = [t for t, v in (tables.items() if isinstance(tables, dict) else []) if not (v.get('complete') if isinstance(v, dict) else False)]
if m.get('project') != LIVE:
    sys.exit(f"REFUSED: the backup is of {m.get('project')}, not live.")
if taken != today:
    sys.exit(f'REFUSED: the backup is from {taken or "an unknown day"}, not today ({today}).')
if not tables or incomplete:
    sys.exit(f'REFUSED: the backup is incomplete ({", ".join(incomplete[:5]) or "no tables"}).')
print(f"backup ok: {len(tables)} tables, taken {m.get('taken_at')} (UTC)")

# 2. Starting state: 041 in, none of 042–052.
have_041 = sql("select pg_get_constraintdef(oid) like '%cashandcars%' as ok from pg_constraint where conname = 'inspection_reports_report_brand_check'", read_only=True)
if not (have_041 and have_041[0].get('ok')):
    sys.exit('REFUSED: 041 (Cash & Cars report brand) is not on live — the order assumes it.')
applied = [name for name, q in MARK.items() if (sql(q + ' as ok', read_only=True) or [{}])[0].get('ok')]
if applied:
    sys.exit(f'REFUSED: live already has {", ".join(applied)} — a previous run went partway. Check by hand before going on.')
files = [os.path.join(repo, 'supabase', 'migrations', f'{n}.sql') for n in ORDER]
missing = [f for f in files if not os.path.exists(f)]
if missing:
    sys.exit(f'REFUSED: missing migration files: {missing}')
print('live is in the expected starting state (041 in, none of 042–052)')
print('plan:', ' → '.join(n.split('_')[0] for n in ORDER))
if check_only:
    sys.exit(0)

# 3. Apply, in order, stopping at the first failure.
done = []
for n, f in zip(ORDER, files):
    try:
        sql(open(f, encoding='utf-8').read())
        done.append(n)
        print(f'OK   {n}')
    except urllib.error.HTTPError as e:
        print(f'FAIL {n}: HTTP {e.code} {e.read().decode()[:600]}')
        print('\nApplied before the failure:', ', '.join(done) or 'none')
        if done:
            print('To undo them, run these files newest first:')
            for d in reversed(done):
                print(f'  deploy/rollback/{d.split("_")[0]}_down.sql')
        sys.exit(1)
print(f'\nall {len(done)} migrations applied to live')
