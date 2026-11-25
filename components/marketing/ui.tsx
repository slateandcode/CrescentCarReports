import Link from 'next/link'
import { Plus } from 'lucide-react'
import { cn } from '@/lib/utils'
import { BG, type ChartColor } from '@/components/home/charts'
import type { Period } from '@/lib/overview'
import { periodHref } from '@/lib/period-href'
import { BusinessCrumb } from '@/components/business/PageHeader'
import { AddCostButton } from './AddCostButton'

/** Shared building blocks for the Business → Marketing pages (server-safe). */

export const DASH = '–'
const nf = new Intl.NumberFormat('en-AE', { maximumFractionDigits: 0 })
/** "AED 1,200" / "− AED 300" (a true minus, outside the currency — same as P&L). */
export const aed = (v: number | null | undefined) =>
  v === null || v === undefined ? `AED ${DASH}` : v < 0 ? `− AED ${nf.format(Math.abs(v))}` : `AED ${nf.format(v)}`
export const num = (v: number | null | undefined) => (v === null || v === undefined ? DASH : nf.format(v))
export const pct = (v: number | null | undefined) => (v === null || v === undefined ? `${DASH} %` : `${(v * 100).toFixed(1).replace('-', '−')}%`)
export const times = (v: number | null | undefined) => (v === null || v === undefined ? `${DASH} ×` : `${v.toFixed(2)}×`)

export function Card({ className, children, id }: { className?: string; children: React.ReactNode; id?: string }) {
  return (
    <section id={id} className={cn('rounded-card-lg border border-border bg-card p-5 sm:p-[22px]', id && 'scroll-mt-24', className)}>
      {children}
    </section>
  )
}

export function CardTitle({ title, sub, right, className }: { title: string; sub?: string; right?: React.ReactNode; className?: string }) {
  return (
    <div className={cn('mb-4 flex flex-wrap items-start justify-between gap-x-4 gap-y-2', className)}>
      <div>
        <h2 className="text-base font-semibold leading-tight text-text-primary">{title}</h2>
        {sub && <p className="mt-1 text-[12.5px] leading-tight text-text-secondary">{sub}</p>}
      </div>
      {right}
    </div>
  )
}

export function Dot({ color, className }: { color: ChartColor | null; className?: string }) {
  return <span className={cn('inline-block h-2 w-2 shrink-0 rounded-full', color ? BG[color] : 'bg-text-muted', className)} />
}

export function Chip({ children, tone = 'neutral', dot, className }: { children: React.ReactNode; tone?: 'neutral' | 'gold' | 'teal' | 'muted'; dot?: ChartColor | null; className?: string }) {
  return (
    <span
      className={cn(
        'inline-flex items-center gap-1.5 whitespace-nowrap rounded-full px-2 py-[3px] text-[11.5px] font-semibold',
        tone === 'neutral' && 'bg-subtle text-text-primary',
        tone === 'muted' && 'bg-subtle text-text-secondary',
        tone === 'gold' && 'bg-chart-2/15 text-text-primary',
        tone === 'teal' && 'bg-teal-soft/10 text-chart-1',
        className,
      )}
    >
      {dot !== undefined && <Dot color={dot} className="h-1.5 w-1.5" />}
      {children}
    </span>
  )
}

export function KpiTile({ label, value, sub }: { label: string; value: string; sub?: string }) {
  return (
    <Card className="flex flex-col gap-1.5 p-4 sm:p-5">
      <span className="text-[13px] font-medium text-text-secondary">{label}</span>
      <span className="whitespace-nowrap text-2xl font-semibold leading-tight tracking-tight text-text-primary tabular-nums">{value}</span>
      {sub && <span className="text-xs text-text-secondary">{sub}</span>}
    </Card>
  )
}

/** One labelled figure (client mockup v515's tiles): a label, the number, at most one short line. `tip`: how it's worked out, on hover. */
export function Stat({ label, value, note, tip, tone, className }: { label: string; value: string; note?: string; tip?: string; tone?: 'fail' | 'positive'; className?: string }) {
  return (
    <div className={cn('flex min-w-0 flex-col rounded-card border border-border bg-card px-4 py-3.5', className)} title={tip}>
      <p className="text-[12.5px] font-medium leading-snug text-text-secondary">{label}</p>
      <p
        className={cn(
          'mt-0.5 whitespace-nowrap text-[22px] font-semibold leading-tight tracking-tight tabular-nums',
          tone === 'fail' ? 'text-fail' : tone === 'positive' ? 'text-chart-positive' : 'text-text-primary',
        )}
      >
        {value}
      </p>
      {note && <p className="mt-0.5 text-[11.5px] leading-snug text-text-secondary">{note}</p>}
    </div>
  )
}

