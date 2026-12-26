'use server'

import { revalidatePath } from 'next/cache'
import { redirect } from 'next/navigation'
import { createClient, createServiceClient, isServiceConfigured } from '@/lib/supabase/server'
import { IS_DEMO } from '@/lib/env'
import { demoChanged } from '@/lib/demo-changed'
import { getSessionUser } from '@/lib/auth'
import { generatePublicId } from '@/lib/utils'
import { computeCounts, seedDefaultChecklist } from '@/lib/report-utils'
import { PACKAGES } from '@/lib/report-templates'
import { EMIRATES } from '@/lib/options'
import {
  BOOKING_STATUSES,
  JOB_MINUTES,
  PAYMENT_METHODS,
  SOURCE_LABELS,
  TRAVEL_FEE_AED,
  dubaiInstant,
  hmToMinutes,
  isCashDue,
  isPendingMethod,
  isLongDistance,
  isQuarterHour,
  jobTypeOf,
  JOB_TYPE_LABELS,
  timeLabel,
  type Booking,
  type BookingJobType,
  type BookingPaymentMethod,
  type BookingSource,
  type BookingStatus,
  type PaymentStatus,
  type SlotTime,
  type SourceAttribution,
  type TimingMode,
} from '@/lib/booking-types'
import { isB2B } from '@/lib/b2b-accounts'
import { alternativeTextFor, bestInspectorFor, checkMove, getInspectorsLite, inquirySourceFor, queueNotice, quickCheck, type AvailabilityView } from '@/lib/bookings-data'
import { bookingsRole } from '@/lib/bookings-access'
import { ACTIVE_STATUSES, runAutoDispatch } from '@/lib/schedule-data'
import { noticeMessage } from '@/lib/customer-notices'
import { guessEmirate } from '@/lib/dispatch'
import { pinFromLink, resolvePlace } from '@/lib/place-ai'
import { mapsLinkIn } from '@/lib/maps-link'
import { pointFor, type ResolvedPlace } from '@/lib/place-types'
import { allowAiCall } from '@/lib/ai-rate-limit'
import { linkReportToSession } from '@/lib/training'
import type { Timing } from '@/lib/scheduling'
import type { PackageType } from '@/lib/report-types'

export interface BookingActionResult {
  ok: boolean
  error?: string
  /** New booking reference (createManualBooking). */
  id?: string
  /** First name of the inspector the request is drawn on / the job went to. */
  inspectorName?: string
  /** A new unpaid request on capacity other customers are waiting to pay for: they're First Paid Wins (names). */
  fpwWith?: string[]
  /** createManualBooking: false = the booking was made but the seller's number / Maps link didn't save. */
  detailsSaved?: boolean
  /** createReportFromBooking: a cash job — confirm collection before starting. */
  code?: 'CASH_GATE'
}

const DEMO_ERROR = 'Preview mode — connect Supabase to manage bookings.'

/** A database call that needs a migration this database doesn't have yet (function or column missing). */
const needsMigration = (e: { code?: string; message?: string } | null) =>
  !!e && (e.code === 'PGRST202' || e.code === '42883' || e.code === 'PGRST204' || /schema cache|does not exist/i.test(e.message ?? ''))

/** Admin gate shared by every booking write. Returns null with no session/role. */
async function requireAdminSession() {
  const session = await getSessionUser()
  if (!session || session.profile.role !== 'admin') return null
  return session
}

/**
 * v591: inspectors (not trainees) run the Bookings page too — Quick
 * availability, manual bookings and cancelling pending payments. CEO and Admin
 * (Khalid) keep everything else (moves, transfers, dispatch).
 */
async function requireBookingsSession() {
  const session = await getSessionUser()
  if (!session) return null
  return (await bookingsRole(session)) ? session : null
}

function revalidateBooking(id?: string) {
  revalidatePath('/bookings')
  revalidatePath('/my-jobs')
  if (id) revalidatePath(`/bookings/${id}`)
  revalidatePath('/dashboard')
  void demoChanged()
}

/**
 * Admin: move a booking along the §9 pipeline. Choosing 'cancelled' stamps
 * cancelled_at and flips a 'paid' payment to 'refunded' (the status label
 * covers both Cancelled and Refunded).
 */
export async function updateBookingStatus(
  id: string,
  status: BookingStatus,
): Promise<BookingActionResult> {
  if (IS_DEMO) return { ok: false, error: DEMO_ERROR }
  if (!BOOKING_STATUSES.includes(status)) return { ok: false, error: 'Invalid status.' }
  const session = await requireAdminSession()
  if (!session) return { ok: false, error: 'Only admins can update bookings.' }

  const supabase = await createClient()
  const { data: found } = await supabase
    .from('bookings')
    .select('payment_status, booking_status, assigned_inspector, inspection_date, slot_time, customer_source, package_id')
    .eq('id', id)
    .maybeSingle()
  if (!found) return { ok: false, error: 'Booking not found.' }
  const existing = found as Pick<Booking, 'payment_status' | 'booking_status' | 'assigned_inspector' | 'inspection_date' | 'slot_time' | 'customer_source' | 'package_id'>

  const update: Record<string, unknown> = { booking_status: status }
  if (status === 'cancelled') {
    update.cancelled_at = new Date().toISOString()
    if (existing.payment_status === 'paid') update.payment_status = 'refunded'
  } else if (existing.booking_status === 'cancelled') {
    // Reopening a cancelled booking: clear the cancellation stamp and undo the
    // exact paid→refunded flip the cancel did (only that — a booking cancelled
    // while pending/failed/manual keeps whatever payment status it had).
    update.cancelled_at = null
    if (existing.payment_status === 'refunded') update.payment_status = 'paid'
  }

  // Reopening (cancelled → active) or a manual override of a payment hold puts
  // the job back on its inspector's day. While it was off, that time may have
  // gone to someone else — keep the inspector only if they're still free, else
  // hand the job to automatic dispatch (never a double booking).
  const activating = ACTIVE_STATUSES.includes(status) && !ACTIVE_STATUSES.includes(existing.booking_status)
  let redispatch = activating && !existing.assigned_inspector
  if (activating && existing.assigned_inspector && isServiceConfigured()) {
    const { data: free, error: freeErr } = await createServiceClient().rpc('inspector_is_free', {
      p_inspector: existing.assigned_inspector,
      p_date: existing.inspection_date,
      p_start: hmToMinutes(existing.slot_time),
      p_dur: JOB_MINUTES[jobTypeOf(existing)],
      p_exclude: id,
    })
    if (!freeErr && free === false) {
      Object.assign(update, { assigned_inspector: null, hold_inspector: null, assigned_at: null, assigned_by: null })
      redispatch = true
    }
  }

  const { error } = await supabase.from('bookings').update(update).eq('id', id)
  if (error) return { ok: false, error: error.message }
  if (redispatch) await runAutoDispatch().catch(() => null)

  revalidateBooking(id)
  return { ok: true }
}

