> Drafted 2026-10-15 by a read-only audit. ON HOLD — Fahad: frontend only for now. Nothing here has been actioned.

# Crescent: plan for building the backend and connections without disturbing the live app

## 1. Where things stand

- **What's live now:** the app is master HEAD `6899b97` on the Netlify site `crescent-car-dashboard`. The public site crescentcarcheck.com is presumed to be at website HEAD `21ad19b` (`git log -1`), but nobody has checked. Both use one Supabase project, `jwslaqufrdoodsxasxnr`.
- **How production gets deployed is not settled.**
  - `netlify.toml:1-5` says "Deploy directly with the CLI from this folder: `netlify deploy --build --prod`".
  - The memory note says production auto-builds from pushes to master.
  - The app repo's `.netlify/` has build output but no `state.json` (`ls -a .netlify`), so the CLI isn't linked to any site from this folder.
  - The website repo has no `.netlify/` at all.
  - Until this is checked in the Netlify UI (Phase 0), we don't know whether a push deploys or a CLI run deploys.
- **The live database is ahead of the live code.** Migrations 023–030 went in on 2026-10-07 (`EXPANSION_PLAN.md:974-988`) and 031–040 on 2026-10-12. The old app has run on that schema for 3 days without crashing.
- **The live database already behaves differently:**
  - Since 032/033, a paid website booking goes to its `hold_inspector` or waits for dispatch. Khalid is no longer auto-assigned.
  - Unpaid holds stay open until their start time.
  - Each inspector has their own capacity, and the one-booking-per-slot index is gone (`032_scheduling_engine.sql:42`, `:360-439`).
- **Live was applied by hand, and the files were edited around the time they were applied.** File times: 032 at 17:44, 031 at 17:46, 033/037 at 17:53. There is no migration history table (`EXPANSION_PLAN.md:988`). A staging database built from these files may not match live exactly.
- **Fully built, never run on real data:** the whole v456 expansion.
  - Scope: bookings and dispatch, payments and holds, cash custody, meal claims, payroll, operating costs, P&L, marketing, Alpha, training, travel legs, walk-ins, the AI inquiry assistant and the place resolver.
  - It uses 33 RPCs, 29 tables and the `meal-receipts` bucket.
  - All testing so far has been in demo mode, which `EXPANSION_PLAN.md:247` says can't test the real paths.
- **Website pay links are built but not committed:** `/pay/[ref]`, `app/api/pay/*`, `lib/pay-link.ts` and the `flow==='pay_link'` webhook branch. The database side (the 033 RPCs) is already live.
- **Nothing is protected by git.** About 156 changed or untracked paths exist only on this disk, including migrations 023–040, which are the only written record of the live schema.
- **The connections I can use reach the live database and are not read-only.**
  - `.mcp.json:7-10` (`supabase-reports`, `project_ref=jwslaq…`) and `.mcp.json:3-6` (`supabase-website`, `dvbkk…`) have no `read_only=true`.
  - The account-wide claude.ai Supabase connector in this session exposes `execute_sql`, `apply_migration`, `create_branch`, `pause_project` and `restore_project` on every project.
- **No safety net yet:**
  - No tests (`package.json:6-12` has lint only) and no staging database.
  - The backup tier is unknown: free tier means no daily backups, and PITR is a paid add-on.
  - The Khalid manager seed is still sitting in `031_roles_and_homes.sql:148-150`.
- **Demo mode (`dev-demo` on :4001)** is the only safe local mode. It is good for UI work and nothing else.

## 2. Risks to the live software right now

