'use server'

import { revalidatePath } from 'next/cache'
import { createClient } from '@/lib/supabase/server'
import { IS_DEMO } from '@/lib/env'
import { getSessionUser } from '@/lib/auth'
import { ALPHA_STATUSES, B2B_ACCOUNTS, dubaiDay, getAlphaJobs, getCustomerJob, invoiceNumberTaken, isB2B, isDay, type AlphaInvoiceStatus, type B2BAccountId, type CustomerJobState } from '@/lib/alpha'

export interface AlphaResult {
  ok: boolean
  error?: string
  id?: string
}

async function requireAdminSession() {
  const session = await getSessionUser()
  if (!session || session.profile.role !== 'admin') return null
  return session
}

async function demo() {
  const { alphaDemoState } = await import('@/lib/alpha-demo')
  return alphaDemoState()
}

const revalidateAlpha = () => revalidatePath('/alpha', 'layout')
const uid = () => globalThis.crypto.randomUUID()

export interface NewAlphaInvoice {
  /** The B2B account billed (lib/b2b-accounts.ts). */
  account: B2BAccountId
  customerName: string
  invoiceNumber: string
  from: string
  to: string
  status: AlphaInvoiceStatus
  /** Exactly the reports shown in the preview — what you see is what's billed. */
  reportIds: string[]
  description?: string
  rate: number
}

export async function createAlphaInvoice(input: NewAlphaInvoice): Promise<AlphaResult> {
  const session = await requireAdminSession()
  if (!session) return { ok: false, error: 'Only admins can create invoices.' }

  if (!isB2B(input.account)) return { ok: false, error: 'Pick the account to bill.' }
  const account = B2B_ACCOUNTS[input.account]
  const invoiceNumber = (input.invoiceNumber ?? '').trim()
  if (!invoiceNumber || invoiceNumber.length > 40 || !/^[\w\-/. ]+$/.test(invoiceNumber)) return { ok: false, error: 'Enter an invoice number (letters, digits, - / .).' }
  const customerName = (input.customerName ?? '').trim().slice(0, 120) || account.customerName
  if (!isDay(input.from) || !isDay(input.to)) return { ok: false, error: 'Pick the From and To dates.' }
  if (input.to < input.from) return { ok: false, error: 'The To date is before the From date.' }
  if (!ALPHA_STATUSES.includes(input.status)) return { ok: false, error: 'Pick a status.' }
  const rate = Math.round(Number(input.rate) * 100) / 100
  if (!Number.isFinite(rate) || rate <= 0 || rate > 100_000) return { ok: false, error: 'Enter the rate per inspection in AED.' }
  const ids = [...new Set(Array.isArray(input.reportIds) ? input.reportIds.filter((x) => typeof x === 'string') : [])]
  if (!ids.length) return { ok: false, error: 'There are no uninvoiced inspections to put on this invoice.' }
  if (ids.length > 1000) return { ok: false, error: 'Too many inspections for one invoice.' }
  const description = input.description?.trim().slice(0, 300) || null

  // Re-check against the live data: every report must still be a billable,
  // uninvoiced job of THIS account (not a training duplicate, not already on an invoice).
  let open: Set<string>
  let taken: boolean
  try {
    open = new Set((await getAlphaJobs(account.id)).filter((j) => !j.invoiceId).map((j) => j.reportId))
    taken = await invoiceNumberTaken(invoiceNumber)
  } catch {
    // The reads throw on a real failure (lib/alpha.ts) — report it here instead of crashing the dialog.
    return { ok: false, error: 'Could not check the inspections. Try again.' }
  }
  if (ids.some((id) => !open.has(id))) return { ok: false, error: 'Some of these inspections were just invoiced elsewhere. Close and reopen to refresh.' }
  if (taken) return { ok: false, error: `${invoiceNumber} is already used. Pick another number.` }

  const issuedOn = dubaiDay()
  let id: string
  if (IS_DEMO) {
    const s = await demo()
    id = uid()
    const now = new Date().toISOString()
    s.invoices.unshift({
      id,
      invoice_number: invoiceNumber,
      customer_name: customerName,
      kind: account.id,
      period_from: input.from,
      period_to: input.to,
      issued_on: issuedOn,
      status: input.status,
      description,
      rate_aed: rate,
      total_aed: Math.round(rate * ids.length * 100) / 100,
      paid_at: input.status === 'paid' ? now : null,
      created_by: session.id,
      created_at: now,
    })
    for (const reportId of ids) s.items.push({ id: uid(), invoice_id: id, report_id: reportId, amount_aed: rate })
  } else {
    const supabase = await createClient()
    // One transaction (migration 027): the unique report_id makes a race with
    // another admin fail the whole invoice instead of billing a car twice.
    const { data, error } = await supabase.rpc('create_alpha_invoice', {
      p_invoice_number: invoiceNumber,
      p_customer_name: customerName,
      p_period_from: input.from,
      p_period_to: input.to,
      p_issued_on: issuedOn,
      p_status: input.status,
      p_description: description,
      p_rate: rate,
      p_report_ids: ids,
      // Migration 050: one RPC for every B2B account (it checks report_brand = p_kind and writes kind).
      // Alpha leaves it out, so Alpha invoicing works whether or not 050 has been applied yet.
      ...(account.id === 'alpha' ? {} : { p_kind: account.id }),
    })
    if (error || !data) {
      if (error?.code === '23505') {
        return error.message.includes('invoice_number')
          ? { ok: false, error: `${invoiceNumber} is already used. Pick another number.` }
          : { ok: false, error: 'Some of these inspections were just invoiced elsewhere. Close and reopen to refresh.' }
      }
      if (error?.message?.includes('INVALID_REPORTS')) return { ok: false, error: `Some of these reports are no longer completed ${account.name} inspections. Refresh and try again.` }
      // The database hasn't had migration 050 yet (no p_kind / kind check): say so instead of a generic failure.
      if (error?.code === 'PGRST202' || error?.message?.includes('alpha_invoices_kind_check')) return { ok: false, error: `${account.name} invoices need the database update first.` }
      return { ok: false, error: 'Could not create the invoice. Try again.' }
    }
    id = data as string
  }
  revalidateAlpha()
  return { ok: true, id }
}

