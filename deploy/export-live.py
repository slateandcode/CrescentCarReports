"""READ-ONLY backup of every table in the `public` schema, one JSON file per table.

usage:  SBP=<personal access token> python deploy/export-live.py <out-dir> [project-ref]
        (ref defaults to the live project jwslaqufrdoodsxasxnr; pass pwmviuybtjymvakaahdk to try it on staging)

- Every query runs inside `begin transaction read only`, so Postgres itself refuses any write.
- Rows are read in pages ordered by the table's primary key, then counted again at the end;
  the manifest says per table whether the file holds every row.
- The output holds customer names and phone numbers: keep <out-dir> OUTSIDE the repo and private.
- Not included: auth.users (password hashes) and Storage files (photos, PDFs) — no step of the
  deploy touches either.
- The token comes from the SBP environment variable only; it is never printed or saved.
"""
import json
import os
import sys
import time
import urllib.error
import urllib.request

sys.stdout.reconfigure(encoding='utf-8', errors='replace')  # Windows consoles default to cp1252

if len(sys.argv) < 2:
    sys.exit(__doc__)
out = sys.argv[1]
ref = sys.argv[2] if len(sys.argv) > 2 else 'jwslaqufrdoodsxasxnr'
token = os.environ.get('SBP') or sys.exit('SBP not set')
if os.path.abspath(out).startswith(os.path.abspath(os.path.join(os.path.dirname(__file__), '..'))):
    sys.exit('refused: write the backup outside the repo (it holds customer data)')
os.makedirs(out, exist_ok=True)


def q(sql):
    body = json.dumps({'query': f'begin transaction read only; {sql};', 'read_only': True}).encode()
    for attempt in range(5):
        req = urllib.request.Request(f'https://api.supabase.com/v1/projects/{ref}/database/query', data=body, method='POST')
        req.add_header('Authorization', f'Bearer {token}')
        req.add_header('Content-Type', 'application/json')
        try:
            with urllib.request.urlopen(req, timeout=120) as r:
                return json.loads(r.read() or b'null')
        except urllib.error.HTTPError as e:
            if e.code in (429, 500, 502, 503, 504) and attempt < 4:
                time.sleep(3 * (attempt + 1))
                continue
            sys.exit(f'HTTP {e.code}: {e.read().decode()[:400]}')
        except (urllib.error.URLError, TimeoutError) as e:
            if attempt == 4:
                sys.exit(f'NETWORK {e}')
            time.sleep(3 * (attempt + 1))


tables = [r['t'] for r in q("select table_name t from information_schema.tables where table_schema = 'public' and table_type = 'BASE TABLE' order by 1")]
manifest = {'project': ref, 'taken_at': time.strftime('%Y-%m-%dT%H:%M:%SZ', time.gmtime()), 'tables': {}}
for t in tables:
    pk = [r['c'] for r in q(f"""select a.attname c from pg_index i join pg_attribute a on a.attrelid = i.indrelid and a.attnum = any(i.indkey)
                              where i.indrelid = 'public.{t}'::regclass and i.indisprimary order by array_position(i.indkey, a.attnum)""")]
    order = ', '.join(f'"{c}"' for c in pk) if pk else '1'
    page = 100 if t == 'inspection_reports' else 1000
    rows, off = [], 0
    while True:
        chunk = q(f'select coalesce(jsonb_agg(to_jsonb(x)), \'[]\'::jsonb) r from (select * from public."{t}" order by {order} limit {page} offset {off}) x')[0]['r']
        rows += chunk
        if len(chunk) < page:
            break
        off += page
    n = q(f'select count(*)::int n from public."{t}"')[0]['n']
    with open(os.path.join(out, f'{t}.json'), 'w', encoding='utf-8') as f:
        json.dump(rows, f, ensure_ascii=False)
    manifest['tables'][t] = {'rows': len(rows), 'count_now': n, 'complete': len(rows) == n}
    print(f"{t:32} {len(rows):6} rows{'' if len(rows) == n else f'  (table now has {n}: re-run if it matters)'}")
with open(os.path.join(out, '_manifest.json'), 'w', encoding='utf-8') as f:
    json.dump(manifest, f, indent=1)
bad = [t for t, m in manifest['tables'].items() if not m['complete']]
print(f"{len(tables)} tables -> {out}" + (f"  INCOMPLETE: {', '.join(bad)}" if bad else '  (all complete)'))
