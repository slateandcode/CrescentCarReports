'use client'

import { useState, useTransition } from 'react'
import { useRouter } from 'next/navigation'
import { decideJourney, saveDistanceLimit } from '@/app/(app)/operating-costs/actions'
import { BTN_SECONDARY, BTN_TEAL } from '@/components/business/PageHeader'
import { cn } from '@/lib/utils'

const OFFLINE = { ok: false, error: 'Could not reach the server. Try again.' }
const one = new Intl.NumberFormat('en-AE', { maximumFractionDigits: 1 })
const km = (n: number) => `${one.format(n)} km`
const pay = (n: number) => `AED ${n.toFixed(2)}`
/** "Wed 16 Dec" */
const dayText = (d: string) => new Date(`${d}T12:00:00Z`).toLocaleDateString('en-GB', { weekday: 'short', day: 'numeric', month: 'short', timeZone: 'UTC' }).replace(',', '')

export interface DistanceDay {
  id: string
  name: string
  date: string
  mapsKm: number
  drivenKm: number
  /** What declining pays. */
  limitKm: number
  /** What they first entered, when they changed it after being asked why. */
  firstKm: number | null
  reason: string | null
  /** 'ok' = changed to within the limit after being asked: listed as a note, with nothing to decide. */
  status: 'ok' | 'waiting' | 'approved' | 'rejected'
  perKm: number
}

/**
 * Days an inspector drove further than Google Maps + the limit (client design,
 * Dec 2026). The CEO approves (the odometer is paid) or declines (the limit is);
 * the admin sees where each one stands.
 */
export function ExtraDistance({ days, averages, limitPct, canDecide, locked }: { days: DistanceDay[]; averages: { name: string; pct: number }[]; limitPct: number; canDecide: boolean; locked: string | null }) {
  const over = days.filter((d) => d.status !== 'ok')
  const changed = days.filter((d) => d.status === 'ok')
  const left = over.filter((d) => d.status === 'waiting').length
  return (
    <section id="approvals" className="scroll-mt-24 overflow-hidden rounded-card-lg border border-border bg-card">
      <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1 px-5 pb-3 pt-5 sm:px-[22px]">
        <div className="min-w-0">
          <h2 className="text-base font-semibold leading-tight text-text-primary">Extra distance to approve</h2>
          <p className="mt-1 text-[12.5px] leading-snug text-text-secondary">
            The odometer is more than {limitPct}% over the Google Maps distance. Approve pays the odometer. Decline pays Maps + {limitPct}%.
          </p>
        </div>
        <span className="text-[12.5px] font-semibold text-text-secondary">{left ? `${left} left` : 'All done'}</span>
      </div>
      <ul className="border-t border-border">
        {over.map((d) => (
          <DayRow key={d.id} day={d} canDecide={canDecide && !locked} />
        ))}
        {changed.map((d) => (
          <li key={d.id} className="border-b border-border px-5 py-3 text-[12.5px] text-text-secondary last:border-b-0 sm:px-[22px]">
            <span className="font-semibold text-text-primary">
              {d.name} · {dayText(d.date)}
            </span>{' '}
            · first entered {km(d.firstKm ?? 0)}, then changed it to {km(d.drivenKm)} after being asked why. Now within the limit.
          </li>
        ))}
      </ul>
      {averages.length > 0 && (
        <div className="border-t border-border bg-subtle/50 px-5 py-3 text-[12.5px] text-text-secondary sm:px-[22px]">
          <p className="flex flex-wrap items-baseline gap-x-4 gap-y-1">
            <span>Average over maps</span>
            {averages.map((a) => (
              <span key={a.name}>
                {a.name} <b className={cn('font-semibold tabular-nums', a.pct >= limitPct * 0.8 ? 'text-attention' : 'text-text-primary')}>{a.pct}%</b>
              </span>
            ))}
          </p>
          <p className="mt-0.5">Close to {limitPct}% most days is worth a chat.</p>
        </div>
      )}
      {locked && <p className="border-t border-border px-5 py-3 text-[12.5px] text-text-secondary sm:px-[22px]">{locked}</p>}
    </section>
  )
}