/** Admin: reassign (or unassign) the booking's inspector. */
export async function assignBookingInspector(
  id: string,
  inspectorId: string | null,
): Promise<BookingActionResult> {
  const session = await requireAdminSession()
  if (!session) return { ok: false, error: 'Only admins can reassign bookings.' }
  // v456: B2B jobs (Alpha, Cash & Cars) only ever go to the manager — refused, not warned.
  if (inspectorId) {
    const job = await loadBooking(id)
    if (job && isB2B(jobTypeOf(job))) {
      const team = await getInspectorsLite()
      const managers = team.filter((i) => i.is_manager)
      if (managers.length && !managers.some((m) => m.id === inspectorId)) {
        return { ok: false, error: `${JOB_TYPE_LABELS[jobTypeOf(job)]} jobs go to ${managers[0].full_name.split(' ')[0]} (the admin).` }
      }
    }
  }
  if (IS_DEMO) {
    const { demoBookingsState, demoUpdateBooking } = await import('@/lib/bookings-demo')
    if (inspectorId && !demoBookingsState().inspectors.some((i) => i.id === inspectorId)) {
      return { ok: false, error: 'Pick an active inspector.' }
    }
    const cur = demoBookingsState().bookings.find((b) => b.id === id)
    if (!cur) return { ok: false, error: 'Booking not found.' }
    demoUpdateBooking(id, {
      assigned_inspector: inspectorId,
      hold_inspector: inspectorId ?? (cur.booking_status === 'pending_payment' ? cur.hold_inspector : null),
      assigned_at: inspectorId ? new Date().toISOString() : null,
      assigned_by: inspectorId ? session.id : null,
      dispatch_review_reason: inspectorId ? null : cur.dispatch_review_reason,
      booking_status: inspectorId && cur.booking_status === 'paid_new' ? 'time_confirmed' : cur.booking_status,
    })
    revalidateBooking(id)
    return { ok: true }
  }

  const supabase = await createClient()

  // Unassign (null) is always allowed. Otherwise the target must resolve to an
  // ACTIVE inspector/admin profile — a suspended or unknown id would silently
  // assign work to someone who can no longer access the report (mirrors the
  // status='active' filter in getActiveInspectors / confirm_booking_paid).
  if (inspectorId) {
    const { data: inspector } = await supabase
      .from('inspector_profiles')
      .select('id, role, status')
      .eq('id', inspectorId)
      .maybeSingle()
    if (!inspector || inspector.status !== 'active' || (inspector.role !== 'inspector' && inspector.role !== 'admin')) {
      return { ok: false, error: 'Pick an active inspector.' }
    }
  }

  // Through the capacity-checked commit (032): an inspector who's busy then is refused.
  let updated: { report_id: string | null } | null = null
  const commit = await supabase.rpc('commit_booking_assignment', { p_id: id, p_inspector: inspectorId })
  if (commit.error) {
    if (commit.error.message.includes('CAPACITY_TAKEN')) return { ok: false, error: 'That inspector already has a job or a payment hold at that time.' }
    if (!/commit_booking_assignment|schema cache/i.test(commit.error.message)) return { ok: false, error: commit.error.message }
    // Before 032: a plain admin update.
    const { data, error } = await supabase.from('bookings').update({ assigned_inspector: inspectorId }).eq('id', id).select('report_id').maybeSingle()
    if (error) return { ok: false, error: error.message }
    updated = data as { report_id: string | null } | null
  } else {
    updated = { report_id: (commit.data as Booking | null)?.report_id ?? null }
    // Unassigning a paid job sends it back to dispatch — but the RPC keeps the
    // old assignee as hold_inspector, the "protected provisional" automatic
    // dispatch prefers, so it went straight back to the same person on the next
    // page load. Only a live payment hold keeps its hold inspector.
    if (!inspectorId) {
      await supabase.from('bookings').update({ hold_inspector: null }).eq('id', id).is('assigned_inspector', null).neq('booking_status', 'pending_payment')
    }
  }

  // Keep the linked report's owner in sync so the newly-assigned inspector can
  // open/edit it (reports RLS is own-or-admin — otherwise they'd be locked out
  // while the previous inspector keeps access). Leave a COMPLETED report's
  // authored-by attribution (shown on the delivered PDF) untouched.
  // Unassigning (null) leaves the report with its author — clearing it would lock
  // them out of a draft mid-inspection and orphan it from their counts.
  if (updated?.report_id && inspectorId) {
    const { data: report } = await supabase
      .from('inspection_reports')
      .select('status')
      .eq('id', updated.report_id)
      .maybeSingle()
    if (report && report.status !== 'completed') {
      const { error: syncErr } = await supabase
        .from('inspection_reports')
        .update({ inspector_id: inspectorId })
        .eq('id', updated.report_id)
      if (syncErr) {
        // The booking was reassigned but the report's owner didn't follow — log
        // it so a transient failure (which would re-lock the new inspector out
        // of the report) is observable rather than silent.
        console.error('[bookings] failed to sync report inspector after reassignment', {
          reportId: updated.report_id,
          error: syncErr.message,
        })
      }
    }
  }

  revalidateBooking(id)
  return { ok: true }
}

/** Admin: save the internal notes on a booking. */
export async function saveBookingAdminNotes(
  id: string,
  notes: string,
): Promise<BookingActionResult> {
  if (IS_DEMO) return { ok: false, error: DEMO_ERROR }
  const session = await requireAdminSession()
  if (!session) return { ok: false, error: 'Only admins can edit booking notes.' }

  const supabase = await createClient()
  const { error } = await supabase
    .from('bookings')
    .update({ admin_notes: notes.trim() || null })
    .eq('id', id)
  if (error) return { ok: false, error: error.message }

  revalidateBooking(id)
  return { ok: true }
}


export interface ManualBookingInput {
  customer_name: string
  customer_phone: string
  customer_email: string
  emirate: string
  address: string
  car_make: string
  car_model: string
  car_year: string
  vin: string
  plate_number: string
  inspection_date: string
  slot_time: SlotTime
  package_id: PackageType
  total_price: number
  payment_status: PaymentStatus
  assigned_inspector: string | null
  admin_notes: string
  // ── Finish booking (all optional; the old form omits them) ──
  /**
   * online / deposit / bank_transfer → Pending payment (v591): reserves
   * nothing, drawn on the chosen inspector until paid; cash / invoice →
   * confirmed now and assigned straight away by the engine (v456).
   */
  payment_method?: BookingPaymentMethod
  /**
   * The inspector Quick availability showed (v591 pinning): the save rechecks
   * ONLY them — never a silent switch to somebody else.
   */
  inspector_id?: string | null
  customer_source?: BookingSource | null
  source_attribution?: SourceAttribution | null
  source_detail?: string | null
  /** Deposit bookings: AED taken up front (> 0, < total). */
  deposit_aed?: number | null
  timing_mode?: TimingMode | null
  location_lat?: number | null
  location_lng?: number | null
  /** Already told to us: the exact Google Maps link and the seller's number. Both in → the customer isn't asked after paying. */
  location_url?: string | null
  seller_phone?: string | null
}

const MANUAL_PAYMENT_STATUSES: PaymentStatus[] = ['manual', 'paid', 'pending']

/**
 * Add a booking (phone / WhatsApp enquiry → Finish booking, or the old manual
 * form) — CEO, Admin, and inspectors who aren't trainees (v591). One RPC
 * (admin_create_booking_v2, migration 032) checks the chosen inspector is
 * still free and inserts, under the same lock:
 *  - online / deposit / bank transfer → Pending payment on the chosen
 *    inspector. It reserves nothing; another customer waiting to pay for the
 *    same capacity makes the two First Paid Wins. The customer pays on
 *    paymentLink(id) (or by transfer, which an admin confirms).
 *  - cash / invoice → confirmed now; the engine assigns the best inspector
 *    immediately (v456 — no more waiting in "Needs an inspector").
 */
