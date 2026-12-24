import { EMIRATES } from './options'

/**
 * What a B2B inspection costs: one price per client, location and type of car
 * (migration 056), unless a price was typed for that inspection. Pure and
 * client-safe; lib/alpha.ts reads the lists.
 */

export type CarType = 'regular' | 'super'

export const CAR_TYPES: { id: CarType; label: string; list: string }[] = [
  { id: 'regular', label: 'Regular car', list: 'Regular cars' },
  { id: 'super', label: 'Supercar', list: 'Supercars' },
]

/** The app's locations (lib/options.ts), nearest first as in the client's design. */
export const B2B_LOCATIONS = ['Dubai', 'Sharjah', 'Ajman', 'Umm Al Quwain', 'Abu Dhabi', 'Al Ain', 'Ras Al Khaimah', 'Fujairah'] as const satisfies readonly (typeof EMIRATES)[number][]

export type PriceList = Record<CarType, number | null>
/** By location. null = no price typed yet. */
export type PriceBook = Record<string, PriceList>

export const isLocation = (v: unknown): v is string => (B2B_LOCATIONS as readonly unknown[]).includes(v)
export const isCarType = (v: unknown): v is CarType => v === 'regular' || v === 'super'

/** The list price, or null when the location or its price is missing. */
export const listPrice = (book: PriceBook, location: string | null, type: CarType): number | null => (location ? (book[location]?.[type] ?? null) : null)

/**
 * The emirate a report's address is in ("Souq Al Haraj, Sharjah" → Sharjah), or
 * null. The last one named wins, so "Al Ain Road, Dubai" is Dubai; "Al Ain, Abu
 * Dhabi" is Al Ain, which has its own price.
 */
export function locationOf(address: string | null | undefined): string | null {
  const parts = (address ?? '').split(/[,\-–]/).map((p) => p.trim().toLowerCase()).filter(Boolean)
  const named = parts.map((p) => B2B_LOCATIONS.find((l) => p === l.toLowerCase())).filter((l) => l !== undefined)
  const last = named.at(-1)
  if (last) return last === 'Abu Dhabi' && named.includes('Al Ain') ? 'Al Ain' : last
  const text = parts.join(' ')
  const found = B2B_LOCATIONS.map((l) => ({ l, at: text.lastIndexOf(l.toLowerCase()) })).filter((x) => x.at >= 0)
  return found.sort((a, b) => b.at - a.at)[0]?.l ?? null
}

/** "399" / "399.50" from a price field; null when empty or not a price. */
export function parsePrice(v: string): number | null {
  const n = Math.round(Number(v) * 100) / 100
  return v.trim() !== '' && Number.isFinite(n) && n > 0 && n <= 100_000 ? n : null
}
/** What a price field may hold while typing. */
export const cleanPrice = (v: string) => v.replace(/[^\d.]/g, '').replace(/(\..*)\./g, '$1').slice(0, 9)