export interface NewCustomerInvoice {
  invoiceNumber: string
  /** The one customer report billed. */
  reportId: string
  customerName: string
  customerPhone?: string
  status: AlphaInvoiceStatus
  description?: string
  /** AED for the job — its booking price by default. */
  amount: number
}

const NOT_BILLABLE: Record<Exclude<CustomerJobState, 'ready'>, string> = {
  invoiced: 'This report is already on an invoice. Close and reopen to refresh.',
  alpha: 'This is B2B work (Alpha or Cash & Cars) — it is billed in the account’s batch.',
  unpaid: 'This report’s booking isn’t paid yet (or was cancelled).',
  incomplete: 'This report isn’t completed yet.',
  training: 'A trainee’s shadow report can’t be invoiced.',
  missing: 'That report wasn’t found.',
  unsupported: 'Invoicing a single customer report needs database migration 039.',
}

/**
 * The client's "Manual report / inspection" invoice: one completed customer
 * report (not Alpha), billed to its customer. Same table, numbering and
 * one-invoice-per-report lock as the Alpha batches (migration 039).
 */
export async function createCustomerInvoice(input: NewCustomerInvoice): Promise<AlphaResult> {
  const session = await requireAdminSession()
  if (!session) return { ok: false, error: 'Only admins can create invoices.' }

  const invoiceNumber = (input.invoiceNumber ?? '').trim()
  if (!invoiceNumber || invoiceNumber.length > 40 || !/^[\w\-/. ]+$/.test(invoiceNumber)) return { ok: false, error: 'Enter an invoice number (letters, digits, - / .).' }
  const customerName = String(input.customerName ?? '').trim().slice(0, 120)
  if (!customerName) return { ok: false, error: 'Enter the customer name.' }
  const customerPhone = String(input.customerPhone ?? '').trim().slice(0, 40) || null
  if (!ALPHA_STATUSES.includes(input.status)) return { ok: false, error: 'Pick a status.' }
  const amount = Math.round(Number(input.amount) * 100) / 100
  if (!Number.isFinite(amount) || amount <= 0 || amount > 100_000) return { ok: false, error: 'Enter the amount in AED.' }
  if (typeof input.reportId !== 'string' || !input.reportId) return { ok: false, error: 'Pick the customer report.' }
  const description = input.description?.trim().slice(0, 300) || null

  // Re-check live: still completed, a customer's, paid (or billed by invoice) and on no invoice.
  const checked = await Promise.all([getCustomerJob(input.reportId), invoiceNumberTaken(invoiceNumber)]).catch(() => null)
  if (!checked) return { ok: false, error: 'Could not check the report. Try again.' }
  const [check, taken] = checked
  if (check.state !== 'ready' || !check.job) return { ok: false, error: NOT_BILLABLE[check.state === 'ready' ? 'missing' : check.state] }
  if (taken) return { ok: false, error: `${invoiceNumber} is already used. Pick another number.` }
  const job = check.job

  const issuedOn = dubaiDay()
  let id: string
  if (IS_DEMO) {
    const s = await demo()
    id = uid()
    const now = new Date().toISOString()
    s.invoices.unshift({
      id,
      invoice_number: invoiceNumber,
      customer_name: customerName,
      customer_phone: customerPhone,
      kind: 'customer',
      period_from: job.date,
      period_to: job.date,
      issued_on: issuedOn,
      status: input.status,
      description,
      rate_aed: amount,
      total_aed: amount,
      paid_at: input.status === 'paid' ? now : null,
      created_by: session.id,
      created_at: now,
    })
    s.items.push({ id: uid(), invoice_id: id, report_id: job.reportId, amount_aed: amount })
  } else {
    const supabase = await createClient()
    const { data, error } = await supabase.rpc('create_customer_invoice', {
      p_invoice_number: invoiceNumber,
      p_customer_name: customerName,
      p_customer_phone: customerPhone,
      p_issued_on: issuedOn,
      p_status: input.status,
      p_description: description,
      p_amount: amount,
      p_report_id: job.reportId,
    })
    if (error || !data) {
      if (error?.code === '23505') {
        return error.message.includes('invoice_number')
          ? { ok: false, error: `${invoiceNumber} is already used. Pick another number.` }
          : { ok: false, error: NOT_BILLABLE.invoiced }
      }
      if (error?.code === 'PGRST202' || error?.code === '42883') return { ok: false, error: NOT_BILLABLE.unsupported }
      if (error?.message?.includes('INVALID_REPORT')) return { ok: false, error: 'This report can no longer be invoiced on its own. Refresh and try again.' }
      return { ok: false, error: 'Could not create the invoice. Try again.' }
    }
    id = data as string
  }
  revalidateAlpha()
  return { ok: true, id }
}

