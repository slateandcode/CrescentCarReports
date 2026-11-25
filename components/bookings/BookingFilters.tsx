'use client'

import { useTransition } from 'react'
import { useRouter, useSearchParams } from 'next/navigation'
import { X } from 'lucide-react'
import { cn } from '@/lib/utils'
import { FILTERABLE_STATUSES, STATUS_LABELS } from '@/lib/booking-types'
import { DatePicker } from '@/components/ui/DatePicker'

const STATUS_TABS = [
  { value: 'all', label: 'All' },
  ...FILTERABLE_STATUSES.map((s) => ({ value: s, label: STATUS_LABELS[s] })),
] as const

/** Status chips + date range, mirrored from the reports list filters. */
export function BookingFilters() {
  const router = useRouter()
  const params = useSearchParams()
  const [, startTransition] = useTransition()

  const status = params.get('status') ?? 'all'
  const from = params.get('from') ?? ''
  const to = params.get('to') ?? ''
  const today = dubaiDay()

  function update(next: Record<string, string>) {
    const sp = new URLSearchParams(params.toString())
    for (const [k, v] of Object.entries(next)) {
      if (!v || v === 'all') sp.delete(k)
      else sp.set(k, v)
    }
    startTransition(() => router.replace(`/bookings?${sp.toString()}`, { scroll: false }))
  }

  return (
    <div className="flex flex-wrap items-center gap-2">
      <div role="group" aria-label="Booking status" className="flex max-w-full gap-0.5 overflow-x-auto rounded-[10px] bg-subtle p-[3px] scrollbar-hide">
        {STATUS_TABS.map((t) => (
          <Chip key={t.value} active={status === t.value} onClick={() => update({ status: t.value })}>
            {t.label}
          </Chip>
        ))}
      </div>

      <div className="flex w-full items-center gap-2 sm:ml-auto sm:w-auto">
        <FilterDate label="From date" placeholder="From" value={from} max={to} fallback={to || today} onChange={(v) => update({ from: v })} />
        <span className="text-sm text-text-secondary">–</span>
        {/* Its calendar opens leftwards: the field ends at the screen's edge. */}
        <FilterDate label="To date" placeholder="To" value={to} min={from} fallback={from || today} onChange={(v) => update({ to: v })} alignEnd />
      </div>
    </div>
  )
}

/** Dubai's YYYY-MM-DD (UTC is still "yesterday" until 4 am there). */
const dubaiDay = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Dubai' }).format(new Date())

/**
 * One end of the range on the app's DatePicker. The picker always holds a day,
 * so an unset end shows its placeholder over it (the calendar opens on
 * `fallback`); a set end gets a × that clears it.
 */
function FilterDate({
  label,
  placeholder,
  value,
  fallback,
  min,
  max,
  onChange,
  alignEnd = false,
}: {
  label: string
  placeholder: string
  value: string
  fallback: string
  min?: string
  max?: string
  onChange: (v: string) => void
  alignEnd?: boolean
}) {
  return (
    <div className="relative min-w-0 flex-1 sm:w-[184px] sm:flex-none">
      <DatePicker
        value={value || fallback}
        onChange={onChange}
        min={min || undefined}
        max={max || undefined}
        label={value ? label : `${label}, any — calendar opens at`}
        className={cn(
          // Phones: no calendar icon, so "Thu 15 Oct 2026" and the × both fit half the row.
          '[&>button>svg]:hidden sm:[&>button>svg]:block [&>button]:h-11 sm:[&>button]:h-10',
          value ? '[&>button]:pr-9' : '[&>button>span]:invisible',
          alignEnd && '[&>[role=dialog]]:left-auto [&>[role=dialog]]:right-0',
        )}
      />
      {!value && (
        <span aria-hidden className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-[13px] font-medium text-text-muted sm:left-[37px]">
          {placeholder}
        </span>
      )}
      {value && (
        <button
          type="button"
          onClick={() => onChange('')}
          aria-label={`Clear ${label.toLowerCase()}`}
          className="absolute right-0.5 top-1/2 flex h-9 w-9 -translate-y-1/2 items-center justify-center rounded-lg text-text-muted transition-colors hover:bg-subtle hover:text-text-primary"
        >
          <X size={15} />
        </button>
      )}
    </div>
  )
}

function Chip({
  active,
  onClick,
  children,
}: {
  active: boolean
  onClick: () => void
  children: React.ReactNode
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-pressed={active}
      className={cn(
        'whitespace-nowrap rounded-lg px-3 py-2 text-[13px] transition-colors',
        active ? 'bg-card font-semibold text-text-primary shadow-[0_1px_3px_rgba(13,26,26,0.12)]' : 'font-medium text-text-secondary hover:text-text-primary',
      )}
    >
      {children}
    </button>
  )
}
