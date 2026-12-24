'use client'

import { useOptimistic, useTransition, type MouseEvent } from 'react'
import Link from 'next/link'
import { LinkPending, TopProgress } from '@/components/layout/LinkPending'
import { useRouter } from 'next/navigation'
import { ChevronLeft, ChevronRight } from 'lucide-react'
import type { Period, PeriodKind } from '@/lib/overview'
import { monthHref, periodHref } from '@/lib/period-href'
import { cn } from '@/lib/utils'
import { useSlidingIndicator } from '@/components/ui/useSlidingIndicator'
import { SteadyLabel } from '@/components/ui/SteadyLabel'
import { PeriodPicker } from './PeriodPicker'

const KINDS: { kind: PeriodKind; label: string }[] = [
  { kind: 'month', label: 'Month' },
  { kind: 'quarter', label: 'Quarter' },
  { kind: 'year', label: 'Year' },
  { kind: 'all', label: 'All time' },
]

/** Plain left-click only: modified clicks (new tab, etc.) keep the native link behaviour. */
const isPlainClick = (e: MouseEvent) => e.button === 0 && !e.metaKey && !e.ctrlKey && !e.shiftKey && !e.altKey

/**
 * Period tabs + ‹ label › stepper; the label opens a picker. The URL is the
 * state. A tab click moves the pill at once (optimistic) while the page's new
 * numbers load, instead of the control sitting still until the server answers.
 * `monthOnly` pages (B2B accounts) show just the ‹ month › stepper, linked by `?m=`.
 */
export function PeriodControl({ period, basePath = '/dashboard', monthOnly = false }: { period: Period; basePath?: string; monthOnly?: boolean }) {
  const router = useRouter()
  const [pending, startTransition] = useTransition()
  // Snaps back to the URL's kind once the navigation settles (or fails).
  const [active, setActive] = useOptimistic(period.kind)
  const { root, pill } = useSlidingIndicator<HTMLElement>(active)

  const choose = (e: MouseEvent, kind: PeriodKind, to: string) => {
    if (!isPlainClick(e)) return
    e.preventDefault()
    if (kind === active) return
    startTransition(() => {
      setActive(kind)
      router.push(to)
    })
  }

  const href = (kind: PeriodKind, m: string, base: string) => (monthOnly ? monthHref(m, base) : periodHref(kind, m, base))
  const arrow = 'relative flex h-9 w-9 items-center justify-center rounded-[10px] transition-colors'
  return (
    <div className="flex flex-wrap items-center gap-3">
      {/* The new period's numbers are loading: say so at once (the pill already moved). */}
      {pending && <TopProgress />}
      {!monthOnly && (
      <nav ref={root} aria-label="Period" className="group relative flex gap-0.5 rounded-xl bg-subtle p-1">
        <span
          ref={pill}
          aria-hidden
          className="pointer-events-none absolute left-0 top-0 rounded-[9px] bg-card opacity-0 shadow-[0_1px_3px_rgba(13,26,26,0.08)]"
        />
        {KINDS.map(({ kind, label }) => {
          const on = active === kind
          const to = href(kind, period.anchor, basePath)
          return (
            <Link
              key={kind}
              href={to}
              data-seg={kind}
              onClick={(e) => choose(e, kind, to)}
              aria-current={on ? 'page' : undefined}
              className={cn(
                'relative rounded-[9px] px-3.5 py-[7px] text-[13px] transition-colors duration-300',
                on
                  ? 'bg-card font-semibold text-text-primary shadow-[0_1px_3px_rgba(13,26,26,0.08)] group-data-[ready]:bg-transparent group-data-[ready]:shadow-none'
                  : 'font-medium text-text-secondary hover:text-text-primary',
              )}
            >
              <SteadyLabel>{label}</SteadyLabel>
            </Link>
          )
        })}
      </nav>
      )}

      {period.kind !== 'all' && (
        <div className="flex items-center rounded-xl border border-border bg-card p-0.5">
          {period.prevAnchor ? (
            <Link href={href(period.kind, period.prevAnchor, basePath)} aria-label="Previous period" className={cn(arrow, 'text-text-secondary hover:bg-subtle hover:text-text-primary')}>
              <LinkPending />
              <ChevronLeft size={16} className="relative" />
            </Link>
          ) : (
            <span aria-disabled className={cn(arrow, 'text-text-muted opacity-50')}>
              <ChevronLeft size={16} />
            </span>
          )}
          <PeriodPicker kind={period.kind} anchor={period.anchor} label={period.label} min={period.min} max={period.max} basePath={basePath} monthOnly={monthOnly} />
          {period.nextAnchor ? (
            <Link href={href(period.kind, period.nextAnchor, basePath)} aria-label="Next period" className={cn(arrow, 'text-text-secondary hover:bg-subtle hover:text-text-primary')}>
              <LinkPending />
              <ChevronRight size={16} className="relative" />
            </Link>
          ) : (
            <span aria-disabled className={cn(arrow, 'text-text-muted opacity-50')}>
              <ChevronRight size={16} />
            </span>
          )}
        </div>
      )}
    </div>
  )
}
