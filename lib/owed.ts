import 'server-only'
import { createClient } from '@/lib/supabase/server'
import { isMissingSchema } from '@/lib/supabase/fetch-all'
import { IS_DEMO } from '@/lib/env'
import { getB2BInvoices, isB2B } from '@/lib/alpha'
import { B2B_ACCOUNTS } from '@/lib/b2b-accounts'
import { getCashData } from '@/lib/cash'
import { addDays } from '@/lib/routines'
import type { OwedInvoice, TeamCash } from '@/lib/home-types'

/** Businesses pay 14 days after the invoice date. */
const TERMS = 14
const DUBAI = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Dubai' })

/** Every business invoice with its due date and its chases (057), newest first. CEO only. */
export async function getOwed(): Promise<OwedInvoice[]> {
  const invoices = await getB2BInvoices()
  const chases = new Map<string, { on: string; next: string }[]>()
  if (!IS_DEMO && invoices.some((i) => i.status !== 'paid')) {
    const supabase = await createClient()
    const { data, error } = await supabase.from('invoice_chases').select('invoice_id, chased_on, next_on').order('chased_on')
    // Before 057 there is no history yet; any other failure still shows the invoices.
    if (error && !isMissingSchema(error)) console.error('[owed] chases', error.message)
    for (const c of (data as { invoice_id: string; chased_on: string; next_on: string }[] | null) ?? []) {
      chases.set(c.invoice_id, [...(chases.get(c.invoice_id) ?? []), { on: c.chased_on, next: c.next_on }])
    }
  }
  return invoices.map((i) => {
    const account = isB2B(i.kind) ? i.kind : 'alpha'
    const own = chases.get(i.id) ?? []
    return {
      id: i.id,
      account,
      client: B2B_ACCOUNTS[account].customerName,
      number: i.invoice_number,
      from: i.period_from,
      to: i.period_to,
      issued: i.issued_on,
      due: addDays(i.issued_on, TERMS),
      amount: Number(i.total_aed),
      paidOn: i.status === 'paid' && i.paid_at ? DUBAI.format(new Date(i.paid_at)) : null,
      chased: own.map((c) => c.on),
      nextOn: own.at(-1)?.next ?? null,
    }
  })
}

/** Cash jobs collected by the team and not handed to the CEO yet, oldest first. */
export async function getTeamCash(): Promise<TeamCash[]> {
  const { held } = await getCashData()
  return held.filter((j) => j.collectedAt).map((j) => ({
    id: j.id,
    holder: j.holderName ?? 'Unassigned',
    inspector: j.inspectorName ?? 'Unassigned',
    customer: j.customer,
    car: j.car,
    amount: j.amount,
    inspectedOn: j.inspectionDate,
    collectedOn: DUBAI.format(new Date(j.collectedAt!)),
  }))
}
