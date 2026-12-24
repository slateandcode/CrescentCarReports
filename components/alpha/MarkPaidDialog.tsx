'use client'

import { useState, useTransition } from 'react'
import { markAlphaInvoicePaid } from '@/app/(app)/alpha/actions'
import { BusinessDialog, DialogLabel } from '@/components/business/Dialog'
import { BTN_SECONDARY, BTN_TEAL } from '@/components/business/PageHeader'
import { aed } from '@/components/payroll/parts'
import { DatePicker } from '@/components/ui/DatePicker'
import type { AlphaInvoiceRow } from '@/lib/alpha'
import { cn } from '@/lib/utils'
import { dubaiDay, longDate } from './billing'

/** "Mark as paid" with the day the money arrived (Dubai today by default): revenue counts it on that day. */
export function MarkPaidDialog({ invoice, onClose, onPaid }: { invoice: AlphaInvoiceRow; onClose: () => void; onPaid: () => void }) {
  const today = dubaiDay()
  const [paidOn, setPaidOn] = useState(today)
  const [error, setError] = useState<string | null>(null)
  const [pending, start] = useTransition()

  const save = () =>
    start(async () => {
      setError(null)
      const r = await markAlphaInvoicePaid(invoice.id, paidOn).catch(() => ({ ok: false, error: 'Could not reach the server. Check your connection and try again.' }))
      if (!r.ok) return setError(r.error ?? 'Could not update the invoice.')
      onPaid()
    })

  return (
    <BusinessDialog
      title={`Mark ${invoice.invoice_number} as paid`}
      sub={`${invoice.customer_name} · ${aed(invoice.total_aed)} · issued ${longDate(invoice.issued_on)}`}
      onClose={onClose}
      busy={pending}
      footer={
        <div className="space-y-3">
          {error && (
            <p role="alert" className="text-[13px] font-medium text-fail">
              {error}
            </p>
          )}
          <div className="flex gap-2.5 sm:justify-end">
            <button type="button" disabled={pending} onClick={onClose} className={cn(BTN_SECONDARY, 'flex-1 justify-center sm:flex-none')}>
              Cancel
            </button>
            <button type="button" disabled={pending} onClick={save} className={cn(BTN_TEAL, 'flex-[2] sm:flex-none')}>
              {pending ? 'Saving…' : `Mark as paid · ${aed(invoice.total_aed)}`}
            </button>
          </div>
        </div>
      }
    >
      {/* Tall enough for the calendar to open without scrolling the sheet. */}
      <div className="min-h-[390px]">
        <DialogLabel>Payment received on</DialogLabel>
        <DatePicker value={paidOn} onChange={setPaidOn} min={invoice.issued_on} max={today} label="Payment date" />
        <p className="mt-2 text-[12px] text-text-secondary">The day the money reached the account. It can’t be before the invoice date or in the future.</p>
      </div>
    </BusinessDialog>
  )
}
