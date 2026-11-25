'use client'

import { useCallback, useState, useTransition } from 'react'
import Link from 'next/link'
import { useRouter } from 'next/navigation'
import { Trash2 } from 'lucide-react'
import { cn } from '@/lib/utils'
import { deleteAlphaInvoice, markAlphaInvoicePaid, setAlphaInvoiceStatus } from '@/app/(app)/alpha/actions'
import type { AlphaInvoice, AlphaInvoiceStatus } from '@/lib/alpha'
import { Segmented } from '@/components/marketing/Segmented'
// Fils-aware, like the Generate dialog's preview total.
import { aed } from '@/components/payroll/parts'
import { BusinessDialog, DialogLabel } from '@/components/business/Dialog'
import { BTN_SECONDARY, BTN_TEAL } from '@/components/business/PageHeader'
import { DatePicker } from '@/components/ui/DatePicker'
import { dayMonth, dubaiDay, longDate } from './billing'
import { StatusChip } from './StatusChip'

type Filter = 'all' | AlphaInvoiceStatus

/** "Alpha invoice history" — filter, status chips and the per-row actions. */
const OFFLINE = 'Could not reach the server. Check your connection and try again.'
/** A row's text action (PDF · Mark sent · Mark paid): 36px tall to tap, without growing the row. */
const ROW_ACTION = '-my-2 inline-flex min-h-9 items-center'

