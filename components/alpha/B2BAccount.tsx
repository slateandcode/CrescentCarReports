'use client'

import { useCallback, useEffect, useMemo, useRef, useState, useTransition } from 'react'
import { usePathname, useRouter } from 'next/navigation'
import { createB2BInvoice, saveB2BInspection, saveB2BPrices } from '@/app/(app)/alpha/actions'
import { Card, aed } from '@/components/marketing/ui'
import { Segmented } from '@/components/marketing/Segmented'
import { Select } from '@/components/ui/Select'
import type { AlphaInvoiceRow, AlphaJob } from '@/lib/alpha'
import type { B2BAccount as Account } from '@/lib/b2b-accounts'
import { B2B_LOCATIONS, CAR_TYPES, cleanPrice, listPrice, parsePrice, type CarType, type PriceBook } from '@/lib/b2b-prices'
import { cn } from '@/lib/utils'
import { dayMonth, periodLabel } from './billing'
import { InvoiceList, InvoiceSheet, type OpenInvoice } from './InvoiceList'

type Half = 'h1' | 'h2' | 'all'

const OFFLINE = { ok: false as const, error: 'Could not reach the server. Check your connection and try again.' }
const VIEW = 'inline-flex h-8 shrink-0 items-center justify-center whitespace-nowrap rounded-lg border border-border bg-card px-3 text-[12.5px] font-semibold text-text-primary transition-colors hover:bg-subtle'
const FIELD = 'h-9 w-full min-w-0 rounded-lg border border-border bg-card px-2.5 text-[13.5px] text-text-primary outline-none focus:border-text-primary'
const SELECT = 'h-9 min-h-0 rounded-lg px-2.5 text-[13.5px]'

const text = (v: number | null) => (v === null ? '' : String(v))
const typeLabel = (t: CarType) => CAR_TYPES.find((c) => c.id === t)!.label

/** What is typed for an inspection not invoiced yet. `price` null = the client's list price. */
type Edit = { vehicle: string; location: string | null; carType: CarType; price: string | null }

const editOf = (j: AlphaJob): Edit => ({ vehicle: j.vehicle, location: j.location, carType: j.carType, price: j.ownPrice === null ? null : text(j.ownPrice) })
const sameEdit = (a: Edit, b: Edit) => a.vehicle === b.vehicle && a.location === b.location && a.carType === b.carType && a.price === b.price

