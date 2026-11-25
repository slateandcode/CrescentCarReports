'use client'

import { useTransition } from 'react'
import Link from 'next/link'
import { useRouter } from 'next/navigation'
import { ChevronLeft, ChevronRight, Loader2 } from 'lucide-react'
import { DatePicker, shiftDay } from '@/components/ui/DatePicker'

const STEP = 'flex h-[42px] w-11 shrink-0 items-center justify-center rounded-input border border-border bg-card text-text-secondary transition-colors hover:bg-subtle hover:text-text-primary'

/**
 * My Jobs: pick any day (client mockup v388 date control) — previous / next
 * day and a calendar, each opening that day's timeline and jobs (?date=). With
 * no day picked the page shows everything upcoming and the control sits on
 * today; "Upcoming" goes back to that list. `keep` carries other params
 * (preview's ?as=inspector).
 */
export function MyJobsDate({ value, picked, keep = '' }: { value: string; picked: boolean; keep?: string }) {
  const router = useRouter()
  const [pending, start] = useTransition()
  const href = (d: string | null) => {
    const q = new URLSearchParams(keep)
    if (d) q.set('date', d)
    else q.delete('date')
    const s = q.toString()
    return s ? `/my-jobs?${s}` : '/my-jobs'
  }
  return (
    <div className="flex w-full flex-wrap items-center gap-2 sm:w-auto">
      <div className="flex min-w-0 flex-1 items-center gap-1.5 sm:flex-none">
        <Link href={href(shiftDay(value, -1))} className={STEP} aria-label="Previous day" scroll={false}>
          <ChevronLeft size={17} />
        </Link>
        <DatePicker
          value={value}
          label="Show jobs on"
          className="min-w-0 flex-1 sm:w-[176px] sm:flex-none"
          onChange={(d) => start(() => router.push(href(d), { scroll: false }))}
        />
        <Link href={href(shiftDay(value, 1))} className={STEP} aria-label="Next day" scroll={false}>
          <ChevronRight size={17} />
        </Link>
      </div>
      {pending && <Loader2 size={16} className="animate-spin text-text-secondary" aria-label="Loading" />}
      {picked && (
        <Link href={href(null)} className="btn-secondary h-[42px] min-h-0 px-4 text-[13px]">
          Upcoming
        </Link>
      )}
    </div>
  )
}
