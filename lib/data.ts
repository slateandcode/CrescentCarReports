import { createClient, createServiceClient, isServiceConfigured } from '@/lib/supabase/server'
import { IS_DEMO } from '@/lib/env'
import { signReportPhotos } from '@/lib/photo-sign'
import { isMissingSchema } from '@/lib/supabase/fetch-all'
import type { InspectionReport, ReportStatus } from './report-types'
import { B2B_IDS, isB2B, type B2BAccountId } from './b2b-accounts'

/**
 * Server-side report queries. RLS already scopes rows to the current inspector
 * (or all rows for admins), so these never need an explicit inspector filter.
 */

export async function getRecentReports(limit = 5): Promise<InspectionReport[]> {
  if (IS_DEMO) {
    const { demoListReports } = await import('@/lib/demo')
    return demoListReports().slice(0, limit)
  }
  const supabase = await createClient()
  const { data } = await supabase
    .from('inspection_reports')
    .select('*')
    .order('updated_at', { ascending: false })
    .limit(limit)
  return (data as InspectionReport[]) || []
}

export interface DashboardStats {
  total: number
  draft: number
  completed: number
  thisMonth: number
}

export async function getDashboardStats(): Promise<DashboardStats> {
  if (IS_DEMO) {
    const { demoStats } = await import('@/lib/demo')
    return demoStats()
  }
  const supabase = await createClient()
  // Month boundary in Asia/Dubai (UTC+4, no DST), NOT server-local: Netlify runs
  // in UTC, so a local boundary mis-buckets reports created in the first hours of
  // the 1st (Dubai). Mirrors the timezone handling in lib/bookings-data.ts.
  const dubaiDate = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Dubai' }).format(new Date())
  const startOfMonthISO = `${dubaiDate.slice(0, 7)}-01T00:00:00+04:00`

  const [total, draft, completed, thisMonth] = await Promise.all([
    supabase.from('inspection_reports').select('id', { count: 'exact', head: true }),
    supabase.from('inspection_reports').select('id', { count: 'exact', head: true }).eq('status', 'draft'),
    supabase.from('inspection_reports').select('id', { count: 'exact', head: true }).eq('status', 'completed'),
    supabase
      .from('inspection_reports')
      .select('id', { count: 'exact', head: true })
      .gte('created_at', startOfMonthISO),
  ])

  return {
    total: total.count || 0,
    draft: draft.count || 0,
    completed: completed.count || 0,
    thisMonth: thisMonth.count || 0,
  }
}

export interface ReportFilters {
  search?: string
  status?: ReportStatus | 'all'
  /** 'alpha' / 'cashandcars' = a B2B account's branded reports; the packages exclude them. */
  pkg?: 'standard' | 'comprehensive' | 'premium' | 'supercar' | B2BAccountId | 'all'
  /** 'inspection' (the default): inspection date, newest first — undated drafts last. */
  sort?: ReportSort
  /** The Reports tiles: customer reports (default) or trainee reports (report_role 'training', 037). */
  role?: 'customer' | 'trainee'
  /**
   * Dated by inspection date, else (a draft without one) by the day it was
   * created in Dubai. Inclusive start / exclusive end, YYYY-MM-DD; a null
   * start is all time.
   */
  period?: { start: string | null; end: string }
}

export type ReportSort = 'inspection' | 'updated' | 'newest' | 'oldest'
export const REPORT_SORTS: readonly ReportSort[] = ['inspection', 'updated', 'newest', 'oldest']

/** Customer vs trainee report counts for the Reports tiles. */
export interface ReportCounts {
  customer: number
  trainee: number
}

/** Dubai midnight of a YYYY-MM-DD as a UTC instant (for created_at). */
const dubaiMidnight = (day: string) => new Date(`${day}T00:00:00+04:00`).toISOString()

/** The report's day for the period filter: inspection date, else the Dubai day it was created. */
const DUBAI_DAY = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Dubai' })
const reportDay = (r: Pick<InspectionReport, 'inspection_date' | 'created_at'>) =>
  r.inspection_date ?? DUBAI_DAY.format(new Date(r.created_at))