/** One B2B client: what we charge, a month's inspections, and the invoices. Mount it fresh per client and month. */
export function B2BAccount({
  account,
  ym,
  lastDay,
  today,
  book,
  jobs,
  invoices,
  customerInvoices,
  numberOf,
  opened,
}: {
  account: Account
  /** YYYY-MM shown. */
  ym: string
  lastDay: number
  today: string
  book: PriceBook
  /** The month's inspections, oldest first. */
  jobs: AlphaJob[]
  invoices: AlphaInvoiceRow[]
  customerInvoices: AlphaInvoiceRow[]
  /** Invoice number by id. */
  numberOf: Record<string, string>
  /** `?invoice=`: the sheet to show on load. */
  opened: OpenInvoice | null
}) {
  const router = useRouter()
  const pathname = usePathname()
  const [toast, setToast] = useState<string | null>(null)
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined)
  const say = useCallback((message: string) => {
    setToast(message)
    clearTimeout(timer.current)
    timer.current = setTimeout(() => setToast(null), 2600)
  }, [])
  useEffect(() => () => clearTimeout(timer.current), [])

  const [sheet, setSheet] = useState<OpenInvoice | null>(opened)
  // `?invoice=` can also arrive while the page is open: a customer invoice just made here.
  const [openedId, setOpenedId] = useState(opened?.id ?? null)
  if ((opened?.id ?? null) !== openedId) {
    setOpenedId(opened?.id ?? null)
    if (opened) setSheet(opened)
  }
  const closeSheet = useCallback(() => {
    setSheet(null)
    if (!window.location.search.includes('invoice=')) return
    const q = new URLSearchParams(window.location.search)
    q.delete('invoice')
    router.replace(q.size ? `${pathname}?${q}` : pathname, { scroll: false })
  }, [pathname, router])
  const isDraft = (id: string) => [...invoices, ...customerInvoices].some((i) => i.id === id && i.status === 'draft')

  // ── Price lists: what is typed, by "location|type", until saved ──
  const [typed, setTyped] = useState<Record<string, string>>({})
  const changed = useMemo(
    () =>
      Object.entries(typed)
        .map(([key, v]) => {
          const [location, type] = key.split('|') as [string, CarType]
          return { key, location, type, value: parsePrice(v), was: listPrice(book, location, type) }
        })
        .filter((c) => c.value !== c.was),
    [typed, book],
  )
  // The inspections below follow a new price as it is typed.
  const live = useMemo(() => {
    const next: PriceBook = structuredClone(book)
    for (const c of changed) next[c.location][c.type] = c.value
    return next
  }, [book, changed])

  return (
    <>
      <PriceLists
        account={account}
        book={book}
        typed={typed}
        changed={changed}
        onType={(key, v) => setTyped((t) => ({ ...t, [key]: v }))}
        onReset={() => setTyped({})}
        say={say}
      />
      <Inspections
        account={account}
        ym={ym}
        lastDay={lastDay}
        today={today}
        book={live}
        unsavedPrices={changed.length > 0}
        jobs={jobs}
        numberOf={numberOf}
        onInvoice={setSheet}
        say={say}
      />
      <InvoiceList title="Invoices" invoices={invoices} onOpen={setSheet} say={say} />
      {customerInvoices.length > 0 && <InvoiceList title="Customer invoices" invoices={customerInvoices} customer onOpen={setSheet} say={say} />}

      {toast && (
        <div role="status" className="pointer-events-none fixed inset-x-0 bottom-24 z-50 flex justify-center px-4">
          <p className="animate-fade-in rounded-full bg-text-primary px-4 py-2.5 text-[13px] font-semibold text-background shadow-lg">{toast}</p>
        </div>
      )}
      {sheet && <InvoiceSheet key={sheet.id} open={sheet} draft={isDraft(sheet.id)} onClose={closeSheet} say={say} />}
    </>
  )
}

type Change = { key: string; location: string; type: CarType; value: number | null; was: number | null }

