'use client'

import { useEffect, useRef, useState, useTransition } from 'react'
import { useRouter } from 'next/navigation'
import { ChevronDown, Plus } from 'lucide-react'
import { addSpendCharge } from '@/app/(app)/marketing/actions'
import { BusinessDialog, DialogLabel } from '@/components/business/Dialog'
import { DatePicker, formatDay } from '@/components/ui/DatePicker'
import { BG, type ChartColor } from '@/components/home/charts'
import type { SpendChannel, SpendKind } from '@/lib/marketing-types'
import { cn } from '@/lib/utils'

/** What "Add cost" can record — each lands in the same ledger the Spend tab and the channel pages show. */
const COSTS: { channel: SpendChannel; kind: SpendKind; label: string; sub: string; color: ChartColor; placeholder: string }[] = [
  { channel: 'google', kind: 'ads', label: 'Google Ads charge', sub: 'A debit from the bank statement', color: 'chart-1', placeholder: 'e.g. GOOGLE ADS 27 OCT' },
  { channel: 'google', kind: 'agency_fee', label: 'Google agency fee', sub: 'The monthly agency invoice', color: 'chart-1', placeholder: 'e.g. Agency invoice Oct' },
  { channel: 'tiktok', kind: 'ads', label: 'TikTok Ads charge', sub: 'A debit from the bank statement', color: 'chart-5', placeholder: 'e.g. TIKTOK ADS 21 OCT' },
  { channel: 'meta', kind: 'ads', label: 'Meta Ads charge', sub: 'Facebook + Instagram debit', color: 'chart-7', placeholder: 'e.g. META ADS 14 OCT' },
  { channel: 'shared', kind: 'creative', label: 'Creative / content', sub: 'Shoots, edits, designs — all channels', color: 'chart-6', placeholder: 'e.g. Reel shoot' },
  { channel: 'shared', kind: 'other', label: 'Other marketing', sub: 'Anything else marketing paid for', color: 'chart-6', placeholder: 'e.g. Printed flyers' },
]

/**
 * Header "Add cost" (beside Log inquiry): a small menu of the marketing cost types, then a
 * short form — date, amount, reference — saved with the same action as the ledgers, so
 * ad spend, CAC, ROAS and the P&L pick it up at once. A finalized month refuses it.
 */