export async function createManualBooking(input: ManualBookingInput): Promise<BookingActionResult> {
  const session = await requireBookingsSession()
  if (!session) return { ok: false, error: 'Only the CEO, Admin and inspectors can add bookings.' }
  const method = input.payment_method ?? null
  if (method && !PAYMENT_METHODS.includes(method)) return { ok: false, error: 'Pick how the customer is paying.' }
  if (input.customer_source && !(input.customer_source in SOURCE_LABELS)) return { ok: false, error: 'Pick a valid customer source.' }
  // The old form's inspector picker is the manager's: an inspector's booking is placed by the engine.
  const chosen = session.profile.role === 'admin' ? input.assigned_inspector : null
  const held = method ? isPendingMethod(method) : input.payment_status === 'pending'

  const pkg = PACKAGES[input.package_id]
  if (!pkg) return { ok: false, error: 'Pick a valid package.' }
  if (!(EMIRATES as readonly string[]).includes(input.emirate)) return { ok: false, error: 'Pick a valid emirate.' }
  if (!isQuarterHour(input.slot_time)) return { ok: false, error: 'Pick a valid time.' }
  if (!method && !MANUAL_PAYMENT_STATUSES.includes(input.payment_status)) return { ok: false, error: 'Invalid payment status.' }
  const required: [string, string][] = [
    [input.customer_name, 'customer name'],
    [input.customer_phone, 'phone number'],
    [input.address, 'address'],
    [input.car_make, 'car make'],
    [input.car_model, 'car model'],
    [input.car_year, 'car year'],
    [input.inspection_date, 'inspection date'],
  ]
  for (const [value, label] of required) {
    if (!value.trim()) return { ok: false, error: `Please enter the ${label}.` }
  }
  if (!DATE_RE.test(input.inspection_date)) return { ok: false, error: 'Pick a valid date.' }
  // A pending payment for a time that has already started can never be paid
  // (the link refuses a passed time) — the engine alone doesn't catch it when
  // the inspector has an earlier job that day.
  if (held && dubaiInstant(input.inspection_date, input.slot_time) <= Date.now()) {
    return { ok: false, error: `${timeLabel(input.slot_time)} on that day has already passed — pick a later time.` }
  }
  if (input.source_attribution && !SOURCE_ATTRIBUTIONS.includes(input.source_attribution)) return { ok: false, error: 'Pick a valid customer source.' }
  const total = Math.round(Number(input.total_price))
  if (!Number.isFinite(total) || total < 0) return { ok: false, error: 'Enter a valid total.' }
  let deposit: number | null = null
  if (method === 'deposit') {
    deposit = Math.round(Number(input.deposit_aed))
    if (!Number.isFinite(deposit) || deposit <= 0 || deposit >= total) return { ok: false, error: `The deposit must be more than AED 0 and less than AED ${total}.` }
  }
  // Stripe takes no card payment under AED 2 — such a link could never be paid (Ronit's 1 AED test, 2026-11-28).
  if (method === 'online' && total > 0 && total < 2) return { ok: false, error: 'Card payment links start from AED 2 (Stripe’s minimum). Use bank transfer or cash for less.' }
  if (method === 'deposit' && deposit !== null && deposit < 2) return { ok: false, error: 'The deposit must be at least AED 2 — Stripe’s smallest card payment.' }
  // What the customer already told us (optional). An exact Maps link also gives the schedule the real spot to plan drives from.
  const typedLink = input.location_url?.trim() ?? ''
  const mapsLink = mapsLinkIn(typedLink)
  if (typedLink && !mapsLink) return { ok: false, error: 'That isn’t a Google Maps link — in Google Maps tap Share, then Copy link.' }
  const sellerPhone = input.seller_phone?.trim().slice(0, 40) || null
  if (sellerPhone && sellerPhone.replace(/\D/g, '').length < 7) return { ok: false, error: 'Check the seller’s number — it looks too short.' }
  const pin = (mapsLink ? await pinFromLink(mapsLink).catch(() => null) : null) ?? (input.location_lat != null && input.location_lng != null ? { lat: input.location_lat, lng: input.location_lng } : null)
  const locationUrl = mapsLink ?? (pin ? `https://www.google.com/maps?q=${pin.lat},${pin.lng}` : null)
  // No source picked: a lead logged in Marketing → Daily inquiries keeps its channel.
  const fromInquiry = input.customer_source ? null : await inquirySourceFor(input.customer_phone)
  const source = input.customer_source ?? fromInquiry?.source ?? null

  const travelFee = isLongDistance(input.emirate) ? TRAVEL_FEE_AED : 0
  const draft: Booking = {
    id: '__new__',
    created_at: '',
    updated_at: '',
    customer_name: input.customer_name.trim(),
    customer_phone: input.customer_phone.trim(),
    customer_email: input.customer_email.trim() || null,
    emirate: input.emirate,
    distance_class: isLongDistance(input.emirate) ? 'long' : 'normal',
    address: input.address.trim(),
    location_lat: pin?.lat ?? null,
    location_lng: pin?.lng ?? null,
    location_url: locationUrl,
    seller_phone: sellerPhone,
    details_submitted_at: locationUrl && sellerPhone ? new Date().toISOString() : null,
    parking_type: null,
    additional_notes: null,
    car_make: input.car_make.trim(),
    car_model: input.car_model.trim(),
    car_year: input.car_year.trim(),
    vin: input.vin.trim() || null,
    plate_number: input.plate_number.trim() || null,
    inspection_date: input.inspection_date,
    slot_time: input.slot_time,
    package_id: pkg.id,
    package_name: pkg.name,
    package_price: pkg.price,
    travel_fee: travelFee,
    total_price: total,
    amount_paid: null,
    discount_amount: null,
    promo_code: null,
    stripe_session_id: null,
    stripe_payment_intent_id: null,
    payment_status: held ? 'pending' : method ? 'manual' : input.payment_status,
    booking_status: held ? 'pending_payment' : 'paid_new',
    hold_expires_at: null,
    paid_at: null,
    cancelled_at: null,
    assigned_inspector: null,
    report_id: null,
    admin_notes: input.admin_notes.trim() || null,
    manual_booking: true,
    created_by: session.id,
    google_calendar_event_id: null,
    payment_method: method ?? 'online',
    customer_source: source,
    source_attribution: input.source_attribution ?? fromInquiry?.attribution ?? null,
    source_detail: input.source_detail?.trim() || null,
    deposit_aed: deposit,
    timing_mode: input.timing_mode ?? null,
  }

  // A retry of a save whose reply was lost (flaky mobile data, a double tap
  // after an error) must not create a second booking: the same person,
  // customer, car, time and price within a few minutes is that booking —
  // answer with it instead.
  if (!IS_DEMO) {
    const dup = await recentDuplicate(session.id, draft)
    if (dup) {
      const detailsSaved = await saveGivenDetails(dup.id, sellerPhone, locationUrl)
      revalidateBooking(dup.id)
      return { ok: true, id: dup.id, detailsSaved, inspectorName: await nameOf(dup.hold_inspector ?? dup.assigned_inspector ?? null) }
    }
  }

  // Who: the inspector Quick availability showed (pinned — rechecked alone), else the engine's pick.
  const pinned = input.inspector_id && !chosen ? input.inspector_id : null
  const pick = await bestInspectorFor(draft, pinned, viewerOf(session))
  if (pinned && !pick.inspectorId) {
    const name = (await nameOf(pinned)) ?? 'That inspector'
    return { ok: false, error: `${name} is no longer free at ${timeLabel(input.slot_time)} (${pick.whyNot[0]?.replace(/^[^—]+— /, '') ?? 'check again'}). Availability was refreshed instead of switching to somebody else — pick again.` }
  }
  const holdInspector = held ? pick.inspectorId : null
  const assign = held ? null : (chosen ?? pick.inspectorId)
  if (held && !holdInspector) {
    return { ok: false, error: `Nobody can take ${timeLabel(input.slot_time)} any more — ${pick.whyNot[0] ?? 'check availability again'}.` }
  }
  const fpwWith = held ? pick.conflicts : []

  if (IS_DEMO) return createDemoBooking(draft, { holdInspector, assign, held, fpwWith })

  // Migration 043: one atomic insert — pending payments reserve nothing (no expiry), deposit and source
  // stored in the same statement; an inspector (coordinator) may create but not assign.
  const supabase = await createClient()
  const { data, error } = await supabase.rpc('create_booking_v3', {
    p: { ...draft, pending: held, hold_inspector: holdInspector, assigned_inspector: assign },
  })
  if (error) {
    const m = error.message
    if (m.includes('CAPACITY_TAKEN')) return { ok: false, error: 'That inspector was taken a moment ago — check availability again.' }
    if (m.includes('TIME_PASSED')) return { ok: false, error: 'That time has already passed — pick a later one.' }
    if (m.includes('INVALID_DEPOSIT')) return { ok: false, error: 'The deposit must be more than 0 and less than the total.' }
    if (m.includes('INVALID_AMOUNT')) return { ok: false, error: 'Enter the amount the customer is paying.' }
    if (m.includes('BAD_TIME')) return { ok: false, error: 'Pick a valid time.' }
    if (m.includes('FORBIDDEN')) return { ok: false, error: assign ? 'Only the CEO and Admin can choose who goes — leave the inspector to dispatch.' : 'Only the CEO, Admin and inspectors can add bookings.' }
    if (m.includes('bookings_customer_source_check')) return { ok: false, error: 'Cash & Cars bookings need the database update first.' }
    if (needsMigration(error)) return { ok: false, error: 'Bookings need the database update first (migration 043).' }
    return { ok: false, error: m }
  }
  const booking = data as Booking | null
  if (!booking?.id) return { ok: false, error: 'Booking was not created.' }
  const detailsSaved = await saveGivenDetails(booking.id, sellerPhone, locationUrl)
  // A confirmed job the engine couldn't place goes to Dispatch review straight away.
  if (!held && !assign) await runAutoDispatch().catch(() => null)

  revalidateBooking(booking.id)
  return { ok: true, id: booking.id, inspectorName: await nameOf(holdInspector ?? assign), fpwWith, detailsSaved }
}

