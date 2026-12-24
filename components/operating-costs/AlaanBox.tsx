'use client'

import { useState, useTransition } from 'react'
import { useRouter } from 'next/navigation'
import { cn } from '@/lib/utils'
import { saveAlaanHalf } from '@/app/(app)/operating-costs/actions'
import { BTN_PRIMARY, BTN_SECONDARY } from '@/components/business/PageHeader'
import { ALAAN_FIELDS, alaanOpen, type AlaanField, type AlaanPerson } from '@/lib/alaan-types'
import { daysLate, dueDay, viewShort, type HalfLine } from '@/lib/marketing-halves'

const OFFLINE = { ok: false, error: 'Could not reach the server. Try again.' }
/** "Wed 16 Dec" */
const dayText = (d: string) =>
  new Intl.DateTimeFormat('en-GB', { weekday: 'short', day: 'numeric', month: 'short', timeZone: 'UTC' }).format(new Date(`${d}T00:00:00Z`)).replace(',', '')

/**
 * One half month's Alaan spend, typed per inspector from the Alaan statement
 * (054): on Operating costs for the CEO, and from the To do lists. `fields`
 * narrows it to what a task asks for (fuel only, or Salik and parking).
 */
export function AlaanBox({
  ym,
  line,
  people,
  today,
  locked,
  fields = ALAAN_FIELDS.map((f) => f.key),
  title = 'Alaan spend',
  sub = 'Fuel, Salik and parking from the Alaan statement, for each inspector.',
  className,
}: {
  /** YYYY-MM */
  ym: string
  line: HalfLine
  people: AlaanPerson[]
  today: string
  /** "<Month> is finalized — …": nothing can be typed. */
  locked?: string | null
  fields?: AlaanField[]
  title?: string
  sub?: string
  className?: string
}) {
  return (
    <section className={cn('overflow-hidden rounded-card-lg border border-border bg-card', className)}>
      <div className="px-4 py-3.5">
        <h3 className="text-[15px] font-semibold text-text-primary">
          {title} · {viewShort(ym, line === 'ads_1' ? 'mid' : 'h2')}
        </h3>
        <p className="text-[12.5px] text-text-secondary">{sub}</p>
      </div>
      <ul className="divide-y divide-border border-t border-border">
        {people.length === 0 && <li className="px-4 py-8 text-center text-[13px] text-text-secondary">No active inspectors yet.</li>}
        {people.map((p) => (
          <PersonRow key={`${ym}:${line}:${p.id}`} ym={ym} line={line} person={p} today={today} locked={!!locked} fields={fields} />
        ))}
      </ul>
      {locked && <p className="border-t border-border px-4 py-3 text-[12.5px] text-text-secondary">{locked}</p>}
    </section>
  )
}

const asText = (v: number | null) => (v === null ? '' : String(v))

function PersonRow({ ym, line, person, today, locked, fields }: { ym: string; line: HalfLine; person: AlaanPerson; today: string; locked: boolean; fields: AlaanField[] }) {
  const router = useRouter()
  // Only what's been typed since the last save; the rest follows the saved figures.
  const [drafts, setDrafts] = useState<Partial<Record<AlaanField, string>>>({})
  const [error, setError] = useState<string | null>(null)
  const [pending, start] = useTransition()
  const value = (k: AlaanField) => drafts[k] ?? asText(person[k])
  const name = person.name.trim().split(/\s+/)[0]
  const entered = fields.every((k) => person[k] !== null)
  const same = fields.every((k) => value(k) === asText(person[k]))
  const due = dueDay(ym, line)
  const open = alaanOpen(ym, line, today)
  const late = daysLate(due, today)
  const off = locked || !open
  const many = fields.length > 1

  const save = () => {
    if (off || pending || same) return
    const values: Partial<Record<AlaanField, number | null>> = {}
    for (const k of fields) {
      const t = value(k).trim()
      const n = t === '' ? null : Number(t)
      if (n !== null && (!Number.isFinite(n) || n < 0)) return setError('Enter the amounts in AED.')
      values[k] = n
    }
    start(async () => {
      setError(null)
      const r = await saveAlaanHalf(person.id, ym, line, values).catch(() => OFFLINE)
      if (!r.ok) return setError(r.error ?? 'Could not save. Try again.')
      setDrafts({})
      router.refresh()
    })
  }

  return (
    <li className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2 px-4 py-3">
      <div className="min-w-0">
        <p className="text-[14px] font-semibold text-text-primary" title={person.name}>
          {name}
        </p>
        <p className="text-[12.5px]">
          {error ? (
            <span role="alert" className="font-medium text-fail">
              {error}
            </span>
          ) : entered ? (
            <span className="text-text-secondary">Entered</span>
          ) : !open ? (
            <span className="text-text-secondary">Opens {dayText(due)}</span>
          ) : late > 0 ? (
            <span className="font-semibold text-fail">
              {late} day{late === 1 ? '' : 's'} overdue
            </span>
          ) : (
            <span className="text-text-secondary">Due {dayText(due)}</span>
          )}
        </p>
      </div>
      <div className="flex w-full flex-wrap items-center gap-2 sm:w-auto">
        {ALAAN_FIELDS.filter((f) => fields.includes(f.key)).map((f) => (
          <label
            key={f.key}
            className={cn('flex h-10 items-center gap-2 rounded-xl border border-border bg-card px-3 transition-colors focus-within:border-chart-1 sm:w-[150px]', many ? 'w-[calc(50%-0.25rem)]' : 'w-[150px]')}
          >
            <span className="shrink-0 text-[12px] font-semibold text-text-secondary">{many ? f.label : 'AED'}</span>
            <input
              value={value(f.key)}
              onChange={(e) => setDrafts({ ...drafts, [f.key]: e.target.value.replace(/[^\d.]/g, '').replace(/(\..*)\./g, '$1') })}
              onKeyDown={(e) => e.key === 'Enter' && save()}
              disabled={off}
              inputMode="decimal"
              placeholder="0"
              aria-label={`${f.label} for ${name}, in AED`}
              className="w-full min-w-0 bg-transparent text-right text-[15px] font-semibold tabular-nums text-text-primary outline-none placeholder:text-text-muted disabled:opacity-60"
            />
          </label>
        ))}
        <button type="button" onClick={save} disabled={off || pending} className={cn(entered && same ? BTN_SECONDARY : BTN_PRIMARY, 'h-10 w-full shrink-0 justify-center py-0 text-[13px] disabled:opacity-50 sm:w-24')}>
          {pending ? 'Saving…' : entered && same ? 'Saved ✓' : 'Save'}
        </button>
      </div>
    </li>
  )
}
