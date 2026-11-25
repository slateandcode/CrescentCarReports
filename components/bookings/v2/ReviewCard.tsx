import Link from 'next/link'
import { CircleAlert } from 'lucide-react'
import { cn } from '@/lib/utils'
import { aedText } from './bits'

export interface ReviewCardItem {
  id: string
  position: number
  customer: string
  total: number
  line: string
  /** Why automatic dispatch couldn't place it. */
  reason: string
}

/**
 * Dispatch review (v456): paid / confirmed jobs are assigned automatically;
 * only the ones the engine can't place safely land here, with the reason.
 * "Choose who goes" opens the Assign panel (manual override, still never a
 * double booking). A card in the lane's grid: the first in the queue carries
 * the red rule and the gold button; the rest wait their turn, quieter.
 */
export function ReviewCard({ item, assignHref }: { item: ReviewCardItem; assignHref: string }) {
  const next = item.position === 1
  return (
    <article className="relative flex min-w-0 flex-col overflow-hidden rounded-xl border border-border bg-card px-4 py-3.5">
      {next && <span aria-hidden className="absolute inset-y-0 left-0 w-[3px] bg-fail" />}
      <Link href={`/bookings/${item.id}`} className="group block">
        <p className="flex items-baseline gap-2.5">
          <span className={cn('shrink-0 text-[13px] font-semibold tabular-nums', next ? 'text-fail' : 'text-text-secondary')}>#{item.position}</span>
          <span className="min-w-0 flex-1 truncate text-[15px] font-semibold text-text-primary group-hover:underline">{item.customer}</span>
          <span className="shrink-0 text-[14px] font-semibold text-text-primary tabular-nums">{aedText(item.total)}</span>
        </p>
        <p className="mt-0.5 truncate text-[12.5px] text-text-secondary">{item.line}</p>
      </Link>

      <p className="mt-2.5 flex items-start gap-2 text-[12.5px] font-medium leading-snug text-fail">
        <CircleAlert size={13} className="mt-0.5 shrink-0" />
        {item.reason}
      </p>

      <div className="mt-auto pt-3">
        <Link
          href={assignHref}
          scroll={false}
          className={cn(
            'inline-flex min-h-9 w-full items-center justify-center rounded-[10px] px-3 text-[13px] font-semibold sm:w-auto',
            next ? 'bg-chart-2 text-[#103C3B] hover:brightness-95' : 'border border-border text-text-primary hover:bg-subtle',
          )}
        >
          Choose who goes
        </Link>
      </div>
    </article>
  )
}
