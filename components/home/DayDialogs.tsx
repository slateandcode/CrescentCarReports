'use client'

import { ChevronLeft, ChevronRight } from 'lucide-react'
import { BusinessDialog } from '@/components/business/Dialog'
import { cn } from '@/lib/utils'
import { money, type HomeBar, type HomeDetail, type HomeJob, type HomePayment, type JobCosts, type SharedCosts, type TeamCash } from '@/lib/home-types'
import { dayText } from '@/lib/routines'

/** The pop-ups behind Home's charts and its cash card. */

export interface PickedBar {
  kind: 'revenue' | 'profit'
  key: string
  /** Revenue: by payment date or by inspection date. */
  basis: 'received' | 'inspected'
}
interface Bar {
  key: string
  title: string
  start: string
  end: string
  future: boolean
}

const LINES: { key: keyof JobCosts; label: string }[] = [
  { key: 'fuel', label: 'Fuel' },
  { key: 'commission', label: 'Inspector commission' },
  { key: 'cardFee', label: 'Card fee (2.9%)' },
  { key: 'extras', label: 'Salik & parking' },
]
const SHARED: { key: keyof SharedCosts; label: string }[] = [
  { key: 'marketing', label: 'Marketing' },
  { key: 'salaries', label: 'Salaries' },
  { key: 'running', label: 'Running costs' },
]
const tone = (v: number) => (Math.round(v) < 0 ? 'text-fail' : 'text-chart-positive')
const directOf = (c: JobCosts) => LINES.reduce((a, l) => a + c[l.key], 0)
const sharedOf = (c: SharedCosts) => SHARED.reduce((a, l) => a + c[l.key], 0)
const EMPTY = 'rounded-xl border border-dashed border-border py-6 text-center text-[13px] text-text-secondary'

function Fact({ label, value, className }: { label: string; value: string | number; className?: string }) {
  return (
    <div className="rounded-xl border border-border px-3 py-2.5">
      <p className="text-[11.5px] text-text-secondary">{label}</p>
      <p className={cn('whitespace-nowrap text-[15px] font-semibold tabular-nums sm:text-[17px]', className ?? 'text-text-primary')}>{value}</p>
    </div>
  )
}

/** A day's figures, with ‹ › to the day before and after. */
function DayShell({ title, sub, onClose, onStep, children }: { title: string; sub: string; onClose: () => void; onStep: ((by: 1 | -1) => (() => void) | null) | null; children: React.ReactNode }) {
  return (
    <BusinessDialog
      title={title}
      sub={sub}
      onClose={onClose}
      className="sm:max-w-[640px]"
      actions={
        onStep &&
        ([-1, 1] as const).map((by) => {
          const go = onStep(by)
          const Icon = by < 0 ? ChevronLeft : ChevronRight
          return (
            <button
              key={by}
              type="button"
              aria-label={by < 0 ? 'Previous day' : 'Next day'}
              disabled={!go}
              onClick={() => go?.()}
              className="flex h-9 w-9 items-center justify-center rounded-lg border border-border text-text-secondary hover:bg-subtle disabled:opacity-40"
            >
              <Icon size={16} />
            </button>
          )
        })
      }
    >
      {children}
    </BusinessDialog>
  )
}

export function BarDialog({ pick, bars, daily, detail, error, onClose, onPick }: { pick: PickedBar; bars: Bar[]; daily: boolean; detail: HomeDetail | null; error: string | null; onClose: () => void; onPick: (key: string) => void }) {
  const at = bars.findIndex((b) => b.key === pick.key)
  const bar = bars[at]
  if (!bar) return null
  const step = daily
    ? (by: 1 | -1) => {
        const to = bars[at + by]
        return to ? () => onPick(to.key) : null
      }
    : null
  const revenue = pick.kind === 'revenue'
  const sub = !revenue ? 'Unit economics' : pick.basis === 'received' ? 'Counted by payment date' : 'Counted by inspection date'
  const when = daily ? 'on this day' : 'in this period'
  return (
    <DayShell title={`${revenue ? 'Revenue' : 'Net profit'} · ${bar.title.replace(/ \d{4}$/, daily ? '' : '$&')}`} sub={sub} onClose={onClose} onStep={step}>
      {error ? (
        <p role="alert" className="py-6 text-center text-[13px] font-medium text-fail">
          {error}
        </p>
      ) : !detail ? (
        <div className="space-y-3" aria-label="Loading" role="status">
          <div className="grid grid-cols-3 gap-2">
            {[0, 1, 2].map((i) => (
              <div key={i} className="h-[62px] animate-pulse rounded-xl bg-subtle" />
            ))}
          </div>
          <div className="h-[220px] animate-pulse rounded-xl bg-subtle" />
        </div>
      ) : revenue ? (
        <Revenue detail={detail} bar={bar} received={pick.basis === 'received'} when={when} />
      ) : (
        <Profit detail={detail} bar={bar} daily={daily} when={when} />
      )}
    </DayShell>
  )
}

