import { Fragment } from 'react'
import Link from 'next/link'
import { ChevronRight, Lock, Repeat } from 'lucide-react'
import type { FuelRow, LedgerRow, MonthBar, OperatingCostsPage, OperatingCostTotals } from '@/lib/operating-costs'
import type { FuelSummary } from '@/lib/fuel'
import { Donut, Swatch } from '@/components/home/charts'
import { Card, CardTitle, Chip, aed, num, DASH } from '@/components/marketing/ui'
import { aed as aedFils } from '@/components/payroll/parts'
import { CarSettings, type CarInspector } from './CarSettings'
import { FuelPrices } from './FuelPrices'
import { PerInspectionChart as PerInspectionChartView, type PerInspectionGroup, type PerInspectionMonth } from './PerInspectionChart'
import { AlaanFigure, AlaanInput, AlaanPreview, AlaanTotal, CostRowActions, QuickAddCost, type AlaanRow } from './forms'
import { SLICES, billOf, categoryColor, categoryLabel, gradeLabel, isAlaanCost, type CostSlice, type InspectorCar } from './categories'
import { SectionHeading } from './bills'
import { cn } from '@/lib/utils'

/** Server-rendered sections of the Operating costs page (Figma frame 64:2). */

const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December']
const TH = 'py-2.5 text-[10.5px] font-semibold uppercase tracking-[0.06em] text-text-secondary'

const dubaiDay = (iso: string) => new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Dubai' }).format(new Date(iso))
/** "05 Sep 2026" for a YYYY-MM-DD — by hand: ICU's en-GB short month is "Sept", and server and browser must agree. */
const fmtDate = (d: string) => `${d.slice(8, 10)} ${MONTHS[Number(d.slice(5, 7)) - 1].slice(0, 3)} ${d.slice(0, 4)}`
const monthName = (ym: string) => MONTHS[Number(ym.slice(5, 7)) - 1]
const monthYear = (d: string) => `${monthName(d).slice(0, 3)} ${d.slice(0, 4)}`
const share = (v: number | null, total: number) => (v === null || total <= 0 ? `${DASH}%` : `${Math.round((v / total) * 100)}%`)
const sliceValue = (t: OperatingCostTotals, k: CostSlice): number => (k === 'fuel' ? (t.fuel ?? 0) : (t.byCategory?.[k] ?? 0))
const perKm = (v: number | null) => `AED ${v === null ? DASH : v.toFixed(2)} / km`
const nf1 = new Intl.NumberFormat('en-AE', { maximumFractionDigits: 1 })
const km = (v: number) => `${nf1.format(v)} km`
/** "1,240 km from travel · 180 km estimated" */
const kmNote = (f: FuelSummary) =>
  f.km === 0 ? 'No business travel' : f.estimatedKm > 0 ? (f.legKm > 0 ? `${km(f.estimatedKm)} estimated (90 km per job)` : 'Estimated: route not known (90 km per job)') : `From ${f.legs} travel leg${f.legs === 1 ? '' : 's'}`

// ── Tiles ────────────────────────────────────────────────────────────────────

/** A plain labelled figure (v515): a short label, a big number, at most one small line. */
function Tile({
  label,
  value,
  sub,
  subTone,
  highlight,
  strong,
  className,
}: {
  label: React.ReactNode
  value: React.ReactNode
  sub?: React.ReactNode
  subTone?: 'attention'
  /** The figure the section is for (Recover from payroll) — tinted so it's found first. */
  highlight?: boolean
  /** A total — the brand tint. */
  strong?: boolean
  className?: string
}) {
  return (
    <div
      className={cn(
        'flex min-w-0 flex-col rounded-xl border px-4 py-3.5',
        highlight ? 'border-attention/40 bg-attention-muted' : strong ? 'border-chart-1/30 bg-chart-1/[0.06]' : 'border-border bg-card',
        className,
      )}
    >
      <p className="flex items-center gap-2 text-[12.5px] font-medium text-text-secondary">{label}</p>
      <p className="mt-1 text-[22px] font-semibold leading-tight tracking-tight text-text-primary tabular-nums">{value}</p>
      {sub && <p className={cn('mt-1 text-[12px] leading-snug', subTone === 'attention' ? 'font-medium text-attention' : 'text-text-secondary')}>{sub}</p>}
    </div>
  )
}

/** Salik + parking (v591 "Alaan") in a period's totals. */
export const alaanOf = (t: OperatingCostTotals) => Math.round(((t.byCategory?.salik ?? 0) + (t.byCategory?.parking ?? 0)) * 100) / 100

// ── Inspector fuel ───────────────────────────────────────────────────────────

/** Alaan entry status (v456): a saved figure — even 0 — is "Saved"; blank is "Not entered". */
function AlaanStatus({ value }: { value: number | null }) {
  return value === null ? (
    <span className="text-[11.5px] font-medium text-text-secondary">Not entered yet</span>
  ) : (
    <span className="text-[11.5px] font-semibold text-chart-positive">Saved</span>
  )
}

