import Link from 'next/link'
import { cn } from '@/lib/utils'
import { MARKETING_PARTS, type Pnl } from '@/lib/pnl'
import type { Period } from '@/lib/overview'
import type { CloseArea, MonthClose } from '@/lib/month-close'
import { CARD_FEE_FIXED, CARD_FEE_RATE } from '@/lib/marketing-types'
import { aed, aedPlain, pct } from './format'
import { pnlLinks } from './links'

/** Phone: the statement reads as two columns, label / amount; long labels wrap, amounts never do. */
const ROW = 'flex items-baseline justify-between gap-4'

/**
 * "<Period> profit statement" (client v515, in our style): total revenue
 * composed of its sources, then each cost group — marketing by channel and
 * cost type, payroll into salaries, commission and bonuses, the payment
 * gateway's fees, operating
 * costs into the route-based company fuel and each cost category — then total
 * expenses and net profit. Group totals sit right on the group row, parts
 * indented and lighter underneath. As in the client's statement, marketing
 * and operating parts that are zero are left out (company fuel always shows).
 */
/** Month view: whether each area's month is finalized (v591 header badges). */
const CLOSE_BADGES: [CloseArea, string][] = [
  ['costs', 'Operating costs'],
  ['marketing', 'Marketing'],
  ['cash', 'Cash'],
]

const frozenDay = (iso: string) => new Date(iso).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'Asia/Dubai' })

/**
 * "Figures frozen 26 Oct 2026" under the badges: the statement's finalized cost
 * areas (operating costs, marketing) read their month-end snapshot, not live
 * data. Two areas frozen on different days are named apart.
 */
function FrozenNote({ closes }: { closes: Record<CloseArea, MonthClose | null> }) {
  const frozen = (['costs', 'marketing'] as const).flatMap((a) => (closes[a]?.snapshot ? [{ area: a, day: frozenDay(closes[a]!.finalizedAt) }] : []))
  if (!frozen.length) return null
  const text =
    new Set(frozen.map((f) => f.day)).size === 1
      ? `Figures frozen ${frozen[0].day}`
      : frozen.map((f) => `${f.area === 'costs' ? 'Costs' : 'Marketing'} frozen ${f.day}`).join(' · ')
  return <p className="text-[11.5px] leading-tight text-text-muted">{text}</p>
}

