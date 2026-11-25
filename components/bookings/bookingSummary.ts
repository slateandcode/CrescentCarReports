import { format } from 'date-fns'
import { PAYMENT_METHOD_LABELS, PAYMENT_STATUS_LABELS, aedFromFils, googleMapsUrl, showsDiscount, timeLabel, type Booking } from '@/lib/booking-types'

/**
 * The booking as plain text for "Copy details" (booking page and the All
 * bookings rows): one fact a line, ready to paste into WhatsApp or an email.
 * The exact pin wins over the address search when the customer sent one.
 */
export function bookingSummaryText(b: Booking, inspectorName: string | null): string {
  const car = [b.car_year, b.car_make, b.car_model].filter(Boolean).join(' ')
  const date = b.inspection_date ? format(new Date(`${b.inspection_date}T00:00:00`), 'EEE d MMM yyyy') : null
  const place = b.emirate && !b.address.toLowerCase().includes(b.emirate.toLowerCase()) ? `${b.address}, ${b.emirate}` : b.address
  const method = PAYMENT_METHOD_LABELS[b.payment_method ?? 'online']
  const paid =
    b.payment_method === 'cash'
      ? b.cash_collected_at
        ? 'cash collected'
        : `AED ${b.total_price} to collect on the day`
      : b.payment_method === 'deposit' && b.deposit_aed
        ? b.balance_paid_at
          ? 'paid in full'
          : b.paid_at
            ? `deposit AED ${b.deposit_aed} paid · balance AED ${Math.max(0, b.total_price - b.deposit_aed)} due`
            : `deposit AED ${b.deposit_aed} pending`
        : PAYMENT_STATUS_LABELS[b.payment_status]
  const total = showsDiscount(b) ? `${aedFromFils(b.amount_paid)} paid${b.promo_code ? ` (${b.promo_code})` : ''}` : `AED ${b.total_price}`

  return [
    `Booking ${b.id}`,
    `Customer: ${[b.customer_name, b.customer_phone].filter(Boolean).join(' · ')}`,
    car ? `Car: ${car}` : null,
    `When: ${[date, timeLabel(b.slot_time)].filter(Boolean).join(' · ')}`,
    `Location: ${place}`,
    `Maps: ${b.location_url || googleMapsUrl(b)}`,
    `Package: ${b.package_name} · ${total}${b.travel_fee > 0 ? ` incl. AED ${b.travel_fee} travel` : ''}`,
    `Payment: ${method} · ${paid}`,
    `Inspector: ${inspectorName ?? 'Not assigned yet'}`,
  ]
    .filter(Boolean)
    .join('\n')
}
