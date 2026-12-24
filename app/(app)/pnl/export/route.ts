import type { NextRequest } from 'next/server'
import { getSessionUser } from '@/lib/auth'
import { parsePeriod } from '@/lib/overview'
import { getFirstPnlMonth, getPnlMonthly } from '@/lib/pnl'
import { getMarketingOverview } from '@/lib/marketing'

export const dynamic = 'force-dynamic'

/**
 * GET /pnl/export?period=month|quarter|year|all&m=YYYY-MM — the P&L month by
 * month for the SELECTED period as CSV (CEO only), parsed exactly like the page
 * (lib/overview.ts parsePeriod), so a quarter exports its three months and All
 * time every month from the first data year to now. The legacy `?year=YYYY`
 * still works (as that year). Future months are left out; unknown figures
 * (payroll before it was set up) are empty cells, never 0. Payroll includes
 * fuel is the route allowance (travel legs, or 90 km per job
 * where none were recorded). The last column is Marketing's blended paid CAC
 * for the month (client mockup exportCSV 'cac'; the same figure the P&L page
 * shows), empty without ad spend. The total row is labelled with the period.
 */
export async function GET(request: NextRequest) {
  const session = await getSessionUser()
  if (!session) return new Response('Not signed in', { status: 401 })
  if (session.access !== 'ceo') return new Response('CEO only', { status: 403 })

  const q = request.nextUrl.searchParams
  const legacyYear = q.get('year')
  const sp =
    !q.get('period') && legacyYear && /^\d{4}$/.test(legacyYear)
      ? { period: 'year', m: `${legacyYear}-12` }
      : { period: q.get('period') ?? undefined, m: q.get('m') ?? undefined }
  const first = await getFirstPnlMonth()
  const period = parsePeriod(sp, first)

  // Months inside [start, end): start/end are YYYY-MM-01, so compare as YYYY-MM.
  // All time starts at the first month with data (the picker floor).
  const fromYm = period.start?.slice(0, 7) ?? period.min
  const toYm = period.end.slice(0, 7)
  const lastYear = Number(period.max.slice(0, 4))
  const firstYear = Number(fromYm.slice(0, 4))
  const endYear = Math.min(lastYear, Number(toYm.slice(0, 4)) - (toYm.endsWith('-01') ? 1 : 0))
  const years = Array.from({ length: Math.max(0, endYear - firstYear + 1) }, (_, i) => firstYear + i)
  const months = (await Promise.all(years.map((y) => getPnlMonthly(y))))
    .flat()
    .filter((m) => !m.future && m.lines && m.month >= fromYm && m.month < toYm)
  // Blended paid CAC (ad spend ÷ paid-ad customers) per month and for the period; a failed read is an empty cell.
  const next = (ym: string) => (ym.endsWith('-12') ? `${Number(ym.slice(0, 4)) + 1}-01-01` : `${ym.slice(0, 5)}${String(Number(ym.slice(5, 7)) + 1).padStart(2, '0')}-01`)
  const cacOf = (start: string | null, end: string, year: number) =>
    getMarketingOverview({ start, end, previous: null, year })
      .then((o) => o.all.cac)
      .catch(() => null)
  const [cacs, periodCac] = await Promise.all([
    Promise.all(months.map((m) => cacOf(`${m.month}-01`, next(m.month), Number(m.month.slice(0, 4))))),
    cacOf(period.start, period.end, Number(period.anchor.slice(0, 4))),
  ])
  const cacCell = (v: number | null) => (v === null || !Number.isFinite(v) ? '' : String(Math.round(v)))
  const cell = (v: number | null | undefined) => (v === null || v === undefined ? '' : String(Math.round(v * 100) / 100))
  const pctCell = (v: number | null) => (v === null ? '' : (v * 100).toFixed(1))
  const payrollMissing = months.some((m) => m.lines!.payroll === null)

  const header = [
    'Month',
    'Cars inspected',
    'Revenue (AED)',
    'Marketing (AED)',
    'Ad spend (AED)',
    'Agency / content (AED)',
    'Payroll (AED)',
    'Payment gateway fees (AED)',
    'Fuel (AED)',
    'Vehicle & tools (AED)',
    'Overhead (AED)',
    'Operating total (AED)',
    payrollMissing ? 'Total costs excl. missing payroll (AED)' : 'Total costs (AED)',
    payrollMissing ? 'Net profit before missing payroll (AED)' : 'Net profit (AED)',
    'Margin (%)',
    'Blended paid CAC (AED)',
  ]
  const rows = months.map((m, i) => {
    const l = m.lines!
    return [
      m.month,
      cell(m.cars),
      cell(l.revenue),
      cell(l.marketing),
      cell(l.marketingAds),
      cell(l.marketingAgency),
      cell(l.payroll),
      cell(l.paymentFees),
      cell(l.fuel),
      cell(l.vehicleTools),
      cell(l.overhead),
      cell(l.operating),
      cell(l.totalCosts),
      cell(l.netProfit),
      pctCell(l.margin),
      cacCell(cacs[i]),
    ]
  })

  const total = (f: (l: NonNullable<(typeof months)[number]['lines']>) => number | null) => {
    const vals = months.map((m) => f(m.lines!))
    return vals.some((v) => v === null) ? null : vals.reduce<number>((a, v) => a + (v ?? 0), 0)
  }
  const revenue = total((l) => l.revenue) ?? 0
  const net = total((l) => l.netProfit) ?? 0
  rows.push([
    period.label,
    cell(months.reduce((a, m) => a + (m.cars ?? 0), 0)),
    cell(revenue),
    cell(total((l) => l.marketing)),
    cell(total((l) => l.marketingAds)),
    cell(total((l) => l.marketingAgency)),
    cell(total((l) => l.payroll)),
    cell(total((l) => l.paymentFees)),
    cell(total((l) => l.fuel)),
    cell(total((l) => l.vehicleTools)),
    cell(total((l) => l.overhead)),
    cell(total((l) => l.operating)),
    cell(total((l) => l.totalCosts)),
    cell(net),
    pctCell(revenue > 0 ? net / revenue : null),
    cacCell(periodCac),
  ])

  const esc = (s: string) => (/[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s)
  const slug = period.kind === 'all' ? 'all-time' : period.label.toLowerCase().replace(/\s+/g, '-')
  const csv = [header, ...rows].map((r) => r.map(esc).join(',')).join('\r\n') + '\r\n'

  return new Response(`﻿${csv}`, {
    headers: {
      'Content-Type': 'text/csv; charset=utf-8',
      'Content-Disposition': `attachment; filename="crescent-pnl-${slug}.csv"`,
      'Cache-Control': 'no-store',
    },
  })
}
