import Link from 'next/link'
import { notFound } from 'next/navigation'
import { ArrowLeft, Lock } from 'lucide-react'
import { requireUser, type SessionUser } from '@/lib/auth'
import { cn } from '@/lib/utils'
import { IS_DEMO } from '@/lib/env'
import { loadPeriod } from '@/lib/overview'
import { periodHref } from '@/lib/period-href'
import { dubaiToday, getAlaanExtrasFor, getFinalizedCostMonths, getFirstOperatingMonth, getOperatingCostsPage, type FuelView } from '@/lib/operating-costs'
import { getAlaanHalves } from '@/lib/alaan'
import { ALAAN_FROM, type AlaanHalf } from '@/lib/alaan-types'
import { getJobs } from '@/lib/jobs'
import { dueDay, monthViewOf, viewDays, viewLong, viewShort, type HalfLine } from '@/lib/marketing-halves'
import { getMonthClose, tooEarlyToFinalize } from '@/lib/month-close'
import { getLedCars, getStaffMonth } from '@/lib/payroll'
import { PeriodControl } from '@/components/home/PeriodControl'
import { BTN_SECONDARY, PageHeader } from '@/components/business/PageHeader'
import { JumpBar } from '@/components/bookings/v2/JumpBar'
import { MonthTabs } from '@/components/marketing/MonthTabs'
import { AddCostButton } from '@/components/operating-costs/forms'
import { RecurringBills } from '@/components/operating-costs/bills'
import { Card, CardTitle, aed } from '@/components/marketing/ui'
import { CostLedger, FUEL_COLS, FUEL_COLS_CEO, InspectorFuel, OwnAlaanCard, OwnCarCard, PerInspectionChart, WhereItGoes, alaanOf } from '@/components/operating-costs/sections'
import { CostGraphs, CostHalves, CostSummary, MissingAlaan, type CostFigures } from '@/components/operating-costs/halves'
import { AlaanBox } from '@/components/operating-costs/AlaanBox'
import { JobBreakdown } from '@/components/operating-costs/JobBreakdown'
import { AlaanExtras } from '@/components/operating-costs/alaan'
import { DistanceLimit, ExtraDistance, type DistanceDay } from '@/components/operating-costs/distance'
import { OilChanges } from '@/components/operating-costs/oil'
import { readLimitPct, readSentJourneys } from '@/lib/journeys'
import { getOilChanges } from '@/lib/oil'
import { FinalizeBar } from '@/components/operating-costs/close'
import { MonthStepper } from '@/components/payroll/parts'
import { DailyLedger } from '@/components/payroll/DailyLedger'
import { LinkPending } from '@/components/layout/LinkPending'

export const metadata = { title: 'Operating costs' }
export const dynamic = 'force-dynamic'

const round2 = (n: number) => Math.round(n * 100) / 100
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
const dayBefore = (end: string) => new Date(Date.parse(`${end}T00:00:00Z`) - 86_400_000).toISOString().slice(0, 10)
/** The month holding the day before an exclusive end date. */
const lastMonthBefore = (end: string) => dayBefore(end).slice(0, 7)

const STAFF_ID = /^([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}|demo-[a-z0-9-]{1,40})$/i

