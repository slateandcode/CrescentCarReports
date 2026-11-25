import Link from 'next/link'
import { notFound } from 'next/navigation'
import { ArrowLeft } from 'lucide-react'
import { format } from 'date-fns'
import { requireAdmin } from '@/lib/auth'
import { cn } from '@/lib/utils'
import { getMemberById, getMemberReportCount } from '@/lib/team-data'
import { addDaysISO, dubaiToday, getInspectorBookings, getInspectorBookingCount, getInspectorDayOff } from '@/lib/bookings-data'
import { DayOffSelect } from './DayOffSelect'
import { HomeBaseForm } from './HomeBaseForm'
import { ManagerToggle } from './ManagerToggle'
import { BookingCard } from '@/components/bookings/BookingCard'
import { MemberActions } from '@/components/settings/MemberActions'
import { RoleBadge, MemberStatusBadge } from '@/components/settings/MemberBadges'

// Spelled out by hand: ICU's en-GB short month for September is "Sept".
const MON = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']
/** "7 Oct 2026, 14:05" in Dubai time (the server runs in UTC). */
const dubaiStamp = (iso: string) => {
  const d = new Date(iso)
  const day = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Dubai' }).format(d)
  const time = new Intl.DateTimeFormat('en-GB', { hour: '2-digit', minute: '2-digit', hour12: false, timeZone: 'Asia/Dubai' }).format(d)
  return `${Number(day.slice(8, 10))} ${MON[Number(day.slice(5, 7)) - 1]} ${day.slice(0, 4)}, ${time}`
}

export const metadata = { title: 'Team member' }
export const dynamic = 'force-dynamic'

