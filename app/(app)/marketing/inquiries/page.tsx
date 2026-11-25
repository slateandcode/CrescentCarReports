import Link from 'next/link'
import { ChevronLeft, ChevronRight } from 'lucide-react'
import { requireAdmin } from '@/lib/auth'
import { addDays, dubaiToday, getFirstMarketingMonth, getInquiriesForDay, getLostReasons, getMarketingOverview, isValidDay, searchInquiries, tallyDay } from '@/lib/marketing'
import { loadPeriod } from '@/lib/overview'
import { PeriodControl } from '@/components/home/PeriodControl'
import { FOLLOW_UP_LABEL, LOST_LABEL, SOURCES, formatPhone, needsCallCheck, type LostReason, sourceLabel } from '@/lib/marketing-types'
import { MarketingHeader, Stat, StatGroup, pct } from '@/components/marketing/ui'
import { QuickAddInquiry } from '@/components/marketing/QuickAddInquiry'
import { InquiryColumns, InquiryList } from '@/components/marketing/InquiryList'
import { InquirySearch } from '@/components/marketing/InquirySearch'
import { CopyMessage } from '@/components/marketing/CopyMessage'
import { DayJump } from '@/components/marketing/DayJump'
import { cn } from '@/lib/utils'

export const metadata = { title: 'Daily inquiries · Marketing' }
export const dynamic = 'force-dynamic'

type Show = 'all' | 'follow' | 'booked'

