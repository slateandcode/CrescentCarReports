import { normalizePhoneForWa } from '@/lib/utils'
import { JOB_MINUTES, JOB_TYPE_LABELS, formatMinutes, googleMapsUrl, hmToMinutes, jobTypeOf, type Booking } from '@/lib/booking-types'
import { aedText } from './bits'

/**
 * The job hand-off an inspector gets on WhatsApp (no WhatsApp API, D4 — staff
 * open the chat with this ready to send). One builder for the Assign panel,
 * the booking page and Automatic activity, so a manual assignment and an
 * automatic one tell the inspector exactly the same thing.
 */

export type JobMessageBooking = Pick<
  Booking,
  | 'id'
  | 'customer_name'
  | 'customer_phone'
  | 'address'
  | 'emirate'
  | 'location_lat'
  | 'location_lng'
  | 'inspection_date'
  | 'total_price'
  | 'car_year'
  | 'car_make'
  | 'car_model'
  | 'payment_method'
  | 'cash_collected_at'
  | 'deposit_aed'
  | 'balance_paid_at'
> & { jobLabel: string }

/** `startMin` / `durationMin`: the job as the schedule has it. */
export function jobMessage(b: JobMessageBooking, startMin: number, durationMin: number): string {
  const vehicle = [b.car_year, b.car_make, b.car_model].filter(Boolean).join(' ')
  return [
    `New job — ${b.id}`,
    `${new Date(`${b.inspection_date}T12:00:00Z`).toLocaleDateString('en-GB', { weekday: 'short', day: 'numeric', month: 'short', timeZone: 'UTC' })} · ${formatMinutes(startMin)} · ${durationMin} min`,
    `${b.jobLabel} · ${vehicle} · ${aedText(b.total_price)}`,
    `Customer: ${b.customer_name} · ${b.customer_phone}`,
    `Location: ${b.address}, ${b.emirate}`,
    `Map: ${googleMapsUrl(b)}`,
    b.payment_method === 'cash' && !b.cash_collected_at ? `Collect cash: ${aedText(b.total_price)}` : null,
    // v449: a deposit job tells the inspector what's left to collect.
    b.payment_method === 'deposit' && b.deposit_aed
      ? b.balance_paid_at
        ? `Deposit ${aedText(b.deposit_aed)} + balance paid — nothing to collect`
        : `DEPOSIT ${aedText(b.deposit_aed)} PAID · collect remaining ${aedText(Math.max(0, b.total_price - b.deposit_aed))}`
      : null,
  ]
    .filter(Boolean)
    .join('\n')
}

/** wa.me chat to the inspector with a booking's job (its own slot and duration); null without a usable phone. */
export function jobWhatsAppHref(inspectorPhone: string | null | undefined, b: Omit<JobMessageBooking, 'jobLabel'> & Pick<Booking, 'slot_time' | 'package_id' | 'customer_source'>): string | null {
  const phone = normalizePhoneForWa(inspectorPhone)
  if (phone.length < 8) return null
  const job = jobTypeOf(b)
  return `https://wa.me/${phone}?text=${encodeURIComponent(jobMessage({ ...b, jobLabel: JOB_TYPE_LABELS[job] }, hmToMinutes(b.slot_time), JOB_MINUTES[job]))}`
}
