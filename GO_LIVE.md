# Go-live — business console + backend (2026-11-25, 10 PM Dubai)

Fahad's go: "you will do it by 11 pm today … you can do it without me" (2026-11-25), moved to 10 PM the same day. Live app: **crescent-car-dashboard** (Netlify site `0cbb9bbb-b252-4174-8b57-1e401d999640`), auto-builds from `master` on GitHub (`slateandcode/CrescentCarReports`). Live database: Supabase `jwslaqufrdoodsxasxnr`. Before this: live code = `04079c2`, live schema = migrations up to 041.

## What goes live
- The v591 business console: Home tasks, Bookings (v591 replica, payment links, First Paid Wins), Cash (direct receipts), Operating costs + fuel (pump price × km/L), Payroll (paid payslips locked), P&L, Marketing, B2B (Alpha, Cash & Cars), month close.
- Ronit's feedback: meal credit removed; trainees never get customer jobs (engine + migration 052); "Block website slots" removed.
- Inspector side kept and hardened: retry-safe report start, deferred photo clean-up, job + travel cards on booking-linked reports, a stuck-read safety net (`lib/supabase/server.ts`).
- No new environment variables on the live site. Leave `NEXT_PUBLIC_APP_ENV`, `NEXT_PUBLIC_PAY_LINK_BASE`, `NEXT_PUBLIC_PREVIEW_DEPLOY`, `PREVIEW_PASSWORD` unset.

## Verified before the night (2026-11-25)
- Production build of exactly the commit (Live Fixes worktree): passes. `tsc`, `eslint`: clean.
- Live schema = staging minus 042–052 (only whitespace differs elsewhere); live data passes every new constraint.
- Staging: SQL checks 132/132 + 132/132 + 272/272 (every migration re-applied twice); inspector flow 12/12 + 3/3; the business suites; demo 7/7.
- Timing (Netlify, staging data): inspector pages ~1.2–1.5 s; CEO Home ~5 s, P&L ~6–7 s (follow-up: speed up the CEO Home's ~45 parallel reads).
- `deploy/export-live.py` (read-only backup) and `deploy/apply-live.py --check` both run against live.

## The night — steps (≈ 1–1.5 h)
1. **Pre-check (2 min).** Live Netlify deploy is still `04079c2`; nobody mid-report (no report `updated_at` in the last 15 min).
2. **Backup (5–10 min).** `SBP=<token> python deploy/export-live.py <outside-repo dir>` → all tables complete.
3. **Database (≈ 5 min).** `SBP=<token> python deploy/apply-live.py <backup dir>` — refuses without today's complete backup and the expected starting state; applies 050 → 042 → 043 → 044 → 045 → 046 → 047 → 048 → 051 → 052; stops at the first failure and prints the rollback files.
4. **App (10–15 min).** In the Live Fixes worktree (commit prepared from the main folder's working tree; mockup HTML and build folders left out): `git push origin live-fixes:master`. Watch the Netlify deploy reach `ready` with the new commit.
5. **Verify (20–30 min).** Login page 200; protected pages redirect to login; `/api/dispatch` refuses without the secret (401); every migration object present; row counts unchanged vs the backup; report PDF route responds. (Signed-in role checks need a real login — Fahad / Ronit in the morning.)
6. **First data fix (1 min).** Abdullah's live car row ("asd", AED 32 / 12 km) would inflate his fuel — clear it (tank/range null) so he's on the default rate until the office enters his car.

## Rollback
- **App:** Netlify → restore deploy of `04079c2` (API: `POST /api/v1/sites/<site>/deploys/<deploy-id>/restore`). Instant.
- **Database:** run `deploy/rollback/<nnn>_down.sql` newest first (052 → 051 → 048 → 047 → 046 → 045 → 044 → 043 → 042 → 050). Each restores live's exact previous definitions; tested on staging. Data typed into the new tables is lost on rollback — take a fresh export first.
- Restore the app first, then the database (the old app runs fine on the new schema; the new app needs it).

## After
- Morning: Fahad / Ronit sign in and click through Home, Bookings, Cash, Payroll; an inspector opens My Jobs and a report.
- Revoke the Supabase token used tonight.
- Delete the backup folders once a few days have passed without needing them (they hold customer details).
