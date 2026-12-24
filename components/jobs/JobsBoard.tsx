'use client'

import { Fragment, useCallback, useMemo, useState } from 'react'
import { cn } from '@/lib/utils'
import { isB2B } from '@/lib/b2b-accounts'
import { JOB_SOURCES, type JobRow, type JobSource } from '@/lib/jobs-types'
import { JobDays, aedText, byDay } from './JobDays'
import { JobDialog } from './JobDialog'

type SourceFilter = 'all' | 'b2b' | JobSource
const inSource = (j: JobRow, s: SourceFilter) => s === 'all' || (s === 'b2b' ? isB2B(j.source) : j.source === s)
const inspectorKey = (j: JobRow) => j.inspectorId ?? 'none'
const live = (jobs: JobRow[]) => jobs.filter((j) => j.status !== 'cancelled')

function Pill({ on, onClick, count, dot, children }: { on: boolean; onClick: () => void; count: number; dot?: string; children: React.ReactNode }) {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-pressed={on}
      className={cn(
        'inline-flex min-h-9 shrink-0 items-center gap-1.5 rounded-full border px-3.5 text-[13px] font-semibold transition-colors',
        on ? 'border-accent/50 bg-accent/10 text-text-primary' : 'border-border bg-card text-text-secondary hover:bg-subtle hover:text-text-primary',
      )}
    >
      {dot && <span className="h-2 w-2 rounded-full" style={{ background: dot }} />}
      {children}
      <span className="rounded-full bg-subtle px-1.5 py-px text-[11.5px] tabular-nums text-text-muted">{count}</span>
    </button>
  )
}

function FilterRow({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="flex items-start gap-3" role="group" aria-label={label}>
      <p className="flex min-h-9 w-[68px] shrink-0 items-center text-[11.5px] font-bold uppercase tracking-[0.06em] text-text-muted">{label}</p>
      <div className="-mr-4 flex min-w-0 flex-1 gap-1.5 overflow-x-auto pr-4 [scrollbar-width:none] sm:mr-0 sm:flex-wrap sm:overflow-visible sm:pr-0 [&::-webkit-scrollbar]:hidden">
        {children}
      </div>
    </div>
  )
}

/** Business → Jobs: the filters, the totals row and the day-by-day list, all following each other. */
export function JobsBoard({ jobs, today }: { jobs: JobRow[]; today: string }) {
  const [inspector, setInspector] = useState('all')
  const [source, setSource] = useState<SourceFilter>('all')
  const [open, setOpen] = useState<JobRow | null>(null)
  const close = useCallback(() => setOpen(null), [])

  const inspectors = useMemo(() => {
    const seen = new Map<string, { name: string; n: number }>()
    for (const j of live(jobs)) seen.set(inspectorKey(j), { name: j.inspector, n: (seen.get(inspectorKey(j))?.n ?? 0) + 1 })
    return [...seen].sort((a, b) => Number(a[0] === 'none') - Number(b[0] === 'none') || b[1].n - a[1].n || a[1].name.localeCompare(b[1].name))
  }, [jobs])
  // Another period may not have the picked inspector: then nobody is picked.
  const who = inspectors.some(([id]) => id === inspector) ? inspector : 'all'

  const mine = (j: JobRow) => who === 'all' || inspectorKey(j) === who
  const byInspector = live(jobs.filter(mine))
  const bySource = live(jobs.filter((j) => inSource(j, source)))
  const shown = jobs.filter((j) => mine(j) && inSource(j, source))
  const counted = live(shown)
  const sum = (f: (j: JobRow) => number) => counted.reduce((a, j) => a + f(j), 0)
  const revenue = sum((j) => j.price ?? 0)
  const net = sum((j) => j.net ?? 0)
  const cancelled = shown.length - counted.length
  const filtered = who !== 'all' || source !== 'all'
  const reset = () => {
    setInspector('all')
    setSource('all')
  }

  const totals: [string, string, string][] = [
    ['Jobs', String(counted.length), cancelled ? `${cancelled} cancelled` : ''],
    ['Revenue', aedText(revenue), ''],
    ['Commission', aedText(sum((j) => j.commission ?? 0)), ''],
    ['Fuel', aedText(sum((j) => j.fuel)), `${Math.round(sum((j) => j.km)).toLocaleString('en-US')} km`],
    ['Net profit', aedText(Math.round(net)), revenue ? `${Math.round((net / revenue) * 100)}% of revenue` : ''],
  ]

  return (
    <>
      <section className="space-y-3 rounded-card-lg border border-border bg-card px-4 py-3.5" aria-label="Filters">
        <FilterRow label="Inspector">
          <Pill on={who === 'all'} onClick={() => setInspector('all')} count={bySource.length}>
            All
          </Pill>
          {inspectors.map(([id, { name }]) => (
            <Pill key={id} on={who === id} onClick={() => setInspector(id)} count={bySource.filter((j) => inspectorKey(j) === id).length}>
              {name}
            </Pill>
          ))}
        </FilterRow>
        <FilterRow label="Source">
          <Pill on={source === 'all'} onClick={() => setSource('all')} count={byInspector.length}>
            All
          </Pill>
          {JOB_SOURCES.map((s) => (
            <Fragment key={s.key}>
              {s.key === 'alpha' && (
                <Pill on={source === 'b2b'} onClick={() => setSource('b2b')} dot="rgb(var(--chart-2))" count={byInspector.filter((j) => isB2B(j.source)).length}>
                  All B2B
                </Pill>
              )}
              <Pill on={source === s.key} onClick={() => setSource(s.key)} dot={s.dot} count={byInspector.filter((j) => j.source === s.key).length}>
                {s.label}
              </Pill>
            </Fragment>
          ))}
        </FilterRow>
      </section>

      <div className="grid grid-cols-2 gap-px overflow-hidden rounded-card-lg border border-border bg-border sm:grid-cols-5">
        {totals.map(([label, value, note], i) => (
          <div key={label} className={cn('bg-card px-4 py-3', i === 0 && 'max-sm:col-span-2')}>
            <p className="text-[12px] font-medium text-text-secondary">{label}</p>
            <p
              className={cn(
                'mt-0.5 whitespace-nowrap text-[20px] font-semibold leading-tight tabular-nums',
                label === 'Net profit' ? (Math.round(net) < 0 ? 'text-fail' : 'text-pass') : 'text-text-primary',
              )}
            >
              {value}
            </p>
            <p className="min-h-[17px] text-[11.5px] text-text-muted">{note}</p>
          </div>
        ))}
      </div>

      {filtered && (
        <div className="px-1 text-right">
          <button type="button" onClick={reset} className="text-[12.5px] font-semibold text-text-secondary underline-offset-2 hover:underline">
            Reset filters
          </button>
        </div>
      )}

      {shown.length === 0 ? (
        <section className="rounded-card-lg border border-border bg-card px-5 py-10 text-center">
          <p className="text-[14px] font-semibold text-text-primary">{filtered ? 'No jobs match these filters' : 'No jobs in this period'}</p>
          {filtered && (
            <button type="button" onClick={reset} className="mt-2 text-[13px] font-semibold text-text-secondary underline underline-offset-2">
              Reset filters
            </button>
          )}
        </section>
      ) : (
        <JobDays days={byDay(shown)} today={today} onOpen={setOpen} />
      )}

      {open && <JobDialog job={open} onClose={close} />}
    </>
  )
}