export default async function MemberPage({ params }: { params: Promise<{ id: string }> }) {
  const session = await requireAdmin()
  const { id } = await params
  const [member, bookings, reportCount, jobCount, dayOff] = await Promise.all([
    getMemberById(id),
    getInspectorBookings(id),
    getMemberReportCount(id),
    getInspectorBookingCount(id),
    getInspectorDayOff(id),
  ])
  if (!member) notFound()
  const isSelf = member.id === session.id
  const ceo = session.access === 'ceo'
  const inspector = member.role === 'inspector'

  // v456 member popup: today's load and the coming week, then everything else.
  const today = dubaiToday()
  const weekEnd = addDaysISO(today, 6)
  const live = (b: (typeof bookings)[number]) => b.booking_status !== 'cancelled' && b.booking_status !== 'pending_payment'
  const week = bookings
    .filter((b) => live(b) && b.inspection_date >= today && b.inspection_date <= weekEnd)
    .sort((a, b) => a.inspection_date.localeCompare(b.inspection_date) || a.slot_time.localeCompare(b.slot_time))
  const jobsToday = week.filter((b) => b.inspection_date === today).length
  const rest = bookings.filter((b) => !week.includes(b))

  return (
    <div className="mx-auto max-w-2xl space-y-7">
      <Link href="/settings" className="-ml-1 -mb-3 inline-flex min-h-[44px] items-center gap-1.5 px-1 text-sm font-medium text-text-secondary hover:text-text-primary">
        <ArrowLeft size={16} /> Settings
      </Link>

      {/* Who they are, how to reach them, then their load — one panel, split by dividers. */}
      <section className="overflow-hidden rounded-card-lg border border-border bg-card">
        <div className="flex items-start gap-4 px-5 pb-4 pt-5">
          <span className="grid h-14 w-14 shrink-0 place-items-center rounded-full bg-subtle text-xl font-semibold uppercase text-text-primary">
            {(member.full_name || member.email).slice(0, 1)}
          </span>
          <div className="min-w-0 flex-1">
            <h1 className="break-words text-[22px] font-semibold leading-tight tracking-tight text-text-primary">{member.full_name}</h1>
            <div className="mt-1.5 flex flex-wrap items-center gap-2">
              <RoleBadge role={member.role} manager={Boolean(member.is_manager)} />
              <MemberStatusBadge status={member.status} />
              {isSelf && <span className="text-xs text-text-secondary">(you)</span>}
            </div>
          </div>
        </div>

        <dl className="grid gap-x-6 gap-y-3 border-t border-border px-5 py-4 sm:grid-cols-2">
          <DetailField label="Email" value={member.email} href={`mailto:${member.email}`} />
          <DetailField label="Phone" value={member.phone || '—'} href={member.phone ? `tel:${member.phone}` : undefined} />
          <DetailField label="Member since" value={format(new Date(member.created_at), 'd MMM yyyy')} />
          <DetailField label="Last active" value={member.last_activity_at ? dubaiStamp(member.last_activity_at) : '—'} />
        </dl>

        {/* Today's load leads; the rest are quieter, split by hairlines. */}
        <dl className="grid grid-cols-2 gap-px border-t border-border bg-border sm:grid-cols-[1.3fr_1fr_1fr_1fr]">
          <Stat label="Jobs today" value={jobsToday} hero className="col-span-2 sm:col-span-1" />
          <Stat label="Next 7 days" value={week.length} />
          <Stat label="Reports" value={reportCount} />
          <Stat label="Assigned jobs" value={jobCount} className="col-span-2 sm:col-span-1" />
        </dl>
      </section>

      {/* Dispatch settings in one panel: day off, home base, and (CEO) the admin role. */}
      <section className="divide-y divide-border overflow-hidden rounded-card-lg border border-border bg-card">
        {/* Weekly day off — Bookings dispatch skips this member on that weekday */}
        <div className="p-5">
          <h2 className="text-[15px] font-semibold text-text-primary">Weekly day off</h2>
          <p className="mb-3 mt-0.5 text-[13px] text-text-secondary">
            Bookings never recommends this member on their day off, and shows them as off in the team schedule.
          </p>
          <DayOffSelect memberId={member.id} current={dayOff} />
        </div>

        {/* Home base — dispatch, the team timeline and travel legs start and end here (031) */}
        {inspector && (
          <div className="p-5">
            <h2 className="text-[15px] font-semibold text-text-primary">Home base</h2>
            <p className="mb-3 mt-0.5 text-[13px] text-text-secondary">
              Where this member&rsquo;s working day starts and ends. Dispatch measures the first drive from here, and the timeline decides whether a gap is long enough to go home.
            </p>
            <HomeBaseForm memberId={member.id} label={member.home_label ?? null} lat={member.home_lat ?? null} lng={member.home_lng ?? null} />
          </div>
        )}

        {/* Admin (is_manager) — CEO only (031) */}
        {ceo && inspector && !isSelf && (
          <div className="p-5">
            <h2 className="text-[15px] font-semibold text-text-primary">Role</h2>
            <p className="mb-3 mt-0.5 text-[13px] text-text-secondary">
              An admin runs Bookings, Cash, Marketing, Operating costs, Alpha and Training review, and keeps their own jobs and salary. Payroll, P&amp;L and Alaan stay with the CEO.
            </p>
            <ManagerToggle memberId={member.id} manager={Boolean(member.is_manager)} />
          </div>
        )}
      </section>

      {/* The coming week (today + 6 days) */}
      <section>
        <div className="mb-2.5 flex items-center justify-between gap-3 px-0.5">
          <h2 className="text-[15px] font-semibold text-text-primary">
            Next 7 days <span className="ml-1 text-[13px] font-normal tabular-nums text-text-secondary">{week.length}</span>
          </h2>
          <Link href={`/bookings?date=${today}&inspector=${member.id}#schedule`} className="inline-flex min-h-[44px] items-center text-sm font-semibold text-accent hover:underline">
            View schedule
          </Link>
        </div>
        {week.length === 0 ? (
          <div className="rounded-card-lg border border-dashed border-border px-6 py-6 text-center text-sm text-text-secondary">Nothing booked for the next 7 days.</div>
        ) : (
          <div className="grid gap-3 sm:grid-cols-2">
            {week.map((b) => (
              <BookingCard key={b.id} booking={b} />
            ))}
          </div>
        )}
      </section>

      {/* Everything else assigned (past jobs, later dates, cancelled) */}
      {rest.length > 0 && (
        <section>
          <h2 className="mb-2.5 px-0.5 text-[15px] font-semibold text-text-primary">
            Other assigned bookings <span className="ml-1 text-[13px] font-normal tabular-nums text-text-secondary">{rest.length}</span>
          </h2>
          <div className="grid gap-3 sm:grid-cols-2">
            {rest.map((b) => (
              <BookingCard key={b.id} booking={b} />
            ))}
          </div>
        </section>
      )}

      {/* Access — kick / reactivate (CEO only) */}
      {ceo && (
        <section className="rounded-card-lg border border-border bg-card p-5">
          <h2 className="text-[15px] font-semibold text-text-primary">Access</h2>
          <p className="mb-3 mt-0.5 text-[13px] text-text-secondary">
            {member.status === 'active'
              ? 'Kicking a member immediately revokes their access and stops them signing back in. You can reactivate them later.'
              : 'This member is suspended and cannot sign in. Reactivate to restore their access.'}
          </p>
          <MemberActions memberId={member.id} status={member.status} isSelf={isSelf} />
        </section>
      )}
    </div>
  )
}

function DetailField({ label, value, href }: { label: string; value: string; href?: string }) {
  return (
    <div className="min-w-0">
      <dt className="text-[12px] font-medium text-text-secondary">{label}</dt>
      <dd className="mt-0.5 break-words text-[14px] tabular-nums text-text-primary">
        {href ? (
          <a href={href} className="hover:text-accent">
            {value}
          </a>
        ) : (
          value
        )}
      </dd>
    </div>
  )
}

/** One load figure; `hero` (jobs today) is the larger one. */
function Stat({ label, value, hero = false, className }: { label: string; value: number; hero?: boolean; className?: string }) {
  return (
    <div className={cn('bg-card px-5 py-3.5', className)}>
      <dt className="text-[12.5px] font-medium text-text-secondary">{label}</dt>
      <dd className={cn('font-semibold leading-tight tracking-tight tabular-nums text-text-primary', hero ? 'text-[30px]' : 'text-[22px]')}>{value}</dd>
    </div>
  )
}
