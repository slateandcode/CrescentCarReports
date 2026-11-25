#!/usr/bin/env bash
# STAGING ONLY: apply 044–048 twice (re-runnable), then re-run the 042/043/050 checks and the 044–048 checks.
# usage: SBP=<token> SBX=<path to sbx.py> bash deploy/staging-tests/run_044_048.sh
set -e
cd "$(dirname "$0")/../.."
REPO="$(pwd -W 2>/dev/null || pwd)"
T=deploy/staging-tests
M="supabase/migrations/044_costs_alaan_extras_bill_key.sql supabase/migrations/045_ceo_tasks.sql supabase/migrations/046_month_close.sql supabase/migrations/047_cash_direct_receipts.sql supabase/migrations/048_payroll_lock_snapshot.sql"
python "$SBX" "$REPO" --file $M
echo "-- second run (must also succeed: re-runnable)"
python "$SBX" "$REPO" --file $M
P=${PHASE:-after48}
sed "s/:PHASE/$P-old/g" "$T/10_checks.sql" > "$T/.c1.sql"
sed "s/:PHASE/$P/g" "$T/20_checks_044_048.sql" > "$T/.c2.sql"
python "$SBX" "$REPO" --file "$T/00_setup.sql" "$T/.c1.sql" "$T/00_setup.sql" "$T/.c2.sql"
rm -f "$T/.c1.sql" "$T/.c2.sql"
# Leave staging tidy for hand testing (QA fixtures out, QA accounts suspended).
python "$SBX" "$REPO" --file "$T/99_tidy.sql"