// One grid per row: a table on desktop (the client's v591 columns); on phones the same
// cells stack as a block per inspector (name, then three figures a line), each figure
// with its own label. The fuel rate sits under the name on phones.
export const FUEL_COLS_CEO =
  'lg:grid-cols-[minmax(0,2.7fr)_minmax(0,0.45fr)_minmax(0,0.95fr)_minmax(0,0.85fr)_minmax(0,1fr)_minmax(0,1.1fr)_minmax(0,0.95fr)_minmax(0,0.9fr)]'
export const FUEL_COLS = 'lg:grid-cols-[minmax(0,2.4fr)_minmax(0,0.6fr)_minmax(0,1fr)_minmax(0,0.9fr)_minmax(0,1.1fr)]'
const FUEL_ROW = 'grid grid-cols-3 gap-x-3 gap-y-3.5 px-5 sm:px-[22px] lg:items-center lg:gap-x-4'
/** "AED 0.23/km" — the client's compact rate, for the narrow Fuel rate column. */
const rateCompact = (v: number) => `AED ${v.toFixed(2)}/km`
const f1 = (n: number) => String(Math.round(n * 10) / 10)

/** How a fuel rate was set, short: "4.04/L ÷ 14 km/L", "tank ÷ range", "default". */
function rateBasisShort(f: Pick<FuelSummary, 'rateBasis' | 'pricePerLitre' | 'kmPerLitre'>): string {
  if (f.rateBasis === 'price' && f.pricePerLitre !== null && f.kmPerLitre) return `${f.pricePerLitre.toFixed(2)}/L ÷ ${f1(f.kmPerLitre)} km/L`
  if (f.rateBasis === 'tank') return 'tank ÷ range'
  return 'default'
}

/** The full note: "Per km · AED 4.04 / L Special 95 ÷ 14 km/L". */
function rateBasisLong(f: Pick<FuelSummary, 'rateBasis' | 'pricePerLitre' | 'kmPerLitre'>, car: InspectorCar | null): string {
  if (f.rateBasis === 'price' && f.pricePerLitre !== null && f.kmPerLitre) return `Per km · AED ${f.pricePerLitre.toFixed(2)} / L ${gradeLabel(car?.fuel_grade)} ÷ ${f1(f.kmPerLitre)} km/L`
  if (f.rateBasis === 'tank' && car?.tank_cost_aed && car.range_km) return `Per km · AED ${nf1.format(car.tank_cost_aed)} a tank ÷ ${nf1.format(car.range_km)} km`
  return 'Per km · default, no car cost set'
}
const BREAKDOWN = 'View job & travel breakdown'

/** One figure in an inspector's row; its label shows on phones only (the header names it on desktop). */
function FuelCell({ label, children, total, className }: { label: string; children: React.ReactNode; total?: boolean; className?: string }) {
  return (
    <div role="cell" className={cn('min-w-0 lg:text-right', className)}>
      <p className="text-[11.5px] font-medium text-text-secondary lg:hidden">{label}</p>
      <div className={cn('mt-0.5 text-[15px] tabular-nums text-text-primary lg:mt-0 lg:text-[13.5px]', total ? 'font-bold' : 'font-semibold')}>{children}</div>
    </div>
  )
}

/** "How it's worked out": the rules, folded away so the table leads. */
function FuelExplainer({ ceo }: { ceo: boolean }) {
  return (
    <details className="group mt-1">
      <summary className="inline-flex min-h-[32px] cursor-pointer list-none items-center gap-1 text-[12.5px] font-semibold text-chart-1 [&::-webkit-details-marker]:hidden">
        How it’s worked out
        <ChevronRight size={13} className="transition-transform group-open:rotate-90" aria-hidden />
      </summary>
      <ul className="mt-1 max-w-[760px] list-disc space-y-1 pl-4 text-[12.5px] leading-snug text-text-secondary">
        <li>Justified business fuel = business km × the car’s fuel rate: that month’s pump price for its fuel ÷ its average (km per litre). A month without a price uses the last one; a car without an average uses a full tank’s cost ÷ its range; AED 0.40/km until a car is set.</li>
        <li>
          Business km are worked out from each day’s jobs: home, every job in order, then home. A day whose route isn’t known counts 90 km per job, marked{' '}
          <span className="font-semibold text-attention">estimated</span>; from 1 January 2027 it has no fuel paid.
        </li>
        {ceo && (
          <li>
            Alaan fuel spend is entered per inspector (Month view). Anything above that month’s justified business fuel is recovered from salary in Payroll; the company bears the
            rest.
          </li>
        )}
      </ul>
    </details>
  )
}

/**
 * Inspector fuel — the client's month-end fuel reconciliation (v591, "How much
 * fuel should be recovered from payroll?"), in his terms: four plain tiles, then
 * one row per inspector (the admin, Khalid, first) with their car (Edit car),
 * jobs, business km, fuel rate and the justified business fuel it earns. The
 * CEO also gets the Alaan fuel spend, what's recovered from salary and what the
 * company bears. Each name opens that person's job & travel breakdown right
 * under their row.
 */