| # | Risk | Evidence | Fix |
|---|---|---|---|
| 1 | **HIGH.** Running `dev` (:4000) or `prod-local` (:4002) reassigns real customers' jobs. Just loading Bookings, Home or My Jobs runs `runAutoDispatch` with the service-role key. That writes `assigned_inspector`, `status`, `dispatch_review_reason` and `dispatch_events`, moves soft holds and queues `customer_notices`. `prod-local`'s `GUEST_MODE=true` doesn't make it a demo, because `next start` sets NODE_ENV=production and that turns IS_DEMO off. `.next-prod/` also already holds a build with the live ref inlined. | `lib/schedule-data.ts:247-321`, `lib/bookings-data.ts:518,534-542,589-632`, `lib/my-day.ts:311`, `lib/env.ts:14-16`, `.claude/launch.json:5-13,43-58`, `ls -d .next-prod` | Today: rename both entries to `dev-LIVE-DB-do-not-use` / `prod-local-LIVE-DB-do-not-use`, or point them at staging in the same edit. Delete `.next-prod/`. Nobody starts them until the §4 env move is done and checked. |
| 2 | **HIGH.** `.env.local` leaks live values into anything run or built from the repo folder. Next loads it for `next dev`, `next build` and `next start`. Any key a launch.json `env` block leaves out falls through to the live value. `scripts/fix-ai-unicode.mjs:28-38` reads it directly. `netlify deploy --build` runs `npm run build` locally (`netlify.toml:31-33`), so the live `NEXT_PUBLIC_SUPABASE_URL` would be built into a "staging" bundle. | `.env.local` (names only), `netlify.toml:31-33` | Move the production values to a file outside the repo that Next never loads (§4 Local setup). Put staging values in `.env.local`. |
| 3 | **HIGH.** I could write to live through MCP. A wrong `project_id` on the claude.ai connector's `apply_migration` or `execute_sql` would replay 001–040, including the Khalid seed, or change data on live. The §4 "explicit project ref" rule only covers scripts, not MCP calls. | `.mcp.json:3-10`; the deferred tool list in this session | Add `&read_only=true` to both `.mcp.json` URLs. Add a separate staging-only entry. Disconnect the claude.ai Supabase connector in claude.ai connector settings for this project, or hold me to this rule: never call `apply_migration` / `execute_sql` / `create_branch` / `pause_project` / `restore_project` with `jwslaq…` or `dvbkk…`. |
| 4 | **HIGH.** Following the `netlify.toml` header today ships the uncommitted expansion to inspectors. `netlify deploy --build --prod` from this folder builds the working tree with live `.env.local`. With the unlinked folder, the CLI prompts for a site, and `crescent-car-dashboard` is right there in the list. | `netlify.toml:1-5`, `ls -a .netlify` | Replace lines 4-5 of the header with a warning: no CLI deploys from this folder; the deploy method is in `EXPANSION_PLAN.md`. Every staging deploy goes through the guarded script in §4. |
| 5 | **HIGH.** Netlify deploy previews and branch deploys probably use the production env. `netlify.toml` has no context blocks, and UI env vars apply to every context by default. Pushing any branch would run auto-dispatch against live, and `URL` on a preview sends PDF prerenders to production. | `netlify.toml:31-36`, `lib/pdf-prerender.ts:37`, remote branches `alpha-worldwide-brand` and `fix/pass-item-stale-auto-comment` (`git branch -a`) | Phase 0 UI changes (exact paths in §5). No push to `origin` until they're confirmed. |
| 6 | **HIGH.** The website's `.env.local` uses a live Stripe key and the live database. Testing a `/pay` link locally makes real card authorisations. Stripe sends the event to the old production webhook, and on `checkout.session.expired` that webhook cancels the staff booking via `cancel_pending_booking`. | website `.env.local` (prefix `sk_live_`), HEAD `app/api/webhooks/stripe/route.ts:72-105` | Move it out of the repo like #2. Use Stripe test keys only, on staging. |
| 7 | **HIGH (latent).** Replaying migrations against live would apply the Khalid seed early. There is no `supabase_migrations` table, so `supabase db push` would re-run 001–040. | `031_roles_and_homes.sql:148-150`, `EXPANSION_PLAN.md:988` | Never run `supabase link` or `db push` against live. Move the seed into its own deploy-day file. |
| 8 | **MEDIUM.** The old app can't see website-paid jobs that land unassigned. They can arrive with a `dispatch_review_reason`. HEAD has no dispatch lane, and its list hides `pending_payment`. | `032:360-415`, HEAD `app/(app)/bookings/page.tsx` | Daily check using query Q2/Q3 (§5 Phase 0). The UI is not enough. |
| 9 | **MEDIUM.** The old app can double-book. With the slot index gone, HEAD's plain UPDATEs and `admin_create_booking` no longer refuse a clash. HEAD's assign also accepts role `admin`, so a job assigned to the CEO may not count as occupancy in the new engine. Legacy bookings with `hold_inspector` NULL block nobody, so the website can sell the same time twice. | HEAD `bookings/actions.ts:51-119` (assign at `:113`), `032:141-192` | Assign by hand using the Q4 output and the Bookings list, never the day schedule. Assign only to `inspector`-role accounts. Keep the gap to cutover short. |
| 10 | **MEDIUM.** The old day schedule shows at most one booking per fixed slot, and quarter-hour times show a blank label. The data is safe, but staff could miss a job. | HEAD `lib/bookings-data.ts:171-215`, `BookingCard.tsx:74` | Staff use the Bookings list, not the day schedule, until cutover. |
| 11 | **MEDIUM.** There may already be test holds in live, from Finish booking or quick holds tried on :4000 or :4002. Once the website deploys, their `/pay` links would take real money. | `032:448-520` | Run Q1. Rows in `dispatch_events` since 2026-10-12 (Q3) also show whether a local server touched live. Cancel test rows only with your OK. |
| 12 | **MEDIUM.** The work could be lost. A local commit protects against `git checkout .` / `git clean`, but not disk failure. | `git status` | Make a local commit plus an off-machine copy (§4 Git). |
| 13 | **MEDIUM.** `dev-demo` still loads the live service-role key and URL, because `.env.local` falls through. Any code path that misses its IS_DEMO check would write to live. | `.claude/launch.json:15-29`, `lib/schedule-data.ts:250` | Fixed by the move in #2. Until then, blank `SUPABASE_SERVICE_ROLE_KEY` and set `NEXT_PUBLIC_SUPABASE_URL=http://127.0.0.1:1` in its `env` block. |
| 14 | Low. Your account shows as non-admin in the old app: 030 set role `developer`, and HEAD only checks `role === 'admin'`. | HEAD `lib/auth.ts:59` | Fixed by the new app. |

