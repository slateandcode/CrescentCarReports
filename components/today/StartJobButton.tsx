'use client'

import Link from 'next/link'
import { CheckCircle2, FilePlus2, FileText, Loader2 } from 'lucide-react'
import { cn } from '@/lib/utils'
import { useStartJob, type StartJobInfo } from './useStartJob'

/** The report button of one job outside My Jobs (its booking, New report): see useStartJob. */
export function StartJobButton({ job, today, size = 'md' }: { job: StartJobInfo; today: string; size?: 'md' | 'lg' }) {
  const start = useStartJob(job, today)
  const big = size === 'lg'
  const look = cn(start.done ? 'btn-secondary' : 'btn-primary', 'whitespace-nowrap px-4', big && 'w-full justify-center px-6 sm:w-auto')
  const Icon = start.pending ? Loader2 : start.disabled ? CheckCircle2 : job.reportId ? FileText : FilePlus2
  const inner = (
    <>
      <Icon size={17} className={start.pending ? 'animate-spin' : undefined} />
      {start.label}
    </>
  )
  return (
    <div className={cn('flex flex-col gap-1', big ? 'items-stretch sm:items-start' : 'items-end')}>
      {start.href ? (
        <Link href={start.href} className={look}>
          {inner}
        </Link>
      ) : (
        <button type="button" onClick={start.press} disabled={start.pending || start.disabled} className={cn(look, start.disabled && 'cursor-not-allowed opacity-70')}>
          {inner}
        </button>
      )}
      {start.error && <p className="text-xs text-fail">{start.error}</p>}
      {start.dialog}
    </div>
  )
}
