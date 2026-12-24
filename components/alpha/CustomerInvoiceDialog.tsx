'use client'

import { useCallback, useState, useTransition } from 'react'
import { usePathname, useRouter } from 'next/navigation'
import { createCustomerInvoice } from '@/app/(app)/alpha/actions'
import { BusinessDialog, DialogLabel } from '@/components/business/Dialog'
import { BTN_PRIMARY, BTN_SECONDARY } from '@/components/business/PageHeader'
import { Segmented } from '@/components/marketing/Segmented'
import { aed } from '@/components/payroll/parts'
import type { AlphaInvoiceStatus, CustomerFocus, CustomerJob } from '@/lib/alpha'
import { cn } from '@/lib/utils'
import { dayMonth } from './billing'

const OFFLINE = { ok: false as const, error: 'Could not reach the server. Check your connection and try again.' }
const FIELD = 'input-base h-[42px] min-h-0 py-0 text-[14px]'

/** Why the report the dialog was opened for can't be invoiced on its own. */
function focusNotice(f: CustomerFocus): string | null {
  const ref = f.reference ?? 'This report'
  switch (f.state) {
    case 'ready':
      return null
    case 'invoiced':
      return `${ref} is already on ${f.invoiceNumber || 'an invoice'}. A report is only ever billed once.`
    case 'alpha':
      return `${ref} is B2B work (Alpha or Cash & Cars), so it is billed on the client’s own invoice.`
    case 'unpaid':
      return `${ref}’s booking isn’t paid yet (or was cancelled). Invoice it once the money is in, or book it as invoice payment.`
    case 'incomplete':
      return `${ref} isn’t completed yet. Finish the report first.`
    case 'training':
      return `${ref} is a trainee’s shadow report. Invoice the customer’s report instead.`
    case 'missing':
      return 'That report wasn’t found.'
    case 'unsupported':
      return 'Invoicing a single customer report needs the database update first.'
  }
}

