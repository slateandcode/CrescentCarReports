/** Walk-in job choices (client-safe — the server side is lib/walk-in.ts). */

export type WalkInPayment = 'cash' | 'online' | 'bank_transfer' | 'invoice' | 'none'

export interface WalkInInput {
  payment: WalkInPayment
  /** AED, whole dirhams. */
  price: number
}

export const WALK_IN_PAYMENTS: { value: WalkInPayment; label: string; hint: string }[] = [
  { value: 'cash', label: 'Cash', hint: 'Collected on site — goes into your cash held' },
  { value: 'online', label: 'Card / online', hint: 'Already paid by card or payment link' },
  { value: 'bank_transfer', label: 'Bank transfer', hint: 'Already received in the bank' },
  { value: 'invoice', label: 'Invoice later', hint: 'Bill the customer afterwards' },
  { value: 'none', label: 'No charge', hint: 'Re-inspection or test — no job is created' },
]
