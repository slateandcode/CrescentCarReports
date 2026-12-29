'use client'

import { useEffect, useRef, useState } from 'react'
import { Check, Star } from 'lucide-react'
import { REPORT_OPTIONS } from '@/lib/report-templates'
import { createReport } from '@/app/(app)/reports/actions'
import { WALK_IN_PAYMENTS, type WalkInPayment } from '@/lib/walk-in-types'
import { Spinner } from '@/components/ui/Spinner'
import { WHOLE_AED_HINT, amountChars, cn, wholeAed } from '@/lib/utils'
import { isB2B } from '@/lib/b2b-accounts'

type Option = (typeof REPORT_OPTIONS)[number]

/**
 * Choose a package. A customer package then asks one question — how the
 * customer paid, and the price — so the report starts with its job (D1) and
 * the money reaches P&L, cash and Marketing. A B2B account (Alpha, Cash & Cars)
 * is always invoiced at the account rate, so it starts straight away.
 */
export function PackageSelector() {
  // Keyed on the option key, not the package: Premium, Alpha and Cash & Cars
  // are all the 'premium' package, and a shared key would spin them at once.
  const [pending, setPending] = useState<string | null>(null)
  const [open, setOpen] = useState<string | null>(null)
  const [payment, setPayment] = useState<WalkInPayment>('cash')
  const [price, setPrice] = useState('')
  const [error, setError] = useState<string | null>(null)
  // One idempotency key per package while this page is shown: a retry after a
  // lost reply (weak signal) reopens the report — and walk-in job — the first
  // tap created instead of making a second one. Cleared when the page goes
  // away, so the next walk-in gets a fresh report.
  const keys = useRef<Record<string, string>>({})
  useEffect(() => {
    const store = keys
    return () => {
      store.current = {}
    }
  }, [])
  const keyFor = (option: Option) =>
    (keys.current[option.key] ??=
      typeof crypto !== 'undefined' && 'randomUUID' in crypto
        ? crypto.randomUUID()
        : `${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}-${Math.random().toString(36).slice(2)}`)

  async function start(option: Option) {
    if (pending) return
    setPending(option.key)
    setError(null)
    const b2b = isB2B(option.brand)
    const amount = price.trim() === '' ? option.price : wholeAed(price)
    try {
      const r = await createReport(
        option.packageType,
        option.brand,
        b2b ? { payment: 'invoice', price: option.price } : { payment, price: payment === 'none' ? 0 : amount },
        keyFor(option),
      )
      // Success redirects to the editor; anything returned is an error to show.
      if (r?.error) {
        setError(r.error)
        setPending(null)
      }
    } catch {
      setError('Could not start the report — check your connection and try again.')
      setPending(null)
    }
  }

  function choose(option: Option) {
    if (isB2B(option.brand)) return start(option)
    setOpen(option.key)
    setPrice(String(option.price))
    setPayment('cash')
    setError(null)
  }

  return (
    <div className="space-y-4">
      <p className="text-[13.5px] leading-relaxed text-text-secondary">
        Booked customers start their report from <span className="font-semibold text-text-primary">My Jobs</span> — package, price and payment come with the job. Use this page for walk-ins.
      </p>
      {error && (
        <p className="rounded-card border border-fail/30 bg-fail-muted px-4 py-3 text-[13px] font-medium text-fail" role="alert">
          {error}
        </p>
      )}
      <div className="grid gap-4 pt-1 sm:grid-cols-2 xl:grid-cols-4">
        {REPORT_OPTIONS.map((pkg) => {
          const asking = open === pkg.key
          return (
            <div
              key={pkg.key}
              className={cn('relative flex flex-col rounded-card-lg border bg-card p-5 transition-colors', asking ? 'border-accent' : pkg.popular ? 'border-accent/50' : 'border-border')}
            >
              {pkg.popular && (
                <span className="absolute -top-3 left-5 inline-flex items-center gap-1 rounded-full bg-accent px-2.5 py-1 text-xs font-bold text-black">
                  <Star size={12} fill="currentColor" /> Most Popular
                </span>
              )}

              <div className="flex items-baseline justify-between gap-3">
                <h3 className="text-xl font-semibold tracking-tight text-text-primary">{pkg.name}</h3>
                <p className="whitespace-nowrap text-right">
                  <span className="text-[13px] font-medium text-text-secondary">AED</span>{' '}
                  <span className="text-[26px] font-semibold leading-none tracking-tight tabular-nums text-text-primary">{pkg.price}</span>
                </p>
              </div>
              <p className="mt-0.5 text-sm font-medium text-text-secondary">{pkg.pointLabel}</p>

              {asking ? (
                <div className="mt-4 flex flex-1 flex-col">
                  <p className="text-[13px] font-semibold text-text-primary">How did the customer pay?</p>
                  <div className="mt-2 grid gap-1.5" role="radiogroup" aria-label="Payment">
                    {WALK_IN_PAYMENTS.map((p) => {
                      const on = payment === p.value
                      return (
                        <button
                          key={p.value}
                          type="button"
                          role="radio"
                          aria-checked={on}
                          onClick={() => setPayment(p.value)}
                          className={cn(
                            'min-h-[48px] rounded-[10px] border px-3 py-2 text-left transition-colors',
                            on ? 'border-accent bg-accent/10' : 'border-border hover:bg-subtle',
                          )}
                        >
                          <span className="block text-[13px] font-semibold text-text-primary">{p.label}</span>
                          <span className="block text-[11.5px] text-text-secondary">{p.hint}</span>
                        </button>
                      )
                    })}
                  </div>
                  {payment !== 'none' && (
                    <label className="mt-3 block">
                      <span className="text-[12px] font-medium text-text-secondary">Price charged</span>
                      <span className="mt-1 flex h-11 items-center gap-2 rounded-[10px] border border-border bg-card px-3 focus-within:border-accent">
                        <span className="text-[12px] text-text-secondary">AED</span>
                        <input
                          value={price}
                          onChange={(e) => setPrice(amountChars(e.target.value))}
                          inputMode="numeric"
                          aria-label="Price charged (AED)"
                          className="w-full bg-transparent text-[15px] font-semibold text-text-primary focus:outline-none"
                        />
                      </span>
                      {price.trim() !== '' && !Number.isFinite(wholeAed(price)) && <span className="mt-1 block text-[11.5px] text-text-secondary">{WHOLE_AED_HINT}</span>}
                    </label>
                  )}
                  <div className="mt-auto flex gap-2 pt-4">
                    <button type="button" onClick={() => setOpen(null)} disabled={pending !== null} className="btn-secondary flex-1">
                      Back
                    </button>
                    <button type="button" onClick={() => start(pkg)} disabled={pending !== null || (payment !== 'none' && !(wholeAed(price) > 0))} className="btn-primary flex-1">
                      {pending === pkg.key ? <Spinner /> : 'Start report'}
                    </button>
                  </div>
                </div>
              ) : (
                <>
                  <p className="mt-2 text-sm text-text-secondary">{pkg.description}</p>
                  <ul className="mt-4 flex-1 space-y-1 border-t border-border pt-4">
                    {pkg.features.map((f) => {
                      const heading = f.endsWith('plus:')
                      return (
                        <li key={f} className={cn('flex items-start gap-2 text-[13.5px] leading-snug', heading ? 'font-semibold text-text-primary' : 'text-text-secondary')}>
                          {!heading && <Check size={14} className="mt-0.5 shrink-0 text-text-secondary" />}
                          <span>{f}</span>
                        </li>
                      )
                    })}
                  </ul>
                  {/* One line in the 4-up row: "Start Cash & Cars report" wrapped at the default padding and sat out of line with the others. */}
                  <button onClick={() => choose(pkg)} disabled={pending !== null} className={cn('mt-5 w-full whitespace-nowrap !px-3', pkg.popular ? 'btn-primary' : 'btn-secondary')}>
                    {pending === pkg.key ? <Spinner /> : pkg.ctaLabel}
                  </button>
                </>
              )}
            </div>
          )
        })}
      </div>
    </div>
  )
}
