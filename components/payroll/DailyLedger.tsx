import { Fragment } from 'react'
import { ChevronDown } from 'lucide-react'
import { cn } from '@/lib/utils'
import type { PayDay } from '@/lib/payroll'
import { FALLBACK_KM_PER_JOB } from '@/lib/fuel'
import { LedgerRows } from './LedgerRows'
import { Chip } from '@/components/marketing/ui'
import { DASH, aed0, carDay } from './parts'

/**
 * "Daily pay & company travel" (client mockup v315 / v515): one row per day
 * with a car or travel — date and "3 jobs · 4 travel legs", then jobs,
 * commission, company travel and fuel allowance (Operating costs adds the day's
 * variable cost) — that opens to the jobs and the route (travel legs). Shared
 * by Payroll's person view, My salary and Operating costs. Whole dirhams on
 * screen. Server component: the rows are native <details>, so nothing hydrates.
 */

const nf1 = new Intl.NumberFormat('en-AE', { maximumFractionDigits: 1 })
const km = (v: number) => `${nf1.format(v)} km`
const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December']
const monthName = (ym: string) => `${MONTHS[Number(ym.slice(5, 7)) - 1]} ${ym.slice(0, 4)}`
const round2 = (n: number) => Math.round(n * 100) / 100
const dubaiToday = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Dubai' }).format(new Date())

/** Every YYYY-MM-DD of `ym`, stopping at today (Dubai) in the running month. */
function calendarDays(ym: string): string[] {
  const last = new Date(Date.UTC(Number(ym.slice(0, 4)), Number(ym.slice(5, 7)), 0)).getUTCDate()
  const today = dubaiToday()
  const out: string[] = []
  for (let d = 1; d <= last; d++) {
    const day = `${ym}-${String(d).padStart(2, '0')}`
    if (day > today) break
    out.push(day)
  }
  return out
}

