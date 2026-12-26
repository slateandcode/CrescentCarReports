import { createServiceClient, isServiceConfigured } from '@/lib/supabase/server'
import { IS_DEMO } from '@/lib/env'
import type { SessionUser } from '@/lib/auth'
import type { Booking, BookingPaymentMethod } from '@/lib/booking-types'
import type { InspectionReport, PackageType, ReportBrand } from '@/lib/report-types'
import { B2B_ACCOUNTS, isB2B } from '@/lib/b2b-accounts'

/**
 * Walk-in jobs (decision D1: money lives on the job, every customer report
 * links to one). A report started from "Choose a package" without a booking
 * creates its job here: the price, how the customer paid, the inspector and
 * today's time. Revenue, cash custody, the source question
 * then work as for any booked job. The customer and vehicle are copied from
 * the report when it's completed (syncWalkInJob).
 *
 * Best effort: before migrations 032/040 the insert can fail — the report is
 * still created, just without its job (as before).
 */

import type { WalkInInput } from './walk-in-types'
export type { WalkInInput, WalkInPayment } from './walk-in-types'

const PACKAGE_NAMES: Record<PackageType, string> = { standard: 'Standard', comprehensive: 'Comprehensive', premium: 'Premium', supercar: 'Supercar' }

/** Now in Dubai, rounded down to the quarter hour ("14:30"). */
function quarterNow(): { date: string; slot: string } {
  const parts = new Intl.DateTimeFormat('en-GB', { timeZone: 'Asia/Dubai', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hour12: false }).formatToParts(new Date())
  const get = (t: string) => parts.find((p) => p.type === t)?.value ?? '00'
  const h = get('hour') === '24' ? '00' : get('hour')
  const m = String(Math.floor(Number(get('minute')) / 15) * 15).padStart(2, '0')
  return { date: `${get('year')}-${get('month')}-${get('day')}`, slot: `${h}:${m}` }
}

function draftJob(id: string, reportId: string, pkg: PackageType, brand: ReportBrand, input: WalkInInput, session: SessionUser): Booking {
  const now = new Date().toISOString()
  const { date, slot } = quarterNow()
  // A B2B account (Alpha, Cash & Cars) is invoiced in its batch — never cash or card on the spot.
  const b2b = isB2B(brand) ? B2B_ACCOUNTS[brand] : null
  const method: BookingPaymentMethod = b2b ? 'invoice' : (input.payment as BookingPaymentMethod)
  const confirmedPaid = method === 'online' || method === 'bank_transfer'
  const price = Math.max(0, Math.round(input.price))
  return {
    id,
    created_at: now,
    updated_at: now,
    customer_name: b2b ? b2b.customerName : 'Walk-in customer',
    customer_phone: '',
    customer_email: null,
    emirate: 'Dubai',
    distance_class: 'normal',
    address: 'Walk-in · on site',
    location_lat: null,
    location_lng: null,
    parking_type: null,
    additional_notes: null,
    car_make: '',
    car_model: '',
    car_year: '',
    vin: null,
    plate_number: null,
    inspection_date: date,
    slot_time: slot,
    package_id: pkg,
    package_name: PACKAGE_NAMES[pkg],
    package_price: price,
    travel_fee: 0,
    total_price: price,
    amount_paid: null,
    discount_amount: null,
    promo_code: null,
    stripe_session_id: null,
    stripe_payment_intent_id: null,
    payment_status: confirmedPaid ? 'paid' : 'manual',
    booking_status: 'inspection_in_progress',
    hold_expires_at: null,
    paid_at: confirmedPaid ? now : null,
    cancelled_at: null,
    assigned_inspector: session.id,
    report_id: reportId,
    admin_notes: 'Walk-in — created with the report',
    manual_booking: true,
    created_by: session.id,
    google_calendar_event_id: null,
    payment_method: method,
    // Cash was taken on the spot: it's in this inspector's hands now (custody starts here).
    cash_collected_at: method === 'cash' ? now : null,
    cash_collected_by: method === 'cash' ? session.id : null,
    // A B2B walk-in carries its account as the source, as a booked B2B job does.
    customer_source: b2b ? b2b.id : null,
    hold_inspector: session.id,
    assigned_at: now,
    assigned_by: session.id,
    manual_payment_confirmed_at: confirmedPaid ? now : null,
    manual_payment_confirmed_by: confirmedPaid ? session.id : null,
    walk_in: true,
  }
}