/**
 * The seller's number / Maps link given while making the booking. Both together
 * stamp details_submitted_at, so the payment page goes straight from paid to
 * done. The caller has checked the session and that this is their new booking;
 * an inspector can't update bookings under RLS, so it's written as the service role.
 */
async function saveGivenDetails(id: string, sellerPhone: string | null, locationUrl: string | null): Promise<boolean> {
  if (!sellerPhone && !locationUrl) return true
  const db = isServiceConfigured() ? createServiceClient() : await createClient()
  const { error } = await db
    .from('bookings')
    .update({
      ...(sellerPhone ? { seller_phone: sellerPhone } : {}),
      ...(locationUrl ? { location_url: locationUrl } : {}),
      ...(sellerPhone && locationUrl ? { details_submitted_at: new Date().toISOString() } : {}),
    })
    .eq('id', id)
    .is('details_submitted_at', null)
  if (error) console.error('[bookings] seller details not saved', { id, error: error.message })
  return !error
}

const SOURCE_ATTRIBUTIONS: SourceAttribution[] = ['paid', 'organic', 'unsure']

/** The same manual booking saved by this admin in the last few minutes (a retried save), if any. */
async function recentDuplicate(adminId: string, d: Booking): Promise<Booking | null> {
  const supabase = await createClient()
  const { data, error } = await supabase
    .from('bookings')
    .select('*')
    .eq('created_by', adminId)
    .eq('manual_booking', true)
    .eq('customer_phone', d.customer_phone)
    .eq('inspection_date', d.inspection_date)
    .eq('slot_time', d.slot_time)
    .eq('car_make', d.car_make)
    .eq('car_model', d.car_model)
    .eq('car_year', d.car_year)
    .eq('total_price', d.total_price)
    .neq('booking_status', 'cancelled')
    .gte('created_at', new Date(Date.now() - 10 * 60_000).toISOString())
    .order('created_at', { ascending: false })
    .limit(1)
  if (error) return null
  const row = ((data as Booking[] | null) ?? [])[0] ?? null
  return row && (row.payment_method ?? 'online') === (d.payment_method ?? 'online') ? row : null
}

/** First name of whoever got the booking (an inspector's own client can't read colleagues' profiles). */
async function nameOf(id: string | null): Promise<string | undefined> {
  if (!id) return undefined
  const team = await getInspectorsLite(!IS_DEMO && isServiceConfigured() ? createServiceClient() : undefined)
  return team.find((i) => i.id === id)?.full_name.split(' ')[0]
}

async function createDemoBooking(draft: Booking, o: { holdInspector: string | null; assign: string | null; held: boolean; fpwWith: string[] }): Promise<BookingActionResult> {
  const { demoBookingsState, demoNextId } = await import('@/lib/bookings-demo')
  const now = new Date().toISOString()
  const id = demoNextId()
  demoBookingsState().bookings.push({
    ...draft,
    id,
    created_at: now,
    updated_at: now,
    hold_expires_at: null,
    hold_inspector: o.holdInspector ?? o.assign,
    hold_created_at: o.held ? now : null,
    payment_link_sent_at: o.held ? now : null,
    paid_at: o.held ? null : now,
    assigned_inspector: o.assign,
    assigned_at: o.assign ? now : null,
    booking_status: o.held ? 'pending_payment' : o.assign ? 'time_confirmed' : 'paid_new',
    original_inspection_date: draft.inspection_date,
    original_slot_time: draft.slot_time,
  })
  if (!o.held && !o.assign) await runAutoDispatch().catch(() => null)
  revalidateBooking(id)
  return { ok: true, id, inspectorName: await nameOf(o.holdInspector ?? o.assign), fpwWith: o.fpwWith }
}

// ════════════════════════════════════════════════════════════════════════
// Availability, pending payments and payments (v591)
// ════════════════════════════════════════════════════════════════════════

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/
const JOB_TYPES: BookingJobType[] = ['standard', 'premium', 'supercar', 'alpha', 'cashandcars']
const todayDubai = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Dubai' }).format(new Date())

export interface CheckInput {
  date: string
  address: string
  emirate?: string
  jobType: BookingJobType
  timing: TimingMode
  /** Exact: 'HH:mm'. */
  time?: string
  /** Window: 'HH:mm' – 'HH:mm'. */
  from?: string
  to?: string
  excludeId?: string
  /** A known point for the place (Finish booking carries the pin Quick availability found). */
  lat?: number | null
  lng?: number | null
  /** Quick availability: work out where `address` is first — a Maps pin, a known area, or the AI (lib/place-ai). */
  resolve?: boolean
}

/** Quick Availability, Finish booking's live re-check and a lost time's recheck — the engine's preview. */
export async function checkAvailability(q: CheckInput): Promise<{ ok: boolean; error?: string; result?: AvailabilityView; place?: ResolvedPlace | null }> {
  const session = await requireBookingsSession()
  if (!session) return { ok: false, error: 'Only the CEO, Admin and inspectors can check availability.' }
  if (!JOB_TYPES.includes(q.jobType)) return { ok: false, error: 'Pick a job type.' }
  const today = todayDubai()
  const date = q.timing === 'asap' ? today : q.date
  if (!DATE_RE.test(date)) return { ok: false, error: 'Pick a date.' }
  if (date < today) return { ok: false, error: 'Pick today or a later date.' }
  let timing: Timing
  if (q.timing === 'exact') {
    if (!q.time || !isQuarterHour(q.time)) return { ok: false, error: 'Pick a time.' }
    timing = { mode: 'exact', time: hmToMinutes(q.time) }
  } else if (q.timing === 'window') {
    if (!q.from || !q.to || !isQuarterHour(q.from) || !isQuarterHour(q.to)) return { ok: false, error: 'Pick a time window.' }
    if (hmToMinutes(q.from) > hmToMinutes(q.to)) return { ok: false, error: 'The window ends before it starts.' }
    timing = { mode: 'window', from: hmToMinutes(q.from), to: hmToMinutes(q.to) }
  } else timing = { mode: q.timing === 'asap' ? 'asap' : 'any' }
  // The engine estimates travel from a point: the place resolved now, or the pin the caller already has.
  const place = q.resolve ? await resolvePlace(String(q.address ?? ''), { allowAi: () => allowAiCall(session.id, 'place') }) : null
  const address = (place?.label ?? String(q.address ?? '')).slice(0, 200)
  const point = place ? pointFor(place) : { lat: q.lat ?? null, lng: q.lng ?? null }
  return {
    ok: true,
    result: await quickCheck({ date, address, emirate: place?.emirate ?? q.emirate ?? guessEmirate(address), lat: point.lat, lng: point.lng, jobType: q.jobType, timing, excludeId: q.excludeId }, viewerOf(session)),
    place,
  }
}

/** Whose eyes the scheduling engine reads with: null = CEO / Admin, an inspector's id otherwise (lib/bookings-data teamWorld). */
const viewerOf = (session: { id: string; profile: { role: string } }) => (session.profile.role === 'admin' ? null : session.id)

