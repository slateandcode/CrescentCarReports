import Link from 'next/link'
import { notFound } from 'next/navigation'
import { ArrowLeft, ExternalLink, MessageCircle } from 'lucide-react'
import { format } from 'date-fns'
import { cn } from '@/lib/utils'
import { requireUser } from '@/lib/auth'
import { dubaiToday, getBookingById, getActiveInspectors } from '@/lib/bookings-data'
import {
  STATUS_LABELS,
  PAYMENT_STATUS_LABELS,
  PAYMENT_METHOD_LABELS,
  balanceDue,
  googleMapsUrl,
  isLongDistance,
  isPendingPayment,
  showsDiscount,
  sourceOptionOf,
  timeLabel,
  aedFromFils,
  areaOf,
  isCashDue,
} from '@/lib/booking-types'
import { B2B_ACCOUNTS, isB2B } from '@/lib/b2b-accounts'
import { getInspectorsLite } from '@/lib/bookings-data'
import { SellerDetailsEditor } from '@/components/bookings/SellerDetailsEditor'
import {
  BookingStatusBadge,
  PaymentStatusBadge,
  ManualBookingTag,
  LongDistanceTag,
} from '@/components/bookings/BookingBadges'
import { BookingDetailField } from '@/components/bookings/BookingDetailField'
import { BookingStatusStepper } from '@/components/bookings/BookingStatusStepper'
import { InspectorAssign } from '@/components/bookings/InspectorAssign'
import { BookingNotesEditor } from '@/components/bookings/BookingNotesEditor'
import { BookingReportAction } from '@/components/bookings/BookingReportAction'
import { StartJobButton } from '@/components/today/StartJobButton'
import { CancelBookingButton } from '@/components/bookings/CancelBookingButton'
import { BTN_SECONDARY } from '@/components/business/PageHeader'
import { jobWhatsAppHref } from '@/components/bookings/v2/jobMessage'
import { CopyBookingDetails } from '@/components/bookings/CopyBookingDetails'
import { bookingSummaryText } from '@/components/bookings/bookingSummary'
import { aedText, dayWord } from '@/components/bookings/v2/bits'

/** "7 Oct 2026, 14:05" in Dubai time (the server runs in UTC). */
const dubaiStamp = (iso: string) =>
  new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit', hour12: false, timeZone: 'Asia/Dubai' }).format(new Date(iso))

export const metadata = { title: 'Booking' }
export const dynamic = 'force-dynamic'

