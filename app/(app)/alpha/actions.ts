'use server'

import { revalidatePath } from 'next/cache'
import { createClient } from '@/lib/supabase/server'
import { IS_DEMO } from '@/lib/env'
import { getSessionUser } from '@/lib/auth'
import { ALPHA_STATUSES, B2B_ACCOUNTS, dubaiDay, getAlphaJobs, getCustomerJob, getInvoiceDoc, getNextInvoiceNumber, invoiceNumberTaken, isB2B, isDay, type AlphaInvoiceStatus, type CustomerJobState } from '@/lib/alpha'
import { isCarType, isLocation, parsePrice } from '@/lib/b2b-prices'
import { isMissingSchema } from '@/lib/supabase/fetch-all'
import type { InvoiceDoc } from '@/components/alpha/InvoiceDocument'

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

const NEEDS_056 = 'This needs the database update first.'
const FAILED = 'That didn’t save. Check your connection and try again.'

/** One client's price list. Only the prices sent change; inspections already invoiced keep their invoice's price. */
export async function saveB2BPrices(accountId: string, changes: { location: string; type: string; price: number }[]): Promise<AlphaResult> {
  const session = await requireAdminSession()
  if (!session) return { ok: false, error: 'Only admins can change prices.' }
  if (!isB2B(accountId)) return { ok: false, error: 'Pick the client.' }
  if (!Array.isArray(changes) || !changes.length || changes.length > 50) return { ok: false, error: 'There is nothing to save.' }
  const now = new Date().toISOString()
  const rows = []
  for (const c of changes) {
    const price = parsePrice(String(c?.price ?? ''))
    if (!isLocation(c?.location) || !isCarType(c?.type) || price === null) return { ok: false, error: 'Every price must be more than AED 0.' }
    rows.push({ account: accountId, location: c.location, car_type: c.type, price_aed: price, updated_at: now, updated_by: session.id })
  }
  if (IS_DEMO) return { ok: false, error: 'Prices can’t be saved in the demo.' }
  const supabase = await createClient()
  const { error } = await supabase.from('b2b_prices').upsert(rows, { onConflict: 'account,location,car_type' })
  if (error) return { ok: false, error: isMissingSchema(error) ? NEEDS_056 : FAILED }
  revalidateAlpha()
  return { ok: true }
}

export interface B2BInspectionEdit {
  reportId: string
  /** As written on the invoice; the report keeps its own. */
  vehicle: string
  location: string | null
  carType: string
  /** Typed by hand for this inspection, or null for the client's list price. */
  price: number | null
}

/** One inspection not invoiced yet: its car, location, type and price. */
export async function saveB2BInspection(accountId: string, edit: B2BInspectionEdit): Promise<AlphaResult> {
  const session = await requireAdminSession()
  if (!session) return { ok: false, error: 'Only admins can change inspections.' }
  if (!isB2B(accountId) || typeof edit?.reportId !== 'string') return { ok: false, error: 'That inspection wasn’t found.' }
  const vehicle = String(edit.vehicle ?? '').trim().slice(0, 160)
  if (!vehicle) return { ok: false, error: 'Enter the car.' }
  if (edit.location !== null && !isLocation(edit.location)) return { ok: false, error: 'Pick a location.' }
  if (!isCarType(edit.carType)) return { ok: false, error: 'Pick the type of car.' }
  const price = edit.price === null ? null : parsePrice(String(edit.price))
  if (edit.price !== null && price === null) return { ok: false, error: 'The price must be more than AED 0.' }
  if (IS_DEMO) return { ok: false, error: 'Inspections can’t be changed in the demo.' }

  const job = await getAlphaJobs(accountId)
    .then((jobs) => jobs.find((j) => j.reportId === edit.reportId))
    .catch(() => null)
  if (job === null) return { ok: false, error: FAILED }
  if (!job) return { ok: false, error: 'That inspection wasn’t found.' }
  if (job.invoiceId) return { ok: false, error: `${job.reference} is already on an invoice.` }
  const supabase = await createClient()
  const { error } = await supabase.from('b2b_inspections').upsert({
    report_id: edit.reportId,
    vehicle,
    location: edit.location,
    car_type: edit.carType,
    price_aed: price,
    updated_at: new Date().toISOString(),
    updated_by: session.id,
  })
  if (error) return { ok: false, error: isMissingSchema(error) ? NEEDS_056 : FAILED }
  revalidateAlpha()
  return { ok: true }
}

