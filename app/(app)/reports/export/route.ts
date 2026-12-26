import type { NextRequest } from 'next/server'
import { getSessionUser } from '@/lib/auth'
import { IS_DEMO } from '@/lib/env'
import { parsePeriod } from '@/lib/overview'
import { inspectorIdsByName } from '@/lib/data'
import { createClient, createServiceClient, isServiceConfigured } from '@/lib/supabase/server'
import { fetchAll, isMissingSchema } from '@/lib/supabase/fetch-all'
import { PAYMENT_METHOD_LABELS, sourceOptionOf, type Booking } from '@/lib/booking-types'
import type { InspectionReport, ReportStatus } from '@/lib/report-types'
import { B2B_ACCOUNTS, B2B_IDS, isB2B } from '@/lib/b2b-accounts'

export const dynamic = 'force-dynamic'

/**
 * GET /reports/export — the Reports list as CSV (client mockup v456 "Export":
 * report, date, customer, vehicle, inspector, package, price, payment,
 * new / returning, source, B2B account).
 *
 * Same scope and filters as the list it's exported from: everyone gets only
 * the reports they may see (inspectors and trainees their own, the CEO and
 * manager everyone's — RLS, and the same rule in preview), within the period
 * (?period=&m=), tile (?role=customer|trainee), status, package and search.
 * Unlike the list it isn't capped at 200 rows. Money comes from the job behind
 * each report (D1); a trainee's training report carries none ("Training").
 * "Returning" = the customer (same phone) had a completed inspection on an
 * earlier day.
 */

type Row = Pick<
  InspectionReport,
  | 'id'
  | 'report_reference'
  | 'status'
  | 'package_type'
  | 'report_brand'
  | 'customer_name'
  | 'customer_phone'
  | 'vehicle_make'
  | 'vehicle_model'
  | 'vehicle_year'
  | 'inspector_id'
  | 'inspection_date'
  | 'created_at'
  | 'report_role'
>
type Job = Pick<Booking, 'id' | 'report_id' | 'total_price' | 'payment_method' | 'paid_at' | 'cash_collected_at' | 'customer_source' | 'amount_paid'> &
  Partial<Pick<Booking, 'deposit_aed' | 'balance_paid_at' | 'source_attribution' | 'source_detail'>>
type Filters = { role: 'customer' | 'trainee'; status: string; pkg: string; search: string; period: { start: string | null; end: string }; inspectorIds: string[] }

const BASE_COLS =
  'id, report_reference, status, package_type, report_brand, customer_name, customer_phone, vehicle_make, vehicle_model, vehicle_year, inspector_id, inspection_date, created_at'
/** The list's search columns (lib/data.ts getReports) — plus the inspector's name, matched by id. */
const SEARCH_COLS = ['report_reference', 'customer_name', 'customer_phone', 'vehicle_make', 'vehicle_model', 'plate_number', 'vin', 'inspection_location']
const JOB_COLS = 'id, report_id, total_price, payment_method, paid_at, cash_collected_at, customer_source, amount_paid'
const JOB_COLS_V456 = `${JOB_COLS}, deposit_aed, balance_paid_at, source_attribution, source_detail`
const PACKAGES = ['standard', 'comprehensive', 'premium', 'supercar', ...B2B_IDS]
const STATUSES = ['draft', 'completed']

const dubaiDay = (iso: string) => new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Dubai' }).format(new Date(iso))
const dubaiMidnight = (day: string) => new Date(`${day}T00:00:00+04:00`).toISOString()
const dayOf = (r: Pick<Row, 'inspection_date' | 'created_at'>) => r.inspection_date ?? dubaiDay(r.created_at)
/** One customer across "+971 50 …" / "050 …": the last 9 digits. */
const phoneKey = (p: string | null | undefined) => {
  const d = (p ?? '').replace(/\D/g, '')
  return d.length >= 7 ? d.slice(-9) : ''
}

