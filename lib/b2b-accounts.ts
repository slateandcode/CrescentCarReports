import type { ReportBrand } from './report-types'

/**
 * The B2B accounts: resellers who take the Premium inspection under their own
 * brand and are billed in a 1st / 15th batch, never per customer. Alpha
 * Worldwide came first (migrations 022, 027); Cash & Cars joined on 2026-10-30
 * (migration 041; Fahad 2026-10-31: "Like Alpha (B2B)").
 *
 * The account id IS the report brand and the invoice `kind`, so one string
 * links a report, its batch invoice and its revenue line. Pure and client-safe.
 *
 * It is also the booking source and job type (lib/booking-types.ts): a B2B
 * booking takes 120 min, is billed by invoice and goes to Khalid only (v456;
 * Cash & Cars follows Alpha, Fahad 2026-10-31). LIVE: the bookings
 * customer_source check needs 'cashandcars' (BACKEND_CONNECTION_PLAN §0.2).
 */

export type B2BAccountId = 'alpha' | 'cashandcars'

export interface B2BAccount {
  id: B2BAccountId
  brand: ReportBrand
  /** Short name on screens: tabs, tags, revenue lines. */
  name: string
  /** Who the batch invoice is made out to. */
  customerName: string
  /**
   * AED per inspection for new invoices and the uninvoiced estimates; each
   * invoice stores its own rate. Alpha's is an open client question (EXPANSION_PLAN
   * question 4); Cash & Cars is ASSUMED to match it until Fahad gives their rate.
   */
  rate: number
}

export const B2B_ACCOUNTS: Record<B2BAccountId, B2BAccount> = {
  alpha: { id: 'alpha', brand: 'alpha', name: 'Alpha', customerName: 'Alpha Worldwide', rate: 399 },
  cashandcars: { id: 'cashandcars', brand: 'cashandcars', name: 'Cash & Cars', customerName: 'Cash and Cars Auctions LLC', rate: 399 },
}

export const B2B_IDS: B2BAccountId[] = ['alpha', 'cashandcars']

/** A report brand (or invoice kind) that is billed to a B2B account. */
export const isB2B = (v: string | null | undefined): v is B2BAccountId => v === 'alpha' || v === 'cashandcars'

/** The `?account=` value, Alpha by default. */
export const parseAccount = (v: string | null | undefined): B2BAccountId => (isB2B(v) ? v : 'alpha')
