import 'server-only'
import type { SupabaseClient } from '@supabase/supabase-js'
import { createClient } from '@/lib/supabase/server'
import { isMissingSchema } from '@/lib/supabase/fetch-all'
import { IS_DEMO } from '@/lib/env'
import { isFuelGrade, type FuelGrade, type FuelPrice } from '@/components/operating-costs/categories'

/**
 * The UAE Fuel Price Committee's monthly pump prices (fuel_prices, 051), read
 * by every fuel figure (lib/fuel.ts fuelRate). Before 051 there's no table:
 * no prices, so every car keeps the tank ÷ range rate.
 */

/**
 * Preview: the real published prices, AED per litre (Fuel Price Committee,
 * as reported by The National, Emirates 24|7 and Khaleej Times).
 */
const PUBLISHED: Record<string, Record<FuelGrade, number>> = {
  '2026-09': { super98: 3.8, special95: 3.69, eplus91: 3.61, diesel: 4.3 },
  '2026-10': { super98: 4.4, special95: 4.28, eplus91: 4.21, diesel: 4.8 },
  '2026-11': { super98: 4.16, special95: 4.04, eplus91: 3.97, diesel: 4.75 },
}

const DEMO_KEY = '__crescentFuelPricesDemoV1'
type DemoStore = { prices: FuelPrice[] }

/** The preview's prices — editable from the Costs page, held in memory like the rest of the demo. */
export function demoFuelPrices(): DemoStore {
  const g = globalThis as unknown as Record<string, DemoStore | undefined>
  if (!g[DEMO_KEY]) {
    g[DEMO_KEY] = {
      prices: Object.entries(PUBLISHED).flatMap(([month, grades]) => Object.entries(grades).map(([grade, aed]) => ({ month, grade: grade as FuelGrade, aed_per_litre: aed }))),
    }
  }
  return g[DEMO_KEY]!
}

/** Every month's prices, oldest first. A missing table (before 051) reads as none; any other failure throws. */
export async function readFuelPrices(client?: SupabaseClient | null): Promise<FuelPrice[]> {
  if (IS_DEMO) return [...demoFuelPrices().prices].sort((a, b) => a.month.localeCompare(b.month))
  const c = client ?? (await createClient())
  const read = () => c.from('fuel_prices').select('month, grade, aed_per_litre').order('month')
  let { data, error } = await read()
  // A dropped connection ("terminated", "fetch failed") gets one retry: every fuel figure depends on this read,
  // and falling back to no prices would quietly change the rates — so a real failure still throws.
  if (error && /terminated|fetch failed|network|ECONNRESET|socket/i.test(error.message ?? '')) ({ data, error } = await read())
  if (error) {
    if (isMissingSchema(error)) return []
    throw new Error(`Fuel prices: ${error.message}`)
  }
  return ((data as { month: string; grade: string; aed_per_litre: number | string }[]) ?? [])
    .filter((r) => isFuelGrade(r.grade))
    .map((r) => ({ month: r.month.slice(0, 7), grade: r.grade as FuelGrade, aed_per_litre: Number(r.aed_per_litre) }))
}