const isTrainingReport = (r: Pick<InspectionReport, 'report_role'>) => r.report_role === 'training'

/**
 * The period as PostgREST conditions, one branch per way a report is dated
 * (inspection date, else created date); null = all time. `also` is ANDed into
 * each branch, so period and search share ONE `or` logic tree.
 */
const periodOr = (p: { start: string | null; end: string } | undefined, also?: string | null): string | null => {
  if (!p || p.start === null) return also ? also.replace(/^or\(|\)$/g, '') : null
  const extra = also ? `,${also}` : ''
  return [
    `and(inspection_date.gte.${p.start},inspection_date.lt.${p.end}${extra})`,
    `and(inspection_date.is.null,created_at.gte."${dubaiMidnight(p.start)}",created_at.lt."${dubaiMidnight(p.end)}"${extra})`,
  ].join(',')
}

/** Preview mode: the demo store, scoped like RLS (an inspector sees their own reports). */
async function demoScopedReports(): Promise<InspectionReport[]> {
  const [{ demoListReports }, { getSessionUser }] = await Promise.all([import('@/lib/demo'), import('@/lib/auth')])
  const session = await getSessionUser()
  const list = demoListReports()
  return session && session.profile.role !== 'admin' ? list.filter((r) => r.inspector_id === session.id) : list
}

const inPeriod = (r: InspectionReport, p?: { start: string | null; end: string }) => {
  if (!p || p.start === null) return true
  const d = reportDay(r)
  return d >= p.start && d < p.end
}

