import 'server-only'
import { cache } from 'react'
import { IS_DEMO } from '@/lib/env'
import { createClient } from '@/lib/supabase/server'
import type { FuelDay } from '@/lib/fuel'
import type { OperatingCostTotals } from '@/lib/operating-costs'
import type { SpendCharge } from '@/lib/marketing-types'
import type { FuelCardSpend } from '@/components/operating-costs/categories'

/**
 * Month-end close (client mockup v591 "Finalize <month>"). Operating costs,
 * Marketing and Cash are each finalized per month: a finalized month's inputs
 * are locked (read-only, no add/edit/delete) and P&L labels the month
 * "Finalized" instead of "Draft". Only the CEO finalizes or reopens.
 *
 * Finalizing also FREEZES the month's figures: the close carries a snapshot of
 * what the area's readers computed at that moment, and while the month stays
 * finalized every reader uses it instead of recalculating — so a travel-leg
 * edit, a car's new fuel rate or a late report can't move a closed month's fuel
 * or net profit. Reopening discards the snapshot (live figures again).
 *  - costs: the month's operating-cost totals (fuel + each category) and the
 *    inputs behind its fuel line — every inspector-day's allowance and the
 *    Alaan fuel-card spend (lib/operating-costs.ts applies them).
 *  - marketing: the month's spend charges, line by line (lib/marketing.ts).
 *  - cash: the month's collected / received / outstanding totals, per person.
 *
 * Preview mode keeps the state in memory (resets on server restart). Live:
 * migration 046 — month_close (CEO / Admin read; writes only through the
 * finalize_month / save_month_snapshot / reopen_month RPCs), with database
 * triggers that refuse edits into a finalized month. The costs snapshot's Alaan
 * fuel spend (CEO-only data) goes to month_close_private, which only the CEO
 * reads. Before 046 every month reads as a draft and finalizing says so.
 */

export type CloseArea = 'costs' | 'marketing' | 'cash'
export const CLOSE_AREAS: CloseArea[] = ['costs', 'marketing', 'cash']
export const CLOSE_LABEL: Record<CloseArea, string> = { costs: 'Operating costs', marketing: 'Marketing', cash: 'Cash' }

/** Operating costs as finalized. */
export interface CostsSnapshot {
  /** The month's totals as P&L / Costs showed them (fuel, the groups and each category). */
  totals: OperatingCostTotals
  /** Every inspector-day of the month: its km and allowance (the fuel line, per inspector). */
  days: FuelDay[]
  /** The month's Alaan fuel-card spend per inspector (Payroll's recovery basis). */
  fuelSpend: FuelCardSpend[]
}

/** Marketing as finalized. */
export interface MarketingSnapshot {
  /** Every spend charge dated in the month (ad spend per channel, agency fee, creative / other). */
  charges: SpendCharge[]
  ads: number
  agency: number
  total: number
}

/** Cash as finalized. */
export interface CashSnapshot {
  collected: number
  received: number
  /** Still with the inspectors (0 — finalizing needs every job received). */
  shouldHave: number
  jobs: number
  people: { id: string; name: string; collected: number; received: number; shouldHave: number }[]
}

export interface CloseSnapshots {
  costs: CostsSnapshot
  marketing: MarketingSnapshot
  cash: CashSnapshot
}

export interface MonthClose<A extends CloseArea = CloseArea> {
  area: A
  /** YYYY-MM */
  month: string
  finalizedAt: string
  finalizedBy: string
  /** The frozen figures; null for a close recorded without one (readers then stay live). */
  snapshot: CloseSnapshots[A] | null
}

const g = globalThis as unknown as { __crescentMonthCloseDemo?: Map<string, MonthClose> }
const store = () => (g.__crescentMonthCloseDemo ??= new Map())
const key = (area: CloseArea, month: string) => `${area}:${month}`

/** Finalize / reopen is offered (live: through migration 046's RPCs; before 046 they explain what's missing). */
export const MONTH_CLOSE_AVAILABLE = true

