'use server'

import { revalidatePath } from 'next/cache'
import { getSessionUser, isCeo } from '@/lib/auth'
import { ALAAN_FIELDS, type AlaanField } from '@/lib/alaan-types'
import { AD_CHANNELS, type AdChannel } from '@/lib/marketing-types'
import type { HalfLine } from '@/lib/marketing-halves'
import type { RoutineResult } from '@/lib/routines'
import { setStepDone } from '@/lib/routines-save'
import { markAlphaInvoicePaid } from '@/app/(app)/alpha/actions'
import { saveAdSpend } from '@/app/(app)/marketing/actions'
import { saveAlaanHalf } from '@/app/(app)/operating-costs/actions'

// The two that change the page's figures; the lists save through lib/routines-client.ts.

export interface SpendEntry {
  ym: string
  line: HalfLine
  ads?: Record<AdChannel, number>
  alaan?: { id: string; values: Partial<Record<AlaanField, number>> }[]
  /** The step it was opened from; none when it was opened from the "not recorded" strip. */
  step?: { routineId: string; round: string; stepId: string }
}

/** Saves what was typed (each through its own page's rules), then ticks the step. */
export async function enterSpend(input: SpendEntry): Promise<RoutineResult> {
  const { ym, line, ads, alaan, step } = input
  if (ads) {
    const r = await saveAdSpend(ym, line, Object.fromEntries(AD_CHANNELS.map((c) => [c.key, ads[c.key]])))
    if (!r.ok) return { ok: false, error: r.error }
  }
  for (const p of (alaan ?? []).slice(0, 50)) {
    const r = await saveAlaanHalf(p.id, ym, line, Object.fromEntries(ALAAN_FIELDS.flatMap((f) => (p.values[f.key] === undefined ? [] : [[f.key, p.values[f.key]]]))))
    if (!r.ok) return { ok: false, error: r.error }
  }
  revalidatePath('/dashboard')
  // Saved either way: a tick that didn't take is made when the page reloads.
  if (step) await setStepDone(step.routineId, step.round, step.stepId, true).catch(() => null)
  return { ok: true }
}

export async function receiveInvoice(id: string, paidOn: string): Promise<{ ok: boolean; error?: string }> {
  if (!isCeo(await getSessionUser())) return { ok: false, error: 'Only the CEO can mark invoices received here.' }
  return markAlphaInvoicePaid(id, paidOn)
}
