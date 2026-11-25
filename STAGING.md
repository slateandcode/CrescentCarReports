# Staging: a safe copy for backend work

> **Status 2026-11-11: staging exists and is tested.**
> - **Project:** Supabase `crescent-staging`, ref `pwmviuybtjymvakaahdk`, region ap-south-1 (Mumbai), Micro compute, $0.01344/h (~$10/month), on Crescent's Pro org.
> - **Contents:**
>   - Built from migrations 001–041. Compared with live (read-only on live): same tables, columns, functions, policies, constraints, indexes, triggers and grants. The only difference is `next_booking_reference()`, whose live copy has its comments stripped (same logic).
>   - 050, 042 and 043 are applied. Each ran twice cleanly, so they are re-runnable.
> - **Tests:** `deploy/staging-tests/` checks every rule before and after the migrations. **33/33 pass after**, and the three daily-use checks are unchanged.
> - **044–048 (2026-11-11):** also applied (twice). `run_044_048.sh` passes 68/68 for 044–048 and still 33/33 for 042/043/050. Undoing 048→044 restores the exact prior schema.
> - **Rollback tested:** the `deploy/rollback/*_down.sql` files take staging back to live's exact structure. Two fixes came out of this: re-added checks are `NOT VALID`, and permissions are revoked before being re-granted.
> - **Secrets:** keys, the DB password and four test sign-ins (CEO, Khalid, Inspector, Trainee) are in the git-ignored `.env.staging.local`.
> - **Run the app on staging:** `node scripts/dev-staging.mjs` (or the `dev-staging` launch config) → http://localhost:4005. It shows a purple STAGING bar. Every main page loaded for all four roles.

**Goal:** try every database change (migrations 042–050) and the new app code on a copy first, while inspectors keep using the live app. Nothing here touches the live Supabase project (`jwslaqufrdoodsxasxnr`), live Stripe, or real customers.

## What staging is

| Part | Live (untouched) | Staging |
|---|---|---|
| Database | Supabase `jwslaqufrdoodsxasxnr` | Its own Supabase project, `crescent-staging` |
| App | crescent-car-dashboard.netlify.app | A separate Netlify site, e.g. `crescent-staging` |
| Payments | Stripe live | Stripe **test mode** (`sk_test_…`) |
| Payment links | crescentcarcheck.com/pay/ | `NEXT_PUBLIC_PAY_LINK_BASE` (a test page) |
| People | Real inspectors | Test accounts only (`+staging` emails) |

## Safety locks already in the code

- `lib/env.ts`: with `NEXT_PUBLIC_APP_ENV=staging`, the build **refuses to start** if:
  - the Supabase URL is the live project;
  - a `sk_live` Stripe key is set;
  - the payment-link base is missing or is the real website.
- `lib/booking-types.ts`: payment links read `NEXT_PUBLIC_PAY_LINK_BASE`, and fall back to the real site only when it's unset (the live app).
- `app/(app)/layout.tsx`: a purple **STAGING** bar across every page.

## Steps

1. **Create the project.** A new Supabase project in **Crescent's** organisation, not MubarakAuto. A free project is enough to start. Name it `crescent-staging`, region near Dubai if offered. This is a new, empty database: creating it changes nothing on live.
2. **Build the schema.** Apply `supabase/migrations/001…041` in order to the staging project only.
3. **Check it matches live (read-only).** Compare the staging schema with a schema-only dump of live: tables, functions and policies. This only *reads* live. Anything on live that no migration creates gets written into a new migration file first.
4. **Test data.**
   - Seed users: CEO, manager (Khalid), two inspectors, a trainee, all with `+staging` emails.
   - Seed a few weeks of bookings, reports and cash.
   - No real customer data is copied.
5. **App env** (on the staging Netlify site; values never go in git):
   ```
   NEXT_PUBLIC_APP_ENV=staging
   NEXT_PUBLIC_SUPABASE_URL=<staging project URL>
   NEXT_PUBLIC_SUPABASE_ANON_KEY=<staging anon key>
   SUPABASE_SERVICE_ROLE_KEY=<staging service key>
   NEXT_PUBLIC_PAY_LINK_BASE=<test pay page>/pay/
   STRIPE_SECRET_KEY=sk_test_…
   PDF_TOKEN_SECRET=<new random value>
   ```
6. **Deploy.** Deploy the staging site, sign in with the test accounts, and run the flows. The app should behave exactly like live today, before any new migration.
7. **Only then** apply 042–050 to staging one at a time, switch the app code, and test (BACKEND_CONNECTION_PLAN.md §0.2).

## Rules

- Never paste keys in chat; they go in the staging `.env` / Netlify env only.
- Never run a migration against `jwslaqufrdoodsxasxnr` from this work without Fahad's explicit go.
- Live rollout comes later, in a quiet hour, with a backup and saved rollback functions (see BACKEND_CONNECTION_PLAN.md §0.2).
