'use client'

import { useState, useTransition } from 'react'
import { useRouter } from 'next/navigation'
import { Check, Lock } from 'lucide-react'
import { cn } from '@/lib/utils'
import { saveAdSpend } from '@/app/(app)/marketing/actions'
import { dayLabel, halfName, lateText, type SpendHalf } from '@/lib/marketing-halves'
import { AD_CHANNELS, type AdChannel } from '@/lib/marketing-types'

const DOT: Record<AdChannel, string> = { google: 'bg-chart-1', tiktok: 'bg-text-primary', meta: 'bg-accent' }

/** The admin's Ad spend tab: every half that's due, the one last sent, and the next one locked until its day. */
export function AdminSpend({ halves, today }: { halves: SpendHalf[]; today: string }) {
  const open = halves.filter((h) => h.due <= today && !h.locked)
  const lastSent = open.filter((h) => h.sent).at(-1)
  const next = halves.find((h) => h.due > today)
  // A half moves from due to sent in place, so its card keeps its spot while it's being filled in.
  const cards = open.filter((h) => !h.sent || h === lastSent)
  return (
    <div className="space-y-3 pb-20 md:pb-0">
      {cards.map((h) => (
        <HalfCard key={`${h.ym}-${h.line}`} half={h} today={today} />
      ))}
      {next && (
        <div className="flex items-center gap-3 rounded-card-lg border border-border bg-card px-5 py-4 text-text-muted">
          <Lock size={16} aria-hidden />
          <p className="text-[14px] font-semibold">{halfName(next.ym, next.line)}</p>
          <p className="ml-auto text-[13px]">Enter on {dayLabel(next.due)}</p>
        </div>
      )}
    </div>
  )
}

function HalfCard({ half: h, today }: { half: SpendHalf; today: string }) {
  const router = useRouter()
  const [editing, setEditing] = useState(false)
  // Only what's typed here; everything else shows the saved figure, so a correction by the CEO is never sent back over.
  const [draft, setDraft] = useState<Partial<Record<AdChannel, string>>>({})
  const [error, setError] = useState<string | null>(null)
  const [pending, start] = useTransition()
  const saved = (k: AdChannel) => (h.amounts[k].amount === null ? '' : String(h.amounts[k].amount))
  const value = (k: AdChannel) => draft[k] ?? saved(k)
  const sent = h.sent && !editing
  const filled = AD_CHANNELS.every(({ key }) => value(key).trim() !== '' && Number(value(key)) >= 0)
  const late = h.sent ? null : lateText(h.due, today)
  const send = () =>
    start(async () => {
      setError(null)
      const changed = AD_CHANNELS.filter(({ key }) => value(key) !== saved(key)).map(({ key }) => [key, Number(value(key))])
      const r: { ok: boolean; error?: string } = await saveAdSpend(h.ym, h.line, Object.fromEntries(changed)).catch(() => ({ ok: false, error: 'Could not reach the server. Try again.' }))
      if (!r.ok) return setError(r.error ?? 'Could not send.')
      setDraft({})
      setEditing(false)
      router.refresh()
    })
  return (
    <section className="overflow-hidden rounded-card-lg border border-border bg-card">
      <div className="flex flex-wrap items-start justify-between gap-2 border-b border-border px-5 py-4">
        <h2 className="text-[18px] font-semibold text-text-primary">Ad spend · {halfName(h.ym, h.line)}</h2>
        <div className="flex flex-wrap items-center gap-2 sm:flex-col sm:items-end">
          <span className="rounded-[10px] border border-border bg-surface px-3.5 py-2 text-[13px] font-semibold text-text-primary">Enter on {dayLabel(h.due, 'long')}</span>
          {(h.sent || late) && (
            <span className={cn('rounded-[10px] px-3.5 py-2 text-[13px] font-semibold', h.sent ? 'bg-pass-muted text-pass' : 'bg-fail text-white')}>{h.sent ? 'Sent' : late === 'due today' ? 'Due today' : late}</span>
          )}
        </div>
      </div>
      <ul className="grid divide-y divide-border lg:grid-cols-3 lg:divide-x lg:divide-y-0">
        {AD_CHANNELS.map(({ key, label }) => (
          <li key={key} className="flex items-center gap-3 px-5 py-4 lg:flex-col lg:items-stretch">
            <span className="flex items-center gap-2 text-[15px] font-semibold text-text-primary">
              <span aria-hidden className={cn('h-2.5 w-2.5 rounded-full', DOT[key])} />
              {label}
            </span>
            <label className={cn('ml-auto flex h-12 w-44 items-center gap-2 rounded-xl border border-border px-3 focus-within:border-accent lg:ml-0 lg:w-full', sent ? 'bg-subtle' : 'bg-surface')}>
              <span className="text-[13px] font-semibold text-text-muted">AED</span>
              <input
                type="number"
                min={0}
                step="any"
                inputMode="decimal"
                placeholder="0"
                disabled={sent || pending}
                aria-label={`${label} ad spend`}
                value={value(key)}
                onChange={(e) => {
                  const v = e.target.value
                  setDraft((d) => ({ ...d, [key]: v }))
                }}
                className="no-spinner w-full min-w-0 bg-transparent text-right text-[19px] font-semibold tabular-nums text-text-primary outline-none"
              />
            </label>
          </li>
        ))}
      </ul>
      <div className="border-t border-border p-4">
        {error && (
          <p role="alert" className="mb-3 text-[13px] font-medium text-fail">
            {error}
          </p>
        )}
        {sent ? (
          <div className="flex items-center justify-between gap-3">
            <p className="flex items-center gap-2 text-[14px] font-semibold text-pass">
              <Check size={16} /> Sent to the CEO
            </p>
            <button type="button" onClick={() => setEditing(true)} className="btn-secondary h-11 px-4 text-sm">
              Edit
            </button>
          </div>
        ) : (
          <button type="button" disabled={!filled || pending} onClick={send} className="btn-primary h-12 w-full text-sm disabled:opacity-40">
            {pending ? 'Sending…' : filled ? 'Send to CEO' : 'Fill in all three to send'}
          </button>
        )}
      </div>
    </section>
  )
}