const ymOf = (day: string) => day.slice(0, 7)

/**
 * Why `month` (YYYY-MM) can't be finalized yet, or null when it can. Finalizing
 * freezes the figures, so a month still running would lose whatever comes later
 * (a rent due on the 28th, the rest of the fuel), and an inspector couldn't
 * record cash for the jobs left in it. Opens on the month's last day (Dubai),
 * when the month-end tasks on Home are due.
 */
export function tooEarlyToFinalize(month: string): string | null {
  const [y, m] = month.split('-').map(Number)
  const last = new Date(Date.UTC(y, m, 0))
  const today = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Dubai' }).format(new Date())
  if (today >= last.toISOString().slice(0, 10)) return null
  const part = (o: Intl.DateTimeFormatOptions) => last.toLocaleDateString('en-GB', { ...o, timeZone: 'UTC' })
  return `${part({ month: 'long' })} isn’t over yet. You can finalize it from ${part({ day: 'numeric', month: 'long' })}.`
}
const needsMigration = (e: { code?: string; message?: string } | null) =>
  !!e && (e.code === '42P01' || e.code === 'PGRST202' || e.code === 'PGRST205' || e.code === '42883' || /does not exist|schema cache/i.test(e.message ?? ''))

interface CloseRow {
  area: CloseArea
  month: string
  finalized_at: string
  finalized_by: string
  snapshot?: unknown
  by?: { full_name: string | null } | null
}

/** Every close (no snapshots), once per request. Empty for viewers who can't read them (inspectors) or before 046. */
const readCloses = cache(async (): Promise<CloseRow[]> => {
  const supabase = await createClient()
  const { data, error } = await supabase.from('month_close').select('area, month, finalized_at, finalized_by, by:inspector_profiles!month_close_finalized_by_fkey(full_name)')
  if (error || !data) return []
  return data as unknown as CloseRow[]
})

/** Inspectors can't read month_close; they ask the yes/no helper (for "finalized" banners). */
const closedForViewer = cache(async (area: CloseArea, month: string): Promise<boolean> => {
  const supabase = await createClient()
  const { data, error } = await supabase.rpc('month_is_closed', { p_area: area, p_day: `${month}-01` })
  return !error && data === true
})

function toClose<A extends CloseArea>(r: CloseRow, snapshot: unknown = null): MonthClose<A> {
  return { area: r.area as A, month: ymOf(r.month), finalizedAt: r.finalized_at, finalizedBy: r.by?.full_name ?? r.finalized_by, snapshot: (snapshot ?? null) as MonthClose<A>['snapshot'] }
}

export async function getMonthClose<A extends CloseArea>(area: A, month: string): Promise<MonthClose<A> | null> {
  if (IS_DEMO) return (store().get(key(area, month)) as MonthClose<A> | undefined) ?? null
  if (!/^\d{4}-\d{2}$/.test(month)) return null
  const row = (await readCloses()).find((r) => r.area === area && ymOf(r.month) === month)
  if (row) return toClose<A>(row)
  // Not readable (an inspector) — still say whether it's finalized.
  if (await closedForViewer(area, month)) return { area, month, finalizedAt: '', finalizedBy: '', snapshot: null }
  return null
}

export async function isFinalized(area: CloseArea, month: string): Promise<boolean> {
  return (await getMonthClose(area, month)) !== null
}

/** Every area's state for one month (P&L's Draft / Finalized badges). */
export async function monthCloseStatus(month: string): Promise<Record<CloseArea, MonthClose | null>> {
  const out = {} as Record<CloseArea, MonthClose | null>
  for (const a of CLOSE_AREAS) out[a] = await getMonthClose(a, month)
  return out
}

/**
 * The frozen figures of every finalized month of an area, by YYYY-MM — what
 * the readers swap in. Live: month_close's snapshots, plus (costs, CEO only)
 * the private Alaan fuel spend.
 */