/** Red for a loss, green for a profit — only ever on profit lines. */
export const profitTone = (v: number | null | undefined): 'fail' | 'positive' | undefined => (v === null || v === undefined ? undefined : v < 0 ? 'fail' : 'positive')

const STAT_COLS = { 2: 'lg:grid-cols-2', 3: 'lg:grid-cols-3', 4: 'lg:grid-cols-4', 5: 'lg:grid-cols-5', 6: 'lg:grid-cols-6', 7: 'lg:grid-cols-7' } as const

/** A small uppercase heading over a row of Stats (v515's FINANCIAL SUMMARY, SALES FUNNEL…). `cols`: tiles per row on desktop. */
export function StatGroup({ title, cols, children }: { title?: string; cols: keyof typeof STAT_COLS; children: React.ReactNode }) {
  return (
    <section>
      {title && <h2 className="mb-2 text-[12px] font-semibold uppercase tracking-[0.06em] text-text-secondary">{title}</h2>}
      {/* Two per row on phones; an odd last tile takes the whole row instead of leaving a hole. */}
      <div
        className={cn(
          'grid grid-cols-2 gap-2.5 sm:gap-3 [&>*:last-child:nth-child(odd)]:col-span-2',
          cols >= 4 ? 'sm:grid-cols-4 sm:[&>*:last-child:nth-child(odd)]:col-span-1' : 'lg:[&>*:last-child:nth-child(odd)]:col-span-1',
          STAT_COLS[cols],
        )}
      >
        {children}
      </div>
    </section>
  )
}

// Client mockup v515's order: the daily log, one page per ad channel, the overall summary —
// then Spend (ours), where the charges are entered.
const TABS = [
  { key: 'inquiries', label: 'Daily inquiries', href: '/marketing/inquiries' },
  { key: 'google', label: 'Google Ads', href: '/marketing/channel/google' },
  { key: 'tiktok', label: 'TikTok Ads', href: '/marketing/channel/tiktok' },
  { key: 'meta', label: 'Meta Ads', href: '/marketing/channel/meta' },
  { key: 'overview', label: 'Overall summary', href: '/marketing' },
  { key: 'spend', label: 'Spend', href: '/marketing/spend' },
] as const

export type MarketingTab = (typeof TABS)[number]['key']

/**
 * Breadcrumb + title + page controls, then the marketing tabs. `period`: the page's
 * selected period — every tab carries it (Daily inquiries too: it shows that period's
 * totals above the day), so switching tab keeps a Quarter a Quarter. `spendChannel`: Spend
 * opens on that channel (not Google). "Add cost" sits beside "Log inquiry" on every tab.
 * Phones: the tab row scrolls inside itself.
 */
export function MarketingHeader({
  active,
  controls,
  inquiriesToday,
  period,
  spendChannel,
}: {
  active: MarketingTab
  controls?: React.ReactNode
  inquiriesToday?: number
  period?: Pick<Period, 'kind' | 'anchor'>
  spendChannel?: string
}) {
  const hrefOf = (t: (typeof TABS)[number]) => {
    const base = t.key === 'spend' && spendChannel && spendChannel !== 'google' ? `${t.href}?channel=${spendChannel}` : t.href
    return period ? periodHref(period.kind, period.anchor, base) : base
  }
  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <BusinessCrumb page="Marketing" />
          <h1 className="text-[26px] font-semibold leading-tight tracking-tight text-text-primary sm:text-[30px]">Marketing</h1>
        </div>
        <div className="flex flex-wrap items-center gap-3">
          {controls}
          <AddCostButton />
          <Link
            href="/marketing/inquiries?add=1"
            className="hidden items-center gap-2 rounded-xl bg-chart-2 px-4 py-2.5 text-[13px] font-semibold text-[#103C3B] transition hover:brightness-95 md:inline-flex"
          >
            <Plus size={16} strokeWidth={2.5} /> Log inquiry
          </Link>
        </div>
      </div>
      <div className="border-b border-border">
        <nav aria-label="Marketing" className="-mb-px flex gap-6 overflow-x-auto scrollbar-hide sm:gap-7">
          {TABS.map((t) => {
            const on = t.key === active
            return (
              <Link
                key={t.key}
                href={hrefOf(t)}
                aria-current={on ? 'page' : undefined}
                className={cn(
                  'flex shrink-0 items-center gap-2 whitespace-nowrap border-b-2 pb-3 pt-1 text-sm transition-colors',
                  on ? 'border-chart-1 font-semibold text-text-primary' : 'border-transparent font-medium text-text-secondary hover:text-text-primary',
                )}
              >
                {t.label}
                {t.key === 'inquiries' && inquiriesToday !== undefined && (
                  <span className="rounded-full bg-subtle px-[7px] py-px text-[11px] font-semibold text-text-secondary">{inquiriesToday}</span>
                )}
              </Link>
            )
          })}
        </nav>
      </div>
    </div>
  )
}