export function InspectorFuel({
  data,
  editableMonth,
  periodLabel,
  ceo,
  dailyHref,
  closeHref,
  openId,
  breakdown,
  entry,
  locked,
  carMonth,
  waiting,
  limit,
}: {
  data: Pick<OperatingCostsPage, 'fuel' | 'cars' | 'fuelPrices'>
  editableMonth: string | null
  periodLabel: string
  ceo: boolean
  /** "<Month> is finalized — …": nothing here can change (no inputs, no Edit car). */
  locked?: string | null
  /** Days of extra distance to approve, per inspector (the section above). */
  waiting?: Map<string, number>
  /** The control for how far over Google Maps is paid. */
  limit?: React.ReactNode
  /** YYYY-MM on screen, for Edit car's finalized check. */
  carMonth?: string
  /** Opens someone's job & travel breakdown; `closeHref` closes the open one (`openId`). */
  dailyHref: (inspectorId: string) => string
  closeHref: string
  openId: string | null
  breakdown: React.ReactNode
  /** Where the month's Alaan fuel is typed: in halves (the Alaan spend box), or here once for the whole month (before Dec 2026; `whole` = one of that month's halves). */
  entry: 'halves' | 'month' | 'whole'
}) {
  const { rows, credit } = data.fuel
  const inspectors: CarInspector[] = rows.map((r) => ({ id: r.id, name: r.name, car: r.car }))
  // The Alaan figures, for the live preview while one is typed (Month view; elsewhere they're the saved figures).
  const alaanRows: AlaanRow[] = rows.map((r) => ({ id: r.id, alaan: r.alaan, toRecover: r.toRecover, allowance: r.fuelCredit }))
  const jobs = rows.reduce((a, r) => a + r.inspections, 0)
  const cols = ceo ? FUEL_COLS_CEO : FUEL_COLS
  const TH_R = cn(TH, 'text-right leading-tight')

  const card = (
    <Card id="fuel" className="overflow-hidden p-0 sm:p-0">
      <div className="p-5 pb-3 sm:p-[22px] sm:pb-3">
        <CardTitle className="mb-0" title={ceo ? 'Inspector fuel · what to recover from payroll' : 'Inspector fuel'} />
        <p className="mt-1.5 text-[12.5px] leading-snug text-text-secondary">
          {ceo ? (
            <>
              <span className="font-semibold text-text-primary">Recovery = company fuel spend − justified business fuel</span>, never below zero.
              {locked
                ? ` ${locked}`
                : !editableMonth
                  ? ' Alaan fuel spend is entered month by month — pick Month to change it.'
                  : entry === 'whole'
                    ? ' Alaan fuel spend for this month was entered once, for the whole month: see Full month.'
                    : entry === 'halves' && ' Alaan spend is entered for 1–15 and again for 16 to month end, in the Alaan spend box at the top of each half.'}
            </>
          ) : (
            <span className="font-semibold text-text-primary">Justified business fuel = business km × the car’s fuel rate.</span>
          )}
        </p>
        <FuelExplainer ceo={ceo} />
      </div>

      {data.fuelPrices.available && (
        <FuelPrices
          month={data.fuelPrices.month}
          grades={data.fuelPrices.grades}
          editable={!locked && !!editableMonth && editableMonth.slice(0, 7) === data.fuelPrices.month}
        />
      )}

      {limit}

      <div className={cn('grid grid-cols-2 gap-3 px-5 pb-5 sm:px-[22px]', ceo ? 'lg:grid-cols-4' : 'lg:grid-cols-3')}>
        {ceo ? (
          <>
            {/* Each person's reports, a trainee's ride-alongs included; then the cars (P&L's count). */}
            <Tile label="Total business km" value={km(data.fuel.km)} sub={`${num(jobs)} jobs · ${num(data.cars)} car${data.cars === 1 ? '' : 's'} inspected`} />
            <Tile label="Justified fuel spend" value={aed(credit)} sub="Business km × each car’s fuel rate" />
            <Tile label="Alaan fuel spend" value={<AlaanTotal rows={alaanRows} field="alaan" />} sub="Company fuel cards" />
            <Tile highlight label="Recovered from payroll" value={<AlaanTotal rows={alaanRows} field="recover" />} sub="Spent above the justified fuel · taken from salary at month end" />
          </>
        ) : (
          <>
            <Tile label="Completed inspector jobs" value={num(jobs)} sub={`${num(data.cars)} car${data.cars === 1 ? '' : 's'} inspected`} />
            <Tile label="Recorded business travel" value={km(data.fuel.km)} />
            <Tile className="col-span-2 lg:col-span-1" label="Justified business fuel" value={aed(credit)} sub="The P&L’s fuel line" />
          </>
        )}
      </div>

      <div role="table" aria-label="Inspector fuel" className="border-t border-border">
        <div role="row" className={cn('hidden items-end border-b border-border bg-subtle/50 px-5 sm:px-[22px] lg:grid lg:gap-x-4', cols)}>
          <span role="columnheader" className={TH}>
            Inspector
          </span>
          <span role="columnheader" className={TH_R}>
            Jobs
          </span>
          <span role="columnheader" className={TH_R}>
            Business km
          </span>
          <span role="columnheader" className={TH_R}>
            Fuel rate
          </span>
          <span role="columnheader" className={TH_R}>
            Justified business fuel
          </span>
          {ceo && (
            <>
              <span role="columnheader" className={TH_R}>
                Alaan fuel spend
              </span>
              <span role="columnheader" className={TH_R}>
                Recover from salary
              </span>
              <span role="columnheader" className={TH_R}>
                Company bears
              </span>
            </>
          )}
        </div>

        {rows.length === 0 && <p className="px-5 py-8 text-center text-[13px] text-text-secondary">No active inspectors yet.</p>}
        {rows.map((r) => {
          const alaanRow = alaanRows.find((x) => x.id === r.id)!
          const open = openId === r.id
          const href = open ? closeHref : dailyHref(r.id)
          const linkText = open ? 'Hide job & travel breakdown' : BREAKDOWN
          return (
            <Fragment key={r.id}>
            <div role="row" className={cn(FUEL_ROW, 'py-4 lg:py-3', !open && 'border-b border-border', cols)}>
              <div role="cell" className="col-span-3 flex min-w-0 items-center gap-3 lg:col-span-1">
                <div className="min-w-0 flex-1">
                  <p className="text-[14.5px] font-semibold text-text-primary lg:text-[14px]">{r.name}</p>
                  {/* div, not p: CarSettings renders a <dialog> (block content) beside it. */}
                  <div className={cn('text-[12px] leading-snug', r.rateIsDefault ? 'text-attention' : 'text-text-secondary')}>
                    {r.car?.car_label ?? 'No car set'}
                    {/* Phones: the rate rides with the car (desktop has its own column). */}
                    <span className="lg:hidden">
                      {' · '}
                      {rateCompact(r.costPerKm)}
                      {r.rateIsDefault && ' default'}
                    </span>
                  </div>
                  <Link
                    href={href}
                    scroll={false}
                    className="hidden text-[12px] font-semibold text-chart-1 underline-offset-2 hover:underline lg:inline-block lg:py-0.5 xl:whitespace-nowrap"
                  >
                    {linkText}
                  </Link>
                  {!!waiting?.get(r.id) && (
                    <a href="#approvals" className="mt-1 block w-fit rounded-full bg-attention-muted px-2.5 py-1 text-[12px] font-semibold text-attention hover:brightness-95">
                      Check approval · {waiting.get(r.id)} to decide
                    </a>
                  )}
                </div>
                {!locked && <CarSettings variant="pencil" inspectors={inspectors} inspectorId={r.id} month={carMonth} prices={data.fuelPrices.available ? data.fuelPrices.grades : undefined} />}
              </div>
              <FuelCell label="Jobs">{num(r.inspections)}</FuelCell>
              <FuelCell label="Business km">
                {km(r.distanceKm)}
                {r.fuel.estimatedKm > 0 && (
                  <span className="block text-[11px] font-medium text-attention" title={kmNote(r.fuel)}>
                    part estimated
                  </span>
                )}
              </FuelCell>
              <FuelCell label="Fuel rate" className="hidden lg:block">
                <span className={cn(r.rateIsDefault && 'text-attention')} title={r.rateIsDefault ? 'Default — no car cost set' : undefined}>
                  {rateCompact(r.costPerKm)}
                </span>
                <span className="block text-[11px] font-medium text-text-secondary">{rateBasisShort(r.fuel)}</span>
              </FuelCell>
              <FuelCell label="Justified fuel">{aed(r.fuelCredit)}</FuelCell>
              {ceo && (
                <>
                  <FuelCell label="Alaan fuel spend" className="lg:flex lg:flex-col lg:items-end">
                    {entry !== 'month' ? (
                      <span className="flex flex-col items-start gap-0.5 lg:items-end">
                        <span>{aed(r.alaan)}</span>
                        {r.alaan === null && entry === 'halves' && !locked && editableMonth && <span className="text-[11.5px] font-normal text-text-secondary">Not entered yet</span>}
                      </span>
                    ) : editableMonth ? (
                      <span className="flex flex-col items-start gap-1 lg:items-end">
                        <AlaanInput
                          key={`${r.id}:${editableMonth}:${r.alaan ?? ''}`}
                          inspectorId={r.id}
                          month={editableMonth}
                          initial={r.alaan}
                          name={r.name}
                          className="w-full max-w-[120px] lg:w-[110px]"
                        />
                        <AlaanStatus value={r.alaan} />
                      </span>
                    ) : (
                      aed(r.alaan)
                    )}
                  </FuelCell>
                  <FuelCell label="Recover from salary">
                    <AlaanFigure row={alaanRow} field="recover" />
                  </FuelCell>
                  <FuelCell label="Company bears">
                    <AlaanFigure row={alaanRow} field="bears" />
                  </FuelCell>
                </>
              )}
              {/* Phones: the breakdown link as a full-width button at the foot of the block. */}
              <div role="cell" className="col-span-3 lg:hidden">
                <Link
                  href={href}
                  scroll={false}
                  className="flex h-10 items-center justify-between rounded-lg bg-subtle px-3 text-[12.5px] font-semibold text-text-primary transition-colors hover:bg-subtle/70"
                >
                  {linkText}
                  <ChevronRight size={14} className={cn('text-text-secondary transition-transform', open && 'rotate-90')} aria-hidden />
                </Link>
              </div>
            </div>
            {open && (
              <div id="daily" role="row" className="scroll-mt-24 border-b border-border bg-subtle/30">
                <div role="cell">{breakdown}</div>
              </div>
            )}
            </Fragment>
          )
        })}

        {rows.length > 0 && (
          <div role="row" className={cn(FUEL_ROW, 'bg-subtle/50 py-4 lg:py-3.5', cols)}>
            <div role="cell" className="col-span-3 text-[14px] font-semibold text-text-primary lg:col-span-1">
              {periodLabel} total
            </div>
            <FuelCell label="Jobs" total>
              {num(jobs)}
            </FuelCell>
            <FuelCell label="Business km" total>
              {km(data.fuel.km)}
            </FuelCell>
            <div role="cell" className="hidden lg:block" />
            <FuelCell label="Justified fuel" total>
              {aed(credit)}
            </FuelCell>
            {ceo && (
              <>
                <FuelCell label="Alaan fuel spend" total>
                  <AlaanTotal rows={alaanRows} field="alaan" />
                </FuelCell>
                <FuelCell label="Recover from salary" total>
                  <AlaanTotal rows={alaanRows} field="recover" />
                </FuelCell>
                <FuelCell label="Company bears" total>
                  <AlaanTotal rows={alaanRows} field="bears" />
                </FuelCell>
              </>
            )}
          </div>
        )}
      </div>

      {/* The client's "Payroll connection" note, in one line. Payroll reads these figures directly — nothing to save here. */}
      <p className="border-t border-border px-5 py-3 text-[12px] leading-snug text-text-secondary sm:px-[22px]">
        <span className="font-semibold text-text-primary">Payroll connection:</span>{' '}
        {ceo
          ? 'once the month’s Alaan fuel spend is saved, each inspector’s excess is recovered from salary in Payroll automatically.'
          : 'justified business fuel feeds Payroll and the P&L’s fuel line automatically.'}
      </p>
    </Card>
  )
  // Alaan is the CEO's: only that view needs the live-preview state.
  return ceo ? <AlaanPreview>{card}</AlaanPreview> : card
}

