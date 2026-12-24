'use client'

import { useState, useTransition } from 'react'
import { deleteAlphaInvoice, openInvoice, setAlphaInvoiceStatus } from '@/app/(app)/alpha/actions'
import { Card, aed } from '@/components/marketing/ui'
import type { AlphaInvoiceRow } from '@/lib/alpha'
import { cn } from '@/lib/utils'
import { dayMonth, periodLabel } from './billing'
import type { InvoiceDoc } from './InvoiceDocument'
import { InvoiceOverlay } from './InvoiceOverlay'
import { MarkPaidDialog } from './MarkPaidDialog'
import { StatusChip } from './StatusChip'

export type OpenInvoice = { id: string; doc: InvoiceDoc }

const OFFLINE = { ok: false as const, error: 'Could not reach the server. Check your connection and try again.' }
const BTN =
  'inline-flex h-10 items-center justify-center rounded-xl border border-border bg-card px-4 text-[13px] font-semibold text-text-primary transition-colors hover:bg-subtle disabled:opacity-50'

/** Every invoice of the list, with Download and its one next step: Mark as sent, then Mark as paid. */
export function InvoiceList({
  title,
  invoices,
  customer = false,
  onOpen,
  say,
}: {
  title: string
  invoices: AlphaInvoiceRow[]
  /** Single customer reports: each row names its customer. */
  customer?: boolean
  onOpen: (o: OpenInvoice) => void
  say: (message: string) => void
}) {
  const [busy, setBusy] = useState<{ id: string; act: 'open' | 'sent' } | null>(null)
  const [paying, setPaying] = useState<AlphaInvoiceRow | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [, start] = useTransition()
  const unpaid = invoices.filter((i) => i.status !== 'paid').reduce((a, i) => a + i.total_aed, 0)

  const download = (i: AlphaInvoiceRow) => {
    setBusy({ id: i.id, act: 'open' })
    setError(null)
    start(async () => {
      const r = await openInvoice(i.id).catch(() => OFFLINE)
      setBusy(null)
      if (!r.ok) return setError(r.error)
      onOpen({ id: i.id, doc: r.doc })
    })
  }
  const markSent = (i: AlphaInvoiceRow) => {
    setBusy({ id: i.id, act: 'sent' })
    setError(null)
    start(async () => {
      const r = await setAlphaInvoiceStatus(i.id, 'sent').catch(() => OFFLINE)
      setBusy(null)
      if (!r.ok) return setError(r.error ?? 'Could not update the invoice.')
      say(`${i.invoice_number} marked as sent`)
    })
  }

  return (
    <Card className="p-0 sm:p-0">
      <div className="flex flex-wrap items-end justify-between gap-x-4 gap-y-1 px-5 pb-4 pt-5 sm:px-[22px]">
        <h2 className="text-base font-semibold leading-tight text-text-primary">{title}</h2>
        <p className="text-[13px] text-text-secondary">
          Unpaid <span className={cn('font-semibold tabular-nums', unpaid > 0 ? 'text-fail' : 'text-text-primary')}>{aed(unpaid)}</span>
        </p>
      </div>
      {error && (
        <p role="alert" className="border-t border-border bg-fail-muted px-5 py-2.5 text-[13px] font-medium text-fail sm:px-[22px]">
          {error}
        </p>
      )}
      <div className="border-t border-border">
        {invoices.length === 0 && <p className="px-5 py-10 text-center text-[13px] text-text-secondary">No invoices yet.</p>}
        {invoices.map((i) => (
          <div key={i.id} className="flex flex-wrap items-center gap-x-4 gap-y-2.5 border-t border-border px-5 py-3.5 first:border-t-0 sm:px-[22px]">
            <div className="min-w-0 flex-1 basis-44">
              <p className="text-[14px] font-semibold text-text-primary">{i.invoice_number}</p>
              <p className="text-[12px] text-text-secondary">
                {customer && `${i.customer_name} · `}
                {periodLabel(i.period_from, i.period_to)} · issued {dayMonth(i.issued_on)}
              </p>
            </div>
            <StatusChip status={i.status} />
            <p className="w-24 text-right text-[14px] font-semibold tabular-nums text-text-primary">{aed(i.total_aed)}</p>
            <div className="ml-auto flex gap-2">
              <button type="button" disabled={busy?.id === i.id} onClick={() => download(i)} aria-label={`Download ${i.invoice_number}`} className={BTN}>
                {busy?.id === i.id && busy.act === 'open' ? 'Opening…' : 'Download'}
              </button>
              {i.status !== 'paid' && (
                <button
                  type="button"
                  disabled={busy?.id === i.id}
                  onClick={() => (i.status === 'draft' ? markSent(i) : setPaying(i))}
                  aria-label={`Mark ${i.invoice_number} as ${i.status === 'draft' ? 'sent' : 'paid'}`}
                  className={cn(BTN, 'min-w-[116px]')}
                >
                  {busy?.id === i.id && busy.act === 'sent' ? 'Saving…' : i.status === 'draft' ? 'Mark as sent' : 'Mark as paid'}
                </button>
              )}
            </div>
          </div>
        ))}
      </div>
      {paying && (
        <MarkPaidDialog
          invoice={paying}
          onClose={() => setPaying(null)}
          onPaid={() => {
            setPaying(null)
            say(`${paying.invoice_number} marked as paid`)
          }}
        />
      )}
    </Card>
  )
}

/** The open invoice. A draft can still be deleted here: its inspections go back to "not invoiced". */
export function InvoiceSheet({ open, draft, onClose, say }: { open: OpenInvoice; draft: boolean; onClose: () => void; say: (message: string) => void }) {
  const [sure, setSure] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [pending, start] = useTransition()
  const { id, doc } = open

  const remove = () => {
    if (!sure) return setSure(true)
    start(async () => {
      const r = await deleteAlphaInvoice(id).catch(() => OFFLINE)
      if (!r.ok) return setError(r.error ?? 'Could not delete the invoice.')
      say(`${doc.number} deleted`)
      onClose()
    })
  }

  return (
    <InvoiceOverlay
      doc={doc}
      onClose={onClose}
      bar={
        draft ? (
          <div className="flex min-w-0 items-center gap-3">
            <p className="hidden text-[13px] text-white/70 md:block">
              {doc.number} · {doc.customer}
            </p>
            {error ? (
              <p role="alert" className="text-[13px] font-medium text-[#ff9b9b]">
                {error}
              </p>
            ) : (
              <button type="button" disabled={pending} onClick={remove} className="inline-flex h-10 items-center rounded-xl px-3 text-[13px] font-semibold text-white/80 transition-colors hover:bg-white/10 hover:text-white disabled:opacity-60">
                {pending ? 'Deleting…' : sure ? 'Yes, delete it' : 'Delete draft'}
              </button>
            )}
          </div>
        ) : undefined
      }
    />
  )
}
