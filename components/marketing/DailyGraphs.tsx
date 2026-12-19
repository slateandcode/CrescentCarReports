'use client'

import { useEffect, useRef, useState } from 'react'
import { cn } from '@/lib/utils'

/** Inquiries, cars and revenue for every day of the view, one small line graph each. Lines stop at today. */
const H = 170
const RIGHT = 10
const TOP = 12
const BOTTOM = 26

const money = (v: number) => `AED ${Math.round(v).toLocaleString('en-AE')}`

function DailyGraph({ title, days, values, tone, unit, upto }: { title: string; days: string[]; values: number[]; tone: string; unit: [string, string] | 'money'; upto: number }) {
  const box = useRef<HTMLDivElement>(null)
  const [w, setW] = useState(480)
  const [hover, setHover] = useState<number | null>(null)
  useEffect(() => {
    const el = box.current
    if (!el) return
    const ro = new ResizeObserver(([e]) => setW(Math.round(e.contentRect.width) || 480))
    ro.observe(el)
    return () => ro.disconnect()
  }, [])
  const isMoney = unit === 'money'
  const max = Math.max(...values, 0)
  const rough = Math.max(1, max / 4)
  const mag = 10 ** Math.floor(Math.log10(rough))
  const step = isMoney ? Math.ceil(rough / mag) * mag : Math.ceil(rough)
  const top = step * Math.max(1, Math.ceil(max / step))
  const left = isMoney ? 38 : 26
  const per = (w - left - RIGHT) / days.length
  const x = (i: number) => left + per * (i + 0.5)
  const y = (v: number) => TOP + (1 - v / top) * (H - TOP - BOTTOM)
  const tight = per < 14
  const show = (v: number) => (isMoney ? money(v) : String(v))
  const dayName = (i: number) => new Date(`${days[i]}T12:00:00Z`).toLocaleDateString('en-GB', { weekday: 'short', day: 'numeric', month: 'short', timeZone: 'UTC' })
  const read =
    hover === null
      ? `${show(values.reduce((a, v) => a + v, 0))} in total`
      : `${dayName(hover)}: ${hover >= upto ? 'not yet' : isMoney ? show(values[hover]) : `${values[hover]} ${unit[values[hover] === 1 ? 0 : 1]}`}`
  const shown = values.slice(0, upto)

  return (
    <div className="min-w-0 rounded-card-lg border border-border bg-card p-4">
      <div className="flex items-baseline justify-between gap-2">
        <h3 className="text-[14px] font-semibold text-text-primary">{title}</h3>
        <p className="text-[12px] tabular-nums text-text-secondary">{read}</p>
      </div>
      <div ref={box} className="mt-2">
        <svg
          width={w}
          height={H}
          role="img"
          aria-label={`${title}: ${shown.map((v, i) => `${dayName(i)} ${show(v)}`).join(', ') || 'nothing yet'}`}
          className="block max-w-full touch-pan-y"
          onPointerLeave={() => setHover(null)}
          onPointerMove={(e) => {
            const r = e.currentTarget.getBoundingClientRect()
            const at = ((e.clientX - r.left) / r.width) * w
            setHover(Math.min(days.length - 1, Math.max(0, Math.floor((at - left) / per))))
          }}
        >
          {Array.from({ length: Math.round(top / step) + 1 }, (_, i) => i * step).map((v) => (
            <g key={v}>
              <line x1={left} x2={w - RIGHT} y1={y(v)} y2={y(v)} className="stroke-border" strokeWidth={1} />
              <text x={left - 8} y={y(v) + 3.5} textAnchor="end" fontSize={10.5} className="fill-text-secondary tabular-nums">
                {isMoney && v >= 1000 ? `${v / 1000}k` : v}
              </text>
            </g>
          ))}
          {days.map((d, i) => (
            <text
              key={d}
              x={x(i)}
              y={H - (tight ? 4 : 8)}
              textAnchor={tight ? 'start' : 'middle'}
              transform={tight ? `rotate(-90 ${x(i)} ${H - 4}) translate(0 3)` : undefined}
              fontSize={tight ? 8.5 : 10.5}
              className={cn('tabular-nums', hover === i ? 'fill-text-primary font-semibold' : 'fill-text-secondary')}
            >
              {Number(d.slice(8))}
            </text>
          ))}
          {hover !== null && <line x1={x(hover)} x2={x(hover)} y1={TOP} y2={H - BOTTOM} className="stroke-text-muted" strokeWidth={1} />}
          <g className={tone}>
            <polyline points={shown.map((v, i) => `${x(i)},${y(v)}`).join(' ')} fill="none" stroke="currentColor" strokeWidth={2} strokeLinejoin="round" strokeLinecap="round" />
            {shown.map((v, i) => (
              <circle key={days[i]} cx={x(i)} cy={y(v)} r={hover === i ? 4.5 : per > 18 ? 3 : 2} fill="currentColor" />
            ))}
          </g>
        </svg>
      </div>
    </div>
  )
}

export function DailyGraphs({ from, to, today, leads, jobs }: { from: string; to: string; today: string; leads: string[]; jobs: { date: string; revenue: number }[] }) {
  const days: string[] = []
  for (let t = Date.parse(`${from}T12:00:00Z`); t <= Date.parse(`${to}T12:00:00Z`); t += 86_400_000) days.push(new Date(t).toISOString().slice(0, 10))
  const upto = days.filter((d) => d <= today).length
  const common = { days, upto }
  return (
    <div className="grid gap-3 lg:grid-cols-3">
      <DailyGraph {...common} title="Inquiries per day" values={days.map((d) => leads.filter((l) => l === d).length)} tone="text-chart-1" unit={['inquiry', 'inquiries']} />
      <DailyGraph {...common} title="Cars per day" values={days.map((d) => jobs.filter((j) => j.date === d).length)} tone="text-chart-positive" unit={['car', 'cars']} />
      <DailyGraph {...common} title="Revenue per day" values={days.map((d) => jobs.filter((j) => j.date === d).reduce((a, j) => a + j.revenue, 0))} tone="text-chart-positive" unit="money" />
    </div>
  )
}