function PriceLists({
  account,
  book,
  typed,
  changed,
  onType,
  onReset,
  say,
}: {
  account: Account
  book: PriceBook
  typed: Record<string, string>
  changed: Change[]
  onType: (key: string, v: string) => void
  onReset: () => void
  say: (m: string) => void
}) {
  const [error, setError] = useState<string | null>(null)
  const [pending, start] = useTransition()
  const dirty = changed.length > 0

  const save = () => {
    setError(null)
    const empty = changed.find((c) => c.value === null)
    if (empty) return setError(`Enter a price for ${empty.location}, ${typeLabel(empty.type).toLowerCase()}.`)
    start(async () => {
      const r = await saveB2BPrices(
        account.id,
        changed.map((c) => ({ location: c.location, type: c.type, price: c.value! })),
      ).catch(() => OFFLINE)
      if (!r.ok) return setError(r.error ?? 'That didn’t save.')
      // In a transition, so it shows with the saved prices, not while the page still counts them as unsaved.
      start(() => say('Prices saved'))
    })
  }

  return (
    <Card className="p-0 sm:p-0">
      <div className="px-5 pb-4 pt-5 sm:px-[22px]">
        <h2 className="text-base font-semibold leading-tight text-text-primary">What we charge {account.title}</h2>
        <p className="mt-1 text-[12.5px] text-text-secondary">Price per inspection: one list for regular cars and one for supercars. A change applies to inspections not invoiced yet.</p>
      </div>
      <div className="grid border-t border-border md:grid-cols-2">
        {CAR_TYPES.map((t, k) => (
          <div key={t.id} className={cn(k > 0 && 'border-t border-border md:border-l md:border-t-0')}>
            <div className="bg-subtle/40 px-5 py-2.5 sm:px-[22px]">
              <p className="text-[13px] font-semibold text-text-primary">{t.list}</p>
            </div>
            {B2B_LOCATIONS.map((l) => {
              const key = `${l}|${t.id}`
              const was = listPrice(book, l, t.id)
              const edited = changed.some((c) => c.key === key)
              return (
                <label key={l} className="flex items-center justify-between gap-3 border-t border-border px-5 py-2.5 sm:px-[22px]">
                  <span className="text-[14px] text-text-primary">{l}</span>
                  <span className="flex items-center gap-2">
                    {edited && was !== null && <span className="text-[11.5px] text-text-secondary">was {was}</span>}
                    <span
                      className={cn(
                        'flex h-11 w-32 items-center rounded-xl border bg-card px-3 transition-colors focus-within:border-text-primary',
                        edited ? 'border-chart-2' : 'border-border',
                      )}
                    >
                      <span className="text-[12px] text-text-secondary">AED</span>
                      <input
                        inputMode="decimal"
                        value={typed[key] ?? text(was)}
                        onChange={(e) => onType(key, cleanPrice(e.target.value))}
                        disabled={pending}
                        placeholder="–"
                        aria-label={`${l} ${t.label} price`}
                        className="w-full min-w-0 bg-transparent text-right text-[15px] font-semibold tabular-nums text-text-primary outline-none placeholder:font-medium placeholder:text-text-muted"
                      />
                    </span>
                  </span>
                </label>
              )
            })}
          </div>
        ))}
      </div>
      <div className="flex flex-wrap items-center justify-end gap-2 border-t border-border bg-subtle/40 px-5 py-3.5 sm:px-[22px]">
        {error && (
          <p role="alert" className="mr-auto text-[13px] font-medium text-fail">
            {error}
          </p>
        )}
        <button
          type="button"
          disabled={!dirty || pending}
          onClick={() => {
            setError(null)
            onReset()
          }}
          className="inline-flex h-11 items-center rounded-xl px-4 text-sm font-semibold text-text-secondary transition-colors hover:bg-subtle disabled:opacity-40"
        >
          Undo
        </button>
        <button type="button" disabled={!dirty || pending} onClick={save} className="btn-primary inline-flex h-11 items-center px-5 text-sm disabled:opacity-40">
          {pending ? 'Saving…' : 'Save prices'}
        </button>
      </div>
    </Card>
  )
}