async function loadBooking(id: string, madeBy?: string | null): Promise<Booking | null> {
  if (IS_DEMO) {
    const { demoBookingsState } = await import('@/lib/bookings-demo')
    return demoBookingsState().bookings.find((b) => b.id === id) ?? null
  }
  const supabase = await createClient()
  const { data } = await supabase.from('bookings').select('*').eq('id', id).maybeSingle()
  if (data || !madeBy || !isServiceConfigured()) return (data as Booking | null) ?? null
  // An inspector's own request drawn on a colleague: theirs to follow up, but RLS hides it from them.
  const { data: mine } = await createServiceClient().from('bookings').select('*').eq('id', id).eq('created_by', madeBy).maybeSingle()
  return (mine as Booking | null) ?? null
}

/** "Check availability" on a request whose time was taken: is its time free right now? Else the closest times. */
export async function recheckHold(id: string): Promise<{ ok: boolean; error?: string; result?: AvailabilityView }> {
  const session = await requireBookingsSession()
  if (!session) return { ok: false, error: 'Only the CEO, Admin and inspectors can check availability.' }
  const viewer = viewerOf(session)
  const b = await loadBooking(id, viewer)
  if (!b) return { ok: false, error: 'Booking not found.' }
  const today = todayDubai()
  const result = await quickCheck({
    date: b.inspection_date < today ? today : b.inspection_date,
    address: b.address,
    emirate: b.emirate,
    lat: b.location_lat,
    lng: b.location_lng,
    jobType: jobTypeOf(b),
    timing: { mode: 'exact', time: hmToMinutes(b.slot_time) },
    excludeId: b.id,
  }, viewer)
  // Nothing free at its time → the customer gets the client's "no longer available" message.
  if (result.requested && !result.requested.available) {
    const alts = (await alternativeTextFor(b, 3, viewer)).slice(0, 3)
    await queueNotice(b.id, 'recheck_no_capacity', noticeMessage('recheck_no_capacity', b.customer_name, timeLabel(b.slot_time), alts))
    revalidateBooking(b.id)
  }
  return { ok: true, result }
}

/**
 * Cancel a pending payment (the customer said no, or staff are done chasing).
 * v591: inspectors who aren't trainees may too. Cancelling one side of a First
 * Paid Wins race simply ends the race — the other customer keeps the time.
 */
export async function cancelHold(id: string): Promise<BookingActionResult> {
  const session = await requireBookingsSession()
  if (!session) return { ok: false, error: 'Only the CEO, Admin and inspectors can cancel pending payments.' }
  const patch = { booking_status: 'cancelled' as const, payment_status: 'failed' as const, cancelled_at: new Date().toISOString() }
  if (IS_DEMO) {
    const { demoBookingsState, demoUpdateBooking } = await import('@/lib/bookings-demo')
    const b = demoBookingsState().bookings.find((x) => x.id === id)
    if (!b) return { ok: false, error: 'Booking not found.' }
    if (b.booking_status !== 'pending_payment' || b.paid_at) return { ok: false, error: 'This booking is no longer waiting for payment — refresh.' }
    demoUpdateBooking(id, patch)
    revalidateBooking(id)
    return { ok: true }
  }
  // Migration 043: CEO / Admin, or the inspector who made it / is drawn on it (a direct UPDATE under RLS
  // silently matched nothing for inspectors).
  const supabase = await createClient()
  const { error } = await supabase.rpc('cancel_pending_payment', { p_id: id })
  if (error) {
    if (error.message.includes('NOT_PENDING')) return { ok: false, error: 'This booking is no longer waiting for payment — refresh.' }
    if (error.message.includes('NOT_FOUND')) return { ok: false, error: 'Booking not found.' }
    if (error.message.includes('FORBIDDEN')) return { ok: false, error: 'Only the CEO, Admin or the inspector who made this booking can cancel it.' }
    if (needsMigration(error)) return { ok: false, error: 'Cancelling needs the database update first (migration 043).' }
    return { ok: false, error: error.message }
  }
  revalidateBooking(id)
  return { ok: true }
}

/**
 * The final live check before an unpaid request turns into a paid job (v591
 * "Payment succeeds — run the final live capacity check, commit atomically"):
 * someone can still do its time. Unpaid requests don't count; in a First Paid
 * Wins race the winner's job does — so the second payer is stopped here.
 */
async function finalCheck(b: Booking): Promise<{ ok: true } | { ok: false; error: string }> {
  const pick = await bestInspectorFor(b)
  if (pick.inspectorId) return { ok: true }
  const alts = (await alternativeTextFor(b)).slice(0, 3)
  await queueNotice(b.id, 'payment_prevented_no_capacity', noticeMessage('payment_prevented_no_capacity', b.customer_name, timeLabel(b.slot_time), alts))
  revalidateBooking(b.id)
  return { ok: false, error: `${timeLabel(b.slot_time)} was taken first (${pick.whyNot[0] ?? 'nobody free'}) — the payment is stopped before anything is charged. Offer another time; the message is in Customer updates.` }
}

/**
 * Bank transfer: "Confirm bank transfer received" — only once the funds are
 * visible. Marks it paid with a live capacity commit, then automatic dispatch.
 */
export async function confirmBankTransfer(id: string): Promise<BookingActionResult> {
  const session = await requireAdminSession()
  if (!session) return { ok: false, error: 'Only the CEO and Admin can confirm transfers.' }
  // A transfer is only confirmed onto a time someone can still take: another
  // customer may have paid first (First Paid Wins) — move it first instead of
  // creating a job nobody can do.
  const b = await loadBooking(id)
  if (b && b.booking_status === 'pending_payment') {
    const pick = await bestInspectorFor(b)
    if (!pick.inspectorId) {
      return { ok: false, error: `Can’t confirm yet — ${timeLabel(b.slot_time)} was taken (${pick.whyNot[0] ?? 'no inspector free'}). Offer another time and move the booking first.` }
    }
  }
  if (IS_DEMO) {
    const { demoBookingsState, demoUpdateBooking } = await import('@/lib/bookings-demo')
    const b = demoBookingsState().bookings.find((x) => x.id === id)
    if (!b || b.payment_method !== 'bank_transfer' || b.booking_status !== 'pending_payment') return { ok: false, error: 'This booking is not waiting for a bank transfer.' }
    const now = new Date().toISOString()
    demoUpdateBooking(id, { payment_status: 'paid', booking_status: 'paid_new', paid_at: now, manual_payment_confirmed_at: now, manual_payment_confirmed_by: session.id })
  } else {
    const supabase = await createClient()
    const { error } = await supabase.rpc('confirm_bank_transfer', { p_id: id })
    if (error) {
      if (error.message.includes('NOT_PENDING')) {
        // A retry of a confirm whose reply was lost: it's already confirmed — that's success.
        const now = await loadBooking(id)
        if (now?.payment_method === 'bank_transfer' && now.paid_at && now.manual_payment_confirmed_at) {
          revalidateBooking(id)
          return { ok: true }
        }
        return { ok: false, error: 'This booking is not waiting for a bank transfer.' }
      }
      if (/confirm_bank_transfer|schema cache/i.test(error.message)) return { ok: false, error: 'Apply migration 033 (payments) first.' }
      return { ok: false, error: error.message }
    }
  }
  await runAutoDispatch().catch(() => null)
  revalidateBooking(id)
  return { ok: true }
}

/**
 * Preview only: the customer pays on the link (the website's checkout isn't
 * wired to the demo). Runs the same final live check a real payment would —
 * in a First Paid Wins race the second payer is refused, uncharged — then
 * marks it paid and lets automatic dispatch place it.
 */
