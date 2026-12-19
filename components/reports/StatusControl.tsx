'use client'

import { createContext, useContext } from 'react'
import { cn } from '@/lib/utils'
import type { ChecklistStatus, Severity } from '@/lib/report-types'
import { STATUS_OPTIONS, STATUS_LABEL, SEVERITY_OPTIONS, SEVERITY_LABEL } from '@/lib/report-utils'

const ACTIVE_STYLES: Record<ChecklistStatus, string> = {
  pass: 'bg-pass text-black border-pass',
  minor: 'bg-attention text-black border-attention',
  major: 'bg-fail text-white border-fail',
  na: 'bg-na text-white border-na',
}

/**
 * Strict answering (training-session reports, v338): every check must be
 * tapped — an untouched item shows NO status instead of the default Pass.
 */
export const StrictStatus = createContext(false)

/** Pass / Minor Issue / Major Issue buttons, sized for one-handed phone use. */
export function StatusSegmentedControl({
  value,
  onChange,
  options = STATUS_OPTIONS,
}: {
  value?: ChecklistStatus
  onChange: (status: ChecklistStatus) => void
  /** An issue the inspector added is Minor or Major, never a Pass. */
  options?: readonly ChecklistStatus[]
}) {
  const strict = useContext(StrictStatus)
  return (
    <div className={cn('grid gap-1.5', options.length === 2 ? 'grid-cols-2' : 'grid-cols-3')}>
      {options.map((status) => {
        // Default-pass (brief item 4): an untouched item shows Pass pre-selected —
        // except on a training report, where every check must be answered.
        const active = (strict ? value : (value ?? 'pass')) === status
        return (
          <button
            key={status}
            type="button"
            onClick={() => onChange(status)}
            className={cn(
              'min-h-[44px] rounded-input border px-1 text-sm font-semibold transition-colors',
              active
                ? ACTIVE_STYLES[status]
                : 'border-border bg-surface text-text-secondary hover:border-border-hover hover:text-text-primary',
            )}
          >
            {STATUS_LABEL[status]}
          </button>
        )
      })}
    </div>
  )
}

const SEVERITY_ACTIVE: Record<Severity, string> = {
  minor: 'bg-attention/20 text-attention border-attention/50',
  moderate: 'bg-attention/30 text-attention border-attention/60',
  major: 'bg-fail/20 text-fail border-fail/50',
}

export function SeveritySelector({
  value,
  onChange,
}: {
  value?: Severity
  onChange: (s: Severity) => void
}) {
  return (
    <div className="flex gap-1.5">
      {SEVERITY_OPTIONS.map((s) => {
        const active = value === s
        return (
          <button
            key={s}
            type="button"
            onClick={() => onChange(s)}
            className={cn(
              'min-h-[38px] flex-1 rounded-input border text-sm font-medium transition-colors',
              active
                ? SEVERITY_ACTIVE[s]
                : 'border-border bg-surface text-text-secondary hover:border-border-hover',
            )}
          >
            {SEVERITY_LABEL[s]}
          </button>
        )
      })}
    </div>
  )
}
