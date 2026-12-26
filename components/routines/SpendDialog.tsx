'use client'

import { useState, useTransition } from 'react'
import { BusinessDialog } from '@/components/business/Dialog'
import { AD_CHANNELS } from '@/lib/marketing-types'
import { halfKey } from '@/lib/alaan-types'
import { dueDay, halfName, type HalfLine } from '@/lib/marketing-halves'
import { dayText, halfOf, type RoutineKind } from '@/lib/routines'
import type { RoutineData } from '@/lib/routines-db'
import { money } from '@/lib/home-types'
import { enterSpend, type SpendEntry } from '@/app/(app)/dashboard/routine-actions'

type Part = 'ads' | 'fuel' | 'extras'
export type SpendAsk = { parts: Part[]; title: string; step?: SpendEntry['step'] } & ({ kind: RoutineKind; round: string } | { ym: string; line: HalfLine })

const FIELDS = { fuel: [{ key: 'fuel', label: 'Fuel' }], extras: [{ key: 'salik', label: 'Salik' }, { key: 'parking', label: 'Parking' }] } as const

interface Box {
  id: string
  label: string
  /** The box's own heading: an inspector's name, or "Ad spend". */
  head?: string
  saved: number | null
}

/** A half month's ad spend and / or Alaan spend, every box typed at once. */
export function SpendDialog({ ask, data, onClose, onSaved }: { ask: SpendAsk; data: RoutineData; onClose: () => void; onSaved: (e: SpendEntry) => void }) {
  const half = 'ym' in ask ? { ym: ask.ym, line: ask.line } : halfOf(ask.kind, ask.round)!
  const figures = data.halves[halfKey(half.ym, half.line)]
  const opens = dueDay(half.ym, half.line)
  const early = data.today < opens
  const ads = ask.parts.includes('ads')
  const fields = [...(ask.parts.includes('fuel') ? FIELDS.fuel : []), ...(ask.parts.includes('extras') ? FIELDS.extras : [])]
  const people = figures?.people ?? []
  const boxes: Box[] = [
    ...(ads ? AD_CHANNELS.map((c, i) => ({ id: `ads|${c.key}`, label: c.label, head: fields.length && !i ? 'Ad spend' : undefined, saved: figures?.ads[c.key] ?? null })) : []),
    ...(fields.length ? people.flatMap((p) => fields.map((f, i) => ({ id: `${p.id}|${f.key}`, label: f.label, head: i ? undefined : p.name.split(' ')[0], saved: p[f.key] }))) : []),
  ]
  const [typed, setTyped] = useState<Record<string, string>>(() => Object.fromEntries(boxes.map((b) => [b.id, b.saved === null ? '' : String(b.saved)])))
  const [error, setError] = useState<string | null>(null)
  const [pending, start] = useTransition()
  const total = boxes.reduce((a, b) => a + (Number(typed[b.id]) || 0), 0)

  const save = () => {
    if (boxes.some((b) => typed[b.id].trim() === '' || !Number.isFinite(Number(typed[b.id])))) return setError('Type every box. Use 0 if nothing was spent.')
    const v = (id: string) => Number(typed[id])
    const entry: SpendEntry = {
      ...half,
      ...(ads ? { ads: { google: v('ads|google'), tiktok: v('ads|tiktok'), meta: v('ads|meta') } } : {}),
      ...(fields.length ? { alaan: people.map((p) => ({ id: p.id, values: Object.fromEntries(fields.map((f) => [f.key, v(`${p.id}|${f.key}`)])) })) } : {}),
      step: ask.step,
    }
    start(async () => {
      setError(null)
      const r = await enterSpend(entry).catch(() => ({ ok: false, error: 'Could not reach the server. Check your connection and try again.' }))
      if (!r.ok) return setError(r.error ?? 'Could not save. Try again.')
      onSaved(entry)
    })
  }

  const sub = ads && fields.length ? 'From each ad account and the Alaan statement' : ads ? 'Set these dates in each ad account and type the total' : 'From the Alaan statement'
  return (
    <BusinessDialog title={`${ask.title} · ${halfName(half.ym, half.line)}`} sub={sub} onClose={onClose} busy={pending} className="sm:max-w-[640px]">
      {early || !boxes.length ? (
        <p className="py-6 text-center text-[13px] text-text-secondary">{early ? `These dates aren’t over yet. You can enter this from ${dayText(opens)}.` : 'Nobody needs Alaan spend for these dates.'}</p>
      ) : (
        <form
          onSubmit={(e) => {
            e.preventDefault()
            if (!pending) save()
          }}
        >
          <div className="space-y-2">
            {boxes.map((b) => (
              <div key={b.id}>
                {b.head && <p className="mb-1 mt-3 text-[11px] font-semibold uppercase tracking-[0.08em] text-text-secondary first:mt-0">{b.head}</p>}
                <label className="flex items-center justify-between gap-3 text-[13px] text-text-primary">
                  <span>{b.label}</span>
                  <span className="flex items-center gap-2 text-text-secondary">
                    AED
                    <input
                      inputMode="decimal"
                      aria-label={b.head && b.head !== 'Ad spend' ? `${b.head} ${b.label}` : b.label}
                      value={typed[b.id]}
                      onChange={(e) => {
                        setError(null)
                        setTyped((t) => ({ ...t, [b.id]: e.target.value.replace(/[^\d.]/g, '') }))
                      }}
                      placeholder="0"
                      className="input-base h-10 min-h-0 w-[120px] py-0 text-right tabular-nums"
                    />
                  </span>
                </label>
              </div>
            ))}
          </div>
          <div className="mt-4 flex items-center justify-between border-t border-border pt-3 text-sm font-semibold text-text-primary">
            <span>Total</span>
            <span className="tabular-nums">{money(total)}</span>
          </div>
          {error && (
            <p role="alert" className="mt-2 text-[12.5px] font-medium text-fail">
              {error}
            </p>
          )}
          <button type="submit" disabled={pending} className="mt-3 h-11 w-full rounded-input bg-chart-1 text-sm font-semibold text-background disabled:opacity-60">
            {pending ? 'Saving…' : 'Save and mark done'}
          </button>
        </form>
      )}
    </BusinessDialog>
  )
}
