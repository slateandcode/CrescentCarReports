# Crescent — Business Console Expansion Plan

Living document. Newest updates at the top of the **Update log**; the plan sections below are kept current.

- **Spec source:** `crescent-admin-console-v456.html` (client mockup v456, received 2026-10-10). It supersedes `Reference.html` (~v280), which is kept for diffing. Treat it as a requirements document, not a UI spec — its numbers are demo data and its layouts are a starting point.
- **Mockup preview:** `.claude/launch.json` → `reference-mockup` (serves a scratchpad copy on :4100; `/` = old v280, `/v456.html` = new).
- **Status:** building v456. Nothing committed/pushed for this expansion yet (by choice — we take our time).

---

## v456 build (started 2026-10-10)

Fahad asked for every v456 change to be implemented while **keeping our UI/UX**: our design system and page structures, not the mockup's look. His per-section briefs will come in during the build and override the defaults below.

**Ground rules**
- New migrations are written but **not applied** until Fahad approves (031+). Every feature works in demo mode (`dev-demo`, :4001).
- The website shares the bookings database through RPCs. Their signatures stay compatible, so the live site keeps working. Website changes (the `/pay/[ref]` page and webhook) are made locally in its repo, uncommitted.
- Travel times use the mockup's area-table estimate for now: area points, road factor 1.28 in the city and 1.15 on highways, and peak-hour speeds. The Google Routes API slots in behind the same function later.

**Roles (default, pending brief)**

| Role | Who | How it's stored | Access |
|---|---|---|---|
| CEO | Ronit (and the developer) | `role = admin` | Everything |
| Manager | Khalid | an inspector with `is_manager` | Bookings, Cash (receives the stage-1 handovers), Marketing, Operating costs, Alpha, Training review, meal approvals, Settings. Plus his own My Jobs and My Salary, because he also inspects. Not Home, Payroll, P&L or Alaan entry. |
| Inspector | | `role = inspector` | Their own work |
| Trainee | | payroll `pay_role = trainee` | My Jobs, Reports, Training, My Salary, My cash and their own costs |

In the database, `is_admin()` covers CEO and manager, and a new `is_ceo()` guards payroll, Alaan and role changes.

**Phases** (☐ to do · ◐ in progress · ☑ done)
1. ☑ **Foundation:** roles; inspector home bases; the travel model (`lib/travel.ts`); the scheduling engine (`lib/scheduling.ts`, pure and testable).
2. ☑ **Bookings engine:**
   - Flexible start times on a 15-minute grid (D3); drop the one-booking-per-slot index.
   - Hard and soft holds placed on an inspector.
   - Live checks and an atomic capacity commit (RPC).
   - Automatic dispatch, with a Dispatch review lane for exceptions.
   - Quick Availability modes, alternatives and why-chips.
   - Proportional team timeline with drive, wait and home blocks, plus monthly counts.
   - Home locations in Settings.
3. ☑ **Payments** (app + website `/pay` page, local):
   - Bank transfer and deposit/balance methods.
   - A fixed 30-minute hold and "Extend hold".
   - Awaiting-payment card states, link age and customer notices (wa.me).
   - Seller phone and exact pin.
   - The pay-page RPCs, plus the website `/pay/[ref]` page and webhook.
4. ☑ **Inspector side:**
   - My Jobs: own holds, seller number, deposit balance actions, travel and break instructions.
   - Report editor: job fields read-only, the one-time source prompt, the Travel card (daily legs).
5. ☑ **Money:**
   - Travel legs drive fuel.
   - Payroll: net = max(0, gross − recovery) + meals; meal claims; daily ledger; CEO-only.
   - My Salary: reconciliation panel and ledger.
   - Operating costs: employee-scoped view; Alaan CEO-only.
   - Cash: two-stage custody.
   - P&L: revenue by source, meals included.
   - Marketing: Google weekly ledger.
6. ☑ **Training sessions:** assign on a booking, linked reports with all items answered, trainer decisions with reasons, release and acknowledgement, scorecard, real AI summary.
7. ☑ **Reports list:** Customer / Trainee tiles, period filter, Preview / Invoice actions.

---

## Update log

### 2026-11-04 — Fahad's fix list (frontend + demo only; preview not refreshed yet)
- **Operating costs:**
  - The job & travel breakdown opens only from an inspector's "View job & travel breakdown" (`?who=`), with a "Close breakdown" link back to `#fuel`.
  - Fixed monthly bills and additional costs now sit in one "Bills & additional costs" card: a header total, two sections each with its own subtotal (`SectionHeading`; `embedded` on RecurringBills / CostLedger), and the "Other operating costs" footer.
  - Category is a new styled dropdown (`components/ui/Select.tsx`): colour dots match the ledger chips, it's keyboard-friendly with type-ahead, and the list floats in a portal so cards never clip it. It's used in quick add and in Edit cost. The quick-add date is the app's own DatePicker.
  - The row wraps until xl, and on phones date and category each take a full row.
- **DatePicker:** the calendar is now a portal, fixed to its field, and flips upward when there's no room below. It was clipped inside overflow-hidden cards, which is the Google "Actual ad spend" calendar bug; every date field benefits.
- **Marketing:** "View <channel> charges" jumps to that channel's charges card on the same page (`#charges-<channel>`, `scroll-mt-24`) instead of the Spend tab.
- **P&L:** the net profit hero is a plain card in regular ink. Its size alone makes it the lead; the margin tile still turns red on a loss.
- **B2B accounts:** v591's six tiles: inspections this month, current batch (all uninvoiced), current batch value, invoices issued, outstanding, paid. "Ready to invoice now" moves to a strip under them.
- **Payroll (All staff):** one roomy card per person (`PayrollStaff`) replaces the 14-column table.
  - Each card has a header (avatar, name, role · rate; net payable and gross; Mark paid; payslip) and 10 figures in 2×5 / 5×2, with the CEO's inputs inline.
  - A totals card closes the list, with All payslips and the Notes.
- **Bookings:**
  - The Inquiry assistant after a read: a compact "They asked for" strip, then "Time to offer" (the AI headline, flags and reasons folded in; one Book button; "Book the AI's pick" only when it differs) beside "Reply to the customer".
  - AvailabilityAnswer is calm by default: other inspectors, times and the comparison sit behind "More options", and stay open when the asked-for time has no answer.
  - New `PlaceInput` (Quick availability and New booking): suggests known areas as you type, confirms a pasted Maps link or coordinates as an exact pin, and otherwise says it'll be found on the map on check. No new service.
- **Bookings calendar, two real bugs fixed:**
  1. Undo was `disabled` while the move's refresh ran, so it was dead for the first second or two. It's now always live (the toast hides on press).
  2. On phones the long-press menu closed the instant it opened, because the lift's emulated mousedown read as an outside tap. Mousedowns within 800 ms of a touchend are now ignored.
  - Verified: drag shows the landing preview; a refused drop says why; a successful move plus an immediate Undo comes back; right-click → "Change time" opens the move dialog; long-press opens and stays open, and a tap outside closes.

### 2026-11-02 (evening) — Phone audit + fixes (frontend only)
- **Audit** (headless Chrome, mobile UA and touch, scratch `mobile.cjs` / `clipped.cjs`): 122 renders at 360 / 390 px across 4 roles. No sideways scrolling, no script errors. The invoice dialog, booking form, year picker and search all fit and scroll inside.
- **Fixed:**
  - Payroll inputs were cut off on phones ("3000" showed as "300"). Phones force inputs to 16px (globals.css) and the boxes were sized for 13px; they're now wider below `sm` only (`w-[84px] sm:w-[70px]` etc.), so desktop is unchanged.
  - Payslip and Day schedule back links get a 36px tap area.
  - Shorter hints: the area search reads "Area, building or Maps link" and the reports search reads "Search ref, customer, plate…".
  - The reports Sort / Package selects split 1.2 : 1, so neither label is cut.
- **Left as is (by design):** 10–10.5px uppercase column headings, chart axis labels and nav badges; chart bars, where the bar is the tooltip target; P&L month rows, which are whole-row links; and long example placeholders inside the invoice dialog.

### 2026-11-02 (later) — Thorough test + debug round (frontend + demo only)
- **Checks:**
  - tsc and eslint are clean.
  - A production build passes (`NEXT_DIST_DIR=.next-check`, removed after).
- **Crawl** (scratch `crawl.py`): 231 page loads across CEO / Admin / inspector / trainee. It covers every static page plus a sample of every dynamic link family: report preview, edit and compare; bookings; invoices; payslips; training; members; receipts; channels. There are no error screens and no bounces. The only 403s are /pnl/export and /cash/export for non-CEOs, which is by design.
- **Consistency:** Home = P&L on revenue and net profit for month / quarter / year / all, Sep 2026 and Q2 2026. Revenue by source adds up to revenue. Each B2B tab's billable value = its P&L line, and Home's B2B cars = the tab's jobs. No invoices leak between the account tabs.
- **Logic tests** (TypeScript-transpiled pure modules):
  - The 1st / 15th cycles, including leap years, the year end and 48 consecutive cycles tiling with no gap.
  - The B2B registry, jobTypeOf, the source options and same-car grouping.
  - The dispatch B2B rule, including Khalid's day off and a team with no admin.
- **Headless Chrome** (puppeteer-core + local Chrome):
  - 54 renders at 390 / 1440 px: no horizontal overflow, no console errors.
  - Click-throughs: a Cash & Cars job can't move off Khalid, while an ordinary job can; the New booking package ↔ source stay in step; the walk-in source prompt has no B2B options.
- **Fixed from an independent code review:**
  1. HIGH: the report's "how did they find us" prompt offered the B2B accounts, which pre-dates this work through Alpha's old option. Picking one dropped the job's revenue from P&L and from customer invoicing. The prompt now lists lead sources only, and `saveJobSource` refuses switching into or out of B2B.
  2. New booking: picking a B2B source now sets the job type, so the live check and the server agree; a lead source resets a B2B job to Premium.
  3. P&L no longer files every invoice-paid customer booking under "Alpha". Classification is by source and package; B2B goes through the B2B job.
  4. The CSV export Source reads "Cash & Cars / B2B".
  5. Closing the Generate dialog keeps `?account=`.
  6. Live-only gate: a Cash & Cars booking refuses clearly until the bookings check is widened.
  7. Demo invoice numbers restart each year.
  8. The package buttons are one line at every width (`!px-3 whitespace-nowrap`); "Start Alpha report" and "Start Cash & Cars report" are lowercase like the others.
- **Not fixed (low):** with `period=all`, Home's chart floor comes from loadPeriod's guess (1970), so the chart starts at max(2020, this year − 4) = 2022. That's harmless while live data starts in 2025.

### 2026-11-02 — Home year picker: 2020 → this year (local only, not on the preview yet)
- **Bug:** Home handed OwnerHome the data's own `period`. That is loadPeriod's unclamped guess, floored at 1970-01, so the Year picker listed 1970–2026. The dashboard page now passes loadPeriod's real period, floored at the first activity month. Every other page already used it.
- **Fahad: "give options till like 2020".** The year grid is now a fixed `YEAR_GRID_FROM` (2020) → this year, and years before the first data are greyed out like the month and quarter cells. The demo shows 2020–2025 greyed and 2026 selected.

### 2026-10-31 (evening) — Cash & Cars bookings work like Alpha's (frontend + demo only)
Fahad: "Yes, like Alpha" (bookings and dispatch too).
- **Booking source and job type 'cashandcars'** (lib/booking-types.ts). `jobTypeOf` returns the B2B source; the job is 120 min and labelled "Cash & Cars".
  - Source options are now "Alpha Worldwide (B2B)" and "Cash & Cars (B2B)". Since the account is the answer, the old "Which B2B account?" detail was dropped.
  - Booking form: a "Cash & Cars (Premium)" job, which sets its source and invoice billing. The enquiry check and the AI reader know it.
- **Khalid only:**
  - Dispatch: the engine's probe flag is now any B2B job. The blocker text is `B2B_BLOCKER` in lib/scheduling.ts, matched by AssignPanel.
  - Reassign refuses non-admins for both accounts.
  - Explainer and protocol copy updated.
  - Engine test (TypeScript-transpiled, scratch): Cash & Cars and Alpha are blocked for Fahad, fine for Khalid, 120 min; Google and none are unaffected.
- **Booking → report:** branded `cashandcars` (reportFieldsFromBooking, demo start, session-actions).
  - A Cash & Cars walk-in now also carries source 'cashandcars', which replaces the earlier "no source" stopgap.
  - My Jobs tag: "Cash & Cars · Premium".
  - Booking page: "Invoice · billed with the Cash & Cars batch".
  - Training and the export use account names.
- **Money:**
  - A Cash & Cars-sourced booking is counted once, through its B2B job (P&L skip; Home sources skip).
  - Customer invoicing refuses B2B-sourced work.
- **Demo:**
  - History Cash & Cars jobs use source 'cashandcars' (v8).
  - A new upcoming Cash & Cars booking CCB-W0CC3A is assigned to Khalid.
  - Totals are unchanged: AED 148,680, 421 cars, net profit AED 31,534.
- **Live:** the bookings `customer_source` check needs 'cashandcars' (BACKEND_CONNECTION_PLAN §0.2).

### 2026-10-31 (later) — Cash & Cars billed as a second B2B account, like Alpha (frontend + demo only)
Fahad: "Like Alpha (B2B)". The work is about billing, revenue and reports. Booking and dispatch rules stay Alpha's.
- **Shared list:** `lib/b2b-accounts.ts` holds both accounts.
  - Alpha bills to Alpha Worldwide; Cash & Cars bills to Cash and Cars Auctions LLC (the letterhead name). Both are AED 399 per inspection; Cash & Cars' rate is ASSUMED until Fahad confirms it.
  - The account id is also the report brand and the invoice `kind`.
  - Helpers: `isB2B`, `parseAccount`.
- **lib/alpha.ts:** the readers take an account and default to Alpha. Changes:
  - `getAlphaJobs(account)`, new `getB2BJobs()`, `getAlphaOverview(account)`, and `accountOfInvoice` (a missing kind means Alpha).
  - Each job carries its `account`.
  - Customer invoicing excludes every B2B brand.
  - One invoice-number sequence covers all accounts.
- **Business → "B2B accounts"** (/alpha, renamed in the menu): a tab per account (`?account=cashandcars`), with the same layout and that account's own figures, batches and aging. Customer invoices still show in the history.
  - The Generate dialog bills the open tab's account.
  - The invoice page's back link returns to the invoice's account.
  - `createAlphaInvoice` takes `account`; outside preview mode it refuses Cash & Cars until the backend migration (BACKEND_CONNECTION_PLAN §0.2 note).
- **Revenue:**
  - P&L: Cash & Cars is its own source and package line (`SourceKey` and `MixKey` `'cashandcars'`, colour chart-7).
  - Home: its own source and package bars; the car chart's B2B part covers both accounts; each account counts as one customer.
  - Hero copy updated.
- **Reports:**
  - Cash & Cars starts straight away (invoice, no payment question).
  - Its walk-in job is invoice-billed to the account. At first it had no booking source; it now carries source 'cashandcars' (see the evening entry).
  - No "how did the customer find us" question; the Job card shows "B2B · Cash & Cars".
  - No customer Invoice button.
  - "Cash & Cars" package filter on the list and in the CSV export.
  - Payroll label "Cash & Cars", and the payslip falls back to the account name.
- **Tasks:** "Bill Cash & Cars" on the 1st and 15th in the demo. The task page `cashandcars` opens that tab.
- **Demo data:** every other Alpha history job from 2026-08-01 becomes a Cash & Cars job, re-labelled after the build so no extra random draws are made. Its booking has no source. HISTORY_VERSION is now v7. The invoices are seeded per account. Verified the change moves no total: Home 2026 shows revenue AED 148,680, 421 cars and AED 31,534 net profit both with and without the re-label. Customers are 386 → 387, the extra B2B customer.
- **Not done:**
  - The booking side: a "Cash & Cars" job type or booking source, and whether its jobs are Khalid-only like Alpha's (asked).
  - The real Cash & Cars rate.
  - The live migration.

### 2026-10-31 — Live Cash & Cars brand brought into the new build
On 2026-10-30 a third report brand, Cash & Cars, shipped to the LIVE app from the `Crescent Car Reports - Live Fixes` worktree (commits c261025 and 04079c2 on origin/master). Migration `041_cash_and_cars_brand.sql`, which widens the report_brand check, is applied live. Both commits are now in this folder's working tree, so the two versions don't drift apart. HEAD is still 6899b97, and nothing is committed.
- **Copied as-is** (untouched here before): DocPrimitives, ReportDocument, ReportPages, lib/report-brand, report-paginate, report-templates, `public/cash-and-cars.png`, migration 041.
- **Merged by hand** (the new build had reworked these):
  - globals.css: `not-alpha` is renamed `default-chrome`, plus the Cash & Cars class block.
  - lib/report-types (`ReportBrand` now includes `'cashandcars'`).
  - PackageSelector: a 4-up grid at xl. The new build's walk-in payment step is kept, so Cash & Cars asks "How did the customer pay?" like Premium. Alpha alone skips that step, because it's invoiced to the account.
- **New-build only:** the Reports card tags Cash & Cars reports, like Alpha. The CSV export labels them "Cash & Cars".
- **Answered the same day — Fahad: "Like Alpha (B2B)".** See the next entry.
- **Backend plan:** its migrations 041–048 shift to 042–049, noted in BACKEND_CONNECTION_PLAN.md §0.2.
- **Checks:** tsc and eslint are clean. In the demo, a Cash & Cars walk-in report has 13 pages, a red accent, 0 visible "Crescent", and all 12 header labels inside the panel with at least 104px clear of the logo. A Crescent report is unchanged: gold, 14 pages. The list card shows the tag.

### 2026-10-26 — v591 build + review improvements (frontend + demo only)
Fahad's v591 decisions: his Pending payment + First Paid Wins (no 30-min holds; drag / right-click for CEO+Admin; inspectors get Bookings; Possible jobs on My Jobs); cash straight to Ronit (Receive from, partial, oldest first; Khalid sees team cash read-only); Training page removed → trainee ↔ Compare in Reports, trainees create reports in the normal builder; Finalize month (Costs / Marketing / Cash) that locks inputs AND freezes the month's figures (snapshot in lib/month-close.ts; P&L "Figures frozen"); Alaan Salik & parking → P&L lines; his fuel terms everywhere (Business km, Fuel rate, Justified business fuel, Alaan fuel spend, Recover from salary).
- Marketing: tabs Daily inquiries / Google / TikTok / Meta / Overall summary / Spend; bank-charge ledgers per channel; his 8 trend charts + blended KPI blocks; header "Add cost" menu (6 cost types) next to Log inquiry; period control on every tab incl. Daily inquiries (period totals above the day); channel jobs table = latest 10 + Show all.
- Home: tasks grouped Overdue / Next 7 days / Later, Open → per task, quick actions folded into the panel, month-end tasks auto-ticked by finalize.
- Reports: v591 3-column card grid with our Edit / Preview / Invoice / Compare / delete; first 21 + Show all.
- Daily job & travel breakdown: latest 5 working days + "Show complete breakdown".
- Phone: Bookings sticky jump bar (Check · Waiting · Schedule · All); tap targets on 9 busy pages 118 → 10 under 32px (remaining = payroll month links, row-clickable).
- Demo: CEO is "Ronit"; salaries Khalid 3,000 / Fahad 2,500 / Abdullah 2,500; 2026 ≈ AED 145k revenue, 20.5% margin; inquiry log Jan→today, no "Other"; staff Home shows personal numbers.
- Checks: tsc + eslint clean; smoke 24 pages × 4 roles BAD 0; Home = P&L exactly.
- Backend for deploy day (listed by each helper): pending-payment / First Paid Wins in booking RPCs + checkout; direct inspector→CEO cash receipts (+ undo); month_close table with jsonb snapshot; tasks table; trainee report insert RLS.

