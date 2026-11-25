'use client'

import { useEffect, useRef, useState } from 'react'
import { ArrowLeftRight } from 'lucide-react'
import { REPORT_OPTIONS } from '@/lib/report-templates'
import { createReport } from '@/app/(app)/reports/actions'
import { Spinner } from '@/components/ui/Spinner'

/**
 * A trainee's "Choose a package" (v591: trainees use the normal builder). No
 * payment question — a trainee report is internal practice, never a job or
 * revenue — and no Alpha (the brand only changes the customer's document).
 * The report is created as a trainee report and compared with the customer
 * report of the same car on Reports ▸ ↔ Compare.
 */
export function TraineePackagePicker() {
  const [pending, setPending] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  // One idempotency key per package while the page is shown (as PackageSelector):
  // a retry after a lost reply reopens the same report instead of a second one.
  const keys = useRef<Record<string, string>>({})
  useEffect(() => {
    const store = keys
    return () => {
      store.current = {}
    }
  }, [])
  const keyFor = (k: string) =>
    (keys.current[k] ??=
      typeof crypto !== 'undefined' && 'randomUUID' in crypto ? crypto.randomUUID() : `${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}-${Math.random().toString(36).slice(2)}`)

  async function start(key: string) {
    const option = REPORT_OPTIONS.find((o) => o.key === key)
    if (!option || pending) return
    setPending(key)
    setError(null)
    try {
      const r = await createReport(option.packageType, 'crescent', undefined, keyFor(key))
      // Success redirects to the editor; anything returned is an error to show.
      if (r?.error) {
        setError(r.error)
        setPending(null)
      }
    } catch {
      setError('Could not start the report — check your connection and try again.')
      setPending(null)
    }
  }

  return (
    <div className="space-y-4">
      <p className="flex items-start gap-2 text-[13.5px] leading-relaxed text-text-secondary">
        <ArrowLeftRight size={15} className="mt-0.5 shrink-0 text-accent" aria-hidden />
        <span>
          This is a <span className="font-semibold text-text-primary">trainee report</span>. Enter the car’s VIN and plate — it’s compared with the customer report of the
          same car.
        </span>
      </p>
      {error && (
        <p className="rounded-card border border-fail/30 bg-fail-muted px-4 py-3 text-[13px] font-medium text-fail" role="alert">
          {error}
        </p>
      )}
      <div className="grid gap-4 sm:grid-cols-2">
        {REPORT_OPTIONS.filter((o) => o.brand === 'crescent').map((o) => (
          <div key={o.key} className="flex flex-col rounded-card-lg border border-border bg-card p-5">
            <h3 className="text-xl font-semibold tracking-tight text-text-primary">{o.name}</h3>
            <p className="mt-0.5 text-sm font-medium text-text-secondary">{o.pointLabel}</p>
            <p className="mt-2 flex-1 text-sm text-text-secondary">{o.description}</p>
            <button type="button" onClick={() => start(o.key)} disabled={pending !== null} className="btn-primary mt-5 w-full">
              {pending === o.key ? <Spinner /> : `Start ${o.name} report`}
            </button>
          </div>
        ))}
      </div>
    </div>
  )
}
