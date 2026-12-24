import Link from 'next/link'
import { Stat, StatGroup, aed, num } from '@/components/marketing/ui'
import { DailyGraph } from '@/components/marketing/DailyGraphs'
import { BTN_PRIMARY } from '@/components/business/PageHeader'
import { dueDay, lastDayOf, viewLong, viewShort, type HalfLine } from '@/lib/marketing-halves'
import { cn } from '@/lib/utils'

/** Operating costs by half month (client update, Dec 2026): the tiles, the halves side by side, what's missing, and the days. */

/** What a stretch of days cost. */
export interface CostFigures {
  /** Justified business fuel. */
  fuel: number
  /** Commission paid to inspectors; null = not this viewer's to see (the admin). */
  commission: number | null
  /** Salik & parking; null = the Alaan spend isn't in yet. */
  extras: number | null
  cars: number
}

/** Fuel + commission + Salik & parking; blank until the Alaan spend is in. */
const inspectionCost = (f: CostFigures) => (f.extras === null ? null : f.fuel + (f.commission ?? 0) + f.extras)
const per = (v: number | null, cars: number) => (v === null || cars <= 0 ? null : v / cars)

/** Cost summary and Per inspection. `fixed`: the month's bills and additional costs; `half`: one half of a month. */
export function CostSummary({ f, fixed, half }: { f: CostFigures; fixed: number; half: boolean }) {
  const cost = inspectionCost(f)
  const total = cost === null ? null : cost + fixed
  const pay = f.commission !== null
  return (
    <div className="space-y-5">
      <StatGroup title="Cost summary" cols={pay ? 5 : 4}>
        <Stat label="Fuel" value={aed(f.fuel)} note="Justified business fuel" />
        {pay && <Stat label="Commission" value={aed(f.commission)} note="Paid to inspectors" />}
        <Stat label="Salik & parking" value={aed(f.extras)} note="From the Alaan statement" />
        <Stat label="Fixed costs" value={aed(fixed)} note={half ? 'Whole month, same on every tab' : 'Bills + additional costs'} />
        <Stat label="Total operating cost" value={aed(total)} note={half ? 'This period’s inspection cost + fixed costs' : 'Inspection cost + fixed costs'} />
      </StatGroup>
      <StatGroup title="Per inspection" cols={half && pay ? 5 : 4}>
        <Stat label="Cars inspected" value={num(f.cars)} />
        {half ? <Stat label="Fuel / car" value={aed(per(f.fuel, f.cars))} /> : <Stat label="Fixed cost / car" value={aed(per(fixed, f.cars))} />}
        {half && pay && <Stat label="Commission / car" value={aed(per(f.commission, f.cars))} />}
        {half && <Stat label="Salik & parking / car" value={aed(per(f.extras, f.cars))} />}
        <Stat label="Avg inspection cost" value={aed(per(cost, f.cars))} note={pay ? 'Fuel + commission + Salik & parking' : 'Fuel + Salik & parking'} />
        {!half && <Stat label="Total cost / car" value={aed(per(total, f.cars))} note="Including fixed costs" />}
      </StatGroup>
    </div>
  )
}

