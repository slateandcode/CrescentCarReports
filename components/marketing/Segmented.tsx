'use client'

import { cn } from '@/lib/utils'
import { BG, type ChartColor } from '@/components/home/charts'
import { useSlidingIndicator } from '@/components/ui/useSlidingIndicator'
import { SteadyLabel } from '@/components/ui/SteadyLabel'

export interface SegOption<T extends string> {
  value: T
  label: string
  color?: ChartColor | null
}

/**
 * Single-choice control. `pills` renders large wrapped pills for touch (the
 * phone sheet); the default is the compact segmented bar used on desktop.
 */
export function Segmented<T extends string>({
  options,
  value,
  onChange,
  label,
  pills = false,
  className,
}: {
  options: SegOption<T>[]
  value: T | null
  onChange: (v: T) => void
  label: string
  pills?: boolean
  className?: string
}) {
  // The compact bar shares one sliding pill (see useSlidingIndicator); touch pills don't slide.
  const { root, pill } = useSlidingIndicator(pills ? null : value)
  return (
    <div
      ref={root}
      role="radiogroup"
      aria-label={label}
      className={cn(pills ? 'flex flex-wrap gap-2' : 'group relative inline-flex flex-wrap gap-0.5 rounded-[10px] bg-subtle p-[3px]', className)}
    >
      {!pills && (
        <span
          ref={pill}
          aria-hidden
          className="pointer-events-none absolute left-0 top-0 rounded-lg bg-card opacity-0 shadow-[0_1px_3px_rgba(13,26,26,0.1)]"
        />
      )}
      {options.map((o) => {
        const on = o.value === value
        return (
          <button
            key={o.value}
            type="button"
            role="radio"
            data-seg={o.value}
            aria-checked={on}
            onClick={() => onChange(o.value)}
            className={cn(
              'inline-flex items-center gap-1.5 whitespace-nowrap transition-colors',
              pills
                ? cn('min-h-[42px] rounded-full border px-3.5 text-sm', on ? 'border-transparent bg-chart-1 font-semibold text-card' : 'border-border bg-card font-medium text-text-primary')
                : cn(
                    'relative rounded-lg px-2.5 py-[7px] text-[12.5px] duration-300',
                    on
                      ? 'bg-card font-semibold text-text-primary shadow-[0_1px_3px_rgba(13,26,26,0.1)] group-data-[ready]:bg-transparent group-data-[ready]:shadow-none'
                      : 'font-medium text-text-secondary hover:text-text-primary',
                  ),
            )}
          >
            {o.color && <span className={cn('h-[7px] w-[7px] rounded-full', on && pills ? 'bg-card' : BG[o.color])} />}
            {pills ? o.label : <SteadyLabel>{o.label}</SteadyLabel>}
          </button>
        )
      })}
    </div>
  )
}
