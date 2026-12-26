import { lifetimeValue, type HomeOverview, type Metric } from '@/lib/overview'
import type { MissingSpend, OwedInvoice, TeamCash } from '@/lib/home-types'
import type { RoutineData } from '@/lib/routines-db'
import { greeting } from '@/lib/greeting'
import { cn } from '@/lib/utils'
import { LateBanner, MissingStrip } from '@/components/routines/Banner'
import { RoutineLists } from '@/components/routines/RoutineLists'
import { RoutinesProvider } from '@/components/routines/Routines'
import { CashCards } from './CashCards'
import { HomeCharts } from './HomeCharts'
import { PeriodControl } from './PeriodControl'
import { StackedBars, Swatch, BG, type ChartColor } from './charts'

/**
 * Owner dashboard. The client's v515 layout: plain labelled number tiles under
 * small section headings (customers, money, cash, per-inspection economics,
 * lifetime value), then the period's charts, then the CEO's routines and
 * reminders. What needs him is at the top: late routines, and the half months
 * whose spend isn't in (the figures that need it stay blank until it is).
 * Money follows the P&L rules (lib/pnl.ts). Anything without data yet is "–".
 */

const DASH = '–'
const nf = new Intl.NumberFormat('en-AE', { maximumFractionDigits: 0 })
/** "AED 1,200" / "− AED 300" — a true minus, outside the currency (as P&L). */
const aed = (v: number | null) => {
  if (v === null) return `AED ${DASH}`
  const r = Math.round(v)
  return r < 0 ? `− AED ${nf.format(-r)}` : `AED ${nf.format(r)}`
}
const num = (v: number | null) => (v === null ? DASH : nf.format(v))
const pct = (v: number | null) => (v === null ? `${DASH} %` : `${v.toFixed(1).replace('-', '−')}%`)
/** A profit (or margin): red when it's a loss, green when it's kept. */
const signTone = (v: number | null) => (v === null || v === 0 ? 'text-text-primary' : v < 0 ? 'text-fail' : 'text-chart-positive')
/** Same colour per channel as the Marketing pages. */
const SOURCE_COLOR: Record<string, ChartColor> = {
  google: 'chart-1',
  tiktok: 'chart-5',
  alpha: 'chart-2',
  cashandcars: 'chart-4',
  meta: 'chart-7',
  referral: 'chart-3',
  other: 'chart-6',
}
const PKG_COLOR: Record<string, ChartColor> = { premium: 'chart-1', supercar: 'chart-3', alpha: 'chart-2', cashandcars: 'chart-5', standard: 'chart-4' }

function delta(m: Metric, points = false): { text: string; tone: 'up' | 'down' | 'flat' } | null {
  if (m.value === null || m.previous === null) return null
  // A rate (net margin) changes in percentage points, not "% of a %".
  if (points) {
    const p = m.value - m.previous
    if (Math.abs(p) < 0.05) return { text: '0 pts', tone: 'flat' }
    return { text: `${p > 0 ? '+' : '−'}${Math.abs(p).toFixed(1)} pts`, tone: p > 0 ? 'up' : 'down' }
  }
  if (m.previous === 0) return null
  // Divide by the size of the previous value: a loss shrinking (−8k → −3k) is an improvement, so it reads "+".
  const d = ((m.value - m.previous) / Math.abs(m.previous)) * 100
  if (Math.abs(d) < 0.5) return { text: '0%', tone: 'flat' }
  return { text: `${d > 0 ? '+' : '−'}${Math.abs(Math.round(d))}%`, tone: d > 0 ? 'up' : 'down' }
}

function Card({ className, children }: { className?: string; children: React.ReactNode }) {
  return <section className={cn('min-w-0 rounded-card-lg border border-border bg-card p-5 sm:p-[22px]', className)}>{children}</section>
}

function CardHeader({ title, sub, right }: { title: string; sub?: string; right?: React.ReactNode }) {
  return (
    <div className="mb-4 flex flex-wrap items-start justify-between gap-x-4 gap-y-2">
      <div>
        <h2 className="text-base font-semibold leading-tight text-text-primary">{title}</h2>
        {sub && <p className="mt-1 text-[12.5px] leading-tight text-text-secondary">{sub}</p>}
      </div>
      {right}
    </div>
  )
}

/** A small caps heading over a row of tiles; `note` sits beside it in sentence case. */
function Group({ title, note, className, children }: { title: string; note?: string; className?: string; children: React.ReactNode }) {
  return (
    <section className={cn('min-w-0', className)}>
      <h2 className="mb-2 flex flex-wrap items-baseline gap-x-2 text-[11px] font-semibold uppercase tracking-[0.08em] text-text-secondary">
        {title}
        {note && <span className="text-[11.5px] font-medium normal-case tracking-normal text-text-muted">{note}</span>}
      </h2>
      {children}
    </section>
  )
}