function DayRow({ day: d, canDecide }: { day: DistanceDay; canDecide: boolean }) {
  const router = useRouter()
  const [saving, start] = useTransition()
  const [error, setError] = useState<string | null>(null)
  const decide = (decision: 'approved' | 'rejected' | null) =>
    start(async () => {
      setError(null)
      const r = await decideJourney(d.id, decision).catch(() => OFFLINE)
      if (r.ok) router.refresh()
      else setError(r.error ?? 'Not saved. Try again.')
    })
  return (
    <li className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2 border-b border-border px-5 py-3 last:border-b-0 sm:px-[22px]">
      <div className="min-w-0 flex-1 basis-64">
        <p className="text-[13.5px] font-semibold text-text-primary">
          {d.name} · {dayText(d.date)}
        </p>
        <p className="break-words text-[12.5px] tabular-nums text-text-secondary">
          Maps {km(d.mapsKm)} → odometer {km(d.drivenKm)} {d.mapsKm > 0 && <span className="font-semibold text-attention">+{Math.round(((d.drivenKm - d.mapsKm) / d.mapsKm) * 100)}%</span>}
          {d.reason && <> · “{d.reason}”</>}
        </p>
        {d.firstKm !== null && d.firstKm !== d.drivenKm && (
          <p className="text-[12.5px] tabular-nums text-attention">
            First entered {km(d.firstKm)}, then changed it to {km(d.drivenKm)} after being asked why.
          </p>
        )}
        <p className="mt-0.5 text-[12px] tabular-nums text-text-secondary">
          Approve pays {km(d.drivenKm)} · {pay(d.drivenKm * d.perKm)} · Decline pays {km(d.limitKm)} · {pay(d.limitKm * d.perKm)}
        </p>
        {error && (
          <p role="alert" className="mt-1 text-[12.5px] font-medium text-fail">
            {error}
          </p>
        )}
      </div>
      {d.status !== 'waiting' ? (
        <p className="flex items-center gap-3 text-[12.5px] font-semibold text-text-secondary">
          {d.status === 'approved' ? 'Approved' : 'Declined'}
          {canDecide && (
            <button type="button" disabled={saving} onClick={() => decide(null)} className="min-h-9 text-chart-1 underline-offset-2 hover:underline disabled:opacity-60">
              Undo
            </button>
          )}
        </p>
      ) : canDecide ? (
        <div className="flex gap-2">
          <button type="button" disabled={saving} onClick={() => decide('approved')} className={cn(BTN_TEAL, 'min-h-9 px-3.5 py-1.5')}>
            Approve
          </button>
          <button type="button" disabled={saving} onClick={() => decide('rejected')} className={cn(BTN_SECONDARY, 'min-h-9 px-3.5 py-1.5')}>
            Decline
          </button>
        </div>
      ) : (
        <p className="text-[12.5px] font-semibold text-text-secondary">Waiting for the CEO</p>
      )}
    </li>
  )
}

/** "Odometer allowed up to Google Maps + 10%": the CEO's to change; journeys sent from then on use it. */
export function DistanceLimit({ pct, editable }: { pct: number; editable: boolean }) {
  const router = useRouter()
  const [value, setValue] = useState(String(pct))
  const [saved, setSaved] = useState(pct)
  const [note, setNote] = useState<{ text: string; bad?: boolean } | null>(null)
  const [saving, start] = useTransition()
  const save = () => {
    const n = Number(value)
    if (value.trim() !== '' && n === saved) return
    if (value.trim() === '' || !Number.isFinite(n) || n < 0 || n > 100) return setNote({ text: 'Enter a percentage from 0 to 100.', bad: true })
    start(async () => {
      const r = await saveDistanceLimit(n).catch(() => OFFLINE)
      setNote(r.ok ? { text: 'Saved. Used for journeys sent from now on.' } : { text: r.error ?? 'Not saved. Try again.', bad: true })
      if (r.ok) {
        setSaved(n)
        router.refresh()
      }
    })
  }
  return (
    <div className="mx-5 mb-4 flex flex-wrap items-center gap-x-2 gap-y-1 text-[12.5px] text-text-secondary sm:mx-[22px]">
      <span>Odometer distance is paid up to Google Maps +</span>
      {editable ? (
        <label className={cn('flex h-9 w-[76px] items-center gap-1 rounded-input border bg-card px-2.5 focus-within:border-chart-1', note?.bad ? 'border-fail' : 'border-border-hover')}>
          <input
            value={value}
            onChange={(e) => {
              setValue(e.target.value.replace(/[^\d.]/g, ''))
              setNote(null)
            }}
            onBlur={save}
            onKeyDown={(e) => e.key === 'Enter' && e.currentTarget.blur()}
            inputMode="decimal"
            readOnly={saving}
            aria-label="Percent allowed over the Google Maps distance"
            className="h-full w-full min-w-0 bg-transparent text-[13px] font-semibold tabular-nums text-text-primary outline-none"
          />
          %
        </label>
      ) : (
        <b className="font-semibold text-text-primary">{pct}%</b>
      )}
      <span className={cn(note?.bad && 'font-medium text-fail')} role={note?.bad ? 'alert' : undefined}>
        {saving ? 'Saving…' : note?.text ?? 'Anything further needs the CEO’s approval.'}
      </span>
    </div>
  )
}
