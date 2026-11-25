'use server'

import { revalidatePath } from 'next/cache'
import { createClient } from '@/lib/supabase/server'
import { IS_DEMO } from '@/lib/env'
import { getSessionUser } from '@/lib/auth'
import { dubaiToday, isYm, type PayRole, getPaySnapshot } from '@/lib/payroll'

export interface PayrollResult {
  ok: boolean
  error?: string
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const DEMO_ID = /^demo-[a-z0-9-]{1,40}$/
const MAX_AED = 1_000_000

async function requireAdminSession() {
  const session = await getSessionUser()
  // Payroll is the CEO's (v456 roles) — the manager runs the console but not pay.
  if (!session || session.access !== 'ceo') return null
  return session
}

async function demo() {
  const { payrollDemoState } = await import('@/lib/payroll-demo')
  return payrollDemoState()
}

const validId = (id: unknown): id is string => typeof id === 'string' && (UUID.test(id) || (IS_DEMO && DEMO_ID.test(id)))
const aedIn = (v: unknown) => {
  const n = Math.round(Number(v) * 100) / 100
  return Number.isFinite(n) && n >= 0 && n <= MAX_AED ? n : null
}
/** Payroll is never run for a month that hasn't started. */
const validMonth = (m: unknown): m is string => isYm(m) && m <= dubaiToday().slice(0, 7)

function revalidatePayroll() {
  revalidatePath('/payroll', 'layout')
  revalidatePath('/my-salary')
  // Payroll feeds the P&L and Home's net profit.
  revalidatePath('/pnl')
  revalidatePath('/dashboard')
}

export interface PaySettingsInput {
  staffId: string
  /** YYYY-MM the change applies from (the month being viewed). */
  month: string
  baseSalary: number
  rate: number
  payRole: PayRole
}

/**
 * Salary, rate per car and pay role. Saved as the row effective from `month`:
 * it applies from that month on, earlier months keep the row they had.
 */
export async function savePaySettings(input: PaySettingsInput): Promise<PayrollResult> {
  const session = await requireAdminSession()
  if (!session) return { ok: false, error: 'Only admins can change pay.' }
  if (!validId(input.staffId)) return { ok: false, error: 'Unknown staff member.' }
  if (!validMonth(input.month)) return { ok: false, error: 'Pick a month that has started.' }
  const base = aedIn(input.baseSalary)
  if (base === null) return { ok: false, error: 'Enter the monthly salary in AED.' }
  const payRole: PayRole = input.payRole === 'trainee' ? 'trainee' : 'inspector'
  // Trainees never earn commission, so their rate is stored as 0.
  const rate = payRole === 'trainee' ? 0 : aedIn(input.rate)
  if (rate === null) return { ok: false, error: 'Enter the commission per car in AED.' }
  const row = {
    inspector_id: input.staffId,
    effective_from: `${input.month}-01`,
    base_salary_aed: base,
    commission_rate_aed: rate,
    pay_role: payRole,
  }

  if (IS_DEMO) {
    const s = await demo()
    s.settings = [...s.settings.filter((x) => !(x.inspector_id === row.inspector_id && x.effective_from === row.effective_from)), { ...row, updated_at: new Date().toISOString() }]
    revalidatePayroll()
    return { ok: true }
  }

  const supabase = await createClient()
  const { error } = await supabase.from('payroll_settings').upsert({ ...row, updated_by: session.id }, { onConflict: 'inspector_id,effective_from' })
  if (error) return { ok: false, error: error.message?.includes('PAID_MONTH') ? 'A month from then on is already paid — undo that payment first.' : 'Could not save the pay settings. Try again.' }
  revalidatePayroll()
  return { ok: true }
}

export interface PayAdjustmentInput {
  staffId: string
  month: string
  bonus: number
  deduction: number
  reason: string
}

/** This month only: bonus, deduction and the reason printed on the payslip. */
export async function savePayAdjustment(input: PayAdjustmentInput): Promise<PayrollResult> {
  const session = await requireAdminSession()
  if (!session) return { ok: false, error: 'Only admins can change pay.' }
  if (!validId(input.staffId)) return { ok: false, error: 'Unknown staff member.' }
  if (!validMonth(input.month)) return { ok: false, error: 'Pick a month that has started.' }
  const bonus = aedIn(input.bonus)
  const deduction = aedIn(input.deduction)
  if (bonus === null) return { ok: false, error: 'Enter the bonus in AED.' }
  if (deduction === null) return { ok: false, error: 'Enter the deduction in AED.' }
  const reason = typeof input.reason === 'string' ? input.reason.trim().slice(0, 200) || null : null
  const row = { inspector_id: input.staffId, month: `${input.month}-01`, bonus_aed: bonus, deduction_aed: deduction, reason }

  if (IS_DEMO) {
    const s = await demo()
    s.adjustments = [...s.adjustments.filter((a) => !(a.inspector_id === row.inspector_id && a.month === row.month)), row]
    revalidatePayroll()
    return { ok: true }
  }

  const supabase = await createClient()
  const { error } = await supabase.from('payroll_adjustments').upsert({ ...row, updated_by: session.id }, { onConflict: 'inspector_id,month' })
  if (error) return { ok: false, error: error.message?.includes('PAID_MONTH') ? 'This month is already paid — undo the payment first.' : 'Could not save the bonus / deduction. Try again.' }
  revalidatePayroll()
  return { ok: true }
}

/** Records the month's net payable as paid. The amount is worked out server-side. */
export async function markPayrollPaid(input: { staffId: string; month: string }): Promise<PayrollResult> {
  const session = await requireAdminSession()
  if (!session) return { ok: false, error: 'Only admins can mark pay as paid.' }
  if (!validId(input.staffId)) return { ok: false, error: 'Unknown staff member.' }
  if (!validMonth(input.month)) return { ok: false, error: 'Pick a month that has started.' }
  const pay = await getPaySnapshot(input.staffId, input.month)
  if (pay === null) return { ok: false, error: 'This person isn’t on payroll that month.' }
  const net = pay.net
  const row = { inspector_id: input.staffId, month: `${input.month}-01`, net_paid_aed: net, paid_at: new Date().toISOString(), paid_by: session.id }

  if (IS_DEMO) {
    const s = await demo()
    if (s.payments.some((p) => p.inspector_id === row.inspector_id && p.month === row.month)) {
      // Already paid (a second tab, or a retry after a lost reply): the goal is met — show it.
      revalidatePayroll()
      return { ok: true }
    }
    s.payments.push({ ...row, snapshot: pay.snapshot })
    revalidatePayroll()
    return { ok: true }
  }

  const supabase = await createClient()
  // The payslip as paid (048): a later report, leg or rate change can't move a paid month.
  let { error } = await supabase.from('payroll_payments').insert({ ...row, snapshot: pay.snapshot })
  if (error && (error.code === 'PGRST204' || error.code === '42703')) ({ error } = await supabase.from('payroll_payments').insert(row)) // before 048
  if (error) {
    // Already paid (a second tab, or a retry after a lost reply): the goal is met — refresh to show it.
    if (error.code === '23505') {
      revalidatePayroll()
      return { ok: true }
    }
    return { ok: false, error: 'Could not mark it paid. Try again.' }
  }
  revalidatePayroll()
  return { ok: true }
}

/** Undo a "Mark paid" (clicked by mistake). */
export async function undoPayrollPaid(input: { staffId: string; month: string }): Promise<PayrollResult> {
  const session = await requireAdminSession()
  if (!session) return { ok: false, error: 'Only admins can change payments.' }
  if (!validId(input.staffId)) return { ok: false, error: 'Unknown staff member.' }
  if (!isYm(input.month)) return { ok: false, error: 'Unknown month.' }

  if (IS_DEMO) {
    const s = await demo()
    s.payments = s.payments.filter((p) => !(p.inspector_id === input.staffId && p.month === `${input.month}-01`))
    revalidatePayroll()
    return { ok: true }
  }

  const supabase = await createClient()
  const { error } = await supabase.from('payroll_payments').delete().eq('inspector_id', input.staffId).eq('month', `${input.month}-01`)
  if (error) return { ok: false, error: 'Could not undo the payment. Try again.' }
  revalidatePayroll()
  return { ok: true }
}
