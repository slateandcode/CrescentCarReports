'use server'

import { revalidatePath } from 'next/cache'
import { createClient, createServiceClient, isServiceConfigured } from '@/lib/supabase/server'
import { IS_DEMO } from '@/lib/env'
import { getSessionUser } from '@/lib/auth'
import { SOURCE_OPTIONS, type Booking } from '@/lib/booking-types'
import { isB2B } from '@/lib/b2b-accounts'
import { estimateDrive } from '@/lib/travel'
import { NEXT_REASONS, type LegType, type TravelLeg } from '@/lib/travel-legs'
import { traineeOnJob, travellerDay } from '@/lib/report-job'

/**
 * Report-side writes to the job behind a report (the editor's Job and Travel
 * cards, v456). Inspectors can't UPDATE bookings (RLS), so after checking the
 * caller is the assigned inspector (or an admin) these write through the
 * service role / SECURITY DEFINER RPCs. On a trainee's training report (037)
 * the Travel card records the TRAINEE's own drive to the session.
 */

interface Result {
  ok: boolean
  error?: string
}

async function loadBooking(id: string): Promise<Booking | null> {
  if (IS_DEMO) {
    const { demoBookingsState } = await import('@/lib/bookings-demo')
    return demoBookingsState().bookings.find((b) => b.id === id) ?? null
  }
  const db = isServiceConfigured() ? createServiceClient() : await createClient()
  const { data } = await db.from('bookings').select('*').eq('id', id).maybeSingle()
  return (data as Booking | null) ?? null
}

async function guard(bookingId: string): Promise<{ booking: Booking; admin: boolean } | { error: string }> {
  const session = await getSessionUser()
  if (!session) return { error: 'Sign in again.' }
  const booking = await loadBooking(bookingId)
  if (!booking) return { error: 'Booking not found.' }
  const admin = session.profile.role === 'admin'
  if (!admin && booking.assigned_inspector !== session.id) return { error: 'This job is assigned to someone else.' }
  return { booking, admin }
}

/**
 * Whose drive a Travel card save records, and whether the caller may save it:
 * the trainee on their own training report for this job (or an admin for
 * them); otherwise the job's assigned inspector (or an admin).
 */
async function travelGuard(
  bookingId: string,
  reportId: string,
): Promise<{ booking: Booking; admin: boolean; traveller: string; trainingReportId: string | null } | { error: string }> {
  const session = await getSessionUser()
  if (!session) return { error: 'Sign in again.' }
  const booking = await loadBooking(bookingId)
  if (!booking) return { error: 'Booking not found.' }
  const admin = session.profile.role === 'admin'
  const trainee = typeof reportId === 'string' && reportId ? await traineeOnJob(reportId, bookingId) : null
  if (trainee) {
    if (!admin && trainee.traineeId !== session.id) return { error: 'This training report belongs to someone else.' }
    if (!admin && trainee.status === 'completed') return { error: 'The report is completed — ask an admin to correct the travel.' }
    return { booking, admin, traveller: trainee.traineeId, trainingReportId: reportId }
  }
  if (!admin && booking.assigned_inspector !== session.id) return { error: 'This job is assigned to someone else.' }
  if (!booking.assigned_inspector) return { error: 'Assign the job first.' }
  return { booking, admin, traveller: booking.assigned_inspector, trainingReportId: null }
}

