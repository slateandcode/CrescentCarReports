import Link from 'next/link'
import { notFound } from 'next/navigation'
import { ArrowLeft, Lock, X } from 'lucide-react'
import { requireUser, type SessionUser } from '@/lib/auth'
import { cn } from '@/lib/utils'
import { IS_DEMO } from '@/lib/env'
import { loadPeriod } from '@/lib/overview'
import { dubaiToday, getAlaanExtrasFor, getFinalizedCostMonths, getFirstOperatingMonth, getOperatingCostsPage } from '@/lib/operating-costs'
import { getMonthClose, tooEarlyToFinalize } from '@/lib/month-close'
import { getStaffMonth, getStaffRange } from '@/lib/payroll'
import { PeriodControl } from '@/components/home/PeriodControl'
import { BTN_SECONDARY, PageHeader } from '@/components/business/PageHeader'
import { AddCostButton } from '@/components/operating-costs/forms'
import { RecurringBills } from '@/components/operating-costs/bills'
import { billOf, isAlaanCost } from '@/components/operating-costs/categories'
import { Card, CardTitle, aed } from '@/components/marketing/ui'
import { CostLedger, CostTiles, InspectorFuel, OwnAlaanCard, OwnCarCard, PerInspectionChart, WhereItGoes, alaanOf } from '@/components/operating-costs/sections'
import { AlaanExtras } from '@/components/operating-costs/alaan'
import { FinalizeBar } from '@/components/operating-costs/close'
import { MonthStepper } from '@/components/payroll/parts'
import { DailyLedger } from '@/components/payroll/DailyLedger'
import { LinkPending } from '@/components/layout/LinkPending'

export const metadata = { title: 'Operating costs' }
export const dynamic = 'force-dynamic'

/** Daily staff cost loads every day of the period; all time is capped to the latest months. */
const MAX_DAILY_MONTHS = 12
const nextYm = (ym: string) => {
  const y = Number(ym.slice(0, 4))
  const m = Number(ym.slice(5, 7))
  return m === 12 ? `${y + 1}-01` : `${y}-${String(m + 1).padStart(2, '0')}`
}
/** YYYY-MM months from → to, inclusive. */
const monthsFromTo = (from: string, to: string) => {
  const out: string[] = []
  for (let ym = from; ym <= to && out.length < 600; ym = nextYm(ym)) out.push(ym)
  return out
}
/** The month holding the day before an exclusive end date. */
const lastMonthBefore = (end: string) => {
  const d = new Date(`${end}T00:00:00Z`)
  d.setUTCDate(d.getUTCDate() - 1)
  return d.toISOString().slice(0, 7)
}

const STAFF_ID = /^([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}|demo-[a-z0-9-]{1,40})$/i

/**
 * Business → Operating costs.
 *  - The CEO and the manager see the company: tiles, inspector fuel, where it
 *    goes, the per-inspection chart and the cost ledger. Alaan spend and what's
 *    recovered are the CEO's only (v456).
 *  - Inspectors and trainees see only their own costs (v332): their car and
 *    their daily jobs & company travel, month by month.
 *  - Daily staff cost (v315): one inspector's jobs, commission and company
 *    travel day by day, picked with tabs (`?who=<id>`) — each fuel row jumps
 *    there.
 *  - `?staff=<id>` opens one person's own-costs view for an admin.
 */