/** "First half vs second half", on Full month. */
export function CostHalves({ ym, h1, h2, hint }: { ym: string; h1: CostFigures; h2: CostFigures; /** What to enter to fill the blanks. */ hint: string | null }) {
  const add = (a: number | null, b: number | null) => (a === null || b === null ? null : a + b)
  const total: CostFigures = { fuel: h1.fuel + h2.fuel, commission: add(h1.commission, h2.commission), extras: add(h1.extras, h2.extras), cars: h1.cars + h2.cars }
  const row = (label: string, f: (x: CostFigures) => string) => [label, f(h1), f(h2), f(total)]
  const rows = [
    row('Fuel', (x) => aed(x.fuel)),
    ...(h1.commission === null ? [] : [row('Commission', (x) => aed(x.commission))]),
    row('Salik & parking', (x) => aed(x.extras)),
    row('Total inspection cost', (x) => aed(inspectionCost(x))),
    row('Cars inspected', (x) => num(x.cars)),
    row('Avg inspection cost', (x) => aed(per(inspectionCost(x), x.cars))),
  ]
  return (
    <section className="overflow-hidden rounded-card-lg border border-border bg-card">
      <div className="px-4 pb-2 pt-5 sm:px-5">
        <h3 className="text-[17px] font-semibold text-text-primary">First half vs second half</h3>
        {hint && <p className="mt-1 text-[12.5px] font-medium text-attention">{hint}</p>}
      </div>
      <table className="w-full table-fixed text-[12.5px] sm:text-[14px]">
        <thead>
          <tr className="border-b border-border text-[11px] font-semibold uppercase tracking-[0.04em] text-text-secondary">
            <th className="w-[31%] px-4 py-2 text-left sm:px-5">
              <span className="sr-only">Figure</span>
            </th>
            {[viewShort(ym, 'mid'), viewShort(ym, 'h2'), 'Total'].map((l) => (
              <th key={l} className="px-2 py-2 text-right sm:px-5">
                {l}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.map(([label, a, b, t]) => (
            <tr key={label} className="border-b border-border last:border-0">
              <th scope="row" className="px-4 py-2.5 text-left font-medium text-text-secondary sm:px-5">
                {label}
              </th>
              <td className="px-2 py-2.5 text-right tabular-nums text-text-primary sm:px-5">{a}</td>
              <td className="px-2 py-2.5 text-right tabular-nums text-text-primary sm:px-5">{b}</td>
              <td className="bg-subtle/50 px-2 py-2.5 text-right font-semibold tabular-nums text-text-primary sm:px-5">{t}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </section>
  )
}

const dayText = (d: string) =>
  new Intl.DateTimeFormat('en-GB', { weekday: 'short', day: 'numeric', month: 'short', timeZone: 'UTC' }).format(new Date(`${d}T00:00:00Z`)).replace(',', '')

/** Which half's Alaan spend the blanks are waiting for. `hrefOf`: the tab to enter it in (Full month only). */
export function MissingAlaan({ ym, lines, today, hrefOf }: { ym: string; lines: HalfLine[]; today: string; hrefOf?: (line: HalfLine) => string }) {
  if (!lines.length) return null
  const name = (l: HalfLine) => viewLong(ym, l === 'ads_1' ? 'mid' : 'h2')
  const last = lastDayOf(ym)
  const due = lines.filter((l) => today >= dueDay(ym, l))
  const parts = [
    ...(due.length ? [due.length > 1 ? `1–15 and 16–${last} ${viewLong(ym, 'mid').replace(/^\S+ /, '')} are not recorded` : `${name(due[0])} is not recorded`] : []),
    ...lines.filter((l) => today < dueDay(ym, l)).map((l) => `${name(l)} opens on ${dayText(dueDay(ym, l))}`),
  ]
  return (
    <div role="alert" className="flex flex-wrap items-center gap-3 rounded-card-lg border border-border bg-card px-4 py-3">
      <p className="min-w-0 flex-1 text-[13.5px] font-semibold text-attention">
        Alaan spend for {parts.join('; ')}. Salik & parking and total inspection cost stay blank until {lines.length > 1 ? 'they are' : 'it is'} entered.
      </p>
      {hrefOf && due.length > 0 && (
        <Link href={hrefOf(due[0])} scroll={false} className={cn(BTN_PRIMARY, 'h-10 py-0')}>
          Enter {due[0] === 'ads_1' ? '1–15' : `16–${last}`}
        </Link>
      )}
    </div>
  )
}

/** Cars and inspection cost for every day of the tab; `cost` null = waiting for the Alaan spend. */
export function CostGraphs({ days, upto, cars, cost }: { days: string[]; upto: number; cars: number[]; cost: number[] | null }) {
  return (
    <div className="grid gap-3 lg:grid-cols-2">
      <DailyGraph title="Cars per day" days={days} upto={upto} values={cars} tone="text-chart-positive" unit={['car', 'cars']} />
      {cost ? (
        <DailyGraph title="Inspection cost per day" days={days} upto={upto} values={cost} tone="text-chart-1" unit="money" />
      ) : (
        <div className="min-w-0 rounded-card-lg border border-border bg-card p-4">
          <h3 className="text-[14px] font-semibold text-text-primary">Inspection cost per day</h3>
          <p className="mt-6 text-[13px] text-text-secondary">Waiting for Alaan spend.</p>
        </div>
      )}
    </div>
  )
}