function Inspections({
  account,
  ym,
  lastDay,
  today,
  book,
  unsavedPrices,
  jobs,
  numberOf,
  onInvoice,
  say,
}: {
  account: Account
  ym: string
  lastDay: number
  today: string
  book: PriceBook
  unsavedPrices: boolean
  jobs: AlphaJob[]
  numberOf: Record<string, string>
  onInvoice: (o: OpenInvoice) => void
  say: (m: string) => void
}) {
  const [half, setHalf] = useState<Half>(today.slice(8, 10) < '15' ? 'h1' : 'h2')
  const [edits, setEdits] = useState<Record<string, Edit>>({})
  const [failed, setFailed] = useState<Record<string, string>>({})
  const [error, setError] = useState<string | null>(null)
  const [pending, start] = useTransition()
  // Saves go one after another; Generate waits for the last one.
  const queue = useRef<Promise<unknown>>(Promise.resolve())
  const stored = useRef<Record<string, Edit>>({})
  const failing = useRef(new Set<string>())

  const from = `${ym}-${half === 'h2' ? '15' : '01'}`
  const to = `${ym}-${half === 'h1' ? '14' : lastDay}`
  const label = half === 'all' ? periodLabel(from, to).replace(/^\S+ /, '') : periodLabel(from, to)

  const rows = jobs
    .filter((j) => j.date >= from && j.date <= to)
    .map((job) => {
      const edit = job.invoiceId ? editOf(job) : (edits[job.reportId] ?? editOf(job))
      const usual = listPrice(book, edit.location, edit.carType)
      const own = edit.price === null ? null : parsePrice(edit.price)
      return { job, edit, usual, price: job.invoiceId ? job.price : edit.price === null ? usual : own }
    })
  const open = rows.filter((r) => !r.job.invoiceId)
  const counted = half === 'all' ? rows.filter((r) => r.job.invoiceId) : open
  const total = counted.reduce((a, r) => a + (r.price ?? 0), 0)

  const change = (job: AlphaJob, edit: Edit) => setEdits((e) => ({ ...e, [job.reportId]: edit }))
  const save = (job: AlphaJob, edit: Edit) => {
    const id = job.reportId
    change(job, edit)
    if (!failing.current.has(id) && sameEdit(edit, stored.current[id] ?? editOf(job))) return
    stored.current[id] = edit
    queue.current = queue.current.then(async () => {
      const r = await saveB2BInspection(account.id, {
        reportId: id,
        vehicle: edit.vehicle,
        location: edit.location,
        carType: edit.carType,
        price: edit.price === null ? null : parsePrice(edit.price),
      }).catch(() => OFFLINE)
      if (r.ok) failing.current.delete(id)
      else failing.current.add(id)
      setFailed(({ [id]: _, ...rest }) => (r.ok ? rest : { ...rest, [id]: r.error ?? 'That didn’t save.' }))
    })
  }

  const generate = () => {
    setError(null)
    if (unsavedPrices) return setError('Save or undo the price changes above first.')
    const missing = open.find((r) => r.price === null || !r.edit.location)
    if (missing) return setError(`Enter ${missing.edit.location ? 'a price' : 'a location'} for the ${missing.edit.vehicle} (${dayMonth(missing.job.date)}).`)
    start(async () => {
      await queue.current
      if (failing.current.size) return setError('An inspection above didn’t save. Fix it, then generate the invoice.')
      const r = await createB2BInvoice({ account: account.id, from, to, expected: open.map((x) => ({ reportId: x.job.reportId, price: x.price! })) }).catch(() => OFFLINE)
      if (!r.ok) return setError(r.error ?? 'Could not create the invoice.')
      if ('doc' in r && r.doc && r.id) onInvoice({ id: r.id, doc: r.doc })
      else say('Invoice created')
    })
  }

  return (
    <Card className="p-0 sm:p-0">
      <div className="flex flex-wrap items-end justify-between gap-x-4 gap-y-3 px-5 pb-4 pt-5 sm:px-[22px]">
        <div>
          <h2 className="text-base font-semibold leading-tight text-text-primary">Inspections</h2>
          <p className="mt-1 text-[12.5px] text-text-secondary">
            {account.title} · {label}
          </p>
        </div>
        <Segmented
          label="Part of the month"
          options={[
            { value: 'h1' as const, label: '1–14' },
            { value: 'h2' as const, label: `15–${lastDay}` },
            { value: 'all' as const, label: 'Whole month' },
          ]}
          value={half}
          onChange={(v) => {
            setHalf(v)
            setError(null)
          }}
        />
      </div>
      <div className="border-t border-border">
        {rows.length === 0 && <p className="px-5 py-10 text-center text-[13px] text-text-secondary sm:px-[22px]">No inspections in {label}.</p>}
        {rows.map(({ job, edit, usual, price }) =>
          !job.invoiceId && half !== 'all' ? (
            <EditRow
              key={job.reportId}
              job={job}
              edit={edit}
              usual={usual}
              disabled={pending}
              error={failed[job.reportId]}
              onChange={(e) => change(job, e)}
              onSave={(e) => save(job, e)}
            />
          ) : (
            <ViewRow key={job.reportId} job={job} edit={edit} price={price} number={job.invoiceId ? (numberOf[job.invoiceId] ?? 'Invoiced') : null} />
          ),
        )}
      </div>
      <div className="flex flex-wrap items-center justify-between gap-3 border-t border-border bg-subtle/40 px-5 py-4 sm:px-[22px]">
        <div>
          <p className="text-[12px] font-medium text-text-secondary">{half === 'all' ? 'Total invoiced' : 'To invoice'}</p>
          <p className="text-[20px] font-semibold leading-tight tabular-nums text-text-primary">
            {aed(total)}{' '}
            <span className="text-[13px] font-medium text-text-secondary">
              · {counted.length} inspection{counted.length === 1 ? '' : 's'}
            </span>
          </p>
        </div>
        {half === 'all' ? (
          <p className="text-[13px] text-text-secondary">View only. Pick 1–14 or 15–{lastDay} to invoice.</p>
        ) : (
          <button type="button" onClick={generate} disabled={!open.length || pending} className="btn-primary inline-flex h-11 w-full items-center justify-center px-6 text-sm disabled:opacity-40 sm:w-auto">
            {pending ? 'Generating…' : 'Generate invoice'}
          </button>
        )}
        {error && (
          <p role="alert" className="w-full text-[13px] font-medium text-fail">
            {error}
          </p>
        )}
      </div>
    </Card>
  )
}