export default async function OperatingCostsPage({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  const [session, sp] = await Promise.all([requireUser(), searchParams])
  const admin = session.profile.role === 'admin'
  if (!admin) return <OwnCosts session={session} staffId={session.id} month={sp.m} admin={false} />
  if (sp.staff) {
    if (!STAFF_ID.test(sp.staff) || (!IS_DEMO && sp.staff.startsWith('demo-'))) notFound()
    return <OwnCosts session={session} staffId={sp.staff} month={sp.m} admin />
  }

  // Period floor and page data load in one parallel round.
  const ceo = session.access === 'ceo'
  const [period, data] = await loadPeriod(sp, getFirstOperatingMonth(), (p) =>
    getOperatingCostsPage({ start: p.start, end: p.end, year: Number(p.anchor.slice(0, 4)) }, { alaan: ceo }),
  )
  const today = dubaiToday()

  // Daily staff cost: one inspector at a time, over the whole period — a month, each month of
  // a quarter or a year, or (all time) the latest MAX_DAILY_MONTHS months.
  const curMonth = today.slice(0, 7)
  const periodMonths = monthsFromTo(period.start ? period.start.slice(0, 7) : period.min, [lastMonthBefore(period.end), curMonth].sort()[0])
  const dailyMonths = periodMonths.slice(-MAX_DAILY_MONTHS)
  const dailyCapped = dailyMonths.length < periodMonths.length
  // The job & travel breakdown opens only when an inspector's "View job & travel breakdown" is clicked (?who=).
  const who = data.fuel.rows.find((r) => r.id === sp.who)?.id ?? null
  const service = { service: session.access === 'manager' }
  const staff = !who
    ? null
    : period.kind === 'month'
      ? await getStaffMonth(who, period.anchor, service)
          .then((r) => (r.data ? { line: r.data.line, ledger: r.data.ledger, label: r.nav.label } : null))
          .catch(() => null)
      : await getStaffRange(who, dailyMonths, service)
          .then((r) => (r ? { line: r.line, ledger: r.ledger, label: dailyCapped ? `Last ${dailyMonths.length} months` : period.label } : null))
          .catch(() => null)
  const keep = new URLSearchParams()
  for (const [k, v] of Object.entries(sp)) if (v && k !== 'who') keep.set(k, v)
  const whoHref = (id: string) => {
    const q = new URLSearchParams(keep)
    q.set('who', id)
    return `/operating-costs?${q}#daily`
  }
  // Closing the breakdown goes back to the inspector table it was opened from.
  const closeHref = `/operating-costs${keep.size ? `?${keep}` : ''}#fuel`

  // Month-end close (v591, lib/month-close.ts): a finalized month is read-only throughout.
  const monthYm = period.kind === 'month' ? period.anchor : null
  const [close, lockedSet] = await Promise.all([
    monthYm ? getMonthClose('costs', monthYm) : Promise.resolve(null),
    getFinalizedCostMonths(period.min, curMonth),
  ])
  const lockNote = close ? `${period.label} is finalized — the CEO reopens it to make changes.` : null
  // Alaan spend is entered per month, so it is editable only on the Month view (and not once finalized).
  const editableMonth = period.kind === 'month' && !close ? period.start : null
  // Back-filling a past month defaults the quick-add date into that month.
  const defaultDate = period.kind === 'month' && period.start && period.end <= today ? period.start : today
  // Recurring bills, Salik & parking are typed per month and dated the 1st — never for a month still to come.
  const billMonth = editableMonth && editableMonth <= today ? editableMonth : null
  const fuelTotal = data.totals.fuel ?? 0
  const alaanTotal = alaanOf(data.totals)
  const otherTotal = Math.round((data.totals.total - fuelTotal) * 100) / 100
  // The merged card's two sections (same lines CostLedger and RecurringBills list — nothing counted twice).
  const billsTotal = Math.round(data.bills.reduce((a, b) => a + (b.fixed ?? 0) + (b.amount ?? 0), 0) * 100) / 100
  const additionalTotal =
    Math.round(data.ledger.filter((l) => !isAlaanCost(l.cost) && !(l.cost.recurrence === 'one_off' && billOf(l.cost))).reduce((a, l) => a + l.amount, 0) * 100) / 100

  return (
    <div className="space-y-5 sm:space-y-6">
      <PageHeader
        crumb="Business / Operating costs"
        title="Operating costs"
        description="Running costs only — marketing and payroll have their own pages."
        controls={
          <>
            {/* Changing the period keeps the inspector picked in Daily staff cost. */}
            <PeriodControl period={period} basePath={who ? `/operating-costs?who=${encodeURIComponent(who)}` : '/operating-costs'} />
            {!close && <AddCostButton />}
          </>
        }
      />

      {close && (
        <p className="flex flex-wrap items-center gap-x-2 gap-y-1 rounded-card-lg border border-chart-1/40 bg-chart-1/[0.06] px-4 py-3 text-[13px] text-text-secondary">
          <Lock size={14} className="text-chart-1" aria-hidden />
          <span className="font-semibold text-text-primary">{period.label} is finalized</span>
          <span>· everything below is locked{ceo ? ' — reopen it at the foot of the page' : ''}.</span>
        </p>
      )}

      <CostTiles data={data} periodLabel={period.label} />

      {/* Alaan spend and recovery are payroll figures — the CEO's (v456). */}
      <InspectorFuel
        data={data}
        editableMonth={editableMonth}
        periodLabel={period.label}
        ceo={ceo}
        dailyHref={whoHref}
        locked={lockNote}
        carMonth={monthYm ?? curMonth}
      />

      {staff && (
        <DailyLedger
          id="daily"
          eyebrow="Daily staff cost"
          title="Job & travel breakdown"
          days={staff.ledger}
          monthLabel={staff.label}
          perKm={staff.line.fuel.perKm}
          rateIsDefault={staff.line.fuel.rateIsDefault}
          carLabel={staff.line.fuel.carLabel}
          // Commission is the CEO's to see (and trainees earn none).
          showPay={ceo && staff.line.payRole !== 'trainee'}
          mode="costs"
          sub={
            ceo
              ? 'Open a day for its jobs and travel legs. Commission is shown for audit — it’s a Payroll cost, not in the total above.'
              : 'Open a day for its jobs and every travel leg behind the distance.'
          }
          controls={
            <div className="flex flex-wrap items-center gap-2">
              <div className="flex gap-1.5 overflow-x-auto scrollbar-hide" role="tablist" aria-label="Whose daily cost">
                {data.fuel.rows.map((r) => {
                  const on = r.id === who
                  return (
                    <Link
                      key={r.id}
                      href={whoHref(r.id)}
                      scroll={false}
                      role="tab"
                      aria-selected={on}
                      className={cn(
                        'shrink-0 whitespace-nowrap rounded-full border px-3.5 py-1.5 text-[13px] font-semibold transition-colors',
                        on ? 'border-text-primary bg-text-primary text-background' : 'border-border text-text-secondary hover:bg-subtle hover:text-text-primary',
                      )}
                    >
                      {r.name.split(' ')[0]}
                    </Link>
                  )
                })}
              </div>
              {dailyCapped && <span className="text-[12px] text-text-secondary">All time shows the latest {dailyMonths.length} months day by day — pick a year for older days.</span>}
              <Link
                href={closeHref}
                scroll={false}
                className="ml-auto inline-flex min-h-9 items-center gap-1.5 rounded-full px-3 text-[13px] font-semibold text-text-secondary hover:bg-subtle hover:text-text-primary"
              >
                <X size={15} aria-hidden /> Close breakdown
              </Link>
            </div>
          }
        />
      )}

      {/* Keyed on the month: figures typed but not saved never carry into another month. */}
      <AlaanExtras key={`alaan:${billMonth ?? period.label}`} rows={data.alaanExtras} month={billMonth} periodLabel={period.label} note={lockNote} />

      {/* Fixed monthly bills and additional costs: one card, two sections, one total (Fahad).
          Not overflow-hidden — the date picker opens below its field; the table rounds its own corners. */}
      <Card className="p-0 sm:p-0">
        <div className="flex flex-wrap items-end justify-between gap-x-6 gap-y-2 border-b border-border px-5 py-5 sm:px-[22px]">
          <CardTitle className="mb-0" title="Bills & additional costs" sub={`Everything that isn’t fuel or Alaan · ${period.label}`} />
          <p className="text-right">
            <span className="block text-[12px] font-medium text-text-secondary">Bills + additional</span>
            <span className="text-[22px] font-semibold leading-tight tracking-tight text-text-primary tabular-nums">{aed(billsTotal + additionalTotal)}</span>
          </p>
        </div>
        <RecurringBills embedded key={billMonth ?? period.label} bills={data.bills} month={billMonth} periodLabel={period.label} note={lockNote} />
        <CostLedger
          embedded
          ledger={data.ledger}
          periodLabel={period.label}
          defaultDate={defaultDate}
          today={today}
          otherTotal={otherTotal}
          lockedMonths={[...lockedSet]}
          addLocked={lockNote}
        />
      </Card>

      <div className="grid gap-4 lg:grid-cols-[5fr_8fr] lg:gap-5">
        <WhereItGoes totals={data.totals} periodLabel={period.label} />
        <PerInspectionChart
          months={data.months}
          highlight={periodMonths}
          currentMonth={curMonth}
          sub={period.kind === 'all' ? `${data.months[0]?.month.slice(0, 4) ?? ''} by month · all-time totals are above` : `${data.months[0]?.month.slice(0, 4) ?? ''} by month · lower is better`}
        />
      </div>

      {/* Month view: Draft / Finalized, and the CEO's Finalize / Reopen (v591). */}
      {monthYm && (
        <FinalizeBar
          month={monthYm}
          monthLabel={period.label}
          finalizedAt={close?.finalizedAt ?? null}
          canAct={ceo}
          tooEarly={tooEarlyToFinalize(monthYm)}
          summary={{
            fuel: fuelTotal,
            alaan: alaanTotal,
            other: Math.round((otherTotal - alaanTotal) * 100) / 100,
            total: data.totals.total,
            blankBills: data.bills.filter((x) => x.amount === null && x.fixed === null).length,
          }}
        />
      )}
    </div>
  )
}

/**
 * One person's own costs: their car and their daily jobs & company travel for
 * a month. Their own (and the manager's view of anyone) reads with the
 * service role — the inputs sit in admin- and CEO-only tables — and shows only
 * what that viewer may see: commission to the person themself and the CEO;
 * never Alaan or salary here.
 */
async function OwnCosts({ session, staffId, month, admin }: { session: SessionUser; staffId: string; month: string | undefined; admin: boolean }) {
  const own = staffId === session.id
  const { nav, data } = await getStaffMonth(staffId, month, { service: own || session.access === 'manager' })
  // Their own Salik & parking (v591) — read-only here, typed by the office.
  const extras = data ? await getAlaanExtrasFor(staffId, nav.month) : null
  if (!data) {
    if (!own) notFound()
    return (
      <div className="space-y-5 sm:space-y-6">
        {!admin && <MyMoneyTabs />}
        <PageHeader crumb="My costs" title="My operating costs" />
        <p className="rounded-card-lg border border-dashed border-border bg-card px-5 py-10 text-center text-[13.5px] text-text-secondary">
          Nothing to show yet — your costs appear once you’re on the inspection team.
        </p>
      </div>
    )
  }
  const { line, ledger, car } = data
  const first = line.name.trim().split(/\s+/)[0] || line.name
  // Commission: to the person themself and the CEO — and never for a trainee (they earn none).
  const showPay = (own || session.access === 'ceo') && line.payRole !== 'trainee'
  const base = admin ? `/operating-costs?staff=${encodeURIComponent(staffId)}` : '/operating-costs'

  return (
    <div className="space-y-5 sm:space-y-6">
      {!admin && <MyMoneyTabs />}
      <PageHeader
        crumb={admin ? 'Business / Operating costs' : 'My costs'}
        title={`${first} · operating costs`}
        description={own ? 'Your car, business km and justified business fuel — day by day.' : `${first}’s car, business km and justified business fuel — day by day.`}
        controls={
          <>
            <MonthStepper nav={nav} basePath={base} />
            {admin && (
              <Link href="/operating-costs" className={BTN_SECONDARY}>
                <ArrowLeft size={15} strokeWidth={2.25} /> All costs
              </Link>
            )}
          </>
        }
      />

      <OwnCarCard inspectorId={line.id} name={line.name} car={car} fuel={line.fuel} jobs={line.cars + line.shadowCars} monthLabel={nav.label} canEdit={admin} />

      {extras && <OwnAlaanCard salik={extras.salik} parking={extras.parking} monthLabel={nav.label} />}

      <DailyLedger
        days={ledger}
        monthLabel={nav.label}
        perKm={line.fuel.perKm}
        rateIsDefault={line.fuel.rateIsDefault}
        carLabel={line.fuel.carLabel}
        showPay={showPay}
        mode="costs"
        sub={
          showPay
            ? 'Open a day for its jobs and travel legs. Commission is for reference — it’s a Payroll cost, not an operating cost.'
            : 'Open a day for its jobs and every travel leg behind the distance.'
        }
      />
    </div>
  )
}

/**
 * Inspectors and trainees: My cash and My costs side by side. The phone bottom
 * nav has one slot for both (My cash, lit on this page too), so this strip is
 * the way between them.
 */
function MyMoneyTabs() {
  const tab = 'flex h-9 flex-1 items-center justify-center rounded-[9px] px-4 text-[13px] sm:flex-none'
  return (
    <nav aria-label="My money" className="flex w-full gap-0.5 rounded-xl bg-subtle p-[3px] sm:w-fit">
      <Link href="/cash" className={cn(tab, 'relative font-medium text-text-secondary hover:text-text-primary')}>
        <LinkPending />
        <span className="relative">My cash</span>
      </Link>
      <span aria-current="page" className={cn(tab, 'bg-card font-semibold text-text-primary shadow-[0_1px_3px_rgba(13,26,26,0.08)]')}>
        My costs
      </span>
    </nav>
  )
}
