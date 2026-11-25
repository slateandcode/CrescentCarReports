# Crescent — Backend plan: connecting the v591 frontend to the real database

Written 2026-10-28, refreshed 2026-11-02. Read-only research: no project file was edited, no SQL was run, and no database was touched. Paths are relative to the project root `C:\Users\Fahad\Desktop\Work\Slate And Code Work\Softwares\Crescent Car Reports` unless noted. The website repo is `C:\Users\Fahad\Desktop\Work\Slate And Code Work\Websites\Crescent Car Checks`. `file:N` means the line in the working tree on 2026-10-28, except where a 2026-11-02 note gives a newer line.

> **2026-11-11 progress (nothing applied to live).**
> - **Live inventory, read-only** (`begin transaction read only`, confirmed `transaction_read_only = on`):
>   - Live = 001–041; none of 042–050's objects exist.
>   - Live is used for **reports** (521 rows). `bookings` has 11 old rows, 0 upcoming, 0 open pending payments, 0 staff pendings.
>   - `cash_transfers`, `cash_handovers`, `payroll_payments`, `operating_costs`, `alpha_invoices`, `travel_legs` and `training_sessions` are **all empty**.
>   - So 043–050 change empty tables. 042 is the one touching a daily path: the insert trigger on `inspection_reports`.
>   - Constraint names verified: `bookings_customer_source_check`, `alpha_invoices_kind_check`.
> - **Rollback captured** from live (`pg_get_functiondef` + grants + constraint defs) in `deploy/rollback/042_down.sql`, `043_down.sql`, `047_down.sql` and `050_down.sql`. Each file has a hand-added header that drops the objects its migration creates.
> - **Written, not applied:**
>   - `supabase/migrations/042_roles_trainee.sql`
>   - `043_pending_payment_fpw.sql`
>   - `050_b2b_cash_and_cars.sql`
>
>   All three, plus the rollbacks, pass Postgres 17's parser offline (pglast: statements + plpgsql bodies). They are not yet executed against any database. Staging must run them first.
> - **App switch done for 050:** `createAlphaInvoice` passes `p_kind` for non-Alpha accounts (Alpha omits it, so it works before or after 050) and no longer refuses Cash & Cars live.
> - **App switches for 043 are not done yet:** `create_booking_v3`, `cancel_pending_payment` and nav-counts. They are left until staging exists to test against.
> - **Staging (same day):**
>   - Created `pwmviuybtjymvakaahdk` and built it from 001–041. It matches live; see `STAGING.md`.
>   - 042/043/050 applied and behaviour-tested: 33/33 pass (`deploy/staging-tests/`). Rollback was tested and fixed.
>   - The app runs against it on :4005.
> - **044–048 written and tested on staging (same day).** Each has a hand-written `deploy/rollback/04x_down.sql`. All five applied twice cleanly. Undoing 048→044 restores staging's exact schema; the only difference is the cost-category check, which comes back `NOT VALID` by design.
>   - **Tests:** `deploy/staging-tests/20_checks_044_048.sql` passes **68/68**, and the 042/043/050 suite still passes 33/33 with everything applied.
>   - **Bugs the tests caught, fixed before anything reached live:** 047's collector read policies recursed between `cash_transfers` and `cash_transfer_items` ("infinite recursion"). They now go through security-definer helpers.
>   - **Design notes:**
>     - 047 keeps `cash_handovers` writable; making it select-only waits for Phase 4.
>     - 046 doesn't tick Home tasks in SQL; that stays in the app.
>     - `month_close` is readable by CEO / Admin only. Inspectors use `month_is_closed()`.
>     - 045 has no seed; the app loads the list after sign-off.
> - **App switched to the new database calls (2026-11-14, main folder, uncommitted).** Tested through the real UI on staging (:4005); the demo (:4001) still passes.
>   - **Bookings:** `createManualBooking` → `create_booking_v3`. The 30-min hold and the follow-up UPDATE are gone. `cancelHold` → `cancel_pending_payment`. The Waiting count covers every open link. The trainee-busy hold clause is dropped.
>   - **Costs:** `saveAlaanExtra` → `save_alaan_extra`; `getAlaanExtrasFor` reads live. The bills grid sends `bill_key` and retries without it before 044. MONTH_FINALIZED maps to "<Month> is finalized — reopen it first".
>   - **Tasks:** new server-only `lib/tasks-db.ts` (list + finalize sync), and `task-actions` live with conditional updates.
>   - **Month close:** `lib/month-close.ts` live (cached reads; inspectors use `month_is_closed`). Costs keep fuelSpend in `month_close_private`. The costs and marketing finalize no longer capture snapshots in demo only (a bug the staging test caught). Marketing maps MONTH_FINALIZED.
>   - **Cash:** `receiveCash` → `record_cash_receipt`; `undoCashReceipt` → `undo_cash_receipt`; `undoCashCollected` → `undo_cash_collected` (falls back to the old path before 047); `receiving` turns on when `cash_transfers.kind` exists.
>   - **Payroll:** "Mark paid" stores the payslip snapshot (048), including travel figures (`fuel.*`) and the cars it covers (`carIds`). PAID_MONTH has messages.
>   - **Paid payslips read the snapshot (2026-11-14):** `monthLines` puts the saved figures back on a paid line (`frozen`, with `liveNet` keeping today's net). Payroll, the payslip PDF, My Salary and P&L show the paid figures. A later change still shows as "AED X still owed" on Payroll, and Outstanding counts it. Staging test 6/6 (`stg-payslip.cjs`).
>   - **Cash CSV (2026-11-14):** the "Kind" column reads `cash_transfers.kind`: receipt → "Received by CEO", old stage-2 handover → "Admin to CEO (before v591)", stage 1 → "Weekly to admin (before v591)". Before 047 it reads without `kind` (every stage-2 row "Received by CEO", as before). Staging 3/3 (`stg-cash-csv.cjs`).
>   - **Fuel price × car average (051, 2026-11-14):** `fuel_prices` (month, grade, AED/L; read by all signed in, written by is_admin; MONTH_FINALIZED when costs are finalized) and `inspector_cars.km_per_litre` + `fuel_grade`. Rate per day = that month's price for the grade ÷ km/L; a month without a price carries the latest earlier one; no average → tank ÷ range; nothing → AED 0.40. Read in `lib/fuel.ts` (`fuelRate`, `priceFor`), `lib/fuel-prices.ts`; used by Costs, Payroll, P&L and marketing job costs. Costs page: "Fuel prices · <month>" panel (office edits) and Average + Fuel in Car settings. Applied on staging, re-run and rollback tested, seeded with the real Sep–Nov 2026 prices. Staging 12/12 (`stg-fuel.cjs`, `stg-fuel-carry.cjs`). LIVE DATA NOTE: Abdullah's live car row is test data ("asd", AED 32 / 12 km = AED 2.67/km) — fix before go-live.
>   - **Full check on staging (2026-11-18):** a known August 2026 seeded (`aug-seed.sql` / `aug-clean.sql`) and reconciled by hand across P&L, Home, Costs, Payroll and Marketing — 20/20 (`aug-recon.cjs`): revenue 1,047 (uncollected cash out), marketing 1,700, fuel 129.34 (230 km × 3.49 ÷ 14 + 180 km × 0.40), operating 964.34, payroll 7,235, net −8,852.34; finalized month reads the frozen copy unchanged. Every page × CEO / Khalid / inspector / trainee (`stg-pages.cjs`): access rules hold, no errors. Meal claims end to end (claim with receipt photo → AED 15 cap → Khalid approves → in pay) 6/6. Trainee files their own training report (042) and earns nothing 3/3; inspector records travel on a job → Costs uses those km 2/2. Khalid: books, edits a car / fuel price, Cash read-only, DB refuses him a receipt 6/6. Stripe path: app card booking → `commit_link_payment` (the website webhook's call) → paid + dispatched, leaves Awaiting, repeat harmless; report PDF renders, caches, signed link 5/5. SQL checks 66/66 + 136/136. Fix made: one retry on a dropped connection in `readFuelPrices`. Not covered: a real Stripe card payment (needs the website + Stripe test keys — the DB call it makes is tested). Back-to-back full run: 2 test-timing failures (fixed waits too short while the dev server was busy — re-checked by hand: inspector cancel works; Mark paid saves in < 1 s), then the management token was revoked mid-run, so meals step 5 / aug-recon / pay-pdf / clean-up couldn't reach the DB (all passed individually earlier the same day). Tests now poll instead of fixed waits; August test data removed with the staging service key (`aug-clean-rest.cjs`). Full back-to-back re-run (fresh token, 2026-11-18): SQL checks 99/99, 99/99, 204/204 with every migration re-applied; every app suite passed (bookings 6/6 after a one-off Supabase API hiccup on its last step, re-run alone); every page × 4 roles clean; demo 7/7; staging left clean.
>   - **Meal credit removed (2026-11-23, Ronit's feedback):** claims, approvals, the payslip / payroll / P&L meal lines, the route-card hint and the receipt route are gone; net = gross − fuel recovery; payroll total = gross pay. The `meal_claims` table (036, already live) is left untouched — dropping it is a separate live change that needs Fahad's go. Preview redeployed (6b03ff72…).
>   - **Booking-tool feedback (2026-11-23, Ronit):** trainees never take customer jobs — engine `TRAINEE_BLOCKER` in `lib/scheduling.ts` (Quick availability, holds, moves, dispatch) and migration **052** `free_inspector_for` skips `is_trainee` (applied + re-run + rollback tested on staging; live still has the 032 version). Ronit's case (2nd 12:00 JVC on Tue 24 Nov) now: new job → Imran, Victor's pending moves to Khalid (was Tariq). "Block website slots" removed (button, /bookings/schedule page, blockSlot/unblockSlot, getDaySchedule); `slot_blocks` table left. Preview NOT redeployed: Netlify skipped the build — Untold Archives team out of build credits (preview still on 6b03ff72 = meals removed).
>   - **Staging UI tests:** bookings 6/6, costs/tasks/cash/payroll 10/10. Demo regression 7/7, calendar suite passes.
>   - **Not done yet:**
>     - The Home tasks seed (waits for sign-off).
> - **Next:**
>   - Then the Phase 2 live apply in a quiet hour, with a backup first. Order: 050, 042, 043, 044, 045, 046, 047, 048, 051, 052 (051 needs 046; 052 needs 042).
>
> **2026-11-02 refresh (planning only; nothing applied, no DB or API touched).**
> - **Renumbered.** `041` is taken by `041_cash_and_cars_brand.sql`, which shipped live on 2026-10-30 from the Live Fixes worktree. The planned migrations 041–048 are now **042–049** everywhere: §0.2 table, every section, §F phases, rollback, dependency summary and §G.
> - **New migration `050_b2b_cash_and_cars.sql`** (§0.2, §D10a): Cash & Cars is a second B2B account, billed like Alpha. It widens `alpha_invoices_kind_check` and `bookings_customer_source_check`, gives `create_alpha_invoice` a `p_kind`, makes `create_customer_invoice` refuse Cash & Cars, and makes `booking_minutes('cashandcars')` return 120. That last change is a new finding: SQL gives Cash & Cars 90 minutes today, while the app gives it 120. The migration has no dependency on 042–049 and is applied with 042–048 in Phase 2.
> - **Corrected baseline.** Live DB = 001–041. The live app is now `origin/master` `04079c2` (Live Fixes: the Cash & Cars report brand), not `6899b97`. It still calls only `admin_create_booking`, `booking_slot_availability`, `check_rate_limit`, `delete_report_renumber` and `next_report_reference` (`git grep 04079c2`).
> - **Corrected claims:** the live `inspector_is_free` body is 037's, not 032's (§A0, §A1). Cash & Cars walk-in jobs and bookings fail live on the 024 check (§A6, §0.1). Several line numbers moved (§A1, §B4, §D9, §D10).
> - **Re-verified, still true:** First Paid Wins is refused inside 30 min; Receive-from refuses; trainee insert raises `TRAINING_NEEDS_SESSION`; month close is demo-only and the cash snapshot has no reader; tasks are demo-only. New gap list "DB objects the code expects" in §0.3.
> - **Open questions added:** G-B10, G-B11, G-R14 to G-R17 (§G).

**How to read this.**
- §0 gives the baseline, the one-screen status table and the consolidated migration list.
- §A–§D take each feature area in turn. Every sub-feature has the same five parts: 1 what the screen does, 2 data flow and formulas, 3 live status today, 4 what the backend needs, 5 risks and decisions.
- §E maps every headline number to its single source of truth.
- §F is the phased rollout.
- §G lists the open questions.

---

## 0. Baseline

- **Live database** (project `jwslaqufrdoodsxasxnr`): migrations 001–041 were applied by hand: 031–040 on 2026-10-12, and 041 (`041_cash_and_cars_brand.sql`, widens `inspection_reports_report_brand_check` to add `'cashandcars'`) on 2026-10-30. There is no migration-history table, so the files may differ slightly from what live ran (BACKEND_ROLLOUT_PLAN.md:19). Live may be missing 031's Khalid seed, which was deferred.
- **Live app** (2026-11-02): the deployed site should be `origin/master` = `04079c2` (Live Fixes: `c261025` adds the Cash & Cars report brand, `04079c2` is a header fix), not `6899b97`. Confirm the deployed commit in Netlify (`crescent-car-dashboard`) before relying on this. The diff `6899b97..04079c2` touches only the report document, `PackageSelector`, the brand libs and migration 041. `git grep 04079c2` shows RPC calls only to `admin_create_booking`, `booking_slot_availability`, `check_rate_limit`, `delete_report_renumber` and `next_report_reference`, and table access only to `bookings`, `inspection_reports`, `inspector_invites`, `inspector_profiles`, `report_photos` and `slot_blocks`. It never reads or writes the cash, payroll, costs, marketing, invoice, month-close or tasks tables, so additive migrations to those areas can't affect it. **New since 2026-10-30:** the live app creates `report_brand='cashandcars'` reports. They have no booking and no invoice. Once v591 is live they become uninvoiced Cash & Cars B2B jobs (§D10a).
- **v591 app**: uncommitted and undeployed. Every lib read and write has an `IS_DEMO` branch (`lib/env.ts:21-23`). "Live status" below means what the v591 code does with `IS_DEMO=false` against the live schema.
- **Website**: self-serve checkout is live. The `/pay/[ref]` page, `app/api/pay/*`, `lib/pay-link.ts` and the `flow==='pay_link'` webhook branch are built but uncommitted. Their database side (033) is live.

### 0.1 Status at a glance

| Area | v591 code against the live DB today | Backend work |
|---|---|---|
| Bookings: Pending payment + First Paid Wins | **Wrong semantics.** The DB still enforces a 30-min hard hold (`032:157-159`, re-declared unchanged in the live body `037:353-355`). The app has to send `hold_minutes=30` (`bookings/actions.ts:71,513` on 2026-11-02), so a First-Paid-Wins pair is refused inside 30 min. Re-verified 2026-11-02. | 043 + code |
| Bookings: drag / move / change time / cancel | Works for CEO and Admin. Small gaps: only the new date is locked, and pending moves don't restamp. | 043 + code |
| Bookings: inspector access, Possible jobs | **Misleading.** The engine reads through narrow inspector RLS, so it sees only that inspector. Create returns FORBIDDEN and cancel silently does nothing. | 042/043 + code (service-role reads) |
| Dispatch, `/api/dispatch`, walk-in jobs | Works. Env not set; previews could dispatch on live. | env + `netlify.toml` |
| Website `/pay` + webhook | DB side live; website code undeployed. | website deploy + copy change |
| Report editor, Job card, Travel, source, PDF | Works. | none |
| Trainee reports + Compare | **Trainee insert broken**: `guard_report_training_link` raises `TRAINING_NEEDS_SESSION` (`037:101-104`). Compare reads work. | 042 + trainee pay-role rows |
| Report invoice | Works (039). | P&L must split on `alpha_invoices.kind` |
| Home tasks & reminders | **Demo-only**: hidden live (`lib/tasks.ts:178`); actions refuse (`app/(app)/dashboard/task-actions.ts:26`). | 045 |
| Invites, Settings, team | Works. Admin is a two-step invite. | optional 049 |
| Cash: mark collected, undo collection, book reads | Works. | guards in 047 |
| Cash: Receive from (partial, oldest first), undo receipt | **Refuses** (`cash/actions.ts:155,203,217`; `lib/cash.ts:1527 receiving:false`). | 047 |
| Cash: Khalid read-only | UI only. The DB still lets him write (`is_admin()` on `bookings_update_admin` and `cash_handovers`). | 047 (RLS/RPC) |
| Payroll, meals, payslips, My Salary, mark paid | Works. No lock and no frozen payslip; fuel is recomputed live. | 048 |
| Operating costs: fuel, Alaan, ledger, recurring bills | Works. Finalize lock checks run only in the demo branch. | 044 (`bill_key`), 046 triggers |
| Salik & parking | **Refuses** (`operating-costs/actions.ts:306`). | 044 |
| Marketing: inquiries, ledgers, agency fee, KPIs | Works. The delete-lock check runs only in the demo. | 046 trigger |
| Finalize month (Costs / Marketing / Cash) | **Demo-only** (`lib/month-close.ts:86,89,110,127`). | 046 |
| Home tiles, P&L | Reads work. Always shows "Draft". Definition conflicts (see §E). | 046 + decisions |
| Alpha invoicing | Works. | none (050 keeps the Alpha call compatible) |
| B2B: Cash & Cars invoicing (2026-10-31) | **Refuses.** `createAlphaInvoice` returns "needs the database update first" for any non-Alpha account outside the demo (`app/(app)/alpha/actions.ts:51`). The live RPC call doesn't pass a kind (`:106-116`), and `alpha_invoices_kind_check` (`039:27`) has no `'cashandcars'`. Reads work: Cash & Cars reports from the live app already show in the Cash & Cars tab and in P&L/Home at AED 399. | **050** + code |
| B2B: Cash & Cars bookings + walk-ins (2026-10-31) | **Fails.** Source `'cashandcars'` violates the 024 `customer_source` check. `createManualBooking` returns the raw constraint message (`bookings/actions.ts:522`). `createWalkInJob` logs the error and returns null (`lib/walk-in.ts:130-134`), so a Cash & Cars walk-in report gets no job, no Job card and no Travel card. SQL also gives these jobs 90 min, not 120 (`booking_minutes`, `032:131-137`). | **050** |

### 0.2 Consolidated migration list

> **Renumbered (2026-11-02).** `041` is taken by `041_cash_and_cars_brand.sql`, applied live on 2026-10-30 from the Live Fixes worktree. The planned migrations that were drafted as 041–048 are **042–049** throughout this document, in the same order. The Cash & Cars B2B migration is **050**. It has no dependency on 042–049, so apply it in Phase 2 together with 042–048. 049 is optional and comes later. There is no migration-history table, so the file number is only a name; the apply order is the one given in §F.
>
> **Cash & Cars as a second B2B account (decided 2026-10-31; frontend and demo done, live refused).** Fahad decided Cash & Cars is billed like Alpha, and that its bookings and dispatch work like Alpha's ("Yes, like Alpha"). The app treats the accounts generically (`lib/b2b-accounts.ts:18-46`): the account id is the report brand, the invoice `kind`, the booking source and the job type. The SQL intent is in row 050 below and in §D10a.

The section drafts below each numbered their own migration "041" when they were written. The table is the single order to use. Every migration is additive, re-runnable (`if not exists`, `create or replace`, `drop … if exists` + re-add) and safe for the deployed app (see §F, Phase 2).

| # | File | Contents | Source section |
|---|---|---|---|
| 042 | `042_roles_trainee.sql` | `is_trainee(p_id uuid, p_day date default (now() at time zone 'Asia/Dubai')::date)`: the latest `payroll_settings` row with `effective_from <= date_trunc('month', p_day)` has `pay_role='trainee'`, mirroring `settingFor` (`lib/payroll.ts:399`). `is_booking_coordinator()`: an active `role='inspector'` who is not a trainee. `guard_report_training_link`: its INSERT branch allows a sessionless `report_role='training'` row when `new.inspector_id = auth.uid()` (and optionally `is_trainee`). | B2, A3 |
| 043 | `043_pending_payment_fpw.sql` | New bodies for `inspector_is_free` (staff pendings never block; website self-serve keeps 30 min) and `expire_stale_holds` (also sweeps `hold_expires_at is null`), with the same signatures. New `create_booking_v3(jsonb)` and `cancel_pending_payment(text)`. `move_booking_time` locks both dates; it and `pay_link_choose_time` restamp `hold_created_at`. Revoke `hold_booking_capacity`. Add a `bookings_pending_idx`. Backfill staff pendings to `hold_expires_at=null`. | A1–A4 |
| 044 | `044_costs_alaan_extras_bill_key.sql` | `operating_costs.inspector_id`, the wider category check (`salik`, `parking`), the shape check, `operating_costs_alaan_uidx`, an own-read policy and the `save_alaan_extra` RPC. `operating_costs.bill_key` plus its unique index, after a duplicate check. | D3, D4 |
| 045 | `045_ceo_tasks.sql` | The `ceo_tasks` table, a CEO-only policy, the open index, the `updated_at` trigger and the seed (after owner sign-off). | B4 |
| 046 | `046_month_close.sql` | Tables `month_close`, `month_close_private` and `month_close_events`. `month_is_closed(area, day)`. RPCs `finalize_month`, `save_month_snapshot` and `reopen_month`, which also tick or untick `ceo_tasks.closes`. BEFORE triggers raising `MONTH_FINALIZED` on `operating_costs`, `fuel_card_spend`, `inspector_cars` and `marketing_spend` (plus `travel_legs` if decided). | D7 |
| 047 | `047_cash_direct_receipts.sql` | `cash_transfers.kind`, `cash_receipt_voids`, two indexes and `cash_month_closed()`. RPCs `record_cash_receipt`, `undo_cash_receipt` and `undo_cash_collected`. Month guard (and optionally `is_ceo or assigned`) in `confirm_cash_collected`. Retire `record_cash_transfer` stage 1. Collector read policies. Re-run 035's reconcile backfill. **Deferred part**: make `cash_handovers` select-only, after the drain in §F Phase 4. | C1–C7 |
| 048 | `048_payroll_lock_snapshot.sql` | `payroll_payments.snapshot jsonb`. A `payroll_paid_month_guard()` trigger on `payroll_settings` and `payroll_adjustments`. Optional `mark_payroll_paid_bulk`. | C P1, P6 |
| 049 | `049_optional_hardening.sql` (later, each item optional) | `inspector_car_rates` (rate history). Invite `is_manager` / `pay_role`. `bookings_walk_in_report_uidx` and `create_walk_in_job`. `marketing_spend` agency check. A `commit_link_payment(..., p_amount_fils)` overload. Column grants on `inspection_reports`. A role-change audit. | D1, B5, A6, A7, B1 |
| 050 | `050_b2b_cash_and_cars.sql` (new 2026-11-02; independent) | (1) `alpha_invoices_kind_check` (039:27): drop if exists, re-add as `kind in ('alpha','cashandcars','customer')`. (2) `bookings_customer_source_check`, the inline check from 024:17-18 (Postgres default name; **verify on staging** via `pg_constraint`): drop if exists, re-add with the 024 list plus `'cashandcars'`. (3) `booking_minutes(p_source text)`, same signature: `case when p_source in ('alpha','cashandcars') then 120 else 90 end`. (4) `create_alpha_invoice`: drop the 027 9-arg signature, and create a 10-arg one with a trailing `p_kind text default 'alpha'` in the same transaction. `p_kind` must be `'alpha'` or `'cashandcars'` (else `INVALID_KIND`). It checks `report_brand = p_kind`, writes `kind = p_kind` and defaults `customer_name` per account. Then the grants and `notify pgrst, 'reload schema'`. (5) `create_customer_invoice`, same signature: refuse `report_brand in ('alpha','cashandcars')`, and optionally also a report whose live booking has a B2B `customer_source`. No backfill. | D10a, A1, A6, B3 |

Before applying any migration that replaces a function, capture `pg_get_functiondef` for each replaced function from live into `deploy/rollback/<nnn>_down.sql`: `inspector_is_free` (the live body is 037's, not 032's), `expire_stale_holds`, `move_booking_time`, `pay_link_choose_time`, `guard_report_training_link`, `confirm_cash_collected`, `record_cash_transfer`, and for 050 `booking_minutes`, `create_alpha_invoice` and `create_customer_invoice`. Capture `pg_get_constraintdef` for `alpha_invoices_kind_check` and `bookings_customer_source_check` too. Those files are the rollback.

### 0.3 Database objects the v591 code expects that no migration provides (2026-11-02)

Method: every `.from('…')`, `.rpc('…')`, storage bucket, `.select()` column, filter column and snake_case write key in `lib/`, `app/` and `components/` was compared with `supabase/migrations/001–041`.
- **Present:** every table (29), every RPC (21) and every bucket (`report-photos`, `report-pdfs`, `meal-receipts`) the code names exists in a migration. Every selected and filtered column exists. The snake_case keys with no migration match are all derived fields, not DB columns (`effective_outcome`, `created_by_name`, `matched_booking`, …).
- **Planned objects stay out of live code paths.** The code never names `ceo_tasks`, `month_close`, `cash_transfers.kind`, `record_cash_receipt`, `save_alaan_extra`, `create_booking_v3`, `cancel_pending_payment`, `is_trainee`, `is_booking_coordinator` or `bill_key`. Those features sit behind `IS_DEMO` refusals, so they are code switches that ship with 042–048, not hidden breakages.
- **The gaps are values and signatures the live code already sends:**

| What the code sends live | Where | Why it fails or is wrong | Fixed by |
|---|---|---|---|
| `bookings.customer_source = 'cashandcars'` | `createManualBooking` (`bookings/actions.ts:429,475`); walk-in `draftJob` (`lib/walk-in.ts:89`); the Job card `saveJobSource` could too (`SOURCE_OPTIONS`, `lib/booking-types.ts:405`) | 024 check `('google','tiktok','meta','referral','alpha','direct','other')`, error 23514 | 050 (2) |
| A Cash & Cars job lasts 120 min (`JOB_MINUTES`, `lib/booking-types.ts:319-324`) | engine vs `inspector_is_free` / `free_inspector_for` / `admin_create_booking_v2` / `commit_booking_assignment` / `move_booking_time` / website `booking_slot_availability` | `booking_minutes` gives 120 only to `'alpha'` (`032:131-137`). SQL would treat a Cash & Cars job as 90 min, so the website could sell the last 30 min of Khalid's Cash & Cars job | 050 (3) |
| `alpha_invoices.kind = 'cashandcars'` (via the RPC) | `createAlphaInvoice` (`alpha/actions.ts:43-130`) | 039 kind check, and the 027 RPC only accepts `report_brand='alpha'` and never writes `kind` | 050 (1), (4) + code (pass `p_kind`, drop the `:51` refusal) |
| Customer invoice on a Cash & Cars report must be refused | app refuses (`lib/alpha.ts:630,635`) | `create_customer_invoice` refuses only `'alpha'` (`039:77`), so a direct RPC call would accept a Cash & Cars report | 050 (5) |
| `operating_costs.category in ('salik','parking')` + `operating_costs.inspector_id` | demo only today (`operating-costs/actions.ts:306`, `lib/operating-costs.ts:651-653`) | 025 check / no column (already known) | 044 |

---

> Section numbering: §A–§D keep their own sub-numbering (A1…, B1…, C1…/P1…, D1…). Open-question ids `Q-A*` from the bookings draft are renamed `G-B*` (§G).

# A. Bookings

Scope: Pending payment + First Paid Wins (FPW), manager drag / move / change time / cancel, inspector ("coordinator") access to Bookings, Possible jobs on My Jobs, automatic dispatch + review lane + `/api/dispatch` + dispatch events, walk-in jobs, website self-serve checkout + `/pay/[ref]` link page + Stripe webhook.

Paths: app = `C:\Users\Fahad\Desktop\Work\Slate And Code Work\Softwares\Crescent Car Reports`, website = `C:\Users\Fahad\Desktop\Work\Slate And Code Work\Websites\Crescent Car Checks` (uncommitted: `app/pay/`, `app/api/pay/`, `components/pay/`, `lib/pay-link.ts`, modified `app/api/webhooks/stripe/route.ts`).

Live DB already has 031–041 (032 scheduling engine, 033 payments, 040 walk_in, 041 Cash & Cars report brand). The live *app* is the pre-v591 build (`04079c2` as of 2026-11-02, §0); the v591 app is undeployed. So "live status" below = what the v591 code does when `IS_DEMO=false` against the live schema.

---

## 0. The one core mismatch: v591 "pending reserves nothing" vs the 032 "30-minute hard hold"

| | App engine (v591) | Database (032/033, live) |
|---|---|---|
| Does an unpaid request block an inspector? | **Never.** `lib/scheduling.ts:152` `occupies = kind !== 'pending'`; `lib/schedule-data.ts:135-139` maps every future `pending_payment` to kind `pending`; `isPendingPayment` (`lib/booking-types.ts:271-273`) ignores `hold_expires_at`. | **Yes for 30 min.** `inspector_is_free` rule 2 (`032:157-159`): `hold_inspector = p and booking_status='pending_payment' and hold_expires_at > now()`. **2026-11-02 correction:** the live body is 037's re-declaration (`037:337-376`, same signature). It keeps rule 2 (`037:353-355`) and adds a second `not exists` that makes a trainee busy while shadowing a training session (`037:364-375`). Execute is service-role only (`032:763,773`; `037:377`). |
| Who creates the 30 min? | v591 passes `hold_minutes: LIVE_DB_HOLD_MINUTES = 30` only because the RPC needs it (`app/(app)/bookings/actions.ts:66-71, 513` on 2026-11-02). | `admin_create_booking_v2` (`032:476-479, 503-509`): `hold_minutes>0` ⇒ status `pending_payment`, `hold_expires_at = now()+30m`, and REFUSES (`CAPACITY_TAKEN`) if the hold inspector already has a live hard hold. Website `create_booking_hold` (`032:344`) sets 30 min too. |

Consequences on live today (with the v591 app deployed unchanged):
- A second pending payment on the same inspector/time within 30 min — the normal way to create an FPW pair — fails with "That inspector was taken a moment ago" (`actions.ts:519` on 2026-11-02). FPW only "works" after 30 minutes.
- A confirmed cash/invoice job or a dispatch commit onto an inspector holding a <30-min pending is refused by `commit_booking_assignment` (`032:642-646`) → lands in Dispatch review, though the app said "pending never blocks".
- Website self-serve availability (`booking_slot_availability` → `free_inspector_for` → `inspector_is_free`) hides capacity for 30 min after every staff-created pending payment.
- `expire_stale_holds` (`032:204-211`) only cancels rows with `hold_expires_at < now()`; if we stop setting `hold_expires_at` (null), pendings are **never swept** (null < now() is null) and stay `pending_payment` forever.

Everything in §1 hinges on fixing this in one migration (proposed `043_pending_payment_fpw.sql`).

---

## 1. Pending payment + First Paid Wins (replaces 30-min holds)

**1. Screen.** Bookings → Quick availability → Finish booking: online / deposit / bank-transfer bookings become "Pending payment" drawn on the inspector Quick availability showed (pinned); the Waiting lane ("Awaiting payment") lists every open link as Pending / First Paid Wins / Time taken, with rivals, alternatives, "told yet?" line, Cancel, Confirm transfer, Copy link.

**2. Data flow.**
- Input: CEO / Admin / non-trainee inspector in `components/bookings/v2/FinishBooking.tsx` → `createManualBooking` (`actions.ts:383-548`). Validation: quarter-hour time, not already started (`:414`), deposit `0 < deposit_aed < total` (`:421-424`), travel fee `TRAVEL_FEE_AED=100` when emirate ∈ {Abu Dhabi, RAK, Fujairah, Al Ain} (`:429`, `lib/booking-types.ts:217-222`), source falls back to the latest Marketing inquiry with the same phone (`inquirySourceFor`, `lib/bookings-data.ts:411`).
- Inspector pick: `bestInspectorFor(draft, pinned)` (`lib/bookings-data.ts:1091-1107`) — loads the day (`loadWorld`), places other pendings where the engine draws them now (`withPendingPlaced`, `:1048-1056`), ranks with `rank(...,'exact')`. Pinned ⇒ check only that inspector, never switch (`actions.ts:493-498`). `conflicts` = other pending customers on that capacity ⇒ returned as `fpwWith` (toast "First Paid Wins with …").
- Stored: `bookings` row with `booking_status='pending_payment'`, `payment_status='pending'`, `hold_inspector` (tentative, reserves nothing), `hold_created_at`, `payment_link_sent_at`, `payment_method`, `deposit_aed`, `source_attribution`, `source_detail`, `timing_mode`, `original_inspection_date/slot_time`. Live: through `admin_create_booking_v2` + a follow-up UPDATE for `deposit_aed / source_attribution / source_detail` because v2 never stores them (`actions.ts:524-541`; if the deposit write fails the booking is cancelled).
- Derived state (nothing stored): `pendingStatuses(ctx)` (`lib/scheduling.ts:690-721`). Rule: sort pendings **newest first** (`since = created_at`); each is placed as if confirmed on top of confirmed work + already-placed pendings; newest keeps its own inspector, older ones are "re-delegated" to a colleague at the same time if feasible ⇒ `pending`; if it fits nowhere beside the others but fits alone ⇒ `fpw` with the placed pendings it overlaps on that inspector (rivals made `fpw` too; union-find groups `fpwGroups`, `lib/bookings-data.ts:602-622`); if it doesn't fit even alone ⇒ `taken` (`takenBy` = confirmed overlapping jobs).
- Board side effects on page load (`getBookingsBoard`, `lib/bookings-data.ts:625-724`): runs `runAutoDispatch` first; persists re-delegation by UPDATE `hold_inspector` (`movePending`, `:528-544`) and logs `dispatch_events.kind='soft_hold_moved'`; for `taken` queues a `customer_notices.kind='original_time_lost'` (dedupe key `hold_created_at ?? created_at`, `:677-685`) and logs `soft_hold_displaced`. Order: taken → fpw → pending, then date/time (`:689-696`).
- Resolution ("payment decides"): whoever's payment commits first under the per-date advisory lock gets the capacity:
  - card / deposit on the link: website webhook → `commit_link_payment` (`033:416-471`) — lock date, re-lock if moved, `already_paid` / `not_payable` (cancelled or start passed) / `no_capacity` (neither hold inspector nor anyone free ⇒ notice `payment_prevented_no_capacity`, website cancels the authorisation) / `ok` ⇒ `payment_status='paid'`, `booking_status='paid_new'`, `paid_at=now()`, then `settle_paid_capacity` (`032:360-410`: keep hold inspector if free ⇒ assigned + `time_confirmed`; else any free inspector becomes provisional `hold_inspector`; else `dispatch_review_reason` + notice).
  - bank transfer: manager "Confirm transfer received" → `confirmBankTransfer` (`actions.ts:743-782`): app pre-check `bestInspectorFor` (travel-aware) refuses if the time was taken; then RPC `confirm_bank_transfer` (`033:54-83`) ⇒ paid + `manual_payment_confirmed_at/by` ⇒ `settle_paid_capacity`; then `runAutoDispatch`.
  - preview only: `simulatePayment` (`actions.ts:790-810`) uses `finalCheck` (`:730-737`).
- Feeds: Waiting lane + nav count, team calendar (dashed pending blocks), My Jobs → Possible jobs (§4), Home/P&L revenue only once paid (§ headline figures).
- Money math: due now = `deposit_aed` (deposit) else `total_price`; balance = `total_price − deposit_aed` (`pay_link_state` `033:230-237`; `balanceDue` `lib/booking-types.ts:281-284`). Revenue (`lib/pnl.ts:292-321`): booking counts when not `cancelled`/`pending_payment`, inspection_date ≤ today, `payment_status ∈ {paid, manual}` or method `invoice`, cash collected if cash, not Alpha; amount = deposit job: `total_price` once `balance_paid_at`, else `amount_paid/100` if >0, else `deposit_aed`; card: `amount_paid/100` if set, else `total_price`.

**3. Live status: PARTIAL / WRONG SEMANTICS.**
- Create: works for CEO/Admin but with 30-min hard hold (§0), so FPW creation inside 30 min is refused (`actions.ts:511-517`). Inspectors get `FORBIDDEN` from `admin_create_booking_v2` (`032:465-467`) → "The database only lets the CEO and Admin add bookings" (`actions.ts:518`).
- Deposit/source written by a second UPDATE (non-atomic) (`actions.ts:528-541`).
- Cancel pending (`cancelHold`, `actions.ts:703-722`): works for CEO/Admin (admin UPDATE RLS `006:123-126`); for inspectors the UPDATE matches 0 rows under RLS and they see the misleading "no longer waiting for payment".
- Board re-delegation / notices: work for managers; for an inspector viewer `movePending` and `queueNotice` silently fail RLS (`customer_notices` is admin-only, `032:95-97`).
- Sweep: pendings with past start are cancelled only if `hold_expires_at < now()` (`032:208-211`).
- Nav count "Waiting" counts only live 30-min holds + bank transfers (`lib/nav-counts.ts:84-86, 114-116`) — wrong under v591 (should count every open pending).
- `amount_paid` is never written by `commit_link_payment` (falls back to `total_price`/`deposit_aed` in P&L — OK, but promo codes on links not supported).

**4. Backend needs (migration `043_pending_payment_fpw.sql`, additive, re-runnable).**
- `inspector_is_free` (same signature, website-compatible): rule 2 becomes "website self-serve checkout lock only":
  `or (b.hold_inspector = p_inspector and b.booking_status='pending_payment' and b.manual_booking = false and b.hold_expires_at > now())`. Staff pendings (`manual_booking=true`) never block; website self-serve (`create_booking_hold`, `manual_booking` default false) keeps its ~30-min lock because its Stripe Checkout captures immediately (see §7 decision). Alternative if Ronit wants FPW on the website too: drop rule 2 entirely and move self-serve to manual capture + `commit_link_payment`.
  - **2026-11-02:** write the new body from the **037** version, not 032's. Keep the trainee training-session `not exists` (`037:364-375`), and keep execute service-role only: `revoke … from public, anon, authenticated` (`037:377`). `create or replace` keeps the existing grants, but repeat the revoke anyway. Its duration term is `booking_minutes(b.customer_source)`, so 050 (Cash & Cars = 120) applies here automatically, whatever order 043 and 050 land in.
- `expire_stale_holds`: `where booking_status='pending_payment' and payment_status='pending' and (hold_expires_at is null or hold_expires_at < now()) and (inspection_date + slot_time::time) < (now() at time zone 'Asia/Dubai')`.
- New `create_booking_v3(p jsonb) returns bookings` (keep v2 untouched for rollback): one atomic insert of all fields incl. `deposit_aed`, `source_attribution`, `source_detail`, `location_lat/lng`, `timing_mode`, `walk_in=false`; `p->>'pending'='true'` ⇒ `pending_payment/pending`, `hold_inspector`, `hold_created_at=payment_link_sent_at=now()`, `hold_expires_at=null`, `paid_at=null`; check only that the hold inspector has no **confirmed** work then (`inspector_is_free` after the change) ⇒ `CAPACITY_TAKEN`; cash/invoice ⇒ `manual`, assign if given (+ check). Authorisation: `is_admin() or public.is_booking_coordinator()`; a coordinator may not set `assigned_inspector` (mirror `actions.ts:390`) — decide whether coordinators may create confirmed cash/invoice jobs at all (G-B3). Validate `deposit_aed` server-side (> 0, < total) — the check constraint `bookings_deposit_below_total` (`033:47-49`) already backs it. **B2B (2026-11-02):** `customer_source` `'alpha'` or `'cashandcars'` needs 050 for the check constraint. Duration comes from `booking_minutes(source)`, which is 120 for both after 050. Optionally refuse a B2B row whose `hold_inspector` / `assigned_inspector` is not an active `is_manager` inspector (mirrors `assignBookingInspector`, `bookings/actions.ts:170-180`). Today no SQL function has any "B2B → manager" rule (grep of 032–041), so it is app-only (G-B11).
- (Consolidated: these two helpers ship in 042, signature `is_trainee(p_id uuid, p_day date)` — see §0.2.) New helper `is_trainee(uid uuid) returns boolean` (security definer, latest `payroll_settings` row with `effective_from <= Dubai today`, `pay_role='trainee'`) and `is_booking_coordinator()` = active `role='inspector'` and not `is_trainee(auth.uid())`. Grant execute to authenticated.
- New `cancel_pending_payment(p_id text) returns bookings`: security definer; allowed for `is_admin()` or coordinator where `created_by = auth.uid() or hold_inspector = auth.uid()` (G-B4); `update … set booking_status='cancelled', payment_status='failed', cancelled_at=now() where id=p_id and booking_status='pending_payment' and paid_at is null`; raise `NOT_PENDING` otherwise. App `cancelHold` switches to it.
- `move_booking_time` and `pay_link_choose_time`: also stamp `hold_created_at = now()` when the row is `pending_payment` (the board's `original_time_lost` dedupe uses it as the placement key, `lib/bookings-data.ts:679`; demo already does, `actions.ts:836, 893`). `move_booking_time`: also take the **old** date's advisory lock (lock both dates, lower date first, to avoid deadlock).
- `hold_booking_capacity` (`032:663-715`): obsolete in v591 (no caller in `app/`, `components/`, `lib/`). `revoke execute … from authenticated` (keep the function for rollback).
- `admin_create_booking_v2`: leave as is (rollback path); new app stops calling it.
- `customer_notices`: no change. Note `simultaneous_payment_conflict` is in the check list but nothing writes it.
- Optional: `commit_link_payment(p_id, p_payment_intent, p_amount_fils integer)` overload that also stamps `amount_paid` (website must switch; old 2-arg version stays).
- Backfill (one-off, inside 043, after a dry-run count): existing staff pendings: `update bookings set hold_expires_at = null where booking_status='pending_payment' and paid_at is null and manual_booking = true and (inspection_date + slot_time::time) > (now() at time zone 'Asia/Dubai')` — they become v591 pending payments. Leave website self-serve pendings alone (their Checkout session is still open). Then run `expire_stale_holds()` once. Pre-check: list all open pendings (expected 0–few; BACKEND_ROLLOUT_PLAN risk 11 warns of test holds created from :4000/:4002 whose `/pay` links would take real money) and cancel test rows by hand first.
- Indexes: `create index if not exists bookings_pending_idx on bookings (inspection_date) where booking_status='pending_payment'` (board horizon + sweep). Existing `bookings_hold_inspector_idx`, `bookings_date_inspector_idx` suffice otherwise.
- App code switches: `createManualBooking` → `create_booking_v3` and delete `LIVE_DB_HOLD_MINUTES` + the follow-up UPDATE (`actions.ts:64-69, 508-541`); `cancelHold` → RPC; `lib/nav-counts.ts:84-86,114-116` → count all open pendings (`isPendingPayment`); `lib/training.ts:1914` (trainee busy because of a live hard hold) → drop the hold clause (flag to the Reports/Training owner); `PayPageNote` removal (`components/bookings/v2/bits.tsx:51`, used `FinishBooking.tsx:837`) once the website `/pay` is deployed.

**5. Risks / decisions.**
- Switch-over of in-flight holds: website self-serve holds created by the OLD flow must keep blocking until their Checkout expires (hence the `manual_booking=false` carve-out); staff holds become non-blocking at once — a customer told "reserved for 30 min" by the old app could lose the time. Do it at a quiet hour; announce to Khalid.
- SQL vs engine disagreement on "free": SQL checks overlap only; the engine adds travel, earliest start (09:30 north / 10:00 Dubai), 7-job cap, day off, Alpha=Khalid. So `commit_link_payment` can accept the SECOND payer of an FPW pair when any other inspector is free by overlap (`033:451-454`) — the job is then paid but may fall into Dispatch review when the travel-aware engine can't place it. Decision G-B1: accept (Dispatch review + call customer) or have the webhook call a travel-aware app endpoint before capture (adds a network hop inside the Stripe webhook; must be idempotent and time-boxed).
- Refunds: "cancelled + paid ⇒ `payment_status='refunded'`" (`actions.ts:121-123`) is a LABEL — no Stripe refund is issued from the app. The only automatic refunds are in the website webhook (late self-serve payment, duplicate balance). A paid FPW loser that slipped through (G-B1) must be refunded by hand in Stripe.
- Day boundaries: all SQL uses `now() at time zone 'Asia/Dubai'` and `inspection_date + slot_time::time` (Dubai wall clock); app uses `dubaiInstant` (`+04:00`, no DST). Consistent. Sweep only runs when an RPC that calls `expire_stale_holds` runs — add a `pg_cron` job every 15 min (or call it in `getBookingsBoard`) so stale pendings don't linger.
- Re-delegation persisted on page GET (`movePending`) means two managers loading the board concurrently can flip `hold_inspector` back and forth only if their worlds differ; harmless (reserves nothing) but noisy in `dispatch_events`. Consider moving it to a scheduled job later.
- Payment link base is hard-coded to production (`PAYMENT_LINK_BASE`, `lib/booking-types.ts:423-429`) — staging would send customers to the real site (make it `NEXT_PUBLIC_PAY_LINK_BASE`).

---

## 2. Drag / move / change time / cancel (CEO + Admin, team calendar)

**1. Screen.** Team calendar (proportional day timeline): drag a job to another inspector and/or time; right-click / long-press / ⋯ menu → Change time, Payment link, Cancel; toast with Undo; validated before anything changes.

**2. Data flow.** `moveBooking(id, {inspectorId,date,time})` (`actions.ts:870-924`) → `checkMove` (`lib/bookings-data.ts:1116-1137`) → `moveBlockers` (`lib/scheduling.ts:730-739`: past time, earliest start for the area, latest start `LATEST_START_MIN`, end ≤ 22:30 `WORKDAY_END_MIN`, plus `evaluate` blockers: not on team, Alpha → Alpha inspector, confirmed overlap, travel before/after, 7th job). Unpaid moved onto unpaid ⇒ `fpwWith`; confirmed moved onto unpaid ⇒ `bumps` (that customer re-delegated/taken on next board load). Writes: time change ⇒ RPC `move_booking_time` (`032:719-756`: keeps `original_*`, sets `hold_inspector=p_inspector`, and `assigned_inspector=p_inspector` if already assigned and not pending); unpaid inspector-only change ⇒ plain UPDATE `hold_inspector` (`actions.ts:902-904`); paid reassignment ⇒ `assignBookingInspector` (`actions.ts:161-266`) → RPC `commit_booking_assignment` (`032:623-659`) + sync the linked draft report's `inspector_id`. Undo = `moveBooking` back to `undo`. `moveHoldToTime` (`actions.ts:817-846`) = customer accepted an alternative (same booking/link). `cancelBooking` (`actions.ts:931-946`): pending ⇒ `cancelHold`; completed refused; else `updateBookingStatus(id,'cancelled')` (`:102-158`, flips paid→refunded label; reopening re-checks the assignee with `inspector_is_free` via service client and re-dispatches).

**3. Live status: WORKS (manager only)** after migration 032, with these gaps: unpaid inspector-only moves don't stamp `hold_created_at` (demo does, `:893`); `move_booking_time` checks overlap only (engine check precedes it, small race window between `checkMove` and the RPC is covered for overlap, not travel); `assignBookingInspector` still has a fallback plain UPDATE if the RPC is missing (`actions.ts:219-223`) and `commitAssignment` likewise (`lib/schedule-data.ts:307-311`) — dead once 032 is live, but a silent no-capacity-check path. Alpha rule enforced in app only (`actions.ts:167-177`), not in SQL. **2026-11-02:** the rule now covers both B2B accounts. `assignBookingInspector` refuses any non-manager for `isB2B(jobTypeOf(job))` (`actions.ts:170-180`), and the engine blocker is `B2B_BLOCKER` (`lib/scheduling.ts:28,354`), matched by `AssignPanel.tsx:120`. It is still app-only. A Cash & Cars move also needs 050: until then a Cash & Cars row can't exist live, and `move_booking_time` would check only 90 min (`booking_minutes`).

**4. Backend needs.** `move_booking_time`: lock old+new date; stamp `hold_created_at` for pendings; optionally enforce B2B (Alpha **and** Cash & Cars) ⇒ `is_manager` inspector with a helper `public.is_b2b_inspector(uuid)` (was `is_alpha_inspector`), called when `customer_source in ('alpha','cashandcars')` (G-B11). Remove both "before 032" fallbacks in code (P1 in BACKEND_ROLLOUT_PLAN). RLS unchanged (manager = `is_admin()`).

**5. Risks.** Moving a paid card job to another time doesn't touch Stripe (fine) but the customer must be told — no notice is queued for manager moves of PAID jobs (only "tell <inspector>" in the toast). Moving a deposit job's date after the balance was collected in cash moves custody dates (cash readers use `cash_collected_at`, so OK). Moving a job across months shifts revenue month (by `inspection_date`) — interacts with Finalize month (a finalized month's revenue isn't snapshotted per the month-close design; flag to the P&L owner).

---

## 3. Inspector access to Bookings ("coordinator")

**1. Screen.** Non-trainee inspectors get `/bookings`: Quick availability (+ AI inquiry), Finish booking, Waiting lane (their view), read-only team schedule; no drag, menu, transfers, list, dispatch. Trainees are redirected to My Jobs (`app/(app)/bookings/page.tsx:49-50`).

**2. Data flow.** `bookingsRole` (`lib/bookings-access.ts:15-19`): `profile.role==='admin'` (CEO, developer, and Khalid — `lib/auth.ts:40-42` maps a manager's profile to role 'admin') ⇒ `manager`; else `resolveViewer(...).trainee` (`lib/training.ts:649-653`, pay role read via service client `:569-581`) ⇒ trainee ⇒ null, otherwise `coordinator`. Actions gated by `requireBookingsSession` (`actions.ts:83-87`): `checkAvailability`, `createManualBooking`, `recheckHold`, `cancelHold`. Everything else `requireAdminSession`.

**3. Live status: PARTIAL / MISLEADING.**
- Engine reads use the user's client: `quickCheck` → `loadWorld(q.date, …)` with no `db` (`lib/bookings-data.ts:1060`), `bestInspectorFor` (`:1092`), `checkMove`, `getTeamSchedule`, `getBookingsBoard`. Under RLS an inspector sees only their own bookings (`006:119-121` + `032:72-74`) and only their own profile (`005:21-24`) ⇒ the engine thinks the team is just them and everyone else's time is empty ⇒ **wrong availability and wrong FPW warnings** for coordinators.
- Create ⇒ `FORBIDDEN` (§1). Cancel ⇒ silent no-op (§1).
- Trainee detection fails open: a trainee with no `payroll_settings` row is treated as a coordinator.

**4. Backend needs.** Prefer NOT widening `bookings`/`inspector_profiles` RLS. Instead, after `bookingsRole` passes, pass `createServiceClient()` into `loadWorld` for coordinator reads (engine needs every inspector's day) — code change in `quickCheck`, `bestInspectorFor`, `checkMove`, `alternativeTextFor`, `getTeamSchedule`, `getBookingsBoard`, `readPossible`. Redact PII the coordinator view returns from the service read (other inspectors' customers: name → first name, no phone) — decision G-B5. Writes go through the security-definer RPCs in §1 (`create_booking_v3`, `cancel_pending_payment`) that re-check `is_booking_coordinator()` in SQL. Board GET side effects (`movePending`, `queueNotice`) should run only for `manager` role (skip for coordinators) — code change in `getBookingsBoard`. Optionally a SQL alternative: `schedule_world(p_from date, p_to date)` security definer returning only engine columns for `is_admin() or is_booking_coordinator()`.

**5. Risks.** Service-role reads in a coordinator path must be gated server-side every time (never trust the client role). Decide whether a coordinator may sell cash/invoice (confirmed revenue + cash custody) or only pending-payment methods (G-B3). Decide which pendings a coordinator may cancel (own-created / drawn on them / any) (G-B4).

---

## 4. Possible jobs (My Jobs)

**1. Screen.** My Jobs → "Possible jobs": pending payments the engine currently draws on me, every date from today (60-day horizon), labelled Pending / First Paid Wins, follow-up = customer (Khalid) or manager (others); never "travel".

**2. Data flow.** `readPossible(personId, today)` (`lib/my-day.ts:329-356`): reads `pending_payment` rows (live: own client, visible only where `hold_inspector = me` via policy `032:72-74`), filters `isPendingPayment`, then `loadWorld(today, last)` + `pendingStatuses` and keeps rows whose current state ≠ taken and whose engine inspector = me. Fallback to stored `hold_inspector` only if `loadWorld` returns null. Shown via `getMyDay` (`:426-557`) → `MyPossibleJob` (`:93-119`) with price = `total_price`.

**3. Live status: PARTIAL.** Works for the inspector's own drawn pendings, but `loadWorld` runs with the inspector's narrow RLS view (only own bookings/profile) so re-delegation to a colleague and FPW with colleagues' rivals can't be computed (it will keep showing jobs the board has already moved — corrected after a manager's board load persists `hold_inspector`). Rivals drawn on another inspector are invisible.

**4. Backend needs.** Same as §3: compute the world with the service client after confirming `session.id === personId`; return only my rows. No new tables. `bookings_select_hold_inspector` policy (`032:72-74`) stays (it is also what lets the inspector open the row).

**5. Risks.** Inspectors must never travel for these (UI says so); the cash gate already refuses to start a report on `pending_payment` (`actions.ts:1138`). Trainees: should a trainee ever be a hold inspector? Today SQL `free_inspector_for` (`032:181-184`) and the engine (`lib/scheduling.ts` has no trainee blocker; `crewOf` only carries the flag, `lib/schedule-data.ts:106-119`) can both pick a trainee (G-B6).

---

## 5. Automatic dispatch, Dispatch review, `/api/dispatch`, dispatch events

**1. Screen.** Bookings → Dispatch review lane (paid/confirmed jobs nobody can take, with reason), "Recent automatic events" (auto-assigned, review, pending moved/displaced, payment prevented), nav badge.

**2. Data flow.** `runAutoDispatch()` (`lib/schedule-data.ts:249-287`), service client when configured: load today..+45 days (+7 days back for fairness, `loadWorld` `:204-227`, also training-session trainee busy blocks `:215-221`), take active jobs without `assigned_inspector`, oldest `paid_at` first, `dispatchChoice` (`lib/scheduling.ts:749-758`: keep provisional `hold_inspector` if feasible, else best ranked), commit through `commit_booking_assignment` after a re-read (`commitAssignment` `:291-314`), else `flagReview` (`dispatch_review_reason`) + event. Runs on: Bookings board load, Home, My Jobs, after cash/invoice create (`actions.ts:544`), bank-transfer confirm (`:779`), status reopen (`:154`), and `POST /api/dispatch` with header `x-dispatch-secret` = `DISPATCH_WEBHOOK_SECRET` (`app/api/dispatch/route.ts:15-33`), called by the website after a link payment (`pingDispatch`). Events: `logDispatchEvent` → `dispatch_events` (`lib/dispatch-events.ts:34-46`); `readDispatchEvents` merges the last 7 days of `dispatch_events` with `customer_notices` of kind payment_prevented / simultaneous (`:49-77`).

**3. Live status: WORKS** (032 tables + RPCs live). Caveats: env `DISPATCH_WEBHOOK_SECRET` not set on either site yet (BACKEND_ROLLOUT_PLAN P0); dispatch on page GET writes live data — **running :4000/:4002 against live reassigns real jobs** (BACKEND_ROLLOUT_PLAN risk 1) and Netlify deploy previews share prod env (risk 5); fallback plain UPDATE without capacity check (`:307-311`); `dispatch_events.kind` check (`032:107`) has no `payment_prevented` (fine — it is synthesized from notices).

**4. Backend needs.** None for tables. Ops: set `DISPATCH_WEBHOOK_SECRET` (app + website), `REPORTS_APP_URL` (website); add `AbortSignal.timeout(3000)` to the website's `pingDispatch`; add `[context.deploy-preview]` / `[context.branch-deploy]` env overrides in `netlify.toml` (or a `DISPATCH_ENABLED` flag defaulting off outside production) so previews never dispatch on live. Optional `pg_cron` safety net that calls nothing app-side (the engine is TS) — instead a Netlify scheduled function hitting `/api/dispatch` every 10 min.

**5. Risks.** Legacy unassigned future jobs: at cut-over the first page load auto-assigns them all — decide "by hand first" (BACKEND_ROLLOUT_PLAN P0 Q). Unassign sends the job back to dispatch (`actions.ts:226-232` clears `hold_inspector` so it isn't re-picked for the same person; then dispatch picks someone else) — confirm that's wanted. CEO is never auto-picked (`crewOf.inspects`, `free_inspector_for role='inspector'`).

---

## 6. Walk-in jobs

**1. Screen.** A report started from "Choose a package" without a booking (Reports → New) creates its job implicitly: price, how the customer paid (cash / card / transfer / none), inspector = me, now.

**2. Data flow.** `createWalkInJob` (`lib/walk-in.ts:100-140` on 2026-11-02) — service client (inspectors can't INSERT bookings): idempotent by `report_id`, `next_booking_reference()`, row from `draftJob` (`:34-97`): `walk_in=true`, `slot_time` = Dubai now rounded down to the quarter (`quarterNow` `:25-32`), `booking_status='inspection_in_progress'`, `payment_status` = `paid` for online/bank_transfer else `manual`. **B2B brand (Alpha or Cash & Cars, 2026-10-31)** ⇒ method `invoice`, `customer_source` = the account id (`'alpha'` / `'cashandcars'`, `:89`), customer = the account's `customerName` ('Alpha Worldwide' / 'Cash and Cars Auctions LLC', `:38,46`), and the job is created even with payment `none` (`:101`). Cash ⇒ `cash_collected_at/by = now/me` (custody starts). `syncWalkInJob` copies customer/vehicle/location from the report on completion (`:140-163`); `cancelWalkInJobs` cancels on report delete, clearing un-reconciled cash (`:185-198`). Feeds revenue (P&L rules above), cash custody, Travel card, source question.

**3. Live status: WORKS** (040 applied) provided `SUPABASE_SERVICE_ROLE_KEY` is set; silently returns null on failure (open decision "walk-in job creation failing gives no warning"). **2026-11-02 correction: a Cash & Cars walk-in FAILS live.** Its row carries `customer_source='cashandcars'`, which the 024 check rejects (23514). The insert error is only logged (`:130-134`), so the report has no job: no Job card, no Travel card (so its fuel falls back to the 90 km estimate), and no `bookings` row for the export's Payment column. Revenue is unaffected, because B2B revenue comes from the report (§D9). Fixed by 050 (2). Alpha walk-ins work.

**4. Backend needs.** Optional hardening: an RPC `create_walk_in_job(p_report_id uuid, p_package text, p_price int, p_method text)` security definer that checks `auth.uid()` owns the report (instead of trusting the action + service key) and validates `p_method ∈ {cash, online, bank_transfer, invoice}`, price ≥ 0. Unique partial index `create unique index if not exists bookings_walk_in_report_uidx on bookings (report_id) where walk_in` (makes idempotency DB-enforced).

**5. Risks.** No capacity check: a walk-in can overlap the same inspector's booked job (it's real — they're on site); dispatch then sees them busy. Card/transfer walk-ins are marked `paid` on the inspector's word (no Stripe record) — revenue trusts it. Trainee walk-ins create real revenue jobs — confirm trainee reports should never create jobs (Reports owner).

---

## 7. Website: self-serve checkout, `/pay/[ref]`, Stripe webhook

**1. Screen.** Public site: (a) self-serve booking → Stripe Checkout (existing, deployed); (b) `/pay/[ref]` link page for staff-created bookings (built, uncommitted): pay full / deposit / balance, pick another time, "I'm flexible", then give seller number + exact pin.

**2. Data flow.**
- Self-serve: `app/api/bookings/route.ts` → `create_booking_hold` (`032:273-351`, 30-min hard hold on the lightest free inspector, `SLOT_UNAVAILABLE`) → Checkout (immediate capture) → webhook `checkout.session.completed` → `confirm_booking_paid` (`032:414-439`) → `settle_paid_capacity`; late payment on a released hold ⇒ auto-refund + owner email (`route.ts:142-188`); `attachPaymentDetails` stores `amount_paid` (fils), discount, promo.
- Link: `lib/pay-link.ts` → `pay_link_state` (`033:180-248`; states not_found / cancelled / offline / hold_active / available_unreserved / time_taken / details_needed / balance_due / done), `pay_link_alternatives` (`033:253-292`: same day + 2 days, from 09:30 north / 10:00 elsewhere to 21:00, >1 h ahead, nearest first, overlap-only), `pay_link_choose_time` (`033:297-348`), Checkout with `capture_method:'manual'` for booking/deposit (`pay-link.ts:158`), session `expires_at` +31 min (`:141`); webhook `flow==='pay_link'` → `handleLinkPayment` (`route.ts:240-293`): balance ⇒ `confirm_balance_paid` (dup ⇒ refund); else `commit_link_payment` ⇒ capture on `ok` (or `already_paid` by the same intent) else cancel the authorisation (card never charged) ⇒ `pingDispatch`. After paying: `pay_link_submit_details` (seller phone required + pin/url/address).

**3. Live status.** DB side live (032/033). Website `/pay` + webhook branch NOT deployed (uncommitted); app shows `PayPageNote` "payment page not live yet". Self-serve flow live and unchanged.

**4. What the website must change for v591.**
- `components/pay/PayPanel.tsx:155-186`: staff pendings now arrive with `hold_expires_at = null` ⇒ state `available_unreserved` (never `hold_active`); copy must read "not reserved — first to pay gets the time; your card isn't charged if someone pays first". Remove the countdown for link bookings. (`hold_active` stays reachable only for legacy rows.)
- `lib/pay-link.ts:20-30` comments/types: update; optionally surface a `competing` flag if 043 adds it to `pay_link_state` (FPW banner on the page).
- If G-B1 chooses the travel-aware final check: webhook calls `POST {REPORTS_APP_URL}/api/final-check` (new app route, same shared secret, 3 s timeout, fail ⇒ treat as `ok` or `no_capacity` — decide) before `commitLinkPayment`.
- If 043 adds the `p_amount_fils` overload, pass `session.amount_total`.
- Self-serve: keep `create_booking_hold` + 30-min lock (carve-out in §1) unless Ronit wants FPW for website customers too (then: switch self-serve Checkout to manual capture + `commit_link_payment`, drop rule 2 entirely, and delete the late-payment auto-refund path).
- `async_payment_succeeded` note (`route.ts:93-97`): unchanged (card-only).
- Env: `REPORTS_APP_URL`, `DISPATCH_WEBHOOK_SECRET`; staging uses `sk_test` + its own webhook secret (never test `/pay` locally with the live `.env.local` — BACKEND_ROLLOUT_PLAN risk 6).
- Deploy order: 043 migration → website (`/pay`, webhook) → app → remove `PayPageNote`.
- **B2B (2026-11-02):** the website never creates B2B bookings: `create_booking_hold` has no source parameter (`032:273-295`). It still *reads* them through `booking_slot_availability` → `free_inspector_for` → `inspector_is_free`. In SQL the only thing that treats `'alpha'` differently is `booking_minutes` (120 vs 90, `032:131-137`). `free_inspector_for` has no B2B or manager rule (`032:171-192`). After 050, a Cash & Cars job blocks Khalid for 120 min on the website as an Alpha job does. No website code change is needed (G-B10).
- Known gaps already listed: website availability still offers Dubai 09:30 and has no long-distance travel buffer beyond 225 min (`032:216-221, 252-258`); `pingDispatch` lacks a timeout; `already_paid` retry doesn't send `notifyPaidBooking`.

**5. Risks.** Signatures that MUST stay identical (deployed website): `booking_slot_availability(date, text)`, `create_booking_hold(21 args)`, `confirm_booking_paid(text, text)`, `cancel_pending_booking(text)`, `next_booking_reference()`. 043 only replaces bodies of `inspector_is_free` / `expire_stale_holds` (same signatures) and adds new functions. Two customers paying the same link in two tabs: handled (`already_paid` + intent compare ⇒ cancel the other authorisation). Manual-capture authorisations expire after 7 days in Stripe — irrelevant here (captured within the webhook).

---

## Headline figures sourced here
- **Revenue (bookings part)** → `lib/pnl.ts:bookingCounts` + `bookingAmount` (`:292-321`; `:296-325` on 2026-11-02) over `bookings` (paid/manual/invoice, not cancelled/pending, collected cash, not B2B, i.e. not Alpha or Cash & Cars by report or `customer_source` (`lib/pnl.ts:306-307`); deposit = deposit until balance paid) → Home revenue hero, P&L revenue by source, Marketing channel revenue/ROAS. Pending payments and FPW never count.
- **Cars inspected / jobs** → active bookings with `inspection_date ≤ today` (P&L/overview) and team calendar `monthJobs` ("confirmed + assigned this month", `getTeamSchedule`) → Home, P&L per-inspection, Bookings calendar header.
- **Waiting count (Awaiting payment + review + notices)** → `getBookingsBoard` (`lib/bookings-data.ts:625`) / `lib/nav-counts.ts` → Bookings jump bar, nav badge (must be aligned: nav counts only live holds today).
- **FPW active** → `BoardData.fpwActive` (`:722`) → Bookings header.
- **Customer source split** → `bookings.customer_source` + `source_attribution` (Finish booking / inquiry phone match) → Home "where customers come from" (counts non-pending, `lib/overview.ts:491`; B2B-sourced bookings are skipped and counted once through their B2B job instead, `:499,503-506`), P&L revenue by source (Cash & Cars is its own `SourceKey`, `lib/pnl.ts:64,328`), Marketing attribution. `'cashandcars'` as a value needs 050.
- **Cash to collect / collected (bookings side)** → `cash_collected_at/by/amount` stamped by `confirm_cash_collected`, `confirm_balance_cash` (`033:112-155`, balance = total − deposit), `stamp_cash_amount` trigger (`033:158-175`), walk-in cash → Cash pages (owned by the Cash section).

## Phase dependencies
1. Before anything: staging DB/branch + test Stripe; `netlify.toml` context overrides so previews never dispatch on live; `DISPATCH_WEBHOOK_SECRET` / `REPORTS_APP_URL` set; `NEXT_PUBLIC_PAY_LINK_BASE`.
2. `043_pending_payment_fpw.sql` (inspector_is_free + expire_stale_holds bodies (helpers `is_trainee` / `is_booking_coordinator` come from 042), `create_booking_v3`, `cancel_pending_payment`, move/choose-time stamps, revoke `hold_booking_capacity`, pending index, backfill) — must precede the v591 app deploy (else FPW creation is refused) and is safe for the OLD app/website (old app never creates `manual_booking` pendings via v2; its `admin_create_booking` creates confirmed rows).
3. Website `/pay` + webhook deploy (needs 033 live — done — and 043 for correct copy).
4. `050_b2b_cash_and_cars.sql` (customer_source check, `booking_minutes`, the invoice RPCs): independent of 042–049, must precede the v591 deploy or Cash & Cars bookings and walk-ins fail. Safe for the deployed app and website, since neither writes `'cashandcars'` bookings.
5. v591 app deploy with code switches (v3 RPC, cancel RPC, service-client engine reads for coordinators, manager-only board side effects, nav-counts, remove fallbacks, remove `PayPageNote`); Khalid `is_manager` seed same day (031 deferral).
6. After: Finalize-month / P&L owners must know that manager moves can shift revenue between months.

## Open questions
- G-B1: When two customers pay for the same capacity, may the second payer be accepted onto ANOTHER inspector by the overlap-only SQL check (then possibly Dispatch review), or must the payment be refused unless the travel-aware engine agrees (needs an app endpoint inside the Stripe webhook)?
- G-B2: Website self-serve customers — keep the 30-minute reservation during Stripe checkout (recommended) or move them to First Paid Wins too?
- G-B3: May inspectors (coordinators) create confirmed cash / invoice bookings, or only pending-payment (online / deposit / bank-transfer) ones?
- G-B4: Which pending payments may an inspector cancel — ones they created, ones drawn on them, or any?
- G-B5: How much of colleagues' schedules may an inspector see (customer names / phones / addresses) on the read-only team schedule and Waiting lane?
- G-B6: May dispatch / website availability / pending placement ever pick a trainee? (Today both SQL `free_inspector_for` and the engine can.)
- G-B7: At cut-over, auto-dispatch legacy unassigned future jobs, or assign them by hand first?
- G-B8: Cancelling a paid job only labels it "refunded" — should the app issue the Stripe refund (needs the app to hold a Stripe key) or stay manual?
- G-B9: Should manager moves of PAID jobs queue a "your time changed" customer notice like the pending flows do?
- G-B10 (2026-11-02): Must the website's booking RPCs / `free_inspector_for()` treat `'cashandcars'` like `'alpha'`? Finding: SQL distinguishes `'alpha'` only in `booking_minutes`, which 050 widens. Nothing else in 032/033/037 is Alpha-specific. Confirm nothing else is needed.
- G-B11 (2026-11-02): "B2B → Khalid only" is enforced in the app only (engine `B2B_BLOCKER`, `assignBookingInspector`). Should SQL enforce it too (`is_b2b_inspector` in `create_booking_v3` / `move_booking_time` / `commit_booking_assignment`)? And who takes B2B jobs while Khalid is off or the seed isn't done?

---

# B. Reports, trainee reports + Compare, invoice, Home tasks, invites, settings/team

Scope: fork B. Paths are relative to the project root. "Live branch" = the non-`IS_DEMO` code path against Supabase (migrations 031–041 are already applied live; the new app code is NOT deployed).

---

## B1. Report editor (job card read-only, source prompt, Travel card, autosave/writer token)

**1. Screen.** `/reports/[id]/edit`: the inspector fills the checklist / photos / findings with autosave. A read-only Job card shows the booking (price, payment, seller, map), asks once "How did the customer find us?", and holds the Travel card (incoming and outgoing legs of the day).

**2. Data flow.**
- Create:
  - `createReport` (app/(app)/reports/actions.ts:50) → `rpc next_report_reference` (CCR-YYYY-NNNN, `report_counters`, locked by 016) → INSERT `inspection_reports` (checklist seeded default-pass, `counts` = `computeCounts`, `public_id` = sha256(user:requestKey:pkg:brand) for idempotent retries, :79).
  - It also inserts `report_role='training'` when the author is a trainee today (:70-73, :128).
  - Walk-in jobs: `createWalkInJob` (lib/walk-in.ts) → `bookings` (walk_in=true). Trainees never get one.
- Save: `saveReport` (actions.ts:226)
  - The patch is filtered through the `MUTABLE_COLUMNS` allowlist (:275-301).
  - `counts` and `critical_findings` are always recomputed on the server (:260-265).
  - The update is gated on `updated_at` (:314-318). The writer token is stamped into `counts._writer` (:306). On a gate miss the row is re-read: if it carries our own token, the save retries once (:323-337); otherwise it reports a conflict.
  - Saving a completed report calls `triggerPdfPrerender` (:355), because the PDF cache is keyed on `updated_at`.
- Complete: `completeReport` (:389) → `validateForCompletion` + `jobCompletionError` + `trainingCompletionError` → status completed. `completeLinkedBooking` (:370) then moves the booking paid_new / time_confirmed / inspection_in_progress → `report_sent` through the service role.
- Job card: `getJobContext` (lib/report-job.ts:257).
  - Booking found by `bookings.report_id`, or through a training session.
  - `locked = role!=='admin' && !walk_in`. `needsSource` = no source option, not B2B (Alpha or Cash & Cars, by job type or report brand, `lib/report-job.ts:289-291`), not training, no earlier sourced booking. A B2B job card shows "B2B · <account>" instead of the source question.
  - `saveJobSource` (app/(app)/reports/job-actions.ts:71) writes `bookings.customer_source / source_attribution / source_detail`. Inspectors use the service role after `guard()`, because RLS blocks inspectors from updating bookings.
  - This feeds Marketing channel attribution (fork D) and the Reports CSV "Source" column (app/(app)/reports/export/route.ts:114; on 2026-11-02 the header is at `:93` and has a new "B2B account" column, filled from the report brand or the booking's B2B `customer_source`, `:100,118`).
- Travel card: `saveJobTravel` (job-actions.ts:120) → `rpc save_job_travel` (034) → `travel_legs` (km per leg).
  - Fork D turns that into the fuel allowance (km × car rate), and then the Payroll recovery and P&L fuel.
  - `travellerDay` (report-job.ts:204) already excludes `booking_status in (cancelled, pending_payment)`, so it depends on fork A's status naming.

**3. Live status.** Works live. Report CRUD and autosave are the production feature. The Job card, source and travel run against 033/034 (applied).
- Failure fallbacks: "Apply migration 033/034 first" messages (job-actions.ts:89, :213).
- Writer token: works (commit bbd1f07).

**4. Backend needs.** Nothing is required.
- Optional hardening: the 001/005 RLS `reports_update_own_or_admin` lets an inspector PATCH their own row's `status`, `counts` or `completed_at` straight through PostgREST, bypassing `completeReport`. A column-level `grant update(<editor columns>)` (like 012 does for profiles) would close this. Then the status moves need a SECURITY DEFINER RPC or the service role. That is a larger change, so leave it for a later phase.
- Writer-token invariants to keep (from memory/writer-token-conflict-self-heal.md):
  - nothing iterates `counts` keys;
  - any new writer of editor-owned columns must clear `_writer`;
  - one retry only.
  - Checked: the new writers (lib/training.ts:2518/:2542 link updates, lib/walk-in.ts:160 bookings-only) don't touch editor columns.
  - Don't move `_writer` to a column just because migrations are now possible. There's no benefit and it carries risk.

**5. Risks.**
- A trainee's sessionless report has no job, so it gets no Travel card (`resolveJob` → null). Their drive is never recorded as legs. Fork D has to decide whether trainee fuel comes from reports (lib/operating-costs.ts:335 counts a trainee's own reports as cars they filed) or is unpaid.
- Changing `pending_payment` naming in fork A must keep report-job.ts:204 in sync.

---

## B2. Trainee reports + Compare (v591; Training page removed)

**1. Screen.**
- Reports has two tiles: Customer reports and Trainee reports (`/reports?role=trainee`).
- A trainee uses the normal builder (`/reports/new` → `TraineePackagePicker`). Their report is internal: no job, no money.
- Each trainee report card opens "↔ Compare" (`/reports/[id]/compare`): a read-only, item-by-item comparison against the customer report of the same car.
- `/training` now redirects to `/reports?role=trainee` (app/(app)/training/page.tsx).

**2. Data flow.**
- Who counts as a trainee: `payroll_settings.pay_role='trainee'`, using the latest row with `effective_from ≤ YYYY-MM-01` of the Dubai day. `getTraineeLookup` (lib/payroll.ts:372) reads it with the service role. Payroll is CEO-only under 031 RLS, so only the CEO can make someone a trainee.
- Insert: `inspection_reports.report_role='training'` and `training_session_id=null` (actions.ts:128).
- Pairing, done by `getTraineeCompare` (lib/training.ts:2118):
  1. When `training_session_id` is set: the session's `main_report_id`. Legacy v456 sessions: `training_sessions`, `training_reviews`, `training_feedback_*` (037).
  2. Otherwise, `pickCustomer`: same car by `carIdentity` (VIN ≥11 chars, else plate ≥3, lib/same-car.ts), within ±`SAME_JOB_DAYS`=2 of `inspection_date`, the closest day.
     - The author must be someone else and not a trainee.
     - The pool comes from `readReports` (completed, dated, `training_session_id is null`), re-resolved on every view.
  - The list badge comes from `traineeReportMatches` (training.ts:2218): one pool read per page.
  - Both reports must be completed before anything is compared.
- Access:
  - Admin (CEO or Khalid) reads under RLS.
  - Inspectors and trainees read through the service client, filtered in code (`client()` training.ts:555-560; `readSettings` uses the service role, :571-576).
  - Compare opens only for admin, the author, or the session's main inspector.
- Counts:
  - Reports tiles: `getReportCounts` (lib/data.ts:305; `.neq/.eq('report_role','training')`).
  - "Cars inspected": `loadCompletedReports` (lib/overview.ts:357-389) excludes `report_role='training'`, then `groupSameCar` (±2 days) → Home, P&L, operating cost per car.
  - Alpha collapses training reports into the job (lib/alpha.ts:96, :604). Payroll commission ignores trainees (pay role → rate 0, lib/payroll.ts:17).
- Completion rules: `trainingCompletionError` (training.ts:2571). A sessionless training report can be submitted only by its author or an admin. A session report needs every item answered.

**3. Live status.** Partial. Trainees are broken on insert.
- The trigger `guard_report_training_link` (037 lines 83-128, applied live) raises `TRAINING_NEEDS_SESSION` on any INSERT with `report_role='training'` and no session (037:101-104), unless the caller is an admin or the service role.
- `createReport` inserts with the user client (actions.ts:118). As a result, **every trainee "New report" fails live**, and the raw message "TRAINING_NEEDS_SESSION" is shown (actions.ts:145). Re-verified 2026-11-02: the insert is still at `:118-137` with `report_role: 'training'` at `:128`, and the guard still raises for any non-admin caller (`037:90-92, 101-104`).
- Reading, listing, counting and Compare all work live; the queries exist and the columns are applied.
- Session-based flows (session-actions.ts `startSessionReport`, Today `TrainingCard`) still exist for legacy sessions. No v591 UI creates new sessions.

**4. Backend needs.**
- **Migration 042 (trainee report insert):**
  - Replace the INSERT branch of `guard_report_training_link`. With `training_session_id is null and report_role='training'`, require `new.inspector_id = auth.uid()` (and optionally `public.is_trainee(auth.uid(), (now() at time zone 'Asia/Dubai')::date)`) instead of raising.
  - Add `public.is_trainee(p_id uuid, p_day date) returns boolean` (security definer, stable, `search_path=public`; revoke from anon). It returns the latest `payroll_settings.pay_role` with `effective_from <= date_trunc('month', p_day)` = 'trainee', mirroring `settingFor` (lib/payroll.ts:399).
  - Optional strictness, an owner decision: reject a trainee inserting `report_role='customer'` unless admin. This stops a trainee report from inflating cars or customers if someone bypasses the app.
  - Keep the UPDATE branch (only admin or service role may flip role or session).
- Index: `inspection_reports_training_role_idx` exists (037:76). The Compare pool query is covered by status and date. Optionally add `create index on inspection_reports (inspection_date) where status='completed' and training_session_id is null`.
- RLS: unchanged. Trainees read and write their own rows under `reports_*_own`, and Compare reads through the service role.
- Backfill (owner decision; dry-run SELECT first):
  - The old app stored trainee-written reports as `report_role='customer'` (the default).
  - Optionally set `report_role='training'` where all of these hold:
    - the author's pay role that month = trainee;
    - another non-trainee completed report exists on the same car within ±2 days;
    - the report is NOT `bookings.report_id`;
    - the report is NOT on `alpha_invoice_items`.
  - Effects: Customer and Trainee tile counts change; "Cars inspected" usually doesn't, because `groupSameCar` already merges them; CSV export rows move tiles.
- Live `training_sessions` most likely has no rows, because the app with session UI was never deployed. Verify with a count on the branch DB. No backfill to "compare pairs" is needed: pairing is computed, not stored.

**5. Risks / decisions.**
- **Trainee designation lives only in Payroll (CEO-only).** Before go-live, every trainee needs a `payroll_settings` row with pay_role 'trainee' for the current month. Otherwise their reports are customer reports, may create walk-in jobs and cash, and they appear on Bookings.
- A promotion is month-granular: a trainee promoted mid-month stays a trainee until next month's setting.
- Pairing is heuristic: a mistyped VIN or plate means no match, and Compare says so. A VIN-less trainee report can never pair.
- The legacy session tables, RPC `training_feedback_mark` and `TrainingCard` remain. Decide whether to retire them (keep the tables; just hide the UI).

---

## B3. Invoice (report card / preview "Invoice")

**1. Screen.** A completed customer report that is not B2B (not Alpha, not Cash & Cars) shows "Invoice" (CEO or Admin). It opens `/alpha?generate=1&report=<id>`, which pre-selects the "Manual report / inspection" customer invoice. A trainee report shows Compare instead.

**2. Data flow.**
- Visibility: components/reports/ReportCard.tsx:50-53; app/(app)/reports/[id]/preview/page.tsx:47-48 (`!trainee && !alpha && completed && role==='admin'`; since 2026-10-31 `b2b` = any B2B brand, `preview/page.tsx:47`).
- `createCustomerInvoice` (app/(app)/alpha/actions.ts:151):
  - `getCustomerJob` checks: completed, not a B2B brand (`lib/alpha.ts:630`), not training, no live booking with a B2B `customer_source` (`:635`), booking paid or invoice method, not already invoiced. `invoiceNumberTaken` runs too.
  - Then `rpc create_customer_invoice` (039:42) → `alpha_invoices` (`kind='customer'`, `customer_phone`, `rate_aed=total_aed=amount`, `period_from=to=` inspection day) plus `alpha_invoice_items`, with `report_id` UNIQUE as the one-invoice-per-report lock.
  - The amount defaults to the booking price.
- Status changes go through `setAlphaInvoiceStatus` / `markAlphaInvoicePaid` (forward-only).

**3. Live status.** Works live. 039 is applied, and the RPC is called at actions.ts:200 (`:208` on 2026-11-02). `customerInvoicesSupported` (lib/alpha.ts:570; `:599` on 2026-11-02) probes the columns. **Gap (2026-11-02):** the B2B refusals live only in the app. The RPC refuses only `report_brand='alpha'` (`039:77`), so a direct call can put a Cash & Cars report on a customer invoice.

**4. Backend needs.** 050 (5): `create_customer_invoice` refuses `report_brand in ('alpha','cashandcars')`, and optionally refuses a report whose non-cancelled booking (`bookings.report_id`) has `customer_source in ('alpha','cashandcars')`, mirroring `lib/alpha.ts:635`. Same signature, so `create or replace` keeps the grants. Cross-check with fork D: every reader of `alpha_invoices` (lib/alpha.ts:201 list, P&L Alpha revenue, aging, Home tasks "Bill Alpha") must split on `kind`. Otherwise a customer invoice reads as Alpha B2B revenue, or double-counts revenue the booking already recorded.

**5. Risks.** Revenue double counting if P&L sums paid invoices AND paid bookings for the same job. Fork D owns the decision; the rule should be: customer invoices are documents, and revenue stays on the booking. "P&L labels every invoice-paid job as Alpha" is a known open item (EXPANSION_PLAN 2026-10-12).

---

## B4. Home Tasks & reminders (CEO)

**1. Screen.**
- On the CEO's Home, a list grouped Overdue / Next 7 days / Later. Each row has a cadence label, a due badge, "Open →" to the page where the task gets done, a tick (with Undo), add (one-off / weekly / monthly) and delete.
- Month-end tasks with `closes` (Upload ad spend → marketing, Upload Alaan totals → costs, Reconcile cash → cash) are ticked automatically by Finalize month and un-ticked by Reopen.

**2. Data flow.**
- Model `Task` (lib/tasks.ts): `{id,title,repeat{none|weekly(weekday)|monthly(day, clamps to month end)|month-end|last-working-day(Mon–Fri)},opens(TaskPage),due(YYYY-MM-DD Dubai),doneAt,createdAt,closes?,closeTicked?[YYYY-MM],reopened?{YYYY-MM:due}}`.
- A recurring task is one row whose `due` is its next open occurrence.
  - Tick (`completeTask`, task-actions.ts): `due = nextOccurrence(repeat, due)` for a recurring task; `doneAt=now` for a one-off.
  - Ticking is idempotent on `(id, due seen)`.
  - Undo restores `{due, doneAt}`.
- `getCeoTasks` sorts open tasks by `due` then `createdAt`. `toView`/`dueBadge` compute against `dubaiToday()`.
- `syncCloseTasks` (lib/tasks.ts:~190-224) is called by the cash, marketing and operating-costs finalize actions (cash/actions.ts:260, marketing/actions.ts:333, operating-costs/actions.ts:349):
  - Finalize ticks that month's occurrence and rolls forward across consecutive finalized months, using `reopened` to restore the due.
  - Reopen un-ticks only months that Finalize ticked (`closeTicked`).
- Seed list (lib/tasks-demo.ts:38-56):
  - Bill Alpha, 1st and 15th
  - Bill Cash & Cars, 1st and 15th, opens `cashandcars` → `/alpha?account=cashandcars` (added 2026-10-31: `lib/tasks-demo.ts:42-43`, `lib/tasks.ts:34`). `opens` is free text validated in the app (`isTaskPage`), so 045 needs no change for it.
  - Pay marketing agency, monthly
  - Check ads, weekly Monday
  - Pay salaries, last working day
  - Review marketing, month-end
  - Upload ad spend, month-end, closes marketing
  - Upload Alaan totals, month-end, closes costs
  - Reconcile cash, month-end, closes cash
  - Renew trade licence, one-off

**3. Live status.** Demo-only.
- `getCeoTasks` returns null outside the demo (lib/tasks.ts:177; `:178` on 2026-11-02), so Home hides the panel.
- Every action refuses with "Tasks aren't available yet." (task-actions.ts:31; now `app/(app)/dashboard/task-actions.ts:26`). `syncCloseTasks` is a no-op (lib/tasks.ts:202; `:203`). Re-verified 2026-11-02. The code names no tasks table, so 045 is free to pick `ceo_tasks`.

**4. Backend needs (migration 045_ceo_tasks.sql).**
```sql
create table public.ceo_tasks (
  id uuid primary key default gen_random_uuid(),
  title text not null check (char_length(btrim(title)) between 1 and 80),
  repeat_kind text not null check (repeat_kind in ('none','weekly','monthly','month-end','last-working-day')),
  repeat_weekday smallint check (repeat_weekday between 0 and 6),
  repeat_day smallint check (repeat_day between 1 and 31),
  opens text,                                   -- TaskPage key, validated in app (isTaskPage)
  due date not null,                            -- Dubai calendar day of the open occurrence
  done_at timestamptz,
  closes text check (closes in ('costs','marketing','cash')),
  close_ticked text[] not null default '{}',    -- YYYY-MM
  reopened jsonb not null default '{}'::jsonb,  -- {YYYY-MM: due}
  created_by uuid references public.inspector_profiles(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint ceo_tasks_repeat_shape check (
    (repeat_kind='weekly') = (repeat_weekday is not null) and (repeat_kind='monthly') = (repeat_day is not null))
);
create index ceo_tasks_open_idx on public.ceo_tasks (due) where done_at is null;
alter table public.ceo_tasks enable row level security;
create policy ceo_tasks_ceo_all on public.ceo_tasks for all to authenticated
  using ((select public.is_ceo())) with check ((select public.is_ceo()));
-- + set_updated_at trigger (016's function)
```
- Writes from the app (the recurrence math stays in TS):
  - tick: `update … set due=$next | done_at=now() where id=$id and due=$seen and done_at is null`. The atomic conditional update replaces the in-memory check.
  - undo: `… where id=$id and due=$next`, so it never undoes over a later change.
- Finalize integration: the `closes` tick/un-tick should run inside the same transaction as the `month_close` insert/delete. That means a `finalize_month`/`reopen_month` RPC (fork D owns month_close) that updates `ceo_tasks` rows where `closes=area`. Alternatively, port `syncCloseTasks` to the live branch and accept that a failure leaves the task un-ticked: harmless, and it can be ticked by hand.
- Seed: insert the v591 list once, with `due = firstOnOrAfter(repeat, today)`. It needs owner confirmation.

**5. Risks.**
- Both CEO-level users (Ronit and the developer) share one list; `created_by` is audit only. Decide whether the developer should see it.
- Khalid has no Home, so no tasks.
- Undo sends a client-supplied `due`; validate that it's a real date ≤ the current due.
- Timezone: `due` is a Dubai date computed in the app; never use `current_date` (UTC) in SQL.

---

## B5. Invites (Inspector / Admin / CEO)

**1. Screen.** In Settings, the CEO picks Inspector, Admin (Khalid-style: inspects and runs the console) or CEO (full access), and gets a 7-day link `/invite/<token>`. A list shows the 20 most recent invites (Used / Expired / Pending).

**2. Data flow.**
- `createInvite` (app/(app)/settings/actions.ts:18): CEO only (:23). It inserts `inspector_invites {email, token, role, invited_by, expires_at}` with the service role.
  - Only `inspector` and `admin` are allowed (:32).
  - "Admin" is sent as `inspector` (components/settings/InviteForm.tsx:64), and the CEO must switch Admin on afterwards from the member page.
- `redeemInvite` (app/invite/[token]/actions.ts:17) runs as the service role: validate the token, `auth.admin.createUser`, insert `inspector_profiles {role: invite.role, status active}` (rolled back on failure), set `used_at`.
- RLS: `invites_admin_select` is CEO-only (031 step 3; this prevents a manager redeeming a CEO invite).

**3. Live status.** Works live for Inspector and CEO. Admin takes two steps (invite as inspector, then `ceo_set_manager`, which works live under 031). The demo refuses (actions.ts:19).

**4. Backend needs (small, optional but recommended).**
- `alter table inspector_invites add column is_manager boolean not null default false` with check `(not is_manager or role='inspector')`.
- `redeemInvite` inserts `is_manager: invite.is_manager`. It runs as the service role, so 012's column grants don't apply.
- `createInvite` accepts `manager`.
- Optional: `pay_role text check in ('inspector','trainee')` on the invite. Redeem then also inserts a `payroll_settings` row (effective the current Dubai month), so a trainee is a trainee from their first report (see B2).
- Optional hardening:
  - store `token_hash` (sha256) rather than the raw token;
  - rate-limit `redeemInvite` (reuse the `rate_limits` table from 014);
  - add a purge job for expired invites.
- Developer (030) isn't invitable, which is correct.

**5. Risks.**
- A CEO invite (role 'admin') grants everything; the UI warns.
- Inviting an email that already has an auth user but no profile fails at createUser ("already exists").
- **Khalid seed** (031 step 5, deferred): on deploy day, prefer toggling Admin on his member page (`ceo_set_manager`, matched by id) over the `ilike 'khalid%'` update. Do it only after the new app is live; the old app would otherwise show him every report, since DB `is_admin()` already covers managers.

---

## B6. Settings / team (profile, members, roles, day off, home base, preferences)

**1. Screen.**
- Own profile: name and phone.
- Team list: admins and the CEO see it; Khalid sees it too.
- Member page:
  - day off and home base: admin;
  - Admin toggle and suspend/reactivate: CEO.
- Appearance (theme).

**2. Data flow.**
- Profile: `updateMyProfile` (settings/actions.ts) → `inspector_profiles.full_name, phone` (user client; 012 grants only these and `last_activity_at`).
- Suspend: `setMemberStatus` → `inspector_profiles.status` via the service role, plus an Auth ban (876000h). `getSessionUser` (lib/auth.ts) treats suspended as signed out, and `is_admin`/`is_ceo` require `status='active'`.
- Day off: `setInspectorDayOff` (members/[id]/actions.ts:13) → `rpc admin_set_day_off` (028) → `inspector_profiles.day_off`, which feeds dispatch and capacity (fork A).
- Home: `setInspectorHome` (:54) → `rpc admin_set_home` (031) → `home_label/lat/lng`. It feeds dispatch, the timeline and travel legs (fork A/D). A pin is validated to a UAE bounding box.
- Admin: `setMemberManager` (:84) → `rpc ceo_set_manager` (031). Inspectors only.
- Roles resolve in `sessionFor` (lib/auth.ts): developer → ceo; admin → ceo; inspector + is_manager → manager (profile.role mapped to 'admin'); otherwise inspector.
- Trainee is not a profile attribute (it's payroll `pay_role`, fork C).
- Theme: a `theme` cookie only (components/settings/PreferencesForm.tsx:37). No DB.
- Team read: `getTeamMembers` (lib/team-data.ts), RLS `profiles_select_own_or_admin`.

**3. Live status.** Works live: every action has a live branch hitting applied RPCs or columns. The demo saves only in-memory, and invites and members are refused in the demo.

**4. Backend needs.**
- None required.
- Optional: show the trainee pay role on the member page (needs a service-role read of `payroll_settings`, CEO-only).
- Optional: an audit table for role changes (`ceo_set_manager`, suspend). Today they leave no trail.

**5. Risks.**
- Khalid (admin) can change other inspectors' day off and home base, and those change dispatch and fuel km. That's intended per v456.
- A suspended manager immediately loses `is_admin()`.
- Self-lockout is blocked in the app only (`memberId === session.id`). `ceo_set_manager` doesn't stop the CEO un-managing, which is harmless.

---

## B7. PDF pipeline (backend-relevant only)

The `report-pdfs` bucket (020) caches the PDF keyed on `updated_at`. `triggerPdfPrerender` runs on completion and on any save of a completed report. The Netlify background function `render-report-pdf-background.mts` renders it, and `getReportWithInspectorAdmin` (lib/data.ts:389) reads as the service role with strict photo signing.
- Known limits (memory): the 50 MiB per-object upload ceiling, which photo-heavy reports exceed; always redirect to a signed URL.
- v591 adds nothing. Training reports render like any other report; consider skipping the prerender for `report_role='training'` to save renders.

---

## Headline figures sourced here
- **Cars inspected**: `loadCompletedReports` + `groupSameCar` (lib/overview.ts:357-410; lib/same-car.ts). Completed reports with an `inspection_date`, `report_role<>'training'`, one car per VIN/plate within ±2 days. Shown on Home, P&L, operating cost per car, and Alpha billable jobs.
- **Customer / Trainee report counts**: `getReportCounts` (lib/data.ts:305). Shown on the Reports tiles.
- **Trainee ↔ customer pairing**: `getTraineeCompare` / `traineeReportMatches` (lib/training.ts:2118, :2218). Shown on the Reports trainee cards and `/reports/[id]/compare`.
- **Customer invoice amount**: `createCustomerInvoice` → `alpha_invoices.total_aed` (kind 'customer'). Shown on Alpha (and P&L if fork D counts it; it should be kept out of revenue).
- **Customer source per job**: `saveJobSource` → `bookings.customer_source/source_attribution/source_detail`. Shown in Marketing attribution (fork D) and the Reports CSV.
- **Travel km per leg**: `saveJobTravel` → `travel_legs`. Feeds the fuel allowance and recovery (fork D/C).
- **Open CEO tasks**: `getCeoTasks` (lib/tasks.ts). Shown on Home.

## Phase dependencies
1. **Before or with the app deploy (blocking):**
   - migration 042 (`is_trainee` + `guard_report_training_link` insert branch);
   - every trainee's `payroll_settings` pay_role row for the current month (fork C/Payroll, CEO).
   - Without these, trainees can't create reports, or they create customer reports.
2. On deploy day: set Khalid's Admin with `ceo_set_manager` from the UI (031 seed). Do it after the new app is live.
3. `ceo_tasks` can ship independently of everything else. Its finalize auto-tick depends on fork D's `month_close` table and RPC; ship tasks first with a manual tick, and wire the auto-tick when month_close lands.
4. Invite `is_manager` / `pay_role` columns are independent and small. They can come after go-live.
5. Optional backfill of historical trainee reports goes after go-live, as a dry-run SELECT and then an UPDATE. It needs owner sign-off.
6. Fork D must confirm that `alpha_invoices.kind` is respected by P&L and Alpha revenue before customer invoices are used in earnest.

## Open questions
1. Is payroll `pay_role` (CEO-only, month-granular) the right single switch for "trainee"? Should the Admin (Khalid) be able to mark trainees? Should the invite carry it?
2. Should the DB forbid a trainee writing a *customer* report (strict 042), or may a trainee ever do a solo customer job?
3. Should historical trainee-written reports (stored as customer reports by the old app) be re-labelled `training`? Which months?
4. Trainee travel and fuel: a sessionless trainee report has no Travel card. Is a trainee's driving reimbursed? If so, from what?
5. Should the legacy training-session tables and the Today `TrainingCard` be retired, or kept for assigning a trainee to a booking?
6. Tasks: is one shared list right for Ronit and the developer? Confirm the seed list and the dates (Bill Alpha 1st and 15th, salaries on the last working day, and so on). Should Khalid get tasks?
7. Customer invoices: confirm they are documents only, so revenue stays on the booking, and that P&L must not call them "Alpha".
8. Admin invite: add the one-step `is_manager` invite now, or keep the two-step flow?

---

# C. Cash and Payroll (incl. meals, My Salary, My cash)

Scope: v591 cash book (inspector → CEO direct, "Receive from" partial + oldest-first, undo, Khalid read-only, cash gate, finalize blocker + cash snapshot) and Payroll (pay settings, commission per car led, fuel recovery consumption, meals, payslips, mark paid, My Salary). Month-close table design is fork D's; this section covers cash's snapshot content and readers.

## Key findings (read first)

1. **Recording cash received is demo-only.** `receiveCash` and `undoCashReceipt` return `NOT_YET_LIVE` outside the demo (`app/(app)/cash/actions.ts:155, 203, 217`), and `readLiveBook` hard-codes `receiving: false` (`lib/cash.ts:1527`). The only live writer is `record_cash_transfer` (035). Its stage 2 accepts a sender only if they are the manager or a CEO-level person (`035_cash_custody.sql:254-259`), so the RPC cannot record an inspector → CEO receipt. Re-verified 2026-11-02: same lines; the code names no `kind` column or receipt RPC yet.
2. **v591 receipts must be stored as `stage = 2` lines.** `buildBook` counts only stage-2 lines as "received". `readLiveBook` maps every non-2 stage to 1 (`lib/cash.ts:1487`), so a new stage value (for example 3) would be read as a stage-1 shortfall rather than as cash received. Add a `kind` column; do not add a stage.
3. **The cash snapshot is write-only.** `setCashMonthClose` builds a `CashSnapshot` (`app/(app)/cash/actions.ts:242-256`), but nothing reads it. Re-verified 2026-11-02: `getCloseSnapshots(` is called only from `lib/marketing.ts:312` and `lib/operating-costs.ts:374`. The Cash page always reads the live book (`app/(app)/cash/page.tsx:32`), and P&L only reads the Draft/Finalized badge (`app/(app)/pnl/page.tsx:29`). Costs and marketing are the only snapshot readers (`lib/operating-costs.ts:374`, `lib/marketing.ts:312`).
4. **Payroll is fully live already** (029/031/034/036 are applied). It has no month lock and no frozen payslip, and it recomputes fuel live even when Costs is finalized: `lib/payroll.ts` never reads `getCloseSnapshots('costs')`. A closed month's Payroll recovery can therefore drift from the frozen Costs fuel.
5. **Trainee commission hole.** Payroll decides "trainee" only from `payroll_settings.pay_role` (`lib/payroll.ts:430`). A trainee without a pay-settings row counts as an inspector and can become the car's "primary" (the earliest report, `lib/fuel.ts:237-241`). That takes the commission off the real inspector. Operating costs, by contrast, excludes `report_role='training'` (`lib/operating-costs.ts:280`), so the two counts can disagree.
6. **Live legacy state is probably tiny, but must be checked.** The deployed (old) app predates 035, so `cash_transfers` is most likely empty live. Any 026 `cash_handovers` rows written after 035's backfill (2026-10-12) are not stamped `cash_reconciled_at`. Verify both on deploy day with read-only counts (see Risks).

---

## CASH

### C1. Cash gate / "Mark collected" (My Jobs, report start, Cash page)
1. **Screen:** the inspector confirms the customer paid cash on site before starting a cash job's report (`CASH_GATE`), or taps Mark collected on My cash or Cash control. The CEO can do it on the inspector's behalf.
2. **Data flow:** the inspector taps → `confirm_cash_collected(p_booking_id)` (026) → `bookings.cash_collected_at = now()`, `cash_collected_by = assigned inspector` (an admin acting on their behalf still credits the assigned inspector, `026_cash_control.sql:89-94`). Then trigger `stamp_cash_amount` (033) sets `cash_collected_amount`: `total_price − deposit_aed` for a deposit booking, otherwise `total_price` (`033_payments.sql:157-176`). A deposit balance paid in cash goes through `confirm_balance_cash` (033) with the same amount rule. The lot amount is read by `cashAmount`, which is `cash_collected_amount ?? (deposit ? total − deposit : total)` (`lib/cash.ts:668-673`). Feeds: the book's collected figure, and P&L revenue. A cash job counts as revenue only once collected (`lib/pnl.ts:297-298`).
3. **Live:** works. `app/(app)/cash/actions.ts:57-75`; `app/(app)/bookings/actions.ts:1141-1148`; `app/(app)/reports/session-actions.ts:179`. The RPC allows `is_admin() or assigned` (`026_cash_control.sql:76`), so Khalid can mark anyone's cash collected in the database. The UI offers it only to the CEO or the person themselves (`components/cash/CashViews.tsx:302`).
4. **Backend needs:**
   - Optional tightening for "Khalid read-only": in `confirm_cash_collected`, replace `is_admin()` with `is_ceo() or assigned_inspector = auth.uid()`. Khalid's own jobs still pass as the assigned inspector.
   - Add a month-close guard: refuse if `month_close(area='cash', month=to_char(inspection_date,'YYYY-MM'))` exists (error `MONTH_FINALIZED`). Today only the demo checks this (`actions.ts:48`).
5. **Risks:** after D sets it up, `isFinalized` is checked only in the app. The RPC is callable directly, so the guard must also live in the database.

### C2. Cash book: Cash control (CEO, Khalid read-only) / My cash (inspector, trainee)
1. **Screen:** one month at a time (by job inspection date). It shows each person's collected, received and "should have" amounts, overdue cash, jobs still to collect and receipts, plus an "other months still out" line. Khalid sees the team read-only with his own card first. Inspectors and trainees see their own card.
2. **Data flow:**
   - **Reads:** `bookings` for the month (`payment_method='cash'` or `cash_collected_at` set; not `pending_payment`), plus `cash_transfer_items⋈cash_transfers` and legacy `cash_handovers` (`readLiveBook`, `lib/cash.ts:1453-1529`).
   - **Formulas** (`buildBook`, `lib/cash.ts:1228-1375`):
     - person = `cash_collected_by ?? assigned_inspector`.
     - A lot not collected: `upcoming` if date > today, otherwise `to-collect`. Cancelled lots are skipped.
     - Legacy 026 lot: `received = received_aed`, `short = max(0, expected − received)`.
     - The CEO's own lot, or a lot reconciled without stage-2 lines: `received = amount`.
     - Any other lot, line by line: `short += max(0, sent − received)` (any stage), and `received += received` (stage 2 only).
     - `owed = max(0, amount − received − short)`.
     - `ageDays` = Dubai days since collection. `overdue` means `ageDays > 7` (`OVERDUE_DAYS`, `lib/cash.ts:1058`).
     - Per person: `collected = Σ amount (collected jobs)`, `received = Σ received`, `short = Σ short`, `shouldHave = Σ owed`, `overdue = Σ owed of overdue jobs`, `toCollect = Σ amount of to-collect jobs`, `upcomingJobs`. Totals sum the people. Rounding is `round2` throughout.
     - "Other months" = `getCashData().held` grouped by inspection month, excluding the current month (`lib/cash.ts:1206-1224`).
3. **Live:** the reads work (with schema fallbacks). Receiving is off (`receiving:false`, `lib/cash.ts:1527`), so the page shows "Recording cash received isn't available yet" (`CashViews.tsx:231`).
4. **Backend needs:**
   - Index for the month read: `create index on bookings (inspection_date) where payment_method='cash' or cash_collected_at is not null`. The existing index is `bookings_cash_unreconciled_idx` on `cash_collected_at`.
   - Inspector RLS on legacy lines (only if legacy rows exist): today an inspector sees `cash_transfer_items` only for transfers they sent (`035_cash_custody.sql:107-114`). A Khalid → CEO stage-2 line covering their lot is hidden, so that lot shows as still owed on their My cash. Add `cash_transfer_items_select_collector`: `exists (select 1 from bookings b where b.id = booking_id and coalesce(b.cash_collected_by, b.assigned_inspector) = auth.uid())`. Add a matching `cash_transfers` select for transfers that contain such an item.
5. **Risks:** the book (by job month, collector-owned) and `getCashData` (custody replay by holder, `lotHoldings`) disagree for legacy stage-1 moves. See C9.

### C3. "Receive from" (CEO): partial amount, oldest-first; "Record as received" on one job
1. **Screen:** Ronit records AED received from one person for one month. It is applied to their oldest owed jobs of that month, so a job can be part-received ("AED 150 of 299"). He can also record a single job as received.
2. **Data flow:**
   - **Input:** `ReceiveInput {personId, month, amount, date ≤ today, note, expectedOwed, bookingId?}` (`app/(app)/cash/actions.ts:157-209`).
   - **Demo algorithm** (`lib/cash-demo.ts:358-415`):
     - The lots are the person's collected, unreconciled, non-legacy jobs of the month, ordered by `inspection_date, slot_time (null first), id`.
     - `owed = lotOutstanding = amount − Σ(stage1: sent−received; stage2: sent)` (`lib/cash-batch.ts:88-92`).
     - Checks: `expectedOwed` must equal the summed owed (`BALANCE_CHANGED`); amount ≤ owed (`EXCEEDS_OWED`); amount ≤ owed on lots collected (Dubai day) on or before the receipt date (`NOT_COLLECTED_BY_DATE`).
     - Allocation: `take = min(left, owed)` per lot, skipping lots collected after the receipt date. All in fils (`toCents`).
     - Stored as one transfer `{stage 2, from = person, to = CEO, sent = received = amount}` plus one item per lot. A lot with outstanding ≤ 0 is stamped reconciled (`pushTransfer`, `lib/cash-demo.ts:330-351`).
   - **Feeds:** the book's received / should-have, Home's "Reconcile cash" task (through finalize), and the cash CSV.
3. **Live:** refuses (`NOT_YET_LIVE`, `actions.ts:203`).
4. **Backend needs** (new migration, e.g. `047_cash_direct_receipts.sql`):
   - `alter table cash_transfers add column if not exists kind text not null default 'handover' check (kind in ('handover','receipt'));`. Existing rows stay `'handover'`. Keep `stage = 2` for receipts (finding 2).
   - New RPC `record_cash_receipt(p_from uuid, p_month text, p_amount numeric, p_date date, p_note text, p_expected_owed numeric, p_booking_id text default null) returns uuid`, `security definer`, `search_path=''`:
     - Who and when: `is_ceo()` required. `p_from` must be `role='inspector'` (the manager included) and not the caller. `p_month ~ '^\d{4}-(0[1-9]|1[0-2])$'`. Raise `MONTH_FINALIZED` if a `month_close` row for (`cash`, p_month) exists.
     - Amount and date: cents in (0, 50,000,000]. `p_date` between today − 400 days and today (Dubai).
     - Lock: `pg_advisory_xact_lock(hashtext('public.record_cash_transfer'))`. Use the same key as 035 so legacy and new writes serialize.
     - Lots: `select … from bookings b where coalesce(b.cash_collected_by,b.assigned_inspector)=p_from and b.inspection_date between month start and month end and b.cash_collected_at is not null and b.cash_reconciled_at is null and b.booking_status <> 'pending_payment' and not exists(cash_handovers) [and b.id = p_booking_id] order by b.inspection_date, coalesce(b.slot_time::text,''), b.id for update of b`. Owed per lot is the same SQL expression as 035 lines 366-372.
     - Checks: `BALANCE_CHANGED`, `EXCEEDS_OWED`, `NOT_COLLECTED_BY_DATE` (`(cash_collected_at at time zone 'Asia/Dubai')::date <= p_date`), `BAD_FROM`, `BAD_AMOUNT`. These are the codes the action already maps (`actions.ts:173-179`).
     - Writes: insert the transfer with `kind='receipt'`, `sent = received`, `recorded_by = to_id = auth.uid()`. Insert the allocated items. Stamp `cash_reconciled_at = now()` where outstanding ≤ 0.
     - Grants: revoke from public and anon; grant to authenticated.
   - Code switch: in `receiveCash` call the RPC and drop `NOT_YET_LIVE`. In `readLiveBook` set `receiving: true` once the RPC exists. Detect it with a probe or a flag.
   - Index: `create index on bookings (coalesce(cash_collected_by, assigned_inspector), inspection_date) where cash_collected_at is not null and cash_reconciled_at is null;`.
5. **Risks:**
   - **Ordering mismatch.** 035 orders lots by `cash_collected_at`; the v591 UI and demo order by `inspection_date, slot_time`. The new RPC must use the UI order, or "oldest first" will differ from what the dialog previewed.
   - **Day boundary.** Both "collected by date" and the month use Dubai days. `cash_collected_at` is a timestamptz, so always convert with `at time zone 'Asia/Dubai'`.
   - **Shortfall.** The v591 UI has no shortfall: a receipt is always sent = received, and paying less simply leaves the rest owed. Old shortfalls are written off as `short`. Decide whether a real shortfall (money lost) needs a write-off action. Today it would stay "owed" forever and block finalizing.

### C4. Undo a receipt (CEO)
1. **Screen:** "Undo" on a receipt recorded in this model (`direct`); its jobs become owed again. It is not offered in a finalized month, nor for old-chain or single-stage history (`CashViews.tsx:339`).
2. **Data flow:**
   - Demo (`lib/cash-demo.ts:422-445`): a transfer is undoable if `demoIsReceipt` (stage 2 and every item's collector == `from_id`). Undo deletes the transfer and its items and clears `reconciledAt` for those jobs.
   - The action checks that the months of every covered job are not finalized (`actions.ts:212-229`).
3. **Live:** refuses (`actions.ts:217`).
4. **Backend needs:**
   - RPC `undo_cash_receipt(p_transfer_id uuid)`, `is_ceo()`:
     - Require `kind='receipt'` (legacy-safe fallback: stage 2 and every item's collector = `from_id`). Take the same advisory lock.
     - Raise `MONTH_FINALIZED` if any covered booking's month is closed.
     - Copy the transfer and its items as jsonb into a new audit table `cash_receipt_voids (id uuid pk, transfer jsonb, voided_by uuid, voided_at timestamptz default now())`. RLS: `is_ceo()` select, no direct writes.
     - Delete the transfer (the items cascade). Then `update bookings set cash_reconciled_at = null where id = any(items)`.
   - Hard delete plus an audit row keeps every reader unchanged. A soft-void column would need filters in `readLiveBook`, `readMoves` and `getCashExportRows`.
5. **Risks:** an undo after the receipt's cash was banked is a bookkeeping, not a physical, event. That is acceptable but keep the audit row. Undo is blocked after finalize: the CEO must reopen the month first, which discards the snapshot.

### C5. Undo collection (CEO, within ~2 days, nothing received)
1. **Screen:** shown only if `received ≤ 0`, `short ≤ 0` and `ageDays ≤ 2` (`CashViews.tsx:303-305`).
2. **Data flow:** clears `cash_collected_at/_by/_amount`. A cash-paid deposit balance also clears `balance_paid_at/_method` (`actions.ts:84-150`). The job goes back to "to collect", and P&L revenue for a cash job drops (`pnl.ts:298`).
3. **Live:** works. It uses a direct admin UPDATE (`actions.ts:124-139`). Trigger `guard_cash_custody` refuses `CASH_IN_CUSTODY` once any transfer item or legacy handover exists (`035_cash_custody.sql:156-178`).
4. **Backend needs:**
   - The UPDATE uses RLS `bookings_update_admin`, which `is_admin()` (so Khalid too) passes. Move it into an RPC `undo_cash_collected(p_booking_id)` that checks `is_ceo()` and the month close.
   - Optionally add a trigger guard so that `cash_collected_*` / `cash_reconciled_at` change only when `is_ceo()`, when `auth.role()='service_role'`, or inside a cash RPC (`set_config('app.cash_rpc','on',true)`).
5. **Risks:** the walk-in P0 from `BACKEND_ROLLOUT_PLAN.md:62` gets worse with partial receipts. `cancelWalkInJobs` clears the cash fields unless the job is reconciled (`lib/walk-in.ts:185-197`). On a part-received lot the guard raises `CASH_IN_CUSTODY` and the error is only logged, so the job stays active. Fix: when any `cash_transfer_items` exist, cancel without touching the cash fields; the cash still has to come in.

### C6. Khalid read-only, inspector and trainee own: RLS matrix

| Object | CEO (`is_ceo`) | Khalid (`is_admin`, not CEO) | Inspector / trainee |
|---|---|---|---|
| `bookings` cash cols | read/write via RPCs | read; **today can UPDATE directly** (006 `bookings_update_admin`) → guard trigger / RPC-only | read own (assigned or `cash_collected_by`, `026:110-113`) |
| `cash_transfers` / `_items` | read (`is_admin`); write via RPCs only | read (OK) | read own sent + **add collector policy** (C2) |
| `cash_handovers` (026, legacy) | read | **today `for all` (026:38-40)** → replace with select-only for `is_admin`; no writes (the app stopped writing) | read own (`collector_id`) |
| `cash_receipt_voids` (new) | read | — | — |
| `month_close` (D) | write | read | read (for "finalized" banners) |
| `app_settings.cash_weekly_day` | obsolete in v591 (keep, unused) | | |

Khalid hands his own collections to Ronit like everyone else; the new RPC accepts `p_from` = the manager.

### C7. Finalize cash month + snapshot
1. **Screen:** CEO-only "Finalize <month>". It is blocked while anything is outstanding. Once finalized, receipts, undos and collection changes for that month are refused, and the month's Home "Reconcile cash" task is ticked.
2. **Data flow:**
   - `finalizeBlocker` requires `shouldHave = 0`, `toCollectJobs = 0` and `upcomingJobs = 0` (`lib/cash.ts:1188-1194`).
   - The snapshot is `{collected, received, shouldHave(=0), jobs, people[{id, name, collected, received, shouldHave}]}` (`app/(app)/cash/actions.ts:248-255`; type at `lib/month-close.ts:56-63`).
   - The close calls `syncCloseTasks('cash', …)` (`actions.ts:260`).
3. **Live:** refuses. `setMonthClose` returns "isn't available yet" outside the demo (`lib/month-close.ts:127`), and the page shows the blocker text "Finalizing isn't available yet." (`CashViews.tsx:46`).
4. **Backend needs:**
   - D's `month_close` table, plus a SQL helper `cash_month_closed(p_month text) returns boolean`. Every cash RPC (C1, C3, C4, C5) calls it.
   - Re-check the blocker server-side inside a `finalize_cash_month(p_month)` RPC: recompute owed from SQL, not the app's figure, to avoid a race with an in-flight receipt.
   - **Readers to add:** the Cash page should read the snapshot for a finalized month (or show "frozen" and assert that live equals the snapshot, which it should because the month is locked). Decide whether P&L should show cash collected/received from the snapshot. Today P&L shows only "cash still to collect", and that is all-time (C9).
5. **Risks:**
   - A cancelled-after-collection lot keeps the month unfinalizable until it is received (there is no refund flow).
   - Locking by inspection month means a September job collected in October still belongs to September. A late collection blocks September's close and reopens nothing automatically.
   - Reopening discards the snapshot (D's rule).

### C8. Cash CSV export (`/cash/export?m=` or `?h=`), CEO only
- Rows are every handover/receipt line, filtered by **receipt date** (`transfer_date`), not job month (`lib/cash.ts:1562-1650`), with kinds "Received by CEO", "Weekly to admin (before v591)" and "Single-stage (before 035)". It works live as a read.
- Once `kind` exists, label from `kind` instead of inferring. Note for the owner: the export month (by receipt date) and the book month (by job date) differ by design.

### C9. Other cash figures on other screens
- **Today / My Jobs "cash with you":** `sumAmount(getCashData({inspectorId}).held)` (`lib/my-day.ts:553`). This is the custody replay (`lotHoldings`, `lib/cash-batch.ts:58-86`), not the book. With receipts stored as stage-2 lines from the inspector, the replay subtracts them, so it matches the book. It differs only for legacy stage-1 lots (with Khalid in the replay, still owed by the inspector in the book). Recommendation: switch `my-day` to `getCashBook({month, personId}).totals.shouldHave` plus `elsewhere`, so there is one definition.
- **P&L "Cash still to collect":** `sumAmount(getCashData().toCollect)` (`lib/pnl.ts:499`). `readToCollect` has no date filter (`lib/cash.ts:703-728`), so it includes future cash jobs, and it is all-time rather than per period. Decision: restrict it to `inspection_date ≤ today` (and to the period?).
- Home shows no cash figure (`lib/overview.ts` has no cash read).

---

## PAYROLL

### P1. Pay settings (salary, rate per car, pay role) — CEO
1. **Screen:** per person, effective from the viewed month: base salary, commission per car, and inspector/trainee.
2. **Data flow:**
   - `savePaySettings` → `payroll_settings (inspector_id, effective_from=YYYY-MM-01, base_salary_aed, commission_rate_aed, pay_role)`, upserted on `(inspector_id, effective_from)` (`app/(app)/payroll/actions.ts:59-91`). A trainee's rate is stored as 0.
   - `settingFor` takes the latest row with `effective_from ≤ month` (`lib/payroll.ts:399-406`).
   - Pay role is also read with the service role by `getTraineeLookup` for operating costs (`lib/payroll.ts:372-382`).
3. **Live:** works (`actions.ts:86`; read at `lib/payroll.ts:292-297`). RLS is CEO-only (`031_roles_and_homes.sql:67-83`) with own-row select (029).
4. **Backend needs:**
   - Lock trigger: refuse insert or update of `payroll_settings` for a person when a `payroll_payments` row exists with `month ≥ NEW.effective_from` (error `PAID_MONTH`). Otherwise editing a paid month silently changes its payslip.
   - Deploy-day data: every trainee must have a `pay_role='trainee'` row effective from their first month (finding 5).
5. **Risks:** a missing settings row means pay_role `inspector` with rate 0. The person still appears (active inspectors are always listed, `lib/payroll.ts:465`).

### P2. Commission per car led
- **Formula** (`jobsOf` + `monthLines`, `lib/payroll.ts:429-441, 479-514`):
  - Completed `inspection_reports` (paged, `lib/payroll.ts:343-363`) are grouped into one car by `groupSameCar` (VIN, plate, date within 2 days; `lib/same-car.ts`). Developer reports are excluded.
  - **driver** = the earliest report (date, then `completed_at`, then id) whose author is not a trainee that month; failing that, the earliest report (`lib/fuel.ts:237-241`). **primary** = the driver if they are not a trainee.
  - A car belongs to the month of its primary report.
  - `eligible` = cars where the person is primary. Anyone else who filed on the car is a shadow and earns nothing.
  - `commission = eligible × rate` (rate = 0 for trainees). `gross = base + commission + bonus − deduction`, rounded with `round2`.
- **Live:** works.
- **Backend needs:**
  - Read `report_role` (037, applied) in `readReports`, and exclude `report_role='training'` from primary/driver eligibility, matching operating costs (`lib/operating-costs.ts:280`).
  - Optional index on `inspection_reports (status, inspection_date)` if one is not present (check 001).
- **Risks:** "cars" on Payroll (primary groups) vs "cars inspected" on Home/P&L (paid jobs or reports, fork D) can legitimately differ. Label them, or make Payroll show "cars led".

### P3. Fuel credit and recovery (consumed from Costs; fork D owns the math)
- **Formula** (`lib/payroll.ts:444-454, 515-520, 544`):
  - `fuelDays(travel_legs, driver job-days, perKm)`. A day with legs counts `km = Σ leg km`; a day without legs counts 90 km per job (`FALLBACK_KM_PER_JOB`). `allowance = km × perKm`, where `perKm = tank_cost_aed / range_km` from `inspector_cars`, falling back to `POLICY.fuelAedPerKm` (`lib/fuel.ts:51-56`).
  - `fuelCredit` = the month's allowance ("Justified business fuel").
  - `alaan` = Σ `fuel_card_spend.amount_aed` for (person, month), or null if nothing was entered.
  - `fuelRecovery` = `alaan === null ? 0 : max(0, alaan − fuelCredit)` ("Recover from salary").
  - `fuelRecovered` = `min(fuelRecovery, max(0, gross))`, the amount actually deducted.
- **Live:** works. Alaan is entered through `saveFuelCardSpend` (CEO, `app/(app)/operating-costs/actions.ts:262-285`), which calls `lockError` (`isFinalized('costs')`). That check always passes live today because there is no `month_close` table.
- **Backend needs:**
  - Once `month_close` exists, Payroll should read the frozen `CostsSnapshot.days` and `fuelSpend` for finalized cost months (`lib/month-close.ts:37-44`, built for "Payroll's recovery basis"). This is a code change in `loadContext` / `fuelIndex`.
  - Alternatively, freeze the payslip at Mark paid (P6).
- **Risks** (owner decisions):
  - The P&L fuel line is the allowance only (`lib/pnl.ts:444`).
  - When Alaan is below the allowance, P&L shows more fuel than the card actually cost.
  - When recovery exceeds gross, the un-recovered part (`fuelRecovery − fuelRecovered`) is a company cost that appears nowhere.

### P4. Meals: meal claims, rules, receipts bucket
1. **Screen:** staff file "Claim a meal" with a receipt upload and withdraw it while pending. Khalid reviews everyone else's claims on My Salary, and the CEO reviews Khalid's on Payroll.
2. **Data flow:**
   - Rules (`lib/meal-rules.ts`): `amount = min(spent, 15)`; one claim per day; filed within 45 days; receipt is JPEG, PNG or PDF, ≤ 1 MB; stored in bucket `meal-receipts/<uid>/…`.
   - Insert (`app/(app)/my-salary/actions.ts:67-142`) → `meal_claims`. The trigger forces `amount_aed = least(15, spent)`, `payroll_month = claim month` and status `pending` (036).
   - `review_meal_claim` (036): approval lands in the claim month or, if that month is already paid for the person, the next unpaid month.
   - `approvedMealsByMonth` (`lib/meal-claims.ts:77`) produces `meals = Σ amount_aed` (approved, by `payroll_month`), which feeds net pay, staff cost, P&L payroll and Operating costs.
   - Gap hint: `mealGapDays` (engine 2-hour gap, informational).
3. **Live:** works. Insert at `actions.ts:120`, withdraw at `:164`, review RPC at `:232`; receipt signed URL at `app/(app)/my-salary/receipt/[id]/route.ts:28-33`. RLS and bucket policies are in place (036).
4. **Backend needs:** none blocking. Optionally add a month-close or paid-month guard on withdraw/approve (already handled by the roll-forward).
5. **Risks:** a meal approved after Mark paid moves to the next month. That is correct, but the payslip for the paid month will not show it (expected).

### P5. Net payable, staff cost, totals, payroll cost in P&L and Home
- `net = round2(max(0, gross − fuelRecovery) + meals)`.
- `staffCost = gross + fuelCredit + meals` (`lib/payroll.ts:547-548`).
- Totals (`totalsOf`, `lib/payroll.ts:556-580`): `outstanding = Σ (paid ? max(0, net − netPaid) : net)` and `paid = net − outstanding`.
- **P&L and Home payroll cost** (`getPayrollPartsByMonth`, `lib/payroll.ts:831-859`):
  - `total = base + commission + adjustments + meals`. Fuel and recovery are excluded, because P&L carries fuel once as its own line.
  - In the running month, `base` accrues `base × day / daysInMonth`.
  - For periods, `payrollPartsIn` pro-rates each month by day share (`lib/payroll.ts:893-936`).
- Forecast: `getPayrollForecastBasis` gives `fixed = Σ base` (non-suspended) and `avgCommission = mean(rate)` over non-trainees (`lib/payroll.ts:867-884`).
- **Live:** works.
- **Risk:** the P&L payroll cost ignores the recovery (a deduction from pay). The company's real cash out is `net`, not `gross + meals`. That is correct only if the Alaan bill (fuel) is booked at the allowance. Keep it consistent with fork D's fuel definition.

### P6. Mark paid / Mark all paid / Undo paid (CEO)
- **Data flow:** `markPayrollPaid` recomputes the net server-side (`getNetPayable` → `payslip`) and inserts `payroll_payments {net_paid_aed, paid_at, paid_by}`. A unique key makes a retry idempotent (23505 is treated as ok) (`app/(app)/payroll/actions.ts:128-160`). "Mark all paid" loops client-side over unpaid people, calling the same action (`components/payroll/MarkAllPaid.tsx:46-49`). Undo deletes the row (`actions.ts:164-182`).
- **Live:** works (`actions.ts:150, 178`).
- **Backend needs:**
  - `alter table payroll_payments add column if not exists snapshot jsonb;` holding the PayLine at payment time: base, rate, cars, shadowCars, commission, bonus, deduction, gross, alaan, km, fuelCredit, fuelRecovery, fuelRecovered, meals, mealClaims, net.
  - Payslips and My Salary should read the snapshot for paid months.
  - The P1 lock trigger, plus the same lock on `payroll_adjustments` (refuse when `(inspector_id, month)` is paid).
  - Optional RPC `mark_payroll_paid_bulk(p_month, p_rows jsonb)` so the bulk mark is atomic.
- **Risks:** today, after Mark paid, a late report, a travel-leg edit, a new car rate or an Alaan change silently changes that month's payslip. `outstanding` surfaces only increases; decreases are invisible.

### P7. Payslips (`/payroll/payslip/[staffId]?m=`)
- `getPayslips` uses the same `pageSpanContext` as the page, so a car spanning a month boundary gets the same primary (`lib/payroll.ts:792-802`). The CEO reads with RLS; staff read their own with the service role (`app/(app)/payroll/payslip/[staffId]/page.tsx:28-35`).
- **Live:** works.
- **Needs:** read `payroll_payments.snapshot` when paid (P6), and audit the service-role path (rollout plan P1).

### P8. My Salary (`/my-salary`): reconciliation panel, daily ledger, receipt route
1. **Screen:**
   - Net payable first, then a labelled grid (pay, Business km, Fuel rate, Justified business fuel, Alaan fuel spend, Recover from salary, meals).
   - Daily ledger: per day, cars and commission, km and allowance, and the route chain, via `ledgerOf` with `variable = commission + allowance` (`lib/payroll.ts:583-602`).
   - Meal claims, and for Khalid the team claims to review.
2. **Data flow:** `getMySalary` uses the **service client** (`lib/payroll.ts:733-742`), because primary-ness depends on others' reports and Alaan is CEO-only. Only the caller's line is returned. The CEO is redirected to /payroll.
3. **Live:** works.
4. **Needs:**
   - Service-role guard audit: the `personId` must equal the session id, checked by the caller at `app/(app)/my-salary/page.tsx:41-54`.
   - Snapshot read for paid months (P6).
5. **Trainees:** same page. Their commission is 0 and their cars show as shadow ("led by …").

---

## Proposed migrations (additive, in order)

1. **`047_cash_direct_receipts.sql`** (after D's `month_close`):
   - Schema: `cash_transfers.kind`, `cash_receipt_voids` table and RLS, the two indexes (C2, C3), and `cash_month_closed()`.
   - RPCs: `record_cash_receipt`, `undo_cash_receipt`, `undo_cash_collected`, `finalize_cash_month` (or D's generic finalize calling the cash blocker).
   - Change `confirm_cash_collected` to add the month guard (and optionally `is_ceo or assigned`).
   - Retire stage 1: `record_cash_transfer` raises `RETIRED` for `p_stage = 1`. Keep stage 2 from the manager only until in-flight lots are drained, then revoke execute.
   - RLS: `cash_handovers` becomes select-only; add the collector select policies on transfers and items.
   - Re-run 035's backfill (`update bookings set cash_reconciled_at = h.handed_over_at from cash_handovers h …`) for handovers recorded since 2026-10-12.
2. **`048_payroll_lock_snapshot.sql`:** `payroll_payments.snapshot jsonb`; `payroll_paid_month_guard()` trigger on `payroll_settings` and `payroll_adjustments`; optional `mark_payroll_paid_bulk`.

No destructive change; every reader keeps working before the code switch (fallbacks in `lib/cash.ts` handle missing columns).

## Risks / decisions (cash + payroll)

- **In-flight stage-1 cash at switch-over.** Run read-only counts first:
  - `select count(*) from cash_transfers;`
  - stage-1 lots not fully forwarded: `select i.booking_id from cash_transfer_items i join cash_transfers t on t.id=i.transfer_id where t.stage=1 and not exists (select 1 from cash_transfer_items j join cash_transfers u on u.id=j.transfer_id where j.booking_id=i.booking_id and u.stage=2)`.
  - If any exist: (a) Khalid hands them to Ronit with the old stage-2 path before `RETIRED` (preferred); or (b) receive them "from" the collector, accepting that the custody replay (Today's "cash with you") goes negative or odd for those lots. Book-wise the inspector already "owes" them.
- **Double counting.** A lot appears once per (booking, collector) in the book. Received counts only stage-2 lines. A legacy 026 row and 035 lines are mutually exclusive: 035 lots skip bookings with `cash_handovers`, and the new RPC must too. Revenue counts the job once at collection (P&L), not at receipt.
- **Undo after finalize:** refused; reopen first, which discards the snapshot.
- **Timezone:** use Dubai day for collection date, receipt date, the overdue age (`daysBetween` at noon UTC) and the month boundary. Use `at time zone 'Asia/Dubai'` consistently in SQL.
- **Rounding:** cash is handled in fils (integer cents) in both the app and SQL. Payroll uses `round2` per figure. Tiles show whole dirhams (UI); store 2 dp.
- **Khalid's write power:** `is_admin()` still lets Khalid write `cash_handovers` and update booking cash columns directly. Tighten as in C6.
- **Payroll vs frozen Costs** (finding 4) and the **trainee primary hole** (finding 5).
- **Paid payslip drift** (P6).

## Headline figures sourced here

| Figure | Function | Screens |
|---|---|---|
| Cash collected (month) | `lib/cash.ts:buildBook` → `totals.collected` | Cash control, My cash, cash snapshot |
| Cash received (by CEO) | `buildBook` → `totals.received` | Cash control, My cash, snapshot |
| Should have / outstanding | `buildBook` → `totals.shouldHave` (Σ max(0, amount−received−short)) | Cash control, My cash, finalize blocker |
| Overdue cash | `buildBook` → `overdue` (owed, age > 7 d) | Cash control |
| Cash with you | `lib/my-day.ts:553` `sumAmount(getCashData({inspectorId}).held)` | Today / My Jobs (should move to the book) |
| Cash still to collect | `lib/pnl.ts:499` `sumAmount(getCashData().toCollect)` | P&L side figure |
| Gross / commission / cars led | `lib/payroll.ts:monthLines` | Payroll, payslip, My Salary |
| Fuel credit / recovery / recovered | `monthLines` (+ `lib/fuel.ts`) | Payroll, My Salary, Operating costs (own view) |
| Meals | `approvedMealsByMonth` → `monthLines.meals` | Payroll, My Salary, P&L payroll |
| Net payable / paid / outstanding | `monthLines.net`, `totalsOf` | Payroll, payslip, My Salary |
| Staff cost | `monthLines.staffCost` | Payroll only |
| Payroll cost (P&L, Home net profit) | `getPayrollPartsByMonth` + `payrollPartsIn` | P&L, Home |
| Payroll forecast basis | `getPayrollForecastBasis` | P&L what-if |

## Phase dependencies

- Fork D's `month_close` table (and finalize RPC) before C1/C3/C4/C5/C7 guards and before payroll reads frozen costs.
- The deploy-day Khalid seed (`is_manager`) before cash book roles. Run the in-flight stage-1 drain and the read-only counts before `record_cash_transfer` stage 1 is retired.
- The walk-in cancel fix (C5) ships with or before direct receipts.
- Trainee `payroll_settings` rows and the `report_role` exclusion before the first live payroll run of v591.
- The payroll lock and snapshot migration before the first "Mark paid" on the new app (otherwise earlier paid months have no snapshot; backfill `snapshot = null`, meaning "recomputed").

## Open questions

1. Can a receipt record a real shortfall (lost or miscounted money) with a write-off, or is "less than owed" always just partial?
2. Is "oldest first" by job date and time (v591 UI) correct even when a later job's cash was collected earlier? It differs from 035's collection-time order.
3. Should Khalid be able to "Mark collected" on others' jobs (the RPC allows it today), or strictly read-only?
4. Do the P&L or Home need cash collected/received per period (from the book or snapshot), or only "still to collect"? And should that exclude future-dated cash jobs?
5. Payroll: freeze at Mark paid (snapshot), or follow the Costs finalize for fuel? Should edits to a paid month be refused, or allowed with a visible difference?
6. P&L fuel = allowance even when Alaan is lower, and the un-recovered recovery (gross < recovery) is unbooked. Accept, or book actual Alaan minus recovered?
7. What happens to cash on a job cancelled after collection: is there a refund flow, or must it always be received before finalizing?

---

# D. Operating costs, Marketing, Finalize month, Home, P&L, Alpha

Scope: everything under Business → Operating costs, Marketing, P&L, Alpha, the CEO Home tiles, and the month-close design (`month_close`), which this section owns. Paths are relative to the project root. `file:N` means the line in the working tree as of 2026-10-28.

**Role vocabulary** (lib/auth.ts:39-44):
- **CEO** = `role='admin'` (or developer); `access='ceo'`.
- **Admin (Khalid)** = an inspector with `is_manager`. His profile is rewritten to `role:'admin'`, `access='manager'`.
- **DB helpers:** `is_admin()` = CEO or Admin; `is_ceo()` = CEO only (031:34-63).
- **App checks:**
  - `requireAdminSession` (`profile.role==='admin'`) lets CEO and Admin through.
  - `requireCeoSession` / `isCeo` is CEO only.
  - Inspectors and trainees never reach these tables directly.

---

## D1. Operating costs: fuel (travel legs → Business km → justified business fuel)

**1. Screen.**
- One fuel card per inspector, showing Business km, the fuel rate, justified business fuel, Alaan fuel spend and recover-from-salary.
- "Edit car" sets the tank cost and range.
- There is a daily job and travel breakdown.
- Tiles: fuel per inspection and the 4 reconciliation tiles.

**2. Data flow.**
- **Inputs:**
  - The inspector records legs in the report's Travel card → `travel_legs` (034), written via the `save_job_travel(p jsonb)` RPC.
  - The CEO or Admin edits the car → `inspector_cars.tank_cost_aed`, `.range_km`, `.car_label`. This is one row per inspector, written by `app/(app)/operating-costs/actions.ts:234 saveInspectorCar`.
- **Rate:** `lib/fuel.ts:51 fuelRate` gives AED/km = `tank_cost_aed ÷ range_km`. Without a car it falls back to `POLICY.fuelAedPerKm = 0.40` (lib/scheduling.ts:45).
- **Business km per inspector-day** (`lib/fuel.ts:87 fuelDays`):
  - On a day with legs: `Σ max(0, leg.distance_km)`, after `lib/travel-legs.ts:46 dedupeChain` zeroes the duplicate "next job" ↔ "came from last job" drive.
  - On a day with no legs: `jobs × 90` (`FALLBACK_KM_PER_JOB`), flagged `estimated`.
  - "Jobs" = cars this person drove to (`lib/fuel.ts:237 driverOf`). This is the earliest non-trainee author in a same-car group, so a shadowing trainee adds 0.
- **Justified business fuel (allowance)** per day = `km × AED/km`, unrounded. It is summed, then rounded to 2 dp (`summariseFuel`, lib/fuel.ts:133).
- **World loader:** `lib/operating-costs.ts:359 loadWorld` reads:
  - costs, cars and profiles;
  - inspections (completed reports ±3 days, same-car grouped, lib/operating-costs.ts:272);
  - legs, one month per read (`lib/fuel.ts:196 readTravelLegs` → `getTravelLegs` with `.limit(5000)` per month chunk);
  - the snapshots of finalized months.
- **Fuel line** = `fuelIn(days)` = Σ allowance over every inspector-day in range (lib/operating-costs.ts:385). This is THE P&L "Company fuel (route allowance)" line (lib/pnl.ts:444).
- **Fuel per inspection** = credit ÷ cars inspected (lib/operating-costs.ts:638).
- **Feeds:**
  - Operating costs page (`getOperatingCostsPage`, :516);
  - P&L fuel line, totals and per-car fuel;
  - Home profit;
  - Payroll fuel credit and recovery (lib/payroll.ts: `fuelIndex`);
  - Marketing job cost (lib/marketing-costs.ts `getJobCosts`, which uses per-job legs, or 90 km at the assigned inspector's rate).

**3. Live status.**
- **Works live:**
  - travel_legs (034 applied), inspector_cars (025) and all reads.
  - `saveInspectorCar` live branch, `actions.ts:250-254` (upsert on `inspector_id`).
- **Gap:** car rates have NO history. `inspector_cars` holds one row, so editing a rate re-prices every non-finalized past month: P&L fuel, Payroll recovery and marketing contribution. Only Finalize protects history, and the app locks a car edit only when the viewed month or the current month is finalized (`actions.ts:237-240`).

**4. Backend needs.**
- **Optional, recommended:** `inspector_car_rates`:
  - `(id uuid pk, inspector_id uuid fk, effective_from date not null, car_label text, tank_cost_aed numeric(10,2), range_km numeric(10,1), created_by, created_at, unique(inspector_id, effective_from))`.
  - RLS: `is_admin()` for all operations (same as inspector_cars).
  - Backfill: one row per existing `inspector_cars` row with `effective_from = '2000-01-01'`.
  - Code: `fuelRate(car, day)` picks the latest `effective_from ≤ day` (mirror `settingFor` in lib/marketing-costs.ts and lib/payroll.ts). The `rates` map in loadWorld (:376) and getJobCosts become day-aware.
  - Keep `inspector_cars` as "the current car" (a view or kept in sync) so nothing breaks.
- **Indexes:** `travel_legs (work_date)` and `(inspector_id, work_date, seq)` already exist (034).
- **RLS:** unchanged.
  - travel_legs: admin all, own select; inspectors can't write directly (034, EXPANSION_PLAN:396).
  - fuel: inspectors read their own figures through the service role in `getStaffMonth`.

**5. Risks / decisions.**
- **Retroactive rate edits:** without rate history, a rate edit moves closed-but-unfinalized months. Decide: rate history, or "finalize every month promptly".
- **Recorded legs replace the estimate:** the 90 km estimate is silently replaced when legs are recorded later. A late leg edit moves P&L fuel, Payroll recovery and contribution for any non-finalized month.
- **Leg cap:** `getTravelLegs` is capped at 5000 legs per month chunk. That is fine for 3–5 inspectors (~1,000/month), but a silent truncation would under-count fuel. Add a count check or `fetchAll`.

## D2. Alaan fuel-card spend and Recover from salary (CEO only)

**1. Screen.**
- The CEO types each inspector's monthly Alaan petrol total. This happens in two places backed by the same table: the Costs fuel card (`components/operating-costs/forms.tsx:442`) and Payroll (`components/payroll/AlaanEntry.tsx:58`).
- The card shows "Recover from salary".

**2. Data flow.**
- **Write:** `actions.ts:263 saveFuelCardSpend` → `fuel_card_spend (inspector_id, month = YYYY-MM-01, amount_aed)`.
  - The key is unique `(inspector_id, month)`.
  - `null` deletes the row ("Not entered"); `0` is a real figure.
- **Recover from salary** (`lib/payroll.ts:519-520`), per person per month: `alaan === null ? 0 : max(0, alaan − fuelCredit)`.
  - Costs page `toRecover` (lib/operating-costs.ts:549-559) applies the same rule month by month across quarters and years, so an over-spent month is never offset by an under-spent one.
- **Into Payroll:** `net payable = max(0, gross − recovery) + meals` (lib/payroll.ts:12-27).
- **P&L:** Alaan itself is NOT a P&L line. P&L fuel = allowance; P&L payroll = gross + meals (`getPayrollPartsByMonth`, lib/payroll.ts:820-859). The recovery never reaches P&L.

**3. Live status.**
- **Works live:**
  - 025 table; CEO-only RLS since 031:85-89.
  - Read: `lib/operating-costs.ts:218 readFuelSpend`, which only runs when `opts.alaan` is set (CEO).
  - Write: `actions.ts:276-280`.

**4. Backend needs.**
- A month-lock trigger (see D7).
- Nothing else.

**5. Risks / decisions.**
- **P&L fuel can overstate cost.** P&L fuel = allowance. If an inspector's Alaan is less than the allowance, the company spent less than the allowance, yet P&L shows the full allowance: Payroll does not pay the unused allowance out, because net = gross − recovery. Owner decision:
  - (a) keep the allowance; or
  - (b) fuel line = `Σ_person-month (alaan ≠ null ? min(alaan, allowance) : allowance)`.
- **Two entry points** are fine (one table) but must show the same lock state.
- **Alaan in the costs snapshot:** the costs snapshot currently embeds `fuelSpend` (Alaan per inspector, lib/month-close.ts:43, operating-costs.ts:672). That snapshot is CEO-only data, but the Admin must read `month_close` for lock state and frozen totals. See the D7 design: do not store Alaan in the shared snapshot.

## D3. Salik & parking (Alaan statement → P&L lines)

**1. Screen.**
- An "Alaan — Salik & parking" grid on Costs: per inspector, per month, two amounts (`components/operating-costs/alaan.tsx`).
- It also appears read-only on the person's "My costs" view.

**2. Data flow.**
- **Write:** CEO or Admin types the amounts → `actions.ts:296 saveAlaanExtra`. It saves ONE `operating_costs` row per (inspector, kind, month):
  - `category='salik'|'parking'`, `inspector_id`, `cost_date = YYYY-MM-01`, `recurrence='one_off'`;
  - description `Alaan · <name> · Salik`;
  - a null or 0 amount deletes the row.
- **Reads:**
  - These rows flow through `totalsOf` (lib/operating-costs.ts:105) into group `other` (categories.ts: salik and parking → group 'other') and `byCategory`.
  - P&L `operatingPartsOf` lists them as their own lines "Salik / tolls" and "Parking" (lib/pnl.ts:443-453).
  - Home "running" cost, and `alaanExtras` (:621-625).
- **Not a payroll figure.**

**3. Live status: REFUSED.**
- `actions.ts:306`: "Salik and parking can't be saved yet — they need a database update."
- Reader `lib/operating-costs.ts:653-661 getAlaanExtrasFor` returns null outside demo ("needs a column on deploy day", :651).
- The live `readCosts` would already read the rows.
- **Cause:** the 025 category check (`025:19`) lacks salik and parking, and the table has no `inspector_id` column.

**4. Backend needs** (migration `044_costs_alaan_extras_bill_key.sql`, additive):
```sql
alter table public.operating_costs add column if not exists inspector_id uuid
  references public.inspector_profiles(id) on delete set null;
alter table public.operating_costs drop constraint if exists operating_costs_category_check;
alter table public.operating_costs add constraint operating_costs_category_check
  check (category in ('vehicle','tools','software','phone','insurance','admin','salik','parking','other'));
alter table public.operating_costs add constraint operating_costs_alaan_shape check (
  (category in ('salik','parking')) = (inspector_id is not null)
  and (category not in ('salik','parking') or (recurrence = 'one_off' and extract(day from cost_date) = 1)));
create unique index if not exists operating_costs_alaan_uidx
  on public.operating_costs (inspector_id, category, cost_date) where category in ('salik','parking');
-- own read for "My costs" (inspectors/trainees), admin-all policy unchanged:
create policy operating_costs_own_alaan_select on public.operating_costs for select to authenticated
  using (inspector_id = (select auth.uid()) and category in ('salik','parking'));
```
- **RPC** `save_alaan_extra(p_inspector uuid, p_month date, p_kind text, p_amount numeric)`:
  - security definer;
  - checks `is_admin()` and the month lock;
  - upserts on the unique index, or deletes when the amount is null or 0.
- **Code:**
  - Implement the live branch of `saveAlaanExtra`.
  - Implement `getAlaanExtrasFor` live: select from `operating_costs` where `inspector_id` and the month match.
  - Add `inspector_id` to the `readCosts` select (`*` already covers it).
- **Backfill:** none.

**5. Risks / decisions.**
- **Two Salik/parking figures disagree.** Marketing contribution charges a FLAT AED 15 "field extras" per car (`FIELD_EXTRAS_PER_CAR`, lib/marketing-costs.ts and marketing-types.ts:132). P&L uses the actual Salik and parking. Decide whether contribution should switch to the actual cost per car (Σ Salik + parking ÷ that inspector's cars that month).
- **Manager edits:** `requireAdminSession` lets Khalid enter Salik. Confirm that is intended (the v591 text says "CEO or Admin").

## D4. Recurring bills, additional / one-off costs, monthly costs, employee-scoped view

**1. Screen.**
- The ledger supports Add cost (6 manual categories), edit, delete with Undo, and "stop" for monthly costs.
- The Recurring bills grid (Netlify, Claude, ChatGPT, Phone bill) asks for one figure per month.
- The "Where it goes" donut and the per-inspection bars split by category.
- Tiles show cost per inspection.

**2. Data flow.**
- **Storage:** `operating_costs (cost_date, category, description, amount_aed, recurrence one_off|monthly, ends_on)` (025).
- **Recurrence is expanded in code, not stored** (`lib/operating-costs.ts:88 occurrences`):
  - A monthly cost charges once a month, from the `cost_date` month to the `ends_on` month, on the `cost_date` day (clamped to the month's length).
  - It is only counted once that day ≤ Dubai today (`capDay`).
- **Totals** (`totalsOf`, :105):
  - `vehicle`, `tools`, and `other` = software + phone + insurance + admin + salik + parking + other;
  - `fuel` = the D1 allowance;
  - `total = vehicle + tools + other + fuel`, each `round2`.
- **Recurring bills** (categories.ts `RECURRING_BILLS` / `billOf`):
  - Each month's figure is an ordinary ONE-OFF row named after the bill, dated the 1st.
  - The grid writes through `addOperatingCost` / `updateOperatingCost` / `deleteOperatingCost` (components/operating-costs/bills.tsx:97-101).
  - Grouping is by matching the description and category (`lib/operating-costs.ts:603-618`). `fixed` = a monthly row with the same name. The display is `fixed + entries`.
- **Cost per inspection on Costs** = `totals.total ÷ carsInspected` (:637).
  - Cars = same-car groups dated by their first customer report (`carsIn`, :333), the same as Home.
- **Employee-scoped view:** `app/(app)/operating-costs/page.tsx:246-271` → `lib/payroll.ts getStaffMonth` (service role for own or manager) + `getAlaanExtrasFor`.

**3. Live status.**
- **Works live:** add, update, delete, stop and the bills grid (bills use existing categories).
- **Gap:** the finalize LOCK checks are only in the demo branches:
  - add: lock check at `actions.ts:113-114`; live insert at :117-119 with no check;
  - update: lock check at :151-152; live update at :155-166 with no check;
  - delete: lock check at :177-178; live delete at :181-183 with no check;
  - stop: lock check at :201-202; live update at :206-213 with no check.
- These must move ahead of the branch, AND be enforced in the DB (D7).

**4. Backend needs.**
- **Recurring-bill race:** add `bill_key text null` to `operating_costs`:
  - `create unique index operating_costs_bill_uidx on operating_costs (bill_key, cost_date) where bill_key is not null`;
  - the grid passes `bill_key`;
  - backfill: `update ... set bill_key = lower(btrim(description)) where recurrence='one_off' and extract(day from cost_date)=1 and (lower(btrim(description)), category) in (('netlify','software'),('claude','software'),('chatgpt','software'),('phone bill','phone'))`. Check for duplicates BEFORE creating the index.
  - Without this, a double-submit from two tabs or a flaky phone inserts two rows and the bill is counted twice.
- **Index:** existing `operating_costs_date_idx` is enough.

**5. Risks / decisions.**
- **Bill counted twice:** a bill that has BOTH a monthly fixed row and a typed one-off is counted twice by design (`valueOf` = fixed + amount). Decide whether that is wanted.
- **Two denominators for per-inspection cost:** Costs uses cars inspected; P&L and Home use paid jobs (D9). Pick one.

## D5. Marketing: daily inquiries, follow-ups, AI inquiry assistant

**1. Screen.**
- Log an inquiry: phone, source, ad attribution, contact method, follow-up, outcome, lost reason.
- Duplicate and returning check, the day rail, period totals, an inquiry drawer with its timeline, and the nav badge for follow-ups due.
- The AI assistant in Bookings (paste a message → extracted fields, an engine-checked offer, a reply draft).

**2. Data flow.**
- **Storage:**
  - `marketing_inquiries` (023): `received_at`, `phone` (digits), `source`, `ad_attribution`, `contact_method`, `follow_up`, `outcome`, `lost_reason`, `booking_id`, `is_returning`.
  - `marketing_inquiry_events` holds the timeline.
- **Computed in `lib/marketing.ts:368 toViews`, not stored:**
  - `effective_outcome`: a stored `lost` wins; else a booking with the same phone created on or after the inquiry's Dubai day start (or an explicit `booking_id`) → `booked`.
  - Last touch: one booking credits only the latest inquiry (`credited`).
  - `needs_follow_up` = a paid-channel source AND contact ≠ call AND no follow-up AND open AND older than 30 min (`marketing-types.ts:74-84`).
- **Returning check:** `checkPhone` (:475) matches the last 9 digits against completed reports and against non-cancelled bookings before today.
- **AI assistant:** `lib/booking-ai.ts` and `app/(app)/bookings/ai-actions.ts` store nothing (stateless Groq calls). The only persisted state is the per-user AI rate limit (014).

**3. Live status.**
- **Works live:** 023 applied; all CRUD in `app/(app)/marketing/actions.ts:99-238`.
- **Untested on the real DB:** `searchInquiries` reads ALL inquiries (`views(null, …)`, :423), which is fine at this volume.

**4. Backend needs.**
- **None required.**
- **Optional:** a trigram or tail-digits index if phone search grows: `create index on marketing_inquiries (right(phone, 9))`.

**5. Risks / decisions.**
- **Inquiries are not locked by Finalize** (`actions.ts:316-322`, by design). This is fine because inquiries don't feed P&L money.
- **Matching can count a lost booking as a conversion.** Matching uses bookings that are not cancelled and not `pending_payment`. Once First Paid Wins lands (Bookings section), make sure the new loser and expired states are excluded too (`readJobs` filter, :246).

## D6. Marketing: spend ledgers, agency fee, creative/other, attribution, CAC / ROAS / contribution, trends

**1. Screen.**
- Tabs: Daily inquiries / Google / TikTok / Meta / Overall summary / Spend.
- Each ad channel's bank-charge ledger (one line per bank debit), the Google agency fee (entered manually), creative / other and Shared costs.
- Per-channel KPIs and blended KPI blocks.
- 8 trend charts: spend, inquiries, customers, cars, conversion, CAC, ROAS, contribution.
- The Google "Weekly agency update" and "Cars inspected this week from Google Ads".

**2. Data flow.**
- **Spend storage:** every charge is a `marketing_spend` row `(channel google|tiktok|meta|shared, kind ads|agency_fee|creative|other, charge_date, amount_aed, reference)` (023 + 038).
  - The "bank-charge ledger" is just the `kind='ads'` rows of a channel.
  - The agency fee is `kind='agency_fee'` on google (the app restricts it: `marketing-types.ts:119-124` and `actions.ts:265-274`; the DB check does not).
- **Attribution of jobs** (`lib/marketing.ts:562 attribute`):
  - Channel = the booking's `customer_source` if it is an ad channel. An explicit non-ad source means no channel. With no source, the channel comes from the credited inquiry's source.
  - `paid` = the booking's `source_attribution`, else the inquiry's `ad_attribution`, else `channel==='google'`.
  - `returning` = an earlier inspection on the same phone, or the inquiry was flagged returning. Returning jobs are excluded.
- **Job revenue** (:141 `jobRevenue`, the same rule as P&L):
  - deposit job: `total_price` once the balance is paid; else `amount_paid/100` (fils); else `deposit_aed`;
  - paid online: `amount_paid/100`;
  - otherwise `total_price`.
- **Counted** (:127 `moneyIn`):
  - `inspection_date ≤ today`;
  - AND (`paid` | `manual` | `payment_method='invoice'`);
  - AND NOT (cash AND `cash_collected_at` is null).
- **Job costs** (`lib/marketing-costs.ts getJobCosts`):
  - fuel = the job's legs × each driver's rate, or 90 km × the assigned inspector's rate;
  - commission = the assigned inspector's `payroll_settings.commission_rate_aed` for that month (0 for a trainee);
  - card fee = 2.9% × card-paid amount;
  - field extras = AED 15.
- **Metrics** (`metricsFor`, :655-711), per channel:
  - `leads` = inquiries not returning. `paidLeads` = social channels: `ad_attribution='paid'` only; Google: all leads.
  - `customers` = distinct phones among the channel's counted, new-customer jobs. `paidCustomers` = the same among `paid` jobs.
  - **Conversion** = customers ÷ leads.
  - **CPL** = adSpend ÷ paidLeads (null if adSpend = 0).
  - **CAC** = adSpend ÷ paidCustomers (null if adSpend = 0). It excludes the agency fee.
  - **ROAS** = adRevenue (revenue of paid jobs) ÷ adSpend.
  - **ROAS incl. agency** = adRevenue ÷ (adSpend + agencyFee).
  - **AOV** = revenue ÷ cars, where cars = jobs.length (one booking = one car).
  - **Inspection cost** = fuel + commission + card fees.
  - **Contribution** = revenue − (ads + agency_fee + creative + other) − inspectionCost − fieldExtras. It is null with no jobs and no spend.
  - **Contribution per car** = contribution ÷ cars.
- **Blended "all"** (:772-783):
  - every channel plus Shared costs;
  - `paidInquiries`, `paidCustomers` and `adRevenue` are the sums of the channels;
  - `cac = adSpend ÷ Σ paidCustomers`; `roas = Σ adRevenue ÷ adSpend`.
  - P&L "blended CAC" = `all.cac` (lib/pnl.ts:500).
- **Trends** (:787-806): the 8 metrics above, per channel, per month of the year. Spend = ads only. Future months are null.
- **Weekly agency update** (`getWeeklyAgencyStats`, :841): the Mon–Sun leads for the channel and what they became (credited booked inquiries; revenue only when counted).
- **Google week ledger** (`getGoogleWeekLedger`, :907): bookings with source google, status `report_sent`, inspection in that week, attribution not organic or unsure, money in, and a new phone.

**3. Live status.**
- **Works live:** 023 and 038 applied. `addSpendCharge` live is at `actions.ts:284-291`; it maps a 23514 violation to "apply 038".
- **Gap:** `deleteSpendCharge` checks the finalize lock only in demo (`actions.ts:299-303`); the live delete at :306-308 has no check.

**4. Backend needs.**
- **Required:** a month-lock trigger on `marketing_spend` (D7).
- **Optional:** a DB check `kind <> 'agency_fee' or channel = 'google'`. It mirrors the app rule. First check that no live tiktok or meta agency rows exist: P&L still has `tiktokAgency` and `metaAgency` lines (lib/pnl.ts:72-82).
- **Index:** `bookings (customer_source, booking_status, inspection_date)` for the Google ledger; verify it exists.
- **Later (P3 in BACKEND_ROLLOUT_PLAN):** bank or ads spend imports.

**5. Risks / decisions.**
- **Different readers count different things.** Marketing counts cars per booking; Home and P&L count same-car report groups. Marketing "customers" are new paid customers; Home "Customers" are distinct report phones.
- **"agency" carries all non-ad spend.** P&L's `marketingAgency` and `MarketingSnapshot.agency` both mean "everything not `ads`": agency fee + creative + other (lib/pnl.ts:419; marketing.ts:329). The labels say "agency". Rename to `nonAds` or split the snapshot fields.
- **Full table read every call:** `readJobs(null)` reads ALL non-cancelled bookings on every overview. It is cached per request but grows linearly. Acceptable now; add a date floor later.

## D7. Finalize month (OWNED HERE): `month_close` design + every snapshot reader

**1. Screen.**
- The CEO finalizes or reopens a month separately for Operating costs, Marketing and Cash.
- A finalized month's inputs are read-only.
- P&L shows "Draft / Finalized" per area and "Figures frozen <date>" (`components/pnl/Breakdown.tsx:35-41`, 101-120).
- Finalizing ticks the month's Home task; reopening un-ticks it.

**2. Data flow today (demo).**
- **State:** `lib/month-close.ts` keeps a Map of `area:month` → `{finalizedAt, finalizedBy, snapshot}`.
- **Writers** (check CEO → capture snapshot → `setMonthClose` → `syncCloseTasks`):
  - `app/(app)/operating-costs/actions.ts:339 setCostsMonthFinalized` (snapshot = `captureCostsSnapshot`, lib/operating-costs.ts:668: `{totals, days[] (each inspector-day with full legs), fuelSpend[]}`);
  - `app/(app)/marketing/actions.ts:323 setMarketingMonthClose` (snapshot = `captureMarketingSnapshot`, lib/marketing.ts:321: `{charges[], ads, agency (= total − ads), total}`);
  - `app/(app)/cash/actions.ts:237 setCashMonthClose` (requires `finalizeBlocker` = nothing outstanding; snapshot `{collected, received, shouldHave, jobs, people[]}`).
  - A second finalize keeps the first snapshot (month-close.ts:131). Reopen deletes the close and its snapshot (:132).
- **Readers that swap in snapshots:**
  - Costs: `lib/operating-costs.ts:374` `getCloseSnapshots('costs')`, then:
    - `freezeDays` (:134) replaces the finalized months' inspector-days (fuel, km, per-person rows);
    - `frozenTotals` (:147) replaces each fully covered finalized month's totals and byCategory;
    - the Alaan `spend` comes from `snapshot.fuelSpend` (:525-531);
    - these feed `getOperatingCostTotals`, `getOperatingCostsByMonth` → P&L, Home and Costs.
  - Marketing: `lib/marketing.ts:311 readSpend` replaces a finalized month's charges with the snapshot's. This feeds `getSpend` → P&L marketing lines, Home, Spend tab, channel pages and the overview.
  - Cash: the snapshot is written but **no reader uses it**. The Cash page reads the live `getCashBook` and only `getMonthClose('cash')` for status (`app/(app)/cash/page.tsx:32`).
- **Lock readers:**
  - `isFinalized` in every write action (listed in D4 and D6; cash at `cash/actions.ts:48,97,200,216,223`);
  - `getFinalizedCostMonths` (:676), which makes one `isFinalized` call per month since the first;
  - `monthCloseStatus` (P&L);
  - `components/marketing/MonthClose.tsx:16,49`.

**3. Live status: DEMO-ONLY** (re-verified 2026-11-02, same lines).
- `MONTH_CLOSE_AVAILABLE = IS_DEMO` (:86).
- `getMonthClose` returns null live (:89); `getCloseSnapshots` returns an empty map (:110); `setMonthClose` refuses: "Finalizing a month isn't available yet." (:127).
- Live, every month is Draft and nothing is frozen.
- `syncCloseTasks` is a no-op live (lib/tasks.ts:202; `:203` on 2026-11-02).
- **Inconsistency:** `finalizedBy` receives `session.id` from costs but `full_name` from marketing and cash.

**4. Backend needs.** Migration `046_month_close.sql` (additive):
```sql
create table public.month_close (
  area          text not null check (area in ('costs','marketing','cash')),
  month         date not null check (extract(day from month) = 1),      -- YYYY-MM-01
  finalized_at  timestamptz not null default now(),
  finalized_by  uuid not null references public.inspector_profiles(id),
  schema_version smallint not null default 1,
  snapshot      jsonb,             -- null = closed without figures (readers stay live)
  primary key (area, month)
);
-- CEO-only sensitive part (Alaan per inspector) kept out of the shared snapshot:
create table public.month_close_private (
  area text not null, month date not null, snapshot jsonb not null,
  primary key (area, month), foreign key (area, month) references public.month_close on delete cascade);
-- audit: reopen must not destroy history
create table public.month_close_events (
  id uuid primary key default gen_random_uuid(), area text not null, month date not null,
  action text not null check (action in ('finalize','reopen')), by uuid, at timestamptz not null default now(),
  snapshot jsonb);
alter table public.month_close enable row level security;  -- + the other two
create policy month_close_admin_read on public.month_close for select to authenticated using ((select public.is_admin()));
create policy month_close_private_ceo on public.month_close_private for select to authenticated using ((select public.is_ceo()));
create policy month_close_events_ceo on public.month_close_events for select to authenticated using ((select public.is_ceo()));
-- no insert/update/delete policies: writes only through RPCs
revoke all on public.month_close, public.month_close_private, public.month_close_events from anon;
```
- **RPCs** (security definer, `set search_path = public`, all check `is_ceo()`):
  - `finalize_month(p_area text, p_month date)`:
    - inserts the row with `snapshot null` and `on conflict do nothing` (keeps the first close);
    - logs the event;
    - returns whether it was new. Inserting the row FIRST engages the DB locks, so no edit can slip in between the capture and the save.
  - `save_month_snapshot(p_area, p_month, p_snapshot jsonb, p_private jsonb, p_version smallint)`: sets the snapshot only when it is still null.
  - `reopen_month(p_area, p_month)`: copies the row to `month_close_events` (action reopen, with the snapshot), then deletes it (the cascade removes the private part).
  - Server flow: `finalize_month` → `capture*Snapshot` → `save_month_snapshot`. If the capture fails, the month stays locked with a null snapshot, which readers already treat as live (month-close.ts:77).
- **Lock helper:** `month_is_closed(p_area text, p_day date) returns boolean` (stable, security definer).
- **Triggers** (BEFORE INSERT / UPDATE / DELETE; raise `MONTH_FINALIZED` → the app maps it to "<Month> is finalized — reopen it first."):
  - `operating_costs` (area costs):
    - a one-off checks the month of `cost_date`;
    - a monthly checks every month from `cost_date` to `least(coalesce(ends_on, today), today)`;
    - check both OLD and NEW on update; for stop, only the months being removed (mirror `chargedMonths`, actions.ts:55).
  - `fuel_card_spend` (costs, `month`).
  - `inspector_cars` (costs, current Dubai month). Optional with car-rate history: lock a rate row whose `effective_from` falls in a closed month.
  - `marketing_spend` (marketing, `charge_date`).
  - Cash fields on bookings (`cash_collected_at`, receipts): defined in the Cash section, using the same helper.
  - `travel_legs` (costs, `work_date`): DECISION. Costs and P&L are snapshot-protected anyway, but Payroll recomputes live (see risks). Either lock legs in a finalized costs month, or accept that Payroll recovery can still move.
  - Triggers also fire for the service role. Allow a deliberate repair bypass via `current_setting('app.allow_closed_write', true) = 'on'`.
- **Code switches:**
  - `lib/month-close.ts`: a live branch for `getMonthClose`, `monthCloseStatus` (one query for 3 areas) and `setMonthClose` (the RPC sequence).
    - `getCloseSnapshots(area, fromYm?, toYm?)`: select `month, snapshot` in range. Today it reads ALL closes of an area on every P&L, Home and Costs request; that grows by ~12 rows of ~100–300 KB per year.
    - `MONTH_CLOSE_AVAILABLE` → a flag (`NEXT_PUBLIC_MONTH_CLOSE_LIVE`).
  - `getFinalizedCostMonths`: a single `select month from month_close where area='costs' and month between …`.
  - Costs snapshot: move `fuelSpend` into `month_close_private`. Readers: a CEO merges the private part; a manager doesn't need it, since `getOperatingCostsPage` only reads Alaan when `opts.alaan` (CEO).
  - Alternatively drop `fuelSpend` from the snapshot entirely: the `fuel_card_spend` lock trigger makes the live rows equal to the frozen ones.
  - Trim `days[].legs` in the snapshot to `{seq, leg_type, from_label, to_label, distance_km, booking_id}`. That keeps the daily breakdown readable and drops coordinates, which cuts size.
  - Move every `lockError` / `lockedError` check BEFORE the IS_DEMO branch (D4, D6). The trigger is the backstop.
  - `finalized_by` = `session.id` everywhere; the UI shows the name via a join.
  - Cash readers: decide whether the Cash page for a finalized month shows the snapshot (today it doesn't). See the Cash section.
- **Tasks auto-tick:** needs the `tasks` table (Home tasks section).
  - Columns needed for close sync: `closes text check (closes in ('costs','marketing','cash'))`, `close_ticked text[]`, `reopened jsonb`.
  - `syncCloseTasks` (lib/tasks.ts:195-224) logic must run in the same server action after the RPC. Better: inside the RPC, so a crash can't leave the task out of sync.

**5. Risks / decisions.**
- **Only part of the P&L freezes.** Revenue and Payroll are NOT frozen. A finalized month's P&L still moves when:
  - a late payment, a deposit balance or an Alpha invoice rate arrives (revenue);
  - pay settings, adjustments, meals or late reports change commission (payroll; `getPayrollPartsByMonth` is live).
  - Decide: add `revenue` and `payroll` close areas (or a single "P&L close"), or label the badge "Costs & marketing frozen".
- **Payroll and Costs can disagree on a finalized month.** Payroll's fuel credit and recovery ignore the costs snapshot (lib/payroll.ts has no snapshot read). After finalize, a leg or rate edit changes Payroll recovery while Costs and P&L stay frozen.
- **Snapshot schema drift.** `CostsSnapshot` and `MarketingSnapshot` are TS types, so a later field rename silently breaks old jsonb. Use `schema_version`, plus tolerant readers (with defaults), plus a one-off upgrade script when the shape changes. Never "fall back to live" on a parse error: show the frozen totals with a warning.
- **Reopen deletes the frozen figures.** With `month_close_events` they are kept for audit; re-finalize captures fresh.
- **Month edges.** Monthly costs land on their day (clamped) and only count once the day ≤ Dubai today (`occurrences`). Finalizing the CURRENT month is allowed (actions.ts:343 refuses only future months). The snapshot then holds partial monthly costs, and the remaining days' charges are lost. Recommend: refuse to finalize the current month, or warn.
- **No backfill.** Every existing month starts as Draft. Recommend: finalize past months only after a reconciliation pass on staging.

## D8. Home (CEO): Customers & inspections, Financial performance, Per-inspection economics, Customer lifetime value

**1. Screen.**
- Grouped tiles with the period delta and sparks.
- Revenue and Net profit charts that follow the period.
- A cars-inspected chart, "Where customers found Crescent", the package mix and quick actions.
- The Tasks panel (demo only).

**2. Data flow** (`app/(app)/dashboard/page.tsx:36-44`): `getHomeOverview(p)` + `getHomeMoney(p)` + `getHomeMoney(all time)` → `withHomeMoney` → `withLifetimeMoney`.
- **Cars inspected** (`lib/overview.ts:409 toInspections`): completed reports, excluding `report_role='training'` (:357-390); same-car groups (VIN, else plate, within 2 days); dated by the group's first report.
- **Customers** (`distinctCustomers`): distinct `customerOf` per car. All cars of a B2B account are one customer (`alpha`, `cashandcars`; `lib/overview.ts:401-402` on 2026-11-02); else the phone's last 9 digits; else the lowercased name; else the report on its own (:397-403).
- **Average cars / customer** = cars ÷ customers (OwnerHome).
- **Revenue, Net profit, Margin:** `getHomeMoney` (lib/pnl.ts:619) = exactly P&L `toLines` over the same readers. Margin = net ÷ revenue × 100.
  - Month view, daily bars: revenue by inspection day; costs spread evenly over the elapsed days (:662-671).
- **Per-inspection economics** (`withHomeMoney`, lib/pnl.ts:708-724), all ÷ `pricedJobs` (paid jobs in P&L revenue):
  - AOV = revenue ÷ paid jobs;
  - total cost = (marketing + payroll + running) ÷ paid jobs;
  - profit = net ÷ paid jobs.
- **Lifetime value** (`lib/overview.ts:185 lifetimeValue`), all time:
  - Revenue LTV = (all-time revenue ÷ all-time paid jobs) × (all-time cars ÷ all-time customers);
  - Net profit LTV = (all-time net ÷ paid jobs) × cars per customer.
- **Where customers found Crescent** (`sourceCounts`, :467): bookings by `customer_source` with inspection_date in the period and ≤ today, excluding cancelled and pending_payment, and skipping B2B-sourced bookings, PLUS every B2B job under its account (Alpha, Cash & Cars; `:499, 503-506`). It does NOT check payment.
- **Package mix:** cars by package (Cash & Cars brand → cashandcars; Alpha brand → alpha; any non-standard → premium; `:423-428`).

**3. Live status.**
- **Works live:** all reads (reports, bookings, alpha, costs, marketing, payroll).
- **Tasks are hidden live:** `getCeoTasks` returns null outside demo (lib/tasks.ts:177); OwnerHome:318.

**4. Backend needs.**
- None for the tiles.
- The tasks table (Home tasks section).
- **Indexes:** `inspection_reports (status, inspection_date)` and `bookings (inspection_date)`. Verify they exist: Home reads ALL completed reports every request (`loadCompletedReports` is cached per request only).

**5. Risks / decisions.**
- **Sources vs P&L sources.** "Where customers found Crescent" counts unpaid bookings; P&L sources count paid jobs (EXPANSION_PLAN:450, BACKEND_ROLLOUT_PLAN:108). Recommend that Home reuse P&L's `sources`.
- **Denominators.** Per-inspection uses paid jobs; the spec (EXPANSION_PLAN "Metric definitions") says cars inspected; Costs uses cars inspected.
- **Customers rely on phone or name.** Most legacy reports lack both (EXPANSION_PLAN data table), so legacy customers fall back to "report on its own" and LTV skews low. Decide whether to show LTV from go-live only.

## D9. P&L

**1. Screen.**
- A plain statement: revenue by source → less marketing (per channel × ads or agency) → less payroll (base, commission, adjustments, meals) → less operating (fuel + each category) → net profit and margin.
- Hero and per-inspection tiles, the revenue mix, a waterfall, month-by-month, and a what-if forecast.
- Draft or Finalized badges, "Figures frozen".
- An export (`app/(app)/pnl/export/route.ts`).

**2. Data flow** (`lib/pnl.ts:475 getPnl`).
- **Revenue** (`readRevenueJobs`, :336), by inspection date in Asia/Dubai, never after today:
  - **Bookings** (`bookingCounts`, :292):
    - not cancelled or pending_payment;
    - paid / manual / `payment_method='invoice'`;
    - not uncollected cash;
    - not tied to a B2B report, and `customer_source` not B2B (`isB2B`: `'alpha'` or `'cashandcars'`, `lib/pnl.ts:305-307` on 2026-11-02).
    - Amount (`bookingAmount`, :313): a deposit job is its deposit until the balance is paid, then `total_price`; paid online is `amount_paid/100`; otherwise `total_price`.
  - **B2B jobs** (`lib/alpha.ts getB2BJobs`, since 2026-10-31): one per same-car group of completed `report_brand` = account reports (Alpha and Cash & Cars), at its invoice's `rate_aed`, else that account's rate (`B2B_ACCOUNTS[account].rate`, 399 each; `lib/pnl.ts:357-362`). This is accrual: counted at inspection, not when paid. Batch rates come from both accounts' overviews (`:348`).
  - **Customer invoices (039)** on reports WITHOUT a booking: at the invoiced amount, regardless of whether the invoice is paid (:356-362).
  - **By source** (`bookingSource`, :323; `:327-332` on 2026-11-02): `customer_source='cashandcars'` → Cash & Cars; else `invoice` OR `alpha` → Alpha; google, tiktok or meta → that channel; else Other. **Mix:** premium (premium or comprehensive), standard, alpha, cashandcars, other.
- **Marketing** (`sumSpend`, :415): `ads` vs everything else (labelled "agency"), split into the `MARKETING_PARTS` (:72-82).
- **Payroll** = `getPayrollPartsByMonth`: base + commission + adjustments + meals.
  - The current month's base is pro-rated by day (lib/payroll.ts:845-852).
  - Null before any pay settings, which shows "excl. payroll".
- **Operating** = `getOperatingCostTotals`: fuel allowance + categories (frozen months from the snapshot).
- **Lines** (`toLines`, :368): `totalCosts = marketing + operating + (payroll ?? 0)`; `netProfit = revenue − totalCosts`; `margin = net ÷ revenue`. All round2.
- **Per paid job** (:520-558): price, cost, kept, marketing, payroll, fuel, vehicleTools, overhead, each ÷ `pricedJobs`.
- **Side figures:** `cashToCollect` (lib/cash `toCollect`, all time); `blendedCac` (Marketing).
- **Forecast seed** (:458):
  - base = the last complete month;
  - inspections = paid jobs (else cars);
  - AOV = revenue ÷ n;
  - fuel per inspection = fuel ÷ n;
  - payroll basis = fixed salaries + n × average commission (`getPayrollForecastBasis`);
  - fallbacks 60 / 325 / 32 / 600.
- **Monthly** (`getPnlMonthly`, :576): the same per month; cars from the Home months.

**3. Live status.**
- **Works live** for every read.
- **Draft or Finalized** is always Draft live (D7).
- `safe()` wraps cash and CAC only. Core reads throw to the error boundary instead of showing AED 0 (good).

**4. Backend needs.**
- None beyond D3 and D7, plus 050 for Cash & Cars rows to exist at all (D10a).
- The upstream Bookings and Cash sections must keep these fields' meaning, or this code must change with them:
  - `payment_status`, `payment_method`, `cash_collected_at`, `amount_paid` (fils), `deposit_aed`, `balance_paid_at`, `booking_status` exclusions.

**5. Risks / decisions.**
- **First Paid Wins.** If the Bookings section adds new statuses (expired or lost pending payments, refunded duplicates), `bookingCounts`, `moneyIn` (marketing.ts:127) and `sourceCounts` (overview.ts:491) must exclude them. Refunded duplicate payments must NEVER count twice.
- **Cash direct to CEO.** Revenue recognises cash at `cash_collected_at` (the inspector collected it), not when the CEO received it. Confirm this stays the rule when custody changes (Cash section).
- **Invoice-paid bookings are all labelled "Alpha"** (`bookingSource`), including 039 customer invoices on bookings. Fix: Alpha only when `customer_source='alpha'` or the report brand is Alpha. (Still true 2026-11-02: only `'cashandcars'` was carved out ahead of the invoice rule, `lib/pnl.ts:328-329`.)
- **Customer invoices count before payment.** They count unpaid, while bookings count only when paid. Decide.
- **Alpha revenue is accrual.** Alpha paid status and aging never touch P&L.
- **Rounding.** Totals are round2; the per-job figures are round2 of the totals ÷ n. Tiles show whole dirhams (EXPANSION_PLAN 10-22), so the statement and the tiles can differ by AED 1 in display only.

## D10. Alpha invoicing

**1. Screen.**
- B2B invoicing for Alpha Worldwide (and, since 2026-10-31, Cash & Cars on its own tab: D10a), on billing cycles (an invoice on the 1st covers the 15th to the end of the previous month; one on the 15th covers the 1st to the 14th).
- Draft → Sent → Paid with a paid date; delete drafts.
- Receivables aging and the uninvoiced, overdue jobs.
- A single "customer invoice" for one non-Alpha report (039).

**2. Data flow.**
- **Storage:** `alpha_invoices (invoice_number, customer_name, kind alpha|customer (code also writes cashandcars, needs 050), customer_phone, period_from/to, issued_on, status, rate_aed, total_aed, paid_at)` + `alpha_invoice_items (invoice_id, report_id UNIQUE, amount_aed)`.
- **Atomic RPCs:** `create_alpha_invoice` (027) and `create_customer_invoice` (039:45-117).
- **Jobs:** completed Alpha-brand reports, same-car grouped; one billable report per group.
- **Overview** (`lib/alpha.ts:342`; `getAlphaOverview(account)` at `:366` on 2026-11-02):
  - outstanding = Σ alpha invoices not paid;
  - paid = Σ paid;
  - billable all time = Σ invoiced items + uninvoiced × the account rate (399).
- **Aging** (`agingOf`, :323; `:347` on 2026-11-02): unpaid by days since `issued_on`, in buckets draft / 0–30 / 31–60 / 61–90 / 90+.
- **Revenue in P&L:** D9.

**3. Live status.**
- **Works live:**
  - 027 and 039 applied;
  - `app/(app)/alpha/actions.ts:98` rpc `create_alpha_invoice`, :200 rpc `create_customer_invoice`, :238 status update, :273 paid date, :295 delete draft. (2026-11-02: the RPCs are at `:106` and `:208`. Alpha batches still work live, and the call is unchanged apart from the account argument the action now takes.)

**4. Backend needs.**
- None required.
- **Optional:** `due_on date` or payment terms. Aging currently uses `issued_on` (alpha.ts:319-321).

**5. Risks / decisions.**
- **Alpha price** is assumed AED 399 (open question 4 in EXPANSION_PLAN).
- **Alpha is not a Finalize area,** so an invoice rate set after month end moves a "finalized" month's revenue (D7). The same applies to Cash & Cars.

## D10a. Cash & Cars, the second B2B account (added 2026-11-02)

**1. Screen.** Business → "B2B accounts" (`/alpha`; renamed in the menu) has a tab per account (`?account=cashandcars`). Each tab has the same layout and shows its own uninvoiced jobs, batches, aging and Generate dialog. Bookings: a "Cash & Cars (Premium)" job type sets source `'cashandcars'` and invoice billing (`FinishBooking.tsx:120,195-256`); it takes 120 min and is Khalid only. Reports: Cash & Cars brand (live since 2026-10-30, migration 041); no payment question for B2B, no source question, no customer Invoice button.

**2. Data flow.**
- **The account id ties it together** (`lib/b2b-accounts.ts:18-46`). It is the report brand, the invoice `kind`, the booking `customer_source` and the job type. `isB2B` / `parseAccount` / `B2B_ACCOUNTS` (rate 399 each; Cash & Cars' rate ASSUMED, `:37`).
- **Jobs:** completed `report_brand = account` reports, same-car grouped (`getAlphaJobs(account)`, `lib/alpha.ts:267`; `getB2BJobs()`, `:273`).
- **Invoices:** one `alpha_invoices` table and one invoice-number sequence (`nextInvoiceNumber(allInvoiceRows)`, `:411`). A batch's account is `accountOfInvoice` (`:129`; a missing kind or `'alpha'` = Alpha). The tab keeps its own account's batches plus all customer invoices (`:371`).
- **Write:** `createAlphaInvoice({account, …})` (`app/(app)/alpha/actions.ts:43-130`). It re-checks the open jobs of that account (`:70`). Live, it **refuses** any non-Alpha account (`:51`), and the RPC call passes no kind (`:106-116`).
- **Revenue:** each B2B job counts at its invoice `rate_aed`, else the account rate (`lib/pnl.ts:357-362`). Bookings with a B2B `customer_source`, or tied to a B2B report, are skipped so the job counts once (`:305-307`). Cash & Cars has its own `SourceKey` / `MixKey` (`:53,64,328,335`). Home: each account is one customer (`lib/overview.ts:401-402`), has its own package and source bars (`:423-428, 499, 503-506`), and the B2B part of the car chart covers both accounts (`:524,538`).
- **Elsewhere:** Reports CSV package "Cash & Cars" and "B2B account" column; payroll label `lib/payroll.ts:412`; payslip fallback `payslip/[staffId]/page.tsx:58`; tasks "Bill Cash & Cars" (§B4).

**3. Live status.**
- **Reads work today.** No new column is needed, and the live app has been creating Cash & Cars reports since 2026-10-30. Once v591 is live, they show as uninvoiced (and, after a cycle, overdue) Cash & Cars jobs, and they count in P&L/Home at AED 399 from their inspection date. How many exist is unknown: **verify on staging/live read-only** with `select count(*), min(inspection_date) from inspection_reports where report_brand='cashandcars'`.
- **Writes refuse or fail:** batch invoice (app refusal + 039 kind check + 027 brand check), bookings and walk-ins (024 source check), SQL duration (`booking_minutes` = 90).

**4. Backend needs: migration `050_b2b_cash_and_cars.sql`** (additive, re-runnable, one transaction):
```sql
-- (1) invoice kind (039:27 added it inside a DO block)
alter table public.alpha_invoices drop constraint if exists alpha_invoices_kind_check;
alter table public.alpha_invoices add constraint alpha_invoices_kind_check
  check (kind in ('alpha', 'cashandcars', 'customer'));
-- (2) booking source (024:17-18 inline check; default name — VERIFY ON STAGING:
--     select conname, pg_get_constraintdef(oid) from pg_constraint
--      where conrelid = 'public.bookings'::regclass and pg_get_constraintdef(oid) like '%customer_source%';
--     if the live list differs from 024, keep the live list and add 'cashandcars')
alter table public.bookings drop constraint if exists bookings_customer_source_check;
alter table public.bookings add constraint bookings_customer_source_check
  check (customer_source in ('google','tiktok','meta','referral','alpha','cashandcars','direct','other'));
-- (3) on-site duration: same signature, grants kept by create or replace
create or replace function public.booking_minutes(p_source text) returns integer
  language sql immutable as $$ select case when p_source in ('alpha','cashandcars') then 120 else 90 end; $$;
-- (4) batch invoice takes the account
drop function if exists public.create_alpha_invoice(text, text, date, date, date, text, text, numeric, uuid[]);
create or replace function public.create_alpha_invoice(
  p_invoice_number text, p_customer_name text, p_period_from date, p_period_to date, p_issued_on date,
  p_status text, p_description text, p_rate numeric, p_report_ids uuid[], p_kind text default 'alpha')
returns uuid language plpgsql volatile security definer set search_path = public as $$
  -- body = 027:79-124, plus: if p_kind not in ('alpha','cashandcars') then raise exception 'INVALID_KIND';
  -- valid-report check uses report_brand = p_kind; insert writes kind = p_kind;
  -- customer_name default = case p_kind when 'cashandcars' then 'Cash and Cars Auctions LLC' else 'Alpha Worldwide' end
$$;
revoke all on function public.create_alpha_invoice(text, text, date, date, date, text, text, numeric, uuid[], text) from public, anon;
grant execute on function public.create_alpha_invoice(text, text, date, date, date, text, text, numeric, uuid[], text) to authenticated, service_role;
-- (5) customer invoices never bill B2B work: same signature (039:42-117); change only the report check to
--     coalesce(v_report.report_brand,'crescent') in ('alpha','cashandcars'), optionally plus
--     exists (select 1 from bookings b where b.report_id = p_report_id and b.booking_status <> 'cancelled'
--             and b.customer_source in ('alpha','cashandcars'))  → INVALID_REPORT
notify pgrst, 'reload schema';
```
- **Why drop and recreate `create_alpha_invoice`.** `create or replace` with an extra parameter would add an overload. A PostgREST call with the 9 named arguments would then match both (the 10-arg one through its default), and PostgREST refuses ambiguous candidates. Dropping the 9-arg version in the same transaction leaves one function. The current v591 live call (9 named args, `alpha/actions.ts:106-116`) then resolves to it with `p_kind='alpha'`: same behaviour as today. Alternative with the cleanest rollback: leave 027 untouched and add `create_b2b_invoice(…, p_kind)`; the app calls that instead.
- **Backfill: none.** Existing invoices are all `alpha`/`customer`, so the new check validates instantly. No booking carries `'cashandcars'` (the old check forbade it). Cash & Cars reports need nothing: their brand is already set. **Verify on staging** that no live booking points (`report_id`) at a Cash & Cars report. If one does, P&L already skips it through `alphaReports`, but decide whether to set its `customer_source='cashandcars'` (owner sign-off; dry-run SELECT first).
- **Safe for the deployed app and website.** `04079c2` calls none of these objects (`git grep`: no `create_alpha_invoice`, `create_customer_invoice`, `alpha_invoices`, `customer_source`, `booking_minutes`). Widening a check never rejects an existing row. `booking_minutes` changes only for rows with source `'cashandcars'`, and none exist until v591 writes them. The website reads that duration through `booking_slot_availability` and needs no change (G-B10).
- **Code switches (with Phase 4):** `createAlphaInvoice` passes `p_kind: account.id`, drops the `:51` refusal, and makes the `INVALID_REPORTS` message (`:123`) say "<account> inspections". Nothing else: the reads are already account-aware.

**5. Risks / decisions.**
- **Rate.** Cash & Cars is assumed AED 399 (`lib/b2b-accounts.ts:37`). Uninvoiced jobs and P&L use it until the first invoice sets `rate_aed` (G-R14).
- **Back-dated revenue and "overdue".** The live Cash & Cars reports created since 2026-10-30 appear at once as revenue and as overdue uninvoiced jobs. Decide from which date they are billable (G-R16).
- **Aging mixes in customer invoices.** `aging: agingOf(invoiceRows)` (`lib/alpha.ts:413`) includes every customer invoice on both account tabs, so the same customer receivable shows on both. This is a code fix, not a backend one: filter `accountOfInvoice(i) === account`.
- **Khalid-only is app-only** for both accounts (G-B11).
- **Rollback:** recreate the 027 9-arg `create_alpha_invoice` from the captured def after dropping the 10-arg one. Restore the 039 `create_customer_invoice` body and the 032 `booking_minutes`. Put the narrower checks back only if no `'cashandcars'` rows exist; otherwise leave them widened (never delete data).

---

## Headline figures sourced here

| Figure | Single source (file:fn) | Screens showing it |
|---|---|---|
| Revenue | lib/pnl.ts `readRevenueJobs` + `toLines` (via `getPnl`, `getHomeMoney`, `getPnlMonthly`) | P&L statement, hero, monthly and export; Home Revenue tile, chart and spark; Home LTV. Marketing channel "revenue" is a DIFFERENT subset (`jobRevenue` / `moneyIn` on attributed new-customer jobs; same per-job rule) |
| Cars inspected | lib/overview.ts `toInspections` / `countCarsInspected` (Costs uses an equivalent `carsIn`, lib/operating-costs.ts:333) | Home tile and chart; P&L cars and monthly; Costs "per inspection" tiles and month bars. Marketing "cars" = attributed bookings (different rule) |
| Customers | lib/overview.ts `distinctCustomers` / `customerOf` | Home Customers, avg cars per customer, LTV. Marketing "customers" = new paid-customer phones per channel (`metricsFor`). Home "Where customers found" = booking counts (`sourceCounts`) |
| Ad spend | `marketing_spend kind='ads'` via lib/marketing.ts `readSpend` (snapshot-aware) | Marketing channel ledgers, Overall, trends; P&L `marketingAds` and the *Ads parts; Home cost |
| Agency fee | `marketing_spend kind='agency_fee'` (Google) | Marketing Spend tab, Google channel (ROAS incl. agency, contribution); P&L "Google · agency fee" (inside `marketingAgency`, together with creative / other) |
| Creative / other / shared | `marketing_spend kind creative|other` | Marketing Spend and Overall (`otherCosts`, `sharedCosts`); P&L "Other marketing" or tiktok/meta "agency / content" |
| Payroll cost | lib/payroll.ts `getPayrollPartsByMonth` (gross + meals; current month's base pro-rated) | P&L payroll line, parts and per car; Home per-inspection payroll and net profit. Payroll page net payable is a different figure (after recovery) |
| Fuel | lib/fuel.ts `fuelDays` → lib/operating-costs.ts `fuelIn` (snapshot-aware) | Costs fuel cards and tiles; P&L "Company fuel"; Home running cost; Payroll fuel credit (live, NOT snapshot-aware). Marketing job fuel = per-job legs via `getJobCosts` |
| Recover from salary | lib/payroll.ts:520 (Costs mirrors it at operating-costs.ts:551) | Payroll, My salary, Costs fuel cards (CEO only) |
| Operating costs | lib/operating-costs.ts `getOperatingCostTotals` / `ByMonth` (`totalsOf` + `frozenTotals`) | Costs tiles, donut and bars; P&L operating group and `operatingParts` (incl. Salik and Parking); Home running cost |
| Net profit / margin | lib/pnl.ts `toLines` | P&L, Home tile, chart and spark, Home LTV profit |
| Per-inspection economics | lib/pnl.ts `getPnl.perCar` / `withHomeMoney.perCar` (÷ paid jobs) | P&L per-car tiles, Home Per-inspection group. Costs `perInspection` / `fuelPerInspection` use ÷ cars inspected instead (conflict) |
| CAC / CPL / ROAS / Contribution | lib/marketing.ts `metricsFor` (+ blended at :772-783) | Marketing channels, Overall, 8 trends; P&L `blendedCac` |
| CLV | lib/overview.ts `lifetimeValue` (+ `withLifetimeMoney`) | Home "Customer lifetime value" |
| B2B outstanding / aging (per account) | lib/alpha.ts `getAlphaOverview(account)` / `agingOf` (batches split by `accountOfInvoice`) | B2B accounts page, one tab per account (Alpha, Cash & Cars) |
| Cash to collect (side) | lib/cash.ts `getCashData().toCollect` | P&L side figure (Cash section owns it) |

## Phase dependencies

1. **D3 Salik and parking (044):** independent and low risk. Ship first behind its own action flag. Rollback: stop writing. The category widening is additive; leave it.
2. **D4 recurring-bill `bill_key`:** independent. Run the duplicate check before the unique index.
3. **D7 month_close (046) + lock triggers + RPCs:**
   - Depends on the decision about which areas freeze (revenue and payroll?) and on whether travel legs are locked.
   - Cash area: depends on the Cash section's live receipts (`finalizeBlocker` needs collected = received).
   - Task auto-tick: depends on the tasks table (Home tasks section).
   - Before enabling, the app-side lock checks must move ahead of the IS_DEMO branch (D4, D6).
   - Feature flag `NEXT_PUBLIC_MONTH_CLOSE_LIVE`. Rollback: flag off, so readers ignore closes. Drop the triggers if needed; the tables stay.
4. **D1 car-rate history (optional):** before or with D7, since otherwise rate edits move unfinalized history.
5. **D9 definition fixes:** do them only after the owner decides.
   - Home sources = paid; invoice ≠ Alpha; one per-inspection denominator; fuel = min(Alaan, allowance)?
   - Pure code; verify on staging that Home = P&L still holds.
6. **D10a Cash & Cars (050):** independent and low risk. It must be live before the v591 deploy, or Cash & Cars batches, bookings and walk-ins fail. Rollback per D10a.
7. **Upstream:**
   - Bookings: First Paid Wins statuses must be excluded in `bookingCounts`, `moneyIn` and `sourceCounts` before that section goes live.
   - Cash: `cash_collected_at` semantics.
   - Payroll: snapshot or freeze of the fuel credit.

**Verification on staging:**
- Record P&L, Costs and Marketing figures for 3 past months before and after each migration (they must be identical).
- Finalize Sept as CEO, then confirm each of these is refused with "September 2026 is finalized" (the trigger message):
  - a REST insert into `operating_costs`, `marketing_spend` or `fuel_card_spend` for Sept, as Admin;
  - the same as CEO, through the app.
- Edit a Sept travel leg and a car rate: Costs and P&L Sept stay unchanged (and note Payroll moves unless that is fixed).
- As Admin, select from `month_close_private`: 0 rows.
- Reopen: the figures go live again, and a `month_close_events` row holds the old snapshot.
- Salik as Admin, then the inspector's My costs shows it, and P&L shows "Salik / tolls".

## Open questions

1. P&L fuel line: the allowance (today), or min(Alaan, allowance) when Alaan is entered? Today the cost is overstated when inspectors spend less than the allowance.
2. Should Finalize freeze revenue and payroll too (a full P&L close), or only Costs, Marketing and Cash? Should Payroll's fuel credit and recovery follow the frozen costs month?
3. May the CURRENT month be finalized (today it's allowed, and the snapshot misses later monthly charges)?
4. Do we want car-rate history, or is "finalize promptly" enough?
5. Should travel-leg edits be blocked in a finalized costs month?
6. Marketing contribution: a flat AED 15 per car field extras, or the actual Salik and parking once entered?
7. Per-inspection denominator: paid jobs (P&L and Home today) or cars inspected (spec, Costs page)?
8. Home "Where customers found Crescent": paid jobs (like P&L) or all bookings (today)?
9. Should invoice-paid customer bookings be labelled by their real source instead of "Alpha"? Should unpaid customer invoices count as revenue?
10. Should a recurring bill with both a monthly fixed row and a typed amount be counted twice (today: yes)?
11. Alpha rate: confirm AED 399. Add payment terms or a due date for aging?
12. Khalid (Admin) may enter Salik and parking and edit car rates. Confirm. Alaan stays CEO-only.
13. (2026-11-02) Cash & Cars rate per inspection: 399 is assumed. Same 1st/15th cycle and terms as Alpha? From which date are the Cash & Cars reports created live since 2026-10-30 billable?

---

# E. Cross-feature number map

There is one source of truth per figure. "Also shown as" lists every screen. **Conflict** marks a place where two screens compute something that looks the same but isn't. Each one needs either a decision (§G) or a label.

| Figure | Definition (as coded) | Single source of truth | Screens | Conflict / action |
|---|---|---|---|---|
| **Revenue** | Booking counted when it is not `cancelled`/`pending_payment`, `inspection_date ≤ Dubai today`, `payment_status ∈ {paid, manual}` or `payment_method='invoice'`, is not uncollected cash, and is not a B2B job (Alpha or Cash & Cars, by report or `customer_source`). Amount: deposit job = `deposit_aed` until `balance_paid_at`, then `total_price`; card = `amount_paid/100` if set, else `total_price`. Plus B2B jobs (2026-10-31: Alpha **and** Cash & Cars): one per same-car group of `report_brand` = account reports at invoice `rate_aed`, else the account rate (399 each; Cash & Cars assumed, G-R14), counted at inspection. Plus 039 customer invoices on reports **without** a booking, counted whether or not they are paid. | `lib/pnl.ts` `readRevenueJobs` → `bookingCounts`/`bookingAmount` (:292-321) → `toLines` | P&L statement, hero, monthly, export; Home Revenue tile, chart, spark; Home LTV | Marketing has its **own copy** of the rule (`lib/marketing.ts:127 moneyIn`, `:141 jobRevenue`). Extract one shared `countsAsRevenue(b)` / `revenueOf(b)` used by pnl, marketing and overview, so the copies can't drift once First Paid Wins adds states. Open question G-R6 covers unpaid customer invoices. |
| **Revenue by source** | `bookingSource`: `cashandcars` → "Cash & Cars"; else `invoice` or `alpha` → "Alpha"; google/tiktok/meta → that channel; otherwise Other. B2B jobs carry their account as source | `lib/pnl.ts:323` (`:327-332` on 2026-11-02) | P&L mix | **Conflict:** every invoice-paid booking is labelled Alpha, including 039 customer invoices. Fix: Alpha only when `customer_source='alpha'` or the report brand is Alpha. |
| **Where customers found Crescent** | Bookings by `customer_source`, not cancelled/pending, any payment state, B2B-sourced bookings skipped; plus every B2B job under its account (Alpha, Cash & Cars) | `lib/overview.ts:467 sourceCounts` | Home | **Conflict** with P&L sources (paid only). Recommend Home reuse P&L `sources`. |
| **Cars inspected** | Completed reports with an `inspection_date`, `report_role<>'training'`, same-car grouped (VIN ≥ 11, else plate ≥ 3, within ±2 days), dated by the group's first report | `lib/overview.ts:409 toInspections` (+ `lib/same-car.ts`); Costs uses an equivalent `carsIn` (`lib/operating-costs.ts:333`) | Home tile and chart; P&L cars and monthly; Costs per-inspection bars; Alpha billable jobs | Keep `carsIn` delegating to `toInspections`, so there is one function. Marketing "cars" = attributed bookings (a different thing; label it "jobs"). |
| **Cars led** (pay) | Same-car groups where the person is the primary: the earliest non-trainee author | `lib/payroll.ts monthLines` via `lib/fuel.ts:237 driverOf` | Payroll, payslip, My Salary | Payroll decides "trainee" from pay role only, not `report_role`. Add the `report_role='training'` exclusion (C P2). Label it "cars led". |
| **Paid jobs** (per-inspection denominator) | Jobs priced into P&L revenue (`pricedJobs`) | `lib/pnl.ts getPnl` | P&L and Home per-inspection tiles | **Conflict:** Costs divides by cars inspected (`lib/operating-costs.ts:637-638`). One denominator must win (G-R4). |
| **Customers** | Distinct `customerOf` per car: each B2B account (Alpha, Cash & Cars) = one customer; else phone (last 9 digits); else lowercased name; else the report itself | `lib/overview.ts distinctCustomers` | Home Customers, average cars per customer, LTV | Marketing "customers" = new paid-customer phones per channel (`metricsFor`). Different on purpose; label it "new customers". |
| **Ad spend** | `marketing_spend kind='ads'` (the bank-charge ledger rows), snapshot-aware | `lib/marketing.ts:311 readSpend` → `getSpend` | Marketing ledgers, Overall, trends; P&L `marketingAds` and the per-channel ads parts; Home cost | Freezes with the Marketing close. |
| **Agency fee** | `marketing_spend kind='agency_fee'` (Google only, enforced in the app) | `readSpend` | Marketing Spend and Google (ROAS incl. agency, contribution); P&L "Google · agency fee" | P&L `marketingAgency` and `MarketingSnapshot.agency` actually hold all non-ad spend (agency + creative + other) under the label "agency". Rename to `nonAds`, or split the fields. |
| **Creative / other / shared** | `marketing_spend kind creative|other`; channel `shared` | `readSpend` | Marketing Spend and Overall; P&L "Other marketing" | Same as above. |
| **Payroll cost** (P&L) | `base + commission + adjustments + meals`; the running month's base accrues by day; periods pro-rate by day share. Fuel and recovery are excluded. | `lib/payroll.ts:831 getPayrollPartsByMonth` + `payrollPartsIn` | P&L payroll line and parts; Home net profit and per-inspection payroll | Not frozen by any close (G-R2). Different from net payable (below). That is correct, but say so on screen. |
| **Net payable** | `round2(max(0, gross − fuelRecovery) + meals)`, where `gross = base + cars led × rate + bonus − deduction` | `lib/payroll.ts monthLines` | Payroll, payslip, My Salary, Mark paid | Drifts after Mark paid. 048 snapshot. |
| **Fuel (company)** | Σ over inspector-days of `km × AED/km`. km = Σ legs after `dedupeChain`, else 90 per job driven. AED/km = `tank_cost_aed ÷ range_km`, else 0.40. | `lib/fuel.ts fuelDays` → `lib/operating-costs.ts:385 fuelIn` (snapshot-aware) | Costs fuel cards and tiles; P&L "Company fuel"; Home running cost | Payroll's fuel credit uses the same `fuelDays` but is **not** snapshot-aware. Marketing job fuel uses per-job legs (`getJobCosts`). Decision G-R1: allowance, or `min(Alaan, allowance)`. |
| **Justified business fuel / Alaan / Recover from salary** | Justified = the allowance above. Alaan = Σ `fuel_card_spend.amount_aed` (null = not entered). Recover = `alaan===null ? 0 : max(0, alaan − justified)`, per person-month, never netted across months. | `lib/payroll.ts:519-520` (Costs mirrors it at `lib/operating-costs.ts:549-559`) | Payroll, My Salary, Costs fuel cards (CEO) | The un-recovered part `recovery − min(recovery, gross)` is booked nowhere (G-R1). |
| **Salik & parking** | `operating_costs` rows `category salik|parking`, per inspector-month | `lib/operating-costs.ts totalsOf` (group `other`) | Costs Alaan grid, My costs; P&L "Salik / tolls", "Parking" | Marketing contribution uses a flat AED 15 per car instead (`FIELD_EXTRAS_PER_CAR`). G-R7. |
| **Operating costs** | `vehicle + tools + other(software+phone+insurance+admin+salik+parking+other) + fuel`. Monthly rows are expanded by `occurrences` (charged on their day, only once that day ≤ Dubai today). Recurring bills are one-off rows dated the 1st. | `lib/operating-costs.ts getOperatingCostTotals` / `getOperatingCostsByMonth` (`totalsOf` + `frozenTotals`) | Costs tiles, donut, bars; P&L operating group; Home running cost | A bill that has a monthly row and a typed amount counts twice (G-R8). |
| **Net profit / margin** | `revenue − (marketing + operating + (payroll ?? 0))`; margin = net ÷ revenue | `lib/pnl.ts:368 toLines` | P&L; Home tile, chart, spark (`getHomeMoney` = the same `toLines`); Home LTV profit | Home = P&L is a hard invariant. Keep the staging consistency check (§F). |
| **Per-inspection economics** | AOV = revenue ÷ paid jobs; cost = (marketing + payroll + running) ÷ paid jobs; profit = net ÷ paid jobs | `lib/pnl.ts getPnl.perCar` / `withHomeMoney` (:708-724) | P&L per-car tiles; Home per-inspection group | Costs `perInspection` / `fuelPerInspection` use cars inspected (G-R4). |
| **CAC / CPL / ROAS / Contribution** | CPL = adSpend ÷ paidLeads. CAC = adSpend ÷ paidCustomers (excludes the agency fee). ROAS = adRevenue ÷ adSpend; "incl. agency" = ÷ (ads + agency). Contribution = revenue − (ads + agency + creative + other) − (fuel + commission + 2.9 % card fees) − 15 × cars. Blended "all" sums the channels plus shared costs. | `lib/marketing.ts:655-711 metricsFor` (+ `:772-783`) | Marketing channels, Overall, 8 trends; P&L `blendedCac` | Revenue rule must be the shared function (Revenue row). |
| **Customer lifetime value** | Revenue LTV = (all-time revenue ÷ all-time paid jobs) × (all-time cars ÷ all-time customers); profit LTV likewise with net | `lib/overview.ts:185 lifetimeValue` + `withLifetimeMoney` | Home | Legacy reports often lack phone and name, so LTV skews low. Consider "since go-live". |
| **Cash collected** | Σ lot amount over collected jobs of the month (by job inspection date). Lot amount = `cash_collected_amount ?? (deposit ? total − deposit : total)`, stamped by the `stamp_cash_amount` trigger. | `lib/cash.ts:1228 buildBook` → `totals.collected` | Cash control, My cash, cash snapshot | Revenue counts the job at collection, not at receipt. Keep that rule (G-C). |
| **Cash received (by CEO)** | Σ stage-2 lines (`received_aed`) per lot; legacy 026 rows use `received_aed` | `buildBook` → `totals.received` | Cash control, My cash, snapshot | Receipts must stay `stage=2` (`lib/cash.ts:1487`). |
| **Cash should have / overdue** | `owed = max(0, amount − received − short)`; overdue = owed with age over 7 Dubai days | `buildBook` → `shouldHave`, `overdue` | Cash control, My cash, finalize blocker | — |
| **Cash with you** | Custody replay `lotHoldings` | `lib/my-day.ts:553` | Today / My Jobs | **Conflict** with the book for legacy stage-1 lots. Switch to `getCashBook(...).totals.shouldHave` + `elsewhere`. |
| **Cash still to collect** | All-time `toCollect`, no date filter | `lib/pnl.ts:499` (`lib/cash.ts:703-728`) | P&L side figure | Includes future jobs. Restrict it to `inspection_date ≤ today` (G-C4). |
| **Waiting (awaiting payment)** | Every open pending payment, plus review and notices | `lib/bookings-data.ts:625 getBookingsBoard` | Bookings jump bar | **Conflict:** the nav badge counts only live 30-min holds (`lib/nav-counts.ts:84-86,114-116`). Switch it to `isPendingPayment`. |
| **B2B outstanding / aging** | Per account: Σ unpaid batches whose `accountOfInvoice` = the account (a missing kind = Alpha); buckets by days since `issued_on` | `lib/alpha.ts:342 getAlphaOverview(account)` (`:366`), `:323 agingOf` (`:347`) | B2B accounts page (a tab per account); Home tasks "Bill Alpha" / "Bill Cash & Cars" | Every reader must split on `kind`. Tiles do. **Aging does not:** `agingOf(invoiceRows)` (`:413`) includes customer invoices on every tab (code fix, D10a). Cash & Cars batches need 050. |

**Invariants to check on staging and after each phase.** They should be one script, `scripts/consistency-check.ts`, run against staging with a CEO session:
1. Home revenue, net profit and margin for the month and the year equal P&L exactly.
2. Costs total for a month equals P&L operating for the same month.
3. Σ Marketing spend (ads + agency + creative + other + shared) equals P&L marketing.
4. Payroll page Σ(gross + meals) for a month equals P&L payroll for a completed month (the running month differs by the base accrual).
5. Cash book `collected` for a month equals Σ cash jobs counted in P&L revenue for that month, by collection.
6. Marketing Σ channel revenue ≤ P&L revenue (it is a subset: attributed, new-customer jobs).
7. No booking with `booking_status='pending_payment'`, or a First Paid Wins loser, contributes to any of the above.

---

# F. Phased rollout

Principles:
- **Staging first.** Every migration and code switch runs on a separate staging Supabase project and staging Netlify sites before it reaches live.
- **Additive migrations only.** No drops and no rewrites of live rows except the documented, reversible backfills. Each backfill records the ids it touched in `deploy/backfill_<nnn>_ids` (a table or CSV) so it can be undone.
- **Feature flags.** Each risky live branch sits behind a server-only env flag in a new `lib/flags.ts`, passed to client components as props:
  - `LIVE_FPW`, `LIVE_CASH_RECEIPTS`, `LIVE_SALIK`, `LIVE_TASKS`, `LIVE_MONTH_CLOSE`, `LIVE_PAYROLL_SNAPSHOT`;
  - when a flag is off, the action refuses exactly as it does today;
  - this replaces `MONTH_CLOSE_AVAILABLE = IS_DEMO` and the `NOT_YET_LIVE` constants.
- **The website is a separate repo** and deploys in its own phase.
- **Rollback is always "flag off, or Netlify re-publish of the previous deploy"** plus, for migrations, the captured `*_down.sql` function bodies. Tables and columns are never dropped during a rollback.

```
Phase 0 safety + staging ─► Phase 1 staging rehearsal (042–048 + 050 + v591 + website)
        ─► Phase 2 live additive migrations 042–048 + 050 (deployed app unaffected)
        ─► Phase 3 website /pay + webhook
        ─► Phase 4 v591 app go-live (FPW, coordinator reads, cash receipts, Salik, tasks, Cash & Cars B2B)
        ─► Phase 5 Finalize month + payroll freeze
        ─► Phase 6 definition fixes + optional hardening (049)
```

## Phase 0: Safety rails and staging (nothing on live changes)

This follows BACKEND_ROLLOUT_PLAN.md §2 risks 1–6 and §4. It is the precondition for everything else.

**Isolation:**
- Rename the `dev` (:4000) and `prod-local` (:4002) launch entries to `*-LIVE-DB-do-not-use`. Delete `.next-prod/`.
- Move the live `.env.local` values out of both repos.
- Make the claude.ai and `.mcp.json` Supabase entries read-only for live, with a separate staging entry.

**Netlify:**
- Add `[context.deploy-preview]` / `[context.branch-deploy]` env overrides in `netlify.toml`, or a `DISPATCH_ENABLED` flag that defaults off outside production. Otherwise previews run `runAutoDispatch` and PDF prerenders against live (risk 5).
- Set "Deploy only the production branch".

**Staging environment:**
- Create the `crescent-staging` Supabase project. Apply 001→041 from files, with the Khalid seed moved out of 031 into `deploy/khalid_seed.sql`.
- Dump the live and staging schemas and diff them (functions, triggers, policies, indexes, constraints). Resolve every difference before writing 042.
- Create the staging Netlify sites `crescent-car-dashboard-staging` and `crescent-car-checks-staging`. Use Stripe test keys, a test webhook, and staging `DISPATCH_WEBHOOK_SECRET` / `REPORTS_APP_URL`.
- Deploy only through `deploy-staging.ps1` (siteId guard). Never run `netlify deploy` from Windows or the main folder (memory: client-preview-deploy).

**Code prep (no behaviour change):**
- Add `lib/flags.ts`.
- `PAYMENT_LINK_BASE` becomes `NEXT_PUBLIC_PAY_LINK_BASE` (`lib/booking-types.ts:423-429`); today it is hard-coded to production.
- Move every finalize-lock check ahead of the `IS_DEMO` branch: `operating-costs/actions.ts:113,151,177,201`, `marketing/actions.ts:299`.
- Make `finalizedBy` always `session.id` (marketing and cash pass a name today).

**P0 bug fixes (code):**
- Walk-in delete after a cash handover: when custody items exist, cancel without touching the cash fields (`lib/walk-in.ts:185-197`).
- `linkReportToSession` must clear `counts._writer` and recompute counts (`lib/training.ts:2346-2353`).
- Remove the "before 032" plain-UPDATE fallbacks (`bookings/actions.ts:219-223`, `lib/schedule-data.ts:307-311`).

**Verify:**
- Starting the staging app touches no live row. Check `dispatch_events` max(`at`) on live is unchanged after a staging session.
- A deploy preview has no live env.
- The schema diff is clean.

**Rollback:** not applicable.

## Phase 1: Staging rehearsal

**Migrations:** write 042–048 and 050, and apply them to staging in that order. Seed synthetic data (include Cash & Cars reports, bookings and an invoice):
- 4 inspectors (Khalid with `is_manager`, 1 trainee with a `pay_role='trainee'` row), a CEO and the developer;
- 3 past months of bookings (cash, card, deposit, invoice, Alpha), reports with same-car trainee pairs, travel legs, costs, marketing spend, Alaan, meals and payroll.

**Code:** deploy the v591 app to staging with every `LIVE_*` flag on, and the website `/pay` branch with Stripe test mode.

**Verification checklist:** by role, on desktop and on a phone over mobile data.
- **Bookings:**
  - Create two pending payments for the same inspector and time within 30 minutes. Both are accepted, and the Waiting lane shows First Paid Wins.
  - Pay A, then pay B. B ends on another inspector or is refused per G-B1. The card is never charged for a refused payer.
  - An inspector (coordinator) runs Quick availability and sees colleagues as busy. They create a pending payment and cancel their own; they can't cancel others' (G-B4).
  - A trainee is redirected away from Bookings.
  - Move / drag / Undo. Move across dates (both dates locked). Inspector-only move restamps `hold_created_at`.
  - `expire_stale_holds` cancels past pendings with a null `hold_expires_at`.
  - Website self-serve still holds for 30 min (`booking_slot_availability` hides that inspector).
  - The nav badge equals the Waiting count.
- **Reports:**
  - The trainee creates a report (no `TRAINING_NEEDS_SESSION`). Compare pairs it with the customer report of the same car.
  - Cars inspected is unchanged by the trainee report.
  - Invoice a non-Alpha report: P&L revenue is unchanged (no double count), and Alpha aging shows only `kind='alpha'`.
- **Cash & Cars B2B (050):**
  - Generate a Cash & Cars batch: the row has `kind='cashandcars'`, the Alpha tab doesn't show it, and P&L revenue is unchanged (the job was already counted at the assumed rate; with a different invoice rate it moves to that rate).
  - An Alpha batch through the same RPC with no `p_kind` still writes `kind='alpha'`. A Cash & Cars report on an Alpha batch is refused (`INVALID_REPORTS`). A direct `create_customer_invoice` on a Cash & Cars report is refused.
  - A Cash & Cars booking saves with source `'cashandcars'`, lasts 120 min in SQL (`booking_minutes`), and reassigning it to a non-manager is refused. Website availability hides Khalid for the full 120 min.
  - A Cash & Cars walk-in report gets its job (invoice, source `'cashandcars'`).
- **Cash:**
  - An inspector marks cash collected.
  - The CEO receives a partial amount: allocation goes oldest first by `inspection_date, slot_time`, matching the dialog preview. A `BALANCE_CHANGED` race is refused.
  - Undo receipt writes a `cash_receipt_voids` row.
  - Khalid sees the team read-only, and a direct REST UPDATE of `bookings.cash_collected_at` as Khalid is refused.
  - An inspector's My cash equals the book.
- **Payroll:**
  - Commission excludes `report_role='training'`.
  - After Mark paid, editing pay settings for that month is refused (`PAID_MONTH`), and the payslip reads the snapshot.
- **Costs / Marketing:**
  - Save Salik and parking as Admin. P&L lines appear, and the inspector's My costs shows them.
  - Recurring-bill double-submit yields one row.
- **Month close:**
  - Finalize September for costs, marketing and cash.
  - REST inserts into `operating_costs`, `marketing_spend` and `fuel_card_spend` for September are refused, both as Admin and as CEO through the app.
  - A September travel-leg or car-rate edit leaves Costs and P&L unchanged.
  - Admin reads 0 rows from `month_close_private`.
  - Reopen restores live figures and logs a `month_close_events` row.
  - Home tasks tick and untick.
- **Numbers:** run `scripts/consistency-check.ts` (§E invariants 1–7). Record P&L, Costs and Marketing for 3 past months before and after applying 042–048 and 050. They must be identical, since no definition changes in Phase 1.

**Rollback:** reset the staging DB.

## Phase 2: Live additive migrations (042–048 + 050), deployed app still serving

**Pre-checks** (read-only, by Fahad in the SQL editor, results saved):
- Open pending payments: `select id, manual_booking, hold_expires_at, inspection_date, slot_time, created_at from bookings where booking_status='pending_payment'`. Cancel test rows created from :4000/:4002 by hand, because their `/pay` links would take real money (BACKEND_ROLLOUT_PLAN risk 11).
- `select count(*) from cash_transfers`, plus the stage-1-not-forwarded query (§C "Risks").
- `cash_handovers` rows after 2026-10-12 without `cash_reconciled_at`.
- `select count(*) from training_sessions`.
- Duplicates for `bill_key` (D4).
- Every replaced function body captured into `deploy/rollback/`.

**Apply** 042 → 048, then 050, one transaction per file, at a quiet hour (a Dubai evening). The deferred `cash_handovers` select-only part of 047 waits for Phase 4. 050 has no dependency on 042–048 and can go first if it's needed earlier. 049 is not part of this phase.

**Extra pre-checks for 050** (read-only): the live name and definition of the bookings `customer_source` check, and of `alpha_invoices_kind_check` (`pg_constraint`); `select kind, count(*) from alpha_invoices group by kind` (expect only `alpha`/`customer`); `select count(*), min(inspection_date) from inspection_reports where report_brand='cashandcars'`; bookings whose `report_id` is a Cash & Cars report.

**Why this is safe for the deployed app** (`04079c2` as of 2026-11-02; verify in Netlify):
- It only calls `admin_create_booking` (confirmed rows), `booking_slot_availability`, `check_rate_limit`, `delete_report_renumber` and `next_report_reference`. Website self-serve keeps its 30-minute lock under the 043 carve-out (`manual_booking=false`).
- 044–048 touch tables the old app never reads.
- 046's triggers are inert while `month_close` is empty.
- 042 only relaxes a trigger branch.
- 050 only widens two checks and changes functions the deployed app never calls. `booking_minutes` changes only for `'cashandcars'` rows, and none exist yet.

**Data (owner-approved):**
- Insert `payroll_settings` rows with `pay_role='trainee'` for every current trainee, effective from their first month. Without them, trainees are treated as coordinators and as customer-report authors (B2, C finding 5).
- Do not run the `ilike 'khalid%'` seed.

**Verify:**
- The website's `/api/availability` and a test self-serve booking (Stripe test card is not possible on live, so check that availability is unchanged for a day with no pendings).
- The signatures of `booking_slot_availability`, `create_booking_hold`, `confirm_booking_paid`, `cancel_pending_booking` and `next_booking_reference` are unchanged (`pg_get_function_identity_arguments`).
- No grants to `anon` on the new functions.
- The old app creates a booking normally.

**Rollback:**
- Re-run the captured `*_down.sql` (function bodies). For 050: drop the 10-arg `create_alpha_invoice`, then recreate the 9-arg one.
- Restore `hold_expires_at` for the ids in `deploy/backfill_043_ids`.
- 050's widened checks stay (narrowing them is safe only while no `'cashandcars'` row exists).
- The new tables and columns stay; they are unused.

## Phase 3: Website `/pay` + webhook

**Website changes:**
- `components/pay/PayPanel.tsx:155-186`: staff pendings now arrive as `available_unreserved`. Copy: "not reserved, first to pay gets the time; your card isn't charged if someone pays first". Remove the countdown.
- `lib/pay-link.ts`:
  - update the comments and types;
  - `pingDispatch` gets `AbortSignal.timeout(3000)`;
  - the `already_paid` retry still sends `notifyPaidBooking`.
- Optional: pass `session.amount_total` to the `commit_link_payment` amount overload (049).
- If G-B1 chooses the travel-aware check, add the call to the app's new `/api/final-check` before `commit_link_payment`.
- Env: `REPORTS_APP_URL`, `DISPATCH_WEBHOOK_SECRET`.
- Keep self-serve `create_booking_hold` unless G-B2 says otherwise.

**Deploy:** staging first (Stripe test mode, full pay / deposit / balance / choose time / details), then production. The app doesn't link to `/pay` until Phase 4 removes `PayPageNote`, so this is dark-launched.

**Verify:**
- A live `/pay/<ref>` for a cancelled booking shows "cancelled".
- The webhook still handles self-serve `checkout.session.completed` and `expired`. Check Stripe event logs for 24 h.

**Rollback:** Netlify re-publish of the previous website deploy. No DB change.

## Phase 4: v591 app go-live

**Flags on:** `LIVE_FPW`, `LIVE_CASH_RECEIPTS`, `LIVE_SALIK`, `LIVE_TASKS`. **Off:** `LIVE_MONTH_CLOSE`, `LIVE_PAYROLL_SNAPSHOT` (until Phase 5).

**Code switches** (detail in §A–§D):
- **Bookings:**
  - `createManualBooking` → `create_booking_v3`. Delete `LIVE_DB_HOLD_MINUTES` and the follow-up UPDATE (`bookings/actions.ts:64-69,508-541`).
  - `cancelHold` → `cancel_pending_payment`.
  - Coordinator engine reads go through the service client after `bookingsRole`: `quickCheck`, `bestInspectorFor`, `checkMove`, `alternativeTextFor`, `getTeamSchedule`, `getBookingsBoard`, `readPossible`. PII is redacted per G-B5.
  - Board GET side effects (`movePending`, `queueNotice`) run for managers only.
  - `lib/nav-counts.ts` counts all open pendings.
  - Drop the hard-hold clause at `lib/training.ts:1914`.
  - Remove `PayPageNote` (`components/bookings/v2/bits.tsx:51`).
  - Add a `pg_cron` job (or a Netlify scheduled function) every 15 min for `expire_stale_holds` and `/api/dispatch`.
- **Reports:** map `TRAINING_*` errors to friendly text (`reports/actions.ts:145`).
- **Cash:**
  - `receiveCash` → `record_cash_receipt`; `undoCashReceipt` → `undo_cash_receipt`; undo collection → `undo_cash_collected`.
  - `readLiveBook` sets `receiving:true` when the flag is on. Label from `kind`.
  - `lib/my-day.ts:553` reads the cash book.
- **Payroll:** read `report_role` in `readReports` and exclude training reports from primary and driver.
- **Costs:** live branches for `saveAlaanExtra` → `save_alaan_extra` and `getAlaanExtrasFor`; the bills grid passes `bill_key`.
- **Tasks:** live `getCeoTasks`, `completeTask`, undo, add and delete using conditional UPDATEs. The seed includes "Bill Cash & Cars" (1st and 15th).
- **B2B (050):** `createAlphaInvoice` passes `p_kind: account.id` and drops the non-Alpha refusal (`alpha/actions.ts:51`). Fix the per-account aging filter (`lib/alpha.ts:413`). Nothing else: bookings and walk-ins already send `'cashandcars'`.

**Same-day data and ops:**
- Set Khalid's Admin from his member page (`ceo_set_manager`) only after the new app is live.
- Assign legacy unassigned future jobs by hand before the first board load (G-B7). Gate it: deploy with `DISPATCH_ENABLED=false`, assign, then enable.
- Drain in-flight stage-1 cash: Khalid forwards to Ronit through the old stage-2 path. Then apply 047's deferred part (`cash_handovers` select-only; revoke stage-2-from-manager when it is empty).
- Announce to Khalid that staff pending payments no longer reserve the time.

**Verify:** log in as CEO, Khalid, an inspector and the trainee on real accounts, on phones, and repeat the Phase 1 checklist items that don't spend money. Also:
- Home = P&L.
- The Waiting count equals the badge.
- One real cash receipt from Ronit, then an undo, then a re-record.
- Watch Netlify function logs and `dispatch_events` for 48 h.

**Rollback:**
- Feature-level: flip a single flag off; the action refuses as today.
- App-level: Netlify re-publish of the previous production deploy (`04079c2` as of 2026-11-02). Its behaviour against 042–048 + 050 is the Phase 2 state. Cash & Cars invoices, bookings and walk-ins written by v591 stay valid rows that the old app simply doesn't show.
- Pending payments created by v591 have `hold_expires_at=null`. Under the old app they don't block anything and aren't swept, so cancel them by hand or set `hold_expires_at=now()+30m` on rollback.
- Cash receipts already written are valid stage-2 lines that old readers count as received.

## Phase 5: Finalize month + payroll freeze

**Precondition:** decisions G-R2 (what freezes), G-R3 (current month), G-R5 (travel-leg lock) and G-C5 (payroll freeze model).

**Code switches:**
- `lib/month-close.ts`: live `getMonthClose`, `monthCloseStatus` (one query), `getCloseSnapshots(area, from, to)` (range-limited) and `setMonthClose` (`finalize_month` → capture → `save_month_snapshot`; reopen → `reopen_month`).
- `getFinalizedCostMonths` becomes one query.
- Move the costs snapshot's `fuelSpend` to `month_close_private`, or drop it (the trigger already freezes `fuel_card_spend`).
- Trim `days[].legs` in the snapshot.
- Cash page reads the snapshot for finalized months.
- Payroll reads `CostsSnapshot.days` for finalized cost months, or relies on the 048 payslip snapshot.
- `markPayrollPaid` writes `payroll_payments.snapshot`; payslips and My Salary read it for paid months.
- `syncCloseTasks` moves into the RPC.

**Rollout:**
1. Turn on `LIVE_MONTH_CLOSE` and `LIVE_PAYROLL_SNAPSHOT`.
2. Do a reconciliation pass of past months with Ronit on staging-equal data.
3. Finalize months oldest first, and only past months.

**Verify:** the Phase 1 month-close checklist on live with a past month, using test writes that are expected to be refused.

**Rollback:**
- Flag off: readers ignore closes and the actions refuse.
- `reopen_month` deletes a close and keeps the audit row.
- The triggers become inert once no rows exist.

## Phase 6: Definition fixes + optional hardening

**Code:** only after the owner's answers in §G:
- one shared revenue predicate;
- Home sources = paid;
- invoice ≠ Alpha;
- one per-inspection denominator;
- fuel line definition;
- Salik/parking in contribution;
- bill double-count rule;
- cash-to-collect date filter.

Re-run the consistency check, and publish a "definitions changed on <date>" note on P&L, because past months move.

**049 (optional):**
- `inspector_car_rates`, backfilled with `effective_from='2000-01-01'`;
- invite `is_manager` / `pay_role`;
- the walk-in unique index and RPC;
- the `marketing_spend` agency check (after checking there are no tiktok/meta agency rows);
- column grants on `inspection_reports`;
- a role-change audit;
- `right(phone, 9)` index.

**Rollback:** per item. Code is reverted by redeploy. 049 objects are left unused.

## Dependency summary

| Needs → | Before it |
|---|---|
| Phase 0 isolation | any staging work, and anything that runs the app against a DB |
| Schema diff live vs staging | writing 042+ |
| 042 `is_trainee` | 043 (`is_booking_coordinator`), and trainee report creation |
| Trainee `payroll_settings` rows | Phase 4 (Bookings access, commission, report role) |
| 043 | v591 app deploy (otherwise First Paid Wins is refused and inspectors get FORBIDDEN); website `/pay` copy |
| 050 `b2b_cash_and_cars` | v591 app deploy (otherwise Cash & Cars batches refuse, and bookings and walk-ins fail on the source check) |
| 045 `ceo_tasks` | 046's task auto-tick (or tick manually until then) |
| 046 `month_close` + `month_is_closed` | 047 month guards, 048 interplay, Phase 5 |
| 047 receipts | Phase 4 (cash is daily, so go-live can't wait), cash finalize |
| Stage-1 drain | 047's deferred `cash_handovers` / stage-2 revoke |
| Website deploy (Phase 3) | removing `PayPageNote` |
| Owner decisions G-R* | Phase 5 / Phase 6 |

---

# G. Open questions

Questions marked **(Ronit)** are business decisions. **(Fahad)** marks technical ones. Each answer unblocks the phase noted in brackets.

## Bookings
- **G-B1 (Ronit) [Phase 1/3]:** When two customers pay for the same slot, may the second payer be moved onto another inspector who looks free on a simple overlap check? That inspector's travel may not work, so the job could land in Dispatch review and needs a call. Or must the payment be refused unless the travel-aware engine agrees? That needs an app endpoint called inside the Stripe webhook.
- **G-B2 (Ronit) [Phase 2]:** Website self-serve customers: keep the 30-minute reservation during Stripe checkout (recommended), or move them to First Paid Wins too? Moving them means manual capture and removing the late-payment auto-refund.
- **G-B3 (Ronit) [Phase 4]:** May inspectors create confirmed cash or invoice bookings, or only pending-payment ones (online, deposit, bank transfer)?
- **G-B4 (Ronit) [Phase 4]:** Which pending payments may an inspector cancel: ones they created, ones drawn on them, or any?
- **G-B5 (Ronit) [Phase 4]:** How much of colleagues' schedules may an inspector see on the read-only team schedule and Waiting lane: customer names, phones, addresses?
- **G-B6 (Ronit) [Phase 2]:** May dispatch, website availability or pending placement ever pick a trainee? Today both the SQL `free_inspector_for` and the engine can.
- **G-B7 (Ronit/Fahad) [Phase 4]:** At cut-over, should dispatch auto-assign the legacy unassigned future jobs, or do we assign them by hand first? Recommended: by hand first.
- **G-B8 (Ronit) [later]:** Cancelling a paid job only labels it "refunded". Should the app issue the Stripe refund (the app would then hold a Stripe key), or stay manual?
- **G-B9 (Ronit) [Phase 4]:** Should a manager moving a PAID job queue a "your time changed" customer notice, as the pending flows do?
- **G-B10 (Fahad) [Phase 2] (2026-11-02):** Must the website's booking RPCs / `free_inspector_for()` treat `'cashandcars'` like `'alpha'`? From the migrations: the only Alpha-specific SQL is `booking_minutes` (120 vs 90, `032:131-137`). 050 widens it, so website availability then blocks Khalid for a Cash & Cars job's full 120 min. The website never creates B2B bookings (`create_booking_hold` has no source parameter). Recommended: nothing else. Confirm, and verify the live function bodies on staging.
- **G-B11 (Ronit/Fahad) [Phase 4] (2026-11-02):** "B2B (Alpha, Cash & Cars) → Khalid only" is enforced only in the app (engine `B2B_BLOCKER`, `assignBookingInspector`). Should SQL enforce it too (`is_b2b_inspector` in `create_booking_v3`, `move_booking_time`, `commit_booking_assignment`)? Who takes B2B jobs on Khalid's day off, or before his `is_manager` seed is done (until then the app finds no manager, so the rule is skipped: `bookings/actions.ts:174-175`)?

## Reports, trainees, tasks, team
- **G-T1 (Ronit) [Phase 2]:** Is payroll `pay_role` (CEO-only, month-granular) the single switch for "trainee"? Should Khalid be able to mark trainees, or should the invite carry it?
- **G-T2 (Ronit) [Phase 2]:** Should the database forbid a trainee from writing a *customer* report (strict 042), or may a trainee ever do a solo customer job?
- **G-T3 (Ronit) [Phase 6]:** Should historical trainee-written reports, stored as customer reports by the old app, be relabelled as training? Which months?
- **G-T4 (Ronit) [Phase 4]:** Trainee travel and fuel: a sessionless trainee report has no Travel card. Is a trainee's driving reimbursed, and if so from what?
- **G-T5 (Fahad) [later]:** Retire the legacy training-session tables and the Today `TrainingCard`, or keep them for assigning a trainee to a booking?
- **G-T6 (Ronit) [Phase 4]:** Tasks: one shared list for Ronit and the developer? Confirm the seed list and its dates (Bill Alpha on the 1st and 15th, salaries on the last working day, …). Should Khalid get tasks?
- **G-T7 (Fahad) [later]:** Add the one-step Admin invite (`is_manager` on invites), or keep the two-step flow?

## Cash and payroll
- **G-C1 (Ronit) [Phase 4]:** Can a receipt record a real shortfall (lost or miscounted money) as a write-off? Or is "less than owed" always partial, staying owed and blocking finalize?
- **G-C2 (Ronit) [Phase 1]:** Should "oldest first" go by job date and time (as the v591 dialog shows), even when a later job's cash was collected earlier? Migration 035 orders by collection time.
- **G-C3 (Ronit) [Phase 2]:** Should Khalid be strictly read-only on cash, or may he still "Mark collected" on others' jobs? The database allows it today.
- **G-C4 (Ronit) [Phase 6]:** Do P&L and Home need cash collected and received per period, or only "still to collect"? Should "still to collect" exclude future-dated jobs?
- **G-C5 (Ronit) [Phase 5]:** Payroll: freeze each person's payslip at Mark paid (snapshot), or follow the Costs finalize for fuel? Should edits to a paid month be refused (recommended), or allowed with a visible difference?
- **G-C6 (Ronit) [Phase 5]:** A job cancelled after its cash was collected: is there a refund flow, or must the cash always be received before the month can be finalized?
- **G-C7 (Ronit) [confirm]:** Revenue for cash jobs is recognised when the inspector collects, not when Ronit receives. Keep that rule?

## Money definitions (P&L, Home, Costs, Marketing)
- **G-R1 (Ronit) [Phase 6]:** P&L fuel line: keep the allowance (today), or use min(Alaan, allowance) when Alaan is entered? Today, cost is overstated when someone spends less than the allowance. Recovery larger than gross pay is also booked nowhere.
- **G-R2 (Ronit) [Phase 5]:** Should Finalize freeze revenue and payroll too (a full P&L close), or only Costs, Marketing and Cash? If only those three, the P&L badge should say "Costs & marketing frozen".
- **G-R3 (Ronit) [Phase 5]:** May the *current* month be finalized? Today it is allowed, and the snapshot misses the month's later monthly charges.
- **G-R4 (Ronit) [Phase 6]:** Per-inspection denominator: paid jobs (P&L and Home today) or cars inspected (the spec and the Costs page)?
- **G-R5 (Ronit) [Phase 5]:** Should travel-leg edits be blocked in a finalized costs month? Otherwise Payroll recovery still moves.
- **G-R6 (Ronit) [Phase 6]:** Customer invoices (039): are they documents only, with revenue staying on the booking? Should unpaid customer invoices on booking-less reports count as revenue? Should invoice-paid bookings show their real source instead of "Alpha"?
- **G-R7 (Ronit) [Phase 6]:** Marketing contribution: keep the flat AED 15 per car for field extras, or use the actual Salik and parking once entered?
- **G-R8 (Ronit) [Phase 6]:** A recurring bill with both a monthly fixed row and a typed amount: count it twice (today) or once?
- **G-R9 (Ronit) [Phase 6]:** Home "Where customers found Crescent": paid jobs (like P&L) or all bookings (today)?
- **G-R10 (Ronit) [Phase 5]:** Car fuel-rate history, or is "finalize every month promptly" enough? Without history, a rate edit re-prices every unfinalized month.
- **G-R11 (Ronit) [later]:** Confirm the Alpha rate of AED 399. Add payment terms or a due date for aging?
- **G-R12 (Ronit) [Phase 4]:** Khalid may enter Salik and parking and edit car rates. Confirm. Alaan stays CEO-only.
- **G-R13 (Ronit) [Phase 6]:** Customer lifetime value: all-time (skewed low by legacy reports with no phone or name), or since go-live?
- **G-R14 (Ronit) [Phase 4] (2026-11-02):** Cash & Cars rate per inspection. AED 399 is assumed (`lib/b2b-accounts.ts:37`). It prices every uninvoiced Cash & Cars job in P&L, Home and the B2B page until a batch sets `rate_aed`.
- **G-R15 (Ronit) [Phase 4] (2026-11-02):** Does Cash & Cars bill on the same 1st/15th cycle and terms as Alpha (the code reuses Alpha's presets)? Is "Cash and Cars Auctions LLC" the right name on their invoices? Should they share Alpha's invoice-number sequence (today, one sequence for all accounts)?
- **G-R16 (Ronit) [Phase 4] (2026-11-02):** The live app has been creating Cash & Cars reports since 2026-10-30. Once v591 is live they count as revenue from their inspection date, and as uninvoiced or overdue jobs. Bill them all, or only from a start date? (Count them read-only first, §D10a.)
- **G-R17 (Fahad) [Phase 4] (2026-11-02):** `create_alpha_invoice`: drop the 9-arg version and recreate it with `p_kind` (recommended, one function), or add a separate `create_b2b_invoice` and leave 027 untouched (simplest rollback)?

## For Fahad before Phase 1
- Confirm the commit actually deployed on `crescent-car-dashboard` (memory note: verify before assuming). As of 2026-11-02 it should be `04079c2` (Live Fixes), not `6899b97`.
- Run the Phase 0 schema diff. Any live difference from 024, 027, 032, 033, 035, 037, 039 or 041 changes the 042–047 and 050 function bodies and constraint lists.
- Pick the flag names and where they live (Netlify env, per context).
