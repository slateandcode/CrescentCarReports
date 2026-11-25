'use client'

import { Fragment, useState } from 'react'
import { ChevronDown } from 'lucide-react'
import { cn } from '@/lib/utils'

/**
 * DailyLedger's day rows, folded: the 5 most recent working days first (in date order),
 * then "Show complete breakdown" opens every day of the period. Rows are rendered on the
 * server and handed in as nodes; this only decides which show.
 */
export function LedgerRows({ items, preview = 5, label }: { items: { key: string; working: boolean; node: React.ReactNode }[]; preview?: number; label: string }) {
  const [open, setOpen] = useState(false)
  const working = items.filter((i) => i.working)
  if (working.length <= preview + 1 && items.length <= preview + 3) return <>{items.map((i) => <Fragment key={i.key}>{i.node}</Fragment>)}</>
  const shownKeys = new Set(working.slice(-preview).map((i) => i.key))
  const shown = open ? items : items.filter((i) => shownKeys.has(i.key))
  return (
    <>
      {!open && <p className="border-t border-border px-5 py-2 text-[11.5px] font-medium text-text-secondary sm:px-[22px]">Latest {preview} working days</p>}
      {shown.map((i) => (
        <Fragment key={i.key}>{i.node}</Fragment>
      ))}
      <button
        type="button"
        aria-expanded={open}
        onClick={() => setOpen((o) => !o)}
        className="flex min-h-[44px] w-full items-center justify-center gap-1.5 border-t border-border text-[13px] font-semibold text-chart-1 transition-colors hover:bg-subtle/50"
      >
        {open ? 'Show less' : `Show complete breakdown · ${label}`}
        <ChevronDown size={16} className={cn('transition-transform', open && 'rotate-180')} />
      </button>
    </>
  )
}
