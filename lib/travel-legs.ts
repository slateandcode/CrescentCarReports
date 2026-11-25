import { createClient, createServiceClient, isServiceConfigured } from '@/lib/supabase/server'
import { IS_DEMO } from '@/lib/env'
import { assertRead } from '@/lib/supabase/fetch-all'
import { estimateDrive } from './travel'

/**
 * Travel legs (migration 034): each inspector's day as a chain of drives —
 * Home → Job 1 → Fuel → Job 2 → Home — captured inside the report after Start
 * report (v456). Fuel allowance = Σ leg km × the car's AED per km; Payroll
 * recovers Alaan spend above it. Server only.
 */

export { LEG_TYPE_LABELS, NEXT_REASONS, type LegDirection, type LegType, type TravelLeg } from './travel-legs-types'
import type { LegDirection, LegType, TravelLeg } from './travel-legs-types'

const COLS = 'id, inspector_id, work_date, seq, direction, leg_type, from_label, from_lat, from_lng, to_label, to_lat, to_lng, distance_km, distance_source, override_reason, booking_id, report_id, next_booking_id'

/**
 * Legs dated within [from, to] (yyyy-MM-dd), optionally for one inspector.
 * `service`: read with the service role (an inspector's own payslip needs
 * nothing else, but admin views of several people use their own RLS). A missing
 * table (034 not applied) reads as no legs.
 */
export async function getTravelLegs(opts: { from: string; to: string; inspectorId?: string; service?: boolean }): Promise<TravelLeg[]> {
  if (IS_DEMO) {
    const legs = await demoLegs()
    return dedupeChain(legs.filter((l) => l.work_date >= opts.from && l.work_date <= opts.to && (!opts.inspectorId || l.inspector_id === opts.inspectorId)))
  }
  const db = opts.service && isServiceConfigured() ? createServiceClient() : await createClient()
  let q = db.from('travel_legs').select(COLS).gte('work_date', opts.from).lte('work_date', opts.to)
  if (opts.inspectorId) q = q.eq('inspector_id', opts.inspectorId)
  const { data, error } = await q.order('work_date').order('seq').limit(5000)
  // A missing table (034 not applied) reads as no legs; any other failure must not
  // silently turn into "no travel" (and so 90 km estimates) — it surfaces.
  assertRead('Travel legs', error)
  return dedupeChain(((data as TravelLeg[]) ?? []).map((l) => ({ ...l, distance_km: Number(l.distance_km) })))
}

/**
 * The earliest leg date within [from, to] (same filters and client as getTravelLegs):
 * null = no legs in the range; undefined = couldn't tell (any error), so the caller
 * reads the whole range as before.
 */
export async function firstLegDate(opts: { from: string; to: string; inspectorId?: string; service?: boolean }): Promise<string | null | undefined> {
  if (IS_DEMO) return undefined
  const db = opts.service && isServiceConfigured() ? createServiceClient() : await createClient()
  let q = db.from('travel_legs').select('work_date').gte('work_date', opts.from).lte('work_date', opts.to)
  if (opts.inspectorId) q = q.eq('inspector_id', opts.inspectorId)
  const { data, error } = await q.order('work_date').limit(1)
  if (error) return undefined
  return (data?.[0] as { work_date?: string } | undefined)?.work_date ?? null
}

/**
 * The drive between two jobs is owned by the earlier job's "Next job" leg. If
 * the later job's incoming leg came from that same job (the inspector answered
 * "Last job" too), it's the same drive — count it once (km → 0 on the copy).
 * Per person: on a training inspection the main inspector and the trainee each
 * drive there, so one person's "Next job" never zeroes the other's drive.
 */
export function dedupeChain(legs: TravelLeg[]): TravelLeg[] {
  const key = (inspector: string, booking: string) => `${inspector}|${booking}`
  const counted = new Set(
    legs.filter((l) => l.direction === 'outgoing' && l.leg_type === 'next_job' && l.next_booking_id).map((l) => key(l.inspector_id, l.next_booking_id as string)),
  )
  return legs.map((l) => (l.direction === 'incoming' && l.booking_id && counted.has(key(l.inspector_id, l.booking_id)) && l.distance_km > 0 ? { ...l, distance_km: 0 } : l))
}

/** Is migration 034 applied (travel legs can be recorded)? Demo: yes. */
export async function travelLegsReady(): Promise<boolean> {
  if (IS_DEMO) return true
  const db = isServiceConfigured() ? createServiceClient() : await createClient()
  const { error } = await db.from('travel_legs').select('id').limit(1)
  return !error
}

/** Work km per inspector (Σ legs). An inspector with no legs in the range is absent. */
export function kmByInspector(legs: TravelLeg[]): Map<string, number> {
  const out = new Map<string, number>()
  for (const l of legs) out.set(l.inspector_id, Math.round(((out.get(l.inspector_id) ?? 0) + l.distance_km) * 10) / 10)
  return out
}

