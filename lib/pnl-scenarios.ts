import { createClient } from '@/lib/supabase/server'
import { assertRead } from '@/lib/supabase/fetch-all'
import { IS_DEMO } from '@/lib/env'
import type { WhatIfValues } from '@/components/marketing/WhatIf'

/** P&L "What if" scenarios the CEO saved (migration 055, CEO-only by RLS). */

export type SimpleValues = { cars: string; aov: string; cost: string }
export type ClientRow = { id: string; label: string; cars: string; aov: string; added?: boolean }
export type B2BValues = { rows: ClientRow[]; cost: string }
export type PayMode = 'car' | 'all'
export type PayEdit = { base?: string; comm?: string; mode?: PayMode }
export type ExtraCost = { id: string; label: string; amount: string }

/** Everything typed in the forecast; what was left alone isn't in it. */
export interface ScenarioInputs {
  cards: Partial<Record<'google' | 'meta' | 'tiktok', WhatIfValues> & Record<'referral' | 'other', SimpleValues> & { b2b: B2BValues }>
  /** By person id, or "new-0" for someone still to hire. */
  pay: Record<string, PayEdit>
  /** By the cost's key (lib/operating-costs.ts getFixedCostLines). */
  fixed: { vals: Record<string, string>; extras: ExtraCost[] }
  perDay: string
  days: string
  util: string
  stripeRate: string
  stripeFixed: string
  /** null = as in the base month. */
  cardShare: string | null
}

export interface ScenarioData {
  /** "November 2026": the month it started from. */
  base: string
  summary: { net: number; jobs: number; inspectors: number }
  inputs: ScenarioInputs
}

export interface Scenario {
  id: string
  name: string
  savedAt: string
  data: ScenarioData
}

/** Newest first; empty before migration 055. */
export async function getScenarios(): Promise<Scenario[]> {
  if (IS_DEMO) return []
  const supabase = await createClient()
  const { data, error } = await supabase.from('pnl_scenarios').select('id, name, updated_at, data').order('created_at', { ascending: false }).limit(200)
  assertRead('Saved scenarios', error)
  return ((data as { id: string; name: string; updated_at: string; data: ScenarioData }[] | null) ?? []).map((r) => ({ id: r.id, name: r.name, savedAt: r.updated_at, data: r.data }))
}
