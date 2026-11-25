'use client'

import { createContext, useContext, useEffect, useId, useRef, useState, useTransition } from 'react'
import { AlertCircle, Check, Loader2 } from 'lucide-react'
import { cn } from '@/lib/utils'
import type { PayLine } from '@/lib/payroll'
import { savePayAdjustment, savePaySettings, type PayrollResult } from '@/app/(app)/payroll/actions'

/**
 * The All-staff table's inline pay inputs (client v456 renderPayroll): base
 * salary and rate per car save through savePaySettings (from the viewed month
 * on), bonus and deductions through savePayAdjustment (that month only) — the
 * same actions as the person view's Pay settings card. Each input saves on blur
 * or Enter and shows its own saving / saved / error state.
 *
 * Salary and rate go to the server together, as do bonus and deduction, so a
 * row's inputs share one store (PayRowEditor) holding what was last typed and
 * what the server last confirmed.
 */

type Field = 'salary' | 'rate' | 'bonus' | 'deduction'
type Status = { state: 'idle' | 'saving' | 'saved' } | { state: 'error'; message: string }

const OFFLINE = 'Could not reach the server. Check your connection and try again.'
const MAX_AED = 1_000_000
const PAY: Field[] = ['salary', 'rate']
const ADJ: Field[] = ['bonus', 'deduction']
const round2 = (n: number) => Math.round(n * 100) / 100
/** Digits and at most one decimal point. */
const digits = (v: string) => v.replace(/[^\d.]/g, '').replace(/(\..*)\./g, '$1')

/** One row's pay, shared by its inputs. Plain closure state: nothing here renders. */
function createRow(line: PayLine, month: string) {
  const trainee = line.payRole === 'trainee'
  const values: Record<Field, number> = { salary: line.baseSalary, rate: trainee ? 0 : line.rate, bonus: line.bonus, deduction: line.deduction }
  const reason = line.reason ?? ''
  const payKey = () => `${values.salary}|${trainee ? 0 : values.rate}|${line.payRole}`
  const adjKey = () => `${values.bonus}|${values.deduction}|${reason.trim()}`
  // What the server last confirmed, per action — an unchanged blur saves nothing.
  const saved = { pay: payKey(), adj: adjKey() }
  const onSaved: Partial<Record<Field, () => void>> = {}

  return {
    /**
     * Records `field`'s new value. Returns the save to run — resolving to the
     * action's result, the row's store updated on success — or null when the
     * row already matches what's saved.
     */
    stage(field: Field, n: number): (() => Promise<PayrollResult>) | null {
      values[field] = round2(n)
      const pay = PAY.includes(field)
      const key = pay ? payKey() : adjKey()
      if (key === (pay ? saved.pay : saved.adj)) return null
      const v = { ...values }
      return async () => {
        const res = await (pay
          ? savePaySettings({ staffId: line.id, month, baseSalary: v.salary, rate: v.rate, payRole: line.payRole })
          : savePayAdjustment({ staffId: line.id, month, bonus: v.bonus, deduction: v.deduction, reason })
        ).catch(() => ({ ok: false, error: OFFLINE }))
        if (res.ok) {
          if (pay) saved.pay = key
          else saved.adj = key
          // A sibling that failed earlier went through with this save.
          for (const f of pay ? PAY : ADJ) if (f !== field) onSaved[f]?.()
        }
        return res
      }
    },
    /** `fn` runs when a sibling's save carried this field's value through. */
    listen(field: Field, fn: () => void) {
      onSaved[field] = fn
      return () => {
        if (onSaved[field] === fn) delete onSaved[field]
      }
    },
  }
}

type Row = ReturnType<typeof createRow>
const RowCtx = createContext<Row | null>(null)

/** Wraps one table row (renders no DOM). Key it by person + month so it re-seeds when either changes. */
export function PayRowEditor({ line, month, children }: { line: PayLine; month: string; children: React.ReactNode }) {
  const [row] = useState(() => createRow(line, month))
  return <RowCtx.Provider value={row}>{children}</RowCtx.Provider>
}

