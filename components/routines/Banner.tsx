'use client'

import { ROUTINES, daysOver, isFinished, openDue, periodText, roundOf, sortRoutines, stepDone } from '@/lib/routines'
import { lastDayOf } from '@/lib/marketing-halves'
import type { MissingSpend } from '@/lib/home-types'
import { useRoutines } from './Routines'

const GO = 'shrink-0 rounded-lg bg-chart-1 px-3.5 text-[12.5px] font-semibold text-background'

/** The lists that are late (on Home: due today too), at the top of the page. */
export function LateBanner() {
  const { routines, today, data, goTo } = useRoutines()
  const { role } = data
  const late = sortRoutines(role, routines, today).filter((r) => !isFinished(r, today) && r.steps.length && (role === 'ceo' ? openDue(role, r, today) <= today : daysOver(role, r, today) > 0))
  if (!late.length) return null
  return (
    <div className="overflow-hidden rounded-card-lg border border-fail bg-fail-muted">
      {late.map((r, i) => {
        const round = roundOf(r, today)
        const over = daysOver(role, r, today)
        const period = periodText(r.kind, round)
        const left = r.steps.filter((s) => !stepDone(s, round)).length
        return (
          <div key={r.id} className={`flex items-center justify-between gap-3 px-4 py-2.5 ${i ? 'border-t border-fail/20' : ''}`}>
            <p className="min-w-0 text-[13.5px] font-semibold text-text-primary">
              {ROUTINES[r.kind].name}
              {period && <span className="ml-1.5 whitespace-nowrap font-medium">{period}</span>}
              <span className="whitespace-nowrap text-[12px] font-medium text-fail max-sm:mt-0.5 max-sm:block sm:ml-2">
                {over ? `${over} ${over === 1 ? 'day' : 'days'} overdue` : 'Due today'} · {left} left
              </span>
            </p>
            <button type="button" onClick={() => goTo(r.kind)} className={`h-8 ${GO}`}>
              Go to it
            </button>
          </div>
        )
      })}
    </div>
  )
}

const monthYear = (ym: string) => new Date(`${ym}-15T12:00:00Z`).toLocaleDateString('en-GB', { month: 'long', year: 'numeric', timeZone: 'UTC' })
const nameOf = (m: MissingSpend) => `${m.line === 'ads_1' ? '1–15' : `16–${lastDayOf(m.ym)}`} ${monthYear(m.ym)}`

/** Which half months still need their spend, and what stays blank until it's in. */
export function MissingStrip({ missing }: { missing: MissingSpend[] }) {
  const { enterMissing } = useRoutines()
  if (!missing.length) return null
  const what = (m: MissingSpend) => [m.ads && 'ad spend', m.alaan && 'Alaan spend'].filter(Boolean).join(' and ')
  const many = missing.length > 1 || (missing[0].ads && missing[0].alaan)
  return (
    <div role="alert" className="flex flex-wrap items-center gap-3 rounded-card-lg border border-border bg-card px-4 py-3">
      <p className="min-w-0 flex-1 basis-64 text-[13.5px] font-semibold text-attention">
        {missing.map((m) => `${nameOf(m)}: ${what(m)}`).join(' · ')} not recorded. Net profit, net profit margin, the cost per inspection and net profit LTV stay blank until {many ? 'they are' : 'it is'} in.
      </p>
      <button type="button" onClick={() => enterMissing(missing[0])} className={`h-9 ${GO}`}>
        Enter it
      </button>
    </div>
  )
}
