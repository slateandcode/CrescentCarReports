import Link from 'next/link'
import { ArrowDown, Lock } from 'lucide-react'
import { cn } from '@/lib/utils'
import type { PayCar } from '@/lib/payroll'
import { BTN_SECONDARY } from '@/components/business/PageHeader'
import { aed, aed0, carDay } from '@/components/payroll/parts'
import { customerOf } from '@/components/payroll/PayslipDoc'

/** The four figures at the top of My pay. `partial`: the month is still running. `recovered`: fuel taken off (month end only). */
export function PayTiles({ base, jobs, commission, total, partial, recovered }: { base: number; jobs: number; commission: number; total: number; partial: boolean; recovered: number }) {
  const tiles = [
    { k: 'Base pay', v: aed0(base), s: 'Monthly, fixed' },
    { k: 'Jobs done', v: String(jobs), s: partial ? 'So far this month' : 'This month' },
    { k: 'Commission', v: aed0(commission), s: partial ? 'So far, on jobs you led' : 'On jobs you led' },
    { k: 'Total pay', v: aed0(total), s: recovered ? `Base + commission − ${aed0(recovered)} fuel` : partial ? 'So far: base + commission' : 'Base + commission', strong: true },
  ]
  return (
    <section className="grid grid-cols-2 gap-px overflow-hidden rounded-card-lg border border-border bg-border lg:grid-cols-4">
      {tiles.map((t) => (
        <div key={t.k} className={cn('px-5 py-5 sm:px-[22px]', t.strong ? 'bg-accent-muted' : 'bg-card')}>
          <p className="text-[13px] font-medium text-text-secondary">{t.k}</p>
          <p className="mt-1.5 whitespace-nowrap text-[28px] font-semibold leading-none tracking-tight text-text-primary tabular-nums sm:text-[34px]">{t.v}</p>
          <p className="mt-2 text-[12.5px] text-text-secondary">{t.s}</p>
        </div>
      ))}
    </section>
  )
}

/** Every job of the month, newest first, with what each earned (a shadow job earns nothing). */
export function JobsDone({ cars, monthLabel }: { cars: PayCar[]; monthLabel: string }) {
  const rows = [...cars].sort((a, b) => b.date.localeCompare(a.date))
  const commission = Math.round(rows.reduce((a, c) => a + (c.commission ?? 0), 0) * 100) / 100
  return (
    <section className="overflow-hidden rounded-card-lg border border-border bg-card">
      <div className="flex flex-wrap items-baseline justify-between gap-2 px-5 py-4 sm:px-[22px]">
        <p className="text-[15px] font-semibold text-text-primary">Jobs done · {rows.length}</p>
        <p className="text-[12.5px] text-text-secondary">{monthLabel}</p>
      </div>
      {rows.length ? (
        <ul className="divide-y divide-border border-t border-border">
          {rows.map((c) => (
            <li key={c.reportId} className="flex items-start justify-between gap-4 px-5 py-3.5 sm:px-[22px]">
              <div className="min-w-0">
                <p className="text-[14px] font-semibold text-text-primary">{c.car}</p>
                <p className="mt-0.5 text-[12.5px] text-text-secondary">{[carDay(c.date), customerOf(c), c.area?.trim()].filter(Boolean).join(' · ')}</p>
              </div>
              <p className={cn('shrink-0 whitespace-nowrap text-[14px] font-semibold tabular-nums', c.commission === null ? 'text-text-muted' : 'text-text-primary')}>
                {c.commission === null ? 'No commission' : `+ ${aed(c.commission)}`}
              </p>
            </li>
          ))}
        </ul>
      ) : (
        <p className="border-t border-border px-5 py-8 text-center text-[13.5px] text-text-secondary sm:px-[22px]">No jobs yet this month.</p>
      )}
      <div className="flex items-center justify-between gap-4 border-t border-border bg-subtle px-5 py-3.5 sm:px-[22px]">
        <p className="text-[13px] font-semibold text-text-primary">Commission earned</p>
        <p className="text-[14px] font-bold tabular-nums text-text-primary">{aed(commission)}</p>
      </div>
    </section>
  )
}

/** The payslip card: blurred and locked until the last day of the month (the payslip page enforces it too). */
export function PayslipCard({ monthLabel, href, locked, readyOn }: { monthLabel: string; href: string; locked: boolean; readyOn: string }) {
  const button = (
    <>
      <ArrowDown size={16} strokeWidth={2.25} /> Download payslip
    </>
  )
  return (
    <section className="relative overflow-hidden rounded-card-lg border border-border bg-card">
      <div className={locked ? 'pointer-events-none select-none blur-[7px]' : ''} aria-hidden={locked}>
        <div className="flex flex-wrap items-center justify-between gap-3 px-5 py-5 sm:px-[22px]">
          <div>
            <p className="text-[15px] font-semibold text-text-primary">Payslip · {monthLabel}</p>
            <p className="mt-1 text-[12.5px] text-text-secondary">Your full pay for the month, as a PDF.</p>
          </div>
          {locked ? (
            <span className={BTN_SECONDARY}>{button}</span>
          ) : (
            <Link href={href} className={BTN_SECONDARY}>
              {button}
            </Link>
          )}
        </div>
        <div className="space-y-2 border-t border-border px-5 py-4 sm:px-[22px]">
          <div className="h-3 rounded bg-border" style={{ width: '72%' }} />
          <div className="h-3 rounded bg-border" style={{ width: '54%' }} />
          <div className="h-3 rounded bg-border" style={{ width: '64%' }} />
        </div>
      </div>
      {locked && (
        <div className="absolute inset-0 flex flex-col items-center justify-center gap-1 px-4 text-center">
          <span className="flex h-9 w-9 items-center justify-center rounded-full bg-card text-text-primary shadow-sm ring-1 ring-border">
            <Lock size={16} strokeWidth={2.25} />
          </span>
          <p className="text-[14px] font-semibold text-text-primary">Payslip ready on {readyOn}</p>
          <p className="text-[12.5px] text-text-secondary">You can download it at the end of the month.</p>
        </div>
      )}
    </section>
  )
}