function Revenue({ detail, bar, received, when }: { detail: HomeDetail; bar: Bar; received: boolean; when: string }) {
  const list: (HomeJob | HomePayment)[] = received
    ? detail.payments.filter((p) => p.paidOn >= bar.start && p.paidOn < bar.end)
    : detail.jobs.filter((j) => j.amount > 0 && j.date >= bar.start && j.date < bar.end)
  const by = new Map<string, number>()
  for (const x of list) by.set(x.method, (by.get(x.method) ?? 0) + x.amount)
  const groups = new Map<string, (HomeJob | HomePayment)[]>()
  for (const x of list) groups.set(x.inspector, [...(groups.get(x.inspector) ?? []), x])
  const total = (xs: { amount: number }[]) => xs.reduce((a, x) => a + x.amount, 0)
  return (
    <>
      <div className="mb-3 grid grid-cols-3 gap-2">
        <Fact label="Revenue" value={money(total(list))} />
        <Fact label="Customers" value={new Set(list.map((x) => x.customer)).size} />
        <Fact label="Payments" value={received ? list.length : list.filter((x) => x.paidOn).length} />
      </div>
      {by.size > 0 && (
        <p className="mb-3 text-[12.5px] text-text-secondary">
          {[...by]
            .sort((a, b) => b[1] - a[1])
            .map(([m, v]) => `${m} ${money(v)}`)
            .join(' · ')}
        </p>
      )}
      {!list.length ? (
        <p className={EMPTY}>{received ? `No payments ${when}.` : `No paid inspections ${when}.`}</p>
      ) : (
        <div className="space-y-4">
          {[...groups]
            .sort((a, b) => total(b[1]) - total(a[1]))
            .map(([name, own]) => (
              <Group key={name} name={name} count={own.length} unit={name === 'Business invoices' ? ['invoice', 'invoices'] : ['job', 'jobs']} total={total(own)}>
                {own.map((x) => (
                  <Row key={x.id} title={x.customer} sub={`${x.car} · ${x.pkg}`} right={money(x.amount)} under={x.method} facts={factsOf(x)} />
                ))}
              </Group>
            ))}
        </div>
      )}
    </>
  )
}

const factsOf = (x: HomeJob | HomePayment): [string, string][] => [
  ['Reference', x.ref],
  ['Location', x.area],
  ['Inspection', x.date ? dayText(x.date) : 'See the invoice'],
  ['Paid', x.paidOn ? dayText(x.paidOn) : x.b2b ? 'On invoice' : 'Not yet'],
  ['Source', x.source],
  ['Method', x.method],
  ['Inspector', x.inspector === 'Business invoices' ? 'See the invoice' : x.inspector],
]

function Group({ name, count, unit, total, children }: { name: string; count: number; unit: [string, string]; total: number; children: React.ReactNode }) {
  return (
    <div data-group={name}>
      <div className="mb-1.5 flex items-baseline justify-between gap-3">
        <h3 className="text-[13px] font-semibold text-text-primary">
          {name}
          <span className="ml-2 text-[12px] font-medium text-text-secondary">
            {count} {count === 1 ? unit[0] : unit[1]}
          </span>
        </h3>
        <span className="text-[13px] font-semibold tabular-nums text-text-primary">{money(total)}</span>
      </div>
      <div className="overflow-hidden rounded-xl border border-border">{children}</div>
    </div>
  )
}