## 3. What's left to build or connect

### (a) Backend wiring the real paths need

- **P0:** Run every real path end to end on staging:
  - the booking RPCs (`admin_create_booking_v2`, `commit_booking_assignment`, `hold_booking_capacity`, `move_booking_time`, `confirm_bank_transfer`, `confirm_balance_cash`, `admin_set_booking_details`);
  - `record_cash_transfer`, `set_cash_weekly_day`, `review_meal_claim`, `training_feedback_mark`, `create_customer_invoice`, `save_job_travel`, `admin_set_day_off`, `admin_set_home`, `ceo_set_manager`;
  - the walk-in `next_booking_reference` and the meal-receipt upload.
- **P0 bug:** Deleting a walk-in report after a stage-1 cash handover leaves its job active. The `CASH_IN_CUSTODY` trigger rejects the cancel, and the error is only logged (`lib/walk-in.ts:185-197` vs `035_cash_custody.sql`).
- **P0 bug:** `linkReportToSession` resets the checklist without clearing `counts._writer` or recomputing counts. This breaks the writer-token rule, and an open tab can quietly undo the reset (`lib/training.ts:2346-2353`).
- **P0:** Move the Khalid seed out of `031_roles_and_homes.sql:148-150` into `deploy/khalid_seed.sql`, which is not a migration. 031 then matches what live actually ran.
- **P0:** Do a full schema diff of live against staging (procedure in Phase 0/1). This replaces the 4-function `pg_get_functiondef` check, which becomes one part of it.
- **P1:** Make the payment-link base configurable with `NEXT_PUBLIC_PAY_LINK_BASE`. Today `PAYMENT_LINK_BASE` and `PUBLIC_SITE_URL` are hard-coded to production (`lib/booking-types.ts:428-440`).
- **P1:** Add an environment banner (LIVE / STAGING / LOCAL, based on the Supabase URL host).
- **P1:** Rewrite the `netlify.toml` header to say how production is actually deployed, once Phase 0 settles it. Record the final launch.json profiles in `EXPANSION_PLAN.md`, because `.claude/` is gitignored and will never be versioned.
- **P1:** Remove dispatch's fallback to a plain update with no capacity check (`lib/schedule-data.ts:305-309`). Make the ~80 `isMissingSchema` fallbacks log loudly. Stop `travelLegsReady()` returning false on any error (`lib/travel-legs.ts:55-60`).
- **P1:** `getTravelLegs` uses `.limit(5000)`, but PostgREST caps responses at 1000 rows. Switch to `fetchAll` (`lib/travel-legs.ts:32`).
- **P1:** Audit the guards on service-role reads (`lib/training.ts:540`, `lib/payroll.ts:272,716-736`, `lib/meal-claims.ts`, `reports/export/route.ts`).
- **P1:** Add minimal tests for `lib/scheduling.ts` and the money maths (payroll net, fuel recovery, cash shortfall, P&L). Add a `typecheck` script (`tsc --noEmit`).
- **P1:** Write the cutover cleanup SQL (Phase 4). It works from a list of rows you review one by one, never a blanket UPDATE.
- **P2:** Decide whether dispatch should run on every inspector's My Jobs load (`lib/my-day.ts:311`).
- **P2:** Update `.env.example`: `GROQ_API_KEY`, `GROQ_MODEL`, `DISPATCH_WEBHOOK_SECRET`, `CHROMIUM_PACK_URL`, `CHROME_PATH`, `PUPPETEER_EXECUTABLE_PATH`, `NEXT_PUBLIC_PAY_LINK_BASE`.

### (b) Outside connections

