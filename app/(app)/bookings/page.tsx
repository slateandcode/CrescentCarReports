import { requireUser } from '@/lib/auth'
import { dubaiToday, getAssignContext, getBookingsBoard, getTeamSchedule } from '@/lib/bookings-data'
import { IS_DEMO } from '@/lib/env'
import { redirect } from 'next/navigation'
import { FinishBookingProvider, NewBookingButton } from '@/components/bookings/v2/FinishBooking'
import { QuickAvailability } from '@/components/bookings/v2/QuickAvailability'
import { JumpBar } from '@/components/bookings/v2/JumpBar'
import { NotificationRule, SlotSummary, StaffLegend } from '@/components/bookings/v2/BookingsV591'
import { TodayBoard } from '@/components/bookings/v2/TodayBoard'
import { TeamSchedule } from '@/components/bookings/v2/TeamSchedule'
import { AssignPanel } from '@/components/bookings/v2/AssignPanel'
import { BoardAutoRefresh } from '@/components/bookings/v2/BoardAutoRefresh'
import { laneOrder } from '@/components/bookings/v2/laneTones'
import { GHOST_BTN } from '@/components/bookings/v2/v591Styles'
import { JOB_TYPE_LABELS, jobTypeOf, sourceOptionFromParam } from '@/lib/booking-types'
import { bookingsRole } from '@/lib/bookings-access'

export const metadata = { title: 'Bookings' }
export const dynamic = 'force-dynamic'

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/

export default async function BookingsPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | undefined>>
}) {
  // The client's Bookings page (23 Dec 2026), in its order: the jump row, Quick availability, slots left,
  // the inspector legend and daily team schedule, then the payment panels and the notification rule.
  // Inspectors who aren't trainees get it too (read-only schedule, no dispatch); trainees keep My Jobs.
  // Customer updates and Dispatch review appear only while there's something to act on.
  const [session, sp] = await Promise.all([requireUser(), searchParams])
  const { profile } = session
  // Preview mode only: ?as=inspector shows the demo inspector's My Jobs.
  const previewing = IS_DEMO && profile.role === 'admin' && sp.as === 'inspector'
  if (previewing) redirect('/my-jobs?as=inspector')
  const role = await bookingsRole(session)
  if (!role) redirect('/my-jobs')
  const manager = role === 'manager'
  const viewer = manager ? null : session.id

  const today = dubaiToday()
  const scheduleDate = sp.date && DATE_RE.test(sp.date) && !Number.isNaN(Date.parse(sp.date)) ? sp.date : today
  // Marketing → "Create booking": ?enquiry=1&phone=…&source=… prefills the enquiry.
  const leadSource = sourceOptionFromParam(sp.source, sp.attribution)
  const lead = sp.enquiry && sp.phone ? { phone: sp.phone.slice(0, 32), sourceKey: leadSource?.key ?? null, sourceLabel: leadSource?.label ?? null } : null

  const [board, schedule, assign] = await Promise.all([getBookingsBoard(viewer), getTeamSchedule(scheduleDate, viewer), manager && sp.assign ? getAssignContext(sp.assign) : null])

  const closeParams = new URLSearchParams()
  for (const [k, v] of Object.entries(sp)) if (v && k !== 'assign') closeParams.set(k, v)
  const closeHref = `/bookings${closeParams.size ? `?${closeParams}` : ''}`
  const order = laneOrder(schedule.plans.map((p) => p.crew))
  const otherDay = scheduleDate !== today ? new Date(`${scheduleDate}T12:00:00Z`).toLocaleDateString('en-GB', { weekday: 'short', day: 'numeric', month: 'short', timeZone: 'UTC' }) : null

  // The page's parts; the last two chips only while there's one (an inspector's row is the first three).
  const races = new Set(board.awaiting.flatMap((a) => (a.group ? [a.group.key] : []))).size
  const taken = board.awaiting.filter((a) => !a.group && a.state === 'taken').length
  const jumps = [
    { id: 'check', label: 'Check' },
    { id: 'schedule', label: 'Timetable' },
    ...(manager && board.review.length ? [{ id: 'dispatch', label: 'Dispatch', count: board.review.length }] : []),
    { id: 'awaiting', label: 'Pending', count: board.awaiting.filter((a) => !a.group && a.state !== 'taken').length },
    ...(manager && races ? [{ id: 'fpw', label: 'Paid first', count: races }] : []),
    ...(manager && taken ? [{ id: 'taken', label: 'Time taken', count: taken }] : []),
  ]

  return (
    <FinishBookingProvider today={today} openOnLoad={sp.new === '1'}>
      {/* Once a minute, only while nobody is mid-task (no dialog open, no field focused or half-typed). */}
      <BoardAutoRefresh />
      <div className="space-y-3">
        <div className="flex flex-wrap items-end justify-between gap-x-5 gap-y-3 pb-0.5">
          <div className="min-w-0">
            <h1 className="text-[27px] font-bold leading-tight tracking-[-0.03em] text-text-primary">Bookings</h1>
            <p className="hidden text-[13px] leading-[1.55] text-text-secondary sm:block">Check the customer&apos;s requested time in seconds. Only collect booking details after they agree.</p>
          </div>
          {/* Not on the client's drawing, but it's the only way to add a booking without checking a time first. */}
          <NewBookingButton label="Manual booking" className={GHOST_BTN} />
        </div>
        <JumpBar key={jumps.map((j) => j.id).join()} items={jumps} />
        <QuickAvailability today={today} lead={lead} />
        <SlotSummary capacity={otherDay ? schedule.capacity : board.capacity} order={order} awaiting={board.awaiting.length} dayLabel={otherDay} />
        <StaffLegend team={schedule.plans.map((p) => ({ id: p.crew.id, name: p.crew.name }))} order={order} />
        <TeamSchedule data={schedule} today={today} inspector={sp.inspector ?? null} manager={manager} />
        <div id="waiting" className="scroll-mt-32 pt-1">
          <TodayBoard board={board} params={sp} manager={manager} />
        </div>
        <NotificationRule />
      </div>

      {assign && (
        <AssignPanel
          key={assign.booking.id}
          booking={{
            id: assign.booking.id,
            customer_name: assign.booking.customer_name,
            customer_phone: assign.booking.customer_phone,
            address: assign.booking.address,
            emirate: assign.booking.emirate,
            location_lat: assign.booking.location_lat,
            location_lng: assign.booking.location_lng,
            inspection_date: assign.booking.inspection_date,
            slot_time: assign.booking.slot_time,
            total_price: assign.booking.total_price,
            paid_at: assign.booking.paid_at,
            assigned_inspector: assign.booking.assigned_inspector,
            car_year: assign.booking.car_year,
            car_make: assign.booking.car_make,
            car_model: assign.booking.car_model,
            payment_method: assign.booking.payment_method,
            deposit_aed: assign.booking.deposit_aed ?? null,
            balance_paid_at: assign.booking.balance_paid_at ?? null,
            cash_collected_at: assign.booking.cash_collected_at,
            jobLabel: JOB_TYPE_LABELS[jobTypeOf(assign.booking)],
          }}
          job={assign.item}
          candidates={assign.candidates}
          phones={Object.fromEntries(board.team.map((i) => [i.id, i.phone ?? '']))}
          queuePos={assign.queuePos}
          today={today}
          closeHref={closeHref}
        />
      )}
    </FinishBookingProvider>
  )
}