/** v284: "How did the customer find us?" — asked once, for a new customer, on the job. */
export async function saveJobSource(bookingId: string, key: string, detail: string): Promise<Result> {
  const g = await guard(bookingId)
  if ('error' in g) return { ok: false, error: g.error }
  const opt = SOURCE_OPTIONS.find((o) => o.key === key)
  if (!opt) return { ok: false, error: 'Pick where the customer found us.' }
  const d = detail.trim().slice(0, 120)
  if (opt.detail && !d) return { ok: false, error: opt.detail }
  // A source that came with the booking is locked for inspectors (admins may correct it).
  if (g.booking.customer_source && !g.admin) return { ok: false, error: 'The source is already set on this booking.' }
  // B2B (Alpha, Cash & Cars) is the job's type, set when it is booked — not a lead source. Switching
  // into it would drop the revenue (P&L counts B2B through its report brand); out of it, double-count Home.
  if (isB2B(opt.source) || isB2B(g.booking.customer_source)) return { ok: false, error: 'B2B jobs (Alpha, Cash & Cars) are set when the job is booked, not here.' }
  const patch = { customer_source: opt.source, source_attribution: opt.attribution, source_detail: opt.detail ? d : null }

  if (IS_DEMO) {
    const { demoUpdateBooking } = await import('@/lib/bookings-demo')
    demoUpdateBooking(bookingId, patch)
  } else {
    if (!isServiceConfigured() && !g.admin) return { ok: false, error: 'Ask an admin to set the source.' }
    const db = g.admin ? await createClient() : createServiceClient()
    const { error } = await db.from('bookings').update(patch).eq('id', bookingId)
    if (error) return { ok: false, error: /source_attribution|source_detail|schema cache/i.test(error.message) ? 'Apply migration 033 first.' : error.message }
  }
  revalidatePath(`/bookings/${bookingId}`)
  // The report editor's Job card shows the source too — without this its
  // router.refresh() could be served the cached "Not recorded yet".
  revalidatePath('/reports/[id]/edit', 'page')
  return { ok: true }
}

export interface TravelInput {
  bookingId: string
  reportId: string
  /** Where they came from. */
  from: { label: string; lat?: number | null; lng?: number | null }
  /** The inspector came straight from the job before this one (the "Last job" choice). */
  fromPrevJob?: boolean
  /** Manual km for the incoming leg (when the estimate is wrong or unknown), with a reason. */
  fromKm?: number | null
  fromReason?: string
  /** Why they're leaving, and where to. */
  next: { type: LegType; label: string; lat?: number | null; lng?: number | null; bookingId?: string | null }
  nextKm?: number | null
  nextReason?: string
}

/**
 * The report's Travel card (v310): "Where did you come from?" and "Where are
 * you going next?" → two legs on the inspector's day (034), replaced on every
 * save so a retry is harmless. Km come from the area model unless typed in
 * with a reason (production: the Routes API behind estimateDrive).
 */
