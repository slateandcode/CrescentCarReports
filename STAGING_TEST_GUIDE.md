# Staging test guide

How to test the business console by hand on **staging** (a separate test database — nothing here touches the live dashboard), what data is in it, how each part is meant to work, and what you should see.

## Opening it

- Start it: the `dev-staging` launch config (or `node scripts/dev-staging.mjs`) → **http://localhost:4005**. A yellow "STAGING · test data only" bar shows on every page.
- Log in with the four test accounts in `.env.staging.local` (`STAGING_LOGIN_*`). Use a private window per person to be two people at once.

| Person | Login | Who they are |
|---|---|---|
| **Ronit (CEO)** | `STAGING_LOGIN_CEO_*` | The owner. Sees everything; the only one who receives cash, enters Alaan fuel spend, runs Payroll and the P&L. |
| **Khalid Manager** | `STAGING_LOGIN_KHALID_*` | Admin who also inspects. Bookings, Costs (not Alaan fuel), Marketing, B2B. No Payroll / P&L; Cash is read-only. |
| **Imran Inspector** | `STAGING_LOGIN_INSPECTOR_*` | Inspector. My Jobs, reports, own cash / costs / salary; can take bookings. |
| **Tariq Trainee** | `STAGING_LOGIN_TRAINEE_*` | Trainee. Files training reports only; never paid per car, never revenue. |

## What's in it

A realistic two months (`deploy/staging-seed/`), at about two-thirds of the live team's real volume:

- **October 2026 — the month to close.** 74 customer jobs (Imran 37, Khalid 37) across online card (some with a promo), cash, invoice and deposit; 6 Alpha jobs; travel recorded on some days; marketing spend and the inquiries behind it; subscriptions, one-off costs and October's Alaan Salik/parking and fuel; one bonus; month-end cash already received except two jobs. **Nothing is finalized or paid** — that's for you to do.
- **November 2026 so far.** 40 customer jobs, 2 Alpha and 2 Cash & Cars jobs, more spend, cash received on the 15th.
- **Today and ahead (as of 21 Nov).** Imran's 6:00 PM job and Khalid's 7:00 PM cash job today; about a dozen jobs over the next six days; two card bookings **waiting for payment**. These dates are fixed — after a few days they'll be in the past; re-run the seed with new dates to roll them forward.
- **Home tasks** (v591 list). October's month-end tasks are overdue until you finalize October.

Prices: Standard AED 299, Comprehensive AED 349, B2B AED 399. Real UAE pump prices for Sep–Nov 2026 are loaded.

## How each part works — and what to try

### 1. Bookings (Ronit, Khalid or Imran)
- **Card booking = "Pending payment"** until the customer pays the link; Stripe then confirms it and it's dispatched. A staff card booking never blocks an inspector — **the first paid booking for a slot wins**.
- *Try:* Bookings → **Awaiting payment** shows *Victor Lima* (24 Nov, held for Imran) and *Sana Mirza* (25 Nov). Cancel one. Make a **Manual booking** — pick Cash (confirmed straight away) or Online / card (goes to Awaiting payment with a link to copy).
- There's no "unassigned" list in v591: a paid booking is always placed with a free inspector (by the dispatcher, or when the website payment lands). *Ethan Clarke* (26 Nov) is such a booking — on Khalid's schedule.
- Tariq can't open Bookings.

### 2. Today and My Jobs (Imran, Khalid)
- Home shows the next job, when to leave home and the route. A **cash job asks you to confirm the cash is collected before the report starts**.
- *Try:* as Khalid, *Aisha Rahman* today 7:00 PM → confirm cash (AED 349) → Start report. As Imran, *Michael Brown* 6:00 PM → Start report.

### 3. Reports and travel (inspectors)
- The report's **Travel** card ("Where did you come from? / Where are you going next?") records the day's km; those km replace the 90 km-a-job estimate in fuel. Km come from the area model; type the real km with a reason if it's wrong.
- *Try:* in Imran's report pick Home → job → Home, save, and see the km in Costs. Complete the report — it then counts as a car in Payroll (commission) and in fuel.
- *Try:* as Tariq, **New report** → Start Standard report — a training report (no commission, no revenue).

