import Link from 'next/link'
import { Plus, CalendarX, MapPin, UserCog } from 'lucide-react'
import { format } from 'date-fns'
import { BookingFilters } from './BookingFilters'
import { BookingStatusBadge, PaymentStatusBadge, ManualBookingTag, LongDistanceTag } from './BookingBadges'
import { aedFromFils, isLongDistance, isPendingPayment, showsDiscount, timeLabel, type BookingWithInspector } from '@/lib/booking-types'
import { cn } from '@/lib/utils'
import { CopyBookingDetails } from './CopyBookingDetails'
import { bookingSummaryText } from './bookingSummary'
import { aedText } from './v2/bits'

/**
 * The bookings list (status filter + date range + rows). One panel of aligned
 * rows rather than a grid of identical cards: when (date · time) leads every
 * row, the vehicle and customer carry it, and the money sits right-aligned so
 * the column scans. Admins see payment, total and the inspector; an inspector's
 * read-only list hides them (no revenue, no other inspectors).
 */
export function BookingList({
  bookings,
  total = bookings.length,
  moreHref,
  isAdmin,
  hasQuery,
}: {
  bookings: BookingWithInspector[]
  /** How many match in all, when `bookings` is only the first page of them. */
  total?: number
  /** Where "Show all" goes when the list is cut short. */
  moreHref?: string
  isAdmin: boolean
  hasQuery: boolean
}) {
  const cut = total > bookings.length
  return (
    <>
      <BookingFilters />

      <p className="text-[12.5px] text-text-secondary">
        {cut && <span className="tabular-nums">First {bookings.length.toLocaleString('en-US')} of </span>}
        <span className="font-semibold text-text-primary tabular-nums">{total.toLocaleString('en-US')}</span> {total === 1 ? 'booking' : 'bookings'}
      </p>

      {bookings.length === 0 ? (
        <div className="flex flex-col items-center justify-center rounded-card-lg border border-border bg-card px-6 py-14 text-center">
          <CalendarX size={26} className="text-text-muted" />
          <h3 className="mt-3 text-base font-semibold text-text-primary">
            {hasQuery ? 'No matching bookings' : isAdmin ? 'No bookings yet' : 'No jobs assigned yet'}
          </h3>
          <p className="mt-1 max-w-xs text-[13px] text-text-secondary">
            {hasQuery
              ? 'Try a different status or date range.'
              : isAdmin
                ? 'Paid website bookings appear here automatically — or add a phone booking.'
                : 'Inspections assigned to you will show up here.'}
          </p>
          {!hasQuery && isAdmin && (
            <Link href="/bookings#check" className="btn-primary mt-5">
              <Plus size={18} />
              Add booking
            </Link>
          )}
        </div>
      ) : (
        <div className="overflow-hidden rounded-card-lg border border-border bg-card">
          <div
            aria-hidden
            className={cn(
              'hidden border-b border-border bg-subtle/50 px-5 py-2 text-[11.5px] font-semibold text-text-secondary md:grid md:gap-x-5',
              isAdmin ? cn(GRID_ADMIN, COPY_GUTTER) : GRID_PLAIN,
            )}
          >
            <span className="[grid-area:when]">When</span>
            <span className="[grid-area:main]">Vehicle · customer</span>
            <span className="[grid-area:meta]">{isAdmin ? 'Place · inspector' : 'Place'}</span>
            <span className="[grid-area:badges]">Status</span>
            <span className="text-right [grid-area:amount]">{isAdmin ? 'Amount · ref' : 'Ref'}</span>
          </div>
          <ul className="divide-y divide-border">
            {bookings.map((b) => (
              <li key={b.id} className="relative">
                <BookingRow booking={b} isAdmin={isAdmin} />
                {/* Beside the row link, not inside it (no button within an <a>): phones at the
                    end of the place / ref line, desktop in its own gutter after Amount · ref. */}
                {isAdmin && (
                  <CopyBookingDetails
                    variant="icon"
                    text={bookingSummaryText(b, b.inspector?.full_name ?? null)}
                    className="absolute bottom-1.5 right-2 sm:right-3 md:bottom-auto md:top-1/2 md:-translate-y-1/2"
                  />
                )}
              </li>
            ))}
          </ul>
          {cut && moreHref && (
            <Link href={moreHref} scroll={false} className="flex min-h-11 items-center justify-center border-t border-border text-[13px] font-semibold text-chart-1 hover:bg-subtle/50">
              Show all {total.toLocaleString('en-US')} bookings
            </Link>
          )}
        </div>
      )}
    </>
  )
}

/* Phones: when | vehicle+customer | amount, with status and place/inspector beneath.
   From md: one line per booking, columns shared with the header above. */