function ViewReport({ job, className }: { job: AlphaJob; className?: string }) {
  if (!job.href) return <span className={className} />
  return (
    <a href={job.href} target="_blank" rel="noreferrer" aria-label={`View report ${job.reference}`} className={cn(VIEW, className)}>
      View report
    </a>
  )
}

/** An inspection not invoiced yet. A change saves by itself: a dropdown at once, a typed field when you leave it. */
function EditRow({
  job,
  edit,
  usual,
  disabled,
  error,
  onChange,
  onSave,
}: {
  job: AlphaJob
  edit: Edit
  usual: number | null
  disabled: boolean
  error?: string
  onChange: (e: Edit) => void
  onSave: (e: Edit) => void
}) {
  const own = edit.price !== null
  /** Back to the list's price when the field is left empty or matches it. */
  const settle = (): Edit => {
    const n = edit.price === null ? null : parsePrice(edit.price)
    return { ...edit, vehicle: edit.vehicle.trim() || job.vehicle, price: n === null || n === usual ? null : text(n) }
  }
  const leave = () => onSave(settle())
  const enter = (e: React.KeyboardEvent<HTMLInputElement>) => e.key === 'Enter' && e.currentTarget.blur()
  return (
    <div className="grid grid-cols-2 items-center gap-x-2 gap-y-2 border-t border-border px-5 py-3 first:border-t-0 sm:grid-cols-[52px_1fr_146px_146px_124px_104px] sm:px-[22px]">
      <span className="text-[13px] tabular-nums text-text-secondary">{dayMonth(job.date)}</span>
      <span className="text-right text-[12px] text-text-secondary sm:hidden">{job.reference}</span>
      <span className="col-span-2 min-w-0 sm:order-2 sm:col-span-1">
        <input
          value={edit.vehicle}
          onChange={(e) => onChange({ ...edit, vehicle: e.target.value })}
          onBlur={leave}
          onKeyDown={enter}
          disabled={disabled}
          maxLength={160}
          aria-label={`Car for ${job.reference}`}
          className={cn(FIELD, 'font-medium')}
        />
        <span className="mt-0.5 hidden text-[11px] text-text-secondary sm:block">{job.reference}</span>
      </span>
      <Select
        value={edit.location ?? ''}
        onChange={(location) => onSave({ ...settle(), location })}
        options={B2B_LOCATIONS.map((l) => ({ value: l as string, label: l }))}
        placeholder="Location"
        label={`Location for ${job.reference}`}
        disabled={disabled}
        className="min-w-0 sm:order-3"
        buttonClassName={SELECT}
      />
      <Select
        value={edit.carType}
        onChange={(carType) => onSave({ ...settle(), carType })}
        options={CAR_TYPES.map((t) => ({ value: t.id, label: t.label }))}
        label={`Car type for ${job.reference}`}
        disabled={disabled}
        className="min-w-0 sm:order-4"
        buttonClassName={SELECT}
      />
      <div className="col-span-2 flex items-start justify-between gap-2 sm:contents">
        <ViewReport job={job} className="mt-0.5 sm:order-6" />
        <span className="flex flex-col items-end sm:order-5">
          <span
            className={cn('flex h-9 w-[124px] items-center rounded-lg border bg-card px-2.5 transition-colors focus-within:border-text-primary', own ? 'border-chart-2' : 'border-border')}
          >
            <span className="text-[11px] text-text-secondary">AED</span>
            <input
              inputMode="decimal"
              value={edit.price ?? text(usual)}
              onChange={(e) => onChange({ ...edit, price: cleanPrice(e.target.value) })}
              onBlur={leave}
              onKeyDown={enter}
              disabled={disabled}
              placeholder="Price"
              aria-label={`Price for ${job.reference}`}
              className="w-full min-w-0 bg-transparent text-right text-[14px] font-semibold tabular-nums text-text-primary outline-none placeholder:font-medium placeholder:text-text-muted"
            />
          </span>
          {own && usual !== null && <span className="mt-0.5 text-[11px] text-text-secondary">usual {usual}</span>}
        </span>
      </div>
      {error && (
        <p role="alert" className="col-span-2 text-[12.5px] font-medium text-fail sm:order-7 sm:col-span-6">
          Not saved. {error}{' '}
          <button type="button" onClick={leave} className="font-semibold underline">
            Try again
          </button>
        </p>
      )}
    </div>
  )
}

