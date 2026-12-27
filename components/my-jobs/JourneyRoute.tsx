'use client'

import { useId, useLayoutEffect, useRef, useState } from 'react'
import type { Journey } from '@/lib/journey-types'
import { cn } from '@/lib/utils'
import s from './my-jobs.module.css'

/**
 * The day's stops, left and right in turn, joined by arrows. The arrows are
 * drawn from where the cards actually sit, so they stay joined on any screen.
 */
export function JourneyRoute({ journey, busy, onAdd, onRemove, onSkip }: { journey: Journey; busy: boolean; onAdd: (leg: number) => void; onRemove: (stop: string) => void; onSkip: (booking: string) => void }) {
  const box = useRef<HTMLDivElement>(null)
  const id = useId()
  const [wires, setWires] = useState<string[]>([])
  const { points, legs } = journey
  const open = !journey.sent

  useLayoutEffect(() => {
    const el = box.current
    if (!el) return
    const draw = () => {
      const o = el.getBoundingClientRect()
      const cards = [...el.querySelectorAll('[data-node]')].map((n) => n.getBoundingClientRect())
      setWires(
        cards.slice(1).map((to, k) => {
          const from = cards[k]
          const right = k % 2 === 0
          const x = (right ? from.right : from.left) - o.left
          const y = from.top + from.height / 2 - o.top
          const reach = Math.max(34, o.width * 0.11)
          const tx = right ? Math.min(to.right - o.left - 26, x + reach) : Math.max(to.left - o.left + 26, x - reach)
          return `M${x} ${y}Q${tx} ${y} ${tx} ${to.top - o.top - 3}`
        }),
      )
    }
    draw()
    const watch = new ResizeObserver(draw)
    watch.observe(el)
    return () => watch.disconnect()
  }, [points])

  return (
    <div className={s.route} ref={box}>
      <svg className={s.wires} aria-hidden="true">
        <defs>
          {[false, true].map((wait) => (
            <marker key={String(wait)} id={`${id}${wait ? 'w' : 'm'}`} viewBox="0 0 10 10" refX="9" refY="5" markerWidth="13" markerHeight="13" markerUnits="userSpaceOnUse" orient="auto">
              <path className={wait ? s.wait : undefined} d="M0 0L10 5L0 10z" />
            </marker>
          ))}
        </defs>
        {wires.map((d, i) => (
          <path key={i} d={d} className={legs[i]?.pending ? s.wait : undefined} markerEnd={`url(#${id}${legs[i]?.pending ? 'w' : 'm'})`} />
        ))}
      </svg>
      {points.map((p, i) => [
        <div key={p.id} data-node className={cn(s.node, i % 2 && s.right, p.kind === 'job' && s.jobN, p.kind === 'pending' && s.pendN)}>
          <i>{i + 1}</i>
          <div className={s.info}>
            <b>{p.title}</b>
            <span>{p.sub}</span>
            {p.kind === 'pending' && <span className={s.tag}>Pending payment</span>}
            {p.kind === 'stop' && open && (
              <button type="button" className={s.link} disabled={busy} onClick={() => onRemove(p.id)}>
                Remove
              </button>
            )}
          </div>
          {p.kind === 'pending' && (
            <button type="button" className={s.skip} disabled={busy} onClick={() => onSkip(p.id)}>
              Skip
            </button>
          )}
        </div>,
        legs[i] && (
          <div key={`${p.id}-leg`} className={cn(s.leg, i % 2 && s.right)}>
            <span className={s.est}>
              {legs[i].km === null ? (
                'Not found on the map'
              ) : (
                <>
                  Maps estimate <b>{legs[i].km} km</b>
                </>
              )}
            </span>
            {open && (
              <button type="button" className={s.plus} disabled={busy} onClick={() => onAdd(i)}>
                + Add a stop
              </button>
            )}
          </div>
        ),
      ])}
    </div>
  )
}
