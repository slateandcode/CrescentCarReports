import 'server-only'
import { getMonthClose, tooEarlyToFinalize, type MonthClose } from '@/lib/month-close'
import type { Period } from '@/lib/overview'
import { cn } from '@/lib/utils'
import { aed } from './ui'
import { MonthCloseButton } from './MonthCloseButton'

/** "October 2026" for a YYYY-MM. */
export const monthName = (ym: string) => new Date(`${ym}-15T12:00:00Z`).toLocaleDateString('en-GB', { month: 'long', year: 'numeric', timeZone: 'UTC' })

/** The period's months (YYYY-MM) that are finalized for marketing — their spend is locked. All time: none listed (the server still refuses). */
export async function finalizedMonths(period: Pick<Period, 'start' | 'end'>): Promise<string[]> {
  if (!period.start) return []
  const out: string[] = []
  for (let ym = period.start.slice(0, 7); `${ym}-01` < period.end; ) {
    if (await getMonthClose('marketing', ym)) out.push(ym)
    const [y, m] = ym.split('-').map(Number)
    ym = m === 12 ? `${y + 1}-01` : `${y}-${String(m + 1).padStart(2, '0')}`
  }
  return out
}

/** The month's marketing spend, as the bar and its confirm spell it out. */
export interface CloseSummary {
  google: number
  tiktok: number
  meta: number
  /** Agency fee + creative / other + shared. */
  other: number
}

/**
 * "Finalize month" for Marketing (client mockup v591 — his bar never shows; ours
 * does): Draft / Finalized for the month on screen, its spend in one line, and for
 * the CEO Finalize / Reopen. A finalized month's bank charges, agency fee and other
 * marketing spend are locked; inquiry logging stays open. The Admin sees the state
 * but can't change it. Quarter / Year / All time: points to Month view.
 */
export async function MarketingCloseBar({ period, summary, ceo }: { period: Period; summary: CloseSummary; ceo: boolean }) {
  if (period.kind !== 'month' || !period.start) {
    return (
      <p className="rounded-card-lg border border-dashed border-border px-4 py-3 text-[12.5px] text-text-secondary">
        <span className="font-semibold uppercase tracking-[0.06em] text-text-secondary">Month view only</span> · Switch to Month to see or finalize a month’s marketing.
      </p>
    )
  }
  const ym = period.start.slice(0, 7)
  const label = monthName(ym)
  const close: MonthClose | null = await getMonthClose('marketing', ym)
  const tooEarly = close ? null : tooEarlyToFinalize(ym)
  const total = summary.google + summary.tiktok + summary.meta + summary.other
  const line = `Google ${aed(summary.google || null)} · TikTok ${aed(summary.tiktok || null)} · Meta ${aed(summary.meta || null)} · Agency / other ${aed(summary.other || null)}`
  const when = close ? new Date(close.finalizedAt).toLocaleString('en-GB', { day: 'numeric', month: 'short', year: 'numeric', hour: 'numeric', minute: '2-digit', timeZone: 'Asia/Dubai' }) : null
  return (
    <section
      aria-label={`${label} marketing close`}
      className={cn('flex flex-wrap items-center justify-between gap-x-6 gap-y-3 rounded-card-lg border px-4 py-3.5 sm:px-5', close ? 'border-chart-positive/40 bg-pass-muted' : 'border-border bg-card')}
    >
      <div className="min-w-0 max-w-2xl">
        <p className="flex flex-wrap items-center gap-x-2 gap-y-1">
          <span className={cn('rounded-full px-2 py-0.5 text-[11px] font-bold tracking-[0.05em]', close ? 'bg-chart-positive/15 text-chart-positive' : 'bg-subtle text-text-secondary')}>
            {close ? 'FINALIZED' : 'DRAFT'}
          </span>
          <span className="text-[14px] font-semibold text-text-primary">{label} marketing</span>
          {close && (
            <span className="text-[12.5px] text-text-secondary">
              · Finalized {when}
              {close.finalizedBy ? ` by ${close.finalizedBy.split(' ')[0]}` : ''}
            </span>
          )}
        </p>
        <p className="mt-1 text-[12.5px] leading-snug text-text-secondary">
          {close
            ? 'Spend is locked — bank charges, agency fee and other marketing. Inquiries can still be logged.'
            : 'Changes save automatically. Finalize once the month’s bank charges and marketing costs are all in.'}
        </p>
        <p className="mt-1 text-[12.5px] font-medium tabular-nums text-text-primary">
          {line} · <span className="font-semibold">Total {aed(total || null)}</span>
        </p>
      </div>
      {ceo ? (
        <MonthCloseButton
          month={ym}
          monthLabel={label}
          finalized={Boolean(close)}
          tooEarly={tooEarly}
          confirmText={
            close
              ? `Reopen ${label} marketing? It goes back to Draft and its spend can be edited again.`
              : `Finalize ${label} marketing? ${line} · Total marketing cost ${aed(total || null)}. This locks the month’s bank charges, agency fee and other marketing spend until it’s reopened.`
          }
        />
      ) : (
        <p className="text-[12px] text-text-secondary">{close ? 'Only the CEO can reopen it.' : 'The CEO finalizes the month.'}</p>
      )}
    </section>
  )
}