export function AddCostButton() {
  const router = useRouter()
  // Dubai calendar day — the date a cost defaults to and the latest one allowed.
  const today = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Dubai' }).format(new Date())
  const [menu, setMenu] = useState(false)
  const [pick, setPick] = useState<(typeof COSTS)[number] | null>(null)
  const [date, setDate] = useState(today)
  const [amount, setAmount] = useState('')
  const [reference, setReference] = useState('')
  const [error, setError] = useState<string | null>(null)
  const [done, setDone] = useState<string | null>(null)
  const [pending, start] = useTransition()
  const wrap = useRef<HTMLDivElement>(null)
  const value = Number(amount)

  useEffect(() => {
    if (!menu) return
    const down = (e: MouseEvent) => !wrap.current?.contains(e.target as Node) && setMenu(false)
    const key = (e: KeyboardEvent) => e.key === 'Escape' && setMenu(false)
    document.addEventListener('mousedown', down)
    document.addEventListener('keydown', key)
    return () => {
      document.removeEventListener('mousedown', down)
      document.removeEventListener('keydown', key)
    }
  }, [menu])

  useEffect(() => {
    if (!done) return
    const t = setTimeout(() => setDone(null), 4000)
    return () => clearTimeout(t)
  }, [done])

  const open = (c: (typeof COSTS)[number]) => {
    setMenu(false)
    setPick(c)
    setDate(today)
    setAmount('')
    setReference('')
    setError(null)
  }
  const close = () => !pending && setPick(null)

  const save = () => {
    if (!pick || !(value > 0) || pending) return
    setError(null)
    start(async () => {
      const r = await addSpendCharge({ channel: pick.channel, kind: pick.kind, chargeDate: date, amount: value, reference }).catch(() => ({
        ok: false as const,
        error: 'Could not reach the server. Check your connection and try again.',
      }))
      if (!r.ok) return setError(r.error ?? 'Could not save.')
      setDone(`${pick.label} · AED ${value.toLocaleString('en-AE', { minimumFractionDigits: value % 1 ? 2 : 0, maximumFractionDigits: 2 })} added`)
      setPick(null)
      router.refresh()
    })
  }

  return (
    <div ref={wrap} className="relative">
      <button
        type="button"
        aria-haspopup="menu"
        aria-expanded={menu}
        onClick={() => setMenu((m) => !m)}
        className="inline-flex h-10 items-center gap-1.5 rounded-xl border border-border bg-card px-3.5 text-[13px] font-semibold text-text-primary transition-colors hover:bg-subtle"
      >
        <Plus size={15} strokeWidth={2.5} /> Add cost
        <ChevronDown size={14} className={cn('text-text-secondary transition-transform', menu && 'rotate-180')} />
      </button>

      {menu && (
        <div role="menu" className="absolute right-0 top-full z-40 mt-2 w-72 max-w-[calc(100vw-2rem)] animate-scale-in rounded-2xl border border-border bg-card p-1.5 shadow-[0_12px_40px_rgba(0,0,0,0.18)]">
          <p className="px-3 pb-1 pt-2 text-[10.5px] font-semibold uppercase tracking-[0.06em] text-text-muted">Add a marketing cost</p>
          {COSTS.map((c) => (
            <button
              key={`${c.channel}-${c.kind}`}
              type="button"
              role="menuitem"
              onClick={() => open(c)}
              className="flex w-full items-center gap-3 rounded-xl px-3 py-2.5 text-left transition-colors hover:bg-subtle"
            >
              <span className={cn('h-2 w-2 shrink-0 rounded-full', BG[c.color])} />
              <span className="min-w-0">
                <span className="block text-[13.5px] font-semibold text-text-primary">{c.label}</span>
                <span className="block text-[11.5px] text-text-muted">{c.sub}</span>
              </span>
            </button>
          ))}
        </div>
      )}

      {done && (
        <p role="status" className="absolute right-0 top-full z-30 mt-2 whitespace-nowrap rounded-full bg-text-primary px-3 py-1.5 text-[12px] font-semibold text-background shadow-lg">
          {done}
        </p>
      )}

      {pick && (
        <BusinessDialog
          title={`Add ${pick.label}`}
          sub={pick.sub}
          onClose={close}
          busy={pending}
          footer={
            <div className="flex items-center justify-end gap-2">
              <button type="button" onClick={close} disabled={pending} className="btn-secondary">
                Cancel
              </button>
              <button type="button" onClick={save} disabled={!(value > 0) || pending} className="btn-primary">
                {pending ? 'Saving…' : 'Add cost'}
              </button>
            </div>
          }
        >
          <form
            onSubmit={(e) => {
              e.preventDefault()
              save()
            }}
            className="space-y-4"
          >
            <div className="grid gap-4 sm:grid-cols-2">
              <div>
                <DialogLabel>Date</DialogLabel>
                <DatePicker value={date} onChange={setDate} max={today} label="Cost date" />
              </div>
              <div>
                <DialogLabel htmlFor="add-cost-amount">Amount (AED)</DialogLabel>
                <span className="flex h-[42px] items-center gap-2 rounded-input border border-border bg-card px-3 focus-within:border-chart-1">
                  <span className="text-[13px] font-semibold text-text-secondary">AED</span>
                  <input
                    id="add-cost-amount"
                    value={amount}
                    onChange={(e) => setAmount(e.target.value.replace(/[^\d.]/g, ''))}
                    inputMode="decimal"
                    placeholder="e.g. 742.18"
                    className="w-full min-w-0 self-stretch bg-transparent text-[14px] font-medium text-text-primary outline-none placeholder:text-text-muted"
                    required
                  />
                </span>
              </div>
            </div>
            <div>
              <DialogLabel htmlFor="add-cost-ref">Bank reference / note</DialogLabel>
              <input id="add-cost-ref" value={reference} onChange={(e) => setReference(e.target.value)} placeholder={pick.placeholder} className="input-base h-[42px] min-h-0 py-0 text-[13px]" />
            </div>
            <p className="text-[12px] text-text-muted">
              Counts in {formatDay(date, false)}&rsquo;s month — ad spend, CAC, ROAS and the P&amp;L update straight away.
            </p>
            {error && <p className="text-[13px] font-medium text-fail">{error}</p>}
            {/* Enter submits from either field. */}
            <button type="submit" hidden aria-hidden tabIndex={-1} />
          </form>
        </BusinessDialog>
      )}
    </div>
  )
}
