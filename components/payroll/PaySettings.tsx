'use client'

import { useRef, useState, useTransition } from 'react'
import { Check } from 'lucide-react'
import { cn } from '@/lib/utils'
import type { PayLine, PayRole } from '@/lib/payroll'
import { savePayAdjustment, savePaySettings } from '@/app/(app)/payroll/actions'
import { Segmented } from '@/components/marketing/Segmented'

type Status = { state: 'idle' | 'saving' | 'saved' } | { state: 'error'; message: string }

const OFFLINE = 'Could not reach the server. Check your connection and try again.'
const LABEL ='mb-1.5 block text-[10.5px] font-semibold uppercase tracking-[0.06em] text-text-secondary'
const BOX =
  'flex h-11 items-center gap-2 rounded-xl border border-border bg-card px-3.5 transition-colors focus-within:border-chart-1 has-[:disabled]:bg-subtle has-[:disabled]:opacity-70'
const INPUT = 'h-full min-w-0 flex-1 bg-transparent text-[14px] font-semibold text-text-primary tabular-nums outline-none placeholder:font-normal placeholder:text-text-muted'

const clean = (s: string) => {
  const n = Number(s.replace(/[^\d.]/g, '') || '0')
  return Number.isFinite(n) ? n : 0
}
/** Digits and at most one decimal point. */
const digits = (v: string) => v.replace(/[^\d.]/g, '').replace(/(\..*)\./g, '$1')
const str = (n: number) => (n ? String(n) : '')

function SaveState({ status }: { status: Status }) {
  if (status.state === 'idle') return null
  if (status.state === 'error') return <span className="text-[11.5px] font-medium text-fail">{status.message}</span>
  return (
    <span className="inline-flex items-center gap-1 text-[11.5px] font-medium text-text-muted">
      {status.state === 'saving' ? (
        'Saving…'
      ) : (
        <>
          <Check size={12} strokeWidth={2.75} className="text-chart-positive" /> Saved
        </>
      )}
    </span>
  )
}

function AedField({ id, label, value, onChange, onCommit, disabled }: { id: string; label: string; value: string; onChange: (v: string) => void; onCommit: () => void; disabled?: boolean }) {
  return (
    <div className="min-w-0">
      <label htmlFor={id} className={LABEL}>
        {label}
      </label>
      <div className={BOX}>
        <span className="text-[13px] text-text-secondary">AED</span>
        <input
          id={id}
          inputMode="decimal"
          value={value}
          disabled={disabled}
          placeholder="0"
          onChange={(e) => onChange(digits(e.target.value))}
          onBlur={onCommit}
          onKeyDown={(e) => e.key === 'Enter' && e.currentTarget.blur()}
          className={INPUT}
        />
      </div>
    </div>
  )
}

/**
 * Admin-only "Pay settings" card (Figma 122:205), full width: pay from the
 * viewed month on beside this month's bonus / deduction. Saves on blur (or Enter):
 * salary / rate / role as the row effective from the viewed month, and the
 * month's bonus / deduction / reason. Keyed by person + month by the page, so
 * it re-seeds from the server when either changes.
 */
