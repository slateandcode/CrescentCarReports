'use client'

import { useCallback, useState } from 'react'
import { ReceiptText } from 'lucide-react'
import { InvoiceOverlay } from '@/components/alpha/InvoiceOverlay'
import type { InvoiceDoc } from '@/components/alpha/InvoiceDocument'
import { Select } from '@/components/ui/Select'
import { cn } from '@/lib/utils'

const METHODS = ['Card', 'Cash', 'Bank transfer'] as const
type Method = (typeof METHODS)[number]

export interface ReceiptReport {
  reference: string
  packageName: string
  /** The package price the amount starts at. */
  price: number
  /** YYYY-MM-DD */
  date: string | null
  customer: string | null
  phone: string | null
  email: string | null
  car: string
  plate: string | null
  vin: string | null
  location: string | null
}

const dubaiToday = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Dubai' }).format(new Date())

/**
 * "Receipt" on a completed customer report's card (client brief, 23 Dec 2026):
 * the customer has already paid, so it opens a receipt, not an invoice. Only a
 * preview to print or save as PDF; nothing is stored.
 */
export function ReceiptButton({ report, className }: { report: ReceiptReport; className?: string }) {
  const [open, setOpen] = useState(false)
  const [amount, setAmount] = useState(report.price)
  const [method, setMethod] = useState<Method>('Card')
  const close = useCallback(() => setOpen(false), [])

  const doc: InvoiceDoc = {
    number: `REC-${report.reference.replace(/^CCR-/, '')}`,
    kind: 'receipt',
    method,
    issued: dubaiToday(),
    customer: report.customer?.trim() || 'Customer',
    contact: [report.phone, report.email].map((c) => c?.trim()).filter((c): c is string => Boolean(c)),
    description: `${report.packageName} pre-purchase vehicle inspection`,
    lines: [
      {
        date: report.date,
        ref: report.reference,
        car: report.car,
        sub: [report.plate && `Plate ${report.plate}`, report.vin && `VIN ${report.vin}`].filter(Boolean).join(' · ') || undefined,
        loc: report.location?.trim() || '–',
        price: amount,
      },
    ],
  }

  return (
    <>
      <button type="button" onClick={() => setOpen(true)} className={cn('btn-secondary', className)} aria-label={`Receipt ${report.reference}`}>
        <ReceiptText size={15} className="shrink-0" />
        Receipt
      </button>
      {open && (
        <InvoiceOverlay
          doc={doc}
          onClose={close}
          bar={
            <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
              <Select
                label="Payment method"
                value={method}
                onChange={setMethod}
                options={METHODS.map((m) => ({ value: m, label: m }))}
                className="w-[142px]"
                buttonClassName="h-10 rounded-xl border-white/25 bg-[#1b1b1b] font-semibold text-white hover:border-white/50"
              />
              <label className="flex items-center gap-2 text-[13px] text-white/80">
                Amount
                <span className="flex h-10 w-32 items-center rounded-xl border border-white/25 bg-[#1b1b1b] px-3 focus-within:border-white/50">
                  <span className="text-[12px] text-white/60">AED</span>
                  <input
                    inputMode="numeric"
                    value={amount}
                    onChange={(e) => setAmount(Number(e.target.value.replace(/\D/g, '').slice(0, 7)))}
                    aria-label="Receipt amount"
                    className="w-full min-w-0 bg-transparent text-right text-[15px] font-semibold tabular-nums text-white outline-none"
                  />
                </span>
              </label>
            </div>
          }
        />
      )}
    </>
  )
}