export async function getCloseSnapshots<A extends CloseArea>(area: A): Promise<Map<string, CloseSnapshots[A]>> {
  const out = new Map<string, CloseSnapshots[A]>()
  if (IS_DEMO) {
    for (const c of store().values()) if (c.area === area && c.snapshot) out.set(c.month, c.snapshot as CloseSnapshots[A])
    return out
  }
  if (!(await readCloses()).some((r) => r.area === area)) return out
  const supabase = await createClient()
  const { data } = await supabase.from('month_close').select('month, snapshot').eq('area', area).not('snapshot', 'is', null)
  for (const r of (data ?? []) as { month: string; snapshot: CloseSnapshots[A] }[]) out.set(ymOf(r.month), r.snapshot)
  if (area === 'costs' && out.size) {
    const { data: priv } = await supabase.from('month_close_private').select('month, snapshot').eq('area', 'costs')
    for (const p of (priv ?? []) as { month: string; snapshot: { fuelSpend?: FuelCardSpend[] } }[]) {
      const snap = out.get(ymOf(p.month)) as CostsSnapshot | undefined
      if (snap && p.snapshot?.fuelSpend) out.set(ymOf(p.month), { ...snap, fuelSpend: p.snapshot.fuelSpend } as CloseSnapshots[A])
    }
  }
  return out
}

/**
 * Callers check the CEO role first; this only records the state. Finalizing
 * stores `snapshot` (the figures to freeze); finalizing a month that already is
 * keeps its first close and snapshot. Reopening deletes both (live: the
 * database keeps them in month_close_events).
 */
export async function setMonthClose<A extends CloseArea>(
  area: A,
  month: string,
  finalized: boolean,
  by: string,
  snapshot: CloseSnapshots[A] | null = null,
): Promise<{ ok: true } | { ok: false; error: string }> {
  if (!/^\d{4}-\d{2}$/.test(month)) return { ok: false, error: 'Bad month.' }
  const early = finalized ? tooEarlyToFinalize(month) : null
  if (early) return { ok: false, error: early }
  if (IS_DEMO) {
    const k = key(area, month)
    if (finalized) {
      if (!store().has(k)) store().set(k, { area, month, finalizedAt: new Date().toISOString(), finalizedBy: by, snapshot } as MonthClose)
    } else store().delete(k)
    return { ok: true }
  }
  const supabase = await createClient()
  const day = `${month}-01`
  if (!finalized) {
    const { error } = await supabase.rpc('reopen_month', { p_area: area, p_month: day })
    if (error) return { ok: false, error: needsMigration(error) ? 'Finalizing needs the database update first (migration 046).' : 'Could not reopen the month. Try again.' }
    return { ok: true }
  }
  const { error } = await supabase.rpc('finalize_month', { p_area: area, p_month: day })
  if (error) {
    if (error.message.includes('CASH_OUTSTANDING')) return { ok: false, error: 'Some of this month’s cash is still to collect or owed — finalize once it’s all in.' }
    if (error.message.includes('FUTURE_MONTH')) return { ok: false, error: 'That month hasn’t finished yet.' }
    if (error.message.includes('FORBIDDEN')) return { ok: false, error: 'Only the CEO can finalize a month.' }
    return { ok: false, error: needsMigration(error) ? 'Finalizing needs the database update first (migration 046).' : 'Could not finalize the month. Try again.' }
  }
  if (snapshot) {
    // The Alaan fuel spend per inspector is CEO-only: kept out of the snapshot Admin can read.
    const isCosts = area === 'costs'
    const shared = isCosts ? { ...(snapshot as CostsSnapshot), fuelSpend: [] } : snapshot
    const priv = isCosts ? { fuelSpend: (snapshot as CostsSnapshot).fuelSpend ?? [] } : null
    const { error: snapErr } = await supabase.rpc('save_month_snapshot', { p_area: area, p_month: day, p_snapshot: shared, p_private: priv, p_version: 1 })
    // The month is locked either way; without its figures the readers simply stay live (and say so nowhere worse).
    if (snapErr) console.error('[month-close] snapshot not saved', { area, month, error: snapErr.message })
  }
  return { ok: true }
}