export async function GET(request: NextRequest) {
  const session = await getSessionUser()
  if (!session) return new Response('Not signed in', { status: 401 })
  const admin = session.profile.role === 'admin'

  const sp = Object.fromEntries(request.nextUrl.searchParams.entries()) as Record<string, string | undefined>
  // The floor only clamps the picker; any month asked for is honoured.
  const period = parsePeriod(sp, '1970-01')
  const filters: Filters = {
    role: sp.role === 'trainee' ? 'trainee' : 'customer',
    status: STATUSES.includes(sp.status ?? '') ? sp.status! : 'all',
    pkg: PACKAGES.includes(sp.pkg ?? '') ? sp.pkg! : 'all',
    search: (sp.search ?? '').trim().slice(0, 100),
    period: { start: period.start, end: period.end },
    inspectorIds: [],
  }
  if (filters.search) filters.inspectorIds = await inspectorIdsByName(filters.search)

  const rows = IS_DEMO ? await demoRows(session.id, admin, filters) : await liveRows(filters)
  const [jobs, names, firstDay] = await Promise.all([jobsFor(rows), namesFor(rows), firstInspectionDays()])

  const pkgLabel = (r: Row) =>
    r.report_brand === 'alpha' ? 'Alpha' : r.report_brand === 'cashandcars' ? 'Cash & Cars' : r.package_type === 'supercar' ? 'Supercar' : r.package_type === 'premium' ? 'Premium' : r.package_type === 'comprehensive' ? 'Comprehensive' : 'Standard'
  const money = (n: number) => String(Math.round(n * 100) / 100)

  const header = ['Report', 'Status', 'Date', 'Customer', 'Vehicle', 'Inspector', 'Package', 'Price (AED)', 'Payment', 'New / returning', 'Source', 'B2B account', 'Booking']
  const body = [...rows]
    .sort((a, b) => dayOf(b).localeCompare(dayOf(a)) || (b.report_reference ?? '').localeCompare(a.report_reference ?? ''))
    .map((r) => {
      const training = r.report_role === 'training'
      const job = training ? null : (jobs.get(r.id) ?? null)
      // B2B work: an Alpha / Cash & Cars report, or an Alpha-sourced job.
      const account = isB2B(r.report_brand) ? B2B_ACCOUNTS[r.report_brand] : isB2B(job?.customer_source) ? B2B_ACCOUNTS[job.customer_source] : null
      const alpha = account !== null
      const key = firstDay ? phoneKey(r.customer_phone) : ''
      const first = key ? firstDay?.get(key) : undefined
      const day = dayOf(r)
      const opt = job ? sourceOptionOf({ customer_source: job.customer_source ?? null, source_attribution: job.source_attribution ?? null }) : null
      return [
        r.report_reference ?? '',
        (r.status as ReportStatus) === 'completed' ? 'Completed' : 'Draft',
        day,
        r.customer_name ?? '',
        [r.vehicle_year, r.vehicle_make, r.vehicle_model].filter(Boolean).join(' '),
        r.inspector_id ? (names.get(r.inspector_id) ?? '') : '',
        pkgLabel(r),
        training || !job ? '' : money(job.amount_paid != null && job.amount_paid > 0 ? job.amount_paid / 100 : Number(job.total_price ?? 0)),
        training ? 'Training' : job ? paymentText(job) : '',
        training || alpha || !key ? '' : first && first < day ? 'Returning' : 'New',
        training ? '' : account ? `${account.name} / B2B` : opt ? `${opt.label}${job?.source_detail ? ` · ${job.source_detail}` : ''}` : '',
        account ? (job?.customer_source === 'alpha' && job.source_detail ? job.source_detail : account.customerName) : '',
        job?.id ?? '',
      ]
    })

  // Quote cells with separators; prefix formula-looking text so spreadsheets don't execute it.
  const esc = (s: string) => {
    const safe = /^[=+\-@\t\r]/.test(s) && !/^-?\d+(\.\d+)?$/.test(s) ? `'${s}` : s
    return /[",\n\r]/.test(safe) ? `"${safe.replace(/"/g, '""')}"` : safe
  }
  const csv = [header, ...body].map((r) => r.map(esc).join(',')).join('\r\n') + '\r\n'
  const label = `${filters.role === 'trainee' ? 'trainee-' : ''}${period.kind === 'all' ? 'all-time' : period.label.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '')}`

  return new Response(`﻿${csv}`, {
    headers: {
      'Content-Type': 'text/csv; charset=utf-8',
      'Content-Disposition': `attachment; filename="crescent-reports-${label}-${dubaiDay(new Date().toISOString())}.csv"`,
      'Cache-Control': 'no-store',
    },
  })
}

/** "Online / card · paid", "Cash · collected", "Deposit · AED 100 paid · balance due"… */
function paymentText(j: Job): string {
  const method = j.payment_method ?? 'online'
  const label = PAYMENT_METHOD_LABELS[method] ?? method
  if (method === 'cash') return `${label} · ${j.cash_collected_at ? 'collected' : 'to collect'}`
  if (method === 'invoice') return `${label} · invoiced`
  if (method === 'deposit') {
    if (!j.paid_at) return `${label} · unpaid`
    return j.balance_paid_at ? `${label} · paid in full` : `${label} · AED ${Number(j.deposit_aed ?? 0)} paid · balance due`
  }
  return `${label} · ${j.paid_at ? 'paid' : 'unpaid'}`
}

// ── Reads ────────────────────────────────────────────────────────────────────

/** Preview: the demo store, scoped like RLS (anyone not CEO / manager sees their own). */
async function demoRows(viewerId: string, admin: boolean, f: Filters): Promise<Row[]> {
  const { demoListReports } = await import('@/lib/demo')
  const s = f.search.toLowerCase()
  return demoListReports().filter((r) => {
    if (!admin && r.inspector_id !== viewerId) return false
    if ((r.report_role === 'training') !== (f.role === 'trainee')) return false
    const d = dayOf(r)
    if (f.period.start !== null && (d < f.period.start || d >= f.period.end)) return false
    if (f.status !== 'all' && r.status !== f.status) return false
    if (isB2B(f.pkg) && r.report_brand !== f.pkg) return false
    if (f.pkg !== 'all' && !isB2B(f.pkg) && (r.package_type !== f.pkg || isB2B(r.report_brand))) return false
    if (s && !(r.inspector_id && f.inspectorIds.includes(r.inspector_id)) && ![r.report_reference, r.customer_name, r.customer_phone, r.vehicle_make, r.vehicle_model, r.plate_number, r.vin, r.inspection_location].some((v) => v?.toLowerCase().includes(s))) return false
    return true
  })
}

/** Live: the viewer's own client, so RLS scopes the rows exactly as on the list. Same filters as lib/data.ts getReports. */
async function liveRows(f: Filters): Promise<Row[]> {
  const supabase = await createClient()
  let search: string | null = null
  const term = f.search
    .replace(/[,()"\\]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/[%_]/g, (m) => '\\' + m)
  if (term) {
    const terms = SEARCH_COLS.map((c) => `${c}.ilike.%${term}%`)
    if (f.inspectorIds.length) terms.push(`inspector_id.in.(${f.inspectorIds.join(',')})`)
    search = `or(${terms.join(',')})`
  }
  // The period (inspection date, else the Dubai day it was created) AND the search, as one logic tree.
  const p = f.period
  const tree =
    p.start === null
      ? search
        ? search.replace(/^or\(|\)$/g, '')
        : null
      : [
          `and(inspection_date.gte.${p.start},inspection_date.lt.${p.end}${search ? `,${search}` : ''})`,
          `and(inspection_date.is.null,created_at.gte."${dubaiMidnight(p.start)}",created_at.lt."${dubaiMidnight(p.end)}"${search ? `,${search}` : ''})`,
        ].join(',')

  const run = (withRoles: boolean) =>
    fetchAll<Row>((from, to) => {
      let q = supabase.from('inspection_reports').select(withRoles ? `${BASE_COLS}, report_role` : BASE_COLS)
      if (withRoles) q = f.role === 'trainee' ? q.eq('report_role', 'training') : q.neq('report_role', 'training')
      if (f.status !== 'all') q = q.eq('status', f.status)
      if (isB2B(f.pkg)) q = q.eq('report_brand', f.pkg)
      else if (f.pkg !== 'all') q = q.eq('package_type', f.pkg).not('report_brand', 'in', `(${B2B_IDS.join(',')})`)
      if (tree) q = q.or(tree)
      return q.order('created_at').order('id').range(from, to) as unknown as PromiseLike<{ data: Row[] | null; error: { message: string } | null }>
    })
  let { data, error } = await run(true)
  if (error && isMissingSchema(error as { message: string; code?: string })) {
    // Before migration 037 every report is a customer report.
    if (f.role === 'trainee') return []
    ;({ data, error } = await run(false))
  }
  if (error) throw new Error(`Reports export: ${error.message}`)
  return data
}

/** The job behind each report (bookings.report_id), as the viewer may read it. */
async function jobsFor(rows: Row[]): Promise<Map<string, Job>> {
  const ids = rows.filter((r) => r.report_role !== 'training').map((r) => r.id)
  const out = new Map<string, Job>()
  if (!ids.length) return out
  if (IS_DEMO) {
    const { demoBookingsState } = await import('@/lib/bookings-demo')
    const want = new Set(ids)
    for (const b of demoBookingsState().bookings) if (b.report_id && want.has(b.report_id)) out.set(b.report_id, b)
    return out
  }
  const supabase = await createClient()
  for (let i = 0; i < ids.length; i += 100) {
    const part = ids.slice(i, i + 100)
    const read = (cols: string) => supabase.from('bookings').select(cols).in('report_id', part)
    let res = await read(JOB_COLS_V456)
    // Before 033 (deposits, source attribution): the older columns.
    if (res.error && isMissingSchema(res.error)) res = await read(JOB_COLS)
    if (res.error) throw new Error(`Reports export (jobs): ${res.error.message}`)
    for (const b of (res.data as unknown as Job[]) ?? []) if (b.report_id) out.set(b.report_id, b)
  }
  return out
}

async function namesFor(rows: Row[]): Promise<Map<string, string>> {
  const ids = [...new Set(rows.map((r) => r.inspector_id).filter((x): x is string => !!x))]
  if (!ids.length) return new Map()
  if (IS_DEMO) {
    const { DEMO_TEAM } = await import('@/lib/demo')
    return new Map(DEMO_TEAM.map((m) => [m.id, m.full_name]))
  }
  // Only the names of the people on rows the viewer can already see.
  const db = isServiceConfigured() ? createServiceClient() : await createClient()
  const { data } = await db.from('inspector_profiles').select('id, full_name').in('id', ids.slice(0, 500))
  return new Map(((data as { id: string; full_name: string }[] | null) ?? []).map((p) => [p.id, p.full_name]))
}

/**
 * First day each customer (phone) had a completed customer inspection — from
 * every report, so "returning" is right for an inspector's export too. Only
 * the New / Returning flag leaves this function. Null when it can't be read
 * (the column stays blank rather than guessing "New").
 */
async function firstInspectionDays(): Promise<Map<string, string> | null> {
  const out = new Map<string, string>()
  const add = (phone: string | null | undefined, day: string) => {
    const k = phoneKey(phone)
    if (k && (!out.has(k) || day < out.get(k)!)) out.set(k, day)
  }
  if (IS_DEMO) {
    const { demoListReports } = await import('@/lib/demo')
    for (const r of demoListReports()) if (r.status === 'completed' && r.report_role !== 'training') add(r.customer_phone, dayOf(r))
    return out
  }
  const db = isServiceConfigured() ? createServiceClient() : await createClient()
  type P = Pick<Row, 'customer_phone' | 'inspection_date' | 'created_at'>
  const read = (withRoles: boolean) =>
    fetchAll<P>((from, to) => {
      let q = db.from('inspection_reports').select('id, customer_phone, inspection_date, created_at').eq('status', 'completed').not('customer_phone', 'is', null)
      if (withRoles) q = q.neq('report_role', 'training')
      return q.order('id').range(from, to) as unknown as PromiseLike<{ data: P[] | null; error: { message: string } | null }>
    })
  let { data, error } = await read(true)
  if (error && isMissingSchema(error as { message: string; code?: string })) ({ data, error } = await read(false))
  if (error) return null
  for (const r of data) add(r.customer_phone, dayOf(r))
  return out
}