/** A line that opens to its details. */
function Row({ title, sub, right, under, rightClass, facts, children }: { title: string; sub: string; right: string; under: string; rightClass?: string; facts: [string, string][]; children?: React.ReactNode }) {
  return (
    <details className="border-b border-border last:border-0">
      <summary className="flex cursor-pointer list-none items-center justify-between gap-3 px-3.5 py-2.5 hover:bg-subtle/40 [&::-webkit-details-marker]:hidden">
        <span className="min-w-0">
          <span className="block truncate text-[13.5px] font-semibold text-text-primary">{title}</span>
          <span className="block truncate text-[12px] text-text-secondary">{sub}</span>
        </span>
        <span className="shrink-0 text-right">
          <span className={cn('block text-[13.5px] font-semibold tabular-nums', rightClass ?? 'text-text-primary')}>{right}</span>
          <span className="block text-[12px] text-text-secondary">{under} ▾</span>
        </span>
      </summary>
      <div className="bg-subtle/40 px-3 py-3">
        {children}
        <div className={cn('grid grid-cols-2 gap-x-4 gap-y-1 px-0.5 text-[12px] text-text-secondary', children && 'mt-2.5')}>
          {facts.map(([label, v]) => (
            <span key={label} className="min-w-0 break-words">
              {label}: <b className="text-text-primary">{v}</b>
            </span>
          ))}
        </div>
      </div>
    </details>
  )
}

function Profit({ detail, bar, daily, when }: { detail: HomeDetail; bar: Bar; daily: boolean; when: string }) {
  if (bar.future) return <p className="py-6 text-center text-[13px] text-text-secondary">{daily ? 'This day' : 'This period'} has not happened yet.</p>
  const b = detail.bars[bar.key]
  const jobs = detail.jobs.filter((j) => j.date >= bar.start && j.date < bar.end)
  if (!b) return <p className={EMPTY}>Nothing recorded {when}.</p>
  // Split over the inspected cars; with none (a paid job without a report), over the day's jobs.
  const over = jobs.filter((j) => j.inspected).length || jobs.length
  const each = (v: number) => (over ? v / over : 0)
  const share: SharedCosts = { marketing: each(b.shared.marketing), salaries: each(b.shared.salaries), running: each(b.shared.running) }
  const none: SharedCosts = { marketing: 0, salaries: 0, running: 0 }
  return (
    <>
      <div className="mb-3 grid grid-cols-3 gap-2">
        <Fact label="Net profit" value={money(b.netProfit)} className={tone(b.netProfit)} />
        <Fact label="Cars inspected" value={b.cars} />
        <Fact label="Margin" value={b.revenue ? `${((b.netProfit / b.revenue) * 100).toFixed(1).replace('-', '−')}%` : '–'} />
      </div>
      <Economics revenue={b.revenue} revenueLabel="Revenue" direct={b.direct} shared={b.shared} cars={b.cars} totalLabel={daily ? 'Day total' : 'Total'} />
      <p className="mb-3 mt-2 text-[11.5px] text-text-muted">{daily ? 'Monthly costs are split evenly over the days, then over that day’s cars.' : 'Monthly costs are split evenly over the cars inspected.'}</p>
      {jobs.length > 0 ? (
        <>
          <h3 className="mb-2 text-[13px] font-semibold text-text-primary">Net profit per job</h3>
          <div className="overflow-hidden rounded-xl border border-border">
            {jobs.map((j) => {
              const mine = j.inspected || !b.cars ? share : none
              const net = j.amount - directOf(j) - sharedOf(mine)
              return (
                <Row
                  key={j.id}
                  title={j.customer}
                  sub={`${j.car} · ${j.pkg}`}
                  right={money(net)}
                  rightClass={tone(net)}
                  under="net profit"
                  facts={[
                    ['Reference', j.ref],
                    ['Location', j.area],
                    ['Source', j.source],
                    ['Paid', j.paidOn ? dayText(j.paidOn) : j.b2b ? 'On invoice' : 'Not yet'],
                  ]}
                >
                  <Economics
                    revenue={j.amount}
                    revenueLabel={j.amount || j.paidOn ? 'Price paid' : 'Not paid yet'}
                    direct={j}
                    shared={mine}
                    labels={{ fuel: `Fuel · ${j.km} km`, commission: `Commission · ${j.inspector}`, cardFee: j.cardFee ? 'Card fee (2.9%)' : `Card fee · paid by ${j.method.toLowerCase()}` }}
                  />
                </Row>
              )
            })}
          </div>
        </>
      ) : (
        <p className={EMPTY}>No cars inspected {when}.</p>
      )}
    </>
  )
}

