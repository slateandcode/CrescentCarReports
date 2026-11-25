#!/usr/bin/env bash
# STAGING ONLY: setup → checks on 001–041 ("before") → apply 050, 042, 043 twice (re-runnable) → setup → checks ("after").
# usage: SBP=<token> SBX=<path to sbx.py> bash deploy/staging-tests/run.sh   (sbx.py refuses any ref but .env.staging.local's)
set -e
cd "$(dirname "$0")/../.."
REPO="$(pwd -W 2>/dev/null || pwd)"
T=deploy/staging-tests
phase() { sed "s/:PHASE/$1/g" "$T/10_checks.sql" > "$T/.checks_$1.sql"; python "$SBX" "$REPO" --file "$T/00_setup.sql" "$T/.checks_$1.sql"; rm -f "$T/.checks_$1.sql"; }
[ "${SKIP_BEFORE:-}" = 1 ] || phase before
python "$SBX" "$REPO" --file supabase/migrations/050_b2b_cash_and_cars.sql supabase/migrations/042_roles_trainee.sql supabase/migrations/043_pending_payment_fpw.sql
echo "-- second run (must also succeed: re-runnable)"
python "$SBX" "$REPO" --file supabase/migrations/050_b2b_cash_and_cars.sql supabase/migrations/042_roles_trainee.sql supabase/migrations/043_pending_payment_fpw.sql
phase after
# Leave staging tidy for hand testing (QA fixtures out, QA accounts suspended).
python "$SBX" "$REPO" --file "$T/99_tidy.sql"
