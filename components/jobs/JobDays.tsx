'use client'

import { cn } from '@/lib/utils'
import type { JobRow } from '@/lib/jobs-types'
import { STATUS, dayText, sourceOf, timeText } from './JobDialog'

const COLS = 'sm:grid-cols-[78px_minmax(0,1.3fr)_minmax(0,1fr)_minmax(0,1.15fr)_84px_92px_58px_72px_84px]'
const PHONE_COLS = 'grid-cols-[64px_minmax(0,1fr)_auto]'

const whole = new Intl.NumberFormat('en-US', { maximumFractionDigits: 0 })
const cents = new Intl.NumberFormat('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })
export const aedText = (n: number) => `${n < 0 ? '− ' : ''}AED ${whole.format(Math.abs(n))}`
const netText = (n: number) => `${Math.round(n) < 0 ? '− ' : ''}${whole.format(Math.abs(n))}`

const shift = (d: string, n: number) => {
  const x = new Date(`${d}T00:00:00Z`)
  x.setUTCDate(x.getUTCDate() + n)
  return x.toISOString().slice(0, 10)
}
/** "Today · Thu 24 Dec". */
export const dayTitle = (d: string, today: string) =>
  `${d === today ? 'Today · ' : d === shift(today, 1) ? 'Tomorrow · ' : d === shift(today, -1) ? 'Yesterday · ' : ''}${dayText(d)}`

/** Jobs grouped by day, keeping their order (newest day first). */
export function byDay(jobs: JobRow[]): [string, JobRow[]][] {
  const out = new Map<string, JobRow[]>()
  for (const j of jobs) out.set(j.date, [...(out.get(j.date) ?? []), j])
  return [...out]
}

/** Every job day by day, each row opening its breakdown (Business → Jobs). */
export function JobDays({ days, today, onOpen }: { days: [string, JobRow[]][]; today: string; onOpen: (j: JobRow) => void }) {
  return (
    <>
      {days.map(([date, jobs]) => {
        const live = jobs.filter((j) => j.status !== 'cancelled')
        return (
          // Long periods: days off screen aren't laid out until they're near.
          <section key={date} className="overflow-hidden rounded-card-lg border border-border bg-card [contain-intrinsic-size:auto_320px] [content-visibility:auto]">
            <header className="flex items-baseline justify-between gap-3 border-b border-border bg-subtle/60 px-4 py-2">
              <h2 className="text-[13px] font-semibold text-text-primary">{dayTitle(date, today)}</h2>
              <p className="text-[12px] tabular-nums text-text-secondary">
                {live.length} job{live.length === 1 ? '' : 's'} · {aedText(live.reduce((a, j) => a + (j.price ?? 0), 0))} · net{' '}
                <b className="font-semibold text-text-primary">{aedText(Math.round(live.reduce((a, j) => a + (j.net ?? 0), 0)))}</b>
              </p>
            </header>
            <div className={cn('hidden items-center gap-x-3 border-b border-border px-4 py-1.5 text-[10.5px] font-bold uppercase tracking-[0.06em] text-text-muted sm:grid', COLS)}>
              <span>Time</span>
              <span>Customer</span>
              <span>Area · inspector</span>
              <span>Source</span>
              <span className="text-right">Price</span>
              <span className="text-right">Commission</span>
              <span className="text-right">Km</span>
              <span className="text-right">Fuel</span>
              <span className="text-right">Net profit</span>
            </div>
            <ul className="divide-y divide-border">
              {jobs.map((j) => (
                <li key={j.id}>
                  <Row j={j} onOpen={onOpen} />
                </li>
              ))}
            </ul>
          </section>
        )
      })}
    </>
  )
}

function Row({ j, onOpen }: { j: JobRow; onOpen: (j: JobRow) => void }) {
  const source = sourceOf(j)
  const [status, tone] = STATUS[j.status]
  const on = j.status !== 'cancelled'
  const none = <span className="text-text-muted">–</span>
  const net = j.net ?? 0
  const netTone = Math.round(net) < 0 ? 'text-fail' : 'text-pass'
  const small = 'hidden text-right text-[13px] tabular-nums text-text-secondary sm:block'
  return (
    <button
      type="button"
      onClick={() => onOpen(j)}
      className={cn(
        'grid w-full items-start gap-x-3 gap-y-1.5 px-4 py-3 text-left transition hover:bg-subtle/60 focus-visible:bg-subtle/60 focus-visible:outline-none sm:items-center',
        PHONE_COLS,
        COLS,
        !on && 'opacity-60',
      )}
    >
      <div>
        <p className="whitespace-nowrap text-[13px] font-semibold tabular-nums text-text-primary">{timeText(j.min)}</p>
        <span className={cn('mt-1 inline-flex rounded-full px-1.5 py-px text-[10.5px] font-semibold', tone)}>{status}</span>
      </div>
      <div className="min-w-0">
        <p className={cn('truncate text-[14px] font-semibold text-text-primary', !on && 'line-through')}>{j.customer}</p>
        <p className="truncate text-[12.5px] text-text-secondary">{j.car}</p>
        <p className="mt-0.5 truncate text-[12px] text-text-muted sm:hidden">
          {j.area} · {j.inspector}
        </p>
      </div>
      <p className="hidden truncate text-[13px] text-text-secondary sm:block">
        {j.area}
        <span className="block truncate text-[12px] text-text-muted">{j.inspector}</span>
      </p>
      <div className="col-start-2 col-end-4 flex flex-wrap items-center gap-1.5 sm:col-auto sm:row-auto">
        <span className="inline-flex items-center gap-1.5 rounded-full bg-subtle px-2 py-0.5 text-[11.5px] font-semibold text-text-secondary">
          <span className="h-1.5 w-1.5 rounded-full" style={{ background: source.dot }} />
          {source.label}
        </span>
        <span className="text-[11.5px] text-text-muted">{j.pkg}</span>
      </div>
      <div className="text-right max-sm:col-start-3 max-sm:row-start-1 sm:contents">
        <p className="text-[14px] font-semibold tabular-nums text-text-primary sm:text-right">
          {j.price === null ? none : aedText(j.price)}
          <span className="block text-[11px] font-normal text-text-muted sm:hidden">{on ? j.pay : 'Not charged'}</span>
        </p>
      </div>
      <p className={small}>{on ? `− ${whole.format(j.commission ?? 0)}` : none}</p>
      <p className={small}>{on ? j.km : none}</p>
      <p className={small}>{on ? `− ${cents.format(j.fuel)}` : none}</p>
      <p className={cn('hidden text-right text-[14px] font-semibold tabular-nums sm:block', netTone)}>{on ? netText(net) : none}</p>
      {on ? (
        <div className="col-span-3 mt-1 grid grid-cols-4 gap-px overflow-hidden rounded-xl border border-border bg-border sm:hidden">
          {[
            ['Commission', `− ${whole.format(j.commission ?? 0)}`],
            ['Km', String(j.km)],
            ['Fuel', `− ${whole.format(j.fuel)}`],
            ['Net profit', netText(net)],
          ].map(([label, value]) => (
            <div key={label} className="bg-card px-2 py-1.5">
              <p className="whitespace-nowrap text-[10px] font-semibold uppercase tracking-[0.04em] text-text-muted">{label}</p>
              <p className={cn('text-[13px] font-semibold tabular-nums', label === 'Net profit' ? netTone : 'text-text-primary')}>{value}</p>
            </div>
          ))}
        </div>
      ) : (
        <p className="col-span-3 text-[12px] text-text-muted sm:hidden">Cancelled: nothing charged</p>
      )}
    </button>
  )
}