export function PaySettings({ line, month, monthShort }: { line: PayLine; month: string; monthShort: string }) {
  const [salary, setSalary] = useState(str(line.baseSalary))
  const [rate, setRate] = useState(str(line.payRole === 'trainee' ? 0 : line.rate))
  const [role, setRole] = useState<PayRole>(line.payRole)
  const [bonus, setBonus] = useState(str(line.bonus))
  const [deduction, setDeduction] = useState(str(line.deduction))
  const [reason, setReason] = useState(line.reason ?? '')
  const [payStatus, setPayStatus] = useState<Status>({ state: 'idle' })
  const [adjStatus, setAdjStatus] = useState<Status>({ state: 'idle' })
  const [, start] = useTransition()

  // What the server last confirmed, so an unchanged blur doesn't save.
  // Someone without pay settings yet starts at "0|0|inspector", so tabbing through empty fields saves nothing.
  const savedPay = useRef(`${line.baseSalary}|${line.payRole === 'trainee' ? 0 : line.rate}|${line.payRole}`)
  const savedAdj = useRef(`${line.bonus}|${line.deduction}|${(line.reason ?? '').trim()}`)

  const commitPay = (nextRole: PayRole = role) => {
    const r = nextRole === 'trainee' ? 0 : clean(rate)
    const key = `${clean(salary)}|${r}|${nextRole}`
    if (key === savedPay.current) return
    setPayStatus({ state: 'saving' })
    start(async () => {
      const res = await savePaySettings({ staffId: line.id, month, baseSalary: clean(salary), rate: r, payRole: nextRole }).catch(() => ({ ok: false as const, error: OFFLINE }))
      if (res.ok) savedPay.current = key
      setPayStatus(res.ok ? { state: 'saved' } : { state: 'error', message: res.error ?? 'Could not save.' })
    })
  }

  const commitAdj = () => {
    const key = `${clean(bonus)}|${clean(deduction)}|${reason.trim()}`
    if (key === savedAdj.current) return
    setAdjStatus({ state: 'saving' })
    start(async () => {
      const res = await savePayAdjustment({ staffId: line.id, month, bonus: clean(bonus), deduction: clean(deduction), reason }).catch(() => ({ ok: false as const, error: OFFLINE }))
      if (res.ok) savedAdj.current = key
      setAdjStatus(res.ok ? { state: 'saved' } : { state: 'error', message: res.error ?? 'Could not save.' })
    })
  }

  const trainee = role === 'trainee'
  return (
    <section className="rounded-card-lg border border-border bg-card p-5 sm:p-[22px]">
      <div className="grid gap-5 lg:grid-cols-2 lg:gap-0">
        <div className="lg:pr-[22px]">
          <div className="mb-4 flex items-start justify-between gap-3">
            <div>
              <h2 className="text-base font-semibold leading-tight text-text-primary">Pay settings</h2>
              <p className="mt-1 text-[12.5px] leading-tight text-text-secondary">From {monthShort} on · only you see this</p>
            </div>
            <SaveState status={payStatus} />
          </div>
          <div className="space-y-4">
            <div>
              <span className={LABEL}>Pay role</span>
              <Segmented<PayRole>
                label="Pay role"
                value={role}
                options={[
                  { value: 'inspector', label: 'Inspector' },
                  { value: 'trainee', label: 'Trainee' },
                ]}
                onChange={(v) => {
                  setRole(v)
                  commitPay(v)
                }}
              />
            </div>
            <div className="grid gap-3 sm:grid-cols-2">
              <AedField id="pay-salary" label="Monthly salary" value={salary} onChange={setSalary} onCommit={() => commitPay()} />
              <AedField id="pay-rate" label="Commission per eligible car" value={trainee ? '' : rate} onChange={setRate} onCommit={() => commitPay()} disabled={trainee} />
            </div>
            <p className="text-[11.5px] text-text-secondary">
              {trainee ? 'Trainees never earn commission — their reports are shadow reports.' : 'Past months keep their rate.'}
            </p>
          </div>
        </div>

        <div className="border-t border-border pt-5 lg:border-l lg:border-t-0 lg:pl-[22px] lg:pt-0">
          <div className="mb-4 flex items-start justify-between gap-3">
            <div>
              <h3 className="text-base font-semibold leading-tight text-text-primary">This month only</h3>
              <p className="mt-1 text-[12.5px] leading-tight text-text-secondary">{monthShort} bonus and deduction</p>
            </div>
            <SaveState status={adjStatus} />
          </div>
          <div className="space-y-4">
            <div className="grid grid-cols-2 gap-3">
              <AedField id="pay-bonus" label="Bonus" value={bonus} onChange={setBonus} onCommit={commitAdj} />
              <AedField id="pay-deduction" label="Deduction" value={deduction} onChange={setDeduction} onCommit={commitAdj} />
            </div>
            <div>
              <label htmlFor="pay-reason" className={LABEL}>
                Reason (shows on the payslip)
              </label>
              <div className={BOX}>
                <input
                  id="pay-reason"
                  value={reason}
                  maxLength={200}
                  placeholder={`e.g. ${monthShort} target hit`}
                  onChange={(e) => setReason(e.target.value)}
                  onBlur={commitAdj}
                  onKeyDown={(e) => e.key === 'Enter' && e.currentTarget.blur()}
                  className={cn(INPUT, 'font-medium')}
                />
              </div>
            </div>
          </div>
        </div>
      </div>
    </section>
  )
}
