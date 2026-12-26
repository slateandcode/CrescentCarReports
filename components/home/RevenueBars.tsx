'use client'

import { useState } from 'react'
import { cn } from '@/lib/utils'
import { MonthBars } from './MonthBars'

/**
 * Home's Revenue chart, read two ways (Ronit, 2026-12-15): by the day the money
 * came in, which lines up with Stripe, or by the day of the inspection, which is
 * what the Revenue tile and Profit & Loss use (income beside the job's costs).
 */
type Basis = 'received' | 'inspected'

const OPTIONS: { value: Basis; label: string; note: string }[] = [
  { value: 'received', label: 'Payment date', note: 'Counted on the day it was paid. The Revenue total above and Profit & Loss use the inspection date.' },
  { value: 'inspected', label: 'Inspection date', note: 'Counted on the day of the inspection, like the Revenue total above and Profit & Loss.' },
]

export function RevenueBars({
  subtitle,
  inspected,
  received,
  bars,
  onPick,
}: {
  subtitle: string
  inspected: number | null
  received: number | null
  bars: { key: string; label: string; title: string; inspected: number | null; received: number | null }[]
  onPick?: (key: string, basis: Basis) => void
}) {
  const [basis, setBasis] = useState<Basis>('received')
  return (
    <MonthBars
      title="Revenue"
      total={basis === 'received' ? received : inspected}
      subtitle={subtitle}
      footnote={OPTIONS.find((o) => o.value === basis)!.note}
      color="chart-1"
      months={bars.map((b) => ({ key: b.key, label: b.label, title: b.title, value: b[basis], active: true }))}
      onPick={onPick && ((key) => onPick(key, basis))}
      control={
        <div className="mb-5 flex w-full rounded-[10px] bg-subtle p-1 sm:inline-flex sm:w-auto" role="group" aria-label="Count revenue by">
          {OPTIONS.map((o) => (
            <button
              key={o.value}
              type="button"
              aria-pressed={basis === o.value}
              onClick={() => setBasis(o.value)}
              className={cn(
                'min-h-[44px] flex-1 whitespace-nowrap rounded-[7px] px-3.5 text-[12.5px] font-semibold transition-colors sm:min-h-[34px] sm:flex-none',
                basis === o.value ? 'bg-card text-text-primary shadow-sm' : 'text-text-secondary hover:text-text-primary',
              )}
            >
              {o.label}
            </button>
          ))}
        </div>
      }
    />
  )
}
