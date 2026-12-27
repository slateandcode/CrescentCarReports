'use client'

import { useState, useTransition } from 'react'
import { useRouter } from 'next/navigation'
import { Plus, SlidersHorizontal } from 'lucide-react'
import { logOilChange, saveOilPlan } from '@/app/(app)/operating-costs/actions'
import { BTN_SECONDARY, BTN_TEAL } from '@/components/business/PageHeader'
import { Card, CardTitle, aed } from '@/components/marketing/ui'
import { DatePicker } from '@/components/ui/DatePicker'
import { oilPlanError, type OilCar, type OilPlan } from '@/lib/oil-types'
import { cn } from '@/lib/utils'

const OFFLINE = { ok: false, error: 'Could not reach the server. Try again.' }
const whole = new Intl.NumberFormat('en-AE', { maximumFractionDigits: 0 })
const km = (n: number) => `${whole.format(n)} km`
const DAY_MS = 86_400_000
const DAYS_PER_MONTH = 30.44
/** "Mon 2 Mar 2027" */
const dayText = (d: string) => new Date(`${d}T12:00:00Z`).toLocaleDateString('en-GB', { weekday: 'short', day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' }).replace(',', '').replace('Sept', 'Sep')
const shortDay = (d: string) => dayText(d).split(' ').slice(1, 3).join(' ')
/** The same day `months` later, or that month's last day (31 Aug + 6 = 28 Feb). */
const addMonths = (d: string, months: number) => {
  const [y, m, day] = d.split('-').map(Number)
  const last = new Date(Date.UTC(y, m + months, 0)).getUTCDate()
  return new Date(Date.UTC(y, m - 1 + months, Math.min(day, last))).toISOString().slice(0, 10)
}

const BOX = 'flex h-[38px] items-center gap-2 rounded-input border border-border bg-card px-3 focus-within:border-chart-1'
const INPUT = 'w-full min-w-0 self-stretch bg-transparent text-[13px] font-medium text-text-primary outline-none placeholder:text-text-muted'
const UNIT = 'text-[13px] font-semibold text-text-secondary'
const digits = (v: string) => v.replace(/\D/g, '').slice(0, 7)

function toneOf(used: number | null) {
  if (used === null) return { label: 'No oil change logged', chip: 'bg-subtle text-text-secondary', bar: 'bg-border' }
  if (used >= 1) return { label: 'Overdue', chip: 'bg-fail/10 text-fail', bar: 'bg-fail' }
  if (used >= 0.8) return { label: 'Due soon', chip: 'bg-attention-muted text-attention', bar: 'bg-attention' }
  return { label: 'OK', chip: 'bg-chart-positive/10 text-chart-positive', bar: 'bg-chart-positive' }
}

/** Each inspector's car: when its oil is due, by km or months, whichever comes first (client design, Dec 2026). */
export function OilChanges({ plan, cars, today }: { plan: OilPlan; cars: OilCar[]; today: string }) {
  const [logging, setLogging] = useState<string | null>(null)
  const [history, setHistory] = useState<string | null>(null)
  const [setting, setSetting] = useState(false)
  return (
    <Card className="p-0 sm:p-0">
      <div className="flex flex-wrap items-start justify-between gap-x-6 gap-y-3 border-b border-border px-5 py-5 sm:px-[22px]">
        <CardTitle className="mb-0" title="Oil changes" sub={`Due every ${whole.format(plan.km)} km or ${plan.months} month${plan.months === 1 ? '' : 's'}, whichever comes first`} />
        <button type="button" aria-expanded={setting} onClick={() => setSetting(!setting)} className={cn(BTN_SECONDARY, 'h-9 py-0')}>
          <SlidersHorizontal size={14} aria-hidden /> How often
        </button>
      </div>
      {setting && <PlanForm plan={plan} onClose={() => setSetting(false)} />}
      <ul className="divide-y divide-border">
        {cars.length === 0 && <li className="px-5 py-8 text-center text-[13px] text-text-secondary">No active inspectors yet.</li>}
        {cars.map((c) => {
          const last = c.changes[0]
          const since = last ? (c.odometer ? c.odometer.km - last.odometer : (c.businessKmSince ?? 0)) : null
          const months = last ? (Date.parse(today) - Date.parse(last.date)) / DAY_MS / DAYS_PER_MONTH : 0
          const used = since === null ? null : Math.max(since / plan.km, months / plan.months)
          const tone = toneOf(used)
          const open = history === c.id
          return (
            <li key={c.id} className="px-5 py-4 sm:px-[22px]">
              <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-3">
                <div className="min-w-0">
                  <p className="text-[14px] font-semibold text-text-primary">{c.name}</p>
                  <p className="text-[12.5px] text-text-secondary">
                    {c.car ?? 'Car not set'}
                    {c.odometer && ` · odometer ${km(c.odometer.km)}, ${shortDay(c.odometer.date)}`}
                  </p>
                </div>
                <div className="flex items-center gap-2">
                  <span className={cn('rounded-full px-2.5 py-1 text-[12px] font-semibold', tone.chip)}>{tone.label}</span>
                  <button type="button" aria-expanded={logging === c.id} onClick={() => setLogging(logging === c.id ? null : c.id)} className={cn(BTN_SECONDARY, 'h-9 py-0')}>
                    <Plus size={14} strokeWidth={2.5} aria-hidden /> Log oil change
                  </button>
                </div>
              </div>
              {last && since !== null && used !== null ? (
                <div className="mt-3.5">
                  <div className="h-1.5 overflow-hidden rounded-full bg-subtle">
                    <div className={cn('h-full rounded-full', tone.bar)} style={{ width: `${Math.min(100, used * 100)}%` }} />
                  </div>
                  <div className="mt-2 flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1 text-[12.5px] tabular-nums text-text-secondary">
                    <p>
                      Last changed <span className="font-semibold text-text-primary">{dayText(last.date)}</span> at {km(last.odometer)}
                    </p>
                    <p>
                      <span className="font-semibold text-text-primary">{km(since)}</span> since{c.odometer ? '' : ' (business km only)'} · next at {km(last.odometer + plan.km)} or {dayText(addMonths(last.date, plan.months))}
                    </p>
                  </div>
                </div>
              ) : (
                <p className="mt-3 text-[12.5px] text-text-secondary">Log the first oil change to start tracking.</p>
              )}
              {logging === c.id && (
                <LogForm
                  car={c}
                  today={today}
                  onClose={(saved) => {
                    setLogging(null)
                    if (saved) setHistory(c.id)
                  }}
                />
              )}
              {c.changes.length > 0 && (
                <button type="button" aria-expanded={open} onClick={() => setHistory(open ? null : c.id)} className="mt-3 text-[12.5px] font-semibold text-chart-1 hover:underline">
                  {open ? 'Hide history' : `History · ${c.changes.length} ${c.changes.length === 1 ? 'change' : 'changes'} · ${aed(c.changes.reduce((a, x) => a + x.cost, 0))}`}
                </button>
              )}
              {open && c.changes.length > 0 && (
                <ul className="mt-2 divide-y divide-border rounded-xl border border-border">
                  {c.changes.map((x) => (
                    <li key={x.id} className="flex items-baseline justify-between gap-3 px-3.5 py-2.5 text-[13px] tabular-nums">
                      <div className="min-w-0">
                        <p className="font-medium text-text-primary">{dayText(x.date)}</p>
                        <p className="truncate text-[12px] text-text-secondary">
                          {km(x.odometer)}
                          {x.note && ` · ${x.note}`}
                        </p>
                      </div>
                      <p className="shrink-0 font-semibold text-text-primary">{aed(x.cost)}</p>
                    </li>
                  ))}
                </ul>
              )}
            </li>
          )
        })}
      </ul>
    </Card>
  )
}

/** Runs a save; closes the form when it worked. */
function useSave(onDone: () => void) {
  const router = useRouter()
  const [error, setError] = useState<string | null>(null)
  const [saving, start] = useTransition()
  const save = (run: () => Promise<{ ok: boolean; error?: string }>) =>
    start(async () => {
      setError(null)
      const r = await run().catch(() => OFFLINE)
      if (!r.ok) return setError(r.error ?? 'Not saved. Try again.')
      router.refresh()
      onDone()
    })
  return { error, setError, saving, save }
}

function LogForm({ car, today, onClose }: { car: OilCar; today: string; onClose: (saved: boolean) => void }) {
  const [date, setDate] = useState(today)
  const [odometer, setOdometer] = useState('')
  const [cost, setCost] = useState('')
  const [note, setNote] = useState('')
  const { error, setError, saving, save } = useSave(() => onClose(true))
  const last = car.changes[0]?.odometer ?? null

  const submit = (e: React.FormEvent) => {
    e.preventDefault()
    const o = Number(odometer)
    const c = Number(cost)
    if (!o) return setError('Enter the odometer reading in km.')
    if (last !== null && o <= last) return setError(`The odometer must be above the last change (${km(last)}).`)
    if (!Number.isFinite(c) || c <= 0) return setError('Enter what it cost in AED.')
    save(() => logOilChange({ inspectorId: car.id, date, odometer: o, cost: c, note }))
  }
  return (
    <form onSubmit={submit} className="mt-3.5 rounded-xl bg-subtle p-1.5">
      <div className="grid grid-cols-2 gap-1.5 md:flex md:flex-wrap md:items-center">
        <DatePicker value={date} onChange={setDate} max={today} label="Date" className="col-span-2 md:w-[172px] md:shrink-0" buttonClassName="h-[38px]" />
        <span className={cn(BOX, 'md:w-[150px]')}>
          <input value={odometer} onChange={(e) => setOdometer(digits(e.target.value))} inputMode="numeric" placeholder="Odometer" aria-label="Odometer in km" className={INPUT} />
          <span className={UNIT}>km</span>
        </span>
        <span className={cn(BOX, 'md:w-[130px]')}>
          <span className={UNIT}>AED</span>
          <input value={cost} onChange={(e) => setCost(e.target.value.replace(/[^\d.]/g, ''))} inputMode="decimal" placeholder="Cost" aria-label="Cost in AED" className={INPUT} />
        </span>
        <input value={note} onChange={(e) => setNote(e.target.value)} placeholder="Note (optional)" aria-label="Note" maxLength={80} className="input-base col-span-2 h-[38px] min-h-0 py-0 text-[13px] md:min-w-[160px] md:flex-1" />
        <button type="submit" disabled={saving} className={cn(BTN_TEAL, 'h-[38px] shrink-0 whitespace-nowrap py-0')}>
          {saving ? 'Saving…' : 'Save'}
        </button>
        <button type="button" disabled={saving} onClick={() => onClose(false)} className={cn(BTN_SECONDARY, 'h-[38px] shrink-0 justify-center py-0')}>
          Cancel
        </button>
      </div>
      {error ? (
        <p role="alert" className="px-2 pb-1 pt-2 text-[12.5px] font-medium text-fail">
          {error}
        </p>
      ) : (
        <p className="px-2 pb-1 pt-2 text-[12px] text-text-secondary">Also added to Vehicle costs.</p>
      )}
    </form>
  )
}

function PlanForm({ plan, onClose }: { plan: OilPlan; onClose: () => void }) {
  const [distance, setDistance] = useState(String(plan.km))
  const [months, setMonths] = useState(String(plan.months))
  const { error, setError, saving, save } = useSave(onClose)
  const submit = (e: React.FormEvent) => {
    e.preventDefault()
    const next = { km: Number(distance), months: Number(months) }
    const problem = oilPlanError(next)
    if (problem) return setError(problem)
    save(() => saveOilPlan(next))
  }
  return (
    <form onSubmit={submit} className="mx-5 my-4 rounded-xl bg-subtle p-1.5 sm:mx-[22px]">
      <div className="grid grid-cols-2 gap-1.5 md:flex md:flex-wrap md:items-center">
        <span className="col-span-2 px-2 text-[13px] font-medium text-text-primary md:col-span-1">Change oil every</span>
        <span className={cn(BOX, 'md:w-[140px]')}>
          <input value={distance} onChange={(e) => setDistance(digits(e.target.value))} inputMode="numeric" aria-label="Distance in km" className={INPUT} />
          <span className={UNIT}>km</span>
        </span>
        <span className="hidden px-1 text-[13px] text-text-secondary md:inline">or</span>
        <span className={cn(BOX, 'md:w-[130px]')}>
          <input value={months} onChange={(e) => setMonths(digits(e.target.value))} inputMode="numeric" aria-label="Months" className={INPUT} />
          <span className={UNIT}>months</span>
        </span>
        <button type="submit" disabled={saving} className={cn(BTN_TEAL, 'h-[38px] shrink-0 whitespace-nowrap py-0')}>
          {saving ? 'Saving…' : 'Save'}
        </button>
        <button type="button" disabled={saving} onClick={onClose} className={cn(BTN_SECONDARY, 'h-[38px] shrink-0 justify-center py-0')}>
          Cancel
        </button>
      </div>
      <p role={error ? 'alert' : undefined} className={cn('px-2 pb-1 pt-2 text-[12px]', error ? 'font-medium text-fail' : 'text-text-secondary')}>
        {error ?? 'Whichever comes first. Applies to every car.'}
      </p>
    </form>
  )
}