### 2026-10-22 — Visual polish to match Ronit's v515 ("data visible without thinking twice")
Ronit's call: he wants it to feel like his v515 mockup — simpler, plain labelled numbers — keeping our build, features and design. Both themes stay (no default change). Frontend + demo data only.
- Home (CEO): his grouped tiles (Customers & inspections / Financial performance / Per-inspection economics / Customer lifetime value), sorted bars instead of donuts, compact quick actions, NEW Tasks & reminders (recurring + one-off, roll forward on tick, Undo; demo store `lib/tasks-demo.ts`; real mode hidden → needs a tasks table).
- P&L: his plain profit statement leads (revenue by source → less marketing → less payroll → less operating → net profit); hero tiles; per-inspection tiles; waterfall/revenue mix + forecast folded; gauge removed.
- Operating costs: fuel = one table per inspector (Edit car KEPT, Alaan inline), his 4 recon tiles; NEW Recurring bills grid (Netlify/Claude/ChatGPT/Phone) saved as the month's cost rows — counted once.
- Bookings: prose cut; payment-hold cards in his LOCATION / TIME / DATE layout, 3-up grid; dispatch review first when busy; booking detail tiles; "All bookings" shows 25 + "Show all".
- Payroll/Cash/My salary: all 14 payroll columns fit at 1440 (sticky Employee col on phones); his per-person labelled grid (net payable first); DailyLedger day rows cleaned; cash handover chain; whole-dirham tiles.
- Reports list (Edit/Preview/Invoice kept) in aligned columns; Marketing plain tiles + channels table (then a follow-up to mirror his tabs: Daily inquiries / Google / TikTok / Meta / Overall summary, Log-an-inquiry form unchanged); My Jobs/Today cleanup; Training/Settings wording.
- Demo data: shared seeded history `lib/history-demo.ts` (~354 paid jobs Jan→today, growth curve, lead mix ~64% Google); every page agrees (Home = P&L exactly; ops costs = P&L lines). 2026 ≈ AED 127k revenue, ≈ 20% margin (Jan/Feb slightly negative, ramp-up); Oct 55 cars, ≈ 24%.
- Perf: hoisted per-call `Intl.DateTimeFormat` in lib/marketing.ts, lib/cash.ts, lib/data.ts.
- Checks: tsc + eslint clean (whole project); smoke 24 pages × 4 roles BAD 0; audit 12 pages × 4 roles at 390 + 1440 → over=0 (only dev-only performance.measure noise).
- Not done (asked, no answer yet): "lead source required before finishing a report" from v515.

### 2026-10-17 — CEO walkthrough fixes + client preview setup
- CEO walkthrough: dark/light `color-scheme` (native controls follow the theme); payroll shows Khalid as "Admin" (`is_manager` on payroll people, `roleLine`, StaffTabs, payslip); paid note reads "AED x of AED y paid"; TopBar name hidden on desktop; manager desktop nav is icons + titles at every width.
- Full backup: `Crescent Car Reports - Backup 2026-10-17` (whole folder incl. .git/.env.local; git status hash + HEAD + `diff -rq` identical).
- Client preview mode: `IS_PREVIEW_DEPLOY` (`NEXT_PUBLIC_PREVIEW_DEPLOY=true`) lets demo run in a production build; refuses to build/boot if any Supabase/Stripe key is set (lib/env.ts). Password gate `lib/preview-gate.ts` + `/preview-access` (cookie = SHA-256 of `PREVIEW_PASSWORD`), checked in the demo branch of `updateSession`. Without the flag nothing changes (verified: live-style prod build → IS_DEMO false; :4001 demo unchanged; /preview-access redirects home).
- Preview copy: `Crescent Car Reports - Client Preview` (no .git, .env*, .netlify, supabase/, netlify/functions, briefs). Production build passes; locally: every route locked → gate; wrong password rejected; right one unlocks; 18 pages × 4 roles = 0 failures.
- Fahad's screenshots: (1) Channel trends on phones — the chart now draws at its real width (legible axis text, J F M… initials when tight, "Dec" no longer clipped by the right edge) and the metric tabs wrap instead of scrolling off. (2) Daily ledger: an open day's Jobs and Route sit in lighter panels and the open row is tinted. (3) Desktop nav: Khalid's labels no longer vanish — the bar is measured and labels drop one at a time (Settings, Training, My salary, My Jobs, Reports) only if it would overflow; tighter item padding, logo box trimmed to the image (61px, was 132), "Preview" word hidden on desktop in the demo switch. Audit: 8 pages × 4 roles × 375/768/1280 → 0 overflow, 0 errors. Synced into the preview copy; its build passes.
- Marketing Channel trends: a selected Month is now highlighted (was only Quarter).
- LIVE: https://crescent-car-preview.netlify.app (new site on the Untold Archives Netlify team; password in `Softwares/preview-password.txt`). Built remotely by Netlify from a zip of the copy — local Windows deploys fail (symlink EPERM, edge-middleware bundling, no server function uploaded). Copy-only changes for that: password gate in `lib/auth.ts` (no proxy.ts), `/login` redirects in demo, `lib/pdf.ts` stub (PDF button → print dialog), no Chromium externals. Verified live: every page locked → password screen, exports 401, 40 pages × 4 roles load (~2–4 s; first hit after idle is a cold start). Demo stores are in memory, so edits on the preview can reset when Netlify recycles the function.

