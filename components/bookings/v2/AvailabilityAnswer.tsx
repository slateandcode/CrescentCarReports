'use client'

import { useState } from 'react'
import { ArrowRight, ChevronDown, Star } from 'lucide-react'
import { cn } from '@/lib/utils'
import type { AvailabilityView, OptionView } from '@/lib/bookings-data'
import { WhyChips, whenText } from './bits'

/** An option's effect on customers waiting to pay: "First Paid Wins with Omar" / "moves Omar" / nothing. */
function pendingEffect(o: OptionView): { text: string; competes: boolean } | null {
  if (!o.soft.length) return null
  const competing = o.soft.filter((s) => !s.movesTo)
  const who = (list: typeof o.soft) => list.map((s) => s.customer.split(' ')[0]).join(', ')
  return competing.length ? { text: `First Paid Wins with ${who(competing)}`, competes: true } : { text: `moves ${who(o.soft)}`, competes: false }
}

/**
 * The engine's answer to "can we do it?" (Quick Availability, a lost time's
 * recheck): the time to offer with who'd go and why, a payment conflict when
 * another customer is already waiting to pay for it (v591 — sell it anyway and
 * the two become First Paid Wins), the closest alternatives (★ best), an
 * Any-time trade-off or an earlier better fit, and a Compare inspectors table.
 * Picking a time pins its inspector (v591): booking it rechecks only them.
 *
 * Calm by default (Fahad: "too cluttered"): when the asked-for time works, only
 * the answer, its reasons and the one Book button show — the other inspectors,
 * other times and the comparison sit behind "More options". When it doesn't,
 * the closest times ARE the answer and show straight away. Payment conflicts
 * and a better fit always show: they change what you'd offer.
 */