/**
 * A person's own costs view (v332): their car, its fuel rate, and the
 * month's business km and justified business fuel, as four plain tiles. Only admins
 * change the car — an inspector's tank cost and range set their own allowance.
 */
export function OwnCarCard({
  inspectorId,
  name,
  car,
  fuel,
  jobs,
  monthLabel,
  canEdit,
}: {
  inspectorId: string
  name: string
  car: FuelRow['car']
  fuel: FuelSummary
  jobs: number
  monthLabel: string
  canEdit: boolean
}) {
  const first = name.split(' ')[0]
  return (
    <Card className="overflow-hidden p-0 sm:p-0">
      <div className="flex flex-wrap items-start gap-3 p-5 pb-4 sm:p-[22px] sm:pb-4">
        <div className="min-w-0 flex-1">
          <h2 className="text-base font-semibold leading-tight text-text-primary">{car?.car_label ? `${first}’s car · ${car.car_label}` : `${first}’s car`}</h2>
          {/* div, not p: CarSettings renders a <dialog> (block content) beside it. */}
          <div className="mt-1 text-[12.5px] text-text-secondary">
            {canEdit ? 'Justified business fuel = business km × this car’s fuel rate.' : 'Justified business fuel = business km × your car’s fuel rate. Ask the office if your car changes.'}
          </div>
        </div>
        {canEdit && <CarSettings variant="pencil" inspectors={[{ id: inspectorId, name, car }]} inspectorId={inspectorId} />}
      </div>
      <dl className="grid grid-cols-2 gap-3 px-5 pb-5 sm:px-[22px] lg:grid-cols-4">
        <OwnTile label="Justified business fuel" value={aed(fuel.allowance)} note={`${km(fuel.km)} × ${perKm(fuel.perKm)}`} />
        <OwnTile label="Business km" value={km(fuel.km)} note={kmNote(fuel)} warn={fuel.estimatedKm > 0} />
        <OwnTile
          label="Fuel rate"
          // "per km" goes in the note: the figure alone fits a phone tile.
          value={`AED ${fuel.perKm === null ? DASH : fuel.perKm.toFixed(2)}`}
          note={rateBasisLong(fuel, car)}
          warn={fuel.rateIsDefault}
        />
        <OwnTile label="Jobs" value={num(jobs)} note={monthLabel} />
      </dl>
    </Card>
  )
}

