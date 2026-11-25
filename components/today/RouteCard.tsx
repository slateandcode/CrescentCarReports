import { Car, Clock, Home, MapPin, Navigation, TriangleAlert } from 'lucide-react'
import type { MyRoute } from '@/lib/my-day'
import { cn } from '@/lib/utils'
import { SectionHead } from './section'

/** Google Maps directions take a destination plus up to 9 waypoints. */
const MAX_STOPS = 10

/**
 * Today's stops still to visit, as one Google Maps directions link: confirmed
 * jobs in route order, minus those whose report is completed or whose planned
 * end (start + duration) has passed. No origin — Maps starts from the phone's
 * own location. Null when nothing is left.
 */
export function routeLink(route: MyRoute, nowMinutes: number) {
  const left = route.stops.filter((s) => !s.done && s.endMin > nowMinutes)
  if (!left.length) return null
  const go = left.slice(0, MAX_STOPS)
  const dest = go[go.length - 1]
  const via = go.slice(0, -1).map((s) => s.place)
  const url =
    `https://www.google.com/maps/dir/?api=1&travelmode=driving&destination=${encodeURIComponent(dest.place)}` +
    (via.length ? `&waypoints=${encodeURIComponent(via.join('|'))}` : '')
  return { url, go, total: left.length }
}

/**
 * "Open today's route in Google Maps" with a one-line preview of the stops
 * ("3 stops · Business Bay → Al Quoz → Al Quoz"). Today only; hidden when no
 * stop is left. One stop left: "Navigate to {area}".
 */
export function TodayRouteLink({ route, today, nowMinutes, className }: { route: MyRoute; today: string; nowMinutes: number; className?: string }) {
  if (route.date !== today) return null
  const link = routeLink(route, nowMinutes)
  if (!link) return null
  const one = link.total === 1
  const count = one ? '1 stop' : link.total > link.go.length ? `First ${link.go.length} of ${link.total} stops` : `${link.total} stops`
  return (
    <div className={cn('flex flex-col gap-2.5 px-4 py-3 sm:flex-row sm:items-center sm:justify-between sm:gap-4 sm:px-5', className)}>
      <p className="min-w-0 truncate text-[13px] text-text-secondary">
        <span className="font-semibold text-text-primary">{count}</span> · {link.go.map((s) => s.area).join(' → ')}
      </p>
      <a href={link.url} target="_blank" rel="noreferrer" className="btn-secondary w-full shrink-0 px-3.5 text-center text-[14px] sm:w-auto sm:whitespace-nowrap">
        <Navigation size={16} />
        {one ? `Navigate to ${link.go[0].area}` : 'Open today’s route in Google Maps'}
      </a>
    </div>
  )
}

/**
 * The day's route (v456): when to leave, the drive to each job, whether to go
 * home or wait nearby between jobs, and the drive home — the same plan the
 * admin timeline and dispatch use. Travel only ever goes to CONFIRMED jobs.
 * Today's route leads with the whole-day Google Maps link (`nowMinutes`).
 * `bare` drops the panel: it then sits inside the day's own panel (My Jobs),
 * never a card inside a card — and that panel shows the Maps link itself.
 */
export function RouteCard({ route, title, today, nowMinutes, bare = false }: { route: MyRoute; title: string; today: string; nowMinutes?: number; bare?: boolean }) {
  const km = route.km ? `${route.km} km driving` : 'Route estimate'
  const body = (
    <>
      {!bare && nowMinutes != null && <TodayRouteLink route={route} today={today} nowMinutes={nowMinutes} className="border-b border-border" />}
      {bare && (
        <p className="flex flex-wrap items-baseline justify-between gap-x-3 px-4 pt-1 text-[13px] sm:px-5">
          <span className="font-semibold text-text-primary">{title}</span>
          <span className="tabular-nums text-text-secondary">{km}</span>
        </p>
      )}
      <ol className="px-4 py-2.5 sm:px-5">
        {route.steps.map((s, i) => (
          <li key={i} className="flex gap-3 py-1.5">
            <span className="w-[64px] shrink-0 pt-0.5 text-[12.5px] font-semibold tabular-nums text-text-secondary">{s.at}</span>
            <span className={cn('mt-0.5 flex h-5 w-5 shrink-0 items-center justify-center rounded-full', s.kind === 'job' ? 'bg-chart-1 text-card' : 'bg-subtle text-text-secondary')}>
              {s.kind === 'job' ? <MapPin size={11} /> : s.kind === 'home' ? <Home size={11} /> : s.kind === 'wait' ? <Clock size={11} /> : <Car size={11} />}
            </span>
            <span className="min-w-0">
              <span className={cn('block text-[13.5px] leading-snug', s.kind === 'job' ? 'font-semibold text-text-primary' : 'text-text-secondary', s.warn && 'text-fail')}>
                {s.warn && <TriangleAlert size={12} className="mr-1 inline" />}
                {s.text}
              </span>
              {s.detail && <span className="block text-[12px] leading-snug text-text-secondary">{s.detail}</span>}
            </span>
          </li>
        ))}
      </ol>
      {route.warnings.length > 0 && (
        <div className="space-y-1.5 border-t border-border px-4 py-3 sm:px-5">
          {route.warnings.map((w) => (
            <p key={w} className="flex items-center gap-1.5 text-[12.5px] font-medium text-fail">
              <TriangleAlert size={13} className="shrink-0" /> {w}
            </p>
          ))}
        </div>
      )}
    </>
  )
  if (bare) return <div className="pb-1">{body}</div>
  return (
    <section>
      <SectionHead title={title} right={km} />
      <div className="overflow-hidden rounded-card-lg border border-border bg-card">{body}</div>
    </section>
  )
}
