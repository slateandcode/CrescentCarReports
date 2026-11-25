/** Travel-leg vocabulary (client- and server-safe). Data access lives in lib/travel-legs.ts. */

export type LegType = 'inspection' | 'next_job' | 'fuel' | 'meal' | 'prayer' | 'waiting' | 'personal' | 'home' | 'other'
export type LegDirection = 'incoming' | 'outgoing' | 'manual'

export const LEG_TYPE_LABELS: Record<LegType, string> = {
  inspection: 'Inspection',
  next_job: 'Next job',
  fuel: 'Fuel stop',
  meal: 'Lunch / meal',
  prayer: 'Masjid for prayers',
  waiting: 'Venue to wait for next job',
  personal: 'Personal matter',
  home: 'Home',
  other: 'Other',
}

/** "Where are you going next?" — the client's reasons, in their order (v310). */
export const NEXT_REASONS: LegType[] = ['next_job', 'fuel', 'meal', 'prayer', 'waiting', 'personal', 'home']

export interface TravelLeg {
  id: string
  inspector_id: string
  work_date: string
  seq: number
  direction: LegDirection
  leg_type: LegType
  from_label: string
  from_lat: number | null
  from_lng: number | null
  to_label: string
  to_lat: number | null
  to_lng: number | null
  distance_km: number
  distance_source: 'estimate' | 'maps' | 'manual'
  override_reason: string | null
  booking_id: string | null
  report_id: string | null
  next_booking_id: string | null
}