/** Create the job behind a walk-in report. Returns the booking id, or null when it couldn't be created. */
export async function createWalkInJob(reportId: string, pkg: PackageType, brand: ReportBrand, input: WalkInInput, session: SessionUser): Promise<string | null> {
  if (input.payment === 'none' && !isB2B(brand)) return null
  if (IS_DEMO) {
    const { demoBookingsState } = await import('./bookings-demo')
    const s = demoBookingsState()
    // Idempotent: a retried start never creates a second job (or a second lot of cash).
    const existing = s.bookings.find((b) => b.report_id === reportId)
    if (existing) return existing.id
    const id = `CCB-W${Math.random().toString(36).slice(2, 7).toUpperCase()}`
    s.bookings.push(draftJob(id, reportId, pkg, brand, input, session))
    return id
  }
  if (!isServiceConfigured()) return null
  // Inspectors can't insert bookings under RLS; the session was checked by the caller.
  const db = createServiceClient()
  try {
    // Idempotent: a retried start (lost reply on a weak signal) finds the job its
    // first attempt created — a second insert would double the revenue and, on a
    // cash walk-in, the cash this inspector is recorded as holding.
    const { data: existing, error: existingErr } = await db.from('bookings').select('id').eq('report_id', reportId).limit(1).maybeSingle()
    if (existingErr) {
      console.error('[walk-in] job lookup failed', { reportId, error: existingErr.message })
      return null
    }
    if (existing) return existing.id as string
    const { data: ref, error: refErr } = await db.rpc('next_booking_reference')
    if (refErr || !ref) {
      console.error('[walk-in] job not created: no booking reference', { reportId, error: refErr?.message })
      return null
    }
    const { error } = await db.from('bookings').insert(draftJob(ref as string, reportId, pkg, brand, input, session))
    if (error) {
      console.error('[walk-in] job not created', { reportId, error: error.message })
      return null
    }
    return ref as string
  } catch (e) {
    console.error('[walk-in] job not created', { reportId, e })
    return null
  }
}

/** On completion: copy the customer and vehicle the inspector typed in the report onto its walk-in job. */
export async function syncWalkInJob(report: InspectionReport): Promise<void> {
  const patch = {
    // A B2B walk-in keeps its account name when the report has no customer typed in.
    customer_name: report.customer_name?.trim() || (isB2B(report.report_brand) ? B2B_ACCOUNTS[report.report_brand].customerName : 'Walk-in customer'),
    customer_phone: report.customer_phone?.trim() || '',
    customer_email: report.customer_email?.trim() || null,
    car_make: report.vehicle_make?.trim() || '',
    car_model: report.vehicle_model?.trim() || '',
    car_year: report.vehicle_year?.trim() || '',
    vin: report.vin?.trim() || null,
    plate_number: report.plate_number?.trim() || null,
    ...(report.inspection_location?.trim() ? { address: report.inspection_location.trim() } : {}),
  }
  if (IS_DEMO) {
    const { demoBookingsState, demoUpdateBooking } = await import('./bookings-demo')
    const b = demoBookingsState().bookings.find((x) => x.report_id === report.id && x.walk_in)
    if (b) demoUpdateBooking(b.id, patch)
    return
  }
  if (!isServiceConfigured()) return
  const { error } = await createServiceClient().from('bookings').update(patch).eq('report_id', report.id).eq('walk_in', true)
  // Before 040 there's no walk_in column (and so no walk-in jobs) — nothing to sync.
  if (error && !/walk_in/i.test(error.message)) console.error('[walk-in] sync failed', { reportId: report.id, error: error.message })
}

/** The walk-in jobs created with a report (read BEFORE deleting it — the delete clears report_id). */
export async function walkInJobsOf(reportId: string): Promise<{ id: string; reconciled: boolean }[]> {
  if (IS_DEMO) {
    const { demoBookingsState } = await import('./bookings-demo')
    return demoBookingsState()
      .bookings.filter((x) => x.report_id === reportId && x.walk_in)
      .map((b) => ({ id: b.id, reconciled: Boolean(b.cash_reconciled_at) }))
  }
  if (!isServiceConfigured()) return []
  const { data, error } = await createServiceClient().from('bookings').select('id, cash_reconciled_at').eq('report_id', reportId).eq('walk_in', true)
  // Before 040 there are no walk-in jobs.
  if (error || !data) return []
  return (data as { id: string; cash_reconciled_at: string | null }[]).map((b) => ({ id: b.id, reconciled: Boolean(b.cash_reconciled_at) }))
}

/**
 * Its walk-in report was deleted: cancel the job, so it stops counting as
 * revenue and its cash stops showing as held. Cash already handed to the CEO
 * (reconciled) stays on record. Only walk-in jobs ever come through here.
 */
export async function cancelWalkInJobs(jobs: { id: string; reconciled: boolean }[]): Promise<void> {
  const now = new Date().toISOString()
  for (const j of jobs) {
    const patch = { booking_status: 'cancelled' as const, cancelled_at: now, ...(j.reconciled ? {} : { cash_collected_at: null, cash_collected_by: null }) }
    if (IS_DEMO) {
      const { demoUpdateBooking } = await import('./bookings-demo')
      demoUpdateBooking(j.id, patch)
      continue
    }
    if (!isServiceConfigured()) return
    const { error } = await createServiceClient().from('bookings').update(patch).eq('id', j.id).eq('walk_in', true)
    if (error) console.error('[walk-in] cancel failed', { bookingId: j.id, error: error.message })
  }
}