export function ProfitStatement({ data, period, closes }: { data: Pnl; period: Period; closes?: Record<CloseArea, MonthClose | null> | null }) {
  const to = pnlLinks(period)
  const l = data.lines
  const R = l.revenue
  const p = l.payrollParts
  const share = (v: number | null) => (v === null || R <= 0 ? null : `${pct(v / R)} of revenue`)
  const costs: { key: string; title: string; href: string; total: number | null; missing: string; parts: [string, number | null, string?][] }[] = [
    {
      key: 'marketing',
      title: 'Less marketing',
      href: to.spend,
      total: l.marketing,
      missing: '',
      parts: MARKETING_PARTS.map(({ key, label }): [string, number] => [label, l.marketingParts[key]]).filter(([, v]) => v !== 0),
    },
    {
      key: 'payroll',
      title: 'Less payroll',
      href: to.payroll,
      total: l.payroll,
      missing: 'Payroll not set up yet',
      parts: p
        ? [
            ['Base salaries', p.base],
            ['Inspector commission', p.commission],
            ['Bonuses / deductions', p.adjustments],
          ]
        : [],
    },
    {
      key: 'fees',
      title: 'Less payment gateway fees',
      href: to.operating,
      total: l.paymentFees,
      missing: '',
      parts: l.paymentFees ? [[`Stripe: ${+(CARD_FEE_RATE * 100).toFixed(2)}% + AED ${CARD_FEE_FIXED} on each card payment (B2B is bank transfer, no fee)`, l.paymentFees]] : [],
    },
    {
      key: 'operating',
      title: 'Less operating costs',
      href: to.operating,
      total: l.operating,
      missing: '',
      parts: data.operatingParts
        .filter((o, i) => o.amount !== 0 || i === 0)
        .map((o): [string, number | null, string?] => [
          // The client's term (v591 fuel reconciliation) for the fuel line.
          o.key === 'fuel' ? 'Company fuel (justified business fuel)' : o.label,
          o.amount,
          o.key === 'fuel' ? 'Fuel is counted once: justified business fuel (business km × each car’s fuel rate). Alaan fuel spend above it is recovered from salary, so it isn’t a second cost.' : undefined,
        ]),
    },
  ]
  const loss = l.netProfit < 0

  return (
    <section className="rounded-card-lg border border-border bg-card">
      <div className="border-b border-border px-5 py-4 sm:px-[22px]">
        <div className="flex flex-wrap items-start justify-between gap-x-4 gap-y-2.5">
          <div>
            <h2 className="text-base font-semibold leading-tight text-text-primary">{period.label} profit statement</h2>
            <p className="mt-1 text-[12.5px] leading-tight text-text-secondary">Revenue by source, then each cost line and what it is made of</p>
          </div>
          {closes && (
            // v591: a Draft month's figures can still change; a Finalized one is locked and its figures frozen.
            <div className="flex flex-col items-start gap-1 sm:items-end">
              <ul aria-label="Month-end close" className="flex flex-wrap gap-1.5">
                {/* Marketing months are no longer finalized (Dec 2026); one finalized earlier still says so. */}
                {CLOSE_BADGES.filter(([area]) => area !== 'marketing' || closes.marketing !== null).map(([area, label]) => {
                  const done = closes[area] !== null
                  return (
                    <li
                      key={area}
                      className={cn(
                        'whitespace-nowrap rounded-full px-2.5 py-1 text-[11.5px] font-semibold',
                        done ? 'bg-chart-1/15 text-chart-1' : 'bg-attention-muted text-text-primary',
                      )}
                    >
                      {label} · {done ? 'Finalized' : 'Draft'}
                    </li>
                  )
                })}
              </ul>
              <FrozenNote closes={closes} />
            </div>
          )}
        </div>
      </div>

      <div className="divide-y divide-border px-5 sm:px-[22px]">
        <Group title="Total revenue" href="/bookings#all" total={aed(R)} totalClass="text-chart-1" note={`${data.pricedJobs} paid job${data.pricedJobs === 1 ? '' : 's'}`}>
          {data.sources.map((s) => (
            <Part key={s.key} label={s.label} value={s.revenue} />
          ))}
        </Group>

        {costs.map((g) => (
          <Group key={g.key} title={g.title} href={g.href} total={g.total === null ? 'AED –' : aedPlain(-g.total)} note={g.total === null ? g.missing : share(g.total)}>
            {g.parts.map(([label, v, title]) => (
              <Part key={label} label={label} value={v} title={title} />
            ))}
            {g.total !== null && g.parts.length === 0 && <Part label="No costs recorded" value={0} />}
          </Group>
        ))}

        <div className={cn(ROW, 'py-4 text-[14px]')}>
          <span className="font-semibold text-text-primary">
            Total expenses
            {l.payroll === null && <span className="ml-1.5 text-[12px] font-normal text-text-secondary">excl. payroll</span>}
          </span>
          <span className="whitespace-nowrap font-semibold text-text-primary tabular-nums">{aed(l.totalCosts)}</span>
        </div>
      </div>

      <div className="px-3 pb-3 sm:px-[14px] sm:pb-[14px]">
        <div className={cn(ROW, 'rounded-card px-3 py-3.5 sm:px-2', loss ? 'bg-fail/10 text-fail' : 'bg-chart-positive/10 text-chart-positive')}>
          <span className="text-[16px] font-semibold sm:text-[17px]">
            Net profit
            {l.payroll === null && <span className="ml-1.5 text-[12px] font-medium opacity-80">before payroll</span>}
          </span>
          <span className="whitespace-nowrap text-[18px] font-semibold tracking-tight tabular-nums sm:text-[20px]">{aedPlain(l.netProfit)}</span>
        </div>
      </div>
    </section>
  )
}