### 2026-10-15 (evening) — Quality-of-life round (Fahad picked: all except "next unanswered item" and "remember my view")
- **Business back button:** `BusinessCrumb` (components/business/PageHeader.tsx). Phones get "‹ Business"; desktop gets the trail with Business linked. Used on every Business page and Marketing. The inspector's My cash crumb is now just "My cash".
- **Inspectors:**
  - "On my way" WhatsApp (`components/today/OnMyWay.tsx`) goes to the buyer or seller. The arrival time comes from the planned leg (never earlier than the job start), with +5/+10/+15 adjustments, English/Arabic and a preview.
  - "Open today's route in Google Maps" (`RouteCard.tsx` `routeLink`) uses the remaining confirmed jobs in route order, with no origin (Maps uses the phone's location) and a pin when there is one. Holds and the drive home are left out, and it caps at 9 waypoints. Data comes from `MyRoute.stops` and `MyJob.leg` in lib/my-day.ts.
- **Admin:**
  - **Undo:** 6-second "Deleted · Undo" on one-off costs, inquiries and spend charges (`components/ui/UndoToast.tsx`, `useDeferredDelete`). The delete runs when the timer ends or the page is left. Monthly costs keep their confirm.
  - **Copy details:** on the booking page and as an icon in All bookings (`bookingSummary.ts`).
  - **Mark all paid** on Payroll (`MarkAllPaid.tsx`).
  - **DatePicker** for the All bookings filters.
  - **"Updated … ago"** on the Bookings board.
- **Global search** (CEO and Khalid; `components/search/**`, `lib/search.ts`, `app/(app)/search-actions.ts`):
  - Opens with "/", Ctrl/⌘K or the top-bar icon. Phones get a full-screen sheet.
  - It recognises a phone (by its digits), a CCB/CCR/INV reference, a plate or VIN, or words.
  - Results are grouped (customer card, bookings, reports, inquiries, invoices), up to 6 per group, newest first. One parallel query round.
  - Demo verified. **Production phone and plate matching uses PostgREST `match`/`imatch`, which hasn't been run on the real DB — test the first live search.**
- **Shell:**
  - **Offline banner** (`components/shell/ConnectionBanner.tsx`). No photo-upload count: photo-client has no observable queue.
  - **Add to Home Screen:** `app/manifest.ts` and icons, Apple web-app metadata, `viewport-fit=cover` with safe-area styles. **No service worker** on purpose, so the live app never serves stale code. `proxy.ts` now skips `manifest.webmanifest` so the auth redirect doesn't block installs.
  - **Nav action counts** for admins (`lib/nav-counts.ts`): count-only queries, cached, fail-quiet, loaded in the layout's existing parallel step. Bookings shows dispatch review, live holds, transfers to confirm and customer updates. Marketing shows today's paid-channel inquiries needing follow-up. They refresh only on a full load.
  - **Desktop shortcuts:** N (Quick availability), L (log inquiry), / (search), ? (help).
- **Checks:**
  - tsc and ESLint clean; 96 page loads × 4 roles with 0 failures (twice).
  - 100 phone and 25 tablet page views with no overflow.
  - The only console errors are React's development-only `performance.measure` "negative time stamp" on pages that redirect for a role. The production React builds have no `measure` calls (checked in node_modules), so nothing reaches the live app.
- **Decisions to confirm:**
  - Inquiry, spend and one-off cost deletes now rely on Undo instead of a confirm.
  - "On my way" never quotes an arrival earlier than the job's start.

### 2026-10-15 (later) — v456 parity re-check + the remaining frontend gaps built
Five read-only reviewers compared all 15 mockup pages, as all four roles, with the app. They found no core gaps and about 50 small ones. Fahad: build all the frontend ones, keep the Google agency fee manual.

- **Bookings:**
  - Three in-context explainers (availability & dispatch, payment holds, travel & home breaks; `LogicExplainers.tsx`, written to match our engine) and the home-rule line on Team schedule.
  - A Home locations link.
  - The board refreshes every 60 s, only while visible and idle (`BoardAutoRefresh.tsx`).
  - A WhatsApp hand-off of auto-dispatched jobs to the inspector (booking page and activity rows; shared `jobMessage.ts`).
  - Displaced and no-slot cards list up to 3 free times and what the customer was told.
  - Soft-hold moves name the booking that caused them (new events only).
  - Finish booking gets an ASAP button, a note that the seller's number and pin come after payment, and on the done screen a "View the customer's payment page" link plus a 2-step note.
  - Call links on Khalid's holds.
- **Reports and the report builder:**
  - Cards show the inspector's name and the inspection date. The default sort is inspection date, newest first.
  - Search covers inspector and location.
  - CEO and admin get Preview on trainee cards.
  - Both tiles show for everyone.
  - "New Report" shows only to people who inspect and aren't trainees.
  - The Job card has an Inspector row.
  - The source is matched from the inquiry log.
  - "Alpha / B2B" is a source option.
  - The back link is "← My Jobs" for people who inspect.
  - The Setup "Inspector" field shows the report's inspector, not the viewer.
- **My Jobs and Today:**
  - Any day can be opened (`?date=`, `MyJobsDate.tsx`).
  - The cash gate states the handover schedule.
  - A trainee's Today shows paired inspections, agreement and feedback waiting instead of commission.
- **Marketing:**
  - The call follow-up covers Google, TikTok and Meta.
  - Date pickers for the inquiries day and the weekly update's "Week starting".
  - The weekly update shows AOV and the WhatsApp · phone split.
  - The comparison table adds Ad spend / car and Total inspection cost.
  - The Spend field is labelled "Campaign / supplier · notes".
  - The Google agency fee stays manual.
- **Operating costs:** the Alaan entry previews recovery and totals live while typing.
- **Inspector / trainee navigation:**
  - "My costs" in the desktop nav.
  - A "My cash · My costs" strip on /operating-costs and a My costs link on My cash.
  - The "Trainee" label.
  - Business menu order: Marketing, Operating costs, Payroll, P&L, Cash, Alpha.
  - "Home" in the nav.
  - The demo role switch at every width.
  - CEO Home opens on Year (`loadPeriod` `defaultKind`).
- **Payroll and My salary:**
  - The CEO edits base, rate, bonus and deductions inline in the All-staff table (`PayrollCells.tsx`).
  - The daily ledger lists every day on My salary and the Payroll person view (`allDays`). Operating costs' ledger is unchanged.
- **Alpha:** a generated invoice opens straight away.
- **Training:** a Passed count on each side, a Section scores table, and assigning up to 120 days ahead (server check and dashboard filter raised to match).
- **Not built:**
  - Alaan per transaction (the data is monthly only).
  - Editing your own email (the auth flow).
  - Team list for inspectors (privacy, needs RLS).
  - The automatic Google agency fee (Fahad: manual).
- **Confirm with Ronit:**
  - Inspectors get My Jobs instead of Bookings.
  - Home's customer and LTV figures could now come back from booking phones.
  - Should inspectors see the team list?
- **Checks:** tsc and ESLint clean; 96 page loads × 4 roles with 0 failures (2 transient failures while the dev server rebuilt passed on re-run); 100 phone views (4 roles) and 50 tablet views (CEO, manager) with no overflow and no console errors.

### 2026-10-15 — Frontend bug sweep: period consistency, phone layouts, ~60 fixes (Fahad: frontend only)
Fahad: "no backend for now, fix up the frontend". This was a one-hour sweep with headless Chrome at phone and tablet widths across all four demo roles, plus six read-only reviews. Their fixes were split by folder so they didn't collide. The backend rollout plan from the read-only audit is in `BACKEND_ROLLOUT_PLAN.md`, on hold.

- **Pages now follow Month / Quarter / Year / All time:**
  - Operating costs:
    - Daily staff cost covers the whole period, with month headings and subtotals (`getStaffRange`, one payroll context for the range). All time shows the last 12 months.
    - Fuel to recover is summed month by month, like Payroll.
    - The cost chart highlights the period and says the year.
    - Changing the period keeps the selected inspector.
    - The Alaan input explains in words why it's month-only.
  - P&L:
    - The CSV exports the selected period.
    - Month by month highlights the period.
    - The Spend and Operating costs links keep the period.
    - Labels updated: What-if "Monthly forecast · based on …", and "Cash still to collect" says it means all open cash.
  - Marketing:
    - The Overview and Spend tabs keep the period.
    - Channel trends highlight a quarter.
    - Add charge defaults to the start of a past period.
    - The funnel and the Google monthly report say which period they show.
  - Reports: "Showing the latest 200 of N" when the list is capped.
  - Home:
    - The cars sparkline no longer drops to zero for future months.
    - Quick actions keep the period.
    - Cards say which period they show.
- **Phone and tablet layouts:**
  - Home:
    - On phones the secondary figures are rows in one panel.
    - On tablets Revenue gets its own row with the other three under it.
    - The daily charts no longer widen the page on phones.
    - Package mix stacks on tablets.
  - Marketing channel cards and the monthly report's table fit at 375px.
  - Team schedule:
    - Inspectors on a day off get a slim column at the end.
    - Times are compact ("1–2:30 PM").
    - The payment label is readable on teal.
  - Inspector fuel cards have higher contrast (a darker tray, an Alaan band) and the car's rate wraps instead of being cut off.
  - Inspector Today:
    - Section counts stay next to their headings.
    - The route no longer repeats the wait inside the drive step.
- **Bookings (13 fixes):**
  - The AI assistant's late replies can't overwrite the next customer.
  - Check availability failing offline no longer crashes the page.
  - Expired holds refresh once, and the countdown uses server time.
  - Links keep the filters.
  - Finish booking can't be closed mid-save, and its live check doesn't show a stale verdict.
  - Cancel hold asks to confirm.
  - Dialogs lock scroll and take focus.
  - The All bookings list is ordered by date and time.
  - Phones show the phone number on its own line.
- **Business pages (13 fixes):**
  - The invite option "Admin" is renamed "CEO — full access", so nobody gets CEO access by mistake.
  - `.catch` added to every remaining server-action call.
  - Payslips and tables show the capped fuel recovery (`fuelRecovered`).
  - Quick-add resets to One-off after saving.
  - The invoice dialog can't be closed while pending.
  - Totals and rows are rounded the same way.
  - "Sep", not "Sept".
  - Meal claims: a lost reply never deletes the receipt; phone photos are compressed under 1 MB.
- **Inspector and report flows (11 fixes):**
  - Photos are deleted from storage only after a save that no longer references them (`components/reports/photo-cleanup.ts`).
  - The status bar sits below the header.
  - A booking address shows in Inspection location.
  - A network error no longer turns Download into Print for good.
  - Removing a photo asks to confirm.
  - AI text doesn't overwrite typing: it offers Replace / Keep mine, with Undo.
  - "12,5" km is read as 12.5.
  - The search no longer drops a filter tapped mid-typing.
  - Tap targets are at least 36px.
- **Speed (low-risk only):**
  - The Daily staff cost range is computed once.
  - Scheduling reads team and pay facts in parallel.
  - My Jobs reads jobs and holds in parallel.
  - Held for backend time (needs real-database testing): caching the repeated whole-table reads. One Home render makes about 80–100 Supabase requests: `loadWorld` four times, revenue and Alpha reads repeated, and dispatch waterfalls.
- **Checks:** tsc and ESLint clean; 96 page loads × 4 roles with 0 failures; 100 phone and 25 tablet page views with no overflow and no console errors.

### 2026-10-14 (later) — Operating costs charts split by the client's categories (Fahad)
"Where it goes" and "Operating cost per inspection" used to show four buckets. Software, phone, insurance and admin were all in one "Other" slice (67% in October).
- **Charts:** they now show Fuel plus each of the client's categories (Vehicle, Tools & equipment, Software, Phone / data, Insurance, Office / admin, Other), each with its own colour.
- **Donut:** lists only the categories with spend that period, biggest first.
- **Bars:** the legend lists the categories used in the year.
- **Data:** `OperatingCostTotals.byCategory` (lib/operating-costs.ts `totalsOf`).
- **Labels:** these now match the client's: "Tools & equipment", "Office / admin", the "Recurring" column, "Variable" for non-monthly costs, and "One-off / variable" in Add cost. The P&L breakdown uses the same labels.
- **Summary panel:** keeps its four figures. The "Other" figure now says what's inside it ("Software AED 349 · Phone / data AED 250 · +1 more").
- **Ledger:** chips are coloured by category.

### 2026-10-14 (later) — AI in the booking check, step 1: it understands any location
Fahad asked to integrate the AI into the Bookings check (Quick availability) step by step, starting with what makes it "stronger to understand". Customers and the website are untouched.

**The problem:** travel estimates came from a table of about 60 area names. Any other location fell back to a 35-minute guess and could land in the wrong emirate, which changes the earliest start and the travel fee. That covered landmarks, buildings, dealerships, Arabic, typos and Maps links.

**What it does now (`lib/place-ai.ts`, `resolvePlace`)**, cheapest and most certain first:
1. **A Google Maps pin:** a full link, a short `maps.app.goo.gl` link (we read its redirect only), or coordinates. The result is exact.
2. **One of our known areas:** instant, no AI.
3. **The AI reads it, OpenStreetMap places it.** The AI turns the text into a map search (landmark → its area, Arabic → English, the emirate), and Nominatim gives the point and the emirate it's in.
   - If the coordinator named the emirate, the point must be in it.
   - If not, the map decides. The AI guessed Al Warqa was in Abu Dhabi.
   - We tested AI coordinates alone and they were 5–25 km off (Discovery Gardens near Al Barsha, Damac Hills near Dubai Hills), so they are never used.
4. **Otherwise rough:** the AI's nearest known area, or only the emirate. The line says to ask for the customer's pin.

**Where it shows:**
- **Quick availability:** the field takes "area, landmark, building — or a Google Maps link". A line under it says what it understood, e.g. "AI found it: Damac Hills, near Motor City, Dubai · map © OpenStreetMap". The engine checks from that point.
- **Finish booking:** opens with the clean address, the emirate and the same point, and its live re-check uses it. Editing the address to another place drops the point.
- **Inquiry assistant:** a Maps link in the customer's message wins; otherwise the place it read is resolved the same way.

**Safety:**
- Only a real pin is saved on the booking (`pinOf`). The inspector's Maps button goes to `location_lat/lng`, and the pay page treats a saved pin as "received", so an estimate must never pass for one.
- For a map-found place, the address gets "near <known area>" when one is within 3 km, so later dispatch can still estimate travel.
- Nominatim policy is respected: at most one request a second, an identifying User-Agent, results cached per instance, and "© OpenStreetMap" shown. No API key or env var is needed.
- The AI step has its own rate-limit bucket (`allowAiCall 'place'`) and is only asked when a pin or known area doesn't answer. Short-link expansion only fetches `maps.app.goo.gl`, `goo.gl/maps` and `g.co`.

**Also fixed:**
- Gulf Arabic times of day are read by rule: الصبح 9:30–12, الظهر 12–3, بعد الظهر 1–5, العصر 3:30–6, المغرب 6–7:30, المسا/الليل 6–9. The model had read العصر as midday.
- A booking's Maps search link no longer says "Dubai, Dubai".

**Tested** in the demo:
- Arjan, Damac Hills, Discovery Gardens, Al Warqa, Mall of the Emirates, "الشارقة النهدة", Al Nahda, Mussafah, Al Awir used car market, Ajman Corniche, Al Ain Mall and "Nissan showroom Al Ittihad road" all landed correctly.
- A Dubai Mall Maps link saved as an exact pin on the booking. An AI-found place saved no pin.
- An Arabic WhatsApp message read as Al Warqa, tomorrow 3:30–6 PM, with an Arabic reply.
- tsc and ESLint are clean.

**Next steps (one at a time, Fahad to confirm each):**
2. Inform customer: AI recommendation and reply for a typed Quick availability check, not only pasted messages.
3. Payment link message in the customer's language, asking for their pin when we don't have one.
4. Awaiting payment / Dispatch review: AI explains what needs doing and drafts the customer message (the engine still decides).
5. Rescheduling in plain words on a booking ("customer wants Thursday evening instead"): engine check, one-tap move and message.

### 2026-10-14 — Khalid's role is shown as "Admin", not "Manager" (Fahad)
The v456 mockup calls Khalid "Admin / Trainer", so every on-screen label now says Admin:
- the top-bar role, his Settings badge and profile line ("Admin · Inspector");
- Training ("Admin · Trainer") and Cash ("Admin · team cash holder");
- the CEO's Role toggle on a member page ("Admin / Trainer — runs the admin console and still inspects");
- the demo role switch ("Khalid · Admin / Trainer");
- every error and help line, such as "Only the CEO or the admin…" and "Follow up with the admin".

The CEO still shows as "CEO". Internal names are unchanged, so no migration is needed: access `'manager'`, the `is_manager` column, `ceo_set_manager`, `demo_as=manager`. The deploy-day Khalid seed (`is_manager = true`) is the same.

### 2026-10-13 (evening) — Design pass on every page (hierarchy, fewer boxes, contrast)
Fahad asked to apply the Home/Marketing treatment everywhere. The principles follow a talk on why AI-generated UI looks generic:
- hierarchy from importance, not symmetry;
- don't box everything (no card-in-card, rows of equal tiles, or tinted icon squares);
- no decoration that does no job;
- readable contrast (`text-secondary` for anything you need to read);
- tight spacing, bold only where it carries meaning;
- product-specific language.

Four designers worked in parallel, presentation only (no data, logic, URL or role-gate changes). I reviewed visually in dark, light, 375px and 800px.

**By area:**
- **Bookings:** one summary strip ("3 of 8 team slots left" as the hero; dispatch review red when waiting).
  - Awaiting / Dispatch lanes are rows with a coloured state edge; a live-hold countdown is the biggest figure.
  - Customer messages to send are on top; automatic activity is quiet.
  - The AI assistant result is one panel led by its Recommendation.
  - Day-strip track; All bookings as one table-like list; booking detail as one panel.
- **Field (phones):** on Today / My Jobs the next job's start time is the largest thing, with cash to collect right above the only gold "Start report"; 44px tap targets.
  - Reports is one list.
  - Training leads with "Waiting for your review".
  - Settings puts your profile first; the member page uses "Jobs today" as its hero.
- **Money:**
  - Cash: one summary with cash held as the hero; the month-end holder in full and inspectors as rows.
  - Alpha: "Ready to invoice" hero.
  - P&L: the What-if panel follows the theme (it was hard-coded dark).
  - Payroll: base + commission = **payout** − fuel.
  - My salary: Net payable hero.
- **Marketing + Operating costs:**
  - Inquiries: day summary with the count as the hero; fixed the "#"/"Time" column collision at 800–1000px.
  - Spend: the per-channel total leads.
  - Channel pages: Revenue hero.
  - Operating costs: the total is the hero; fuel cards are lighter.

**Shared fixes:**
- **`subtle` colour:** it was a hex var, so every `bg-subtle/NN` (35 uses) compiled to nothing. It now uses RGB channels (`--subtle-rgb`).
- **Header text:** PageHeader descriptions are readable.
- **Reports header:** fits 375px.
- **Top bar:** no overflow at md (the demo role switcher and full Log out show only where there's room).
- **Google agency report:** the card says it updates as you log, and lists what's not in it ("Not in this report: 1 Meta, 1 Referral"). The message was verified to update live.

**Checks:** tsc and ESLint clean; 96 page loads × roles with 0 failures; role gates hold; no element wider than the viewport at 375px on any page.

### 2026-10-13 (later) — Charts follow the period · instant click feedback · Marketing hierarchy
- **Home charts follow the period** (`chartBuckets` in lib/overview.ts):
  - Month = its days, Quarter = its 3 months, Year = Jan–Dec, All time = one bar per year, from the first year with data.
  - Revenue, Net profit and Cars inspected all use the same buckets.
  - Daily net profit = that day's revenue − an even share of the month's costs (elapsed days for the running month), so the days add up to the month. A footnote under the chart says so.
- **Instant click feedback** (`components/layout/LinkPending.tsx`, Next's `useLinkStatus`): desktop and mobile nav, the Business menu and the period ‹ › light up, and a slim progress bar runs at the top while the page loads; Month/Quarter/Year shows the bar during its transition.
  - Measured: feedback within ~8 ms of the click.
  - The wait users felt was dev-mode first-visit compiling plus no prefetch in dev.
  - `prod-local` launch entry (port 4002): a production build of the real app. Demo mode is deliberately off in production builds.
- **Marketing overview, hierarchy instead of equal cards:**
  - One summary panel, with **Customers acquired** as the hero (plus inquiries and conversion) and spend / cost per customer / ROAS split by dividers.
  - The **lead channel** (most spend, usually Google) gets the full card, without the tinted icon tile or boxed metric strip; the other channels are compact cards beside it.
  - Funnel blocks are wider, so they no longer truncate; table labels are brighter.
- **Marketing tabs:** Inquiries first (Inquiries · Overview · Spend). The Business menu opens Marketing on Inquiries, and the menu stays lit on every Marketing tab.

### 2026-10-13 — Home: Revenue hero + separate Revenue / Net profit charts (Fahad)
- **KPI row:** Revenue is the hero card (wider `1.5fr` column, 42px figure, teal tint); Net profit, margin and cars are slightly smaller.
- **Charts:** the combined "Revenue vs net profit" line chart (`TrendChart`, removed) is replaced by two bar charts, as in the client's reference but cleaner (`components/home/MonthBars.tsx`).
  - Last 12 months, compact axis labels.
  - The chosen period's months are in full colour, the rest dimmed.
  - Loss months drop below zero in red.
  - Tap or hover shows the month's figure, with margin on Net profit.
- **Rows:** sources · cars · package mix as three cards, then Per-Inspection Economics beside Quick actions.
- This reverses the Phase 1 decision to combine the two charts.

### 2026-10-12 (later) — Migrations 031–040 APPLIED to live; bug sweep; AI inquiry assistant
**Migrations.**
- Before applying, a reviewer checked 031–040 against the live database (team, bookings, existing function signatures) and the deployed old website and app. It fixed:
  - 031: re-runnable policies; invite links readable only by the CEO, otherwise the manager could redeem a pending admin invite.
  - 032: kept the old `admin_create_booking` safe without the slot index; revoked internal helpers; holds lock correctly.
  - 033: `pay_link_choose_time` only accepts offered times; `commit_link_payment` also locks the new day.
  - 034: inspectors can't write their own `travel_legs` directly, since km means money.
  - 035: an index name clash.
- Added after the code review:
  - 033: balance confirmations refuse cancelled bookings.
  - 037: `inspector_is_free` counts a shadowing trainee as busy.
- **Applied to project `jwslaqufrdoodsxasxnr` through the Management API, one transaction per file, in order 031 → 040.** Verified:
  - website RPCs exist once each with unchanged signatures;
  - `booking_slot_availability` works, and so does the live site's `/api/availability`;
  - no internal RPCs are granted to anon or authenticated;
  - new tables, columns, policies and the meal-receipts bucket are present;
  - existing bookings are intact;
  - every `.from().select()` column and `.rpc()` name in the app exists live.
- **Deferred to deploy day:** 031's Khalid seed (`update inspector_profiles set is_manager = true where role='inspector' and status='active' and full_name ilike 'khalid%'`). Run on deploy day: until the new app is live, the old deployed app would show him every report.

**Bug sweep** (three reviewers, about 35 fixes; details in their reports). Highlights:
- `admin_create_booking_v2` didn't store `deposit_aed` / `source_attribution` / `source_detail`, so deposit links couldn't charge. The action now writes them.
- The manager's own cash jobs skipped the cash gate (bookings and training).
- "Displaced" was wrongly flagged for holds that were only temporarily blocked.
- "Original time lost" notices came back after being handled.
- Unassigning a job was immediately re-assigned to the same inspector.
- Dispatch race; CEO auto-dispatched; 1000-row caps on schedule and ad-spend reads.
- Double-submit protection on Create booking and walk-in reports.
- Pay page: accepted arbitrary times; a balance paid twice (or after cash) is now refunded; "finishing up" could hang forever.
- Report editor: a false "previous session" banner after saving Travel or Source.
- Travel card: defaulted past a saved stop; ignored the home pin.
- Training reports counted as extra cars; Operating costs disagreed with Payroll and the P&L at month edges.
- Card fee charged on old manual bookings.
- Deleting a walk-in report now cancels its job.
- The manager no longer sees per-job fuel or commission in Marketing; commission is folded into the monthly report.

**AI inquiry assistant** (Bookings → top of Quick availability). Paste a WhatsApp message or call notes.
1. `readInquiry` (Groq, JSON, temperature 0) extracts location (in English, with the emirate), package, day, timing, vehicle, name, phone, source, dealer and what's missing.
2. The scheduling engine (`quickCheck`) decides what's possible.
3. `adviseInquiry` picks which feasible time to offer, gives reasons and flags, and drafts the WhatsApp reply in the customer's language (English or Arabic).

Safeguards:
- The reply may only mention engine-cleared times and never an inspector's name (`replyIsSafe`); otherwise it falls back to the template.
- Every step has a rule-based fallback for a Groq outage or missing key.
- Text passes `sanitizeModelText`; there's a per-user rate limit (`allowAiCall` 'inquiry').
- "Book …" opens Finish booking fully prefilled; "Put these in Quick availability" fills the form.

Files: `lib/booking-ai.ts`, `lib/booking-ai-types.ts`, `app/(app)/bookings/ai-actions.ts`, `components/bookings/v2/AiInquiry.tsx`.

**Deploy checklist (both repos are uncommitted):**
1. Deploy the website first (`/pay/[ref]`, webhook pay-link branch). Env: `REPORTS_APP_URL`, `DISPATCH_WEBHOOK_SECRET`.
2. Deploy the app. Env: `DISPATCH_WEBHOOK_SECRET` (same value); `GROQ_API_KEY` is already set.
3. Run the Khalid seed.
4. Remove `PayPageNote` ("payment page not live yet").
5. Click through as CEO, manager, inspector and trainee on real accounts. The demo can't exercise real-database paths.

**Open decisions (new):**
- Website SQL availability still offers Dubai 9:30 and has no long-distance travel buffer; the app's engine does have one.
- `free_inspector_for` can pick a trainee.
- Unassign sends the job back to dispatch.
- Home's "where customers come from" counts unpaid bookings; the P&L counts paid ones.
- P&L labels every invoice-paid job as "Alpha".
- Walk-in job creation failing gives no warning to the inspector.
- Admins can't redo a completed report without moving the booking back.
- Two places to enter Alaan.
- Inspectors only see their own reports.

### 2026-10-12 — Parity audit vs v456 + fixes; Operating costs brief
Five read-only audits compared every mockup page with the app, covering information, fields, rules and role visibility; looks were out of scope. What they found was then built, with three builder agents plus the coordinator. Checks: `tsc` and ESLint are clean across `app`, `components` and `lib`, and every migration parses. All 24 pages × 4 demo roles return 200, with role redirects checked in the page body.

**Fahad's brief (Operating costs):**
- "Came in via" → "Inquiry".
- Inspector fuel cards restructured:
  - Header strip for name and car.
  - Earned figures (work km → allowance).
  - A separate "Alaan card" panel, CEO only.
  - A "Daily staff cost" button that jumps down the page.
- New inline **Daily staff cost** section ("Jobs, commission & company travel"):
  - Inspector tabs via `?who=`, for the month viewed.
  - Reuses `DailyLedger`, which gained `title`/`eyebrow`/`controls`/`id`.
  - Commission is shown to the CEO only.
- Contrast pass: real information moves from `text-muted` (#727272, below AA on dark cards) to `text-secondary`. This covers the fuel cards, tiles, ledger headers, `DailyLedger` and the shared `CardTitle` sub.

**Built from the audit**
- **Home:** "Total cost per inspection" row; % share on each source.
- **Settings:** day off in the team list. The member page gains Jobs today / Next 7 days, the week's jobs, and "View schedule" (`/bookings?inspector=`).
- **Bookings:**
  - Marketing "Create booking" → `/bookings?enquiry=1&phone=&source=&attribution=#check`, which prefills Quick availability and Finish booking. `createManualBooking` fills a missing source from the latest inquiry for that phone (`inquirySourceFor`).
  - Home and empty-state "New booking" now go to the v2 flow.
  - Awaiting cards:
    - Vehicle line.
    - Bank transfer reference.
    - "TEMPORARILY DISPLACED — don't tell X yet" when a live hold has the time.
    - Per-method helper text.
    - Confirm transfer on every state.
  - Confirming a transfer is refused when the time is gone (v448).
  - Team schedule:
    - One-inspector tabs (`?inspector=`) and a date jump.
    - Hold blocks show the customer and vehicle, and who follows up (the manager calls; others go to the manager).
    - The capacity strip follows the chosen day.
  - Quick availability:
    - "Also possible" inspectors.
    - Soft-hold effect per alternative, plus a summary.
    - "Temporarily held" headline.
    - A stale answer clears when the inputs change; "Booking created — cleared" after a save.
  - Assign: Alpha jobs to the manager only (server + UI); the WhatsApp message carries price and deposit.
  - **Automatic activity** log: new `dispatch_events` table in 032, `lib/dispatch-events.ts`.
    - Records auto-assigned, sent to review, soft hold moved (`hold_inspector` re-pointed, customer time kept) and displaced.
    - Payment conflicts prevented come from `customer_notices`.
- **Customer pay page (website, local):**
  - Tap a listed time directly.
  - Separate "I'm flexible — closest time" button; the route no longer requires the flag.
  - Final page confirms the seller's number (last 3 digits only) and the pin were received. 033's `pay_link_state` returns `seller_phone_hint` and `pin_received`.
- **Walk-in jobs (D1):**
  - "Choose a package" asks how the customer paid (cash / card / transfer / invoice / no charge) and the price.
  - `lib/walk-in.ts` creates the job behind the report (`bookings.walk_in`, migration **040**) with the inspector, today's time, and cash collected on the spot.
  - Revenue, cash custody, the source question and the Travel card then work as for booked jobs.
  - The report's customer and vehicle are copied onto the job at completion, and the job's fields stay editable.
  - The scheduler plans no travel to or from a walk-in.
  - Trainees can't start walk-ins: the page points them to My Jobs and `createReport` refuses.
  - Best effort before 032/040: the report is created without its job.
- **P&L:**
  - Forecast payroll = fixed salaries + inspections × average commission (`getPayrollForecastBasis`), with "Total costs" including payroll. The seed AOV is per paid job.
  - Marketing split into channel sub-lines; operating costs split by category.
  - Month rows link to the month; the CSV gains a CAC column.
- **Alpha:**
  - Invoice a single non-Alpha customer report: migration **039**, `create_customer_invoice`, `kind`/`customer_phone` on `alpha_invoices`.
  - "Invoice" action on report cards (CEO/manager).
  - The uninvoiced batch counts every uninvoiced Alpha job.
  - The P&L counts a customer invoice as revenue when its report has no booking.
- **Cash:** an optional handover note even when the amounts match.
- **Payroll:**
  - Payout history per person.
  - Fuel credit and Alaan columns, plus a payslip link per row.
  - Gross subtotal; live recovery preview while typing Alaan (Alaan can now be entered here **and** on Operating costs).
  - The payslip lists customers and the completed count.
- **Marketing (migration 038):**
  - Job cost per car = fuel + commission + 2.9% card fee + AED 15 field extras, giving contribution profit everywhere plus a "How contribution is calculated" block.
  - Attribution by **job source**, with inquiry match as the fallback.
  - Google jobs table with travel, fuel, commission and trip cost; Google monthly report (copy / WhatsApp / PDF).
  - Cars-per-channel trend.
  - Creative/content, other marketing and **Shared** costs.
  - Per-job commission is shown to the CEO only; the manager sees "Fuel & inspector pay".
- **My Jobs / Training:**
  - **Trainee travel**: the session's job resolves through `training_session_id`, the trainee owes their own travel, and fuel uses their legs. 034 uniqueness is now per (booking, person, direction).
  - Fixed a live bug: travel was required before 034 existed.
  - Hold cards show the customer, vehicle and follow-up line.
  - Training card shows buyer and seller numbers plus Maps.
  - Comparison: photo evidence per difference, side-by-side vehicle details, both summaries, "N matching findings".
  - Reports CSV export.
  - Job cards:
    - Numbers as text.
    - Deposit lines.
    - Balance actions on any day.
    - A completed job shows "Report completed"; starting a duplicate report is refused on the server, for admins too.

**Migrations now pending, in order: 031 → 040**, with 032/033/034 edited this round. None are applied.

**Decisions to confirm**
- Inspectors and trainees see only their own reports; the mockup lists everyone's. Kept from the earlier rule.
- Alaan can be entered in two places (Payroll and Operating costs). Both write the same figure.
- Marketing contribution uses commission, which the manager sees only folded into trip cost.
- The duplicate-report guard also blocks admins: move the booking back to In progress to redo a report.

### 2026-10-10 — v456 build, part 3: cash custody, money modules, training sessions, Reports list (agents) + wiring
`tsc` and ESLint are clean across `app`, `components` and `lib`. Every page was curled for each demo role, and the key screens were checked in the browser.

**Cash control (035):**
- **Two stages:**
  - Inspectors hand over to Khalid weekly. Monday is the default; the day can't be anyone's day off, and Settings now refuses that clash too.
  - Khalid hands over to Ronit at month end.
- **Handovers:**
  - Partial handovers are allowed; oldest lots go first and a shortfall is spread proportionally.
  - Received can't exceed what was handed over.
  - Who may record each stage is enforced.
  - "Reconciled" (deposit: "Paid in full") is set only when the CEO receives the cash.
- **Database:**
  - `cash_transfers`, `cash_transfer_items` and `app_settings`.
  - `record_cash_transfer` RPC (locked, validated).
  - `bookings.cash_reconciled_at`, backfilled for the old handovers.
  - A trigger stops undoing a collection once its cash has moved.
- **Page:** one month at a time, stage-1 and stage-2 history, and the CSV export gains a Stage column.
- **My cash:** the inspector's view of the same.

**Money (036, `lib/fuel.ts`, `lib/meal-*`):**
- **Fuel allowance:** Σ travel-leg km × the car's AED/km. A day with jobs but no legs counts 90 km per job and is marked "Estimated". Payroll, Operating costs and P&L show the same figure.
- **Payroll:**
  - Recovery = max(0, Alaan − allowance), only when Alaan has been entered.
  - Net = max(0, gross − recovery) + approved meals.
  - Total staff cost = gross + allowance + meals.
  - The daily ledger replaces the "Cars this month" table.
  - Payslips gain fuel recovery and meal lines.
- **Meal claims:**
  - Up to AED 15, once a day.
  - Receipt bucket `meal-receipts`: 1 MB, JPG/PNG/PDF, de-duplicated by SHA-256.
  - The manager reviews the team's claims on his My salary; the CEO reviews the manager's (and everyone's) on Payroll.
  - My Jobs' meal-gap days link straight to the claim form.
- **My Salary:**
  - Tiles: Base, Number of jobs, Gross, Fuel recovery, Net.
  - Monthly fuel reconciliation, the daily ledger and the person's meal claims.
- **Operating costs:**
  - Inspectors and trainees get a scoped "my costs" view (their car and daily log, no company figures, no car editing).
  - A Daily log link on each admin fuel card.
  - Alaan is CEO-only in both the UI and the data.
- **P&L:**
  - Revenue by source.
  - Marketing split into ads vs agency.
  - Payroll includes meals; fuel is the allowance, counted once.
  - A deposit job counts its deposit until the balance is paid.
- **Marketing:**
  - "Cars inspected from Google" weekly ledger, on an activity basis and labelled as such.
  - A numbered cars list added to the WhatsApp agency text.
- **Fixed after the agent's review:**
  - A job's incoming drive that the previous job's "Next job" leg already covers is saved at 0 km and deduplicated on read, so it's never counted twice. The Travel card says "Already counted on your last job's travel".
  - `getTravelLegs` now surfaces real read errors (`assertRead`) instead of silently falling back to 90 km estimates.

**Training sessions (037):**
- **Assigning:** CEO or manager assigns a trainee to a booking, after checking the trainee's day off and job clashes. There are no shadow bookings; the trainee's schedule reads the sessions.
- **Reports:**
  - "Start my report" for both sides. A training report starts blank and every check must be answered: the editor shows a counter and no default Pass on those reports, and the server enforces it on completion.
  - Starting a booking's report links it to its session (`linkReportToSession`).
- **Trainer review:**
  - Per-difference decision plus a required reason, auto-saved.
  - Scorecard.
  - AI summary through Groq + `sanitizeModelText`, built from the trainer's reasons; editable.
  - Release with revisions.
- **Trainee side:**
  - Opening the feedback marks it in progress; each section must be acknowledged after expanding it, then the whole is marked read.
  - The trainer sees "Reading n/m" / "Read by …".
  - Re-release resets the acknowledgements.
- **Overview:** the 30-car trend with a metric picker, history cards, and the old derived pairs kept as read-only past pairs.
- **Wired:**
  - Trainees' training inspections on My Jobs and Today.
  - Sessions count as trainee busy time in dispatch (they travel there too).
  - Unread-feedback badge on Training (desktop) and on the Reports tab (phones).
- **Reports list:**
  - Month / Quarter / Year / All filter.
  - "Customer reports" / "Trainee reports" tiles that also filter.
  - Trainee cards link to Compare.

**Also:**
- The top bar says CEO / Manager.
- Settings badges read CEO / Manager / Inspector.
- On My Jobs, holds now sit below the jobs, which matters on phones.

**Migrations to apply, in order, only with Fahad's approval:** 031 roles + homes → 032 scheduling engine → 033 payments → 034 travel legs → 035 cash custody → 036 meal claims → 037 training sessions.
- 036 needs 031.
- 035 and 036 add triggers or constraints on `bookings` / storage.
- After 032–033, deploy the website's `/pay` page and webhook. Set `DISPATCH_WEBHOOK_SECRET` on both, and `REPORTS_APP_URL` on the website.

### 2026-10-10 — v456 build, part 2: inspector side, report Travel card, website pay page
**My Jobs and Today** (`lib/my-day.ts`, `components/today/*`):
- Automatic dispatch runs first, so a job paid moments ago shows up.
- **Payment holds on my time** (hard or soft): shown so the inspector knows, but they're never travelled to.
  - Follow-up line: Khalid (manager) calls the customer; everyone else "follows up with the manager — don't contact the customer".
- **The day's route** from the engine: leave home at…, drive, wait nearby / home break, drive home, the meal-allowance hint and warnings.
  - Shown as Today's route on Home, and under each day in My Jobs.
  - Each job shows how to get there.
- **Seller / showroom call button** (when the customer gave it).
- **Deposit balance:**
  - A "Balance AED X" chip.
  - Copy balance link, and "Balance collected in cash" (033 `confirm_balance_cash`), so the cash joins Cash control at the balance amount.
  - An unpaid balance never blocks the report.
- **Manager nav:** with 8 entries it shows icons only below 1536 px.

**Report editor:**
- **Job card:** customer, when, vehicle, package, payment and source, plus the location with a Map link (`lib/report-job.ts`, `components/reports/JobCards.tsx`).
- **Locked fields:** for inspectors, the customer fields, date/time, make/model/year and location are read-only; admins can still edit.
- **Times:** the time select uses quarter hours.
- **"One missing customer detail":** for a new, non-Alpha, non-training customer whose job has no source, the client's 10 options plus a detail where needed.
  - Returning customers keep their first source.
  - Saved on the booking through the service role after checking the assignee.
- **Travel card** (v310):
  - "Where did you come from?" — Home / Last job / Last stop / somewhere else.
  - "Where are you going next?" — Next job / Fuel / Lunch / Masjid / Wait / Personal / Home.
  - Live km and minute estimates; "The estimate is wrong — enter km" (with a reason).
  - Saves two legs through the atomic `save_job_travel` RPC (034), so a retry on bad signal replaces them rather than duplicating.
  - Saved view: "Ajman → Business Bay → Fuel stop · Al Quoz · 44.9 km in · 7.8 km out".
- **Completion** of a job-linked report needs the source (when asked) and the travel. Both the editor and `completeReport` check this (`jobCompletionError` in `lib/report-job.ts`).
  - Travel is owed only when the job's own inspector completes the report. This includes Khalid on his jobs; the CEO finishing someone else's report isn't blocked.
  - Travel isn't required until migration 034 exists (`travelLegsReady`).
  - If the job context can't be read, completion isn't blocked.
- **Checklist:** "+ Note" and "+ Photos" on passed items (v310: a note or photos on any status).
- **Checked in the demo:** started a report from My Jobs as Fahad, saw the Job card and saved travel, and changed the next stop to a fuel stop.

**Booking detail page:**
- Method-specific payment line (deposit and balance, bank transfer confirmed or waiting), source, customer timing, the payment hold and who it's on, the Dispatch review reason, assigned by (automatic or staff), and "originally asked for".
- Exact pin and seller number, with an admin editor (`SellerDetailsEditor`, 033 `admin_set_booking_details`).
- The booking-protocol pop-up is rewritten to v456: hard / soft holds, no second hold, automatic dispatch, priorities, travel limits. Step 6 is "Payment confirms".

**Website** (`Websites/Crescent Car Checks`, local, uncommitted — self-serve checkout untouched):
- `/pay/[ref]` (`app/pay/[ref]/page.tsx`, `components/pay/PayPanel.tsx`, `lib/pay-link.ts`), one link for everything:
  - pay now while the hold is live (countdown);
  - "available when checked, not reserved" once it's soft;
  - pick another time if it was taken, behind the "I'm flexible" consent (same booking, no new hold);
  - share the exact pin (map) and the seller's number after paying;
  - pay the deposit balance later;
  - done.
  - Bank-transfer bookings get transfer instructions.
- **API routes:** `/api/pay/[ref]/checkout` (the amount always comes from the database), `/time` and `/details`, rate-limited.
- **Card payments:**
  - Booking and deposit payments authorise only (manual capture). The webhook runs `commit_link_payment` (033), which takes the capacity lock BEFORE marking the booking paid.
  - If the time is still free it captures; if someone else took it, it cancels the authorisation, so the card is never charged, and the customer update is queued.
  - Replays are safe: a booking already paid by the same payment intent is captured, one paid by a different intent is cancelled.
  - The balance captures straight away.
  - A link checkout that expires does NOT cancel the booking; it stays a soft hold.
- **Dispatch on payment:** the webhook calls the app's new `/api/dispatch` (shared secret).
- **New environment variables:**
  - website: `REPORTS_APP_URL`, `DISPATCH_WEBHOOK_SECRET`;
  - app: `DISPATCH_WEBHOOK_SECRET`.
- Website `tsc` and `eslint` are clean.

**Running in parallel (agents):**
- Cash custody (035)
- Money: travel-leg fuel, payroll net / meals / daily ledger, My Salary, employee operating costs, CEO-only Alaan, P&L by source, Marketing Google ledger (036)
- Training sessions + Reports list (037)

### 2026-10-10 — v456 build, part 1: roles, travel model, scheduling engine, bookings, payments
**Fahad's brief (Home, Marketing, Operating costs) — done:**
- **Home:** the "Per car" card is now "Per-Inspection Economics", with its rows reading "per inspection".
- **Marketing → Channel trends:** clicking Google, TikTok or Meta shows only that channel. Clicking it again, or "Show all", brings all three back.
- **Operating costs:**
  - "Total operating costs" sits on the right on desktop (first on phones).
  - The Inspector fuel card is simplified: one card per inspector with their car, AED/km, work km and fuel allowance.
  - Car editing moved to a single "Edit car" / "Add car" button. The dialog asks "A full tank costs" and "A full tank lasts".
  - The formula strip and the 7-column table are gone.
  - Alaan spend and recovery show for the CEO only.

**Roles (031):**
- `is_manager` flag: Khalid's is set by the migration. `is_admin()` covers the manager; the new `is_ceo()` guards payroll and Alaan.
- Session: `access` is ceo / manager / inspector. The manager gets an admin profile, the way the developer does.
- The CEO only: Payroll, P&L, payslips, invites and team access, plus the Home business overview. The manager gets Today.
- New `/my-jobs` (`/bookings` redirects inspectors there).
- Role-aware desktop and mobile nav; the Business menu filters per role.
- Member page: a Home base form (area + optional pin), and a CEO-only Manager toggle.
- **Demo:** a "Preview:" role switcher in the top bar (CEO / Khalid manager / Fahad inspector / Abdullah trainee, via the `demo_as` cookie), and a demo team on Settings.

**Travel model** (`lib/travel.ts`): the mockup's area table (plus 9 common areas), road factors 1.28 in town and 1.15 on highways, peak-hour speeds, and `estimateDrive()` — the one place the Google Routes API slots in later.

**Scheduling engine** (`lib/scheduling.ts`, pure):
- **Hard checks:** day off, overlap, reachable from the previous job (or from home and from now, for today), reaches the next job, Alpha → manager, jobs 5–6 only with tight legs, never a 7th.
- **Ranking:**
  - efficiency minutes (direct = drive + wait + 0.5 × wait over 60 min; home break = drives + 20; jobs 5 and 6 cost +10 and +20)
  - then a similar band (≤ +10 min and ≤ +AED 5 of fuel)
  - then fairness (0.55 / 0.25 / 0.10 / 0.10)
- **Quick Availability:**
  - Exact: alternatives within ±2 h first, and an earlier "better fit" when the inspector would wait an hour or more.
  - ASAP: today only.
  - Window: cleanest route in the window.
  - Any time: up to 18:00; moves later only when that's ≤ 60 min later and saves ≥ 30 min, with the soft-hold trade-off.
  - Window and Any time cost soft holds +5 when moved and +25 when displaced.
- **Soft-hold status** is derived (soft / displaced / no slot); nothing is stored for it.
- **`planDay()`** builds the day: leave home, drive, wait nearby or a home break (≥ 120 min at home and ≤ 30 min extra driving), drive home, meal-allowance gaps and warnings.
- A node test on a sample day behaved as specified.

**Bookings (032, 033, data layer, UI kept in our style):**
- **032:**
  - Any quarter-hour start; the company-wide slot index is dropped.
  - `hold_inspector`, a hard hold of 30 min. Holds turn soft instead of being cancelled; they're swept only once the start time passes.
  - Capacity-checked RPCs: `admin_create_booking_v2`, `commit_booking_assignment`, `hold_booking_capacity`, `move_booking_time`, `settle_paid_capacity`.
  - `confirm_booking_paid` no longer assigns Khalid.
  - `customer_notices` table.
  - The website's four RPCs keep their signatures.
- **033:**
  - Payment methods: online, bank transfer, cash, deposit, invoice.
  - Deposit and balance fields, bank-transfer confirm, cash amount, seller phone, location URL.
  - The source attribution + detail columns.
  - Pay-page RPCs.
- **Data:** `lib/schedule-data.ts` (team as crew, bookings as items, `runAutoDispatch`, run as the service role so it sees the whole team) and a rewritten v2 section of `lib/bookings-data.ts`.
- **UI:**
  - Quick availability on the engine, with why-chips, soft-hold impact, alternatives and the Compare inspectors table.
  - Finish booking: 5 methods, the deposit picker, the bank note and the client's 10 source options. Cash and invoice are assigned straight away.
  - Awaiting payment: hard / soft / displaced / no-slot cards, link age, "follows up with the customer / with the manager", Confirm bank transfer, Extend hold by 30 mins, Check availability that moves the same booking, Cancel hold.
  - Customer updates panel: wa.me plus Mark handled.
  - Dispatch review replaces "Needs an inspector".
  - Proportional team timeline (1 px per minute, 9:00–22:30): drive, wait and home blocks, payment-reminder lines, jobs this month.
  - The Assign panel shows real drive minutes.
- **Checked in the demo:** every awaiting state, a displaced hold's auto-message with three alternatives, the Dispatch review reason, the Compare table, and creating a deposit booking on Abdullah.

**034 travel legs + `lib/travel-legs.ts`** (reads and day chains; the demo builds its chains from the demo jobs). The report's Travel card is next.

### 2026-10-10 — Client mockup v456 received: what changed since v280
The client iterated from ~v280 to v456 in ChatGPT, adding about 175 patch blocks: ~22.7k lines added and ~1.3k removed. The set of pages is the same. Most of the new size is CSS density tweaks. The real rule changes are below. Line numbers are in `crescent-admin-console-v456.html`. Later patches override earlier ones, so what's described here is what runs last. Nothing was built from this yet.

**The client's written spec.** Three explainer pop-ups on Bookings (L36629–36996) are the nearest thing to a written spec:
- "Travel-home & break logic"
- "Scheduling engine — Quick Availability + Automatic dispatch"
- "Payment holds"

The older "View payment-hold protocol" pop-up (L37141+) contradicts them. We follow the newer ones (v443).

**1 · Bookings become automatic dispatch with a real scheduling engine (biggest change)**
- **What blocks an inspector:** confirmed jobs, the inspector's own **hard hold**, and paid-but-unassigned jobs on their provisional inspector. **Soft holds block nothing.**
- **Hold lifecycle** (now a fixed 30 min, no 15/60 option):
  - A hard hold sits on a specific inspector.
  - When it expires it becomes a soft hold. If the slot is gone, the soft hold is displaced or needs a recheck.
  - It is `expired_unpaid` once the requested start passes.
  - An admin can "Extend hold by 30 mins", but only after a live check.
  - A customer returning on an expired link gets **no second hold**. The page runs a live check, then a server-side atomic capacity lock at payment, and the first to pay wins.
  - **Who follows up:** Khalid calls customers on his own holds. Other inspectors "follow up with manager" and don't call the customer.
- **Quick Availability:**
  - 15-min grid.
  - Earliest start 9:30 for Ajman, Sharjah and UAQ; 10:00 for Dubai and long-distance areas. Latest start 21:00.
  - Timing modes:
    - **ASAP:** today only.
    - **Exact:** if it doesn't fit, offers the 3 closest feasible times within ±2 h.
    - **Window:** cleanest route inside the window.
    - **Any time:** optimises the day and moves later only when that is ≤60 min later *and* saves ≥30 min. It caps at an 18:00 start, which conflicts with 21:00.
  - Exact and ASAP may override soft holds. Window and Any time try to keep them, and move a soft hold to another inspector before displacing it.
- **Hard checks:**
  - working day;
  - no overlap;
  - reach from the previous job and to the next job;
  - the first job of today can't start before now plus the drive from home;
  - jobs per day: 4 is the target, job 5 or 6 only if the adjacent legs are ≤25 min or ≤18 km, job 7 or more never;
  - Alpha → Khalid only;
  - trainees (Abdullah) are now in the pool.
- **Ranking:**
  - Feasibility first.
  - Then **efficiency minutes**:
    - going direct = drive + wait + 0.5 × (wait − 60);
    - going home = drive back + drive out + 20;
    - the first job costs the drive from home;
    - jobs 5 and 6 add 10 and 20 minutes.
  - Then fairness, but **only within 10 min and AED 5 of the best option**: 0.55 × jobs today + 0.25 × jobs in 7 days + 0.10 × jobs yesterday + 0.10 × 7-day commission.
  - This reverses our workload-first `rankInspectors`.
- **Auto-dispatch:**
  - Runs on payment, and when a cash or invoice booking is created. **Cash and invoice bookings are assigned immediately.**
  - With no feasible inspector, the job becomes `dispatch_review` and admin is alerted.
  - Swaps and re-plans (v365) exist but are switched off.
  - The manual Dispatching panel is gone.
- **Break / home rule:**
  - A home break needs ≥120 min physically at home *and* ≤30 min extra driving versus going direct.
  - Otherwise: drive to the next job's area and wait nearby.
  - No next job: drive home.
  - The break starts when the inspection *and its report* are done.
  - The same calculation must drive dispatch, the timetable and My Jobs.
- **Meal allowance:** for a gap ≥2 h where a home break isn't allowed: up to AED 15 once a day, with a dated receipt. Approved claims are paid through payroll; Ronit approves Khalid's.
- **Timetable:**
  - Proportional, 9:00–22:30.
  - Drive, wait and rest blocks.
  - Purple hard-hold and grey dashed soft-hold cards.
  - "(N jobs this month)" per inspector and "target 4" per day.
  - Paid-but-unassigned jobs aren't drawn: the code says "no separate lane".
- Abdullah's home moved from Ajman to Sharjah, and admins can edit home locations.
- **Conflicts with our build:**
  - D3 isn't built: we still use 5 fixed slots, and the website RPC treats a slot as taken for the whole team.
  - `HOLD_MINUTES [15,30,60]`.
  - `expire_stale_holds` cancels a hold instead of soft-holding it.
  - `reholdBooking` and the `ProtocolDialog` copy say "hold it again".
  - Our holds have no inspector attached.
  - `confirm_booking_paid` hard-assigns Khalid, with no live recheck or lock.
  - The manual Needs/Assign lane and the Unassigned column.
  - **D5 v1 "rule-based, no travel" no longer meets the client's hard checks.** We need home bases plus at least an area-pair travel estimate before the Routes API.

**2 · Payments: 5 methods and a specified customer pay page**

| Method | Hold / link | How it is confirmed | Dispatch |
|---|---|---|---|
| Online | 30-min hold, `/pay/CCB-…` link | Stripe only. There is no manual "payment received" button. | Automatic once paid |
| **Deposit** (new) | 30-min hold, same link | Stripe takes the deposit: AED 50, 100 (the default) or a custom amount below the price. The balance is paid later through the same link, or as cash in My Jobs, where it enters cash custody. | Automatic once the deposit is paid |
| **Bank transfer** (new) | 30-min hold, no link. The booking ref is the transfer reference. | An admin presses "Confirm bank transfer received", which runs the live check and lock. | Automatic |
| Cash | No hold | The cash gate, as before. The mockup labels cash an "ADMIN OVERRIDE". | Assigned at once |
| Invoice | No hold | Later | Assigned at once |

- **Awaiting-payment cards:**
  - 5 states: active hold, displaced, overdue with no slot, overdue on a soft hold, and released.
  - Each card shows "link sent X ago · hold expired Y ago".
  - Four ready-made `wa.me` customer messages for capacity conflicts.
- **Customer pay page (v432, L40433–41005).** This is probably the missing `crescent-customer-visualiser-v251.html`, but only the link checkout; the header still links to v251.
  1. Shows package, total, appointment, general area and any deposit split. Pays by Apple Pay, Google Pay or card.
  2. If the hold has expired but the time is still free: "available when checked, not reserved".
  3. If the time is gone: up to 3 alternatives that name the inspector, plus "I'm flexible" behind a consent checkbox. Picking one moves the **same** booking and keeps the original time.
  4. **After paying:** the exact pin and the seller/showroom phone are required, then "You're all set". For a deposit, the same link becomes the balance page.
- "Payment reminders" (v449) are only labels on the timetable and My Jobs. Nothing is sent to customers on a timer.
- **Schema we'd need:**
  - `payment_method` gains `bank_transfer` and `deposit`.
  - Deposit and balance fields: amount, balance paid at, how it was paid, and who collected balance cash.
  - `payment_link_sent_at` kept separate from the hold time.
  - Capacity state, original requested time, flexible-consent time, and `displaced_by`.
  - Who confirmed a manual payment, and when.
  - `seller_phone`, `location_url` and the details status.
  - A `customer_notices` table.
  - A server function that takes a capacity lock and marks the booking paid in one step.
  - Note: `amount_paid` is stored in fils.

**3 · Travel is now a daily chain of legs, and fuel money depends on it**
- **Where it's captured:** only in the Report Builder, after Start report. My Jobs only reviews it.
- **"Where did you come from?"** A Maps search, prefilled from the last stop, previous job or home.
- **"Where are you going next?"** One of: Next job, Fuel stop, Lunch / meal, Masjid for prayers, Venue to wait for next job, Personal matter, Home.
- Saving writes 2 legs per job (incoming and outgoing). **A report can't be saved until its incoming leg is saved.**
- In the job builder, km come from Maps only. There's no manual km.
- **Fuel allowance** = Σ leg km × car AED/km. AED/km = tank cost ÷ range, default 200/500 = **AED 0.40/km**.
  - **Every leg counts**, including home, personal and prayer legs.
  - A day with jobs but no legs falls back to 90 km per inspection.
- The end-of-day review and "Confirm day" (v290–v310) can no longer be reached in the final My Jobs.
- **Conflicts with our build:** we planned one route-km figure per report (`routeKm()` in `lib/operating-costs.ts`, `fuelCredit` in `lib/payroll.ts`). The client's model is per-inspector, per-day legs.
- **Schema we'd need:**
  - a `travel_legs` table: inspector, date, sequence, from and to (with place id and lat/lng), leg type, km, distance source, booking links;
  - inspector home bases, shared with dispatch.
- **Offline-safe saving:** legs must save idempotently, one incoming and one outgoing per booking.

**4 · Report Builder, My Jobs and the Reports list**
- **Builder:**
  - The job context is read-only: customer, phone, vehicle, price, package, payment, date and inspector. Our `ReportEditor` lets inspectors edit customer fields.
  - A one-time source prompt appears only for a new, non-Alpha customer whose job has no source. It has 10 options split into paid and organic. Referral, Other and B2B ask for a detail. Returning customers keep their first source.
  - The checklist has 9 sections and 37 checks. A note and photos are allowed on any status.
- **My Jobs (final v388):**
  - One day at a time.
  - A timeline that includes the inspector's own hard and soft holds.
  - Job cards show buyer and seller/dealer numbers, Open in Google Maps, cash-to-collect, and the deposit balance with "Copy balance link" and "Balance collected in cash".
  - The travel and break instructions aren't shown, even though the spec says they must be.
- **Reports list:**
  - Month / Quarter / Year / All period filter.
  - Two big tiles that also filter: "Customer reports" and "Trainee reports". They count reports, not cars.
  - Customer cards have Preview and Invoice; trainee cards have Compare.
  - Needs D7's `report_role`.

**5 · Money modules**
- **Roles:** Payroll and P&L are **CEO-only** (Ronit). Khalid (admin/trainer) gets My Salary. We need a CEO/owner role separate from admin.
- **Payroll:**
  - Net payable = max(0, gross − fuel recovery) + approved meal claims.
  - Total staff cost = gross + fuel credit + meals.
  - The page is a daily ledger: jobs, commission, work km, fuel allowance.
  - Commission excludes trainee and training-shadow jobs.
  - New: a `meal_claims` table.
- **Alaan (v456, the newest change):**
  - A CEO-only month-end panel with one AED input per inspector.
  - Each card previews the route-based allowance and the recovery, = max(0, Alaan − allowance).
  - A blank input means "Not entered", which gives 0 recovery.
  - This matches our `fuel_card_spend`; only the role gate differs. Recovery stays empty until travel legs exist.
- **Operating costs:**
  - Inspectors and trainees get their own scoped view: their own car and their own ledger.
  - The mockup lets them edit their own tank cost and range, which changes their own recovery. Question for the client.
  - The commission column is for audit only and isn't counted in the cost total.
- **Cash control: two-stage custody.**
  - Stage 1: Fahad and Abdullah hand over to **Khalid weekly**. Monday is the default; CEO or admin can change the day, but only to a day all three work. Only Khalid confirms.
  - Stage 2: Khalid hands over to **Ronit on the last day of the month**. Only the CEO confirms.
  - Partial handovers are allowed. Received ≤ handed over (no overage). A shortfall is spread proportionally across jobs, oldest first, and needs a note.
  - "Reconciled" only happens when Ronit receives the cash.
  - The page shows one cash month at a time.
  - **Conflicts with our build:** our 1st/15th `nextHandoverDay` (that schedule now applies only to Alpha billing), `cash_handovers.booking_id unique` (allows only one stage), any admin can receive, and our batch rule puts the difference on the last job.
  - **New schema:** `cash_transfers`, `cash_transfer_items`, a current holder per booking, the weekly-day setting, and `cash_collected_amount` for deposit balances.
- **P&L:**
  - Revenue is grouped by source (Google, TikTok, Meta, Other, Alpha). Marketing is split into ad spend and agency/content. The payroll line includes meals.
  - The mockup's fuel line double-counts: per-inspection km plus legs. Don't copy that.
  - v328 sets September to **85** cars; our same-car rule finds 93. Question for the client.
- **Marketing:**
  - A Google-only weekly "Cars inspected from Google" ledger, plus a numbered list added to the WhatsApp agency text.
  - It counts **inspections done that week**, not the week's enquiries that converted (ours, `getWeeklyAgencyStats`).

**6 · Training: an explicit session comes before the reports**
- **Setting up a session:**
  - CEO or admin assigns a trainee to a confirmed booking. The main inspector is the booking's assignee. The trainee's availability is checked.
  - Two consecutive CCR numbers are reserved.
  - The trainee gets a zero-price shadow job in My Jobs. We'd read sessions instead, so bookings stay clean.
- **The two reports:**
  - A trainee can't submit without a session. **Every checklist item must be answered on both reports.**
  - The comparison is built once, when both are in.
- **Trainer review:**
  - Per difference, the trainer picks "Khalid right", "Abdullah right", "Both acceptable" or "Needs re-check". **A reason is required.**
  - Release stays disabled until every difference is reviewed. Releasing wipes the old free-text feedback box.
- **Trainee side:**
  - Sees nothing until release, then New → In progress → Viewed.
  - Must acknowledge every section after opening it. There's a nav badge and a banner.
- **Reporting:**
  - A scorecard: similarity, missed major/minor, false major/minor, severity errors, and so on.
  - A 30-car trend chart with an 11-metric picker.
- **The "AI summary" isn't AI.** It is template text that ignores the trainer's decisions; build a real one, through Groq and `sanitizeModelText`.
- **Conflicts with our build:**
  - Our pairs are inferred from completed reports. The reference is the earliest non-trainee report, where theirs is the booking assignee.
  - The trainee sees the comparison before release.
  - We allow 3 or more people per car.
- **Schema:**
  - `training_sessions`;
  - `report_role` and `training_session_id` on reports;
  - `training_reviews` (item decision plus reason);
  - feedback releases and acknowledgements.
- Backfill the 57 historical pairs as sessions with no booking.

**Mockup bugs and dead code: don't copy them**
- A paid job in dispatch review blocks every inspector.
- Any time caps at 18:00 while the latest start is 21:00.
- Paid-but-unassigned jobs aren't shown on the timetable.
- My Jobs drops the travel and break instructions.
- The two hold pop-ups contradict each other.
- The P&L double-counts fuel.
- Extending a hold resets the "link sent" age.
- The "Next job" leg is recorded twice (a phantom 2 km leg).
- The Reports search placeholder promises plate and VIN, but search doesn't check them.

**Open questions added for the client:** see Open questions #9–#30.

### 2026-10-08 — Full debug sweep (4 code audits + a page-by-page browser pass)
**Money and data correctness:**
- **Same-car rule** (`lib/same-car.ts`): reports now pair when VINs match, or when plates match and one side has no VIN. Before, an inspector who typed the VIN and a trainee who typed only the plate counted as 2 cars, which doubled commission and Alpha billing. Different VINs still never join.
- **Payroll:**
  - Suspended staff leave the running month and later; past or already-paid months stay.
  - A real read failure now shows the retry screen. Before, it showed zeros or "Pay not set up".
  - "Paid" lines show "AED X still owed" if the month changed after Mark paid, and Outstanding includes it.
  - Payslips and Mark paid use the same span as the Payroll page, so they agree on who led a car.
  - Developer test reports never earn commission.
  - Amounts keep their fils.
- **Like-for-like comparisons:** a running period ("1–8 Oct") is now set against the same days of the month before.
  - Payroll is pro-rated by day for any partly covered month.
  - Monthly costs only count once their day has come.
- **Marketing:**
  - An inquiry matches the earliest booking it led to. Before, bookings were in random reference order.
  - Returning customers are found even when the stored phone has spaces or dashes.
  - The 30-day duplicate rule is enforced on the server too, with "Log anyway" sending `force`.
  - Overall ROAS uses paid-ad revenue only.
  - The inquiry drawer and the list agree on Booked.
  - Back-log dates are validated.
- **Cash:**
  - The CSV formula guard only lets genuinely numeric cells through.
  - A real failure in the cash jobs read no longer falls back to a list that could show handed-over cash as held.
- **Alpha:**
  - Generate invoice now defaults to include overdue jobs, which the "Ready to invoice" tile already counts.
  - The table footer reads "All uninvoiced".
  - Printed invoice lines read in chunks and surface errors.
- **Reports read errors:** a failed read of completed reports now surfaces instead of silently cutting the car count.

**Inspector / bookings:**
- Unassigning a job no longer strips the inspector from their draft.
- Local numbers (`050…`) are turned into `971…` for Call and WhatsApp.
- **Dispatch queue:** a paid job whose day passed unassigned goes to the end of the queue. There are no recommendations outside the loaded schedule window.
- Reopening a report moves its booking back to In Progress, and "done" follows the linked report.
- Report locations no longer repeat the emirate.
- `/bookings/schedule` survives a malformed date.
- Cash and invoice bookings say "Cash · AED X to collect" / "Invoice" instead of "Paid at".

**Training:**
- **Pair pages:**
  - A chained pair (more than 2 days apart) opens instead of giving "page not found".
  - Bad ids give "page not found", not an error page.
  - Inspectors can't open two trainees' pair by URL.
- **Scores:**
  - "Most missed" counts only missed items.
  - The lead's redo replaces their first report.
- **Wording:**
  - One-sided sections say so.
  - "Items disagreed" shows its full breakdown (missed / over-called / graded differently).
  - "Show all items" updates the subtitle.

**UI:**
- **Tablet widths (768–1279px):** the top nav shows icons only, so no page scrolls sideways.
- **Reports on phones:** the filters wrap.
- **Charts:**
  - Tapping a month on the Home trend chart selects it; before, a tap toggled it straight off.
  - Hover cards stay inside the chart on phones.
- **Home:** the "Cars inspected" bars highlight the whole chosen quarter or year.
- **Saving and errors:**
  - Server-action calls that could crash the page on a dropped connection now show a message: Mark collected, Handover, Alpha, Start report, follow-up, delete charge and invite.
  - "Try again" on the error page re-fetches data (`unstable_retry`).
  - The invite form resets properly.
- **Keyboard:**
  - Esc closes the inquiry sheet.
  - The DatePicker returns focus to its button.
- **Readability:**
  - The light-mode "In Progress" badge is readable.
  - The ROAS / CAC labels say "paid-ad".
  - "Use expected · AED X" replaces the "Matches expected" link.
  - Alpha invoice history shows readable dates.

**Not changed (decisions or demo-only):**
- **Capacity:** "Team slots left" can exceed what the company-wide one-booking-per-slot index allows. This is decision D3.
- **Demo-only:**
  - The demo's separate stores give booking links on Cash and Marketing that 404, and car counts that don't match jobs.
  - Settings lists only the demo profile.

### 2026-10-08 — Business backlog: cash batch handover, Alpha paid date + aging, cost edits, error surfacing
No migrations. Everything works in demo mode too.

**Cash control:**
- **Hand over all:** each person in the holdings strip with cash gets a "Hand over all" button. The dialog lists their held jobs and the total expected. It takes one "Received" amount (prefilled, with "Matches expected"), Received by (defaults to you), and a required reason when the count differs, plus the same second "Record AED X — short AED Y?" confirm.
  - **Saving:** one `cash_handovers` row per booking in a single insert, so it's all-or-nothing. The server re-reads every booking and checks it is still cash, collected, held by that person and not handed over.
  - **The difference:** it goes on the most recently collected job. A shortfall bigger than that job spills back onto the job before it, so no row is ever below AED 0 (`lib/cash-batch.ts`). Every other job is recorded as matched. The reason is saved on the row(s) that carry the difference, with "(batch of N, short AED Y in total)". The dialog shows where it will land before you save.
- **Undo collection** (admin): under the Collected time on each held job. A confirm dialog, then `cash_collected_at / _by` are cleared and the job goes back to "Cash to collect". Only while the cash is held: once handed over, it's refused. Admins can update bookings directly (RLS `bookings_update_admin`), and a handover saved at the same moment puts the collection back.
- **History:** a 30 days / 90 days / All filter (`?h=`, default 90 days), showing up to 200 rows. **Export CSV** (`/cash/export?h=…`, admins only) has every row in the period, with customer, car and note.

**Alpha:**
- **Mark paid** opens a dialog with the payment date (themed DatePicker, Dubai today by default, not before the invoice date, not in the future), saved to `paid_at`. Paid invoices show "on 3 Oct" in the history.
  - **No payment reference:** 027 has no column for it, so it was left out.
- **Receivables aging strip** under the tiles: Not sent yet (drafts) · 0–30 · 31–60 · 61–90 · over 90 days. Invoices have no due date or terms, so age is counted in days since the invoice date.

**Operating costs:**
- **Edit** in each row's "···" menu: a dialog with the same fields as quick add, validated by the same server rules. Dates can't be in the future, now enforced on add too.
  - **Monthly costs:** an edit changes every month the cost was charged, and the dialog says so. A stop month that would now come before the start is refused.
- **"Added by <name> · <date>"** under each description (`created_by`, 025).
- **Monthly costs stop at the current Dubai month.** "This year" in October now counts Jul–Oct, not Jul–Dec.

**Error surfacing:** a new `assertRead()` in `lib/supabase/fetch-all.ts`. A missing table or column still reads as empty; any other read error throws to the retry screen.
- **Where it applies:** Operating costs (costs, cars, Alaan spend, team, inspections), Marketing (inquiries, bookings, spend), Alpha (reports, invoices, lines) and the P&L / Home money reads (bookings, spend, operating costs, Alpha).
- **Still quiet:**
  - the P&L's side figures (cash to collect, blended CAC)
  - period-picker floors
  - the phone check
  - the inquiry drawer's booking match

**Client to confirm:** Alpha payment terms (so aging can count days past due), and whether a payment reference is needed (a small migration).

### 2026-10-08 — Inspector side: Today, My Jobs and the cash gate
**Inspector Home ("Today")** (`components/today/InspectorToday.tsx`, data in `lib/my-day.ts`):
- **Next job** as the hero: time and "starts in …", car, customer, package, address with Directions / Call / WhatsApp (wa.me), and a **Cash to collect** callout on cash jobs.
- **Later today** and **Tomorrow** lists, plus a link to anything after tomorrow.
- **This month:** cars inspected (one per car, same-car rule), commission so far (from Payroll), and cash I'm holding (from Cash control).
- **Drafts to finish**, oldest first; anything untouched for 24 h is flagged red.
- Admins still get the business Home. In the demo, `/dashboard?as=inspector` previews Khalid's view.

**My Jobs** (`/bookings` for inspectors, `components/today/MyJobs.tsx`): jobs grouped by day (Today, Tomorrow, then by date), the last 14 days folded away below. Each job has its one action: Start report, Continue report or View report.

**The client's cash gate** (`components/today/StartJobButton.tsx`): starting a cash job opens "Collect cash before starting" with the amount, customer, vehicle, booking and who holds the cash. "Cash collected · AED X" records the collection (the `confirm_cash_collected` RPC) and opens the new report; "Not collected yet — go back" cancels. On a later-day job the button is disabled, since cash can only be confirmed on the day.

**Start report from a job** (`createReportFromBooking`):
- The assigned inspector can now start their own job's report; before, only admins could.
- The server re-checks the assignment and the cash gate.
- Inspectors can't update bookings (RLS), so the booking link is written with the service role after those checks.
- The booking detail page shows the same button to the inspector.

**Completing a report completes its job:** the linked booking moves from New / Confirmed / In Progress to Completed (`report_sent`). It's best effort and never blocks completion.

**Navigation and Reports:**
- Inspectors see "My Jobs" instead of "Bookings", the client's name for it.
- The Reports filter adds **Alpha** (`report_brand = 'alpha'`). Standard / Premium now exclude Alpha reports, and Comprehensive is marked legacy.
- Report cards show an Alpha badge.

### 2026-10-08 — Training (`/training`, from the client's Training page)
- **Data:** built from existing data only (`lib/training.ts`, demo in `lib/training-demo.ts`).
- **Paired inspection:** a car (same-car rule) with completed reports from two or more different people.
- **Reference:** the earliest report by someone whose payroll `pay_role` isn't trainee. Each other report is compared against it.
- **Scores:**
  - **Agreement** = items with the same answer ÷ items both answered (checklist and paint map).
  - **Issues caught** = of what the reference flagged, how many the other flagged too. This is the number that separates people, since most items are passes on both reports.
  - Verdicts (recommendation and condition) are compared separately.
- **Dashboard:** month control, KPI strip, a card per trainee (agreement trend, most-missed sections) and the pair list.
- **Comparison (`/training/{refId}_{otherId}`):**
  - an agreement ring, both inspectors side by side, and the biggest gaps
  - critical findings only one side recorded
  - collapsible sections showing only the differences, with a "Show all items" switch
- **Access:** admins see every pair. Inspectors see only their own pairs, read through the service client.
- **Navigation:** desktop has a Training link. Phones reach it from the Reports header.
- **Not built (needs a table):** trainer decisions ("Khalid right / Abdullah right / Re-check") and written feedback.
- **To confirm:** the agreement colour bands (green ≥95%, amber ≥90%).

### 2026-10-07 — QA sweep (code + visual) and fixes
**Home glitches:**
- **KPI sparklines** spilled out of their cards when an amount was wide. They now sit in the label row (top right), with the amount full width below.
- **Revenue vs net profit:** when no costs exist (profit = revenue), the profit line is dashed and a note says why.

**Code review fixes:**
- **Bookings list:** "All bookings" / My Jobs returned the 300 OLDEST bookings. It now takes the newest 300, shown upcoming-first, and hides abandoned checkouts.
- **Payroll:** report reads are paged (the 1000-row cap would drop commission), and the primary inspector is deterministic (date, then completed_at, then id).
- **1000-row cap fixed elsewhere:** Alpha reports / invoice items and Operating-costs inspections are paged. The Marketing returning-customer check filters in the DB.
- **Alpha bookings:** a report created from an Alpha-sourced booking gets `report_brand='alpha'`.
- **Developer role:** can be a cash "Received by" (list + server check).
- **Marketing revenue:** uses `amount_paid` (promo codes), as P&L does.
- **Times:** paid-at and last-active times are shown in Dubai time.
- **Cash:** the next handover is "today" on the 1st / 15th.
- **Reports:** deleting an invoiced report shows a clear message instead of a raw FK error.

**Visual review fixes:**
- **Phone width (375px):** no sideways page scroll on Marketing (grid with no column set) or Bookings (date filter inputs). Fixed:
  - Operating costs: "Monthly" was hidden.
  - Home: net profit was clipped, and the KPI and quick-action grids are now single-column below `sm`.
  - P&L: What-if tiles were truncated.
- **P&L table:** "excl. payroll / before payroll" headers only show when NO month has payroll.
- **Text:**
  - true minus on Home margins
  - missing percentages show "–", not "– %"
  - the hero says "No comparison with … yet"
  - "totals are for all time" in lower case
  - chart legend amounts no longer wrap
- **Schedule:** the "Unassigned · assign" link opens the assign panel.
- **Light-mode contrast:**
  - Gold, green, blue and amber TEXT is darkened in light mode only. Fills and buttons keep the brand gold, and the printable report is excluded.
  - Muted text was raised in both themes (light #6e6e6e, dark #727272).

**Waiting on decisions (SQL):**
- **One booking per time slot company-wide** (index 007 + `booking_slot_availability`) caps the business at 5 jobs a day. This is tied to D3, the flexible time model.
- **`confirm_booking_paid` auto-assigns Khalid**, so website-paid jobs skip Dispatch.

### 2026-10-07 — Migrations 023–030 APPLIED to the live database
Applied to the Crescent Car Reports project (`jwslaqufrdoodsxasxnr`, not the website project) in order, each in its own transaction, with Fahad's go-ahead. All succeeded.

**Verified:**
- **New tables:** all 12 exist with RLS on and policies attached.
- **New columns:** bookings' payment_method / customer_source / cash_collected_at / cash_collected_by, and inspector_profiles.day_off.
- **Functions:** confirm_cash_collected, create_alpha_invoice, and the new is_admin.
- **Policy:** `bookings_select_cash_holder`.
- **Roles:** Fahad Baber → `developer`. Fahad hafiz stays an inspector.

**Advisors:** nothing new beyond the expected items.
- **Security:** the authenticated-callable SECURITY DEFINER RPCs (which check the caller inside) and the pre-existing anon-callable `is_admin()`.
- **Performance:** INFO-level notes about unused and unindexed indexes on the brand-new tables.

There is no `supabase_migrations` history table on this project; migrations have always been run by hand.

**Next, with real data:**
- Enter salaries and rates in Payroll.
- Log costs in Operating costs and ad spend in Marketing.
- Record cash with "Mark collected" on cash jobs.

### 2026-10-07 — Calmer charts + Developer role
**Home "Revenue vs net profit" (`components/home/TrendChart.tsx`):** back to the Figma look, with dark revenue and a soft area, a gold net-profit line, and a ring on the latest month.
- **Line shape:** monotone curves (no overshoot), and gaps where a month has no data.
- **Hover / tap / keyboard:** a guide line, a card with revenue, net profit and margin, and the legend switches to that month. The old `LineChart` and its per-point pills were removed.

**P&L "Month by month":** the per-month profit/loss pills and "Revenue" text labels are gone. Months with cars but no money draw nothing.
- **Revenue tick:** shown only in loss months (where the bar top stops being revenue).
- **Hover card:** restyled to match Home's.
- **Comparison labels:** quarter/year labels now carry their year ("vs 1 Jan–7 Oct 2025").

**Developer role** (migration `030_developer_role.sql`, NOT applied):
- **Database:** `role` gains 'developer', `is_admin()` accepts it, and the migration moves the developer account by email. **Check the email before running.**
- **App access:** `getSessionUser` hands a developer an admin profile (`developer: true`), so every admin check applies. The top bar and Settings say "Developer".
- **Team lists:** developers are excluded from the dispatch team and inspector pickers (`.neq('role','developer')`). Payroll, cash and operating costs already list `role = 'inspector'` only.
- **Settings:** a separate "Developer" section in the team list, with a teal Developer badge.

### 2026-10-07 — Bookings: one page, in the client's order (tabs removed)
`/bookings` (admin) is now one page, following Reference.html (`data-page="bookings"`) top to bottom:
1. **Capacity strip** (`CapacityStrip.tsx`): today's date, slots left per inspector with a 4-dot bar, team slots left, Awaiting payment, and Needs an inspector. The last two jump to their lanes; on phones it becomes a 2-column grid.
2. **Quick availability** (`EnquiryCheck.tsx`): inspection location, job type, Day (Today / Tomorrow / Pick date with the themed DatePicker) and the client's **customer timing**:
   - Exact time
   - Time window
   - ASAP (always today)
   - Any time

   The footer shows the client's 7-step booking workflow, plus the payment-hold protocol. On the server, `findAvailability` gained `pick: 'earliest'` + `window`, and the action validates both.
3. **Awaiting payment | Dispatch**: two lanes. Dispatch is paid jobs in payment order ("assign customer 1 first"). The old "Today's jobs" lane was dropped because the team schedule shows today.
4. **Team schedule**: inline (`#schedule`). Its day links keep you on the schedule.
5. **All bookings** (`#all`): filters no longer jump the page to the top. P&L's Revenue drill-down links here.

**Removed:** `BookingsTabs.tsx`, `getCapacityToday`. The inspector "My Jobs" view is unchanged.

### 2026-10-07 — Autonomous audit pass (Business + Home)
Three read-only audits checked every Business page and Home against Reference.html and normal finance-software practice. Payroll is being built from the Figma design in parallel.

**Cash control:**
- **Payment method:** a cash or invoice booking whose payment method fails to save is now cancelled with an error. It no longer silently becomes "online".
- **Cancelled bookings:** collected cash on a booking cancelled later stays visible ("Booking cancelled") until it's handed over.
- **No future collection:** a job can't be marked collected before its inspection day (UI, server action, and the RPC in 026).
- **Admin on an inspector's behalf:** admins can mark collection, and the holder stays the inspector who was on site (RPC in 026).
- **Reassigned bookings:** a new policy, `bookings_select_cash_holder` (026), lets an inspector still see a booking whose cash they hold after it's reassigned.
- **Handover form:**
  - "Received by" defaults to the signed-in admin, with a "Matches expected" quick-fill.
  - A count that doesn't match needs a reason (saved in `cash_handovers.note` and shown in history), plus a second "Record AED X — short AED Y?" confirm.
- **My cash on phones:** cards with a full-width Mark collected button, Overdue / Today / Tomorrow chips, readable dates, and the 4 steps folded into "How cash works".

**Marketing:**
- **Revenue:** uses P&L's money-in rule (paid / manual / invoice, collected cash, inspected by today).
- **Same-day bookings:** they link to an inquiry logged later that day, and "returning" means a past inspection only.
- **Last touch:** one booking credits only the latest inquiry.
- **Social ROAS:** TikTok and Meta ROAS use paid-ad revenue only.
- **Followed up:** includes "Called (no answer)", as the client counts it.
- **Labels and links:** the spend tile is relabelled, the funnel rate can't pass 100%, the channel jobs table marks unpaid jobs, and "View charges" keeps the channel.

**Data:**
- **Row limit:** `lib/supabase/fetch-all.ts` pages through the 1000-row PostgREST cap. It's used for reports, inquiries and bookings.
- **One read per request:** reports are read once per request (React `cache()`).

**Alpha:** defaults to the latest closed 1st/15th cycle ("Ready to invoice" tiles and dialog default). The open cycle shows as "in progress", and each uninvoiced job is tagged Ready, This cycle or Overdue.

**Home:**
- "Where customers come from" is filled from `bookings.customer_source` plus Alpha jobs. It shows "–" until migration 024 is applied.
- Trend lines break at months with no data instead of bridging them.

**Operating costs:** shows "–" instead of "Within credit" when no Alaan figure is entered, and Alaan save errors appear inline.

**Payroll built** (from the Figma design):
- **Routes:** `/payroll` (All staff + one person), `/payroll/payslip/[staffId|all]` (printable), and the inspector's `/my-salary`.
- **Data:** migration `029_payroll.sql` (written, NOT applied), `lib/payroll.ts`, `lib/payroll-demo.ts`.
- **Who earns commission:** the primary inspector is the earliest non-trainee author in a same-car group. `pay_role` lives in `payroll_settings`, since `inspector_profiles` has no trainee flag.
- **Settings history:** changes apply from the month viewed onward.
- **P&L:** payroll (gross) now feeds P&L and Home. The running month carries only the base salary earned so far (by day).

**P&L:**
- **Revenue:**
  - Uses `amount_paid` (fils ÷ 100) for paid online bookings, so promo discounts count.
  - Skips bookings tied to ANY Alpha report in a same-car group, and every Alpha-sourced booking, so Alpha work counts once through its Alpha job.
  - Bookings are read with paging.
- **Per-car figures:** now per PAID job (the client's AOV basis), on both P&L and Home.
- **Comparisons:** a running period is compared with the same days of the previous one ("vs 1–7 Sep"). This affects Home, P&L and the Marketing deltas.
- **What-if:** seeded from the last complete month, with the client's fallbacks (60 jobs, AED 325, AED 32 fuel, AED 600 other).
- **Waterfall:** labels link to their source pages, with short labels on phones.
- **Hero:** shows "per paid job" and "N paid jobs · N cars inspected".

**Home:** the net margin change is shown in percentage points. The chart header says which period its totals cover, and the sources card says "Jobs by source".

**App-wide:** `app/(app)/error.tsx` (retry screen), and `isMissingSchema()` so real read errors surface instead of rendering zeros (Cash so far).

**Checks:** tsc and eslint are clean. Every Business page and Home was checked at 375px (no sideways scroll), plus desktop.

**Still open (next pass):**
- **Operating costs:** soft delete (needs a column).
- **Alpha:** void / credit note, a payment reference on Mark paid (needs a column), a fuller printable invoice (bank, address, TRN), and invoicing non-Alpha customers.
- **Marketing:** an automatic monthly agency fee, card fees in contribution, and a daily chart in Month view.

**Open questions for the client (from the audits):**
- **VAT / TRN on invoices:** revenue is likely above the AED 375k registration threshold.
- **Alpha pricing:** a price per inspection, or one rate per invoice?
- **Report-setup cash confirmation:** the client's mockup has a "Cash collected?" gate inside the report.
- **Google agency fee:** should it be an automatic monthly retainer?
- **Card fees:** 2.9% card fee in channel contribution.

### 2026-10-07 — Business → Payroll: designed in Figma (follows the client's structure)
Figma page **Payroll** (`120:2`) has two frames:
- **All staff** (`120:3`)
- **One person** (`122:205`). Inspectors see this same view, read-only, as "My salary".

**The client's rule (Reference.html, `payrollRecordsForMonth`):**
- **Gross** = base salary + eligible cars × commission per car + bonus − deductions.
- **Net payable** = gross − fuel to recover.
- **Fuel to recover** = Alaan petrol − fuel credit.
- **Who earns commission:** the primary inspector only. Trainee and shadow reports never do, and a car shared with a trainee counts once (lib/same-car.ts).
- **Per month, per person:** paid / outstanding, a payslip PDF, and a payout history.

**All staff frame:**
- staff tabs (All staff · Khalid · Fahad · Abdullah) and an "X of 3 paid" pill
- 4 tiles: net payable, base salaries, commission, outstanding
- a "How pay is worked out" formula strip
- a staff table with **Mark paid** on each row and a totals row
- payout history by month, with a paid bar

**One-person frame:**
- **Payslip card:** net payable, plus a line-by-line breakdown from base to net, with Payslip PDF and Mark paid buttons.
- **Pay settings card** (admin only): salary, rate per car, and this month's bonus, deduction and reason.
- **Cars this month:** each car at its commission. Cars shared with a trainee are marked "+ Abdullah shadowing".

**Summary strip (revised after review):** the 4 tiles and the formula strip became one connected strip, in the client's order:
1. Base salaries
2. **+** Commissions
3. **=** Payroll payout
4. **−** Fuel to recover
5. Total staff cost (goes to P&L)
6. Outstanding payroll, with a paid bar

Each number carries a one-line note saying how it's made. The "1 of 3 paid" pill was removed, since Outstanding now shows it.

**Simplified from the mockup:** the 10-stat grid per person became one payslip-style breakdown. "Total staff cost" moves to P&L as the payroll line.

**Data notes:**
- No salary or payout history exists yet, so it starts from whatever month the admin first enters.
- "Fuel to recover" shows "–" until route km are recorded, same as Operating costs.

### 2026-10-07 — Home review fixes
**Cars inspected:** one car is one inspection however many reports describe it.
- **The rule** (`lib/same-car.ts`): reports match on VIN, or on plate when there's no VIN, and count once if they're within 2 days of each other, whichever inspectors filed them.
- **Who uses it:** Home, P&L, Alpha billing (one billable job per car) and fuel costs.
- **Before:** reports only counted once if they shared the VIN *and* the exact same date.

**Real money on Home:** revenue, net profit, margin and the per-car figures now come from the P&L rules (`getHomeMoney` + `withHomeMoney` in `lib/pnl.ts`). Before, Home showed "–".

**Revenue vs net profit chart:**
- a dot on every month
- a net-profit AED pill on each point: green for profit, red for a loss
- an "AED 0" line when there's a loss
- hover text with both numbers for each month

**% change fix:** the change is divided by the size of the previous number, so a shrinking loss reads as "+" (an improvement).

**Where customers come from:** the order is Google, TikTok, Alpha / B2B, Meta, Referral, Other, using the same colours as the Marketing pages.

**Quick actions:** replaces the Customers / Lifetime strip, which needed customer data that 90% of reports don't have. The tiles are New booking, Log an inquiry, Cash handovers, Add a cost, Alpha invoice and Profit & loss.

**Navigation:** Business is now the second tab (desktop and mobile). Picking TikTok or Meta on an inquiry pre-selects "Paid ad".

### 2026-10-07 — Sliding period pill (Figma motion) + navigation lag fixes
**The motion.** It comes from Fahad's Figma motion study (Marketing page, `115:638`, "Rectangle 2"). The selected pill slides and stretches to the new option over 913 ms, with the curve cubic-bezier(0.34, −0.02, 0, 0.99).
- **Code:** `components/ui/useSlidingIndicator.ts`, used by `PeriodControl` and the compact `Segmented` bar.
- **Width, not scale:** the pill animates its width instead of Figma's scaleX, so the corners stay crisp.
- **No flash:** the pill doesn't flash before hydration.
- **Reduced motion:** honours `prefers-reduced-motion`.
- **Steady labels:** `SteadyLabel` stops the labels shifting sideways when they turn bold.

**Lag fixes:**
- **Instant tab feedback:** Period tabs switch instantly (`useOptimistic` + `router.push`). Before, they sat still until the server answered.
- **Fewer database waits:** the admin check, the period's "first month" lookup and the page data now load in one parallel round (`loadPeriod` in `lib/overview.ts`). Before, they ran one after another. This applies to Home, Marketing (overview, spend, channel), Operating costs, P&L, Alpha and New booking.
- **Inquiry names:** the logger's name on each inquiry is embedded in the same query, removing one more round trip.
- **Loading skeleton:** `app/(app)/loading.tsx` shows the moment a page link is clicked, and Next prefetches it.

**Dev setup:**
- `dev-demo` now builds into `.next-demo` (`NEXT_DIST_DIR`), so it can run next to the normal `dev` server.
- Next added `.next-demo` type paths to `tsconfig.json` by itself.

### 2026-10-06 — All designed pages built (not committed; migrations 023–028 NOT applied)
`tsc --noEmit` and `eslint app components lib` are both clean. Every page was checked in the demo (`dev-demo`, port 4001) at 1280px and 375px, in both light and dark mode.

**What was verified in the browser:**

| Page | Verified |
|---|---|
| Operating costs | Adding a cost updates the tiles and the total. |
| Cash control | Mark collected moves the cash into "held". Confirming a handover records the difference (a −19 test). `?as=inspector` shows the "My cash" view. |
| Alpha | Generating an invoice for 15–30 Sep produced INV-2026-003: 6 jobs, AED 2,394. The printable invoice page renders. |
| P&L | The v2 hero, waterfall and what-if work. Month by month has a chart/table toggle, and quiet months read "No activity". CSV export works. |
| Bookings v2 | **Board:** the 3 lanes render. One-click assign removes the job from "Needs an inspector" and updates the next recommendation. **Enquiry check:** returns up to 3 closest times, skipping full days. Picking a time opens Finish booking prefilled. **Finish booking:** cash, invoice and online all work; a cash booking saved at the package price (AED 399), unassigned. **Other tabs:** the Schedule tab has a column per inspector, a day-off block and the now-line. All bookings works. |

**Fixes made during review:**
- Operating costs: a `<dialog>` was nested inside a `<p>`, which caused a hydration error.
- P&L: an empty month showed "Profit + AED 0"; it now reads "No activity".

**Assumptions to confirm with the client:**
- **Alpha rate:** AED 399 by default, editable on each invoice.
- **Payroll:** not built yet, so P&L is labelled "before payroll".
- **Fuel credit:** shows "–" because route km aren't recorded (`routeKm()` is a hook for later).
- **Revenue:** P&L counts bookings that are paid, manual or invoiced, by inspection date, plus Alpha jobs. Uncollected cash and future-dated bookings are excluded.
- **Payment link:** `crescentcarcheck.com/pay/<id>` doesn't exist on the website yet. The UI says so wherever a link is sent.
- **Website auto-assigns Khalid:** the website's payment confirmation (`006_bookings.sql`, around line 436) assigns Khalid to every paid booking. In production, "Needs an inspector" will mostly stay empty until that's changed.
- **Finish booking doesn't assign:** a new booking goes to "Needs an inspector" even though the dialog shows a recommended inspector. Should it assign straight away?
- **Demo data:** each module has its own demo store, so numbers don't tie across pages in preview (for example P&L revenue against 0 cars inspected).

**Before going live:** review migrations 023–028, then apply them in order.

**Not built yet** (from the mockup): Payroll; the inspector Today / My jobs / My salary flow; Training; changes to the Reports list and report setup; Settings → team.

### 2026-10-06 — Building the designed pages: groundwork
**Shared groundwork (lead):**
- Migration `024_booking_payment_method.sql`: `bookings.payment_method` (online / cash / invoice), `cash_collected_at/_by`, `customer_source`.
- Optional fields added to `lib/booking-types.ts`.
- `components/business/PageHeader.tsx`, `lib/business-pages.ts`.
- **Nav:** a Business dropdown (Marketing · Operating costs · Cash control · Alpha · P&L) for admins and **My cash** for inspectors. On mobile, a Business tab leads to the `/business` hub.

**Modules being built in parallel**, each with its own migration (written, not applied):

| Module | Route | Migration |
|---|---|---|
| Operating costs | `/operating-costs` | 025 |
| Cash control / My cash | `/cash` | 026 |
| Alpha + printable invoice | `/alpha` | 027 |
| Bookings v2 (board / assign / schedule / finish booking) | `/bookings` | 028 (`day_off`) |

P&L follows once Operating costs exposes `getOperatingCostTotals`.

### 2026-10-06 — Bookings v2: UX restructure (v1 kept as "superseded")
Fahad: v1 was messy because every section of the client's page was stacked into one long page. v2 keeps every feature but reorganises it.

**Tabs:** Today · Schedule · All bookings, with today's capacity per inspector in the tab row (e.g. "Khalid 2 of 4 left", "Abdullah day off").

**Today board `103:3`:**
- **Enquiry check** is a single search bar: Where · Job (90 / 120 min) · When · **Check availability**. The result is one line ("2:00 PM is taken · closest times …") with clickable time pills (★ best), each of which opens Finish booking.
- **Board with 3 lanes:**
  - **Awaiting payment:** countdown bar + Copy link; expired cards in red with Recheck slot.
  - **Needs an inspector:** in payment order, recommended inspector + reason, Assign / Options.
  - **Today's jobs:** time block, customer, place, inspector, status (Confirmed / Alpha / Cash due).
- The lane headers carry the counts, so v1's stats strip is gone.
- The workflow strip and payment-hold protocol moved behind a "How booking works" link.

**Assign panel `105:2`:** a right drawer with the job facts.
- "Choose who goes" lists the inspectors as **selectable cards**:
  - Best fit is pre-selected, with its route chain (previous → this job → next, with drive times) and ✓ reasons.
  - The others show a clash or day-off badge, travel time and load.
- Footer: **Assign Fahad & send on WhatsApp**.
- This replaces v1's heavy dispatch cards and the separate compare / override.

**Schedule tab `105:405`:** the team timeline as its own view, with the day strip.

The Finish booking dialog (`101:3`) still applies; it opens from a time pill or New booking.

### 2026-10-06 — Bookings: designed in Figma (follows the client's page)
Figma page **Bookings** (`98:2`). P&L v2 also gained a **Month-by-month table view** (`97:2`, Table toggle on).

**Admin frame `98:3`, in the client's order:**

1. **Header:** Preview customer checkout · **Manual booking**.
2. **Quick availability ("Close the enquiry"):**
   - Inputs: location (Google Maps) · job type (Standard / Premium 90 min, Alpha 120 min) · date (Today / Tomorrow / Pick) · customer timing (ASAP / Exact / Window / Any) · requested time + AM/PM · **Check availability**.
   - Result shown in the *Not available* state, with nearby-time options (best one marked).
3. **Booking workflow strip:** the 7 steps with done / current state, plus a link to the payment-hold protocol.
4. **Stats strip:** slots per inspector · total · awaiting payment · needs assignment.
5. **Awaiting payment** cards:
   - Live hold: countdown chip + progress bar (gold under 10 min), holding inspector, payment link + Copy, Send on WhatsApp, Cancel hold.
   - **Expired hold:** red; "slot no longer reserved, not charged"; **Recheck original slot** / Copy same link / Cancel.
6. **Dispatching tool (AI operations)**, in payment order:
   - Each card: number badge, location / time / date tiles, a **recommended (or reserved-at-payment) inspector**, the **route chain** (previous → this job → next), reason chips, Assign + Compare.
   - Card 1 is expanded to show the comparison (status / travel / today) and an **Override** with a conflict warning.
   - A notification-rule note sits under the cards.
7. **Daily team schedule:**
   - Day strip with load dots, and tabs Calendar / All schedules / per inspector.
   - Side-by-side 9 AM–10 PM timeline: a day-off column, job blocks (time, customer / car, package chip, location), a **dashed gold block** for a slot held for payment, gap / travel hints, and a "now" line.

**Finish booking dialog `101:3` (the client's fields):**
- Customer: phone, name, vehicle.
- Package and editable final amount.
- Payment method cards (Online / Cash / Invoice-B2B), with hold 15 / 30 / 60 min for online.
- Date, time, source, location, timing (attending / flexible dealership).
- A live "Still available · Fahad · 3:30 PM" re-check.
- **Create & copy payment link · AED 399**.

### 2026-10-06 — P&L v2: a more visual direction (frame `91:2`, next to v1 `89:3`)
Same numbers as v1, presented visually:
1. **Hero band (dark teal):** a 64px net profit figure with chips (vs last month, margin, per car). A **margin gauge** with a target. On the right: revenue, total costs, and cash still to collect.
2. **Waterfall "From revenue to profit":** Revenue → Marketing → Payroll → Fuel → Vehicle/tools → Overhead → **Net profit**. Floating bars with dashed connectors, AED on top and % of revenue below. It replaces v1's profit statement and cost breakdown.
3. **Revenue mix donut**, plus **"Where each inspection's money goes"**: average price / cost / kept, and a 30px split bar by cost line (unit economics, blended CAC in the subtitle).
4. **What if…:** sliders for the 5 assumptions, and a dark result card (forecast net profit, margin, per car, "this month so far vs forecast" bars, revenue / payroll / costs).
5. **Month by month:** grouped revenue / cost bars with a gold net-profit line (labelled points), and a Chart / Table toggle (the table keeps the client's columns).

### 2026-10-06 — Business → P&L: designed in Figma (follows the client's structure)
Figma page **P&L** (`89:2`), frame `89:3`. It has the period control and Export CSV.

**Tiles:**
- Revenue · Total costs · **Net profit** (teal hero) · Net margin · Cars inspected · Net profit per inspection.

**Profit calculation:**
- Revenue, then − Fuel, − Marketing, − Payroll, − Vehicle/tools, − Other overhead, down to **Net profit**.
- Each line names the page its number comes from.

**Cost breakdown:**
- A stacked bar (with profit as the last segment).
- Each cost line shows its % of revenue and AED amount; then total costs.

**Revenue breakdown and Unit economics:**
- Revenue: Premium / Standard / Alpha-B2B / Other, each with inspection count, a bar, AED and %.
- Unit economics: AOV · cost per inspection · net profit per inspection · blended paid CAC.

**Forecast / scenario:**
- Assumptions: inspections · AOV · marketing · fuel per inspection · other operating costs.
- Forecast: revenue · payroll (fixed + estimated commission) · total costs · **net profit + margin**, with the payroll formula line.
- Reset assumptions.

**Monthly history:**
- Month · Cars · Revenue · Marketing · Payroll · Operating · Total costs · Net profit · Margin.
- A red or green edge per month.

**Additions beyond the mockup:** the "vs actual so far" line in the forecast, and the source label on each P&L line.

### 2026-10-05 — Business → Alpha: designed in Figma (follows the client's structure)
Figma page **Alpha** (`76:2`). Alpha uses gold, the same as Home.

**Overview frame `76:3`:**
- Header with **Generate Alpha invoice**.
- Billing-cycle note: invoice on the 1st for the 15th–end of last month, and on the 15th for the 1st–14th. Shows "Next invoice: Wed 15 Oct · 1–14 Oct".
- **6 tiles:** Alpha inspections (month) · Current Alpha batch · **Current batch value** (highlighted) · Invoices issued · Outstanding (draft + sent) · Paid.
- **Uninvoiced inspections:** Date · Report · Vehicle · Amount, with a "Ready to invoice AED –" footer and a Generate button.
- **Alpha account summary:** jobs all time · billable value all time · most recent invoice · current uninvoiced batch.
- **Invoice history:** Invoice # · Customer · Date · Coverage · Jobs · Total · Status (Draft / Sent / Paid chips) · PDF / Mark paid. Filter All / Draft / Sent / Paid.

**Generate invoice dialog frame `77:2`:**
- Customer (Alpha Worldwide / other) · Invoice number · Billing preset dropdown (cycles / custom) · From–To · Status (Draft / Sent / Paid) · Manual single report · Description.
- Live **invoice preview** of the included inspections, with the total.
- Generate button showing the total.
- Note: reports on an invoice are locked from other invoices, so nothing is billed twice.

### 2026-10-05 — Business → Cash control: designed in Figma (revised to follow the client)
Figma page **Cash Control** (`70:2`). First pass was rejected by Fahad because it drifted from the client's layout. It was rebuilt to match the mockup's structure, keeping only the visual polish.

**CEO / admin frame `70:3`:**
- The 4 explainer steps (Collect → Inspector holds → Handover 1st/15th → Reconciled).
- 4 tiles: Cash to collect · **Cash held by team** (highlighted) · Next handover · Handover cycle.
- A per-inspector "holds" strip and the "How to read this" line.
- **Cash to collect from customers:** Date · Reference (booking) · Customer/car · Inspector · Amount due · "Inspector confirms cash when starting report". The job count and total sit in the header.
- **Inspector cash awaiting handover:** team / per-inspector held summary, then **per-payment rows**, each with *Amount handed over* input + *Received by* (Ronit/Admin) + **Confirm handover**.
- **Recent cash handovers** per booking: Date · Booking · Collector · Received by · Expected · Received · Difference.

**Inspector frame `74:292` ("My cash"):**
- Same steps; tiles *My cash to collect* / *Cash I am holding* / Next handover / Handover cycle.
- *My cash jobs to collect* (only theirs).
- *Cash I am holding*: Collected · Booking · Customer/car · Cash I hold · Next handover.
- *My recent handovers*.

### 2026-10-05 — Business → Operating costs: designed in Figma
Figma page **Operating Costs** (`61:2`): Fahad's draft is on the left, and the clean design is frame `64:2`.

**Header:** "Add cost" button and the period control.

**5 tiles:** Total, the dark hero tile (with cost per inspection) · Business fuel (per completed inspection) · Vehicle · Tools & equipment · Other. The four category tiles each show their % of the total.

**Inspector fuel**, redesigned from the mockup's 3 car cards + table:
- One formula strip: Route km × cost per km = **fuel credit** vs Alaan petrol → recover the difference.
- **One row per inspector:**
  - car and AED / km (edit ✎; "Car settings" holds tank cost ÷ range);
  - inspections, km, fuel credit;
  - an inline **Alaan spend** input;
  - a "credit used" bar (red when over);
  - to recover, or a "Within credit" chip.
- **Totals strip:** fuel credit (goes to P&L), Alaan spend, fuel to recover (goes to Payroll).

**Where it goes:** a category donut, plus **operating cost per inspection** by month (stacked by category; lower is better).

**Other operating costs:**
- A one-line quick add: date, category, description, One-off / Monthly, amount.
- A ledger with category chips, a "↻ Monthly" badge and the month total.
- Recurring costs repeat automatically each month.

### 2026-10-03 — Marketing module built in the app (not committed)
**Migration** — `supabase/migrations/023_marketing.sql` creates `marketing_inquiries`, `marketing_inquiry_events` and `marketing_spend`, admin-only RLS. ⚠️ **Not applied to the live database yet**; it needs Fahad's go-ahead. Until it's applied, `/marketing` on the real backend will error on the missing tables.

**Routes** (admin only; Marketing is in the desktop and mobile nav):

| Route | What it does |
|---|---|
| `/marketing` | **Overview:** 5 KPIs, 3 channel cards (with follow-up split), interactive Channel trends, funnel, comparison table. Has the period control. |
| `/marketing/inquiries` | **Daily log.** Toolbar: `?day=` stepper, `?source=` tabs, `?q=` phone search across days, `?show=follow\|booked`. Quick-add with a live duplicate / returning check. Inline follow-up menu ("Other" requires a reason). `?open=<id>` drawer (details, call logging + timeline, autosaved notes, outcome + lost reason, delete). Rail: day tally, outcomes, 30-day lost reasons, copyable Google daily update. Phones get cards, one-tap call results and a FAB + bottom sheet. |
| `/marketing/spend` | Totals, add charge (Google can log the agency fee), ledger with delete. |
| `/marketing/channel/[google\|tiktok\|meta]` | KPIs, per-customer economics, weekly update (`?week=`) with copy / WhatsApp, matched jobs table. |

**Code**
- `lib/marketing.ts` (data + metrics), `lib/marketing-types.ts` (vocabulary, phone normalisation), `lib/marketing-demo.ts` (preview data).
- `app/(app)/marketing/actions.ts` (server actions).
- `components/marketing/*`.
- Small changes elsewhere: the period control takes a `basePath`, a `chart-7` blue token was added, and `/bookings/new?phone=` prefills the form (used by "Create booking").

**How attribution works today**
- An inquiry becomes **Booked** automatically when a non-cancelled booking with the same phone is created after it. Revenue comes from those bookings.
- Inquiries flagged as returning customers are excluded from leads, CPL and CAC.
- Social CPL / CAC only count "Paid ad" inquiries.
- Job cost, contribution and cars per channel show "–" until per-job fuel / commission / route data exists (Phase 0 / 4).

**Verified in preview (demo data):**
- logging an inquiry, including phone normalisation and the "From an ad?" field showing only for social sources;
- the duplicate warning when the same number is typed in a different format, and "Update that inquiry";
- drawer actions with timeline entries; inline follow-up with a required reason;
- phone search; adding a charge and the totals updating;
- the channel page;
- light / dark mode, and the phone layout and sheet.
- tsc and eslint are clean.

### 2026-10-03 — Marketing → Daily inquiries: workflow planned
The spec is in **Daily inquiries — workflow spec**. The Figma Inquiries frames are being redesigned to match.

Figma (page Marketing):

| Frame | Node | Contents |
|---|---|---|
| Inquiries — day view | `25:2` (rebuilt) | **Header:** the Month/Quarter period control is hidden on this tab. **Toolbar:** day stepper with date picker, source tabs with counts, phone search across all days. **Quick-add:** includes the **duplicate warning** state ("already inquired on Thu 1 Oct · Update that inquiry / Log anyway"). **"Needs follow-up" strip:** "Show only these". **Log table:** #, time, phone + WA, a "Returning" badge, source + ad tag, via, follow-up dropdown, outcome (Booked / Open / Lost + reason). One row's follow-up menu is shown open. **Rail:** today's tally by source, returning customers, outcomes, lost reasons, Google daily agency update. |
| Inquiry detail — drawer | `47:2` | Opens on row click. **Top:** phone, tags, WhatsApp / Call / **Create booking**. **Details:** editable, plus customer history. **Follow-up:** one-tap call logging and a timeline of attempts. **Notes:** autosave. **Outcome:** Open / Booked / Lost, with reasons. **Footer:** delete (admin). |
| Mobile · Day list | `48:2` | Day stepper, source chips, follow-up banner. **Cards:** WA / Call buttons; uncalled inquiries get **one-tap Called / No answer / WhatsApp** buttons. Floating "Log inquiry" button opens the sheet (`30:2`). |

### 2026-10-03 — Business → Marketing: design started
The Business tab is being designed one page at a time, starting with Marketing. The spec is in **Business · Marketing** below; the designs go on the Figma page "Marketing".

Figma page **Marketing** (`22:3`) has 5 frames. All numbers show "–":

| Frame | Node | What it covers |
|---|---|---|
| Overview | `22:4` | 5 KPIs (spend, inquiries, customers, CAC, ROAS) · 3 channel cards (mini funnel, conversion/CPL/CAC/ROAS, contribution profit, "Open channel") · channel trends chart with a metric switcher · inquiry funnel · "where marketing revenue goes" waterfall · social paid / organic / not-sure split |
| Inquiries | `25:2` | Quick-add card. The "From an ad?" field only shows for TikTok and Meta. Day stepper with per-source counts and filters (All / Needs follow-up / Booked). Log table with an automatic "Booked · CCB-…" outcome and a WhatsApp link. Rail with today's tally, "– need a follow-up call", and a copyable Google agency update (daily / weekly) |
| Spend | `28:2` | Totals: overall, per channel, agency fee. "Add a charge" form (date, channel, amount, bank reference) and the ledger with a month total |
| Channel · Google | `29:2` | Back to all channels and a channel switcher · KPIs · "what one Google car earns" split bar · weekly agency update with copy · jobs table (paid, km, fuel, commission, contribution) with "Show all" |
| Mobile · Log inquiry | `30:2` | Bottom sheet with large tap targets: phone (+ paste), source / ad / via / follow-up pills, "Save inquiry" |

**Revision (Fahad):**
- Cars inspected was removed from the channel cards and the funnel; the funnel is now Inquiries → Called → Customers.
- **Follow-up calls** is now a first-class metric:
  - each channel card has a split bar (Called / No answer / Prefers WhatsApp / Not called yet) with "– % reached";
  - the funnel card has the full breakdown with counts and %.
  - "Reached" = Called ÷ inquiries.

**Revision 2 (Fahad):**
- Removed the "where marketing revenue goes" waterfall and the social paid / organic card.
- Removed the follow-up breakdown under the funnel. The funnel itself stays, and so do the follow-up bars on the channel cards.
- **Channel trends → "Inquiries per day"**: stacked daily bars by channel with a gold "customers booked" line, a Daily / Weekly toggle, and "Busiest day". Why: it shows day-to-day ad delivery, so you can act on drops and spikes, and it uses the same data as the inquiry log and the agency updates.
- The Paid / Organic / Not sure tag stays on inquiries, because it still drives paid CAC.

**Revision 4 (Fahad):** "Inquiries per day" was replaced by a single **Channel trends** chart that does the job of the mockup's six small charts:
- Metric tabs: Ad spend · Inquiries · Customers · Cars inspected · Conversion · CAC · ROAS · Contribution.
- Channel chips (Google / TikTok / Meta) toggle each line on or off.
- Year picker. Jan–Dec on the x-axis, a dot per month, a labelled y-axis, and future months shaded.
- Hover tooltip compares the channels for the chosen month.

**Revision 5:**
- The inquiry funnel now fills its card. The three steps carry a one-line meaning each: logged / reached by phone / paid.
- The step-to-step rates sit in the gaps.
- A gold **Overall conversion** footer was added: inquiries → paying customers.

**Revision 3:** a **Channel comparison** table at the bottom of the Overview (`38:2`) brings back everything from the mockup's "Overall Summary" in one block.
- Rows are grouped: Volume (inquiries, customers, conversion) · Money (ad spend, agency fee, revenue, AOV) · Efficiency (CPL, CAC, ROAS) · Profit (job cost per car, contribution per car, contribution profit).
- Columns: Google / TikTok / Meta / All channels (tinted).
- A gold dot marks the best channel on each line. There is an Export CSV link.
- Cars inspected is left out on purpose (Fahad).

The palette gained `chart/7` (blue) so the channels are always Google = teal, TikTok = orange, Meta = blue.

### 2026-10-03 — Home: period picker
- Clicking the period label (e.g. "October 2026") opens a dropdown (`components/home/PeriodPicker.tsx`):
  - Month view: a year switcher plus a month grid.
  - Quarter view: Q1–Q4.
  - Year view: a list of years.
  - A "This month / quarter / year" shortcut sits at the bottom.
- Browsing is now limited to the range from the **first month with a completed inspection** (`getFirstActivityMonth()`) to today. The ‹ arrow stops there, earlier months are greyed out in the picker, and old links (e.g. `m=2022-11`) clamp to the first data month.

### 2026-10-03 — Home (Option A) built in the app (not committed)
Fahad picked **Option A · Overview grid**. It is now the admin Home at `/dashboard`. Inspectors keep their old page until "Today" is designed.

**Files**
- `lib/overview.ts`: period parsing (Month / Quarter / Year / All time, plus ‹ › stepping, never into the future) and `getHomeOverview()`.
- `components/home/OwnerHome.tsx`: the page.
- `components/home/charts.tsx`: dependency-free SVG sparkline, line chart, stacked bars, donut and split bar. Each chart has an empty state.
- `components/home/PeriodControl.tsx`: the URL holds the state, so it needs no client JS.
- Theme-aware chart colours (`--chart-*`, `--color-subtle`) in `globals.css` / `tailwind.config.ts`. Dark mode uses lifted teals, because #103C3B disappears on black.

**Data shown**
- **Real today:** Cars inspected (with the delta and sparkline), cars per month split into customer vs Alpha, and package mix.
  - These count distinct inspections, keyed by VIN + date (D7). So training duplicates don't inflate them.
  - Legacy "comprehensive" reports fold into Premium.
- **"–" until data exists:** revenue, profit, margin, sources, per-car economics, customers, lifetime.
  - The line chart shows "Revenue appears here once jobs carry prices".

**Removed from the admin dashboard:** the old booking stats and upcoming bookings. `BookingStatsCards`, `UpcomingBookings`, `getBookingStats` and `getUpcomingBookings` are now unused; delete them or reuse them in "Needs attention".

**Preview:** the `dev-demo` launch config runs demo mode on :4001.

### 2026-10-03 — Home: 3 layout directions in Figma
Figma page "Home" contains:
- A "Crescent / Color" variable collection, using the client's palette: paper, teal #103C3B, gold #F5B800, plus chart colours.
- 3 CEO Home layouts at 1440 px, all with the same content: numbers show "–", and the chart shapes are illustrative.

| Option | Idea | Figma node |
|---|---|---|
| **A · Overview grid** | Row of 4 headline numbers with sparklines, then charts: revenue vs profit line + source donut, cars per month (stacked customer/Alpha) + package donut + per-car cost split, and a customers/lifetime strip | `12:3` |
| **B · Hero panel** | Dark-teal hero with revenue, profit and margin plus a line chart; then 3 compact cards (cars, customers, per car); then donuts + lifetime tile | `15:2` |
| **C · Side rail** | Main column: one chart with tabs (Revenue / Profit / Cars / Customers) vs last year, with a tooltip, plus a source pie and a package donut. A right rail lists every number in groups (Money, Volume, Per car, Lifetime) | `17:2` |

**Next:** Fahad picks a direction, or mixes parts of them. Then we refine it and design the mobile version.

### 2026-10-03 — Focus: Home page design only
- Go slowly, one step at a time. Right now we only design the CEO Home in Figma; nothing else.
- Fields with no data yet show "–". Data wiring comes later.
- Use clean charts (pie/donut, line) and explore **3 layout directions** before picking one.

### 2026-10-03 — Answers from Fahad
- **Training history:** Khalid is the senior/main inspector. Fahad hafiz was the trainee (August) and is now a main inspector. Abdullah is the current trainee.
  - Backfill rule for VIN + date groups: if Khalid is in the group, his report is the customer report. Otherwise Fahad hafiz's report is. Everyone else's is a training report.
  - Where Khalid did the same car twice on one day, keep the latest completed report as the customer report.
  - The one group spread over different days is reviewed by hand.
- **No record of past payments exists.** Revenue before go-live can only be *estimated* at list price and must be shown as estimated.
- Figma file: https://www.figma.com/design/3xl5K5ahlExacyP2pRlJ5M/Crescent-Work (empty at start).

### 2026-10-03 — Live database audit (read-only)
Project `jwslaqufrdoodsxasxnr`. All queries were aggregate / read-only; no customer details were pulled. Full numbers are in **Database findings** below. Headlines:
- **The website does get demand, but checkout converts 0%.** There were 11 booking attempts. 10 expired at Stripe checkout, and the 1 "paid" booking is an internal test (same phone as 3 of the failures). That leaves **~7 genuine customers who reached Stripe and walked away.**
- **Customer details are almost never captured.** 279 of 312 completed reports have no customer phone and 281 have no name.
- **Training pairs already happen, untagged.** 57 cars were inspected by 2–3 inspectors on the same day. So **312 completed reports = 228 actual cars**; in September it was 153 reports but 93 cars. Any metric that counts reports overstates volume by up to ~65%.
- **No money is stored on reports.** Location is stored only as the emirate, and time is always one of the 5 fixed slots.

### 2026-10-03 — Kick-off
- Full read of the mockup across all four roles (CEO, Admin/Trainer, Inspector, Trainee) and gap analysis against the current app.
- Facts from Fahad that reshape the plan:
  - **Zero completed website bookings to date.** (The DB audit later showed ~7 abandoned checkouts.) Every real job comes from a phone/WhatsApp enquiry. → Bookings is a *staff tool for closing enquiries*, and the website's role becomes "the page the customer pays on" (`/pay/CCB-…`), not self-serve booking. Self-serve can come back later on top of the same engine.
  - **Google Maps is already on the website** (`Websites/Crescent Car Checks/components/checkout/LocationMap.tsx`: Maps JS + Places Autocomplete + Geocoder). Dispatch additionally needs the **Routes API (Compute Route Matrix)** — enable it on a **server-side key** (separate from the public browser key).
  - **No WhatsApp Business API.** All WhatsApp touchpoints are `wa.me` deep links with prefilled text (one tap, staff sends).
- Design workflow agreed: design each screen in Figma → review → build. Order starts with the **Home page**.
- Waiting on: Figma file link.

---

## Database findings (2026-10-03)

**Volume (completed reports vs distinct cars by VIN)**

| Month | Reports | Cars | Alpha cars |
|---|---|---|---|
| May | 1 | 1 | 0 |
| Jun | 10 | 10 | 0 |
| Jul | 37 | 35 | 1 |
| Aug | 101 | 81 | 22 |
| Sep | 153 | 93 | 17 |
| Oct (to 3rd) | 10 | 10 | 0 |

- Package mix of completed reports: 174 Premium, 65 Alpha (Premium under the Alpha brand), 70 Standard, 2 legacy Comprehensive, 1 white-label.
- 50 drafts are open; 14 of them have no date. Abdullah has 22 drafts in September, most likely trainee attempts that were never completed.

**Paired / duplicate inspections (same VIN)**

| Inspectors | Cars | Reports |
|---|---|---|
| Fahad hafiz + Khalid | 28 | 56 |
| Abdullah + Fahad hafiz + Khalid | 18 (+1 on different days) | 54 (+7) |
| Abdullah + Khalid | 7 | 14 |
| Abdullah + Fahad hafiz | 4 | 8 |
| Khalid alone, twice | 3 | 6 |

→ Training happens today with nothing in the data saying which report is the customer's. To backfill we need the client to tell us the main inspector per period. (Fahad hafiz joined in August and looks like he was the trainee then.)

**Customer data on completed reports (312):** 279 have no phone, 281 have no name, there are only 26 distinct phones, and 0 are missing a VIN or location.
→ Customer fields must be entered once at booking and flow into the report (D1). Historical customer and LTV metrics can't be reconstructed, so the Home shows them from go-live onwards.

**Website bookings (11 attempts, Jun 13 – Sep 26)**
- 10 are `cancelled / failed`. Each one was cancelled exactly 35 minutes after it was created (the 30-minute hold plus the expiry sweep). Each had a Stripe session, and none had a payment intent. In other words, the customer opened Stripe Checkout and left without trying to pay.
- 1 is `paid` (AED 249, old pricing, 14 Jun). It uses the same phone as 3 of the failed attempts, so it is almost certainly an internal test.
- That leaves about **7 distinct genuine customers** who abandoned at checkout. 4 of them were on 13 Jul within 4 hours, which suggests a campaign or launch spike.
- Every attempt was for the same day or the next day, and none used a promo code.
- Likely causes to check on the website: what the Stripe page offers (Apple Pay / Google Pay?), a price or travel-fee surprise at the payment step, trust in paying upfront before speaking to anyone (WhatsApp-first market), and the hold expiring while they hesitate.

**Location and time data**
- `inspection_location` is the emirate only: Dubai 237, Sharjah 48, Ajman 22, Al Ain 2, Abu Dhabi 2, RAK 1.
- `inspection_time` is almost always one of the 5 slots.
- So there is no historical route or address data. Fuel and route km start with the new report-setup fields.

---

## Decisions

| # | Decision | Why |
|---|---|---|
| D1 | Money lives on the **booking (job)**; the inspection lives on the **report**. Every customer report links to a job. Walk-in reports create a job implicitly. | Mockup: report setup is "filled automatically from the assigned job" and payment fields "cannot be changed by the inspector". One source of truth for revenue. |
| D2 | Add a **customers** table keyed by normalised phone, backfilled from existing reports. | Needed for returning-customer detection, customer count, LTV, source attribution. |
| D3 | Bookings move from **5 fixed slots** to **start time + duration per inspector** (Standard/Premium 90 min, Alpha 120 min). | Mockup's capacity model. Safe now because the website has never taken a booking — the slot model has no live dependants to migrate. |
| D4 | WhatsApp = `wa.me` links only. | Fahad. |
| D5 | Dispatch v1 = rule-based ranking (day off, existing jobs, area, workload, Alpha→Khalid); v2 = Routes API travel times. | Ship value early; Maps costs scale with calls, so add caching (area-pair matrix) when we do v2. |
| D7 | **Cars inspected = distinct vehicles, not reports.** Each report carries a role: `customer` or `training`. Historical pairs are backfilled by grouping VIN + date. | Sep: 153 reports vs 93 cars. |
| D8 | **Staff-led booking with payment links is the primary flow.** The website checkout gets a separate conversion fix: wallet pay, no surprises at the payment step, and a WhatsApp fallback. | ~7 real customers abandoned at Stripe; 0 website payments ever. |
| D6 | The mockup is the requirements; screens get redesigned for clarity (less explanatory prose, one primary action per card, progressive disclosure). | Fahad: current UI and the mockup both feel overcomplicated. |

## Open questions (for the client)

1. **Revenue recognition** — count revenue on the *inspection date* (completed jobs) or the *payment date*? (Mockup P&L says "Completed + paid inspections only"; Alpha is invoiced later, so this matters.)
2. **VAT** — are AED 299/399 VAT-inclusive, and should dashboards show revenue net of VAT?
3. **Alpha as a customer** — Alpha Worldwide is one B2B account with many cars. Count it as 1 customer (hurts "avg cars/customer" and LTV) or exclude B2B from customer metrics?
4. **Alpha pricing** — fixed AED 399, or per-job (mockup invoices range 249–399)?
5. **Roles** — what does a *Driver* see? Should Inspectors see Operating costs (mockup shows it) or only their own fuel?
6. **Missing file** — `crescent-customer-visualiser-v251.html` (customer checkout preview).
7. ~~**Training history**~~ — answered (see log). Was: for each past paired inspection (57 cars), who was the main inspector, and which report went to the customer? Is there a rule, e.g. "Khalid is always the main; Fahad hafiz was a trainee in August"?
8. ~~**Past revenue**~~ — answered: none exists. Was: is there a record (sheet, Stripe, bank) of what each past job was paid? Without it, history before go-live is estimated at list price.

**From the v456 mockup (2026-10-10):**

*Scheduling and dispatch*

9. **Trainee auto-dispatch:** may Abdullah be auto-dispatched alone? The spec says both "safe independent inspector" and "Abdullah eligible".
10. **Dispatch exceptions:** the manual Dispatching panel is gone. Where do admins handle exceptions, and reassign a confirmed job when an inspector is sick?
11. **Any time cap:** Any time stops at an 18:00 start, but the latest start is 21:00. Which is right? Do the long-distance rules (9:30 only, travel fee) still apply?
12. **Home locations and traffic:** should home locations be exact addresses? Which live-traffic source, and what budget?
13. **Travel and break instructions:** should My Jobs show them? The spec says it must; the final mockup doesn't. Do home breaks need manager confirmation?

*Payments*

14. **Deposit:** how do staff choose AED 50 vs 100? What is the refund or forfeit policy? May the report be released while a balance is unpaid? Is deposit revenue counted when paid or when the job is completed?
15. **Bank transfer:** how does the customer get the bank details? No IBAN appears anywhere. Who may confirm a transfer? Is a 30-minute hold realistic for one?
16. **Cash, bank and invoice bookings:** who records the exact pin and seller phone for them? Who chases online customers who never submit them?
17. **Customer pay page:** is v432 the replacement for `crescent-customer-visualiser-v251.html`? Should customers see inspector names on the alternative times?

*Travel and fuel*

18. **Company km:** which legs count? Today every leg counts, including home, personal, prayer and lunch. The v286 developer note says never infer a return-home trip.
19. **Manual km:** may inspectors enter km with a reason when Maps fails? Can admins correct legs? Should a report really be blocked until travel is saved?
20. **End-of-day review:** should "Confirm day" come back, and should payroll wait for it?
21. **Fuel settings:** can inspectors edit their own car's tank cost and range? Doing so changes their own fuel recovery.

*Roles, cash and payroll*

22. **Roles:** does Ronit get his own CEO login? Should Khalid see payroll, the P&L, or enter Alaan?
23. **Cash cover:** who takes stage-1 cash handovers when Khalid is off? Can Ronit take cash directly from an inspector?
24. **Meal policy:** confirm it: AED 15 cap, once a day, a gap of 2 h or more, a dated receipt.

*Reports, P&L and marketing*

25. **September volume:** 85 cars (the mockup) or 93 (our same-car rule)?
26. **P&L fuel:** route allowance, or actual Alaan spend?
27. **Marketing weekly figures:** count inspections done that week, or the week's enquiries that converted? Should customer names reach the agency?
28. **Source list:** can inspectors reliably tell Google Ads from Google Organic? Or should the source be the channel plus paid / organic / unsure?

*Training*

29. **Reviewers and pairing:** who reviews, only Khalid or also the main inspector? Is it always Abdullah with Khalid or Fahad? Should the 57 past pairs appear in history?
30. **Feedback and lifecycle:** should released feedback freeze? Should the summary be real AI that the trainer can edit? What does "Needs re-check" trigger? What happens to a session when its booking is cancelled?

*Raised while building (2026-10-10)*

31. **Cash shortfalls:** does a shortfall become a debt on the sender (e.g. deducted in payroll), or is it only recorded? Can the CEO void a handover recorded by mistake? If Khalid is away, may inspectors hand cash straight to Ronit? What happens to cash on a booking cancelled after collection?
32. **Fuel fallback:** should the 90 km-per-job fallback apply per day (as built) or only to months with no travel at all? And P&L fuel: the route allowance (as built) or the actual Alaan spend?
33. **Meal claims:** AED 15, once a day, ≥ 2 h gap, dated receipt, filed within 45 days (assumed). Should a claim the schedule doesn't support be blocked rather than just flagged?
34. **Google ledger:** should organic / unsure Google customers be excluded? Is "returning customer" any earlier inspection?
35. **Training numbers:** should two consecutive CCR numbers be reserved when a session is assigned (mockup), rather than taken when each report starts?
36. **Training visibility and cancelling:** may the main inspector see the trainer's decisions before release (built: yes, read-only)? Is it right that a session can't be cancelled once a report is submitted?
37. **Trainee dispatch:** the engine already gives Abdullah (trainee) independent jobs when he's the only one who can make it (mockup: "Abdullah eligible"). Confirm, or restrict him to training sessions.
38. **Locked job fields:** inspectors can no longer retype the customer or the vehicle make/model/year from the booking (v291). Is that OK when the booking's car details were wrong? Admins can still correct them.

---

## Roadmap

| Phase | Scope | Depends on |
|---|---|---|
| **0 · Foundation** | Design system refresh (light paper/teal/gold), role-aware app shell & nav, roles: `ceo · admin · inspector · trainee`, `customers` table, job↔report link, booking money fields (final amount, payment method/status, source), trainee flag on reports | — |
| **1 · Home** ← *current* | Role-aware Home (see spec below). Ships with live inspection/revenue/customer/source data; profit tiles unlock as Phase 4 lands | Phase 0 data |
| **2 · Inspector flow** | Today / My Jobs, start report from job, cash gate, editor UX overhaul (section jump list, progress per section, details only on Minor/Major) | Phase 0 |
| **3 · Bookings & dispatch** | Quick availability, manual booking + payment link + 30-min hold, awaiting payment, dispatch recommendations, team day schedule, days off | Phase 0, website `/pay` page, Stripe |
| **4 · Money** | Operating costs + fuel, payroll & commission + payslips, cash control, Alpha invoicing, P&L + forecast | Phase 0, 2 (route km, cash collection) |
| **5 · Marketing** | Daily inquiry log, ad spend per channel, CAC / ROAS, agency update text | Phase 0 (source field) |
| **6 · Training** | Training pairs, locked independent trainee reports, item-level comparison, trainer decisions, agreement trend | Phase 2 |

Screens flagged for the strongest redesign: **Bookings** (quick availability, awaiting payment, dispatch cards, team schedule), **Operating costs / fuel**, **Marketing**.

---

## Business · Marketing

### What the mockup has
- **Daily Inquiries:** a log with date, phone, source (Google / TikTok / Meta) and contact method (WhatsApp / phone / TikTok DM / IG DM). It records the call follow-up (called / no answer / prefers WhatsApp / not called + reason), and social inquiries are tagged *Paid ad / Organic / Not sure*. There is also a daily Google agency update as copyable text.
- **Google / TikTok / Meta Ads**, each with the same layout:
  - **Money:** financial summary (revenue, ad spend, agency fee for Google only, inspection cost, contribution profit).
  - **Funnel and efficiency:** sales funnel (inquiries → customers → cars, conversion %), then CPL / CAC / ROAS (plus ROAS including the agency fee).
  - **Per inspection:** per-inspection economics, and a table of attributed jobs with trip costs (km, fuel, commission).
  - **Spend:** an "actual ad spend" ledger of bank charges, and a breakdown of how contribution profit is calculated.
  - **Google only:** a "Weekly Update" sub-tab with a copyable WhatsApp message for the agency.
- **Overall Summary:** a card per channel comparing the same metrics, monthly trend charts per channel (spend, inquiries, customers, cars, conversion, CAC, ROAS, contribution profit), and blended totals.

### Redesign: 3 tabs instead of 5
| Tab | Purpose | Contents |
|---|---|---|
| **Overview** | "Is marketing working?" | Period control. KPI row: ad spend, inquiries, customers + conversion, CAC, ROAS. **Channel cards** (Google / TikTok / Meta): spend, mini funnel, CAC, ROAS, contribution profit, "Open channel →". **Trend chart** with a metric switcher (one line per channel). **Funnel** for all channels. **Contribution waterfall** (revenue → ad spend → agency → job costs → profit). |
| **Inquiries** | Daily data entry (phone-first) | Quick-add row (phone, source, paid/organic for social, contact method, follow-up). Day stepper with per-source counts. Inquiry list with an automatic **outcome** (Booked, once the phone matches a paid job) and a WhatsApp link. **Agency update** button opens copyable text (daily / weekly). |
| **Spend** | Money in | Per-channel spend this period, the agency fee, an "Add charge" form (date, channel, amount, bank reference) and the ledger. |
| *Channel detail* (from a channel card) | Deep dive | The Overview metrics filtered to one channel, plus attributed jobs (collapsed by default, showing trip cost), that channel's charges, and the contribution breakdown. |

### Daily inquiries — workflow spec
**Who and when:** whoever answers WhatsApp and calls, all day, mostly on a phone. A short end-of-day review produces the agency report.

| Job | How the screen handles it |
|---|---|
| **Log fast** | Quick-add: phone → source → (ad? for social) → via → follow-up → Enter. Phone input accepts pasted numbers in any format (`050…`, `+971…`, `971…`) and normalises them. |
| **No double counting** | As the phone is typed, it is checked against (a) inquiries in the last 30 days, which shows "Already inquired on 1 Oct via Google · Update that one", and (b) customers, which shows a "Returning customer · 2 inspections" badge. A returning customer is logged but **not counted as a new lead** in CPL. |
| **Chase follow-ups** | A "Needs follow-up" strip counts inquiries with no call status after 30 min. Follow-up is an inline dropdown on each row: Called / No answer / Prefers WhatsApp / Not called – other (a reason is required, as in the mockup). Each change is a timestamped **call attempt**, so "No answer → Called" history is kept. |
| **Close the loop** | Outcome: **Open** → **Booked** (automatic when the phone pays for a job, or via "Create booking", which prefills Bookings) or **Lost**, with an optional reason: Price · Timing · Booked elsewhere · No reply · Other. *Lost reasons are a proposal, not in the mockup.* |
| **Inspect one inquiry** | Clicking a row opens a right-hand drawer with WhatsApp / Call / Create booking, editable details, the call-attempt timeline, notes, the outcome, and who logged it. |
| **Review and report** | Day stepper and date picker, phone search across all days, and source tabs with counts. The rail shows the day's tally and the Google agency update (daily; weekly lives on the Google channel page). |
| **Fix mistakes** | Edit everything in the drawer. Delete is admin-only, asks for confirmation, and is logged. |

**Counting rules**
- An inquiry = one phone per source per 30 days. Repeats update the existing one.
- Inquiries are dated by **received time**, so back-logging an earlier day is allowed by picking a date.
- "Needs follow-up" = no call attempt and more than 30 minutes old.

**Extra fields beyond Phase 5:**
- `marketing_inquiry_events`: `inquiry_id`, `kind` (call_attempt | status | note | outcome), `value`, `at`, `by`.
- On `marketing_inquiries`: `outcome` (open | booked | lost), `lost_reason`, `is_returning_customer`.

### Metric definitions (from the mockup)
- **Attribution:** an inquiry counts as **converted** when its phone matches a customer whose first paid job falls in the period. Revenue, cars and customers are attributed through the job's `source`.
- **Conversion:** customers acquired ÷ inquiries.
- **Ad spend metrics:**
  - **CPL:** ad spend ÷ inquiries.
  - **CAC:** ad spend ÷ customers acquired, *excluding* the agency fee.
  - **ROAS:** attributed revenue ÷ ad spend. **ROAS incl. agency:** revenue ÷ (ad spend + agency fee).
- **Inspection cost:** fuel (route km × car cost per km) + inspector commission + card processing (+ Salik / parking extras).
- **Contribution profit:** revenue − ad spend − agency fee − inspection costs. Fixed salaries and overhead stay in P&L.
- **Social sources:** paid-ad CAC only counts inquiries marked *Paid ad*. *Organic* and *Not sure* are shown separately.

### Data needed (Phase 5)
- **`marketing_inquiries`:** `received_at`, `phone` (normalised), `source`, `social_attribution` (paid / organic / unsure), `contact_method`, `follow_up`, `follow_up_note`, `created_by`, and a match to the customer / job.
- **`marketing_spend`:** `channel`, `charge_date`, `amount_aed`, `reference`, `kind` (ads | agency_fee), `created_by`.
- **On jobs** (from Phase 0): `source`, `customer_id`, final amount, route km.

## Phase 1 — Home page spec

### Problems with today's Home and the mockup's Home
- **Current app:** report counters + recent reports. No money, no "what needs doing", same page for everyone.
- **Mockup:** 11 equally-weighted KPI tiles + 4 separate charts, CEO-only. It answers "how are we doing" but not "what needs my attention today", and Admin/Inspector/Trainee get no Home at all.

### Principle
Home answers, in order: **1) what needs me now, 2) how is the business doing, 3) where is it coming from.** Content depends on role.

### CEO Home
1. **Header** — greeting, period control (Month · Quarter · Year · All time + picker), every KPI shows **change vs previous period**.
2. **Needs attention** (only items with count > 0; each links to the fix):
   - Paid bookings needing an inspector · holds expiring in < 10 min
   - Cash awaiting handover (amount, by inspector) · handover due (1st/15th)
   - Alpha batch ready to invoice (on/after 1st/15th) · overdue Alpha invoices
   - Draft reports older than 24 h
3. **Headline** — Revenue and Net profit (with margin) as the two big numbers + **one combined chart** (revenue bars, net-profit line, by month) instead of three separate charts.
4. **Business KPIs** (compact row): Cars inspected · Customers (new / returning) · AOV · Cost per inspection · Net profit per inspection.
5. **Where customers come from** — horizontal bars per source with customers, revenue and (when Marketing lands) CAC.
6. **Today** — compact team schedule strip: each inspector's jobs today, gaps, day-offs.
7. **Lifetime** (small, clearly labelled "not affected by period"): Revenue LTV · Net profit LTV.

### Admin / Trainer Home
Needs attention (operational items only, no payroll/P&L) → Today's team schedule → Bookings pipeline (awaiting payment / needs assignment / confirmed today) → Training: latest paired inspections.

### Inspector / Trainee Home ("Today")
- **Next job** as the hero card: time, area + Maps link, car, package, **cash to collect** badge, primary **Start report** (cash gate applies).
- Rest of today's jobs, then tomorrow.
- Drafts to finish.
- This month: jobs completed, commission earned so far, cash I'm holding. (Trainee: paired inspections + agreement score instead of commission.)

### Metric definitions (single source of truth — reused by P&L)
| Metric | Definition |
|---|---|
| Cars inspected | Completed customer/B2B reports in period (by inspection date). Excludes trainee reports. |
| Revenue | Σ final amount of jobs whose report is completed in period, excluding cancelled/refunded. *(Pending Q1/Q2.)* |
| Customers | Distinct customers with ≥1 completed inspection in period; *new* = first-ever inspection in period. |
| AOV | Revenue ÷ cars inspected |
| Total costs | Marketing + payroll + operating (incl. fuel credit) in period |
| Net profit / margin | Revenue − total costs; ÷ revenue |
| Cost per inspection | Total costs ÷ cars inspected (includes acquisition cost) |
| Revenue LTV | Lifetime revenue ÷ lifetime customers |
| Net profit LTV | Lifetime net profit ÷ lifetime customers |
| Blended CAC | Marketing spend ÷ new customers |

### Data availability today → what Home can show at launch
| Block | Available now | Needs |
|---|---|---|
| Cars inspected, drafts | ⚠️ reports exist, but 27% are training duplicates | report role + VIN dedupe (D7); backfill pending Q7 |
| Revenue, AOV | ⚠️ partial — only bookings carry prices; most reports have no booking | job↔report link + final amount (Phase 0). Backfill old reports at package list price, marked *estimated*. |
| Customers new/returning | ❌ 90% of reports have no customer name or phone | `customers` table + booking-first capture (Phase 0); shown from go-live only |
| Sources | ❌ | source field on job (Phase 0) |
| Costs / profit / LTV profit | ❌ | Phase 4 — tiles render a "Set up costs" empty state until then |
| Needs attention | ⚠️ bookings + drafts only | cash (Phase 2/4), Alpha (Phase 4) — items appear as modules land |
| Today schedule | ⚠️ bookings with assignee | durations + days off (Phase 3) |

### Design tasks (Figma)
- [ ] Foundations: colour tokens (light + dark), type scale, spacing, card/tile/badge/button components
- [ ] CEO Home — desktop 1440 + mobile 390
- [ ] Admin Home — desktop + mobile
- [ ] Inspector "Today" — mobile first, + desktop
- [ ] Empty/locked states (no cost data yet, no jobs today)