export async function getReports(filters: ReportFilters): Promise<InspectionReport[]> {
  if (IS_DEMO) {
    let list = (await demoScopedReports()).filter((r) => inPeriod(r, filters.period))
    list = filters.role === 'trainee' ? list.filter(isTrainingReport) : list.filter((r) => !isTrainingReport(r))
    if (filters.status && filters.status !== 'all') list = list.filter((r) => r.status === filters.status)
    if (isB2B(filters.pkg)) list = list.filter((r) => r.report_brand === filters.pkg)
    else if (filters.pkg && filters.pkg !== 'all') list = list.filter((r) => r.package_type === filters.pkg && !isB2B(r.report_brand))
    if (filters.search?.trim()) {
      const s = filters.search.trim().toLowerCase()
      const byName = new Set(await inspectorIdsByName(filters.search))
      list = list.filter(
        (r) =>
          (r.inspector_id && byName.has(r.inspector_id)) ||
          [
            r.report_reference,
            r.customer_name,
            r.customer_phone,
            r.vehicle_make,
            r.vehicle_model,
            r.plate_number,
            r.vin,
            r.inspection_location,
          ]
            .filter(Boolean)
            .some((v) => v!.toLowerCase().includes(s)),
      )
    }
    if (filters.sort === 'newest') list = [...list].sort((a, b) => +new Date(b.created_at) - +new Date(a.created_at))
    else if (filters.sort === 'oldest') list = [...list].sort((a, b) => +new Date(a.created_at) - +new Date(b.created_at))
    else if (filters.sort === 'updated') list = [...list].sort((a, b) => +new Date(b.updated_at) - +new Date(a.updated_at))
    else list = [...list].sort(byInspectionDate)
    return list
  }
  const supabase = await createClient()
  // List cards only need these scalar columns — selecting '*' pulled the heavy
  // per-row `checklist` / `critical_findings` / `photos` JSON for up to 200 rows,
  // which dominated the reports-page payload and load time. (Filters below still
  // query other columns server-side; they don't need to be selected.)
  const BASE_COLS =
    'id, report_reference, status, package_type, report_brand, customer_name, customer_phone, customer_email, plate_number, vin, vehicle_make, vehicle_model, vehicle_year, inspector_id, inspection_date, inspection_location, created_at, updated_at'
  // Inspector names -> ids, once: the search matches who inspected, too.
  const nameIds = filters.search?.trim() ? await inspectorIdsByName(filters.search) : []
  const build = (withRoles: boolean) => {
    let query = supabase.from('inspection_reports').select(withRoles ? `${BASE_COLS}, report_role, training_session_id` : BASE_COLS)

    // Customer vs trainee reports (migration 037). Training reports never count as customer reports.
    if (withRoles) query = filters.role === 'trainee' ? query.eq('report_role', 'training') : query.neq('report_role', 'training')

    if (filters.status && filters.status !== 'all') {
      query = query.eq('status', filters.status)
    }
    if (isB2B(filters.pkg)) {
      query = query.eq('report_brand', filters.pkg)
    } else if (filters.pkg && filters.pkg !== 'all') {
      query = query.eq('package_type', filters.pkg).not('report_brand', 'in', `(${B2B_IDS.join(',')})`)
    }
    let search: string | null = null
    if (filters.search?.trim()) {
      // Strip PostgREST-reserved characters before interpolating into the .or()
      // filter: a comma splits the condition list and parens/quotes/backslash break
      // value parsing, so a term containing any of them (e.g. a name like
      // "Smith, John") would otherwise 400 and the search would silently return
      // nothing. Collapse the leftover whitespace so the ilike still matches.
      // Then escape the LIKE wildcards % and _ (they are literal here, not patterns):
      // a term like "50%" or "AB_12" should match those exact characters, not act as
      // a broad wildcard. RLS still scopes rows — this is correctness only.
      const s = filters.search
        .trim()
        .replace(/[,()"\\]/g, ' ')
        .replace(/\s+/g, ' ')
        .trim()
        .replace(/[%_]/g, (m) => '\\' + m)
      if (s) {
        // ilike across the searchable text columns (reference, customer, phone, car, plate, VIN,
        // location) — or the report's inspector is someone whose name matches.
        const cols = [
          'report_reference',
          'customer_name',
          'customer_phone',
          'vehicle_make',
          'vehicle_model',
          'plate_number',
          'vin',
          'inspection_location',
        ]
        const terms = cols.map((c) => `${c}.ilike.%${s}%`)
        if (nameIds.length) terms.push(`inspector_id.in.(${nameIds.join(',')})`)
        search = `or(${terms.join(',')})`
      }
    }
    // Period (inspection date, else created date) AND search, as one logic tree.
    const tree = periodOr(filters.period, search)
    if (tree) query = query.or(tree)

    switch (filters.sort) {
      case 'newest':
        query = query.order('created_at', { ascending: false })
        break
      case 'oldest':
        query = query.order('created_at', { ascending: true })
        break
      case 'updated':
        query = query.order('updated_at', { ascending: false })
        break
      default:
        // Inspection date, newest first (undated drafts last), then the newest created.
        query = query.order('inspection_date', { ascending: false, nullsFirst: false }).order('created_at', { ascending: false })
    }
    return query.limit(200)
  }

  let { data, error } = await build(true)
  if (error && isMissingSchema(error)) {
    // Before migration 037 every report is a customer report.
    if (filters.role === 'trainee') return []
    ;({ data, error } = await build(false))
  }
  if (error) {
    console.error('[getReports] query failed', error)
    return []
  }
  return (data as unknown as InspectionReport[]) || []
}

/** Inspection date, newest first; undated (draft) reports last, newest created first. */
const byInspectionDate = (a: InspectionReport, b: InspectionReport) =>
  (b.inspection_date ?? '').localeCompare(a.inspection_date ?? '') || +new Date(b.created_at) - +new Date(a.created_at)

/** Profile ids are uuids; anything else can't go in an `in.()` filter. */
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

/**
 * Ids of the people whose name contains `term` (the Reports search matches the
 * inspector). One small read; the report query then filters by inspector_id,
 * so RLS still decides which of their reports the viewer sees. Empty on error.
 */
export async function inspectorIdsByName(term: string): Promise<string[]> {
  // Same clean-up as the report search: no PostgREST separators; LIKE wildcards literal.
  const s = term
    .trim()
    .replace(/[,()"\\]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
  if (s.length < 2) return []
  if (IS_DEMO) {
    const { DEMO_TEAM } = await import('@/lib/demo')
    const low = s.toLowerCase()
    return DEMO_TEAM.filter((m) => m.full_name.toLowerCase().includes(low)).map((m) => m.id)
  }
  const db = isServiceConfigured() ? createServiceClient() : await createClient()
  const { data, error } = await db
    .from('inspector_profiles')
    .select('id')
    .ilike('full_name', `%${s.replace(/[%_]/g, (m) => '\\' + m)}%`)
    .limit(50)
  if (error) return []
  return ((data as { id: string }[] | null) ?? []).map((p) => p.id).filter((id) => UUID.test(id))
}

/**
 * Display names for the inspectors on a page of reports — ONE read for the
 * whole list (like the CSV export's namesFor), only for the people on rows the
 * viewer can already see. Empty on error: the cards then just leave it out.
 */
export async function getInspectorNames(ids: (string | null | undefined)[]): Promise<Map<string, string>> {
  const want = [...new Set(ids.filter((x): x is string => !!x))]
  if (!want.length) return new Map()
  if (IS_DEMO) {
    const { DEMO_TEAM } = await import('@/lib/demo')
    return new Map(DEMO_TEAM.filter((m) => want.includes(m.id)).map((m) => [m.id, m.full_name]))
  }
  const db = isServiceConfigured() ? createServiceClient() : await createClient()
  const { data, error } = await db.from('inspector_profiles').select('id, full_name').in('id', want.slice(0, 500))
  if (error) return new Map()
  return new Map(((data as { id: string; full_name: string }[] | null) ?? []).map((p) => [p.id, p.full_name]))
}

/** Customer and trainee report counts in the period (RLS-scoped, like the list). */
export async function getReportCounts(period?: { start: string | null; end: string }): Promise<ReportCounts> {
  if (IS_DEMO) {
    const list = (await demoScopedReports()).filter((r) => inPeriod(r, period))
    const trainee = list.filter(isTrainingReport).length
    return { customer: list.length - trainee, trainee }
  }
  const supabase = await createClient()
  const filter = periodOr(period)
  const count = (role: 'customer' | 'trainee' | null) => {
    let q = supabase.from('inspection_reports').select('id', { count: 'exact', head: true })
    if (role === 'trainee') q = q.eq('report_role', 'training')
    if (role === 'customer') q = q.neq('report_role', 'training')
    if (filter) q = q.or(filter)
    return q
  }
  const [customer, trainee] = await Promise.all([count('customer'), count('trainee')])
  if (customer.error && isMissingSchema(customer.error)) {
    // Before migration 037: every report is a customer report.
    const all = await count(null)
    return { customer: all.count ?? 0, trainee: 0 }
  }
  return { customer: customer.count ?? 0, trainee: trainee.count ?? 0 }
}

/** YYYY-MM of the earliest report (inspection date, else created) — the Reports period floor. */
export async function getFirstReportMonth(): Promise<string | null> {
  if (IS_DEMO) {
    const days = (await demoScopedReports()).map(reportDay).sort()
    return days[0]?.slice(0, 7) ?? null
  }
  const supabase = await createClient()
  const [byInspection, byCreated] = await Promise.all([
    supabase.from('inspection_reports').select('inspection_date').not('inspection_date', 'is', null).order('inspection_date', { ascending: true }).limit(1).maybeSingle(),
    supabase.from('inspection_reports').select('created_at').order('created_at', { ascending: true }).limit(1).maybeSingle(),
  ])
  const a = (byInspection.data?.inspection_date as string | undefined)?.slice(0, 7)
  const b = (byCreated.data?.created_at as string | undefined)?.slice(0, 7)
  return [a, b].filter((x): x is string => !!x).sort()[0] ?? null
}

export async function getReportById(id: string): Promise<InspectionReport | null> {
  if (IS_DEMO) {
    const { demoGetReport } = await import('@/lib/demo')
    return demoGetReport(id)
  }
  const supabase = await createClient()
  const { data } = await supabase.from('inspection_reports').select('*').eq('id', id).maybeSingle()
  if (!data) return null
  // Bucket is private (migration 013): re-sign every photo url from its path.
  return signReportPhotos(supabase, data as InspectionReport)
}

/**
 * Fetch a report and its inspector's name in a SINGLE round-trip (PostgREST
 * embed over the inspector_id FK). Used by the report document so it doesn't
 * need a second query for the inspector name.
 */
export async function getReportWithInspector(
  id: string,
): Promise<{ report: InspectionReport; inspectorName: string | null } | null> {
  if (IS_DEMO) {
    const { demoGetReport, DEMO_PROFILE } = await import('@/lib/demo')
    const report = demoGetReport(id)
    return report ? { report, inspectorName: DEMO_PROFILE.full_name } : null
  }
  const supabase = await createClient()
  const { data } = await supabase
    .from('inspection_reports')
    .select('*, inspector:inspector_profiles(full_name)')
    .eq('id', id)
    .maybeSingle()
  if (!data) return null
  const { inspector, ...report } = data as InspectionReport & {
    inspector: { full_name: string } | null
  }
  // Bucket is private (migration 013): re-sign every photo url from its path.
  const signed = await signReportPhotos(supabase, report as InspectionReport)
  return { report: signed, inspectorName: inspector?.full_name ?? null }
}

/**
 * Same as getReportWithInspector but via the service-role client (bypasses RLS).
 * ONLY for the token-authorised PDF render, where there is no user session.
 */
export async function getReportWithInspectorAdmin(
  id: string,
): Promise<{ report: InspectionReport; inspectorName: string | null } | null> {
  if (IS_DEMO) {
    const { demoGetReport, DEMO_PROFILE } = await import('@/lib/demo')
    const report = demoGetReport(id)
    return report ? { report, inspectorName: DEMO_PROFILE.full_name } : null
  }
  const supabase = createServiceClient()
  const { data, error } = await supabase
    .from('inspection_reports')
    .select('*, inspector:inspector_profiles(full_name)')
    .eq('id', id)
    .maybeSingle()
  // A transient DB/network error must NOT read as "report doesn't exist": the
  // caller (/render) turns null into notFound(), and before the renderers
  // validated the page a background render would faithfully PDF that 404 and
  // cache it as the report. Throw instead — a 500 render is rejected and the
  // cache keeps its last good copy.
  if (error) throw new Error(`report load failed: ${error.message}`)
  if (!data) return null
  const { inspector, ...report } = data as InspectionReport & {
    inspector: { full_name: string } | null
  }
  // Bucket is private (migration 013): re-sign every photo url from its path. The
  // service-role client bypasses RLS, so it can sign any report's photos — this
  // is what lets the cookie-less headless-Chrome PDF render load the images.
  // STRICT: a wholesale signing failure here would render every photo blank and
  // cache that photo-less PDF permanently for this version — fail the render
  // instead (the interactive editor/preview path stays lenient).
  const signed = await signReportPhotos(supabase, report as InspectionReport, { strict: true })
  return { report: signed, inspectorName: inspector?.full_name ?? null }
}

/** Resolve the display name of the inspector who owns a report (for the report). */
export async function getInspectorName(inspectorId: string | null): Promise<string | null> {
  if (!inspectorId) return null
  if (IS_DEMO) {
    const { DEMO_PROFILE } = await import('@/lib/demo')
    return DEMO_PROFILE.full_name
  }
  const supabase = await createClient()
  const { data } = await supabase
    .from('inspector_profiles')
    .select('full_name')
    .eq('id', inspectorId)
    .maybeSingle()
  return (data?.full_name as string) ?? null
}