function Group({
  title,
  href,
  total,
  totalClass,
  note,
  children,
}: {
  title: string
  href: string
  total: string
  totalClass?: string
  note: string | null
  children: React.ReactNode
}) {
  return (
    <div className="py-4">
      <div className={ROW}>
        <div className="min-w-0">
          {/* min-h keeps a 36px tap target; the negative margin keeps the row tight. */}
          <Link href={href} className="-my-2.5 inline-flex min-h-[36px] items-center whitespace-nowrap text-[14px] font-semibold text-text-primary underline-offset-2 hover:text-chart-1 hover:underline">
            {title}
          </Link>
          {/* Phone: the note drops under the label so the label never wraps around it. */}
          {note && <span className="block whitespace-nowrap text-[12px] text-text-secondary tabular-nums sm:ml-2 sm:inline">{note}</span>}
        </div>
        <span className={cn('whitespace-nowrap text-[16px] font-semibold tracking-tight text-text-primary tabular-nums sm:text-[18px]', totalClass)}>{total}</span>
      </div>
      <dl className="ml-1 mt-2.5 space-y-1.5 border-l border-border pl-3.5 sm:ml-2 sm:pl-4">{children}</dl>
    </div>
  )
}

function Part({ label, value, title }: { label: string; value: number | null; title?: string }) {
  return (
    <div className={cn(ROW, 'text-[13px]')}>
      <dt className={cn('min-w-0 text-text-secondary', title && 'cursor-help underline decoration-border decoration-dotted underline-offset-4')} title={title}>
        {label}
      </dt>
      {/* Parts are lighter than their group total; a negative part (net deductions) keeps the true minus. */}
      <dd className={cn('whitespace-nowrap tabular-nums', value ? 'text-text-primary' : 'text-text-muted')}>{value === null ? 'AED –' : aedPlain(value)}</dd>
    </div>
  )
}

/** "Per inspection": three plain figures per paid job, under the statement. */
export function PerInspection({ data }: { data: Pnl }) {
  const p = data.perCar
  const payrollMissing = data.lines.payroll === null
  const tiles = [
    { label: 'Average revenue', value: aed(p.price), sub: 'per paid job' },
    { label: 'Average cost', value: aed(p.cost), sub: payrollMissing ? 'per paid job · before payroll' : 'per paid job' },
    { label: 'Paid customer acquisition', value: aed(data.blendedCac), sub: 'ad spend per paid-ad customer' },
  ]
  return (
    <section aria-labelledby="pnl-per-inspection">
      <h2 id="pnl-per-inspection" className="mb-2.5 text-[13px] font-semibold uppercase tracking-[0.06em] text-text-secondary">
        Per inspection
      </h2>
      {/* Phone: one row per figure (label / amount); sm+: three tiles split by rules. */}
      <div className="grid divide-y divide-border overflow-hidden rounded-card-lg border border-border bg-card sm:grid-cols-3 sm:divide-x sm:divide-y-0">
        {tiles.map((t) => (
          <div key={t.label} className="flex min-w-0 items-center justify-between gap-4 px-5 py-3.5 sm:block sm:py-4">
            <div className="min-w-0">
              <p className="text-[13px] font-medium text-text-primary sm:text-[12.5px] sm:text-text-secondary">{t.label}</p>
              <p className="text-[12px] text-text-secondary sm:hidden">{t.sub}</p>
            </div>
            <p className="whitespace-nowrap text-[17px] font-semibold tracking-tight text-text-primary tabular-nums sm:mt-1.5 sm:text-[22px]">{t.value}</p>
            <p className="mt-1 hidden text-[12px] text-text-secondary sm:block">{t.sub}</p>
          </div>
        ))}
      </div>
    </section>
  )
}