export default async function InquiriesPage({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  await requireAdmin()
  const sp = await searchParams
  const today = dubaiToday()
  // The header's period (shared with every Marketing tab): its totals sit above the day.
  const [period, periodData] = await loadPeriod(sp, getFirstMarketingMonth(), (p) =>
    getMarketingOverview({ start: p.start, end: p.end, previous: p.previous, year: Number(p.anchor.slice(0, 4)) }),
  )
  // Picking a past month/quarter opens on its last day (never after today); ?day= wins.
  const periodLast = addDays(period.end, -1)
  const day = isValidDay(sp.day) && sp.day <= today ? sp.day : sp.period && periodLast < today ? periodLast : today
  const isToday = day === today
  const q = (sp.q ?? '').trim()
  const show: Show = sp.show === 'follow' || sp.show === 'booked' ? sp.show : 'all'

  const [dayList, todayList, lost] = await Promise.all([
    q ? searchInquiries(q) : getInquiriesForDay(day),
    isToday || q ? null : getInquiriesForDay(today),
    getLostReasons(day),
  ])
  const tally = tallyDay(q ? [] : dayList)
  const shown = dayList
    .filter((i) => (show === 'follow' ? i.needs_follow_up : show === 'booked' ? i.effective_outcome === 'booked' : true))

  const link = (patch: Record<string, string | null>) => {
    const p = new URLSearchParams()
    const base: Record<string, string | null> = {
      period: sp.period ? period.kind : null,
      m: sp.period && period.kind !== 'all' ? period.anchor : null,
      day: isToday ? null : day,
      show: show === 'all' ? null : show,
    }
    for (const [k, v] of Object.entries({ ...base, ...patch })) if (v) p.set(k, v)
    return `/marketing/inquiries${p.size ? `?${p}` : ''}`
  }
  const dayLabel = new Date(`${day}T12:00:00+04:00`).toLocaleDateString('en-GB', { weekday: 'short', day: 'numeric', month: 'short' })
  // Daily Google lead report, in the client's format: totals, then every WhatsApp lead's
  // call-back status, worst first (not called → no answer → called) so gaps are on top.
  const google = dayList.filter((i) => i.source === 'google' && !i.is_returning)
  // The agency only reports Google leads — say what's left out, so "0" never reads as broken.
  const notInReport = dayList.filter((i) => i.source !== 'google' || i.is_returning)
  const leftOut = Object.entries(
    notInReport.reduce<Record<string, number>>((acc, i) => {
      const k = i.is_returning ? 'returning customers' : sourceLabel(i.source)
      acc[k] = (acc[k] ?? 0) + 1
      return acc
    }, {}),
  )
    .map(([k, n]) => `${n} ${k}`)
    .join(', ')
  const callbacks = google.filter((i) => needsCallCheck(i.source, i.contact_method))
  const RANK = { not_called_other: 0, prefers_whatsapp: 2, no_answer: 3, called: 4 } as const
  const rank = (i: (typeof google)[number]) => (i.follow_up === null ? 1 : RANK[i.follow_up])
  const callbackLine = (i: (typeof google)[number]) =>
    i.follow_up === null
      ? `${formatPhone(i.phone)} — Not called yet`
      : i.follow_up === 'not_called_other'
        ? `${formatPhone(i.phone)} — Not called (${i.follow_up_note || 'REASON REQUIRED'})`
        : `${formatPhone(i.phone)} — ${FOLLOW_UP_LABEL[i.follow_up]}`
  const agencyText = [
    `GOOGLE LEAD REPORT — ${new Date(`${day}T12:00:00+04:00`).toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year: 'numeric' }).toUpperCase()}`,
    '',
    `Total inquiries: ${google.length}`,
    `Phone inquiries: ${google.filter((i) => i.contact_method === 'call').length}`,
    `WhatsApp inquiries: ${callbacks.length}`,
    ...(callbacks.length ? ['', 'WHATSAPP CALL FOLLOW-UP', ...[...callbacks].sort((a, b) => rank(a) - rank(b)).map(callbackLine)] : []),
  ].join('\n')

  // Count tiles: the total and the three ad channels always; Referral / Other only on a day they happen.
  const countTiles = [
    { label: 'Total inquiries', n: tally.total, color: null },
    ...SOURCES.filter((s) => s.key === 'google' || s.key === 'tiktok' || s.key === 'meta' || tally[s.key] > 0).map((s) => ({ label: s.label, n: tally[s.key], color: s.color })),
  ]

  return (
    <div className="space-y-5">
      <MarketingHeader
        active="inquiries"
        inquiriesToday={(todayList ?? (q ? undefined : dayList))?.length}
        period={period}
        controls={<PeriodControl period={period} basePath="/marketing/inquiries" />}
      />

      {/* The selected period at a glance; the day below is still picked with the day stepper. */}
      <StatGroup title={`${period.label} · all channels`} cols={6}>
        <Stat label="Inquiries" value={String(periodData.all.inquiries)} />
        <Stat label="Google" value={String(periodData.channels.google.inquiries)} />
        <Stat label="TikTok" value={String(periodData.channels.tiktok.inquiries)} />
        <Stat label="Meta" value={String(periodData.channels.meta.inquiries)} />
        <Stat label="Customers" value={String(periodData.all.customers)} />
        <Stat label="Conversion" value={pct(periodData.all.conversion)} note="Inquiries → customers" />
      </StatGroup>

      <div className="flex flex-wrap items-center gap-3">
        {!q && (
          <div className="flex items-center rounded-xl border border-border bg-card p-0.5">
            <Link href={link({ day: addDays(day, -1), open: null })} aria-label="Previous day" className="flex h-9 w-9 items-center justify-center rounded-[10px] text-text-secondary hover:bg-subtle">
              <ChevronLeft size={16} />
            </Link>
            <span className="flex items-baseline gap-2 px-2">
              <span className="text-[13.5px] font-semibold text-text-primary">{isToday ? 'Today' : day === addDays(today, -1) ? 'Yesterday' : dayLabel}</span>
              {/* Phones: the date picker beside it already shows the date. */}
              {(isToday || day === addDays(today, -1)) && <span className="hidden text-xs font-medium text-text-secondary sm:inline">{dayLabel}</span>}
            </span>
            {isToday ? (
              <span className="flex h-9 w-9 items-center justify-center text-text-muted opacity-40">
                <ChevronRight size={16} />
              </span>
            ) : (
              <Link href={link({ day: addDays(day, 1) === today ? null : addDays(day, 1) })} aria-label="Next day" className="flex h-9 w-9 items-center justify-center rounded-[10px] text-text-secondary hover:bg-subtle">
                <ChevronRight size={16} />
              </Link>
            )}
          </div>
        )}
        {/* Jump straight to any past day (v456); never after today. */}
        {!q && <DayJump value={day} max={today} href={link({ day: null, open: null })} param="day" omit={today} label="Go to day" className="w-[160px]" />}
        <div className="w-full sm:ml-auto sm:w-auto">
          <InquirySearch initial={q} />
        </div>
      </div>

      {q ? (
        <div className="space-y-4">
          <p className="text-[13px] text-text-secondary">
            {shown.length} result{shown.length === 1 ? '' : 's'} for “{q}” across all days ·{' '}
            <Link href="/marketing/inquiries" className="font-semibold text-chart-1">
              Back to today
            </Link>
          </p>
          <InquiryList inquiries={shown} openId={sp.open ?? null} showDate />
        </div>
      ) : (
        <>
          <QuickAddInquiry day={day} isToday={isToday} autoFocus={sp.add === '1'} />

          <StatGroup cols={countTiles.length as 4 | 5 | 6}>
            {countTiles.map((t) => (
              <Stat key={t.label} label={t.label} value={String(t.n)} />
            ))}
          </StatGroup>

          {/* The columns' own header: loud (tinted) only while someone is waiting for a call. */}
          <div className={cn('flex flex-wrap items-center gap-x-3 gap-y-2 rounded-xl py-2.5 pl-[18px]', tally.needsFollowUp > 0 ? 'bg-chart-5/10 pr-2.5' : 'pr-0')}>
            <span className={cn('h-2.5 w-2.5 shrink-0 rounded-full', tally.needsFollowUp ? 'bg-chart-5' : 'bg-chart-positive')} />
            <span className="text-[13.5px] font-semibold text-text-primary">
              {tally.needsFollowUp ? `${tally.needsFollowUp} inquir${tally.needsFollowUp === 1 ? 'y needs' : 'ies need'} a follow-up call` : 'Everyone has been followed up'}
            </span>
            {tally.needsFollowUp > 0 && <span className="text-[12.5px] text-text-secondary">logged over 30 min ago, nobody has called yet</span>}
            <div className="ml-auto flex gap-0.5 rounded-[10px] bg-subtle p-[3px]">
              {(
                [
                  ['all', 'All'],
                  ['follow', 'Needs follow-up'],
                  ['booked', 'Booked'],
                ] as [Show, string][]
              ).map(([k, l]) => (
                <Link
                  key={k}
                  href={link({ show: k === 'all' ? null : k })}
                  className={cn('inline-flex min-h-9 items-center rounded-lg px-2.5 text-xs', show === k ? 'bg-card font-semibold text-text-primary shadow-sm' : 'font-medium text-text-secondary')}
                >
                  {l}
                </Link>
              ))}
            </div>
          </div>

          <InquiryColumns inquiries={shown} openId={sp.open ?? null} />

          <div className="grid items-start gap-4 lg:grid-cols-[minmax(0,1fr)_340px] lg:gap-5">
            {/* v515 "Google daily agency update": the message, ready to copy. */}
            <section className="space-y-3 rounded-card-lg border border-border bg-card p-5">
              <div>
                <h2 className="text-[15px] font-semibold text-text-primary">Google daily agency update</h2>
                <p className="mt-0.5 text-xs text-text-secondary">{isToday ? `Today · ${dayLabel}` : dayLabel} · this day’s new Google inquiries</p>
              </div>
              <CopyMessage text={agencyText} />
              {notInReport.length > 0 && (
                <p className="text-[12px] leading-snug text-text-secondary">
                  Not in this report: {leftOut} (the agency only gets Google leads).
                </p>
              )}
            </section>

            {/* How the day's inquiries ended, and why recent ones were lost. */}
            <section className="rounded-card-lg border border-border bg-card p-5">
              <p className="mb-2 text-[10.5px] font-semibold uppercase tracking-[0.06em] text-text-secondary">Outcomes · {isToday ? 'today' : dayLabel}</p>
              <dl className="grid grid-cols-4 gap-2">
                {(
                  [
                    ['Booked', tally.booked, 'text-chart-1'],
                    ['Open', tally.open, 'text-text-primary'],
                    ['Lost', tally.lost, 'text-text-secondary'],
                    ['Returning', tally.returning, 'text-text-primary'],
                  ] as const
                ).map(([l, v, cls]) => (
                  <div key={l} className="min-w-0">
                    <dt className="truncate text-[12px] font-medium text-text-secondary">{l}</dt>
                    <dd className={cn('text-lg font-semibold leading-tight tabular-nums', cls)}>{v}</dd>
                  </div>
                ))}
              </dl>
              <div className="mt-4 border-t border-border pt-3.5">
                <p className="mb-2 text-xs font-semibold text-text-secondary">Why we lost them · last 30 days</p>
                <ul className="space-y-1 text-[12.5px]">
                  {(Object.keys(LOST_LABEL) as LostReason[]).map((r) => (
                    <li key={r} className="flex">
                      <span className="text-text-secondary">{LOST_LABEL[r]}</span>
                      <span className="ml-auto font-semibold text-text-primary tabular-nums">{lost[r]}</span>
                    </li>
                  ))}
                </ul>
              </div>
            </section>
          </div>
        </>
      )}
    </div>
  )
}