/**
 * Their own Alaan Salik & parking for the month (v591), read-only: the office
 * types them from the Alaan statement. A company cost — never taken from pay.
 */
export function OwnAlaanCard({ salik, parking, monthLabel }: { salik: number | null; parking: number | null; monthLabel: string }) {
  const none = salik === null && parking === null
  return (
    <Card className="overflow-hidden p-0 sm:p-0">
      <div className="p-5 pb-4 sm:p-[22px] sm:pb-4">
        <CardTitle className="mb-0" title="Alaan — Salik & parking" sub={`From the Alaan statement · ${monthLabel} · a company cost, not taken from your pay`} />
      </div>
      <dl className="grid grid-cols-3 gap-3 px-5 pb-5 sm:px-[22px]">
        <OwnTile label="Salik" value={aed(salik)} />
        <OwnTile label="Parking" value={aed(parking)} />
        <OwnTile label="Total" value={none ? aed(null) : aed(Math.round(((salik ?? 0) + (parking ?? 0)) * 100) / 100)} note={none ? 'Not entered yet' : undefined} />
      </dl>
    </Card>
  )
}

/** Tile, as a description-list pair (the own-costs card is a <dl>). */
function OwnTile({ label, value, note, warn }: { label: string; value: string; note?: string; warn?: boolean }) {
  return (
    <div className="flex min-w-0 flex-col rounded-xl border border-border bg-card px-4 py-3.5">
      <dt className="text-[12.5px] font-medium text-text-secondary">{label}</dt>
      <dd className="mt-1 text-[22px] font-semibold leading-tight tracking-tight text-text-primary tabular-nums">{value}</dd>
      {note && <dd className={cn('mt-1 text-[12px] leading-snug', warn ? 'font-medium text-attention' : 'text-text-secondary')}>{note}</dd>}
    </div>
  )
}