export default async function BookingDetailPage({
  params,
}: {
  params: Promise<{ id: string }>
}) {
  // Inspectors may open their own assigned job (read-only); RLS guarantees they
  // can't load anyone else's. Admins get the full management surface.
  const session = await requireUser()
  const { profile } = session
  const isAdmin = profile.role === 'admin'
  const { id } = await params
  const today = dubaiToday()
  const [booking, inspectors, team] = await Promise.all([
    getBookingById(id),
    isAdmin ? getActiveInspectors() : Promise.resolve([]),
    isAdmin ? getInspectorsLite() : Promise.resolve([]),
  ])
  if (!booking) notFound()
  const b = booking
  const nameOf = (uid: string | null | undefined) => team.find((i) => i.id === uid)?.full_name.split(' ')[0] ?? null
  const pending = isPendingPayment(b)
  const source = sourceOptionOf(b)
  const balance = balanceDue(b)
  const moved = b.original_inspection_date && b.original_slot_time && (b.original_inspection_date !== b.inspection_date || b.original_slot_time !== b.slot_time)

  const vehicle = [b.car_year, b.car_make, b.car_model].filter(Boolean).join(' ')
  const dateText = b.inspection_date
    ? format(new Date(`${b.inspection_date}T00:00:00`), 'EEE, d MMM yyyy')
    : '—'
  const dayLabel = b.inspection_date ? dayWord(b.inspection_date, today) : '—'
  const paidText = b.paid_at ? dubaiStamp(b.paid_at) : null
  // The WhatsApp hand-off to the inspector (automatic dispatch messages nobody) — while the job is still ahead of them.
  const assignee = isAdmin && b.assigned_inspector ? team.find((i) => i.id === b.assigned_inspector) : undefined
  // Full name for "Copy details" (the joined inspector, else the team list).
  const assignedName = b.assigned_inspector ? (b.inspector?.full_name ?? assignee?.full_name ?? null) : null
  const handoff =
    assignee && (b.booking_status === 'paid_new' || b.booking_status === 'time_confirmed') && b.inspection_date >= today
      ? { name: assignee.full_name.split(' ')[0] || assignee.full_name, href: jobWhatsAppHref(assignee.phone, b), auto: Boolean(b.assigned_at && !b.assigned_by) }
      : null

  return (
    <div className="space-y-5">
      <Link
        href={isAdmin ? '/bookings' : '/my-jobs'}
        className="-my-2 inline-flex min-h-9 items-center gap-1.5 text-sm font-medium text-text-secondary hover:text-text-primary"
      >
        <ArrowLeft size={16} /> {isAdmin ? 'Bookings' : 'My Jobs'}
      </Link>

      {/* Header: the car, then when / where / who in one line — the facts a booking is about. */}
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div className="min-w-0">
          <p className="break-all font-mono text-[13px] font-semibold text-text-secondary">{b.id}</p>
          <h1 className="mt-0.5 text-[26px] font-semibold leading-tight tracking-tight text-text-primary sm:text-[30px]">{vehicle}</h1>
          {b.customer_name && <p className="mt-1 text-[14px] text-text-secondary">{b.customer_name}</p>}
          <div className="mt-2.5 flex flex-wrap items-center gap-2">
            <BookingStatusBadge status={b.booking_status} />
            {isAdmin && <PaymentStatusBadge status={b.payment_status} />}
            {isAdmin && b.manual_booking && <ManualBookingTag />}
            {isLongDistance(b.emirate) && <LongDistanceTag />}
          </div>
        </div>
        <div className="flex flex-wrap items-start gap-2.5">
        {/* Admins: the booking as text for WhatsApp / email (price and payment included, so not for inspectors). */}
        {isAdmin && <CopyBookingDetails text={bookingSummaryText(b, assignedName)} />}
        {isAdmin && b.assigned_inspector !== session.id ? (
          <BookingReportAction bookingId={b.id} reportId={b.report_id} />
        ) : (
          // A cancelled job keeps only the way into a report it already has.
          (b.booking_status !== 'cancelled' || Boolean(b.report_id)) &&
          // A payment hold on an inspector isn't their job yet — nothing to start.
          b.assigned_inspector === session.id && (
            // The assigned inspector — or the manager on his own job — starts the
            // report here too, cash gate included (the cash is in their hand).
            <StartJobButton
              today={today}
              holder={profile.full_name}
              job={{
                id: b.id,
                date: b.inspection_date,
                reportId: b.report_id,
                reportStatus: b.booking_status === 'report_sent' ? 'completed' : null,
                cashDue: isCashDue(b) ? Number(b.total_price ?? 0) : null,
                customer: b.customer_name || 'Customer',
                car: vehicle || 'Vehicle',
              }}
            />
          )
        )}
        </div>
      </div>

      {/* The booking at a glance (v515 style): plain labelled values, then the detail below. */}
      <dl className={cn('grid grid-cols-2 gap-2.5 sm:grid-cols-3', isAdmin ? 'lg:grid-cols-5' : 'lg:grid-cols-4')}>
        {/* "Tomorrow" over the full date; further out the date leads and the year sits under it. */}
        <Tile label="Date" value={dayLabel} sub={/^(Today|Tomorrow|Yesterday)$/.test(dayLabel) ? dateText : b.inspection_date?.slice(0, 4)} />
        <Tile label="Time" value={timeLabel(b.slot_time)} sub={b.timing_mode ? TIMING_LABELS[b.timing_mode] : undefined} />
        <Tile label="Area" value={areaOf(b)} sub={b.emirate !== areaOf(b) ? b.emirate : undefined} />
        <Tile
          label="Inspector"
          value={assignedName?.split(' ')[0] ?? (b.assigned_inspector ? 'Assigned' : 'Unassigned')}
          tone={!b.assigned_inspector && b.booking_status !== 'cancelled' ? 'attention' : undefined}
          // Admins change it in the panel on the right (below, on phones) — the tile jumps there.
          action={isAdmin && b.booking_status !== 'cancelled' ? { href: '#assign', label: b.assigned_inspector ? 'Reassign' : 'Assign' } : undefined}
        />
        {isAdmin && <Tile className="col-span-2 sm:col-span-1" label="Total" value={aedText(showsDiscount(b) ? (b.amount_paid ?? 0) / 100 : b.total_price)} sub={`${PAYMENT_METHOD_LABELS[b.payment_method ?? 'online']} · ${PAYMENT_STATUS_LABELS[b.payment_status]}`} />}
        {!isAdmin && <Tile label="Customer" value={b.customer_name || '—'} />}
      </dl>

      {/* Pipeline (admin-managed; inspectors see status via the badge above) */}
      {isAdmin && <BookingStatusStepper bookingId={b.id} current={b.booking_status} />}

      <div className={cn('grid items-start gap-5', isAdmin && 'lg:grid-cols-3')}>
        {/* Main column: one panel, sections split by rules — schedule & payment first, vehicle papers last. */}
        <div className={cn('divide-y divide-border overflow-hidden rounded-card-lg border border-border bg-card', isAdmin && 'lg:col-span-2')}>
          <DetailSection title={isAdmin ? 'Schedule & payment' : 'Schedule'}>
            <dl className="grid gap-x-6 gap-y-3.5 sm:grid-cols-2">
              {!isAdmin && <BookingDetailField label="Date" value={dateText} />}
              {!isAdmin && <BookingDetailField label="Time" value={timeLabel(b.slot_time)} />}
              {moved && (
                <BookingDetailField
                  label="Originally asked for"
                  value={`${format(new Date(`${b.original_inspection_date}T00:00:00`), 'EEE, d MMM yyyy')} · ${timeLabel(b.original_slot_time!)}`}
                />
              )}
              <BookingDetailField
                label="Package"
                value={isAdmin ? `${b.package_name} — ${aedText(b.package_price)}` : b.package_name}
              />
              {isAdmin && (
                <>
                  <BookingDetailField
                    label="Travel fee"
                    value={b.travel_fee > 0 ? aedText(b.travel_fee) : 'None'}
                  />
                  <BookingDetailField
                    label={showsDiscount(b) ? 'List total' : 'Total'}
                    value={aedText(b.total_price)}
                    strong
                  />
                  {showsDiscount(b) && (
                    <>
                      {b.promo_code && (
                        <BookingDetailField label="Promo code" value={b.promo_code} mono />
                      )}
                      <BookingDetailField label="Discount" value={`− ${aedFromFils(b.discount_amount)}`} />
                      <BookingDetailField label="Amount paid" value={aedFromFils(b.amount_paid)} strong />
                    </>
                  )}
                  {/* Cash and invoice jobs are confirmed offline ("manual"), not paid yet — say what's actually owed. */}
                  <BookingDetailField
                    label="Payment"
                    value={
                      b.payment_method === 'cash'
                        ? b.cash_collected_at
                          ? `Cash · collected ${dubaiStamp(b.cash_collected_at)}`
                          : `Cash · ${aedText(b.total_price)} to collect on the day`
                        : b.payment_method === 'invoice'
                          ? `Invoice · billed with the ${isB2B(b.customer_source) ? B2B_ACCOUNTS[b.customer_source].name : 'B2B'} batch`
                          : b.payment_method === 'deposit'
                            ? b.paid_at
                              ? b.balance_paid_at
                                ? `Deposit ${aedText(b.deposit_aed)} + balance (${b.balance_method === 'cash' ? 'cash' : 'online'}) · paid in full`
                                : `Deposit ${aedText(b.deposit_aed)} paid · balance ${aedText(balance)} due after the inspection`
                              : `Deposit ${aedText(b.deposit_aed)} pending`
                            : b.payment_method === 'bank_transfer'
                              ? b.paid_at
                                ? `Bank transfer · confirmed${b.manual_payment_confirmed_at ? ` ${dubaiStamp(b.manual_payment_confirmed_at)}` : ''}`
                                : 'Bank transfer · waiting for the funds'
                              : `${PAYMENT_METHOD_LABELS[b.payment_method ?? 'online']} · ${PAYMENT_STATUS_LABELS[b.payment_status]}`
                    }
                  />
                  <BookingDetailField label="Source" value={source ? `${source.label}${b.source_detail ? ` · ${b.source_detail}` : ''}` : 'Not recorded'} />
                  {pending && (
                    <BookingDetailField
                      label="Pending payment"
                      value={`Nothing reserved · drawn on ${nameOf(b.hold_inspector) ?? '–'} until paid — the first payment for that time wins`}
                      tone="attention"
                    />
                  )}
                  {b.dispatch_review_reason && !b.assigned_inspector && <BookingDetailField label="Dispatch review" value={b.dispatch_review_reason} tone="fail" />}
                  {b.assigned_at && <BookingDetailField label="Assigned" value={`${dubaiStamp(b.assigned_at)} · ${b.assigned_by ? `by ${nameOf(b.assigned_by) ?? 'staff'}` : 'automatic dispatch'}`} />}
                  <BookingDetailField label="Booking status" value={STATUS_LABELS[b.booking_status]} />
                  {paidText && b.payment_method !== 'cash' && b.payment_method !== 'invoice' && <BookingDetailField label="Paid at" value={paidText} />}
                </>
              )}
            </dl>
          </DetailSection>

          <DetailSection title="Customer">
            <dl className="grid gap-x-6 gap-y-3.5 sm:grid-cols-2">
              <BookingDetailField label="Name" value={b.customer_name} />
              <BookingDetailField label="Phone" value={b.customer_phone} href={`tel:${b.customer_phone}`} />
              <BookingDetailField
                label="Email"
                value={b.customer_email}
                href={b.customer_email ? `mailto:${b.customer_email}` : undefined}
              />
            </dl>
          </DetailSection>

          <DetailSection
            title="Location"
            action={
              <a
                href={googleMapsUrl(b)}
                target="_blank"
                rel="noopener noreferrer"
                className="-my-2 inline-flex min-h-9 items-center gap-1 text-[13px] font-semibold text-accent hover:text-accent-hover"
              >
                <ExternalLink size={14} /> Open in Maps
              </a>
            }
          >
            <dl className="grid gap-x-6 gap-y-3.5 sm:grid-cols-2">
              <BookingDetailField label="Emirate" value={b.emirate} />
              <BookingDetailField
                label="Parking"
                value={b.parking_type ? PARKING_LABELS[b.parking_type] : null}
              />
              <BookingDetailField label="Address" value={b.address} />
              {b.location_url && <BookingDetailField label="Exact pin" value="Open the customer’s pin" href={b.location_url} />}
              {b.seller_phone && <BookingDetailField label="Seller / showroom" value={b.seller_phone} href={`tel:${b.seller_phone}`} />}
              {b.additional_notes && (
                <BookingDetailField label="Customer notes" value={b.additional_notes} />
              )}
            </dl>
            {isAdmin && (
              <div className="mt-4 border-t border-border pt-4">
                <p className="mb-2 text-[12.5px] text-text-secondary">
                  {b.details_submitted_at ? 'Already given — correct it here if needed.' : 'Customers paying online are asked for whatever is missing after they pay. If you already have it, record it here.'}
                </p>
                <SellerDetailsEditor bookingId={b.id} sellerPhone={b.seller_phone ?? null} locationUrl={b.location_url ?? null} />
              </div>
            )}
          </DetailSection>

          <DetailSection title="Vehicle">
            <dl className="grid gap-x-6 gap-y-3.5 sm:grid-cols-2">
              <BookingDetailField label="Make" value={b.car_make} />
              <BookingDetailField label="Model" value={b.car_model} />
              <BookingDetailField label="Year" value={b.car_year} />
              <BookingDetailField label="VIN / chassis" value={b.vin} mono />
              <BookingDetailField label="Plate number" value={b.plate_number} />
            </dl>
          </DetailSection>
        </div>

        {/* Right rail — admin controls only: one panel, then the destructive action on its own. */}
        {isAdmin && (
          <aside className="space-y-3 lg:sticky lg:top-20 lg:self-start">
            <div className="divide-y divide-border overflow-hidden rounded-card-lg border border-border bg-card">
              <DetailSection id="assign" title="Assigned inspector">
                <InspectorAssign bookingId={b.id} current={b.assigned_inspector} inspectors={inspectors} />
                {handoff && (
                  <div className="mt-3 border-t border-border pt-3">
                    {handoff.href ? (
                      <a href={handoff.href} target="_blank" rel="noreferrer" className={cn(BTN_SECONDARY, 'w-full justify-center text-chart-positive')}>
                        <MessageCircle size={15} /> Send job to {handoff.name} on WhatsApp
                      </a>
                    ) : (
                      <p className="text-[12.5px] text-text-secondary">{handoff.name} has no phone number on file — add it on their Settings page to send the job on WhatsApp.</p>
                    )}
                    <p className="mt-1.5 text-[12px] leading-snug text-text-secondary">
                      {handoff.auto ? 'Automatic dispatch assigned this and doesn’t message the inspector. ' : ''}Opens WhatsApp with the job details ready to send.
                    </p>
                  </div>
                )}
              </DetailSection>
              <DetailSection title="Internal notes">
                <BookingNotesEditor bookingId={b.id} initial={b.admin_notes ?? ''} />
              </DetailSection>
            </div>

            {/* Kept apart from the panel: the one destructive action on the page. */}
            <CancelBookingButton
              bookingId={b.id}
              reference={b.id}
              status={b.booking_status}
              paid={b.payment_status === 'paid'}
            />
          </aside>
        )}
      </div>
    </div>
  )
}