/** One completed customer report, billed to its customer at its price (a report's Invoice button opens it). */
export function CustomerInvoiceDialog({ jobs, focus, nextNumber }: { jobs: CustomerJob[]; focus: CustomerFocus | null; nextNumber: string }) {
  const router = useRouter()
  const pathname = usePathname()
  const first = focus?.state === 'ready' ? jobs.find((j) => j.reportId === focus.reportId) : undefined
  const notice = focus ? focusNotice(focus) : null
  const [reportId, setReportId] = useState(first?.reportId ?? '')
  const [number, setNumber] = useState(nextNumber)
  const [name, setName] = useState(first?.customerName ?? '')
  const [phone, setPhone] = useState(first?.customerPhone ?? '')
  const [amount, setAmount] = useState(first?.price ? String(first.price) : '')
  const [status, setStatus] = useState<AlphaInvoiceStatus>('draft')
  const [description, setDescription] = useState('')
  const [error, setError] = useState<string | null>(null)
  const [pending, start] = useTransition()

  const job = jobs.find((j) => j.reportId === reportId) ?? null
  const value = Number(amount)
  const valid = amount.trim() !== '' && Number.isFinite(value) && value > 0
  const auto = job ? `Car inspection: ${job.vehicle} (${job.reference})` : ''

  const close = useCallback(() => {
    const q = new URLSearchParams(window.location.search)
    q.delete('generate')
    q.delete('report')
    router.replace(q.size ? `${pathname}?${q}` : pathname, { scroll: false })
  }, [pathname, router])

  const pick = (id: string) => {
    const j = jobs.find((x) => x.reportId === id)
    setReportId(id)
    setError(null)
    setName(j?.customerName ?? '')
    setPhone(j?.customerPhone ?? '')
    setAmount(j?.price ? String(j.price) : '')
  }

  const submit = () => {
    setError(null)
    if (!job) return setError('Pick the customer report to invoice.')
    if (!name.trim()) return setError('Enter the customer name.')
    if (!valid) return setError('Enter the amount in AED.')
    start(async () => {
      const r = await createCustomerInvoice({
        invoiceNumber: number,
        reportId: job.reportId,
        customerName: name.trim(),
        customerPhone: phone.trim(),
        status,
        description: description.trim() || auto,
        amount: value,
      }).catch(() => OFFLINE)
      if (!r.ok) return setError(r.error ?? 'Could not create the invoice.')
      router.replace(r.id ? `/alpha?invoice=${encodeURIComponent(r.id)}` : '/alpha')
    })
  }

  return (
    <BusinessDialog
      title="Customer invoice"
      sub="One completed customer report, billed to its customer at its price"
      onClose={close}
      busy={pending}
      footer={
        <div className="space-y-3">
          {error && (
            <p role="alert" className="text-[13px] font-medium text-fail">
              {error}
            </p>
          )}
          <div className="flex gap-2.5 sm:justify-end">
            <button type="button" disabled={pending} onClick={close} className={cn(BTN_SECONDARY, 'flex-1 justify-center sm:flex-none')}>
              Cancel
            </button>
            <button type="button" disabled={pending || !job} onClick={submit} className={cn(BTN_PRIMARY, 'flex-[2] justify-center sm:flex-none')}>
              {pending ? 'Generating…' : `Generate invoice${job && valid ? ` · ${aed(value)}` : ''}`}
            </button>
          </div>
        </div>
      }
    >
      <div className="space-y-4">
        {notice && (
          <p role="status" className="rounded-xl bg-attention-muted px-3.5 py-2.5 text-[12.5px] font-medium leading-snug text-attention">
            {notice}
          </p>
        )}
        <div>
          <DialogLabel htmlFor="inv-report">Customer report</DialogLabel>
          <select id="inv-report" value={reportId} onChange={(e) => pick(e.target.value)} disabled={!jobs.length || pending} className={FIELD}>
            <option value="">{jobs.length ? 'Choose a completed report' : 'No customer reports waiting for an invoice'}</option>
            {jobs.map((j) => (
              <option key={j.reportId} value={j.reportId}>
                {j.reference} · {j.customerName ?? 'No name'} · {dayMonth(j.date)} · {j.price ? aed(j.price) : 'no booking'}
              </option>
            ))}
          </select>
        </div>
        <div className="grid gap-4 sm:grid-cols-2">
          <div>
            <DialogLabel htmlFor="inv-name">Bill to</DialogLabel>
            <input id="inv-name" value={name} onChange={(e) => setName(e.target.value)} maxLength={120} placeholder="Customer name" className={FIELD} />
          </div>
          <div>
            <DialogLabel htmlFor="inv-phone">Phone</DialogLabel>
            <input id="inv-phone" value={phone} onChange={(e) => setPhone(e.target.value)} maxLength={40} inputMode="tel" placeholder="Optional" className={FIELD} />
          </div>
          <div>
            <DialogLabel htmlFor="inv-number">Invoice number</DialogLabel>
            <input id="inv-number" value={number} onChange={(e) => setNumber(e.target.value)} maxLength={40} className={FIELD} />
          </div>
          <div>
            <DialogLabel htmlFor="inv-amount">Amount (AED)</DialogLabel>
            <input id="inv-amount" value={amount} onChange={(e) => setAmount(e.target.value.replace(/[^\d.]/g, ''))} inputMode="decimal" placeholder={job && !job.hasBooking ? 'No booking: enter the price' : '0'} className={FIELD} />
          </div>
        </div>
        <div>
          <DialogLabel htmlFor="inv-desc">Description</DialogLabel>
          <input id="inv-desc" value={description} onChange={(e) => setDescription(e.target.value)} maxLength={300} placeholder={auto || 'Car inspection'} className={FIELD} />
        </div>
        <div>
          <DialogLabel>Status</DialogLabel>
          <Segmented
            label="Status"
            options={[
              { value: 'draft' as const, label: 'Draft' },
              { value: 'sent' as const, label: 'Sent' },
              { value: 'paid' as const, label: 'Paid' },
            ]}
            value={status}
            onChange={setStatus}
          />
        </div>
      </div>
    </BusinessDialog>
  )
}