// ── Where it goes + per inspection ───────────────────────────────────────────

/**
 * Split by the client's categories (v456): fuel plus each category that had
 * spend this period, biggest first — so phone and software aren't hidden in
 * one "Other".
 */
export function WhereItGoes({ totals: costs, commission, periodLabel }: { totals: OperatingCostTotals; /** Paid to inspectors, from Payroll; null = not shown. */ commission: number | null; periodLabel: string }) {
  const totals = { total: Math.round((costs.total + (commission ?? 0)) * 100) / 100 }
  const slices = [
    ...SLICES.map((s) => ({ ...s, value: sliceValue(costs, s.key) })),
    ...(commission ? [{ key: 'commission', label: 'Commission', color: 'chart-positive' as const, value: commission }] : []),
  ]
    .filter((s) => s.key === 'fuel' || s.value > 0)
    .sort((a, b) => b.value - a.value)
  return (
    <Card>
      <CardTitle title="Where it goes" sub={`Share of operating costs · ${periodLabel}`} />
      <div className="flex flex-col items-center gap-6 sm:flex-row sm:items-center">
        <Donut
          segments={slices.map((s) => ({ label: s.label, value: s.value, color: s.color }))}
          center={totals.total > 0 ? num(totals.total) : DASH}
          centerLabel="AED total"
        />
        <ul className="w-full min-w-0 flex-1 space-y-3">
          {slices.map((s) => {
            const v = s.value
            return (
              <li key={s.key} className="flex items-center gap-2.5 text-[13px]">
                <Swatch color={s.color} />
                <span className="min-w-0 flex-1 truncate text-text-secondary">{s.label}</span>
                <span className="text-[12px] text-text-secondary tabular-nums">{totals.total > 0 ? share(v, totals.total) : ''}</span>
                <span className="w-[84px] text-right font-semibold text-text-primary tabular-nums">{aed(v || null)}</span>
              </li>
            )
          })}
        </ul>
      </div>
    </Card>
  )
}

/** What an inspection costs to do; bills and other fixed costs aren't in the chart. */
const PER_CAR_GROUPS: PerInspectionGroup[] = [
  { key: 'fuel', label: 'Fuel', sub: 'Justified business fuel', color: 'chart-1' },
  { key: 'alaan', label: 'Salik & parking', sub: 'Alaan statement', color: 'chart-5' },
  { key: 'commission', label: 'Commission', sub: 'Paid to inspectors (Payroll)', color: 'chart-positive' },
]