### 4. Cash (Ronit receives; inspectors see their own; Khalid read-only)
- Cash goes **straight from the inspector to Ronit**. "Should have" = collected − received.
- October now: collected AED 3,638, received AED 3,040 at month-end, **AED 598 not received** — Imran owes AED 299 (*Leila Haddad*), Khalid owes AED 299 (*Kevin Osei*). November: cash up to the 14th was received on the 15th; AED 2,293 is still with the team.
- *Try:* Cash → October → **Receive from Imran** (full or part) → it reconciles oldest jobs first; **Undo** it. **Finalize October** is refused while cash is owed — receive it, then finalize. Export the CSV.

### 5. Operating costs and fuel (Ronit, Khalid; Alaan fuel is Ronit's)
- **Fuel rate = the month's pump price ÷ the car's km per litre.** Imran: Corolla, Special 95, 14.5 km/L → October AED 4.28 ÷ 14.5 = **AED 0.30/km**. Khalid: Sunny, E-Plus 91, 16 km/L → AED 4.21 ÷ 16 = **AED 0.26/km**. A month without a price uses the last one ("Oct price").
- **Recovery = Alaan fuel spend − justified fuel**, never below zero. October: Imran spent AED 945 vs AED 1,013 justified (under → nothing recovered); Khalid AED 1,085 vs AED 921 → **AED 164 off his pay**.
- October total **AED 3,989**: fuel 1,934 (6,932 km) + Alaan Salik/parking 310 + bills and one-offs 1,745.
- *Try:* type November's Alaan; change a fuel price for November and watch the rates move; **Edit car** (average, fuel type); add a cost; **Finalize October** → edits are refused, the Home task ticks, the P&L freezes; **Reopen** puts it back.

### 6. Marketing (Ronit, Khalid)
- Spend by channel; inquiries → customers; CAC / ROAS count **paid-ad customers only** (Google = paid by default; TikTok / Meta only when the booking is tagged "Paid ad").
- October spend **AED 3,750**. Conversion by channel runs about 45–70% (e.g. October TikTok 18 inquiries → 11 customers).
- *Try:* **Log inquiry** (phone, source, follow-up); mark one booked / lost; **Finalize** October marketing.

### 7. Payroll (Ronit) and My salary (everyone)
- Net = base + commission (cars **led**) ± bonus/deduction − fuel recovery. (No meal allowance — removed at Ronit's request.)
- October (as seeded): **Khalid** 4,000 + 40 cars × his rate + 250 bonus − 164 fuel; **Imran AED 4,600** (3,000 + 40 × 40); **Tariq AED 2,000** (trainee — no commission). Rates are editable in Payroll, so these move when someone changes them (Khalid's rate has since been set to AED 30 on the preview).
- **Mark paid** saves the payslip as paid: later changes don't move it, they show as "AED X still owed"; bonuses/settings for a paid month are refused. **Undo paid** unlocks it.

### 8. B2B — Alpha and Cash & Cars (Ronit, Khalid)
- Billed on the 1st and 15th, never per customer. Alpha has **8 jobs (6 October, 2 November), AED 3,192, ready to invoice**; Cash & Cars has 2 November jobs.
- *Try:* **Generate Alpha invoice** → mark sent / paid.

### 9. Profit & Loss (Ronit) and Home
- Revenue counts paid jobs by inspection date; **cash only once collected**; invoices and B2B at their rate. Costs = marketing + operating (incl. justified fuel) + payroll (gross pay).
- October: revenue **AED 25,440** (80 paid jobs incl. Alpha 2,394) and a healthy profit (about 20% margin). Figures move as people edit — e.g. after Khalid's rate change: expenses AED 19,789, profit AED 5,651.
- Home's revenue and profit match the P&L for the same period.

### Month-end close, in order
1. Receive all cash → **Finalize** Cash.  2. Upload ad spend → **Finalize** Marketing.  3. Enter Alaan (fuel, Salik, parking), check bills → **Finalize** Costs.  4. **Mark paid** in Payroll.  Each finalize ticks its Home task; the P&L then shows the frozen month.

## Resetting the data

Needs a Supabase access token (staging only; revoke it after):

```bash
SBP=<token> python <sbx.py> . --file deploy/staging-seed/staging-unseed.sql
SBP=<token> python <sbx.py> . --file deploy/staging-tests/99_tidy.sql
SBP=<token> python <sbx.py> . --file deploy/staging-seed/staging-seed.sql
```

`make-staging-seed.py` regenerates `staging-seed.sql` if the data needs changing. The automated test suites change some of this data (cars, cash, payroll) while they run; their full run puts it back at the end.