/** One labelled number. `metric` adds the quiet "+12% vs September" line. */
function Tile({
  label,
  value,
  tone = 'text-text-primary',
  note,
  metric,
  points,
  previousLabel,
  className,
}: {
  label: string
  value: string
  tone?: string
  note?: string
  metric?: Metric
  points?: boolean
  previousLabel?: string | null
  className?: string
}) {
  const d = metric && previousLabel ? delta(metric, points) : null
  return (
    <div className={cn('flex min-w-0 flex-col rounded-card-lg border border-border bg-card px-4 py-3.5 sm:px-5 sm:py-4', className)}>
      <p className="text-[12.5px] font-medium leading-snug text-text-secondary">{label}</p>
      <p className={cn('mt-1 whitespace-nowrap text-[22px] font-semibold leading-tight tracking-tight tabular-nums lg:text-[26px]', tone)}>{value}</p>
      {note && <p className="mt-1 text-[11.5px] leading-snug text-text-muted">{note}</p>}
      {d && (
        <p className="mt-1.5 text-[11.5px] leading-snug text-text-muted">
          <span className={cn('font-semibold tabular-nums', d.tone === 'up' && 'text-chart-positive', d.tone === 'down' && 'text-fail', d.tone === 'flat' && 'text-text-secondary')}>
            {d.text}
          </span>{' '}
          vs {previousLabel}
        </p>
      )}
    </div>
  )
}

/** A labelled horizontal bar: name, share, count — for sources and packages. */
function ShareBar({ label, count, unit, total, color }: { label: string; count: number; unit: string; total: number; color: ChartColor }) {
  const share = total ? (count / total) * 100 : 0
  return (
    <div className="min-w-0">
      <div className="mb-1.5 flex items-baseline gap-2 text-[13px]">
        <span className="min-w-0 truncate font-medium text-text-primary">{label}</span>
        <span className="ml-auto shrink-0 font-semibold tabular-nums text-text-primary">{total ? `${Math.round(share)}%` : DASH}</span>
        <span className="w-[64px] shrink-0 text-right text-[12px] tabular-nums text-text-secondary">
          {num(count)} {unit}
        </span>
      </div>
      <div className="h-2 overflow-hidden rounded-full bg-subtle">
        <div className={cn('h-full rounded-full', BG[color])} style={{ width: `${share}%` }} />
      </div>
    </div>
  )
}

