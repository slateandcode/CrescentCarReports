/**
 * Customer updates staff must send (v456, reworded for v591's Pending payment
 * & First Paid Wins). There's no WhatsApp Business API (D4), so each is a
 * ready-made message opened with wa.me; staff press Mark handled once it's
 * sent. The wording is the client's (mockup v414 / v443 / v591).
 */

export type NoticeKind = 'original_time_lost' | 'payment_prevented_no_capacity' | 'simultaneous_payment_conflict' | 'recheck_no_capacity'

export const NOTICE_TITLES: Record<NoticeKind, string> = {
  original_time_lost: 'Time taken — another customer paid first',
  payment_prevented_no_capacity: 'Paid, but the time was gone',
  simultaneous_payment_conflict: 'Two payments for the same time',
  recheck_no_capacity: 'Recheck found the time gone',
}

const first = (name: string) => name.trim().split(/\s+/)[0] || ''

/** "Today 4:00 PM, Today 4:30 PM or Tomorrow 10:00 AM" — or a call-back line when there are none. */
export function altText(alts: string[]): string {
  if (!alts.length) return 'none right now — we will call you with the next free time'
  if (alts.length === 1) return alts[0]
  return `${alts.slice(0, -1).join(', ')} or ${alts[alts.length - 1]}`
}

export function noticeMessage(kind: NoticeKind, customer: string, time: string, alts: string[] = []): string {
  const hi = `Hi ${first(customer)}`
  switch (kind) {
    case 'original_time_lost':
      return `${hi}, ${time} was just booked by another customer first. Your card has not been charged. Please choose another available time. Current options: ${altText(alts)}.`
    case 'payment_prevented_no_capacity':
      return `${hi}, ${time} was just booked by another customer first. Your card has not been charged. Please choose another available time. Current options: ${altText(alts)}.`
    case 'simultaneous_payment_conflict':
      return `${hi}, that inspection time was taken while your payment was being processed. Your card should not be charged. Please choose another available time.`
    case 'recheck_no_capacity':
      return `${hi}, ${time} is no longer currently available. We have not taken payment. Current alternatives: ${altText(alts)}.`
  }
}