- **P0:** Env vars. The website needs `REPORTS_APP_URL` and `DISPATCH_WEBHOOK_SECRET`, and the app needs the same `DISPATCH_WEBHOOK_SECRET`. None of these is set anywhere yet.
- **P0:** Give `pingDispatch` a ~3 s `AbortSignal.timeout` (website `lib/pay-link.ts:187`). Make the `already_paid` retry still send `notifyPaidBooking` (`route.ts:284-293`).
- **P1:** Refuse `pay_link_submit_details` once details are in (`details_submitted_at` set) or the job is assigned. Rate-limit `GET /pay/[ref]`.
- **P1:** Check the Stripe Dashboard live endpoint is subscribed to `checkout.session.completed` and `checkout.session.expired`.
- **P1:** Check the website's production `NEXT_PUBLIC_SUPABASE_URL` is `jwslaq…` and its deployed commit is `21ad19b`.
- **P2:** Fix the email copy:
  - The deposit email says "Total paid".
  - A balance payment sends no email.
  - `slotLabel` shows raw times like `10:15`.
- **P2:** Use a separate Groq key for staging.
- **P2:** Persist the Nominatim geocode cache in Supabase.
- **P2:** Set up custom SMTP in Supabase Auth.
- **P3, after go-live:**
  - Google Routes API. `estimateDrive` is synchronous, so this needs a refactor, and travel km need freezing on `travel_legs`.
  - WhatsApp Cloud API or web push.
  - Google Calendar.
  - Google Ads conversions for pay-link payments.
  - Ads, Meta and Alaan spend imports.

### (c) Decisions blocked on the client

These come from `EXPANSION_PLAN.md:249-258` and `:1656`.

- **P0:** May `free_inspector_for` pick a trainee? Today it can, on live, for website bookings.
- **P0:** At cutover, should dispatch auto-assign the legacy unassigned future jobs, or do we assign them by hand first? I recommend by hand first, enforced by the Q2 gate in Phase 5.
- **P1:** Website availability still offers Dubai 09:30 and has no long-distance travel buffer, while the app's engine has one.
- **P1:** Should unassigning send the job back to dispatch?
- **P1:** Should an inspector get a warning when walk-in job creation fails?
- **P2:**
  - Home counts unpaid bookings in "where customers come from", while the P&L counts paid ones. Which is right?
  - The P&L labels every invoice-paid job "Alpha".
  - Admins can't redo a completed report without moving the booking back.
  - There are two places to enter Alaan.
  - Inspectors only see their own reports.
  - Training: may the main inspector see the trainer's decisions before release, and can a session be cancelled after a report is submitted?

## 4. How we develop without touching the live app

### Staging database: one separate Supabase project

- **What:** `crescent-staging` in ap-south-1. Apply 001→040 from the working tree (seed moved out first), then add synthetic seed data.
- **Why not local Supabase or Branching:**
  - Phones, Netlify functions (PDF) and Stripe test webhooks need a public URL.
  - Branching needs Pro, committed migrations and a migration history that matches live, and it auto-applies migrations to production on merge.
  - A local stack is still fine as my own inner loop.
- **Getting a project slot:**
  - Upgrading the org that holds `jwslaq…` to Pro also gives live daily backups, which we need anyway.
  - Do **not** pause `dvbkk…`. It is still the website's rollback target (website `.env.local` comment; `.mcp.json:3-6`), and a free project paused for more than 90 days can't be restored from the dashboard.
  - Free up a slot elsewhere only after you confirm the project is no longer needed.