/** Km per inspector per day ('id|yyyy-MM-dd' → km). */
export function kmByDay(legs: TravelLeg[]): Map<string, number> {
  const out = new Map<string, number>()
  for (const l of legs) {
    const k = `${l.inspector_id}|${l.work_date}`
    out.set(k, Math.round(((out.get(k) ?? 0) + l.distance_km) * 10) / 10)
  }
  return out
}

/** "Home → Al Quoz → Fuel → Business Bay → Home" for one inspector-day. */
export function dayChain(legs: TravelLeg[]): string {
  const sorted = [...legs].sort((a, b) => a.seq - b.seq)
  if (!sorted.length) return ''
  const short = (s: string) => s.split(',')[0].trim()
  const stops = [short(sorted[0].from_label), ...sorted.map((l) => (l.leg_type === 'fuel' ? 'Fuel' : l.leg_type === 'meal' ? 'Lunch' : l.leg_type === 'prayer' ? 'Masjid' : short(l.to_label)))]
  return stops.filter((s, i) => i === 0 || s !== stops[i - 1]).join(' → ')
}

// ── Preview data ────────────────────────────────────────────────────────────

// v2: legs are per person on a job (a trainee records their own drive to a training inspection).
const g = globalThis as unknown as { __crescentTravelDemoV2?: TravelLeg[] }

/**
 * Preview: legs built from the demo jobs already done (yesterday and earlier,
 * plus today's finished ones) — Home → each job → Home, km from the area model.
 * A trainee's training inspections (037 sessions) are on their day too: they
 * drive their own car there.
 */
async function demoLegs(): Promise<TravelLeg[]> {
  if (g.__crescentTravelDemoV2) return g.__crescentTravelDemoV2
  const [{ demoBookingsState }, { trainingSessionsDemo, demoSessionBookingSnapshot }] = await Promise.all([import('./bookings-demo'), import('./training-demo')])
  const s = demoBookingsState()
  const today = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Dubai' }).format(new Date())
  const legs: TravelLeg[] = []
  type DayJob = Pick<(typeof s.bookings)[number], 'id' | 'address' | 'emirate' | 'slot_time' | 'inspection_date' | 'booking_status'>
  const days = new Map<string, DayJob[]>()
  const add = (person: string, b: DayJob) => {
    if (b.inspection_date > today || b.booking_status === 'cancelled' || b.booking_status === 'pending_payment') return
    const k = `${person}|${b.inspection_date}`
    days.set(k, [...(days.get(k) ?? []), b])
  }
  for (const b of s.bookings) if (b.assigned_inspector) add(b.assigned_inspector, b)
  for (const session of trainingSessionsDemo().sessions) {
    if (session.cancelled_at || !session.booking_id) continue
    const b = s.bookings.find((x) => x.id === session.booking_id) ?? demoSessionBookingSnapshot(session.booking_id)
    if (b) add(session.trainee_id, b)
  }
  for (const [k, jobs] of days) {
    const [inspector, date] = k.split('|')
    const home = s.inspectors.find((i) => i.id === inspector)?.home_label || 'Ajman'
    const ordered = [...jobs].sort((a, b) => a.slot_time.localeCompare(b.slot_time))
    let from = home
    ordered.forEach((b, i) => {
      const to = `${b.address}, ${b.emirate}`
      legs.push(leg(inspector, date, i * 2 + 1, 'incoming', 'inspection', from, to, b.id))
      const next = ordered[i + 1]
      const nextTo = next ? `${next.address}, ${next.emirate}` : home
      legs.push(leg(inspector, date, i * 2 + 2, 'outgoing', next ? 'next_job' : 'home', to, nextTo, b.id, next?.id ?? null))
      from = nextTo
    })
  }
  g.__crescentTravelDemoV2 = legs
  return legs
}

function leg(inspector: string, date: string, seq: number, direction: LegDirection, type: LegType, from: string, to: string, bookingId: string, next: string | null = null): TravelLeg {
  const d = estimateDrive(from, to, 12 * 60)
  return {
    id: `demo-leg-${inspector}-${date}-${seq}`,
    inspector_id: inspector,
    work_date: date,
    seq,
    direction,
    leg_type: type,
    from_label: from,
    from_lat: null,
    from_lng: null,
    to_label: to,
    to_lat: null,
    to_lng: null,
    distance_km: d.km ?? 0,
    distance_source: 'estimate',
    override_reason: null,
    booking_id: bookingId,
    report_id: null,
    next_booking_id: next,
  }
}

/** Preview: replace one person's incoming / outgoing legs on a job (the report's Travel card). */
export async function demoSaveJobLegs(bookingId: string, inspectorId: string, next: TravelLeg[]): Promise<void> {
  const legs = await demoLegs()
  g.__crescentTravelDemoV2 = [
    ...legs.filter((l) => !(l.booking_id === bookingId && l.inspector_id === inspectorId && (l.direction === 'incoming' || l.direction === 'outgoing'))),
    ...next,
  ]
}