/** One section of a divided panel — a heading and its fields, no box of its own. */
function DetailSection({ id, title, action, children }: { id?: string; title: string; action?: React.ReactNode; children: React.ReactNode }) {
  return (
    <section id={id} className="scroll-mt-24 p-4 sm:p-5">
      <div className="mb-3 flex items-center justify-between gap-2">
        <h2 className="text-[15px] font-semibold text-text-primary">{title}</h2>
        {action}
      </div>
      {children}
    </section>
  )
}

/** One glance tile: a small caps label over a big value, with an optional quiet line or jump link under it. */
function Tile({ label, value, sub, tone, action, className }: { label: string; value: string; sub?: string; tone?: 'attention'; action?: { href: string; label: string }; className?: string }) {
  return (
    <div className={cn('min-w-0 rounded-card-lg border border-border bg-card px-4 py-3', className)}>
      <dt className="text-[10.5px] font-bold uppercase tracking-[0.06em] text-text-secondary">{label}</dt>
      <dd className={cn('mt-0.5 truncate text-[17px] font-semibold leading-snug tabular-nums', tone === 'attention' ? 'text-attention' : 'text-text-primary')} title={value}>
        {value}
      </dd>
      {sub && <dd className="truncate text-[12px] text-text-secondary">{sub}</dd>}
      {action && (
        <dd>
          <a href={action.href} className="-mb-2 inline-flex min-h-9 items-center text-[12.5px] font-semibold text-chart-1 hover:underline">
            {action.label} →
          </a>
        </dd>
      )}
    </div>
  )
}

const TIMING_LABELS: Record<string, string> = {
  exact: 'Exact time',
  asap: 'ASAP',
  window: 'Time window',
  any: 'Any time',
}

const PARKING_LABELS: Record<string, string> = {
  showroom: 'Showroom',
  outdoor: 'Outdoor parking',
  home: "Seller's home",
}
