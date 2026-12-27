'use client'

import { useState } from 'react'
import { PackageSelector } from '@/components/reports/PackageSelector'
import { StartJobButton } from '@/components/today/StartJobButton'
import type { StartJobInfo } from '@/components/today/useStartJob'

/**
 * Asked before "Choose a package" when the inspector still has booked jobs to
 * start today. Starting from the booking keeps its price, payment and customer
 * (cash gate included); picking a package instead would add a second job for the
 * same car and count its money twice. A real walk-in is one tap away.
 */
export function BookedJobsFirst({ jobs, today }: { jobs: (StartJobInfo & { time: string; customer: string; car: string })[]; today: string }) {
  const [walkIn, setWalkIn] = useState(false)

  if (walkIn) {
    return (
      <div className="space-y-4">
        <button type="button" onClick={() => setWalkIn(false)} className="inline-flex min-h-[44px] items-center text-[13.5px] font-semibold text-text-primary underline underline-offset-4">
          Back to today’s booked jobs ({jobs.length})
        </button>
        <PackageSelector />
      </div>
    )
  }

  return (
    <section className="max-w-2xl overflow-hidden rounded-card-lg border border-border bg-card" aria-labelledby="booked-first">
      <header className="px-4 pb-4 pt-5 sm:px-5">
        <h2 id="booked-first" className="text-lg font-semibold text-text-primary">
          {jobs.length === 1 ? 'Is it this booked job?' : 'Is it one of these booked jobs?'}
        </h2>
        <p className="mt-1 text-[13.5px] leading-relaxed text-text-secondary">Start it here, so the customer and payment come with it.</p>
      </header>
      <ul className="divide-y divide-border border-t border-border">
        {jobs.map((j) => (
          <li key={j.id} className="flex flex-col gap-3 px-4 py-4 sm:flex-row sm:items-center sm:gap-5 sm:px-5">
            <div className="min-w-0 flex-1">
              <p className="text-[15px] font-semibold text-text-primary">{j.car}</p>
              <p className="mt-0.5 text-[13px] text-text-secondary">
                <span className="font-semibold tabular-nums text-text-primary">{j.time}</span> · {j.customer} · <span className="tabular-nums">{j.id}</span>
              </p>
            </div>
            <StartJobButton job={j} today={today} size="lg" />
          </li>
        ))}
      </ul>
      <div className="border-t border-border px-4 py-4 sm:px-5">
        <button type="button" onClick={() => setWalkIn(true)} className="btn-secondary w-full justify-center sm:w-auto">
          No, it’s a walk-in
        </button>
      </div>
    </section>
  )
}