/** `highlight`: the selected period's months (YYYY-MM) — a quarter lights up its three bars, a year all of them. */
export function PerInspectionChart({
  months,
  commission,
  pending,
  highlight,
  currentMonth,
  sub,
}: {
  months: MonthBar[]
  /** Commission by month (YYYY-MM); null = not shown. */
  commission: Map<string, number> | null
  /** Months whose Alaan spend isn't all in. */
  pending: string[]
  highlight: string[]
  currentMonth: string
  sub: string
}) {
  const data: PerInspectionMonth[] = months.map((m) => {
    const known = m.month <= currentMonth && m.cars > 0
    const values = {
      fuel: [{ label: 'Fuel', value: m.totals.fuel ?? 0 }],
      alaan: [
        { label: 'Salik', value: m.totals.byCategory?.salik ?? 0 },
        { label: 'Parking', value: m.totals.byCategory?.parking ?? 0 },
      ],
      commission: [{ label: 'Commission', value: commission?.get(m.month) ?? 0 }],
    }
    const total = Object.values(values).flat().reduce((a, p) => a + p.value, 0)
    return {
      month: m.month,
      short: monthName(m.month).slice(0, 3),
      long: `${monthName(m.month)} ${m.month.slice(0, 4)}`,
      cars: m.cars,
      perCar: known ? total / m.cars : null,
      total,
      future: m.month > currentMonth,
      highlight: highlight.includes(m.month),
      alaanPending: known && pending.includes(m.month),
      groups: known
        ? (Object.keys(values) as (keyof typeof values)[]).map((key) => {
            const parts = values[key].map((p) => ({ label: p.label, value: p.value / m.cars }))
            return { key, value: parts.reduce((a, p) => a + p.value, 0), parts }
          })
        : [],
    }
  })
  return <PerInspectionChartView months={data} groups={PER_CAR_GROUPS.filter((g) => g.key !== 'commission' || commission)} sub={sub} />
}

// ── Additional costs ─────────────────────────────────────────────────────────

const nextYm = (ym: string) => {
  const y = Number(ym.slice(0, 4))
  const m = Number(ym.slice(5, 7))
  return m === 12 ? `${y + 1}-01` : `${y}-${String(m + 1).padStart(2, '0')}`
}
/** Whether a cost line is charged in any finalized month (one-off: its month; monthly: start → stop or now). */
function touchesLocked(c: LedgerRow['cost'], locked: string[], thisMonth: string) {
  if (!locked.length) return false
  const first = c.cost_date.slice(0, 7)
  if (c.recurrence === 'one_off') return locked.includes(first)
  const last = c.ends_on && c.ends_on.slice(0, 7) < thisMonth ? c.ends_on.slice(0, 7) : thisMonth
  for (let ym = first; ym <= last; ym = nextYm(ym)) if (locked.includes(ym)) return true
  return false
}

/**
 * "Additional costs" (v591): tools, repairs, insurance, office/admin and the
 * other one-off or monthly costs — every cost line except the fixed bills and
 * the Alaan Salik & parking, which have their own grids above (so nothing is
 * listed twice). Lines charged in a finalized month are read-only.
 */
