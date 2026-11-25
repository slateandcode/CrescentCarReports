'use client'

import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, useTransition } from 'react'
import { usePathname, useRouter } from 'next/navigation'
import { Plus, X } from 'lucide-react'
import { cn } from '@/lib/utils'
import { createAlphaInvoice, createCustomerInvoice } from '@/app/(app)/alpha/actions'
import type { AlphaInvoiceStatus, AlphaJob, CustomerFocus, CustomerJob } from '@/lib/alpha'
import type { B2BAccount } from '@/lib/b2b-accounts'
import { dayMonth, describeRange, type BillingCycle } from './billing'
import { BTN_PRIMARY, BTN_SECONDARY } from '@/components/business/PageHeader'
import { Segmented } from '@/components/marketing/Segmented'
import { useDialogFocus } from '@/components/business/Dialog'
// Fils-aware ("AED 37.50"): the lines and the total must agree to the fil.
import { aed } from '@/components/payroll/parts'

export interface GenerateData {
  /** The B2B account whose page this is — its batch is what the dialog bills. */
  account: B2BAccount
  presets: BillingCycle[]
  /** Invoice date of the latest closed cycle — the dialog's default. */
  ready: string | null
  today: string
  uninvoiced: AlphaJob[]
  nextNumber: string
  rate: number
  /** Customer reports that can be invoiced on their own; null before migration 039 (the option is hidden). */
  customer: { jobs: CustomerJob[] } | null
  /** `?report=` — the report a card's Invoice action opened the dialog for. */
  focus: CustomerFocus | null
}

const Ctx = createContext<() => void>(() => {})

/**
 * Holds the one "Generate invoice" dialog for the page; any
 * <GenerateInvoiceButton> inside opens it instantly (no server round trip).
 * `?generate=1` opens it on load, for links from Home; with `&report=<id>`
 * (a report card's Invoice action) it opens on that report.
 */
const OFFLINE = 'Could not reach the server. Check your connection and try again.'

export function GenerateInvoiceProvider({ data, initialOpen = false, children }: { data: GenerateData; initialOpen?: boolean; children: React.ReactNode }) {
  const [open, setOpen] = useState(initialOpen)
  const router = useRouter()
  const pathname = usePathname()
  const close = useCallback(() => {
    setOpen(false)
    if (!initialOpen) return
    // Drop only the dialog's own params — ?account= keeps the tab it was opened on.
    const params = new URLSearchParams(window.location.search)
    params.delete('generate')
    params.delete('report')
    const q = params.toString()
    router.replace(q ? `${pathname}?${q}` : pathname, { scroll: false })
  }, [initialOpen, pathname, router])
  return (
    <Ctx.Provider value={() => setOpen(true)}>
      {children}
      {open && <GenerateDialog data={data} onClose={close} />}
    </Ctx.Provider>
  )
}

export function GenerateInvoiceButton({ label = 'Generate Alpha invoice', icon = true, className }: { label?: string; icon?: boolean; className?: string }) {
  const open = useContext(Ctx)
  return (
    <button type="button" onClick={open} className={cn(BTN_PRIMARY, className)}>
      {icon && <Plus size={16} strokeWidth={2.5} />}
      {label}
    </button>
  )
}

const Label = ({ children, htmlFor }: { children: React.ReactNode; htmlFor?: string }) => (
  <label htmlFor={htmlFor} className="mb-1.5 block text-[10.5px] font-semibold uppercase tracking-[0.06em] text-text-secondary">
    {children}
  </label>
)

const FIELD = 'input-base h-[42px] min-h-0 py-0 text-[14px]'
const CUSTOM = 'custom'

type Kind = 'alpha' | 'other'

