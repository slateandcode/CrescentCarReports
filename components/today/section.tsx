import { cn } from '@/lib/utils'

/**
 * A list's heading on Today / My Jobs: plain type above the list instead of a
 * boxed header bar, so the next job's card is the only thing that shouts.
 */
export function SectionHead({ title, sub, right, className }: { title: string; sub?: React.ReactNode; right?: React.ReactNode; className?: string }) {
  return (
    // The count stays beside the title; a long sub goes under it (on a phone it used to push the count onto a line of its own).
    <div className={cn('mb-2.5 px-0.5', className)}>
      <div className="flex items-baseline justify-between gap-3">
        <h2 className="text-[15px] font-semibold text-text-primary">{title}</h2>
        {right !== undefined && right !== null && right !== false && <span className="shrink-0 text-[13px] tabular-nums text-text-secondary">{right}</span>}
      </div>
      {sub && <p className="mt-0.5 text-[13px] text-text-secondary">{sub}</p>}
    </div>
  )
}

/** The one panel a list of rows sits in (rows divide themselves). */
export const LIST_PANEL = 'divide-y divide-border overflow-hidden rounded-card-lg border border-border bg-card'