export function DailyLedger({
  days,
  monthLabel,
  perKm,
  rateIsDefault,
  carLabel,
  showPay,
  mode,
  sub,
  title,
  eyebrow,
  controls,
  id,
  allDays,
}: {
  days: PayDay[]
  monthLabel: string
  perKm: number
  rateIsDefault: boolean
  carLabel: string | null
  /** Commission and variable cost (hidden from the manager on someone else's costs). */
  showPay: boolean
  /** 'salary' on Payroll / My salary, 'costs' on Operating costs. */
  mode: 'salary' | 'costs'
  sub?: string
  /** Overrides the heading (Operating costs: "Jobs, commission & company travel"). */
  title?: string
  /** Small label above the heading ("Daily staff cost"). */
  eyebrow?: string
  /** Rendered under the heading — e.g. Operating costs' inspector tabs. */
  controls?: React.ReactNode
  /** Anchor id, for links that jump straight to the section. */
  id?: string
  /**
   * YYYY-MM: list every calendar day of that month (up to today in the running
   * month), days without work greyed "No jobs" (client v456 · My salary). Off
   * by default — Operating costs shows working days only. One month only.
   */
  allDays?: string
}) {
  const jobs = days.reduce((a, d) => a + d.cars.length, 0)
  const led = days.reduce((a, d) => a + d.cars.filter((c) => c.commission !== null).length, 0)
  const commission = days.reduce((a, d) => a + d.commission, 0)
  const totalKm = Math.round(days.reduce((a, d) => a + d.km, 0) * 10) / 10
  const estKm = Math.round(days.reduce((a, d) => a + (d.estimated ? d.km : 0), 0) * 10) / 10
  // A quarter / year / all time spans several months (Operating costs): each month is a heading
  // with its subtotal, and the totals add up day by day — a month can have its own car rate.
  const months = [...new Set(days.map((d) => d.date.slice(0, 7)))]
  const multi = months.length > 1
  // One month: every day uses the same rate, so round once at the end — the same figure as the payslip.
  const allowance = multi ? round2(days.reduce((a, d) => a + d.allowance, 0)) : Math.round(totalKm * perKm * 100) / 100
  const rateText = `AED ${perKm.toFixed(2)} / km${rateIsDefault ? ' (default)' : carLabel ? ` · ${carLabel}` : ''}`
  const allowanceNote = multi && Math.abs(allowance - round2(totalKm * perKm)) > 0.05 ? 'Each month at its car’s rate' : rateText
  // The day's variable cost (commission + fuel) is a company-cost figure: Operating costs only.
  const showVariable = showPay && mode === 'costs'
  const valueCols = 3 + (showPay ? 1 : 0) + (showVariable ? 1 : 0)
  const cols = showVariable
    ? 'sm:grid-cols-[minmax(0,1.4fr)_70px_minmax(0,1fr)_minmax(0,1fr)_minmax(0,1fr)_minmax(0,1fr)_20px]'
    : showPay
      ? 'sm:grid-cols-[minmax(0,1.6fr)_70px_minmax(0,1fr)_minmax(0,1fr)_minmax(0,1fr)_20px]'
      : 'sm:grid-cols-[minmax(0,1.6fr)_70px_minmax(0,1fr)_minmax(0,1fr)_20px]'
  /** The day's figure on phones, where one number fits: pay, the company's cost, or the fuel allowance. */
  const phoneFigure = (d: { commission: number; variable: number; allowance: number }) => (showVariable ? d.variable : showPay ? d.commission : d.allowance)

  // Every calendar day, the working ones from `days` (a no-work day is just its date).
  const rows: (PayDay | string)[] =
    allDays && !multi && days.length > 0
      ? [...new Set([...calendarDays(allDays), ...days.map((d) => d.date)])].sort().map((date) => days.find((d) => d.date === date) ?? date)
      : days

  const tiles = [
    { label: 'Jobs', value: String(jobs), note: showPay ? `${led} earned commission` : `${days.length} working day${days.length === 1 ? '' : 's'}` },
    ...(showPay ? [{ label: 'Commission', value: aed0(commission), note: 'Cars led as primary inspector' }] : []),
    { label: 'Business km', value: km(totalKm), note: estKm > 0 ? `incl. ${km(estKm)} estimated` : 'From trips and the day’s jobs' },
    { label: 'Justified business fuel', value: aed0(allowance), note: allowanceNote },
    ...(showVariable ? [{ label: 'Variable cost', value: aed0(commission + allowance), note: 'Commission + justified fuel', strong: true }] : []),
  ]

  return (
    <section id={id} className="scroll-mt-24 overflow-hidden rounded-card-lg border border-border bg-card">
      <div className="flex flex-wrap items-start justify-between gap-3 px-5 pb-4 pt-5 sm:px-[22px]">
        <div className="min-w-0">
          {eyebrow && <p className="mb-1 text-[11px] font-semibold uppercase tracking-[0.08em] text-text-secondary">{eyebrow}</p>}
          <h2 className="text-base font-semibold leading-tight text-text-primary">{title ?? (mode === 'salary' ? 'Daily pay & company travel' : 'Daily jobs & company travel')}</h2>
          <p className="mt-1 max-w-2xl text-[12.5px] leading-snug text-text-secondary">
            {sub ?? 'One row per working day. Open a day to see its jobs and every travel leg behind the distance.'}
          </p>
        </div>
        <Chip tone="muted">{monthLabel}</Chip>
      </div>
      {controls && <div className="px-5 pb-4 sm:px-[22px]">{controls}</div>}

      {/* The month's totals as one strip split by 1px rules (the grid gaps), not a row of boxes.
          An odd count runs its last figure (the total) full width on phones. */}
      <div className={cn('grid grid-cols-2 gap-px border-t border-border bg-border', tiles.length === 5 ? 'lg:grid-cols-5' : tiles.length === 4 ? 'lg:grid-cols-4' : 'lg:grid-cols-3')}>
        {tiles.map((t, i) => {
          const strong = 'strong' in t && t.strong
          return (
            <div key={t.label} className={cn('min-w-0 bg-card', tiles.length % 2 === 1 && i === tiles.length - 1 && 'col-span-2 lg:col-span-1')}>
              <div className={cn('h-full px-4 py-3 sm:px-5', strong && 'bg-chart-1/[0.06]')}>
                <p className="text-[12px] font-medium text-text-secondary">{t.label}</p>
                <p className={cn('whitespace-nowrap font-semibold tracking-tight text-text-primary tabular-nums', strong ? 'text-[19px]' : 'text-[17px]')}>{t.value}</p>
                <p className="text-[11.5px] leading-snug text-text-secondary">{t.note}</p>
              </div>
            </div>
          )
        })}
      </div>

      {days.length === 0 ? (
        <p className="border-t border-border px-5 py-10 text-center text-[13px] text-text-secondary">No jobs or company travel in {monthLabel}.</p>
      ) : (
        <div className="border-t border-border">
          <div className={cn('hidden gap-3 bg-subtle px-5 py-2.5 text-[10.5px] font-semibold uppercase tracking-[0.06em] text-text-secondary sm:grid sm:px-[22px]', cols)}>
            <span>Day</span>
            <span className="text-right">Jobs</span>
            {showPay && <span className="text-right">Commission</span>}
            <span className="text-right">Business km</span>
            <span className="text-right">Justified fuel</span>
            {showVariable && <span className="text-right">Variable cost</span>}
            <span />
          </div>
          {/* The 5 latest working days; "Show complete breakdown" opens the whole period (LedgerRows). */}
          <LedgerRows
            label={`${days.length} working day${days.length === 1 ? '' : 's'}`}
            items={rows.map((d, i) => ({
              key: typeof d === 'string' ? d : d.date,
              working: typeof d !== 'string',
              node: (() => {
            if (typeof d === 'string') {
              return (
                <div
                  key={d}
                  className={cn('grid grid-cols-[minmax(0,1fr)_auto_20px] items-center gap-3 border-t border-border bg-subtle/25 px-5 py-2 sm:px-[22px]', cols)}
                >
                  <span className="flex min-w-0 flex-wrap items-baseline gap-x-2 gap-y-0.5">
                    <span className="text-[13px] font-medium text-text-muted">{carDay(d)}</span>
                    <span className="text-[11.5px] text-text-muted">No jobs</span>
                  </span>
                  <span className="text-right text-[13px] text-text-muted sm:hidden">{DASH}</span>
                  {Array.from({ length: valueCols }, (_, k) => (
                    <span key={k} aria-hidden className="hidden text-right text-[13px] text-text-muted sm:block">
                      {DASH}
                    </span>
                  ))}
                  <span />
                </div>
              )
            }
            const ym = d.date.slice(0, 7)
            const monthDays = multi && (i === 0 || days[i - 1].date.slice(0, 7) !== ym) ? days.filter((x) => x.date.slice(0, 7) === ym) : null
            return (
              <Fragment key={d.date}>
              {monthDays && (
                <div className={cn('flex flex-wrap items-baseline justify-between gap-x-3 gap-y-0.5 bg-subtle/60 px-5 py-2 sm:px-[22px]', i > 0 && 'border-t border-border')}>
                  <span className="text-[12.5px] font-semibold text-text-primary">{monthName(ym)}</span>
                  <span className="text-[12px] text-text-secondary tabular-nums">
                    {monthDays.reduce((a, x) => a + x.cars.length, 0)} jobs · {km(Math.round(monthDays.reduce((a, x) => a + x.km, 0) * 10) / 10)} ·{' '}
                    <span className="font-semibold text-text-primary">{aed0(round2(monthDays.reduce((a, x) => a + (showVariable ? x.variable : x.allowance), 0)))}</span>
                  </span>
                </div>
              )}
              <details className={cn('group border-t border-border', !multi && 'first:border-t-0')}>
                <summary className={cn('grid cursor-pointer list-none grid-cols-[minmax(0,1fr)_auto_20px] items-center gap-3 px-5 py-3 hover:bg-subtle/40 group-open:bg-subtle/50 sm:px-[22px] [&::-webkit-details-marker]:hidden', cols)}>
                  <span className="min-w-0">
                    <span className="flex flex-wrap items-center gap-1.5">
                      <span className="text-[13.5px] font-semibold text-text-primary">{carDay(d.date)}</span>
                      {d.estimated && <Chip tone="gold">Estimated</Chip>}
                    </span>
                    <span className="mt-0.5 block truncate text-[11.5px] text-text-secondary">
                      {d.cars.length} job{d.cars.length === 1 ? '' : 's'} · {d.legs.length ? `${d.legs.length} travel leg${d.legs.length === 1 ? '' : 's'}` : d.estimated ? 'route not known' : 'no travel'}
                      <span className="sm:hidden"> · {km(d.km)}</span>
                    </span>
                  </span>
                  {/* Phone: the day's money on the right (fuel under pay); desktop: one column each. */}
                  <span className="flex flex-col items-end text-right tabular-nums sm:hidden">
                    <span className={cn('text-[13.5px] font-semibold', phoneFigure(d) ? 'text-text-primary' : 'text-text-muted')}>{phoneFigure(d) ? aed0(phoneFigure(d)) : DASH}</span>
                    {showPay && !showVariable && <span className="text-[11px] text-text-secondary">{aed0(d.allowance)} fuel</span>}
                  </span>
                  <span className="hidden text-right text-[13px] text-text-primary tabular-nums sm:block">{d.cars.length}</span>
                  {showPay && <span className={cn('hidden text-right text-[13px] tabular-nums sm:block', d.commission ? 'text-text-primary' : 'text-text-muted')}>{d.commission ? aed0(d.commission) : DASH}</span>}
                  <span className="hidden text-right text-[13px] text-text-primary tabular-nums sm:block">{km(d.km)}</span>
                  <span className="hidden text-right text-[13px] text-text-primary tabular-nums sm:block">{aed0(d.allowance)}</span>
                  {showVariable && <span className="hidden text-right text-[13px] font-semibold text-text-primary tabular-nums sm:block">{aed0(d.variable)}</span>}
                  <ChevronDown size={16} className="justify-self-end text-text-secondary transition-transform group-open:rotate-180" aria-hidden />
                </summary>

                {/* Jobs and Route as lighter panels, so the open day reads apart from the list around it. */}
                <div className="grid gap-3 border-t border-border bg-subtle/30 px-4 py-3 sm:px-[22px] sm:py-4 md:grid-cols-2 md:gap-4">
                  <div className="min-w-0 rounded-xl border border-border bg-subtle px-3.5 py-3">
                    <p className="mb-1 flex items-baseline justify-between gap-2 text-[12px] font-semibold text-text-primary">
                      Jobs
                      {showPay && <span className="font-normal text-text-secondary">{aed0(d.commission)} commission</span>}
                    </p>
                    {d.cars.length === 0 ? (
                      <p className="text-[12.5px] text-text-secondary">No completed jobs this day.</p>
                    ) : (
                      <ol className="divide-y divide-border">
                        {d.cars.map((c, i) => (
                          <li key={c.reportId} className="flex items-start gap-2.5 py-2">
                            <span className="mt-px w-4 shrink-0 text-right text-[12px] text-text-secondary tabular-nums">{i + 1}</span>
                            <span className="min-w-0 flex-1">
                              <span className="block truncate text-[13px] font-semibold text-text-primary">{c.car}</span>
                              <span className="block truncate text-[11.5px] text-text-secondary">
                                {[c.customer, c.pkg, c.area].filter(Boolean).join(' · ')}
                                {c.ledBy ? ` · with ${c.ledBy.split(' ')[0]}` : ''}
                                {c.shadowedBy.length ? ` · + ${c.shadowedBy.map((n) => n.split(' ')[0]).join(', ')} shadowing` : ''}
                              </span>
                            </span>
                            {showPay && (
                              <span className={cn('shrink-0 text-[12.5px] font-semibold tabular-nums', c.commission === null ? 'text-text-muted' : 'text-text-primary')}>
                                {c.commission === null ? 'Shadow' : aed0(c.commission)}
                              </span>
                            )}
                          </li>
                        ))}
                      </ol>
                    )}
                  </div>

                  <div className="min-w-0 rounded-xl border border-border bg-subtle px-3.5 py-3">
                    <p className="mb-1 flex items-baseline justify-between gap-2 text-[12px] font-semibold text-text-primary">
                      Route
                      <span className="font-normal text-text-secondary">
                        {km(d.km)} · {aed0(d.allowance)} fuel
                      </span>
                    </p>
                    {d.legs.length === 0 ? (
                      <p className="py-2 text-[12.5px] text-text-secondary">
                        {d.estimated
                          ? `Route not known for this day — estimated at ${FALLBACK_KM_PER_JOB} km per job.`
                          : 'No company travel this day (a shadow job rides along with the lead inspector).'}
                      </p>
                    ) : (
                      <>
                        <p className="py-2 text-[12.5px] font-medium leading-relaxed text-text-primary">{d.chain}</p>
                        <ol className="divide-y divide-border border-t border-border">
                          {d.legs.map((l, i) => (
                            <li key={i} className="flex items-start gap-2.5 py-2 text-[12px]">
                              <span className="w-4 shrink-0 text-right text-text-secondary tabular-nums">{i + 1}</span>
                              <span className="min-w-0 flex-1">
                                <span className="block truncate text-text-primary">
                                  {l.from.split(',')[0]} → {l.to.split(',')[0]}
                                </span>
                                <span className="block text-[11px] text-text-secondary">
                                  {l.type}
                                  {l.source === 'manual' ? ' · km typed in' : l.source === 'maps' ? ' · road distance' : ''}
                                </span>
                              </span>
                              <span className="shrink-0 font-semibold text-text-primary tabular-nums">{km(l.km)}</span>
                            </li>
                          ))}
                        </ol>
                      </>
                    )}
                  </div>
                </div>
              </details>
              </Fragment>
            )
              })(),
            }))}
          />
          <div className={cn('grid grid-cols-[minmax(0,1fr)_auto_20px] gap-3 border-t border-border bg-subtle px-5 py-3 text-[13px] font-semibold text-text-primary sm:px-[22px]', cols)}>
            <span>{monthLabel} total</span>
            <span className="flex flex-col items-end text-right tabular-nums sm:hidden">
              <span>{aed0(phoneFigure({ commission, variable: commission + allowance, allowance }))}</span>
              {showPay && !showVariable && <span className="text-[11px] font-normal text-text-secondary">{aed0(allowance)} fuel</span>}
            </span>
            <span className="hidden text-right tabular-nums sm:block">{jobs}</span>
            {showPay && <span className="hidden text-right tabular-nums sm:block">{aed0(commission)}</span>}
            <span className="hidden text-right tabular-nums sm:block">{km(totalKm)}</span>
            <span className="hidden text-right tabular-nums sm:block">{aed0(allowance)}</span>
            {showVariable && <span className="hidden text-right tabular-nums sm:block">{aed0(commission + allowance)}</span>}
            <span />
          </div>
        </div>
      )}
    </section>
  )
}