/**
 * The invoice for one half of a month: every inspection in it that is not
 * invoiced yet, each at the price it has now. `expected` is what the page
 * showed; if anything changed meanwhile, nothing is created.
 */
export async function createB2BInvoice(input: { account: string; from: string; to: string; expected: { reportId: string; price: number }[] }): Promise<AlphaResult & { doc?: InvoiceDoc }> {
  if (!(await requireAdminSession())) return { ok: false, error: 'Only admins can create invoices.' }
  if (!isB2B(input?.account)) return { ok: false, error: 'Pick the client to bill.' }
  const account = B2B_ACCOUNTS[input.account]
  const { from, to } = input
  if (!isDay(from) || !isDay(to) || to < from) return { ok: false, error: 'Pick 1–14 or the second half of the month.' }
  if (IS_DEMO) return { ok: false, error: 'Invoices can’t be created in the demo.' }

  const jobs = await getAlphaJobs(account.id)
    .then((all) => all.filter((j) => !j.invoiceId && j.date >= from && j.date <= to).sort((a, b) => a.date.localeCompare(b.date) || a.reference.localeCompare(b.reference)))
    .catch(() => null)
  if (!jobs) return { ok: false, error: 'Could not check the inspections. Try again.' }
  if (!jobs.length) return { ok: false, error: 'Every inspection here is already invoiced.' }
  const missing = jobs.filter((j) => j.price === null || !j.location)
  if (missing.length) return { ok: false, error: `Enter the location and price for ${missing.map((j) => j.reference).slice(0, 3).join(', ')}${missing.length > 3 ? '…' : ''} first.` }
  const shown = new Map((Array.isArray(input.expected) ? input.expected : []).map((e) => [e.reportId, e.price]))
  if (shown.size !== jobs.length || jobs.some((j) => shown.get(j.reportId) !== j.price)) {
    revalidateAlpha()
    return { ok: false, error: 'These inspections changed since the page opened. Check them, then generate again.' }
  }

  const supabase = await createClient()
  const items = jobs.map((j) => ({ report_id: j.reportId, amount: j.price, vehicle: j.vehicle, location: j.location, car_type: j.carType }))
  // Two invoices made at the same moment want the same number: the second takes the next one.
  for (let attempt = 0; attempt < 3; attempt++) {
    const number = await getNextInvoiceNumber().catch(() => null)
    if (!number) return { ok: false, error: 'Could not check the invoice numbers. Try again.' }
    const { data, error } = await supabase.rpc('create_b2b_invoice', {
      p_kind: account.id,
      p_invoice_number: number,
      p_customer_name: account.customerName,
      p_period_from: from,
      p_period_to: to,
      p_issued_on: dubaiDay(),
      p_items: items,
    })
    if (!error && data) {
      revalidateAlpha()
      const made = await getInvoiceDoc(data as string).catch(() => null)
      return { ok: true, id: data as string, doc: made?.doc }
    }
    if (error?.code === '23505' && error.message.includes('invoice_number')) continue
    if (error?.code === '23505') return { ok: false, error: 'Some of these inspections were just invoiced elsewhere. Refresh and try again.' }
    if (error?.message?.includes('INVALID_REPORTS')) return { ok: false, error: `Some of these are no longer completed ${account.name} inspections. Refresh and try again.` }
    return { ok: false, error: isMissingSchema(error) || error?.code === 'PGRST202' ? NEEDS_056 : 'Could not create the invoice. Try again.' }
  }
  return { ok: false, error: 'Could not take the next invoice number. Try again.' }
}

/** The printed sheet of an invoice, to open it again. */
export async function openInvoice(id: string): Promise<{ ok: true; doc: InvoiceDoc } | { ok: false; error: string }> {
  if (!(await requireAdminSession())) return { ok: false, error: 'Only admins can open invoices.' }
  const d = await getInvoiceDoc(String(id)).catch(() => null)
  return d ? { ok: true, doc: d.doc } : { ok: false, error: 'Could not open the invoice. Try again.' }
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