/** Revenue down to net profit; with `cars`, a second column per car. */
function Economics({ revenue, revenueLabel, direct, shared, cars, totalLabel, labels = {} }: { revenue: number; revenueLabel: string; direct: JobCosts; shared: SharedCosts; cars?: number; totalLabel?: string; labels?: Partial<Record<keyof JobCosts, string>> }) {
  const perCar = cars !== undefined
  const left = revenue - directOf(direct)
  const net = left - sharedOf(shared)
  const cells = (v: number, cls: string) => (
    <>
      <td className={cn('whitespace-nowrap px-3.5 py-2 text-right tabular-nums', cls)}>{money(v)}</td>
      {perCar && <td className={cn('whitespace-nowrap px-3.5 py-2 text-right tabular-nums', cls)}>{cars ? money(v / cars) : '–'}</td>}
    </>
  )
  const line = (label: string, v: number) => (
    <tr key={label} className="border-t border-border">
      <td className="px-3.5 py-2 text-text-secondary">{label}</td>
      {cells(v, 'text-text-primary')}
    </tr>
  )
  const sum = (label: string, v: number) => (
    <tr className="border-t border-border bg-subtle font-semibold">
      <td className="px-3.5 py-2 text-text-primary">{label}</td>
      {cells(v, tone(v))}
    </tr>
  )
  const head = (label: string) => (
    <tr className="border-t border-border">
      <td colSpan={perCar ? 3 : 2} className="px-3.5 pb-1 pt-3 text-[11px] font-semibold uppercase tracking-[0.08em] text-text-muted">
        {label}
      </td>
    </tr>
  )
  return (
    <div className="overflow-hidden rounded-xl border border-border bg-card">
      <table className="w-full text-[13px]">
        <tbody>
          {perCar && (
            <tr className="text-[11.5px] text-text-secondary">
              <td className="px-3.5 py-2" />
              <td className="px-3.5 py-2 text-right font-semibold">{totalLabel}</td>
              <td className="px-3.5 py-2 text-right font-semibold">Per car</td>
            </tr>
          )}
          <tr className={cn('font-semibold', perCar && 'border-t border-border')}>
            <td className="px-3.5 py-2 text-text-primary">{revenueLabel}</td>
            {cells(revenue, 'text-text-primary')}
          </tr>
          {head(perCar ? 'Job costs' : 'Costs of this job')}
          {LINES.map((l) => line(labels[l.key] ?? l.label, -direct[l.key]))}
          {sum(perCar ? 'Left from the jobs' : 'Left from the job', left)}
          {head('Share of monthly costs')}
          {SHARED.map((l) => line(l.label, -shared[l.key]))}
          {sum('Net profit', net)}
        </tbody>
      </table>
    </div>
  )
}

/** Who still has cash, and from which jobs. */
export function TeamCashDialog({ cash, week, onClose }: { cash: TeamCash[]; week: boolean; onClose: () => void }) {
  const holders = [...new Set(cash.map((c) => c.holder))].sort()
  return (
    <BusinessDialog title="Cash with team" sub={week ? 'Cash jobs collected in the last 7 days' : 'Cash jobs not yet handed to you'} onClose={onClose} className="sm:max-w-[640px]">
      {!holders.length && <p className={EMPTY}>No cash with the team.</p>}
      {holders.map((h) => {
        const own = cash.filter((c) => c.holder === h)
        return (
          <div key={h} className="mt-4 first:mt-0">
            <h3 className="mb-2 flex justify-between text-[13px] font-semibold text-text-primary">
              <span>With {h}</span>
              <span className="tabular-nums">{money(own.reduce((a, c) => a + c.amount, 0))}</span>
            </h3>
            <div className="overflow-hidden rounded-xl border border-border">
              {own.map((c) => (
                <Row
                  key={c.id}
                  title={c.customer}
                  sub={c.car}
                  right={money(c.amount)}
                  under={dayText(c.collectedOn)}
                  facts={[
                    ['Reference', c.id],
                    ['Inspection', dayText(c.inspectedOn)],
                    ['Collected', dayText(c.collectedOn)],
                    ['Inspector', c.inspector],
                  ]}
                />
              ))}
            </div>
          </div>
        )
      })}
    </BusinessDialog>
  )
}

export type { HomeBar }