export async function simulatePayment(id: string): Promise<BookingActionResult> {
  const session = await requireAdminSession()
  if (!session) return { ok: false, error: 'Only the CEO and Admin can do this.' }
  if (!IS_DEMO) return { ok: false, error: 'Card and deposit payments confirm themselves through the website checkout.' }
  const { demoBookingsState, demoUpdateBooking } = await import('@/lib/bookings-demo')
  const b = demoBookingsState().bookings.find((x) => x.id === id)
  if (!b || b.booking_status !== 'pending_payment' || b.paid_at) return { ok: false, error: 'This booking is no longer waiting for payment — refresh.' }
  if (b.payment_method === 'bank_transfer') return { ok: false, error: 'Bank transfers are confirmed with “Confirm transfer received”.' }
  const check = await finalCheck(b)
  if (!check.ok) return { ok: false, error: check.error }
  const now = new Date().toISOString()
  demoUpdateBooking(id, {
    payment_status: 'paid',
    booking_status: 'paid_new',
    paid_at: now,
    amount_paid: Math.round((b.payment_method === 'deposit' ? (b.deposit_aed ?? b.total_price) : b.total_price) * 100),
  })
  await runAutoDispatch().catch(() => null)
  revalidateBooking(id)
  return { ok: true, inspectorName: await nameOf(demoBookingsState().bookings.find((x) => x.id === id)?.assigned_inspector ?? null) }
}

/**
 * The customer accepted another time (an alternative from Check availability):
 * the SAME booking and link move there, still Pending payment, on the engine's
 * pick (or `inspectorId`, rechecked alone). The original request stays recorded.
 */
export async function moveHoldToTime(id: string, date: string, time: string, inspectorId?: string | null): Promise<BookingActionResult> {
  const session = await requireAdminSession()
  if (!session) return { ok: false, error: 'Only the CEO and Admin can move bookings.' }
  if (!DATE_RE.test(date) || !isQuarterHour(time)) return { ok: false, error: 'Pick a valid time.' }
  const b = await loadBooking(id)
  if (!b) return { ok: false, error: 'Booking not found.' }
  if (b.paid_at || b.booking_status !== 'pending_payment') return { ok: false, error: 'Only unpaid bookings can be moved here.' }
  const moved = { ...b, inspection_date: date, slot_time: time }
  const pick = await bestInspectorFor(moved, inspectorId)
  if (!pick.inspectorId) return { ok: false, error: `${timeLabel(time)} isn't free any more — ${pick.whyNot[0] ?? 'check again'}.` }

  if (IS_DEMO) {
    const { demoUpdateBooking } = await import('@/lib/bookings-demo')
    demoUpdateBooking(id, {
      original_inspection_date: b.original_inspection_date ?? b.inspection_date,
      original_slot_time: b.original_slot_time ?? b.slot_time,
      inspection_date: date,
      slot_time: time,
      hold_inspector: pick.inspectorId,
      hold_created_at: new Date().toISOString(),
      hold_expires_at: null,
    })
  } else {
    const supabase = await createClient()
    const { error } = await supabase.rpc('move_booking_time', { p_id: id, p_date: date, p_slot: time, p_inspector: pick.inspectorId })
    if (error) return { ok: false, error: error.message.includes('CAPACITY_TAKEN') ? 'That time was just taken — check again.' : error.message }
  }
  revalidateBooking(id)
  return { ok: true, id, fpwWith: pick.conflicts }
}

// ════════════════════════════════════════════════════════════════════════
// Manager calendar tools (v591): drag to another inspector / time, and the
// right-click · long-press · ⋯ menu — Change time, payment link, Cancel.
// CEO and Admin only; every move is validated before anything changes.
// ════════════════════════════════════════════════════════════════════════

export interface MoveResult {
  ok: boolean
  error?: string
  /** What changed, for the toast ("Sophie moved 5:00 PM → 1:30 PM · Fahad → Khalid"). */
  message?: string
  /** Where it was — passed back to moveBooking for Undo. */
  undo?: { inspectorId: string | null; date: string; time: string }
}

/**
 * Move a booking on the team calendar: another inspector, another time, or
 * both. Refused with the reason when it doesn't fit (working hours, day off,
 * Alpha = Khalid only, confirmed work in the way, travel before / after, never
 * a 7th job). An unpaid request moved onto another unpaid one makes the two
 * First Paid Wins. Completed jobs don't move.
 */
export async function moveBooking(id: string, to: { inspectorId: string; date: string; time: string }): Promise<MoveResult> {
  const session = await requireAdminSession()
  if (!session) return { ok: false, error: 'Only the CEO and Admin can move jobs.' }
  if (!DATE_RE.test(to.date) || !isQuarterHour(to.time)) return { ok: false, error: 'Pick a valid time.' }
  const b = await loadBooking(id)
  if (!b) return { ok: false, error: 'Booking not found.' }
  if (b.booking_status === 'cancelled') return { ok: false, error: 'This booking was cancelled.' }
  if (b.booking_status === 'report_sent' || b.booking_status === 'inspection_in_progress') return { ok: false, error: 'An inspection that has started or finished can’t be moved.' }
  const unpaid = b.booking_status === 'pending_payment' && !b.paid_at
  const fromInspector = (unpaid ? b.hold_inspector : (b.assigned_inspector ?? b.hold_inspector)) ?? null
  if (fromInspector === to.inspectorId && b.inspection_date === to.date && b.slot_time === to.time) return { ok: false, error: 'Nothing to change.' }
  const check = await checkMove(b, to.inspectorId, to.date, to.time)
  const who = b.customer_name.split(' ')[0] || 'The booking'
  if (!check.ok) return { ok: false, error: `${(await nameOf(to.inspectorId)) ?? 'That inspector'}: ${check.reason}. Nothing was changed.` }

  if (IS_DEMO) {
    const { demoUpdateBooking } = await import('@/lib/bookings-demo')
    const timeMoved = b.inspection_date !== to.date || b.slot_time !== to.time
    demoUpdateBooking(id, {
      inspection_date: to.date,
      slot_time: to.time,
      hold_inspector: to.inspectorId,
      ...(timeMoved ? { original_inspection_date: b.original_inspection_date ?? b.inspection_date, original_slot_time: b.original_slot_time ?? b.slot_time } : {}),
      ...(unpaid ? { hold_created_at: new Date().toISOString() } : { assigned_inspector: b.assigned_inspector ? to.inspectorId : null, assigned_at: new Date().toISOString(), assigned_by: session.id, dispatch_review_reason: null }),
      ...(!unpaid && b.booking_status === 'paid_new' && b.assigned_inspector ? { booking_status: 'time_confirmed' as const } : {}),
    })
  } else {
    const supabase = await createClient()
    if (b.inspection_date !== to.date || b.slot_time !== to.time) {
      const { error } = await supabase.rpc('move_booking_time', { p_id: id, p_date: to.date, p_slot: to.time, p_inspector: to.inspectorId })
      if (error) return { ok: false, error: error.message.includes('CAPACITY_TAKEN') ? 'That time was just taken — refresh and try again.' : /move_booking_time|schema cache/i.test(error.message) ? 'Apply migration 032 (scheduling engine) first.' : error.message }
    }
    if (unpaid) {
      const { error } = await supabase.from('bookings').update({ hold_inspector: to.inspectorId }).eq('id', id).eq('booking_status', 'pending_payment')
      if (error) return { ok: false, error: error.message }
    } else if (b.assigned_inspector && b.assigned_inspector !== to.inspectorId) {
      const r = await assignBookingInspector(id, to.inspectorId)
      if (!r.ok) return { ok: false, error: r.error }
    }
  }
  revalidateBooking(id)
  const fromName = await nameOf(fromInspector)
  const parts = [
    b.slot_time !== to.time || b.inspection_date !== to.date ? `${timeLabel(b.slot_time)} → ${timeLabel(to.time)}${b.inspection_date !== to.date ? ` (${to.date.slice(8)}/${to.date.slice(5, 7)})` : ''}` : null,
    fromInspector !== to.inspectorId ? `${fromName ?? 'unassigned'} → ${check.inspector}` : null,
  ].filter(Boolean)
  const tail = check.fpwWith.length
    ? ` · First Paid Wins with ${check.fpwWith.map((n) => n.split(' ')[0]).join(', ')}`
    : check.bumps.length
      ? ` · ${check.bumps.map((n) => n.split(' ')[0]).join(', ')} (unpaid) will be moved or offered another time`
      : !unpaid && fromInspector !== to.inspectorId
        ? ` · tell ${check.inspector}`
        : ''
  await demoChanged()
  return { ok: true, message: `${who} moved ${parts.join(' · ')}${tail}`, undo: { inspectorId: fromInspector, date: b.inspection_date, time: b.slot_time } }
}