export function InvoiceHistory({ invoices }: { invoices: AlphaInvoice[] }) {
  const router = useRouter()
  const [filter, setFilter] = useState<Filter>('all')
  const [busy, setBusy] = useState<string | null>(null)
  const [confirm, setConfirm] = useState<string | null>(null)
  const [paying, setPaying] = useState<AlphaInvoice | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [, start] = useTransition()
  const rows = filter === 'all' ? invoices : invoices.filter((i) => i.status === filter)
  const closePaying = useCallback(() => setPaying(null), [])

  const run = (id: string, fn: () => Promise<{ ok: boolean; error?: string }>) => {
    setBusy(id)
    setError(null)
    start(async () => {
      const r = await fn().catch(() => ({ ok: false, error: OFFLINE }))
      setBusy(null)
      setConfirm(null)
      if (!r.ok) return setError(r.error ?? 'Could not update the invoice.')
      router.refresh()
    })
  }

  return (
    <section className="overflow-hidden rounded-card-lg border border-border bg-card">
      <div className="flex flex-wrap items-start justify-between gap-x-4 gap-y-3 px-5 pb-4 pt-5 sm:px-[22px]">
        <div>
          <h2 className="text-base font-semibold leading-tight text-text-primary">Invoice history</h2>
          <p className="mt-1 text-[12.5px] leading-tight text-text-secondary">Every invoice issued — this account’s batches and single customer reports — with what it covers and its status</p>
        </div>
        <Segmented
          label="Filter invoices"
          options={[
            { value: 'all' as const, label: 'All' },
            { value: 'draft' as const, label: 'Draft' },
            { value: 'sent' as const, label: 'Sent' },
            { value: 'paid' as const, label: 'Paid' },
          ]}
          value={filter}
          onChange={setFilter}
        />
      </div>
      {error && (
        <p role="alert" className="border-t border-border bg-fail-muted px-5 py-2.5 text-[13px] font-medium text-fail sm:px-[22px]">
          {error}
        </p>
      )}
      <div className="overflow-x-auto">
        <table className="w-full min-w-[860px] border-collapse text-[13px]">
          <thead>
            <tr className="bg-subtle/50 text-left text-[10.5px] font-semibold uppercase tracking-[0.06em] text-text-secondary">
              <th className="py-2.5 pl-5 sm:pl-[22px]">Invoice #</th>
              <th className="py-2.5">Customer</th>
              <th className="py-2.5">Date</th>
              <th className="py-2.5">Coverage</th>
              <th className="py-2.5 text-right">Jobs</th>
              <th className="py-2.5 pl-6 text-right">Total</th>
              <th className="py-2.5 pl-4">Status</th>
              <th className="py-2.5 pr-5" />
            </tr>
          </thead>
          <tbody>
            {rows.length === 0 && (
              <tr className="border-t border-border">
                <td colSpan={8} className="px-5 py-10 text-center text-text-secondary">
                  {invoices.length === 0 ? 'No invoices yet. Generate the first one from the uninvoiced batch.' : `No ${filter} invoices.`}
                </td>
              </tr>
            )}
            {rows.map((i) => {
              const working = busy === i.id
              return (
                <tr key={i.id} className={cn('border-t border-border', working && 'opacity-60')}>
                  <td className="py-3 pl-5 font-semibold text-text-primary sm:pl-[22px]">{i.invoice_number}</td>
                  <td className="py-3 text-text-primary">
                    {i.customer_name}
                    {i.kind === 'customer' && (
                      <span className="ml-1.5 whitespace-nowrap rounded-full bg-subtle px-1.5 py-px text-[10.5px] font-semibold text-text-secondary">Customer</span>
                    )}
                  </td>
                  <td className="whitespace-nowrap py-3 text-text-secondary tabular-nums">
                    {/* By hand ("6 Sep 2026"): toLocaleDateString's en-GB short month is "Sept" on Node. */}
                    {dayMonth(i.issued_on)} {i.issued_on.slice(0, 4)}
                  </td>
                  <td className="py-3 text-text-secondary tabular-nums">{i.period_from === i.period_to ? i.period_from : `${i.period_from} to ${i.period_to}`}</td>
                  <td className="py-3 text-right font-medium text-text-primary tabular-nums">{i.jobs}</td>
                  <td className="py-3 pl-6 text-right font-semibold text-text-primary tabular-nums">{aed(i.total_aed)}</td>
                  <td className="py-3 pl-4">
                    <StatusChip status={i.status} />
                    {i.status === 'paid' && i.paid_at && <span className="mt-0.5 block whitespace-nowrap text-[11px] text-text-secondary">on {dayMonth(dubaiDay(new Date(i.paid_at)))}</span>}
                  </td>
                  <td className="py-3 pr-5">
                    {/* Each action is a 36px tap target; the -my keeps the row as tall as the text. */}
                    <div className="flex items-center justify-end gap-3.5 whitespace-nowrap text-[13px] font-semibold">
                      <Link href={`/alpha/invoices/${i.id}`} className={cn(ROW_ACTION, 'text-chart-1 hover:underline')}>
                        PDF
                      </Link>
                      {i.status === 'draft' && (
                        <button type="button" disabled={working} onClick={() => run(i.id, () => setAlphaInvoiceStatus(i.id, 'sent'))} className={cn(ROW_ACTION, 'text-chart-1 hover:underline disabled:opacity-50')}>
                          Mark sent
                        </button>
                      )}
                      {i.status !== 'paid' && (
                        <button
                          type="button"
                          disabled={working}
                          onClick={() => {
                            setError(null)
                            setPaying(i)
                          }}
                          className={cn(ROW_ACTION, 'text-chart-1 hover:underline disabled:opacity-50')}
                        >
                          Mark paid
                        </button>
                      )}
                      {i.status === 'draft' &&
                        (confirm === i.id ? (
                          <button type="button" disabled={working} onClick={() => run(i.id, () => deleteAlphaInvoice(i.id))} className={cn(ROW_ACTION, 'text-fail hover:underline disabled:opacity-50')}>
                            Delete draft?
                          </button>
                        ) : (
                          <button
                            type="button"
                            onClick={() => setConfirm(i.id)}
                            aria-label={`Delete draft ${i.invoice_number}`}
                            className="-my-2 flex h-9 w-9 items-center justify-center rounded-lg text-text-muted hover:bg-subtle hover:text-fail"
                          >
                            <Trash2 size={15} />
                          </button>
                        ))}
                    </div>
                  </td>
                </tr>
              )
            })}
          </tbody>
        </table>
      </div>
      {paying && <MarkPaidDialog invoice={paying} onClose={closePaying} />}
    </section>
  )
}

/** "Mark paid" with the day the money arrived (Dubai today by default). */
function MarkPaidDialog({ invoice, onClose }: { invoice: AlphaInvoice; onClose: () => void }) {
  const router = useRouter()
  const today = dubaiDay()
  const [paidOn, setPaidOn] = useState(today)
  const [error, setError] = useState<string | null>(null)
  const [pending, start] = useTransition()

  const save = () =>
    start(async () => {
      setError(null)
      const r = await markAlphaInvoicePaid(invoice.id, paidOn).catch(() => ({ ok: false, error: 'Could not reach the server. Check your connection and try again.' }))
      if (!r.ok) return setError(r.error ?? 'Could not update the invoice.')
      onClose()
      router.refresh()
    })

  return (
    <BusinessDialog
      title={`Mark ${invoice.invoice_number} paid`}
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
              {pending ? 'Saving…' : `Mark paid · ${aed(invoice.total_aed)}`}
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