/**
 * Business → Operating costs.
 *  - The CEO and the manager see the company. A month is read in halves (client
 *    update, Dec 2026): 1–15, 16–month end and the full month, like Marketing;
 *    the Alaan spend typed per half fills in Salik & parking and what each
 *    inspection cost. Bills, additional costs and the month-end close are on the
 *    full month. Commission (from Payroll), the Alaan spend and what's recovered
 *    are the CEO's only (v456).
 *  - Inspectors and trainees see only their own costs (v332): their car and
 *    their daily jobs & company travel, month by month.
 *  - `?who=<id>` opens that inspector's jobs and travel, day by day, under their
 *    row of the fuel table.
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
    getOperatingCostsPage({ start: p.start, end: p.end, year: Number(p.anchor.slice(0, 4)) }, { alaan: ceo, halves: p.kind === 'month' }),
  )
  const today = dubaiToday()
  const curMonth = today.slice(0, 7)
  const monthYm = period.kind === 'month' ? period.start!.slice(0, 7) : null
  const periodMonths = monthsFromTo(period.start ? period.start.slice(0, 7) : period.min, [lastMonthBefore(period.end), curMonth].sort()[0])
  const view = monthYm ? monthViewOf(sp.view, monthYm, today) : 'end'
  const half = !!monthYm && view !== 'end'
  // The days on screen: the tab's, or the whole period's.
  const range = monthYm ? viewDays(monthYm, view) : { from: period.start ?? `${period.min}-01`, end: period.end }

  // The inspector whose job & travel breakdown is open.
  const who = data.fuel.rows.find((r) => r.id === sp.who)?.id ?? null
  const year = String(data.year)
  const months = [periodMonths[0], `${year}-01`, `${year}-12`].filter(Boolean).sort()
  const upto = [months[months.length - 1], curMonth].sort()[0]
  const [close, lockedSet, led, alaan, jobs, journeys, limitPct, oil] = await Promise.all([
    // Month-end close (v591, lib/month-close.ts): a finalized month is read-only throughout.
    monthYm ? getMonthClose('costs', monthYm) : Promise.resolve(null),
    getFinalizedCostMonths(period.min, curMonth),
    // Commission as Payroll pays it, by the day of each inspection.
    ceo ? getLedCars(months[0], upto, { travel: false }).then((x) => x.cars) : Promise.resolve(null),
    getAlaanHalves([monthYm ?? `${year}-01`, ALAAN_FROM > `${year}-01` ? ALAAN_FROM : `${year}-01`].sort()[0], upto),
    who ? getJobs({ start: range.from, end: range.end }, { commission: ceo }) : Promise.resolve([]),
    monthYm ? readSentJourneys({ from: range.from, to: dayBefore(range.end) }) : Promise.resolve([]),
    IS_DEMO ? 10 : readLimitPct(),
    half ? null : getOilChanges(data.fuel.rows, today),
  ])
  const commissionIn = (from: string, end: string) => (led ? round2(led.filter((c) => c.date >= from && c.date < end).reduce((a, c) => a + c.commission, 0)) : null)
  const commissionBy = led && new Map(data.months.map((m) => [m.month, commissionIn(`${m.month}-01`, `${nextYm(m.month)}-01`) ?? 0]))

  // ── The month's halves ──
  const halfOf = (line: HalfLine) => alaan.find((h) => h.ym === monthYm && h.line === line)
  const [a1, a2] = [halfOf('ads_1'), halfOf('ads_2')]
  const byHalf = a1?.byHalf ?? false
  const missing: HalfLine[] = [a1, a2].flatMap((h) => (h && !h.recorded ? [h.line] : []))
  const h1 = data.halves?.mid
  const h2 = data.halves?.h2
  // A month typed whole (before Dec 2026): its Salik & parking shared between the halves by cars.
  const monthExtras = alaanOf(data.totals)
  const shared = h1 && h2 && h1.cars + h2.cars ? round2((monthExtras * h1.cars) / (h1.cars + h2.cars)) : 0
  const figuresOf = (v: FuelView, line: HalfLine, from: string, end: string): CostFigures => {
    const a = halfOf(line)
    const extras = a?.byHalf ? (a.recorded ? a.extras : null) : line === 'ads_1' ? shared : round2(monthExtras - shared)
    return { fuel: v.fuel.credit, commission: commissionIn(from, end), extras, cars: v.cars }
  }
  const mid = monthYm ? viewDays(monthYm, 'mid') : null
  const f1 = h1 && mid ? figuresOf(h1, 'ads_1', mid.from, mid.end) : null
  const f2 = h2 && mid ? figuresOf(h2, 'ads_2', mid.end, period.end) : null
  const full: CostFigures = {
    fuel: data.totals.fuel ?? 0,
    commission: commissionIn(period.start ?? '0000-01-01', period.end),
    extras: missing.length ? null : monthExtras,
    cars: data.cars,
  }
  const figures = view === 'mid' && f1 ? f1 : view === 'h2' && f2 ? f2 : full
  // The strip and the blanks follow the tab on screen.
  const missingHere = view === 'end' ? missing : missing.filter((l) => l === (view === 'mid' ? 'ads_1' : 'ads_2'))

  // The fuel table of the tab: a half's Alaan fuel is the figure typed for it.
  const alaanHere = view === 'mid' ? a1 : view === 'h2' ? a2 : undefined
  const fuelView = half ? withAlaan(view === 'mid' ? h1! : h2!, ceo && byHalf ? alaanHere : undefined) : data

  const lockNote = close ? `${period.label} is finalized — the CEO reopens it to make changes.` : null
  const editableMonth = monthYm && !close ? period.start : null
  // Back-filling a past month defaults the quick-add date into that month.
  const defaultDate = monthYm && period.end <= today ? period.start! : today
  // Bills (and Salik & parking of a month typed whole) are dated the 1st — never for a month still to come.
  const billMonth = editableMonth && editableMonth <= today ? editableMonth : null
  const fuelTotal = data.totals.fuel ?? 0
  const otherTotal = round2(data.totals.total - fuelTotal)
  // Bills and additional costs: everything that isn't fuel or Alaan, each line once.
  const fixed = round2(otherTotal - monthExtras)
  const label = half ? viewLong(monthYm, view) : period.label

  // ── Days driven further than Google Maps + the limit, and each inspector's average over it ──
  const people = new Map(data.fuel.rows.map((r) => [r.id, { name: r.name.trim().split(/\s+/)[0] || r.name, perKm: r.costPerKm }]))
  const distance: DistanceDay[] = journeys
    .filter((j) => j.status !== 'ok' || j.firstKm !== null)
    .map((j) => ({ id: j.id, name: people.get(j.inspectorId)?.name ?? 'Inspector', date: j.date, mapsKm: j.mapsKm, drivenKm: j.drivenKm, limitKm: j.limitKm, firstKm: j.firstKm, reason: j.reason, status: j.status, perKm: people.get(j.inspectorId)?.perKm ?? 0 }))
    .sort((a, b) => b.date.localeCompare(a.date))
  const averages = [...people].flatMap(([id, p]) => {
    const own = journeys.filter((j) => j.inspectorId === id)
    const maps = own.reduce((a, j) => a + j.mapsKm, 0)
    return maps > 0 ? [{ name: p.name, pct: Math.max(0, Math.round((own.reduce((a, j) => a + j.drivenKm, 0) / maps - 1) * 100)) }] : []
  })
  const waiting = new Map<string, number>()
  for (const j of journeys) if (j.status === 'waiting') waiting.set(j.inspectorId, (waiting.get(j.inspectorId) ?? 0) + 1)

  // ── Links: a tab keeps the open breakdown, the breakdown keeps the tab ──
  const keep = new URLSearchParams()
  for (const [k, v] of Object.entries(sp)) if (v && k !== 'who') keep.set(k, v)
  const whoHref = (id: string) => {
    const q = new URLSearchParams(keep)
    q.set('who', id)
    return `/operating-costs?${q}#daily`
  }
  // Closing the breakdown goes back to the inspector table it was opened from.
  const closeHref = `/operating-costs${keep.size ? `?${keep}` : ''}#fuel`
  const tabBase = periodHref('month', period.anchor, who ? `/operating-costs?who=${encodeURIComponent(who)}` : '/operating-costs')
  const tabOf = (line: HalfLine) => (line === 'ads_1' ? tabBase : `${tabBase}&view=h2`)
  const dueNow = (line: HalfLine) => !!monthYm && missing.includes(line) && today >= dueDay(monthYm, line)

  // ── Daily graphs: each day's own fuel and commission, Salik & parking evenly over the days so far ──
  const days: string[] = []
  if (monthYm) for (let t = Date.parse(`${range.from}T12:00:00Z`); t < Date.parse(`${range.end}T00:00:00Z`); t += 86_400_000) days.push(new Date(t).toISOString().slice(0, 10))
  const sofar = days.filter((d) => d <= today).length
  const perDay = (d: string, i: number) =>
    i < sofar
      ? fuelView.fuel.days.reduce((a, x) => a + (x.date === d ? x.allowance : 0), 0) + (led ?? []).reduce((a, c) => a + (c.date === d ? c.commission : 0), 0) + (figures.extras ?? 0) / sofar
      : 0

  const legacyEntry = !!monthYm && !byHalf
  const showExtras = !monthYm || (legacyEntry && !half)
  const jump = [
    ...(half && byHalf ? [{ id: 'oc-alaan', label: 'Alaan spend' }] : []),
    ...(monthYm && !half ? [{ id: 'oc-halves', label: 'First vs second half' }] : []),
    { id: 'oc-totals', label: 'Totals' },
    ...(distance.length ? [{ id: 'oc-approvals', label: 'Fuel approvals' }] : []),
    { id: 'oc-fuel', label: 'Fuel by inspector' },
    ...(monthYm ? [{ id: 'oc-daily', label: 'Charts' }] : []),
    ...(showExtras ? [{ id: 'oc-extras', label: 'Salik & parking' }] : []),
    ...(half
      ? []
      : [
          ...(oil ? [{ id: 'oc-oil', label: 'Oil changes' }] : []),
          { id: 'oc-bills', label: 'Bills & additional costs' },
          { id: 'oc-where', label: 'Where it goes' },
        ]),
    ...(monthYm && !half ? [{ id: 'oc-finalize', label: 'Finalize' }] : []),
  ]

  return (
    <div className="space-y-5 sm:space-y-6">
      <PageHeader
        crumb="Business / Operating costs"
        title="Operating costs"
        description="Running costs only — marketing and payroll have their own pages."
        controls={
          <>
            {/* Changing the period keeps the open breakdown. */}
            <PeriodControl period={period} basePath={who ? `/operating-costs?who=${encodeURIComponent(who)}` : '/operating-costs'} />
            {!close && !half && <AddCostButton />}
          </>
        }
      />

      <JumpBar key={jump.map((j) => j.id).join()} center items={jump} />

      {monthYm && (
        <div className="flex sm:justify-end">
          <MonthTabs ym={monthYm} view={view} today={today} base={tabBase} label="Operating costs period" dots={{ mid: dueNow('ads_1'), h2: dueNow('ads_2') }} />
        </div>
      )}

      {close && (
        <p className="flex flex-wrap items-center gap-x-2 gap-y-1 rounded-card-lg border border-chart-1/40 bg-chart-1/[0.06] px-4 py-3 text-[13px] text-text-secondary">
          <Lock size={14} className="text-chart-1" aria-hidden />
          <span className="font-semibold text-text-primary">{period.label} is finalized</span>
          <span>· everything below is locked{ceo ? ` — reopen it at the foot of ${half ? 'the Full month tab' : 'the page'}` : ''}.</span>
        </p>
      )}

      {half && byHalf && alaanHere && (
        <div id="oc-alaan" className="scroll-mt-32">
          <AlaanBox ym={monthYm} line={alaanHere.line} people={alaanHere.people} today={today} locked={lockNote} />
        </div>
      )}

      {monthYm && !half && f1 && f2 && (
        <div id="oc-halves" className="scroll-mt-32">
          <CostHalves
            ym={monthYm}
            h1={f1}
            h2={f2}
            hint={
              missing.length
                ? `Enter the Alaan spend in the ${missing.map((l) => viewShort(monthYm, l === 'ads_1' ? 'mid' : 'h2')).join(' and ')} tab${missing.length > 1 ? 's' : ''} to fill the blanks.`
                : null
            }
          />
        </div>
      )}

      {monthYm && <MissingAlaan ym={monthYm} lines={missingHere} today={today} hrefOf={half ? undefined : tabOf} />}

      <div id="oc-totals" className="scroll-mt-32">
        <CostSummary f={figures} fixed={fixed} half={half} />
      </div>

      {distance.length > 0 && (
        <div id="oc-approvals" className="scroll-mt-32">
          <ExtraDistance days={distance} averages={averages} limitPct={limitPct} canDecide={ceo} locked={lockNote} />
        </div>
      )}

      {/* Alaan spend and recovery are payroll figures — the CEO's (v456). */}
      <div id="oc-fuel" className="scroll-mt-32">
        <InspectorFuel
          data={{ ...fuelView, fuelPrices: data.fuelPrices }}
          editableMonth={editableMonth}
          entry={byHalf || !monthYm ? 'halves' : half ? 'whole' : 'month'}
          periodLabel={label}
          ceo={ceo}
          dailyHref={whoHref}
          closeHref={closeHref}
          openId={who}
          breakdown={
            who && (
              <JobBreakdown
                key={`${who}:${range.from}:${range.end}`}
                days={fuelView.fuel.days.filter((d) => d.inspectorId === who && d.km > 0).map((d) => ({ date: d.date, km: d.km, fuel: d.allowance, estimated: d.estimated }))}
                jobs={jobs.filter((j) => j.status === 'done' && (j.inspectorId === who || j.riderIds.includes(who)))}
                cols={ceo ? FUEL_COLS_CEO : FUEL_COLS}
                fuelLast={!ceo}
                today={today}
                period={label}
              />
            )
          }
          locked={lockNote}
          carMonth={monthYm ?? curMonth}
          waiting={ceo ? waiting : undefined}
          limit={<DistanceLimit pct={limitPct} editable={ceo && !IS_DEMO} />}
        />
      </div>

      {monthYm && (
        <div id="oc-daily" className="scroll-mt-32">
          <CostGraphs days={days} upto={sofar} cars={days.map((d) => fuelView.carDates.filter((x) => x === d).length)} cost={figures.extras === null ? null : days.map(perDay)} />
        </div>
      )}

      {/* Months typed in halves have their box at the top of each half. Keyed on the month: figures typed but not saved never carry into another month. */}
      {showExtras && (
        <div id="oc-extras" className="scroll-mt-32">
          <AlaanExtras key={`alaan:${billMonth ?? period.label}`} rows={data.alaanExtras} month={billMonth} periodLabel={period.label} note={lockNote} />
        </div>
      )}

      {half ? (
        <p className="rounded-card-lg border border-dashed border-border px-4 py-3 text-[12.5px] text-text-secondary">
          {legacyEntry
            ? 'Alaan spend for this month was entered once, for the whole month. Monthly bills and additional costs are counted in the Full month tab.'
            : 'Monthly bills and additional costs are counted in the Full month tab.'}
        </p>
      ) : (
        <>
          {oil && (
            <div id="oc-oil" className="scroll-mt-32">
              <OilChanges plan={oil.plan} cars={oil.cars} today={today} />
            </div>
          )}

          {/* Fixed monthly bills and additional costs: one card, two sections, one total (Fahad).
              Not overflow-hidden — the date picker opens below its field; the table rounds its own corners. */}
          <div id="oc-bills" className="scroll-mt-32">
            <Card className="p-0 sm:p-0">
              <div className="flex flex-wrap items-end justify-between gap-x-6 gap-y-2 border-b border-border px-5 py-5 sm:px-[22px]">
                <CardTitle className="mb-0" title="Bills & additional costs" sub={`Everything that isn’t fuel or Alaan · ${period.label}`} />
                <p className="text-right">
                  <span className="block text-[12px] font-medium text-text-secondary">Bills + additional</span>
                  <span className="text-[22px] font-semibold leading-tight tracking-tight text-text-primary tabular-nums">{aed(fixed)}</span>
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
          </div>

          <div id="oc-where" className="grid scroll-mt-32 gap-4 lg:grid-cols-[5fr_8fr] lg:gap-5">
            <WhereItGoes totals={data.totals} commission={full.commission} periodLabel={period.label} />
            <PerInspectionChart
              months={data.months}
              commission={commissionBy}
              pending={[...new Set(alaan.filter((h) => !h.recorded).map((h) => h.ym))]}
              highlight={periodMonths}
              currentMonth={curMonth}
              sub={period.kind === 'all' ? `${year} by month · all-time totals are above` : `${year} by month · fuel, Salik & parking${ceo ? ', commission' : ''}. The rest is fixed cost.`}
            />
          </div>
        </>
      )}

      {/* Full month: Draft / Finalized, and the CEO's Finalize / Reopen (v591). */}
      {monthYm && !half && (
        <div id="oc-finalize" className="scroll-mt-32">
          <FinalizeBar
            month={monthYm}
            monthLabel={period.label}
            finalizedAt={close?.finalizedAt ?? null}
            canAct={ceo}
            tooEarly={tooEarlyToFinalize(monthYm)}
            summary={{
              fuel: fuelTotal,
              commission: full.commission,
              alaan: monthExtras,
              other: round2(otherTotal - monthExtras),
              total: round2(data.totals.total + (full.commission ?? 0)),
              blankBills: data.bills.filter((x) => x.amount === null && x.fixed === null).length,
              waitingDistance: journeys.filter((j) => j.status === 'waiting').length,
            }}
          />
        </div>
      )}
    </div>
  )
}

/** A half's fuel table with the Alaan fuel typed for it, and what that half would recover. */
function withAlaan(v: FuelView, half: AlaanHalf | undefined): FuelView {
  if (!half) return v
  const rows = v.fuel.rows.map((r) => {
    const alaan = half.people.find((p) => p.id === r.id)?.fuel ?? null
    return { ...r, alaan, toRecover: alaan === null ? null : round2(Math.max(0, alaan - r.fuelCredit)) }
  })
  return { ...v, fuel: { ...v.fuel, rows } }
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
