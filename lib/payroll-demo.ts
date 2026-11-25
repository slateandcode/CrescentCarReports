import { DEMO_INSPECTORS, demoState as operatingDemo } from './operating-costs-demo'
import { demoListReports } from './demo'
import { HISTORY_PLAN, historyFirstMonth, historyJobs, historyMonth, historyStore } from './history-demo'
import type { PayAdjustmentRow, PayPaymentRow, PayReportRow, PaySettingRow } from './payroll'

/**
 * Preview-mode (IS_DEMO) payroll data for the demo team (Khalid, Fahad,
 * Abdullah), following the job history's story (lib/history-demo.ts): Khalid
 * from the first month (a raise when the team grows), Fahad from the month he
 * joined, Abdullah as a trainee from the jump. Every month before last is paid,
 * last month is part-paid (Abdullah only) and the current month is open.
 *
 * Cars come from the demo report store — the same completed reports Home, P&L
 * and Reports count — plus Abdullah's ride-along reports on the history cars
 * he shadowed (kept out of the report store so they don't add to the Reports
 * list). Fuel (Alaan) and cars still come from Operating costs' demo. Held on
 * globalThis so server actions can mutate it during a dev session; resets on
 * server restart.
 */

interface PayrollDemoState {
  settings: PaySettingRow[]
  adjustments: PayAdjustmentRow[]
  payments: PayPaymentRow[]
}

/** The inspector the `?as=inspector` preview of My salary shows. */
export const DEMO_PAYROLL_INSPECTOR = 'demo-k'

const dubaiToday = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Dubai' }).format(new Date())
const shift = (ym: string, n: number) => {
  const i = Number(ym.slice(0, 4)) * 12 + Number(ym.slice(5, 7)) - 1 + n
  return `${Math.floor(i / 12)}-${String((i % 12) + 1).padStart(2, '0')}`
}

function seed(): PayrollDemoState {
  const thisMonth = dubaiToday().slice(0, 7)
  const first = historyFirstMonth()
  const fahad = historyMonth(HISTORY_PLAN.fahadFrom)
  const jump = historyMonth(HISTORY_PLAN.jumpFrom)
  const lastMonth = shift(thisMonth, -1)
  const at = (ym: string) => `${ym}-01T09:00:00.000Z`
  const row = (inspector_id: string, ym: string, base: number, rate: number, pay_role: PaySettingRow['pay_role'] = 'inspector'): PaySettingRow => ({
    inspector_id,
    effective_from: `${ym}-01`,
    base_salary_aed: base,
    commission_rate_aed: rate,
    pay_role,
    updated_at: at(ym),
  })

  const settings: PaySettingRow[] = [
    row('demo-k', first, 2500, 25),
    // Admin of a growing team from the jump.
    row('demo-k', jump, 3000, 25),
    row('demo-f', fahad, 2500, 20),
    row('demo-a', jump, 2500, 0, 'trainee'),
  ]

  const adjustments: PayAdjustmentRow[] = [
    { inspector_id: 'demo-k', month: `${lastMonth}-01`, bonus_aed: 200, deduction_aed: 0, reason: 'Target hit' },
    { inspector_id: 'demo-f', month: `${shift(lastMonth, -1)}-01`, bonus_aed: 0, deduction_aed: 150, reason: 'Late report' },
  ]

  // Paid on the 1st of the following month (the amount is filled in on first read) — only months they were on payroll.
  const startOf = new Map(DEMO_INSPECTORS.map((p) => [p.id, settings.filter((x) => x.inspector_id === p.id).map((x) => x.effective_from.slice(0, 7)).sort()[0]]))
  const payments: PayPaymentRow[] = []
  for (let ym = first; ym < lastMonth; ym = shift(ym, 1)) {
    for (const p of DEMO_INSPECTORS) {
      const from = startOf.get(p.id)
      if (!from || from > ym) continue
      payments.push({ inspector_id: p.id, month: `${ym}-01`, net_paid_aed: null, paid_at: `${shift(ym, 1)}-01T10:00:00.000Z`, paid_by: 'demo-inspector' })
    }
  }
  payments.push({ inspector_id: 'demo-a', month: `${lastMonth}-01`, net_paid_aed: null, paid_at: `${thisMonth}-01T10:00:00.000Z`, paid_by: 'demo-inspector' })

  return { settings, adjustments, payments }
}

export function payrollDemoState(): PayrollDemoState {
  return historyStore('__crescentPayrollDemoV516', seed)
}

// ── Reports ─────────────────────────────────────────────────────────────────

/** Completed demo reports in [start, end), plus Abdullah's ride-along reports on the history cars he shadowed. */
export function payrollDemoReports(start: string, end: string): PayReportRow[] {
  const inRange = (d: string | null): d is string => !!d && d >= start && d < end
  const own: PayReportRow[] = demoListReports()
    .filter((r) => r.status === 'completed' && inRange(r.inspection_date))
    .map((r) => ({
      id: r.id,
      inspector_id: r.inspector_id,
      vin: r.vin,
      plate_number: r.plate_number,
      inspection_date: r.inspection_date!,
      completed_at: r.completed_at,
      vehicle_year: r.vehicle_year ? Number(r.vehicle_year) : null,
      vehicle_make: r.vehicle_make,
      vehicle_model: r.vehicle_model,
      customer_name: r.customer_name,
      package_type: r.package_type,
      report_brand: r.report_brand,
      inspection_location: r.inspection_location,
    }))
  const shadows: PayReportRow[] = historyJobs()
    .filter((j) => j.shadow && inRange(j.date))
    .map((j) => ({
      id: `${j.reportId}-trainee`,
      inspector_id: 'demo-a',
      vin: j.vin,
      plate_number: j.plate,
      inspection_date: j.date,
      completed_at: new Date(new Date(`${j.date}T${j.slot}:00+04:00`).getTime() + 130 * 60_000).toISOString(),
      vehicle_year: Number(j.car[0]),
      vehicle_make: j.car[1],
      vehicle_model: j.car[2],
      customer_name: j.customer,
      package_type: j.pkg,
      report_brand: 'crescent',
      inspection_location: `${j.area}, ${j.emirate}`,
    }))
  return [...own, ...shadows]
}

export function payrollDemoPeople() {
  return DEMO_INSPECTORS.map((p) => ({ id: p.id, full_name: p.full_name, role: 'inspector', status: 'active', is_manager: p.id === 'demo-k' }))
}

/** Alaan petrol per inspector per month (Operating costs' demo entries). */
export function payrollDemoFuel(fromMonth: string, toMonth: string) {
  return operatingDemo().spend.filter((s) => s.month >= fromMonth && s.month <= toMonth)
}

/** Each inspector's car (Operating costs' demo car settings). */
export function payrollDemoCars() {
  return operatingDemo().cars
}