export function OwnerHome({
  firstName,
  who,
  data,
  routines,
  missing,
  cash,
  invoices,
}: {
  firstName: string
  /** The signed-in person's id. */
  who: string
  data: HomeOverview
  routines: RoutineData
  /** The half months in this period (or, for the lifetime value, ever) whose spend isn't in. */
  missing: MissingSpend[]
  cash: TeamCash[]
  invoices: OwedInvoice[]
}) {
  const { period } = data
  const prevLabel = period.previousLabel
  const carsTotal = data.packages.reduce((s, p) => s + p.cars, 0)
  const sources = data.sources.filter((s): s is typeof s & { customers: number } => s.customers !== null).sort((a, b) => b.customers - a.customers)
  const sourcesTotal = sources.reduce((s, x) => s + x.customers, 0)
  const customers = data.distinctCustomers.value
  const cars = data.carsInspected.value
  const perCustomer = (c: number | null, n: number | null) => (c !== null && n ? c / n : null)
  const carsEach = perCustomer(cars, customers)
  const average: Metric = { value: carsEach, previous: perCustomer(data.carsInspected.previous, data.distinctCustomers.previous), spark: [] }
  // Everything an inspection costs, customer acquisition (marketing) included.
  const { averagePrice, marketing, payroll, running, profit } = data.perCar
  const costParts = [marketing, payroll, running]
  const totalCost = costParts.every((v) => v === null) ? null : costParts.reduce<number>((s, v) => s + (v ?? 0), 0)
  const costNote = totalCost === null ? 'Includes customer acquisition' : `Marketing ${aed(marketing)} · payroll ${aed(payroll)} · running ${aed(running)}`
  const ltv = lifetimeValue(data)
  // The charts follow the period: a month's days, a quarter's 3 months, a year's 12, all time by year.
  const chartSub = data.chartUnit === 'day' ? `Daily · ${period.label}` : data.chartUnit === 'year' ? 'By year · all time' : `By month · ${period.label}`
  return (
    <RoutinesProvider data={routines} who={who} invoices={invoices}>
      <div className="space-y-5 sm:space-y-6">
        {/* Header */}
        <div className="flex flex-wrap items-end justify-between gap-4">
          <div>
            <p className="text-sm font-medium text-text-secondary">
              {greeting()}, {firstName}
            </p>
            <h1 className="text-[26px] font-semibold leading-tight tracking-tight text-text-primary sm:text-[30px]">Business overview</h1>
          </div>
          <PeriodControl period={period} />
        </div>

        <LateBanner />
        <MissingStrip missing={missing} />

        {/* Headline numbers, grouped (v515). Phones: two tiles a row, money that can run long gets the full row. */}
        <div className="space-y-4 sm:space-y-5">
          <Group title="Customers & inspections">
            <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 sm:gap-4">
              <Tile label="Customers" value={num(customers)} metric={data.distinctCustomers} previousLabel={prevLabel} />
              <Tile label="Cars inspected" value={num(cars)} metric={data.carsInspected} previousLabel={prevLabel} />
              <Tile label="Average cars / customer" value={carsEach === null ? DASH : carsEach.toFixed(2)} metric={average} previousLabel={prevLabel} className="max-sm:col-span-2" />
            </div>
          </Group>

          <Group title="Financial performance">
            <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 sm:gap-4">
              <Tile label="Revenue" value={aed(data.revenue.value)} metric={data.revenue} previousLabel={prevLabel} className="max-sm:col-span-2" />
              <Tile label="Net profit" value={aed(data.netProfit.value)} tone={signTone(data.netProfit.value)} metric={data.netProfit} previousLabel={prevLabel} className="max-sm:col-span-2" />
              <Tile label="Net profit margin" value={pct(data.margin.value)} tone={signTone(data.margin.value)} metric={data.margin} points previousLabel={prevLabel} className="max-sm:col-span-2" />
            </div>
          </Group>

          <CashCards cash={cash} />

          <Group title="Per-inspection economics">
            <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 sm:gap-4">
              <Tile label="Average price (AOV)" value={aed(averagePrice)} />
              <Tile label="Average total cost / inspection" value={aed(totalCost)} note={costNote} className="max-sm:order-last max-sm:col-span-2" />
              <Tile label="Average net profit / inspection" value={aed(profit)} tone={signTone(profit)} />
            </div>
          </Group>

          <Group title="Customer lifetime value" note="All time · not affected by the period">
            <div className="grid grid-cols-2 gap-3 sm:gap-4">
              <Tile label="Revenue LTV" value={aed(ltv.revenue)} note="Average price × cars per customer" />
              <Tile label="Net profit LTV" value={aed(ltv.netProfit)} tone={signTone(ltv.netProfit)} note="Profit per inspection × cars per customer" />
            </div>
          </Group>
        </div>

        {/* Revenue and net profit across the period (client's two charts) */}
        <HomeCharts
          chart={data.chart}
          unit={data.chartUnit}
          period={{ kind: period.kind, anchor: period.anchor }}
          subtitle={chartSub}
          revenue={data.revenue.value}
          received={data.received ?? null}
          netProfit={data.netProfit.value}
        />

        {/* Volume, where it came from, what was sold */}
        <div className="grid gap-4 md:grid-cols-2 lg:grid-cols-3 lg:gap-5">
          <Card>
            <CardHeader title="Cars inspected" sub={`${data.chartUnit === 'day' ? 'Per day' : data.chartUnit === 'year' ? 'Per year' : 'Per month'} · ${period.label} · training reports excluded`} />
            <StackedBars
              bars={data.chart.map((p) => ({
                label: data.chartUnit === 'month' && data.chart.length > 6 ? p.label.slice(0, 1) : p.label,
                title: `${p.title}: ${p.customerCars} customer · ${p.alphaCars} B2B`,
                highlight: !p.future,
                parts: [
                  { value: p.customerCars, color: 'chart-1' },
                  { value: p.alphaCars, color: 'chart-2' },
                ],
              }))}
            />
            <div className="mt-4 flex gap-4 text-xs">
              <span className="flex items-center gap-1.5 font-medium text-text-secondary">
                <Swatch color="chart-1" /> Customers
              </span>
              <span className="flex items-center gap-1.5 font-medium text-text-secondary">
                <Swatch color="chart-2" /> B2B (Alpha, Cash & Cars)
              </span>
            </div>
          </Card>

          <Card>
            <CardHeader title="Where customers found Crescent" sub={`Jobs by source · ${period.label}`} />
            {sourcesTotal ? (
              <div className="flex flex-col gap-3.5">
                {sources.map((s) => (
                  <ShareBar key={s.key} label={s.label} count={s.customers} unit={s.customers === 1 ? 'job' : 'jobs'} total={sourcesTotal} color={SOURCE_COLOR[s.key] ?? 'chart-6'} />
                ))}
              </div>
            ) : (
              <p className="rounded-xl border border-dashed border-border px-4 py-10 text-center text-[13px] text-text-secondary">No sources recorded for {period.label}</p>
            )}
          </Card>

          <Card className="md:col-span-2 lg:col-span-1">
            <CardHeader title="Package mix" sub={`Cars inspected · ${period.label}`} />
            <div className="flex flex-col gap-3.5">
              {[...data.packages]
                .sort((a, b) => b.cars - a.cars)
                .map((p) => (
                  <ShareBar key={p.key} label={p.label} count={p.cars} unit={p.cars === 1 ? 'car' : 'cars'} total={carsTotal} color={PKG_COLOR[p.key]} />
                ))}
            </div>
          </Card>
        </div>

        {routines.ready && <RoutineLists title="Routines & reminders" />}
      </div>
    </RoutinesProvider>
  )
}