/** Why the report a card opened the dialog for can't be invoiced on its own. */
function focusNotice(f: CustomerFocus): string | null {
  const ref = f.reference ?? 'This report'
  switch (f.state) {
    case 'ready':
      return null
    case 'invoiced':
      return `${ref} is already on ${f.invoiceNumber || 'an invoice'} — a report is only ever billed once.`
    case 'alpha':
      return `${ref} is B2B work (Alpha or Cash & Cars) — it is billed in the account’s batch.`
    case 'unpaid':
      return `${ref}’s booking isn’t paid yet (or was cancelled). Invoice it once the money is in, or book it as invoice payment.`
    case 'incomplete':
      return `${ref} isn’t completed yet — finish the report first.`
    case 'training':
      return `${ref} is a trainee’s shadow report — invoice the customer’s report instead.`
    case 'missing':
      return 'That report wasn’t found.'
    case 'unsupported':
      return 'Invoicing a single customer report needs database migration 039. Account batches work as before.'
  }
}

function GenerateDialog({ data, onClose }: { data: GenerateData; onClose: () => void }) {
  const router = useRouter()
  // Default to the cycle that has ended (billing the running one invites a second invoice for the same dates).
  const first = data.presets.find((p) => p.invoiceDate === data.ready) ?? data.presets[0]
  // Overdue jobs from earlier cycles belong in this bill too (the "Ready to invoice" tile
  // counts them), so the default range reaches back to the oldest one.
  const oldestOverdue = first ? data.uninvoiced.map((j) => j.date).filter((d) => d < first.from).sort()[0] : undefined
  const customerJobs = useMemo(() => data.customer?.jobs ?? [], [data.customer])

  // Opened from a report card: an Alpha report preselects its job; a customer report the customer path.
  const focus = data.focus
  const focusAlpha = focus ? data.uninvoiced.find((j) => j.reportIds.includes(focus.reportId)) : undefined
  const focusJob = focus?.state === 'ready' ? customerJobs.find((j) => j.reportId === focus.reportId) : undefined
  const startKind: Kind = focusAlpha || !data.customer || !focus ? 'alpha' : 'other'
  const notice = focus && !focusAlpha ? focusNotice(focus) : null

  const [kind, setKind] = useState<Kind>(startKind)
  const [number, setNumber] = useState(data.nextNumber)
  const [preset, setPreset] = useState<string>(focusAlpha ? CUSTOM : oldestOverdue ? CUSTOM : (first?.invoiceDate ?? CUSTOM))
  const [from, setFrom] = useState(focusAlpha?.date ?? oldestOverdue ?? first?.from ?? '')
  const [to, setTo] = useState(focusAlpha?.date ?? first?.to ?? '')
  const [status, setStatus] = useState<AlphaInvoiceStatus>('draft')
  const [manual, setManual] = useState(focusAlpha?.reportId ?? '')
  const [description, setDescription] = useState('')
  const [rate, setRate] = useState(String(data.rate))
  // Customer path: one report, billed to its customer at its price (both editable).
  const [reportId, setReportId] = useState(focusJob?.reportId ?? '')
  const [billName, setBillName] = useState(focusJob?.customerName ?? '')
  const [billPhone, setBillPhone] = useState(focusJob?.customerPhone ?? '')
  const [amount, setAmount] = useState(focusJob?.price ? String(focusJob.price) : '')
  const [error, setError] = useState<string | null>(null)
  const [pending, start] = useTransition()
  const panel = useRef<HTMLFormElement>(null)
  useDialogFocus(panel)
  // Esc, the backdrop, ✕ and Cancel all go through this: an invoice being generated can't be dismissed half-way.
  const dismiss = useCallback(() => {
    if (!pending) onClose()
  }, [pending, onClose])

  useEffect(() => {
    const k = (e: KeyboardEvent) => e.key === 'Escape' && !e.defaultPrevented && dismiss()
    document.addEventListener('keydown', k)
    return () => document.removeEventListener('keydown', k)
  }, [dismiss])

  useEffect(() => {
    const overflow = document.body.style.overflow
    document.body.style.overflow = 'hidden'
    return () => {
      document.body.style.overflow = overflow
    }
  }, [])

  const included = useMemo(() => {
    if (manual) return data.uninvoiced.filter((j) => j.reportId === manual)
    if (!from || !to || to < from) return []
    return data.uninvoiced.filter((j) => j.date >= from && j.date <= to).sort((a, b) => a.date.localeCompare(b.date) || a.reference.localeCompare(b.reference))
  }, [data.uninvoiced, manual, from, to])

  const job = customerJobs.find((j) => j.reportId === reportId) ?? null
  const rateNum = Number(rate)
  const rateOk = Number.isFinite(rateNum) && rateNum > 0
  const amountNum = Number(amount)
  const amountOk = amount.trim() !== '' && Number.isFinite(amountNum) && amountNum > 0
  const alphaTotal = rateOk ? Math.round(rateNum * included.length * 100) / 100 : null
  const total = kind === 'alpha' ? (included.length ? alphaTotal : null) : job && amountOk ? Math.round(amountNum * 100) / 100 : null
  const placeholder =
    kind === 'other'
      ? job
        ? `e.g. Car inspection — ${job.vehicle} (${job.reference})`
        : 'e.g. Car inspection — 2021 Nissan Patrol'
      : from && to && to >= from
        ? `e.g. ${data.account.name} inspections — ${describeRange(from, to)}`
        : `e.g. ${data.account.name} inspections — 1 to 14 October`
  const defaultDescription = placeholder.startsWith('e.g. ') && (kind === 'alpha' || job) ? placeholder.slice(5) : ''
  const canSubmit = kind === 'alpha' ? included.length > 0 : job !== null

  const pickPreset = (v: string) => {
    setPreset(v)
    const c = data.presets.find((p) => p.invoiceDate === v)
    if (c) {
      setFrom(c.from)
      setTo(c.to)
      setManual('')
    }
  }
  const pickManual = (id: string) => {
    setManual(id)
    const j = data.uninvoiced.find((x) => x.reportId === id)
    if (j) {
      setPreset(CUSTOM)
      setFrom(j.date)
      setTo(j.date)
    }
  }
  const editDate = (which: 'from' | 'to', v: string) => {
    if (which === 'from') setFrom(v)
    else setTo(v)
    setPreset(CUSTOM)
    setManual('')
  }
  const pickReport = (id: string) => {
    setReportId(id)
    setError(null)
    const j = customerJobs.find((x) => x.reportId === id)
    setBillName(j?.customerName ?? '')
    setBillPhone(j?.customerPhone ?? '')
    setAmount(j?.price ? String(j.price) : '')
  }

  /**
   * After a save: open the new invoice (client v456). Pushed inside the
   * transition, so the dialog stays "Generating…" — not re-submittable —
   * until the invoice page replaces it. No id (shouldn't happen): close and refresh.
   */
  const opened = (id: string | undefined) => {
    if (id) {
      // Opened by ?generate=1 (Home, a report card): Back from the invoice shouldn't reopen the dialog.
      const url = new URL(window.location.href)
      if (url.searchParams.has('generate')) {
        url.searchParams.delete('generate')
        url.searchParams.delete('report')
        window.history.replaceState(null, '', `${url.pathname}${url.search}`)
      }
      return router.push(`/alpha/invoices/${encodeURIComponent(id)}`)
    }
    onClose()
    router.refresh()
  }

  const submit = () => {
    setError(null)
    if (kind === 'other') {
      if (!job) return setError('Pick the customer report to invoice.')
      if (!billName.trim()) return setError('Enter the customer name.')
      if (!amountOk) return setError('Enter the amount in AED.')
      start(async () => {
        const r = await createCustomerInvoice({
          invoiceNumber: number,
          reportId: job.reportId,
          customerName: billName.trim(),
          customerPhone: billPhone.trim(),
          status,
          description: description.trim() || defaultDescription,
          amount: amountNum,
        }).catch(() => ({ ok: false as const, error: OFFLINE }))
        if (!r.ok) return setError(r.error ?? 'Could not create the invoice.')
        opened(r.id)
      })
      return
    }
    if (!rateOk) return setError('Enter the rate per inspection in AED.')
    if (!included.length) return setError('There are no uninvoiced inspections in this period.')
    start(async () => {
      const r = await createAlphaInvoice({
        account: data.account.id,
        customerName: data.account.customerName,
        invoiceNumber: number,
        from,
        to,
        status,
        reportIds: included.map((j) => j.reportId),
        description: description.trim() || defaultDescription,
        rate: rateNum,
      }).catch(() => ({ ok: false as const, error: OFFLINE }))
      if (!r.ok) return setError(r.error ?? 'Could not create the invoice.')
      opened(r.id)
    })
  }

  return (
    <div className="fixed inset-0 z-50 flex items-stretch justify-center sm:items-center sm:p-6" role="dialog" aria-modal aria-labelledby="alpha-generate-title">
      <button type="button" aria-label="Close" tabIndex={-1} onClick={dismiss} className="absolute inset-0 animate-fade-in bg-black/35" />
      <form
        ref={panel}
        tabIndex={-1}
        onSubmit={(e) => {
          e.preventDefault()
          submit()
        }}
        className="relative flex h-dvh w-full flex-col overflow-hidden outline-none sm:h-auto bg-card shadow-[0_24px_64px_rgba(0,0,0,0.25)] sm:max-h-[min(90dvh,820px)] sm:max-w-[980px] sm:rounded-[20px]"
      >
        <header className="flex items-start justify-between gap-4 border-b border-border px-5 pb-4 pt-5 sm:px-6">
          <div>
            <h2 id="alpha-generate-title" className="text-lg font-semibold leading-tight text-text-primary sm:text-xl">
              {kind === 'alpha' ? `Generate ${data.account.customerName} invoice` : 'Generate customer invoice'}
            </h2>
            <p className="mt-1 text-[13px] text-text-secondary">
              {kind === 'alpha'
                ? 'Pick the billing period — the inspections in it are added automatically'
                : 'One completed customer report, billed to its customer at its price'}
            </p>
          </div>
          <button
            type="button"
            onClick={dismiss}
            disabled={pending}
            aria-label="Close"
            className="-mr-2 -mt-1 flex h-10 w-10 shrink-0 items-center justify-center rounded-full text-text-secondary hover:bg-subtle disabled:opacity-50"
          >
            <X size={20} />
          </button>
        </header>

        <div className="min-h-0 flex-1 overflow-y-auto md:grid md:grid-cols-2 md:overflow-hidden">
          {/* ── Form ── */}
          <div className="space-y-4 px-5 py-5 sm:px-6 md:overflow-y-auto">
            {notice && (
              <p role="status" className="rounded-xl bg-attention-muted px-3.5 py-2.5 text-[12.5px] font-medium leading-snug text-attention">
                {notice}
              </p>
            )}
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
              <div>
                <Label htmlFor="alpha-customer">Customer *</Label>
                <select
                  id="alpha-customer"
                  value={kind}
                  onChange={(e) => {
                    setKind(e.target.value as Kind)
                    setError(null)
                  }}
                  className={FIELD}
                >
                  <option value="alpha">{data.account.customerName}</option>
                  {data.customer && <option value="other">Individual / other customer</option>}
                </select>
              </div>
              <div>
                <Label htmlFor="alpha-number">Invoice number</Label>
                <input id="alpha-number" value={number} onChange={(e) => setNumber(e.target.value)} maxLength={40} required className={FIELD} />
              </div>
            </div>

            {kind === 'other' ? (
              <>
                <div>
                  <Label htmlFor="alpha-report">Customer report *</Label>
                  <select id="alpha-report" value={reportId} onChange={(e) => pickReport(e.target.value)} disabled={customerJobs.length === 0} className={FIELD}>
                    <option value="">{customerJobs.length ? 'Choose a completed report' : 'No customer reports waiting for an invoice'}</option>
                    {customerJobs.map((j) => (
                      <option key={j.reportId} value={j.reportId}>
                        {j.reference} · {j.customerName ?? 'No name'} · {dayMonth(j.date)} · {j.price ? aed(j.price) : 'no booking'}
                      </option>
                    ))}
                  </select>
                  <p className="mt-1.5 text-[11.5px] leading-snug text-text-secondary">
                    Completed customer reports from the last six months that are paid, billed by invoice, or have no booking — and aren’t on an invoice yet.
                  </p>
                </div>
                <div className="grid grid-cols-1 gap-4 sm:grid-cols-[1fr_170px]">
                  <div>
                    <Label htmlFor="alpha-bill-name">Bill to *</Label>
                    <input id="alpha-bill-name" value={billName} onChange={(e) => setBillName(e.target.value)} maxLength={120} placeholder="Customer name" className={FIELD} />
                  </div>
                  <div>
                    <Label htmlFor="alpha-bill-phone">Phone</Label>
                    <input id="alpha-bill-phone" value={billPhone} onChange={(e) => setBillPhone(e.target.value)} maxLength={40} inputMode="tel" placeholder="Optional" className={FIELD} />
                  </div>
                </div>
              </>
            ) : (
              <>
                <div>
                  <Label htmlFor="alpha-preset">Billing preset</Label>
                  <select id="alpha-preset" value={preset} onChange={(e) => pickPreset(e.target.value)} className={FIELD}>
                    {data.presets.map((p) => (
                      <option key={p.invoiceDate} value={p.invoiceDate}>
                        {p.label}
                        {p.to >= data.today ? ' (in progress)' : p.invoiceDate === data.ready ? ' (ready to invoice)' : ''}
                      </option>
                    ))}
                    <option value={CUSTOM}>Custom dates</option>
                  </select>
                </div>
                <div className="grid grid-cols-2 gap-4">
                  <div>
                    <Label htmlFor="alpha-from">From *</Label>
                    <input id="alpha-from" type="date" value={from} onChange={(e) => editDate('from', e.target.value)} required className={FIELD} />
                  </div>
                  <div>
                    <Label htmlFor="alpha-to">To *</Label>
                    <input id="alpha-to" type="date" value={to} min={from || undefined} onChange={(e) => editDate('to', e.target.value)} required className={FIELD} />
                  </div>
                </div>
              </>
            )}

            <div>
              <Label>Status</Label>
              <Segmented
                label="Status"
                className="flex w-full [&>button]:flex-1 [&>button]:justify-center"
                options={[
                  { value: 'draft' as const, label: 'Draft' },
                  { value: 'sent' as const, label: 'Sent' },
                  { value: 'paid' as const, label: 'Paid' },
                ]}
                value={status}
                onChange={setStatus}
              />
            </div>
            {kind === 'alpha' && (
              <div>
                <Label htmlFor="alpha-manual">Manual report / inspection</Label>
                <select id="alpha-manual" value={manual} onChange={(e) => (e.target.value ? pickManual(e.target.value) : setManual(''))} className={FIELD}>
                  <option value="">Use date-range batch</option>
                  {data.uninvoiced.map((j) => (
                    <option key={j.reportId} value={j.reportId}>
                      {j.reference} · {j.date} · {j.vehicle}
                    </option>
                  ))}
                </select>
              </div>
            )}
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-[1fr_150px]">
              <div>
                <Label htmlFor="alpha-desc">Description</Label>
                <input id="alpha-desc" value={description} onChange={(e) => setDescription(e.target.value)} maxLength={300} placeholder={placeholder} className={FIELD} />
              </div>
              <div>
                <Label htmlFor={kind === 'alpha' ? 'alpha-rate' : 'alpha-amount'}>{kind === 'alpha' ? 'Rate / inspection' : 'Amount *'}</Label>
                <span className="flex h-[42px] items-center gap-2 rounded-input border border-border bg-card px-3 focus-within:border-chart-1">
                  <span className="text-[13px] font-semibold text-text-secondary">AED</span>
                  {kind === 'alpha' ? (
                    <input
                      id="alpha-rate"
                      value={rate}
                      onChange={(e) => setRate(e.target.value.replace(/[^\d.]/g, ''))}
                      inputMode="decimal"
                      className="w-full self-stretch bg-transparent text-[14px] font-medium text-text-primary outline-none"
                    />
                  ) : (
                    <input
                      id="alpha-amount"
                      value={amount}
                      onChange={(e) => setAmount(e.target.value.replace(/[^\d.]/g, ''))}
                      inputMode="decimal"
                      placeholder={job && !job.price ? 'Enter' : '0'}
                      className="w-full self-stretch bg-transparent text-[14px] font-medium text-text-primary outline-none placeholder:text-text-muted"
                    />
                  )}
                </span>
                {kind === 'other' && job && !job.hasBooking && <p className="mt-1.5 text-[11.5px] leading-snug text-text-secondary">No booking — enter the price.</p>}
              </div>
            </div>
          </div>

          {/* ── Live preview ── */}
          <div className="flex flex-col border-t border-border bg-subtle/45 md:overflow-y-auto md:border-l md:border-t-0">
            <div className="flex items-center justify-between gap-3 border-b border-border px-5 py-4 sm:px-6">
              <h3 className="text-[15px] font-semibold text-text-primary">Invoice preview</h3>
              <span className="whitespace-nowrap rounded-full bg-chart-2/15 px-2 py-[3px] text-[11.5px] font-semibold text-text-primary">
                {kind === 'alpha' ? `${included.length} inspection${included.length === 1 ? '' : 's'}` : job ? '1 inspection' : '0 inspections'}
              </span>
            </div>
            {kind === 'other' ? (
              job ? (
                <>
                  <div className="border-b border-border px-5 py-3.5 sm:px-6">
                    <p className="text-[10.5px] font-semibold uppercase tracking-[0.06em] text-text-secondary">Bill to</p>
                    <p className="mt-1 text-[14px] font-semibold text-text-primary">{billName.trim() || '–'}</p>
                    {billPhone.trim() && <p className="text-xs text-text-secondary">{billPhone.trim()}</p>}
                  </div>
                  <ul>
                    <li className="flex items-center justify-between gap-3 border-b border-border px-5 py-3 sm:px-6">
                      <div className="min-w-0">
                        <p className="text-[13.5px] font-semibold text-chart-1">{job.reference}</p>
                        <p className="truncate text-xs text-text-secondary">
                          {job.date} · {job.vehicle}
                        </p>
                      </div>
                      <span className="shrink-0 text-[13.5px] font-semibold text-text-primary tabular-nums">{aed(amountOk ? amountNum : null)}</span>
                    </li>
                  </ul>
                </>
              ) : (
                <p className="px-5 py-10 text-center text-[13px] text-text-secondary sm:px-6">Choose the customer report to bill.</p>
              )
            ) : included.length === 0 ? (
              <p className="px-5 py-10 text-center text-[13px] text-text-secondary sm:px-6">
                {from && to && to < from ? 'The To date is before the From date.' : `No uninvoiced ${data.account.name} inspections in this period.`}
              </p>
            ) : (
              <ul>
                {included.map((j) => (
                  <li key={j.reportId} className="flex items-center justify-between gap-3 border-b border-border px-5 py-3 sm:px-6">
                    <div className="min-w-0">
                      <p className="text-[13.5px] font-semibold text-chart-1">{j.reference}</p>
                      <p className="truncate text-xs text-text-secondary">
                        {j.date} · {j.vehicle}
                      </p>
                    </div>
                    <span className="shrink-0 text-[13.5px] font-semibold text-text-primary tabular-nums">{aed(rateOk ? rateNum : null)}</span>
                  </li>
                ))}
              </ul>
            )}
            <div className="flex items-center justify-between gap-3 px-5 py-4 sm:px-6">
              <span className="text-[14px] font-semibold text-text-primary">Invoice total</span>
              <span className="text-xl font-bold tracking-tight text-text-primary tabular-nums">{aed(total)}</span>
            </div>
          </div>
        </div>

        <footer className="flex flex-col gap-3 border-t border-border px-5 py-4 sm:flex-row sm:items-center sm:justify-between sm:px-6">
          <div className="min-w-0 space-y-1">
            <p className="text-xs text-text-secondary">Reports on this invoice are locked from other invoices, so nothing is billed twice.</p>
            {error && (
              <p role="alert" className="text-[13px] font-medium text-fail">
                {error}
              </p>
            )}
          </div>
          <div className="flex shrink-0 gap-3">
            <button type="button" onClick={dismiss} disabled={pending} className={cn(BTN_SECONDARY, 'flex-1 justify-center sm:flex-none')}>
              Cancel
            </button>
            <button type="submit" disabled={pending || !canSubmit} className={cn(BTN_PRIMARY, 'flex-[2] justify-center sm:flex-none')}>
              {pending ? 'Generating…' : `Generate invoice · ${aed(total)}`}
            </button>
          </div>
        </footer>
      </form>
    </div>
  )
}