export function CostLedger({
  ledger: all,
  periodLabel,
  defaultDate,
  today,
  otherTotal,
  lockedMonths,
  addLocked,
  embedded = false,
}: {
  ledger: LedgerRow[]
  periodLabel: string
  defaultDate: string
  today: string
  /** Bills + additional costs + Alaan for the period — the "Other" tile. */
  otherTotal: number
  /** Finalized months (YYYY-MM). */
  lockedMonths: string[]
  /** The month on screen is finalized: "<Month> is finalized — …" instead of the quick add. */
  addLocked?: string | null
  /** Inside "Bills & additional costs": a section of that card (subtotal in its heading), not a card of its own. */
  embedded?: boolean
}) {
  const ledger = all.filter((l) => !isAlaanCost(l.cost) && !(l.cost.recurrence === 'one_off' && billOf(l.cost)))
  // A fixed bill that repeats monthly is changed from this list, but it is counted once: under Fixed monthly bills.
  const total = Math.round(ledger.reduce((a, l) => a + (embedded && billOf(l.cost) ? 0 : l.amount), 0) * 100) / 100
  const recurring = ledger.filter((l) => l.cost.recurrence === 'monthly').length
  const thisMonth = today.slice(0, 7)
  const Wrap = embedded ? 'section' : Card
  const sub = 'Tools, repairs, insurance, office/admin and other one-off expenses · monthly ones repeat on their own'
  return (
    <Wrap aria-label={embedded ? 'Additional costs' : undefined} className={embedded ? 'border-t border-border' : 'overflow-hidden p-0 sm:p-0'}>
      {embedded && <SectionHeading title="Additional costs" sub={sub} total={aedFils(total)} />}
      <div className={cn('space-y-4', embedded ? 'px-5 pb-5 sm:px-[22px]' : 'p-5 sm:p-[22px]')}>
        {!embedded && <CardTitle className="mb-0" title="Additional costs" sub={sub} />}
        {addLocked ? (
          <p className="flex items-center gap-2 rounded-xl bg-subtle px-3.5 py-2.5 text-[12.5px] text-text-secondary">
            <Lock size={13} aria-hidden /> {addLocked}
          </p>
        ) : (
          <QuickAddCost key={defaultDate} defaultDate={defaultDate} max={today} />
        )}
      </div>
      <div className={cn('overflow-x-auto', embedded && 'rounded-b-card-lg')}>
        <table className="w-full min-w-[760px] border-collapse text-[13px]">
          <thead>
            <tr className="border-t border-border bg-subtle/50 text-left">
              <th className={cn(TH, 'pl-5 sm:pl-[22px]')}>Date</th>
              <th className={TH}>Category</th>
              <th className={TH}>Description</th>
              <th className={TH}>Recurring</th>
              <th className={cn(TH, 'pr-3 text-right')}>Amount</th>
              <th className="w-[150px]" />
            </tr>
          </thead>
          <tbody>
            {ledger.length === 0 && (
              <tr className="border-t border-border">
                <td colSpan={6} className="px-5 py-10 text-center text-text-secondary">
                  No additional costs in {periodLabel}.
                </td>
              </tr>
            )}
            {ledger.map((l) => {
              const c = l.cost
              const monthly = c.recurrence === 'monthly'
              // "Stop" only makes sense for a monthly cost that has started and is still running after this month.
              const canStop = monthly && c.cost_date.slice(0, 7) <= thisMonth && (c.ends_on === null || c.ends_on.slice(0, 7) > thisMonth)
              return (
                <tr key={c.id} className="border-t border-border">
                  <td className="py-3 pl-5 font-medium text-text-secondary tabular-nums sm:pl-[22px]">{fmtDate(l.date)}</td>
                  <td className="py-3">
                    <Chip dot={categoryColor(c.category)}>{categoryLabel(c.category)}</Chip>
                  </td>
                  <td className="py-3 pr-4 text-text-primary">
                    {c.description}
                    {c.created_by_name && (
                      <span className="mt-0.5 block text-[11.5px] text-text-muted">
                        Added by {c.created_by_name} · {fmtDate(dubaiDay(c.created_at))}
                      </span>
                    )}
                  </td>
                  <td className="py-3">
                    {monthly ? (
                      <span className="flex flex-wrap items-center gap-x-2 gap-y-1">
                        <Chip tone="teal">
                          <Repeat size={11} strokeWidth={2.5} aria-hidden /> Monthly{l.times > 1 ? ` × ${l.times}` : ''}
                        </Chip>
                        {c.ends_on && <span className="whitespace-nowrap text-[11.5px] text-text-secondary">until {monthYear(c.ends_on)}</span>}
                      </span>
                    ) : billOf(c) ? (
                      // Typed in Recurring bills: this row is that bill's figure, not a second copy.
                      <span className="whitespace-nowrap text-text-secondary">Monthly bill</span>
                    ) : (
                      <span className="text-text-secondary">Variable</span>
                    )}
                  </td>
                  <td className="py-3 pr-3 text-right tabular-nums">
                    {/* Fils-aware, like the total: whole-AED rows wouldn't add up to it. */}
                    <span className="block font-semibold text-text-primary">{aedFils(l.amount)}</span>
                    {l.times > 1 && <span className="block text-[11.5px] text-text-secondary">{aedFils(c.amount_aed)} / mo</span>}
                    {embedded && billOf(c) && <span className="block text-[11.5px] text-text-secondary">in fixed bills</span>}
                  </td>
                  <td className="py-3 pr-4 text-right">
                    {touchesLocked(c, lockedMonths, thisMonth) ? (
                      <span className="inline-flex items-center gap-1 text-[11.5px] text-text-muted" title="Charged in a finalized month — reopen it to change">
                        <Lock size={12} aria-hidden /> Finalized
                      </span>
                    ) : (
                      <CostRowActions cost={c} max={today} stopMonth={canStop ? `${thisMonth}-01` : null} stopLabel={canStop ? monthName(thisMonth) : null} />
                    )}
                  </td>
                </tr>
              )
            })}
          </tbody>
          <tfoot>
            {ledger.length > 0 && !embedded && (
              <tr className="border-t border-border bg-subtle/50">
                <td className="py-3 pl-5 font-semibold text-text-primary sm:pl-[22px]">Additional costs</td>
                <td />
                <td className="py-3 text-[12.5px] text-text-secondary">
                  {ledger.length} cost{ledger.length === 1 ? '' : 's'} · {recurring} recurring
                </td>
                <td />
                <td className="py-3 pr-3 text-right text-[14px] font-bold text-text-primary tabular-nums">{aedFils(total)}</td>
                <td />
              </tr>
            )}
            {/* v591's footer: everything that isn't fuel — bills, Alaan and these lines. */}
            <tr className="border-t border-border bg-subtle/50">
              <td colSpan={4} className="py-3 pl-5 font-semibold text-text-primary sm:pl-[22px]">
                Other operating costs · {periodLabel}
                <span className="block text-[11.5px] font-normal text-text-secondary">Bills, Alaan Salik & parking and additional costs</span>
              </td>
              <td className="py-3 pr-3 text-right text-[14px] font-bold text-text-primary tabular-nums">{aed(otherTotal)}</td>
              <td />
            </tr>
          </tfoot>
        </table>
      </div>
    </Wrap>
  )
}