/** Forward-only: draft → sent, draft/sent → paid. */
export async function setAlphaInvoiceStatus(id: string, status: 'sent' | 'paid'): Promise<AlphaResult> {
  if (!(await requireAdminSession())) return { ok: false, error: 'Only admins can update invoices.' }
  if (status !== 'sent' && status !== 'paid') return { ok: false, error: 'Invalid status.' }
  const from: AlphaInvoiceStatus[] = status === 'sent' ? ['draft'] : ['draft', 'sent']
  const paidAt = status === 'paid' ? new Date().toISOString() : null
  if (IS_DEMO) {
    const row = (await demo()).invoices.find((i) => i.id === id)
    if (!row || !from.includes(row.status)) return { ok: false, error: 'Invoice not found, or already updated.' }
    Object.assign(row, { status, paid_at: paidAt })
  } else {
    const supabase = await createClient()
    const { error, count } = await supabase.from('alpha_invoices').update({ status, paid_at: paidAt }, { count: 'exact' }).eq('id', id).in('status', from)
    if (error) return { ok: false, error: 'Could not update the invoice. Try again.' }
    if (!count) return { ok: false, error: 'Invoice not found, or already updated.' }
  }
  revalidateAlpha()
  return { ok: true }
}

/**
 * Draft/sent → paid on the day the money arrived (YYYY-MM-DD, Dubai): not in
 * the future and not before the invoice was issued. Stored in paid_at (027) —
 * today keeps the exact time, an earlier day is stamped at noon Dubai time.
 * There is no payment-reference column yet, so none is taken.
 */
