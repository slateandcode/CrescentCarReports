'use client'

import { useState, useTransition } from 'react'
import { useRouter } from 'next/navigation'
import { Check, Loader2 } from 'lucide-react'
import { WEEKDAYS } from '@/lib/booking-types'
import { setInspectorDayOff } from './actions'

/** Weekly day off for Bookings dispatch. `current` undefined = migration 028 not applied. */
export function DayOffSelect({ memberId, current }: { memberId: string; current: number | null | undefined }) {
  const router = useRouter()
  const [value, setValue] = useState(current == null ? '' : String(current))
  const [pending, start] = useTransition()
  const [error, setError] = useState<string | null>(null)
  const [saved, setSaved] = useState(false)
  const unavailable = current === undefined

  const change = (v: string) => {
    const prev = value
    setValue(v)
    setError(null)
    setSaved(false)
    start(async () => {
      const r = await setInspectorDayOff(memberId, v === '' ? null : Number(v)).catch(() => ({ ok: false as const, error: 'Could not reach the server. Try again.' }))
      if (!r.ok) {
        setValue(prev)
        setError(r.error ?? 'Could not save.')
        return
      }
      setSaved(true)
      router.refresh()
    })
  }

  return (
    <div>
      <div className="flex items-center gap-2">
        <select
          value={value}
          onChange={(e) => change(e.target.value)}
          disabled={pending || unavailable}
          aria-label="Weekly day off"
          className="input-base max-w-[220px]"
        >
          <option value="">No fixed day off</option>
          {WEEKDAYS.map((d, i) => (
            <option key={d} value={i}>
              {d}
            </option>
          ))}
        </select>
        {pending && <Loader2 size={15} className="animate-spin text-text-muted" />}
        {saved && !pending && (
          <span className="inline-flex items-center gap-1 text-xs text-pass">
            <Check size={12} /> Saved
          </span>
        )}
      </div>
      {unavailable && <p className="mt-2 text-xs text-text-secondary">Needs migration 028 (inspector day off) to be applied.</p>}
      {error && <p className="mt-2 text-xs text-fail">{error}</p>}
    </div>
  )
}