/** Locked (on an invoice), or the whole-month view. */
function ViewRow({ job, edit, price, number }: { job: AlphaJob; edit: Edit; price: number | null; number: string | null }) {
  const quiet = number !== null
  return (
    <div className="grid grid-cols-[52px_1fr_auto] items-center gap-x-3 border-t border-border px-5 py-3 first:border-t-0 sm:grid-cols-[64px_1.4fr_1fr_112px_124px] sm:px-[22px]">
      <span className={cn('text-[13px] tabular-nums', quiet ? 'text-text-muted' : 'text-text-secondary')}>{dayMonth(job.date)}</span>
      <span className="min-w-0">
        <span className={cn('block truncate text-[14px] font-medium', quiet ? 'text-text-secondary' : 'text-text-primary')}>{edit.vehicle}</span>
        <span className="block truncate text-[12px] text-text-secondary">
          <span className="sm:hidden">
            {edit.location ?? 'No location'} · {typeLabel(edit.carType)}
          </span>
          <span className="hidden sm:inline">{job.reference}</span>
        </span>
        <ViewReport job={job} className="mt-1.5 sm:hidden" />
      </span>
      <span className={cn('hidden text-[13px] sm:block', quiet ? 'text-text-secondary' : 'text-text-primary')}>
        {edit.location ?? 'No location'}
        {edit.carType === 'super' && <span className="ml-1.5 rounded-full bg-subtle px-1.5 py-0.5 text-[10.5px] font-semibold text-text-primary">Supercar</span>}
      </span>
      <span className="hidden justify-end sm:flex">
        <ViewReport job={job} />
      </span>
      <span className="flex flex-col items-end">
        <span className={cn('block text-[14px] font-semibold tabular-nums', quiet ? 'text-text-secondary' : 'text-text-primary')}>{aed(price)}</span>
        {quiet ? <span className="block text-[11px] text-text-muted">{number}</span> : <span className="block text-[11px] font-semibold text-text-primary">Not invoiced</span>}
      </span>
    </div>
  )
}