/**
 * The calendar menu's Cancel: a pending payment is cancelled (as in Awaiting
 * payment); a confirmed job is cancelled and a paid one marked refunded.
 * Completed inspections can't be cancelled here.
 */
export async function cancelBooking(id: string): Promise<BookingActionResult> {
  const session = await requireAdminSession()
  if (!session) return { ok: false, error: 'Only the CEO and Admin can cancel jobs here.' }
  const b = await loadBooking(id)
  if (!b) return { ok: false, error: 'Booking not found.' }
  if (b.booking_status === 'pending_payment' && !b.paid_at) return cancelHold(id)
  if (b.booking_status === 'report_sent') return { ok: false, error: 'Completed inspections can’t be cancelled here.' }
  if (b.booking_status === 'cancelled') return { ok: true }
  if (IS_DEMO) {
    const { demoUpdateBooking } = await import('@/lib/bookings-demo')
    demoUpdateBooking(id, { booking_status: 'cancelled', cancelled_at: new Date().toISOString(), ...(b.payment_status === 'paid' ? { payment_status: 'refunded' as const } : {}) })
    revalidateBooking(id)
    await demoChanged()
    return { ok: true }
  }
  return updateBookingStatus(id, 'cancelled')
}

/** A customer update has been sent on WhatsApp. */
export async function markNoticeHandled(noticeId: string): Promise<BookingActionResult> {
  const session = await requireAdminSession()
  if (!session) return { ok: false, error: 'Only admins can update notices.' }
  if (IS_DEMO) {
    const { demoBookingsState } = await import('@/lib/bookings-demo')
    const n = demoBookingsState().notices.find((x) => x.id === noticeId || `pending-${x.booking_id}` === noticeId)
    if (n) n.handled_at = new Date().toISOString()
  } else {
    const supabase = await createClient()
    const { error } = await supabase.from('customer_notices').update({ handled_at: new Date().toISOString(), handled_by: session.id }).eq('id', noticeId)
    if (error) return { ok: false, error: error.message }
  }
  revalidatePath('/bookings')
  return { ok: true }
}

/**
 * Deposit job: the inspector collected the balance in cash (My Jobs). It then
 * sits with them in Cash control like any cash job, for the balance amount
 * (033 confirm_balance_cash). Unpaid balances never block the report (v449).
 */
export async function collectBalanceCash(bookingId: string): Promise<BookingActionResult> {
  const session = await getSessionUser()
  if (!session) return { ok: false, error: 'Sign in again.' }
  if (IS_DEMO) {
    const { demoBookingsState, demoUpdateBooking } = await import('@/lib/bookings-demo')
    const b = demoBookingsState().bookings.find((x) => x.id === bookingId)
    if (!b || b.payment_method !== 'deposit' || !b.paid_at) return { ok: false, error: 'This isn’t a deposit booking.' }
    if (b.balance_paid_at) return { ok: false, error: 'The balance is already paid.' }
    const now = new Date().toISOString()
    demoUpdateBooking(bookingId, {
      balance_paid_at: now,
      balance_method: 'cash',
      cash_collected_at: now,
      cash_collected_by: b.assigned_inspector ?? session.id,
      cash_collected_amount: b.total_price - (b.deposit_aed ?? 0),
    })
  } else {
    const supabase = await createClient()
    const { error } = await supabase.rpc('confirm_balance_cash', { p_id: bookingId })
    if (error) {
      // A retry after a lost reply (flaky mobile data): the balance is already
      // recorded as collected in cash — the tap succeeded the first time.
      if (error.message.includes('ALREADY_PAID')) {
        const now = await loadBooking(bookingId)
        if (now?.balance_method === 'cash' && now.cash_collected_at) {
          revalidateBooking(bookingId)
          revalidatePath('/cash')
          return { ok: true }
        }
      }
      const known: [string, string][] = [
        ['ALREADY_PAID', 'The balance is already paid.'],
        ['NOT_YET', 'The balance can only be collected on the inspection day.'],
        ['FORBIDDEN', 'Only the assigned inspector can collect this balance.'],
        ['NOT_A_DEPOSIT', 'This isn’t a deposit booking.'],
      ]
      const hit = known.find(([k]) => error.message.includes(k))
      if (hit) return { ok: false, error: hit[1] }
      if (/confirm_balance_cash|schema cache/i.test(error.message)) return { ok: false, error: 'Apply migration 033 (payments) first.' }
      return { ok: false, error: error.message }
    }
  }
  revalidateBooking(bookingId)
  revalidatePath('/my-jobs')
  revalidatePath('/cash')
  return { ok: true }
}