export function AvailabilityAnswer({
  result,
  today,
  onPick,
  pickLabel = 'Book this time',
  className,
}: {
  result: AvailabilityView
  today: string
  onPick: (o: OptionView) => void
  pickLabel?: string
  className?: string
}) {
  const [compare, setCompare] = useState(false)
  const [more, setMore] = useState(false)
  const rec = result.recommended
  const req = result.requested
  const ok = Boolean(rec)
  const shown = compare ? (rec ?? result.alternatives[0] ?? null) : null
  // v426: who else could take the recommended time — each one a choice (v591: the pick sticks).
  const alsoFeasible = rec ? rec.compare.filter((r) => r.feasible && !r.best) : []
  const effects = result.alternatives.map(pendingEffect)
  const competing = effects.filter((e) => e?.competes).length
  // v591 payment conflict: customers already waiting to pay for the recommended inspector's time.
  const waiting = rec ? rec.soft.filter((s) => !s.movesTo) : []
  const moved = rec ? rec.soft.filter((s) => s.movesTo) : []
  const pickAs = (o: OptionView, row: { id: string; name: string }) => onPick({ ...o, inspectorId: row.id, inspector: row.name.replace(/ \(trainee\)$/, '') })
  // No answer at the asked time: the closest times are the answer, so they show without a click.
  const showOptions = !rec || more

  return (
    <div className={cn('space-y-2.5', className)} role="status">
      {/* The answer: the time to offer is the biggest thing here; booking it is the one filled button. */}
      <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
        <span className={cn('h-2.5 w-2.5 shrink-0 rounded-full', ok ? 'bg-chart-positive' : 'bg-fail')} />
        <p className={cn('font-semibold text-text-primary', rec ? 'text-[16px] tabular-nums' : 'text-[13.5px]')}>
          {rec ? (
            <>
              {whenText(rec.date, rec.slot, today)} <span className="text-[14px] font-medium text-text-secondary">· {rec.inspector}</span>
            </>
          ) : (
            result.note
          )}
        </p>
        {rec && result.note && <span className="text-[12.5px] text-text-secondary">{result.note}</span>}
        {rec && (
          <button
            type="button"
            onClick={() => onPick(rec)}
            className="ml-auto inline-flex items-center gap-1.5 whitespace-nowrap rounded-[10px] bg-chart-1 px-3.5 py-1.5 text-[13px] font-semibold text-card transition hover:brightness-110"
          >
            {pickLabel} <ArrowRight size={14} />
          </button>
        )}
      </div>

      {req && !req.available && req.whyNot.length > 0 && (
        <ul className="space-y-0.5 pl-5 text-[12px] text-text-secondary">
          {req.whyNot.map((w) => (
            <li key={w} className="list-disc">
              {w}
            </li>
          ))}
        </ul>
      )}

      {rec && <WhyChips items={rec.why} />}
      {waiting.length > 0 && (
        <div className="rounded-lg border border-chart-7/50 bg-chart-7/[0.06] px-3 py-2.5">
          <p className="text-[10.5px] font-bold uppercase tracking-[0.06em] text-text-primary">
            Payment conflict · another customer is waiting to pay for this time · {waiting.length} pending payment{waiting.length === 1 ? '' : 's'}
          </p>
          <p className="mt-1 text-[12.5px] leading-snug text-text-secondary">
            <span className="font-semibold text-text-primary">{waiting.map((s) => s.customer).join(', ')}</span> {waiting.length === 1 ? 'is' : 'are'} already waiting to pay for {rec!.inspector} at {whenText(rec!.date, rec!.slot, today)}. You can still offer this time — if both proceed, the first successful payment gets the slot.
          </p>
          <p className="mt-1.5 inline-flex flex-wrap items-center gap-1 rounded-full bg-card px-2.5 py-1 text-[11.5px] font-semibold text-text-primary">
            Existing: {waiting.map((s) => s.customer.split(' ')[0]).join(', ')} + New customer <span className="text-text-muted" aria-hidden>→</span> First Paid Wins
          </p>
        </div>
      )}
      {moved.map((s) => (
        <p key={s.customer} className="text-[12px] font-medium text-text-secondary">
          {s.customer} is waiting to pay for this time too — their request moves to {s.movesTo}, so nobody competes.
        </p>
      ))}

      {result.betterFit && (
        <button type="button" onClick={() => onPick(result.betterFit!.option)} className="block text-left text-[12.5px] font-medium text-chart-1 hover:underline">
          Better fit: {whenText(result.betterFit.option.date, result.betterFit.option.slot, today)} — {result.betterFit.note}
        </button>
      )}
      {result.laterChoice && (
        <button type="button" onClick={() => onPick(result.laterChoice!.option)} className="block text-left text-[12.5px] font-medium text-chart-1 hover:underline">
          Or {whenText(result.laterChoice.option.date, result.laterChoice.option.slot, today)} — {result.laterChoice.note}
        </button>
      )}

      {/* Everything past the answer: other inspectors, other times, the comparison. */}
      {showOptions && (
        <div className={cn('space-y-2.5', rec && 'rounded-xl border border-border bg-subtle/40 p-3')}>
          {rec && (
            <p className="flex flex-wrap items-center gap-x-1.5 text-[12.5px] text-text-secondary">
              Others free at {whenText(rec.date, rec.slot, today)}:
              {alsoFeasible.length ? (
                alsoFeasible.map((r) => (
                  <button
                    key={r.id}
                    type="button"
                    onClick={() => pickAs(rec, r)}
                    title={`Book ${whenText(rec.date, rec.slot, today)} with ${r.name} — the inspector you book is rechecked alone when it’s saved`}
                    className="-my-2 inline-flex min-h-9 items-center font-semibold text-chart-1 hover:underline"
                  >
                    {r.name}
                  </button>
                ))
              ) : (
                <span className="font-semibold text-text-primary">nobody else</span>
              )}
            </p>
          )}
          {result.alternatives.length > 1 && competing > 0 && (
            <p className="text-[12px] font-medium text-text-secondary">
              {competing === result.alternatives.length
                ? 'Every nearby time is one another customer is waiting to pay for — selling it makes them First Paid Wins.'
                : 'Some times compete with a customer waiting to pay — each option says who.'}
            </p>
          )}
          {result.alternatives.length > 0 && (
            <div className="flex flex-wrap items-center gap-1.5">
              <span className="text-[12.5px] text-text-secondary">{ok ? 'Also free —' : 'Closest times —'}</span>
              {result.alternatives.map((a, i) => (
                <button
                  key={`${a.date}-${a.slot}`}
                  type="button"
                  onClick={() => onPick(a)}
                  className={cn(
                    'inline-flex items-center gap-1.5 rounded-full px-3 py-1.5 text-[12.5px] font-semibold',
                    !ok && i === 0 ? 'bg-chart-1 text-card' : 'border border-border bg-card text-text-primary hover:bg-subtle',
                  )}
                >
                  {!ok && i === 0 && <Star size={11} className="fill-chart-2 text-chart-2" />}
                  {whenText(a.date, a.slot, today)}
                  <span className="font-medium opacity-75">· {a.inspector}</span>
                  {effects[i] && <span className={cn('font-medium', effects[i]!.competes ? (!ok && i === 0 ? 'text-chart-2' : 'text-text-primary') : 'opacity-75')}>· {effects[i]!.text}</span>}
                </button>
              ))}
            </div>
          )}

          {(rec ?? result.alternatives[0]) && (
            <div>
              <button type="button" onClick={() => setCompare((c) => !c)} aria-expanded={compare} className="inline-flex items-center gap-1 text-[12px] font-semibold text-text-secondary hover:text-text-primary">
                Compare inspectors <ChevronDown size={13} className={cn('transition-transform', compare && 'rotate-180')} />
              </button>
              {shown && (
                <div className="mt-2 overflow-x-auto rounded-xl border border-border">
                  <table className="w-full min-w-[560px] border-collapse text-[12px]">
                    <thead>
                      <tr className="bg-subtle/60 text-left text-[11.5px] font-semibold text-text-secondary">
                        <th className="px-3 py-2">Inspector · {whenText(shown.date, shown.slot, today)}</th>
                        <th className="px-3 py-2">Route</th>
                        <th className="px-3 py-2">Waiting to pay</th>

                        <th className="px-3 py-2">Load</th>
                        <th className="px-3 py-2">Status</th>
                      </tr>
                    </thead>
                    <tbody>
                      {shown.compare.map((r) => (
                        <tr key={r.name} className={cn('border-t border-border', !r.feasible && 'text-text-muted')}>
                          <td className={cn('px-3 py-2 font-semibold', r.best ? 'text-chart-1' : r.feasible ? 'text-text-primary' : '')}>{r.name}</td>
                          <td className="px-3 py-2">{r.route}</td>
                          <td className="px-3 py-2">{r.soft}</td>
                          <td className="px-3 py-2">{r.load}</td>
                          <td className="px-3 py-2">
                            <span
                              className={cn(
                                'whitespace-nowrap rounded-full px-2 py-0.5 text-[11px] font-semibold',
                                r.best ? 'bg-chart-1 text-card' : r.feasible ? 'bg-subtle text-text-secondary' : 'bg-fail-muted text-fail',
                              )}
                            >
                              {r.status}
                            </span>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </div>
          )}
        </div>
      )}
      {rec && (alsoFeasible.length > 0 || result.alternatives.length > 0) && (
        <button type="button" onClick={() => setMore((m) => !m)} aria-expanded={more} className="inline-flex min-h-9 items-center gap-1 text-[12.5px] font-semibold text-text-secondary hover:text-text-primary">
          {more ? 'Fewer options' : `More options · ${[result.alternatives.length ? `${result.alternatives.length} other time${result.alternatives.length === 1 ? '' : 's'}` : '', alsoFeasible.length ? `${alsoFeasible.length} other inspector${alsoFeasible.length === 1 ? '' : 's'}` : ''].filter(Boolean).join(' · ')}`}
          <ChevronDown size={13} className={cn('transition-transform', more && 'rotate-180')} />
        </button>
      )}
    </div>
  )
}
