import type { BookingSource } from './booking-types'

/** Where a job came from, as the Jobs page and the P&L list it. */
export type JobSource = 'google' | 'tiktok' | 'meta' | 'referral' | 'alpha' | 'cashandcars' | 'other'

export const JOB_SOURCES: { key: JobSource; label: string; dot: string }[] = [
  { key: 'google', label: 'Google', dot: 'rgb(var(--chart-1))' },
  { key: 'tiktok', label: 'TikTok', dot: 'rgb(var(--chart-5))' },
  { key: 'meta', label: 'Meta', dot: 'rgb(var(--chart-7))' },
  { key: 'referral', label: 'Referral', dot: 'rgb(var(--chart-6))' },
  { key: 'alpha', label: 'Alpha (B2B)', dot: 'rgb(var(--chart-2))' },
  { key: 'cashandcars', label: 'Cash & Cars (B2B)', dot: 'rgb(var(--chart-3))' },
  { key: 'other', label: 'Other', dot: 'rgb(var(--chart-4))' },
]

/** A booking's source in that list: direct, unknown and unrecorded are Other. */
export const jobSourceOf = (s: BookingSource | string | null | undefined): JobSource =>
  s && s !== 'direct' && JOB_SOURCES.some((x) => x.key === s) ? (s as JobSource) : 'other'

export type JobStatus = 'done' | 'upcoming' | 'cancelled'

/** One job and what it earned. */
export interface JobRow {
  id: string
  /** Its booking (the reference the customer has), and every report on the car. */
  bookingId: string | null
  reportIds: string[]
  /** YYYY-MM-DD */
  date: string
  /** Start, minutes from midnight; null when the job has no booked time. */
  min: number | null
  customer: string
  car: string
  area: string
  inspectorId: string | null
  /** First name; "Unassigned" until someone is on it. */
  inspector: string
  source: JobSource
  pkg: string
  status: JobStatus
  /** AED; null when no price was ever recorded (counts as 0). */
  price: number | null
  /** How it was paid: "Paid by card", "Cash collected", "Invoice"… */
  pay: string
  /** AED; null on a screen that may not see it (the manager's). */
  commission: number | null
  /** This job's share of the day. */
  km: number
  fuel: number
  /** The whole day: km, fuel, jobs it is shared between, AED per km. */
  dayKm: number
  dayFuel: number
  dayJobs: number
  rate: number
  /** No route for the day: 90 km per job. */
  estimated: boolean
  /** "Home → Al Quoz → Home"; null when there is no route. */
  chain: string | null
  /** A trainee who drove their own car to this job: their share, already inside km and fuel. */
  rider: { name: string; km: number; fuel: number } | null
  /** Everyone else on the job (a trainee riding along). */
  riderIds: string[]
  /** It has a completed report: what Payroll and the fuel table count as a job. */
  reported: boolean
  /** Price − commission − fuel; null where the commission is hidden. */
  net: number | null
}