- **Applying migrations** (psql and the Supabase CLI aren't installed). Either:
  - (a) you paste 001→040 into the staging SQL editor in order, or
  - (b) I run `npx supabase@2.121.0 db push --db-url "$STAGING_DB_URL"` through a wrapper that refuses if the URL contains `jwslaq` or `dvbkk`.
  - `supabase link` is never run in this repo.
- **Where secrets go:**
  - The staging DB connection string lives in `C:\Users\Fahad\.crescent-secrets\staging-db.env`, outside the repo, a name Next never loads.
  - Staging API keys go in the repo's new `.env.local` (see Local setup). There is no `.env.staging`: it isn't gitignored (`.gitignore` only covers `.env` and `.env*.local`).
- **MCP:**
  - Add a separate `supabase-staging` entry in `.mcp.json` with the staging `project_ref`. That is the only MCP I use for writes.
  - Live entries get `&read_only=true`.
  - I never use the account-wide connector's write tools.
- **Auth:** set the Site URL and redirect URLs to the staging app's alias URL (`staging--<site>.netlify.app`).
- **Seed:**
  - Accounts for CEO, Khalid (`is_manager`), developer, inspector and trainee, on email addresses you control.
  - Synthetic bookings, reports and cash rows.
  - No production customer data.

### Staging deploys (two new Netlify sites)

- **`crescent-car-dashboard-staging` env:**
  - Staging `NEXT_PUBLIC_SUPABASE_URL`, `NEXT_PUBLIC_SUPABASE_ANON_KEY` and `SUPABASE_SERVICE_ROLE_KEY`.
  - A new `PDF_TOKEN_SECRET`, a staging-only `DISPATCH_WEBHOOK_SECRET`, a separate `GROQ_API_KEY` and `CHROMIUM_PACK_URL`.
  - `NEXT_PUBLIC_APP_URL` = the staging alias URL, `NEXT_PUBLIC_PAY_LINK_BASE` = the staging website's `/pay/`, and `NEXT_PUBLIC_ENABLE_GUEST_MODE` unset.
- **`crescent-car-checks-staging` env:**
  - `sk_test` / `pk_test` keys, plus a test-mode webhook at `<staging>/api/webhooks/stripe` with its own `STRIPE_WEBHOOK_SECRET`, subscribed to completed and expired.
  - `REPORTS_APP_URL` = the staging app, with the same staging `DISPATCH_WEBHOOK_SECRET`.
  - `NEXT_PUBLIC_APP_URL` = the staging website URL.
  - `BUSINESS_OWNER_EMAIL` = your address, or `RESEND_API_KEY` unset.
  - GA, GTM and Ads unset.
  - Add the staging domain to the Maps key's allowed referrers.
- **Build from a separate folder, never the repo:**
  - Folder: `C:\Users\Fahad\crescent-staging-build\{reports,website}`.
  - Fill it with `robocopy <repo> <dir> /MIR /XD node_modules .git .next .next-demo .next-prod .netlify /XF .env.local .env`.
  - Its own `.env.local` holds staging values only, so any missing key falls back to staging, never live.
  - Its own `.netlify/state.json` is created by `netlify link --id <staging-site-id>`.
- **Deploy only through `deploy-staging.ps1`, kept in that folder.** The script:
  - refuses if its arguments contain `--prod` or `0cbb9bbb`;
  - refuses if `state.json`'s siteId isn't the staging id;
  - refuses if `.env.local` contains `jwslaq`;
  - then runs `netlify deploy --build --site <staging-id> --alias staging`.
  - This needs no commit and no push.
- **HEAD for the rehearsal:** with your OK, `git worktree add C:\Users\Fahad\crescent-staging-build\head-6899b97 6899b97`. This adds a second checkout and leaves the working tree untouched; no stash or checkout. Build it with the same staging `.env.local`, through the same script.

### Local setup

These are launch.json and file moves you approve. I am read-only right now.

- **You move the production secrets out of the repos:**
  - App `.env.local` → `C:\Users\Fahad\.crescent-secrets\reports-prod.env`.
  - Website `.env.local` → `…\website-prod.env`.
  - Then create a new `.env.local` in each repo with staging values, or with no Supabase/Stripe keys until staging exists.
  - `scripts/fix-ai-unicode.mjs` will then read staging.
- **launch.json:**
  - Rename `dev` / `prod-local` (risk #1) until they're confirmed on staging.
  - `prod-local` is rebuilt into its own `NEXT_DIST_DIR`, because `NEXT_PUBLIC_*` values are inlined at build time, and it loses `GUEST_MODE=true`.
  - Delete `.next-prod/` now.
  - `dev-demo` gets a blank service key and a dummy URL.
- **Verify:** load each server's Settings page with the banner on. The host must say STAGING or LOCAL.
- **Record** the final launch.json in `EXPANSION_PLAN.md` (`.claude/` is gitignored, `.gitignore` tail).

### Git: master stays exactly what's live

- **Branch label, with your OK:** `git switch -c expansion` in the app repo and `pay-links` in the website repo. No files change.
- **Backup, two layers:**
  1. A local commit on `expansion`, never pushed to `origin`. This protects against `checkout`/`clean`. It cannot include `.claude/`, `.netlify/`, `.mcp.json` or `.env*.local`, which are all gitignored.
  2. An off-machine copy. Either:
     - push `expansion` to a **new** private repo (for example `slateandcode/crescent-reports-backup`) that no Netlify site watches, never `origin`; or
     - copy a zip to Drive or OneDrive that excludes `.env*`, `node_modules` and `.next*`, or encrypt it, because the prod env files hold service and `sk_live` keys.
  - Before the website push, check `git check-ignore -v .env.local` in the website repo.
- **When a commit becomes necessary:** cutover day, which needs a known commit to deploy and to roll back to. Pushing to `origin` is allowed only after the Phase 0 Netlify changes are confirmed.
- **Website commit:**
  - Stage by explicit path: `app/pay/`, `components/pay/`, `app/api/pay/`, `lib/pay-link.ts` and the webhook route.
  - Leave out `Crescent Car Check logo.ai` and the 5 PNGs.
  - Never deploy from `setup/backend-wiring`.

### Testing the real paths on staging

- **Logins:** real staging logins per role, on desktop and on a phone over mobile data.
- **Stripe test cards:**
  - `4242 4242 4242 4242`: success.
  - `4000 0000 0000 9995`: declined.
  - `4000 0025 0000 3155`: 3-D Secure.
- **Phone numbers:** only your own or obviously fake numbers.
- **Flows:**
  - Quick availability → Finish booking → pay link → test payment. Check `commit_link_payment`, the capture, the `/api/dispatch` ping and the assignment.
  - Payment with no capacity (the authorisation is cancelled).
  - Deposit, then cash balance. Balance paid twice (refund). Expired link (the booking is not cancelled).
  - Walk-in deleted before and after a stage-1 handover.
  - Cash custody, meal claims, payroll marked paid.
  - Training session with linked reports.
  - Travel and Source required at Complete.
- **Cutover rehearsal:**
  1. Deploy the HEAD worktree to the staging app and leave a report half-edited on a phone.
  2. Deploy the staging website.
  3. Deploy the expansion.
  4. Run `deploy/khalid_seed.sql`.
  5. On the phone, close and reopen the tab and confirm the `ccr-draft:<id>` draft is recovered.
  6. Rehearse the rollback by publishing the HEAD deploy again, then check the rollback notes in §5.

## 5. Step-by-step rollout

**Phase 0: Stop the exposure (today)**

- **Goal:** nothing new touches live.
- **You, in Netlify, on both production sites:**
  - Site configuration → Build & deploy → Continuous deployment → Branches and deploy contexts → Configure:
    - Branch deploys: "Deploy only the production branch".
    - Deploy Previews: "None".
  - Belt and braces: Site configuration → Environment variables → each Supabase/Stripe key → scope it to the Production context only.
  - Verify: the Deploys list shows no Deploy Preview or Branch deploy entries after a refresh.
- **You, also in Netlify: settle how production deploys.**
  - Under Continuous deployment → Repository / Build settings, check whether a repo is linked and whether builds are "Active" or "Stopped".
  - In the Deploys list, check whether recent production deploys name `master@<commit>` (git) or show a manual/CLI deploy.
  - Write the answer into `EXPANSION_PLAN.md`.
- **You, local:**
  - Stop using :4000 and :4002.
  - Move both `.env.local` files out (§4).
  - Delete `.next-prod/`.
  - Make the local commit plus the off-machine backup.
- **You, Supabase:**
  - Check the plan tier (Organization → Billing) and Database → Backups.
  - Owner-run, read-only schema dump of live, saved outside the repo: `pg_dump --schema-only` (PostgreSQL 17 client) or `npx supabase@2.121.0 db dump --db-url <live>` (needs Docker).
- **Read-only queries.** You run them in the dashboard SQL editor, or I run them only after `read_only=true` is in `.mcp.json`. Here `today = (now() at time zone 'Asia/Dubai')::date` and `active = booking_status in ('pending_payment','paid_new','time_confirmed','inspection_in_progress')`.
  - **Q1, test holds:**
    ```sql
    select id, customer_name, inspection_date, slot_time, payment_link_sent_at, hold_inspector, created_at
    from bookings
    where manual_booking and booking_status = 'pending_payment'
      and (payment_link_sent_at is not null or hold_inspector is not null)
    order by created_at;
    ```
    Pass: zero rows, or you recognise every row as a real staff booking.
  - **Q2, unassigned future:**
    ```sql
    select id, booking_status, inspection_date, slot_time, dispatch_review_reason
    from bookings
    where inspection_date >= today and active and assigned_inspector is null
    order by inspection_date, slot_time;
    ```
    Pass: zero paid rows (`paid_new`, `time_confirmed`).
  - **Q3, since 2026-10-12:**
    - `select * from dispatch_events where created_at >= '2026-10-12'` should return 0 rows. Any row means a local server ran dispatch on live.
    - `select * from customer_notices where created_at >= '2026-10-12' and handled_at is null`
    - `select id, dispatch_review_reason from bookings where dispatch_review_reason is not null and active`
    - Pass: you have reviewed and actioned every row.
  - **Q4, clashes:**
    ```sql
    select assigned_inspector, inspection_date, slot_time, count(*)
    from bookings
    where inspection_date >= today and active and assigned_inspector is not null
    group by 1, 2, 3
    having count(*) > 1;
    ```
    Pass: zero rows. Also eyeball a per-inspector, per-date list ordered by `slot_time` for overlapping quarter-hour times.
  - **Q5, stale in-progress:**
    ```sql
    select id, inspection_date, report_id
    from bookings
    where booking_status = 'inspection_in_progress' and inspection_date < today;
    ```
    This feeds the Phase 4 cleanup.
- **Hand assignment:**
  - Work from Q2. Assign each job on its `/bookings/<id>` page in the old app, never from the day schedule.
  - Assign only to `inspector`-role accounts, checking Q4 before each one.
  - Re-run Q4 afterwards.
- **Daily until cutover:** you (or Khalid) run Q2, Q3 and Q4 at 09:00 Dubai from a saved SQL snippet. Assign anything new the same way, and contact the customer on any `customer_notices` row.
- **Me, once approved:**
  - Rename and fix the launch.json entries.
  - Add the `netlify.toml` header warning.
  - Add `read_only=true` to `.mcp.json`.
  - Any data fix (for example cancelling Q1 test rows) waits for your OK on each row.
- **Gate:**
  - No local process or env file points at `jwslaq…`.
  - Previews and branch deploys are confirmed off.
  - The deploy method is known.
  - Both backups exist.
  - Q1 is clean, Q2 has zero paid rows, Q4 has zero rows.

**Phase 1: Staging up**

- **Goal:** a full copy of the stack with no real data.
- **You:**
  - Create the Supabase project (Pro or a confirmed free slot) and the two Netlify sites.
  - Set up Stripe test keys and the test webhook.
  - Put the staging DB URL in `…\.crescent-secrets\staging-db.env`.
- **Me:**
  - Move the seed out of 031.
  - Apply 001→040 by method (a) or (b).
  - Dump the staging schema the same way as live and diff the two. Pass: only owner/grant noise. Any function, trigger, policy, index or constraint difference gets resolved before Phase 3.
  - Write the seed, build the staging folders and `deploy-staging.ps1`, deploy both sites and add the banner.
- **Gate:**
  - Each role logs in on staging.
  - Staging `/api/availability` works.
  - The banner says STAGING.
  - The schema diff is clean.

**Phase 2: Fix and wire**

- **Goal:** close the §3a and §3b P0/P1 items.
- **Me:**
  - The walk-in/cash bug and the `_writer` bug.
  - `PAY_LINK_BASE`, the `pingDispatch` timeout and the details lock.
  - Travel `fetchAll` and removing the dispatch fallback.
  - The read-guard audit.
  - Tests and the typecheck script.
- **You:** get the §3c P0/P1 answers from the client.
- **Gate:** tsc, ESLint, tests and `next build` are clean, and staging is redeployed.

**Phase 3: End to end on staging**

- **Me:** run the §4 checklist plus the cutover and rollback rehearsal.
- **You and Khalid:** click through on phones as each role.
- **Gate:** every item passes, and you sign off.

**Phase 4: Prep (1–2 days before)**

- **Me:**
  - Remove `PayPageNote` (`components/bookings/v2/bits.tsx:50-57`, `TodayBoard.tsx:53`, `FinishBooking.tsx:703`) and update `lib/booking-types.ts:428`.
  - Commit `expansion` and `pay-links`.
  - Write `deploy/khalid_seed.sql`.
  - Write the cleanup SQL as SELECTs that produce a review sheet. Each statement is then an `UPDATE … WHERE id IN (<ids you ticked>)`:
    - (a) Old-app cash jobs stored as `payment_method='online'`. You mark each row cash or online from your own records, because HEAD-created rows can't be told apart reliably.
    - (b) Q5 rows. Set `report_sent` where the linked `inspection_reports.status='completed'`; you decide each of the rest.
- **You:**
  - Confirm Pro daily backups exist, or plan the full manual dump in Phase 5.
  - Confirm the website's deployed commit and Supabase URL, and the Stripe webhook events.
  - Set the production env vars:
    - website: `REPORTS_APP_URL` and `DISPATCH_WEBHOOK_SECRET`;
    - app: the same `DISPATCH_WEBHOOK_SECRET`, and check `SUPABASE_SERVICE_ROLE_KEY` is set and `GUEST_MODE` is unset.
    - These take effect on the next build.
  - Brief the inspectors: Travel and Source become required at Complete, and the reload steps below.
- **Gate:** all of the above are confirmed.

**Phase 5: Cutover night**

Quiet window: 22:00–00:00 Dubai, after the last inspection (09:30–21:00), on a night with a light next morning.

1. **Drafts:**
   - At 21:30, message inspectors: "Finish or save any open report and close the Crescent tab."
   - Wait until every inspector has replied.
   - Run `select id, inspector_id, updated_at from inspection_reports where status = 'draft' and updated_at > now() - interval '2 hours'`. Any row means you confirm with that inspector before going on.
2. **Backup:**
   - Run a full `pg_dump` (schema and data) of live, owner-run, saved outside the repo and encrypted, because it holds customer PII.
   - It does **not** include the Storage buckets `report-photos`, `report-pdfs` or `meal-receipts`. No step tonight touches them, and the PDFs can be regenerated.
3. **Website:**
   - Deploy `pay-links` by the method Phase 0 found: either merge and push, or a CLI deploy from a clean worktree of the commit.
   - Smoke test: `/pay/CCB-ZZZZZZ` returns 404, `/api/availability` works, and the self-serve checkout page loads (no payment).
4. **App:**
   - Run the approved cleanup SQL.
   - **Gate:** re-run Q2. Zero rows, or only rows you consciously left for dispatch per the §3c decision.
   - Merge `expansion` into master and deploy it by the Phase 0 method. A CLI deploy goes from a clean `git worktree` of the merged commit with no `.env.local`; this is the only time `--prod` is allowed, and you run it.
   - Write down the deploy ID and commit.
5. **Smoke test as the developer account:**
   - Open Bookings. This is the first live dispatch run.
   - Review the new `dispatch_events` rows.
   - Then Home, My Jobs and the role pages.
6. **Khalid seed:** run `deploy/khalid_seed.sql` only after step 5 passes.
7. **Inspectors.** Send: "Close the Crescent tab completely (swipe it away), reopen the app link, open your report; if the recover-draft banner appears, tap Recover and wait for Saved." Watch the morning.
8. **Day 1 monitoring:**
   - Netlify function logs and Supabase logs for `SLOT_UNAVAILABLE`, `CAPACITY_TAKEN`, `CASH_IN_CUSTODY` and "Server Action not found".
   - Also `customer_notices` and Q4.

**Rollback**

- **App code:**
  - In Netlify, publish the previous `6899b97` deploy again. Turn on "Stop auto publishing" so the next push doesn't replace it.
  - Then set Khalid's `is_manager = false`. Leave the website as it is.
- **After a code rollback, HEAD reads data the new app created:**
  - Training reports (`report_role='training'`) look like normal reports. Staff must not send any report from `select id from inspection_reports where report_role = 'training'`.
  - Quarter-hour bookings and second same-slot bookings vanish from HEAD's day schedule. Staff use the Bookings list, and the daily Q2/Q3/Q4 checks resume.
- **Website:** once any pay link has been sent, never roll back past the pay-link commit, because the old webhook would cancel the bookings. Fix forward instead. Before the first link is sent, a rollback is safe.
- **Schema:** forward-only. There are no down migrations, and the slot index can't be recreated once two active bookings share a slot.
- **Data:**
  - Prefer targeted fixes from `dispatch_events`, compared against the pre-cutover dump.
  - A full restore (Pro backup or the manual dump) is the last resort, because it wipes website bookings made after the snapshot and doesn't bring back Storage objects.

## 6. What I need from you

1. **Today, local:**
   - Move both `.env.local` files into `C:\Users\Fahad\.crescent-secrets\` and delete `.next-prod/`.
   - Approve my edits to launch.json (rename or point at staging, blank the demo keys), the `netlify.toml` header warning, and `read_only=true` in `.mcp.json`.
   - Disconnect the claude.ai Supabase connector for this work, or accept the rule in risk #3.
2. **Today, Netlify:**
   - Turn off Deploy Previews and Branch deploys on both production sites, using the §5 paths.
   - Tell me how production is deployed: is a repo linked, are builds active or stopped, and what do recent deploys show?
3. **Today, backup:** the local commit on `expansion` plus an off-machine copy (a new private repo, never `origin`, or a zip with no secrets).
4. **Today, Supabase:**
   - Tell me the plan tier and what the Backups page shows.
   - Take the read-only schema dump of live.
   - Run, or approve me running read-only, Q1–Q5, then hand-assign from Q2 and Q4.
   - Pick who does the daily 09:00 check.
5. **Staging:**
   - Create `crescent-staging`. Upgrading to Pro is preferred; don't pause `dvbkk…`.
   - Put its DB URL in `…\.crescent-secrets\staging-db.env`.
   - Choose migration method (a) you paste, or (b) I push via the guarded wrapper.
6. **Create** the two Netlify staging sites, Stripe test-mode keys and a test webhook endpoint, and give me the staging site IDs for `deploy-staging.ps1`.
7. **Before cutover, confirm:** the website's deployed commit and Supabase URL, and the Stripe webhook event subscriptions.
8. **Client answers** to the §3c P0/P1 decisions, starting with whether trainees can be auto-assigned.
9. **Pick** the cutover night, tell inspectors, and plan to run the manual `pg_dump` and the production deploy yourself.