/**
 * One editable AED cell. `initial` is the server's figure; blank means 0.
 * `className` sets the box width (default 108px); `prefix={false}` drops the
 * "AED" inside it where the column already says so (the All-staff table).
 */
export function PayInput({
  field,
  initial,
  label,
  placeholder = '0',
  className,
  prefix = true,
}: {
  field: Field
  initial: number
  label: string
  placeholder?: string
  className?: string
  prefix?: boolean
}) {
  const row = useContext(RowCtx)
  const [value, setValue] = useState(initial ? String(initial) : '')
  const [status, setStatus] = useState<Status>({ state: 'idle' })
  const [, start] = useTransition()
  const errId = useId()
  const fade = useRef<ReturnType<typeof setTimeout> | null>(null)

  useEffect(() => row?.listen(field, () => setStatus((s) => (s.state === 'error' ? { state: 'saved' } : s))), [row, field])
  useEffect(
    () => () => {
      if (fade.current) clearTimeout(fade.current)
    },
    [],
  )

  const commit = () => {
    if (!row) return
    const n = value.trim() === '' ? 0 : Number(value)
    if (!Number.isFinite(n) || n < 0 || n > MAX_AED) {
      setStatus({ state: 'error', message: 'Enter an amount in AED (up to 1,000,000).' })
      return
    }
    const save = row.stage(field, n)
    if (!save) {
      // Back to what's saved (e.g. an invalid entry corrected): nothing to send.
      if (status.state === 'error') setStatus({ state: 'idle' })
      return
    }
    if (fade.current) clearTimeout(fade.current)
    setStatus({ state: 'saving' })
    start(async () => {
      const res = await save()
      if (!res.ok) {
        setStatus({ state: 'error', message: res.error ?? 'Could not save.' })
        return
      }
      setStatus({ state: 'saved' })
      fade.current = setTimeout(() => setStatus((s) => (s.state === 'saved' ? { state: 'idle' } : s)), 2500)
    })
  }

  const error = status.state === 'error'
  return (
    <span className="relative inline-flex flex-col items-end">
      <span
        className={cn(
          'flex h-9 items-center gap-1 rounded-input border bg-card pl-2 pr-1.5 transition-colors focus-within:border-chart-1',
          className ?? 'w-[108px]',
          error ? 'border-fail' : 'border-border',
        )}
      >
        {prefix && (
          <span aria-hidden className="text-[10.5px] font-semibold text-text-muted">
            AED
          </span>
        )}
        <input
          value={value}
          inputMode="decimal"
          enterKeyHint="done"
          aria-label={label}
          aria-invalid={error || undefined}
          aria-describedby={error ? errId : undefined}
          placeholder={placeholder}
          onChange={(e) => {
            setValue(digits(e.target.value))
            if (status.state === 'saved') setStatus({ state: 'idle' })
          }}
          onBlur={commit}
          onKeyDown={(e) => {
            if (e.key === 'Enter') {
              e.preventDefault()
              e.currentTarget.blur()
            }
          }}
          className="h-full w-full min-w-0 bg-transparent text-right text-[13px] font-semibold text-text-primary tabular-nums outline-none placeholder:font-normal placeholder:text-text-muted"
        />
        <span className="flex w-3 shrink-0 justify-center" aria-live="polite">
          {status.state === 'saving' ? (
            <Loader2 size={12} className="animate-spin text-text-muted" aria-label="Saving" />
          ) : status.state === 'saved' ? (
            <Check size={12} strokeWidth={3} className="text-chart-positive" aria-label="Saved" />
          ) : error ? (
            <AlertCircle size={12} strokeWidth={2.5} className="text-fail" aria-hidden />
          ) : null}
        </span>
      </span>
      {error && (
        <span id={errId} role="alert" className="mt-1 w-[140px] whitespace-normal text-right text-[11px] font-medium leading-tight text-fail">
          Not saved — {status.message}
        </span>
      )}
    </span>
  )
}