const GRID_BASE =
  "grid-cols-[58px_minmax(0,1fr)_auto] [grid-template-areas:'when_main_amount'_'when_badges_badges'_'when_meta_meta'] md:[grid-template-areas:'when_main_meta_badges_amount']"
const GRID_ADMIN = `${GRID_BASE} md:grid-cols-[84px_minmax(0,1.5fr)_minmax(0,1fr)_minmax(0,1.25fr)_112px]`
const GRID_PLAIN = `${GRID_BASE} md:grid-cols-[84px_minmax(0,1.5fr)_minmax(0,1fr)_minmax(0,1fr)_112px]`
/** Admin rows end in the copy-details button: header and rows keep this much clear on the right from md. */
const COPY_GUTTER = 'md:pr-14'

function BookingRow({ booking: b, isAdmin }: { booking: BookingWithInspector; isAdmin: boolean }) {
  const date = b.inspection_date ? format(new Date(`${b.inspection_date}T00:00:00`), 'd MMM') : ''
  const vehicle = [b.car_year, b.car_make, b.car_model].filter(Boolean).join(' ')

  return (
    <Link
      href={`/bookings/${b.id}`}
      className={cn('grid gap-x-3 gap-y-1.5 px-4 py-3 transition-colors hover:bg-subtle/50 sm:px-5 md:items-center md:gap-x-5', isAdmin ? cn(GRID_ADMIN, COPY_GUTTER) : GRID_PLAIN)}
    >
      <div className="tabular-nums [grid-area:when]">
        <p className="text-[13.5px] font-semibold leading-tight text-text-primary">{date}</p>
        {/* Any quarter hour since 032 — the five website slots' labels alone left 10:15 blank. */}
        <p className="mt-0.5 whitespace-nowrap text-[12px] text-text-secondary">{timeLabel(b.slot_time)}</p>
      </div>

      <div className="min-w-0 [grid-area:main]">
        <p className="flex items-center gap-2">
          <span className="min-w-0 text-[14px] font-semibold leading-snug text-text-primary md:truncate">{vehicle}</span>
          {isPendingPayment(b) && <span title="Pending payment — nothing reserved" className="inline-block h-2 w-2 shrink-0 rounded-full bg-attention" />}
        </p>
        {/* Phones wrap rather than cut the number off — it's what staff call. */}
        <p className="text-[12.5px] text-text-secondary md:truncate">
          {b.customer_name}
          {/* Phones: the number on its own line (no dangling "·"); desktop: one line. */}
          <span className="block whitespace-nowrap tabular-nums md:inline">
            <span className="hidden md:inline"> · </span>
            {b.customer_phone}
          </span>
        </p>
      </div>

      <div className={cn('flex min-w-0 flex-wrap items-center gap-x-3 gap-y-0.5 text-[12.5px] text-text-secondary [grid-area:meta] md:flex-col md:items-start', isAdmin && 'pr-10 md:pr-0')}>
        <span className="inline-flex items-center gap-1.5">
          <MapPin size={13} className="shrink-0 text-text-muted" />
          {b.emirate}
          {isLongDistance(b.emirate) && <LongDistanceTag />}
        </span>
        {isAdmin && (
          <span className={cn('inline-flex min-w-0 items-center gap-1.5', !b.inspector && 'text-text-primary')}>
            <UserCog size={13} className="shrink-0 text-text-muted" />
            <span className="truncate">{b.inspector?.full_name ?? 'Unassigned'}</span>
          </span>
        )}
        <span className="font-mono text-[11.5px] md:hidden">{b.id}</span>
      </div>

      <div className="flex flex-wrap items-center gap-1.5 [grid-area:badges]">
        <BookingStatusBadge status={b.booking_status} />
        {isAdmin && <PaymentStatusBadge status={b.payment_status} />}
        {isAdmin && b.manual_booking && <ManualBookingTag />}
      </div>

      <div className={cn('text-right [grid-area:amount]', !isAdmin && 'hidden md:block')}>
        {isAdmin &&
          (showsDiscount(b) ? (
            <>
              <p className="text-[14px] font-semibold text-text-primary tabular-nums">{aedFromFils(b.amount_paid)}</p>
              <p className="flex flex-wrap items-center justify-end gap-1 text-[11.5px]">
                <span className="text-text-muted line-through tabular-nums">{aedText(b.total_price)}</span>
                <span className="rounded bg-accent/10 px-1.5 py-px font-medium text-accent">{b.promo_code ?? 'Discount'}</span>
              </p>
            </>
          ) : (
            <p className="whitespace-nowrap text-[14px] font-semibold text-text-primary tabular-nums">{aedText(b.total_price)}</p>
          ))}
        <p className="hidden font-mono text-[11.5px] text-text-secondary md:block">{b.id}</p>
      </div>
    </Link>
  )
}