export async function saveJobTravel(input: TravelInput): Promise<Result & { incomingKm?: number; outgoingKm?: number }> {
  const g = await travelGuard(input.bookingId, input.reportId)
  if ('error' in g) return { ok: false, error: g.error }
  const b = g.booking
  const traveller = g.traveller
  if (!NEXT_REASONS.includes(input.next.type)) return { ok: false, error: 'Pick where you’re going next.' }
  const fromLabel = input.from.label.trim().slice(0, 200)
  const nextLabel = input.next.label.trim().slice(0, 200)
  if (!fromLabel) return { ok: false, error: 'Where did you come from?' }
  if (!nextLabel) return { ok: false, error: 'Where are you going next?' }

  const jobPlace = { label: `${b.address}, ${b.emirate}`, lat: b.location_lat, lng: b.location_lng }
  const start = Number(b.slot_time.slice(0, 2)) * 60 + Number(b.slot_time.slice(3, 5))
  const legKm = (from: typeof jobPlace, to: typeof jobPlace, depart: number, manual: number | null | undefined, reason: string | undefined) => {
    if (manual != null) {
      if (!Number.isFinite(manual) || manual < 0 || manual > 1000) return { error: 'Enter the km as a number.' as const }
      if (!reason?.trim()) return { error: 'Say why the km differ from the estimate.' as const }
      return { km: Math.round(manual * 10) / 10, source: 'manual' as const, reason: reason.trim().slice(0, 200) }
    }
    const d = estimateDrive(from, to, depart)
    if (d.km == null) return { error: `We can’t place “${from.label === jobPlace.label ? to.label : from.label}” — type the km and why.` as const }
    return { km: d.km, source: 'estimate' as const, reason: null }
  }

  const fromPlace = { label: fromLabel, lat: input.from.lat ?? null, lng: input.from.lng ?? null }
  const nextPlace = { label: nextLabel, lat: input.next.lat ?? null, lng: input.next.lng ?? null }
  // Came straight from the previous job, whose travel already says "Next job → here"?
  // That drive is counted there — record this side at 0 km so it's never paid twice.
  const already = input.fromPrevJob ? await previousCountsThisDrive(b, traveller) : false
  const inc = already
    ? ({ km: 0, source: 'estimate' as const, reason: 'Counted on the previous job’s travel' })
    : legKm(fromPlace, jobPlace, start - 45, input.fromKm, input.fromReason)
  if ('error' in inc) return { ok: false, error: inc.error }
  const out = legKm(jobPlace, nextPlace, start + 90, input.nextKm, input.nextReason)
  if ('error' in out) return { ok: false, error: out.error }

  const day = await dayIndex(b, traveller)
  const legs: Omit<TravelLeg, 'id' | 'inspector_id'>[] = [
    {
      work_date: b.inspection_date,
      seq: day * 2 + 1,
      direction: 'incoming',
      leg_type: 'inspection',
      from_label: fromPlace.label,
      from_lat: fromPlace.lat,
      from_lng: fromPlace.lng,
      to_label: jobPlace.label,
      to_lat: jobPlace.lat,
      to_lng: jobPlace.lng,
      distance_km: inc.km,
      distance_source: inc.source,
      override_reason: inc.reason,
      booking_id: b.id,
      report_id: input.reportId,
      next_booking_id: null,
    },
    {
      work_date: b.inspection_date,
      seq: day * 2 + 2,
      direction: 'outgoing',
      leg_type: input.next.type,
      from_label: jobPlace.label,
      from_lat: jobPlace.lat,
      from_lng: jobPlace.lng,
      to_label: nextPlace.label,
      to_lat: nextPlace.lat,
      to_lng: nextPlace.lng,
      distance_km: out.km,
      distance_source: out.source,
      override_reason: out.reason,
      booking_id: b.id,
      report_id: input.reportId,
      next_booking_id: input.next.type === 'next_job' ? (input.next.bookingId ?? null) : null,
    },
  ]

  if (IS_DEMO) {
    const { demoSaveJobLegs } = await import('@/lib/travel-legs')
    await demoSaveJobLegs(
      b.id,
      traveller,
      legs.map((l, i) => ({ ...l, id: `demo-leg-${b.id}-${traveller}-${i}`, inspector_id: traveller })),
    )
  } else {
    const supabase = await createClient()
    // The RPC replaces this person's two legs on the job atomically (a retry is harmless).
    const { error } = await supabase.rpc('save_job_travel', {
      p: { booking_id: b.id, legs, ...(g.trainingReportId ? { training_report_id: g.trainingReportId } : {}) },
    })
    if (error) {
      if (error.message.includes('REPORT_COMPLETED')) return { ok: false, error: 'The report is completed — ask an admin to correct the travel.' }
      if (error.message.includes('NOT_THIS_JOB')) return { ok: false, error: 'This training report isn’t on this job any more — reload the page.' }
      if (error.message.includes('FORBIDDEN')) return { ok: false, error: 'Only the person who drove there (or an admin) can save this travel.' }
      if (/save_job_travel|travel_legs|schema cache/i.test(error.message)) return { ok: false, error: 'Apply migration 034 (travel legs) first.' }
      return { ok: false, error: error.message }
    }
  }
  revalidatePath(`/reports/${input.reportId}/edit`)
  return { ok: true, incomingKm: inc.km, outgoingKm: out.km }
}

/** Does this person's previous job's saved travel already go "Next job → this job"? */
async function previousCountsThisDrive(b: Booking, traveller: string): Promise<boolean> {
  if (IS_DEMO) {
    const { getTravelLegs } = await import('@/lib/travel-legs')
    const legs = await getTravelLegs({ from: b.inspection_date, to: b.inspection_date, inspectorId: traveller })
    return legs.some((l) => l.direction === 'outgoing' && l.leg_type === 'next_job' && l.next_booking_id === b.id && l.booking_id !== b.id)
  }
  const db = isServiceConfigured() ? createServiceClient() : await createClient()
  const { data } = await db
    .from('travel_legs')
    .select('id')
    .eq('inspector_id', traveller)
    .eq('direction', 'outgoing')
    .eq('leg_type', 'next_job')
    .eq('next_booking_id', b.id)
    .neq('booking_id', b.id)
    .limit(1)
  return Boolean(data?.length)
}

/** 0-based position of a job in this person's day — their jobs plus any training inspections (legs are ordered by it). */
async function dayIndex(b: Booking, traveller: string): Promise<number> {
  const day = await travellerDay(traveller, b.inspection_date)
  const sorted = [...day.filter((x) => x.id !== b.id), b].sort((x, y) => x.slot_time.localeCompare(y.slot_time))
  return Math.max(0, sorted.findIndex((x) => x.id === b.id))
}