/** Staff record the seller / showroom number and the exact pin (cash, bank and invoice bookings, or a customer who never filled them in). */
export async function saveBookingDetails(id: string, sellerPhone: string, locationUrl: string): Promise<BookingActionResult> {
  const session = await requireAdminSession()
  if (!session) return { ok: false, error: 'Only admins can edit booking details.' }
  const phone = sellerPhone.trim().slice(0, 40)
  const url = locationUrl.trim().slice(0, 500)
  if (url && !/^https?:\/\//i.test(url)) return { ok: false, error: 'Paste the full Google Maps link (https://…).' }
  if (IS_DEMO) {
    const { demoUpdateBooking } = await import('@/lib/bookings-demo')
    demoUpdateBooking(id, { seller_phone: phone || null, location_url: url || null, details_submitted_at: phone ? new Date().toISOString() : null })
  } else {
    const supabase = await createClient()
    const { error } = await supabase.rpc('admin_set_booking_details', { p_id: id, p_seller_phone: phone, p_location_url: url })
    if (error) return { ok: false, error: /admin_set_booking_details|schema cache/i.test(error.message) ? 'Apply migration 033 (payments) first.' : error.message }
    // Only one of the two before payment: the customer is still asked for the other (the RPC counts a number alone as complete).
    if (!phone || !url) await supabase.from('bookings').update({ details_submitted_at: null }).eq('id', id).is('paid_at', null)
  }
  revalidateBooking(id)
  return { ok: true }
}

/** The report fields a booking prefills (customer, car, place, time). */
function reportFieldsFromBooking(b: Booking) {
  return {
    package_type: b.package_id,
    // A B2B-sourced booking is that account's work: brand the report so it becomes
    // its B2B job (billed in its batch, and counted once in P&L through it).
    ...(isB2B(b.customer_source) ? { report_brand: b.customer_source } : {}),
    customer_name: b.customer_name,
    customer_phone: b.customer_phone,
    customer_email: b.customer_email,
    vehicle_make: b.car_make,
    vehicle_model: b.car_model,
    vehicle_year: b.car_year,
    vin: b.vin,
    plate_number: b.plate_number,
    // Addresses often already end in the emirate ("Al Quoz 3, Dubai").
    inspection_location: !b.emirate || b.address.toLowerCase().includes(b.emirate.toLowerCase()) ? b.address || b.emirate : `${b.address}, ${b.emirate}`,
    inspection_date: b.inspection_date,
    // Store the canonical slot key ('09:30'), NOT the display label
    // (SLOTS['09:30'] === '9:30 AM'). The report editor's time <select> is
    // built from SLOT_TIMES values, so the key round-trips; the label would
    // fall through to the "legacy / off-slot" option instead of matching.
    inspection_time: b.slot_time,
  }
}

const CASH_RPC_ERRORS: [string, string][] = [
  ['NOT_YET', 'Cash can only be confirmed on the inspection day.'],
  ['FORBIDDEN', 'Only the assigned inspector can confirm this cash.'],
  ['CANCELLED', 'This booking was cancelled.'],
  ['MONTH_FINALIZED', 'This month’s cash is already finalized. Ask the CEO to reopen it, then try again.'],
]

const REPORT_ALREADY_DONE = 'This job’s report is already completed. To redo it, an admin first moves the booking back to In Progress.'

/** Preview mode: the same flow against the in-memory stores. */
async function demoStartReport(bookingId: string, cashCollected: boolean, asAdmin: boolean): Promise<BookingActionResult> {
  const [{ demoBookingsState }, { demoCreateReport, demoSaveReport }] = await Promise.all([import('@/lib/bookings-demo'), import('@/lib/demo')])
  const b = demoBookingsState().bookings.find((x) => x.id === bookingId)
  if (!b) return { ok: false, error: 'Booking not found.' }
  if (!b.report_id) {
    if (b.booking_status === 'cancelled') return { ok: false, error: 'This booking was cancelled.' }
    // Completed already: a second report would duplicate the job's (v343).
    if (b.booking_status === 'report_sent') return { ok: false, error: REPORT_ALREADY_DONE }
    if (isCashDue(b) && !asAdmin) {
      if (!cashCollected) return { ok: false, code: 'CASH_GATE', error: 'Confirm the cash first.' }
      b.cash_collected_at = new Date().toISOString()
      b.cash_collected_by = b.assigned_inspector
    }
    const r = demoCreateReport(b.package_id, isB2B(b.customer_source) ? b.customer_source : 'crescent')
    demoSaveReport(r.id, { ...reportFieldsFromBooking(b), inspector_id: b.assigned_inspector })
    b.report_id = r.id
    if (b.booking_status === 'paid_new' || b.booking_status === 'time_confirmed') b.booking_status = 'inspection_in_progress'
    revalidateBooking(bookingId)
  }
  // A training session on this job: this is its customer (main) report.
  await linkReportToSession(bookingId, b.report_id!)
  redirect(`/reports/${b.report_id}/edit`)
}

/**
 * Start (or open) the report for a job: create a draft prefilled from the
 * booking, link it back (bookings.report_id) and move a paid/confirmed booking
 * to 'inspection_in_progress' ("In Progress"). Mirrors createReport in reports/actions.ts.
 *
 * Admins can do this for any booking. The assigned inspector can for their own
 * job ("Start report" on My Jobs), behind the client's cash gate: a cash job
 * can't be started until they confirm the money is in hand (`cashCollected`).
 * Inspectors can't UPDATE bookings (RLS), so their link write uses the service
 * client, only after the assignment is checked here.
 */
export async function createReportFromBooking(bookingId: string, opts: { cashCollected?: boolean } = {}): Promise<BookingActionResult> {
  const session = await getSessionUser()
  if (!session) return { ok: false, error: 'Sign in again to start this report.' }
  // Preview: the inspector flow (StartJobButton) always passes cashCollected; the admin's
  // "Create report" doesn't, and admins aren't gated (same as live).
  if (IS_DEMO) return demoStartReport(bookingId, opts.cashCollected === true, !('cashCollected' in opts))
  const isAdmin = session.profile.role === 'admin'

  const supabase = await createClient()
  const { data: booking } = await supabase
    .from('bookings')
    .select('*')
    .eq('id', bookingId)
    .maybeSingle()
  if (!booking) return { ok: false, error: 'Booking not found.' }
  const b = booking as Booking
  if (!isAdmin && b.assigned_inspector !== session.id) return { ok: false, error: 'This job is assigned to another inspector.' }
  // The cash gate is for whoever does the job: an inspector, and the manager on
  // his OWN jobs (he has the admin console, but the cash is in his hand) —
  // otherwise his cash jobs never record collection and never reach custody.
  const cashGated = !isAdmin || b.assigned_inspector === session.id

  let reportId = b.report_id

  if (!reportId) {
    if (b.booking_status === 'cancelled') return { ok: false, error: 'This booking was cancelled.' }
    // Completed already: a second report would duplicate the job's (v343). A retry of a
    // start that already linked its report never gets here (report_id is set).
    if (b.booking_status === 'report_sent') return { ok: false, error: REPORT_ALREADY_DONE }
    // An unpaid hold (card / deposit / bank transfer) assigned early is still
    // "don't travel" — nothing to inspect until the payment is confirmed.
    if (cashGated && b.booking_status === 'pending_payment') return { ok: false, error: 'This booking isn’t paid yet — wait until the payment is confirmed.' }
    if (!isAdmin && !isServiceConfigured()) return { ok: false, error: 'Ask an admin to start this report.' }

    if (cashGated && isCashDue(b)) {
      if (!opts.cashCollected) return { ok: false, code: 'CASH_GATE', error: 'Confirm the cash first.' }
      const { error: cashErr } = await supabase.rpc('confirm_cash_collected', { p_booking_id: bookingId })
      if (cashErr && !cashErr.message.includes('ALREADY_COLLECTED')) {
        const hit = CASH_RPC_ERRORS.find(([k]) => cashErr.message.includes(k))
        return { ok: false, error: hit ? hit[1] : 'Could not record the cash. Try again.' }
      }
      revalidatePath('/cash')
    }
    // Inspectors write the booking link (and any rollback) as the service role.
    const linker = isAdmin ? supabase : createServiceClient()

    // Issue a sequential reference (CCR-YYYY-0001) via the DB function.
    const { data: reference, error: refErr } = await supabase.rpc('next_report_reference')
    if (refErr || !reference) return { ok: false, error: 'Could not allocate a report reference.' }

    const pkg = b.package_id
    // Default-pass (brief item 4): seed every check Pass / every panel Original so
    // the inspector only changes what fails — mirrors createReport in
    // reports/actions.ts. Without this, a booking-originated report would render
    // "passed" counts on the exec summary but "not assessed" on every section page,
    // because the PDF section pages read the raw stored item status.
    const checklist = seedDefaultChecklist(pkg)
    const { data: report, error } = await supabase
      .from('inspection_reports')
      .insert({
        report_reference: reference,
        public_id: generatePublicId(),
        inspector_id: isAdmin ? (b.assigned_inspector ?? session.id) : session.id,
        status: 'draft',
        ...reportFieldsFromBooking(b),
        checklist,
        critical_findings: [],
        photos: [],
        counts: computeCounts(pkg, checklist),
      })
      .select('id')
      .single()

    if (error || !report) return { ok: false, error: error?.message || 'Could not create report.' }
    reportId = report.id as string

    const bookingUpdate: Record<string, unknown> = { report_id: reportId }
    if (b.booking_status === 'paid_new' || b.booking_status === 'time_confirmed') {
      bookingUpdate.booking_status = 'inspection_in_progress'
    }
    // Claim the booking atomically: only link if it still has NO report. Two
    // concurrent invocations (double-submit / retry-in-flight) would otherwise
    // both insert a report and the later link would overwrite the earlier,
    // orphaning one report. The `.is('report_id', null)` precondition lets the
    // DB row lock serialize them — exactly one update matches, the other gets
    // zero rows and discards its report in favour of the winner's.
    const { data: claimed, error: linkErr } = await linker
      .from('bookings')
      .update(bookingUpdate)
      .eq('id', bookingId)
      .is('report_id', null)
      .select('id')
      .maybeSingle()
    if (linkErr) {
      // Roll back the just-created report so a retry starts clean.
      await linker.from('inspection_reports').delete().eq('id', reportId)
      return { ok: false, error: `Could not link the report to the booking: ${linkErr.message}. Please try again.` }
    }
    if (!claimed) {
      // Lost the race — a concurrent invocation linked a report first. Drop ours
      // and redirect to the existing one instead of creating a duplicate.
      await linker.from('inspection_reports').delete().eq('id', reportId)
      const { data: fresh } = await linker
        .from('bookings')
        .select('report_id')
        .eq('id', bookingId)
        .maybeSingle()
      const existingReportId = (fresh as { report_id: string | null } | null)?.report_id
      if (!existingReportId) return { ok: false, error: 'Could not create the report. Please try again.' }
      reportId = existingReportId
    } else {
      revalidateBooking(bookingId)
      revalidatePath('/reports')
    }
  }

  // A training session on this job: this is its customer (main) report. Idempotent, never throws.
  await linkReportToSession(bookingId, reportId)
  redirect(`/reports/${reportId}/edit`)
}