export async function markAlphaInvoicePaid(id: string, paidOn: string): Promise<AlphaResult> {
  if (!(await requireAdminSession())) return { ok: false, error: 'Only admins can update invoices.' }
  if (typeof id !== 'string' || !id) return { ok: false, error: 'Invoice not found.' }
  const today = dubaiDay()
  if (!isDay(paidOn)) return { ok: false, error: 'Pick the payment date.' }
  if (paidOn > today) return { ok: false, error: 'The payment date can’t be in the future.' }
  const paidAt = paidOn === today ? new Date().toISOString() : new Date(`${paidOn}T12:00:00+04:00`).toISOString()

  if (IS_DEMO) {
    const row = (await demo()).invoices.find((i) => i.id === id)
    if (!row || row.status === 'paid') return { ok: false, error: 'Invoice not found, or already paid.' }
    if (paidOn < row.issued_on) return { ok: false, error: 'The payment date is before the invoice date.' }
    Object.assign(row, { status: 'paid', paid_at: paidAt })
  } else {
    if (!/^[0-9a-f-]{36}$/i.test(id)) return { ok: false, error: 'Invoice not found.' }
    const supabase = await createClient()
    const { data: row } = await supabase.from('alpha_invoices').select('issued_on, status').eq('id', id).maybeSingle()
    const inv = row as { issued_on: string; status: AlphaInvoiceStatus } | null
    if (!inv || inv.status === 'paid') return { ok: false, error: 'Invoice not found, or already paid.' }
    if (paidOn < inv.issued_on) return { ok: false, error: 'The payment date is before the invoice date.' }
    const { error, count } = await supabase
      .from('alpha_invoices')
      .update({ status: 'paid', paid_at: paidAt }, { count: 'exact' })
      .eq('id', id)
      .in('status', ['draft', 'sent'])
    if (error) return { ok: false, error: 'Could not update the invoice. Try again.' }
    if (!count) return { ok: false, error: 'Invoice not found, or already paid.' }
  }
  revalidateAlpha()
  return { ok: true }
}

/** Drafts only — frees their reports to be invoiced again. */
export async function deleteAlphaInvoice(id: string): Promise<AlphaResult> {
  if (!(await requireAdminSession())) return { ok: false, error: 'Only admins can delete invoices.' }
  if (IS_DEMO) {
    const s = await demo()
    const row = s.invoices.find((i) => i.id === id)
    if (!row || row.status !== 'draft') return { ok: false, error: 'Only draft invoices can be deleted.' }
    s.invoices = s.invoices.filter((i) => i.id !== id)
    s.items = s.items.filter((i) => i.invoice_id !== id)
  } else {
    const supabase = await createClient()
    const { error, count } = await supabase.from('alpha_invoices').delete({ count: 'exact' }).eq('id', id).eq('status', 'draft')
    if (error) return { ok: false, error: 'Could not delete the invoice.' }
    if (!count) return { ok: false, error: 'Only draft invoices can be deleted.' }
  }
  revalidateAlpha()
  return { ok: true }
}
