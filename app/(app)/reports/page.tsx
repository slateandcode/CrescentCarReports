import Link from 'next/link'
import { ChevronDown, ChevronUp, Download, Plus, FileSearch } from 'lucide-react'
import { inspects, requireUser } from '@/lib/auth'
import { REPORT_SORTS, getFirstReportMonth, getInspectorNames, getReportCounts, getReports, type ReportFilters as Filters, type ReportSort } from '@/lib/data'
import { loadPeriod, type Period } from '@/lib/overview'
import { resolveViewer, sessionCardsFor, traineeReportMatches, type SessionSummary } from '@/lib/training'
import type { InspectionReport } from '@/lib/report-types'
import { cn } from '@/lib/utils'
import { ReportFilters } from '@/components/reports/ReportFilters'
import { ReportCard, type TrainingCardInfo } from '@/components/reports/ReportCard'
import { PeriodControl } from '@/components/home/PeriodControl'

export const metadata = { title: 'Reports' }
export const dynamic = 'force-dynamic'

const nf = new Intl.NumberFormat('en-AE')
/** getReports returns at most this many rows (lib/data.ts). */
const LIST_CAP = 200
/** Cards shown until "Show all": 7 rows of 3 on desktop. */
const FIRST_CARDS = 21

/**
 * Reports (client mockup v456): a Month / Quarter / Year / All time period,
 * two tiles that count and filter — Customer reports and Trainee reports
 * (report_role 'training', migration 037; before it everything is a customer
 * report), shown to everyone — then search (reference, customer, phone, car,
 * plate, VIN, location, inspector), status, package (incl. Alpha) and sort
 * (inspection date, newest first, by default). Every card names its inspector
 * and inspection date. Every card previews; trainee cards also open "↔ Compare"
 * (v591: the Training page is gone) — the read-only side-by-side with the
 * customer report of the same car. The CEO / Admin see every trainee report,
 * a trainee their own; an inspector's list holds only their own reports.
 */
export default async function ReportsPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | undefined>>
}) {
  const [session, sp] = await Promise.all([requireUser(), searchParams])
  const viewer = await resolveViewer(session)
  const canDelete = session.profile.role === 'admin'
  // A trainee mostly writes training reports, so their list opens on that tile.
  const role: 'customer' | 'trainee' = sp.role === 'trainee' || sp.role === 'customer' ? sp.role : viewer.trainee && !viewer.admin ? 'trainee' : 'customer'
  const base: Omit<Filters, 'period'> = {
    search: sp.search,
    status: (sp.status as Filters['status']) ?? 'all',
    pkg: (sp.pkg as Filters['pkg']) ?? 'all',
    sort: REPORT_SORTS.includes(sp.sort as ReportSort) ? (sp.sort as ReportSort) : 'inspection',
    role,
  }
  const range = (p: Period) => ({ start: p.start, end: p.end })
  const [period, [reports, counts]] = await loadPeriod(sp, getFirstReportMonth(), (p) =>
    Promise.all([getReports({ ...base, period: range(p) }), getReportCounts(range(p))]),
  )
  // The session cards and every card's inspector name: one lookup each for the whole page.
  // Trainee reports: their session's customer report, else the one matched by car (a trainee's own report).
  const [sessions, matches, names] = await Promise.all([
    role === 'trainee' ? sessionCardsFor(viewer, reports.map((r) => r.training_session_id ?? '')) : Promise.resolve(new Map<string, SessionSummary>()),
    role === 'trainee' ? traineeReportMatches(viewer, reports.filter((r) => !r.training_session_id)) : Promise.resolve(new Map<string, { reference: string | null }>()),
    getInspectorNames(reports.map((r) => r.inspector_id)),
  ])

  const own = (r: InspectionReport) => r.inspector_id === viewer.id
  const showAll = sp.all === '1'
  const hasQuery = Boolean(sp.search || (sp.status && sp.status !== 'all') || (sp.pkg && sp.pkg !== 'all'))
  // New report: whoever inspects — the Admin, inspectors and (v591) trainees, whose
  // reports are trainee reports. The CEO doesn't inspect.
  const canCreate = inspects(session)
  const keep = (extra: Record<string, string | undefined>) => {
    const q = new URLSearchParams()
    for (const k of ['search', 'status', 'pkg', 'sort', 'period', 'm', 'role', 'all']) if (sp[k]) q.set(k, sp[k]!)
    for (const [k, v] of Object.entries(extra)) {
      if (v) q.set(k, v)
      else q.delete(k)
    }
    const s = q.toString()
    return s ? `/reports?${s}` : '/reports'
  }
  // The period control keeps every other filter; the period keys are its own.
  const periodBase = (() => {
    const q = new URLSearchParams()
    for (const k of ['search', 'status', 'pkg', 'sort', 'role']) if (sp[k]) q.set(k, sp[k]!)
    const s = q.toString()
    return s ? `/reports?${s}` : '/reports'
  })()
  const noun = role === 'trainee' ? 'trainee report' : 'customer report'
  const periodText = period.kind === 'all' ? 'all time' : period.label
  // The CSV follows what's on screen: tile, period and filters (scoped like the list).
  const exportHref = (() => {
    const q = new URLSearchParams()
    for (const k of ['search', 'status', 'pkg']) if (sp[k]) q.set(k, sp[k]!)
    q.set('role', role)
    q.set('period', period.kind)
    if (period.kind !== 'all') q.set('m', period.anchor)
    return `/reports/export?${q.toString()}`
  })()

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h1 className="text-[26px] font-semibold leading-tight tracking-tight text-text-primary sm:text-[30px]">Reports</h1>
        {/* Phones: icon-only Export / New so the row fits 375px. */}
        <div className="flex items-center gap-2">
          <a href={exportHref} download className="btn-secondary px-3 sm:px-5" aria-label="Export CSV" title="Export these reports as CSV">
            <Download size={18} />
            <span className="hidden sm:inline">Export CSV</span>
          </a>
          {canCreate && (
            <Link href="/reports/new" className="btn-primary px-3 sm:px-5" aria-label="New report">
              <Plus size={18} />
              <span className="hidden sm:inline">New Report</span>
            </Link>
          )}
        </div>
      </div>

      <PeriodControl period={period} basePath={periodBase} />

      {/* The two report types in one panel, split by a divider; the open one is underlined.
          Always both, for everyone (mockup v456) — an inspector with no trainee reports just sees 0. */}
      <nav aria-label="Report type" className="grid grid-cols-2 overflow-hidden rounded-card-lg border border-border bg-card">
        <Tile
          href={keep({ role: viewer.trainee && !viewer.admin ? 'customer' : undefined })}
          active={role === 'customer'}
          label="Customer reports"
          value={counts.customer}
          className="border-r border-border"
        />
        <Tile
          href={keep({ role: 'trainee' })}
          active={role === 'trainee'}
          label="Trainee reports"
          value={counts.trainee}
        />
      </nav>

      <ReportFilters />

      {/* The list stops at the latest 200 (lib/data.ts) — say so on a long period instead of "200". */}
      <p className="text-[13px] text-text-secondary">
        {reports.length >= LIST_CAP ? (
          <>
            Showing the latest <span className="font-semibold tabular-nums text-text-primary">{nf.format(LIST_CAP)}</span>
            {!hasQuery && (
              <>
                {' '}of <span className="font-semibold tabular-nums text-text-primary">{nf.format(role === 'trainee' ? counts.trainee : counts.customer)}</span>
              </>
            )}{' '}
            {`${noun}s`} · {periodText}
            {hasQuery ? ' — narrow the search to see older ones' : ' — pick a shorter period or search to see older ones'}
          </>
        ) : (
          <>
            <span className="font-semibold tabular-nums text-text-primary">{reports.length}</span> {reports.length === 1 ? noun : `${noun}s`} · {periodText}
          </>
        )}
      </p>

      {reports.length === 0 ? (
        <div className="flex flex-col items-center justify-center rounded-card-lg border border-dashed border-border px-6 py-14 text-center">
          <FileSearch size={26} className="text-text-secondary" />
          <h3 className="mt-3 text-lg font-semibold text-text-primary">
            {hasQuery ? 'No matching reports' : role === 'trainee' ? `No trainee reports in ${periodText}` : `No reports in ${periodText}`}
          </h3>
          <p className="mt-1 max-w-xs text-sm text-text-secondary">
            {hasQuery
              ? 'Try a different search or clear the filters.'
              : role === 'trainee'
                ? viewer.trainee
                  ? 'Start a report for a car you inspect — it’s compared with the customer report of the same car.'
                  : 'A trainee’s practice reports land here, each with ↔ Compare against the customer report.'
                : !canCreate
                  ? 'Pick another period, or clear the filters.'
                  : period.kind === 'all'
                    ? 'Create your first inspection report to get started.'
                    : 'Pick another period, or create a new report.'}
          </p>
          {!hasQuery && (role === 'customer' || viewer.trainee) && canCreate && (
            <Link href="/reports/new" className="btn-primary mt-5">
              <Plus size={18} />
              New Report
            </Link>
          )}
        </div>
      ) : (
        // Client mockup v591: a grid of report cards — 3 per row on desktop, 2 on tablets, 1 on phones.
        // The first 21 (7 rows of 3) until "Show all" (?all=1, so a refresh keeps it) — search and filters too.
        <div className="space-y-3">
          <ul className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
            {(showAll ? reports : reports.slice(0, FIRST_CARDS)).map((r) => (
              <ReportCard
                key={r.id}
                report={r}
                canDelete={canDelete}
                inspectorName={r.inspector_id ? (names.get(r.inspector_id) ?? null) : null}
                training={r.report_role === 'training' ? trainingCard(r, sessions, matches, own(r)) : undefined}
              />
            ))}
          </ul>
          {reports.length > FIRST_CARDS && (
            <Link
              href={keep({ all: showAll ? undefined : '1' })}
              scroll={false}
              className="flex min-h-11 w-full items-center justify-center gap-1.5 rounded-card-lg border border-border bg-card text-[13px] font-semibold text-chart-1 transition-colors hover:bg-card-hover"
            >
              {showAll ? (
                <>
                  Show the first {FIRST_CARDS} <ChevronUp size={16} aria-hidden />
                </>
              ) : (
                <>
                  Show all {nf.format(reports.length)} reports <ChevronDown size={16} aria-hidden />
                </>
              )}
            </Link>
          )}
        </div>
      )}
    </div>
  )
}

/** One half of the report-type panel: a tab with its count for the period. */
function Tile({ href, active, label, value, className }: { href: string; active: boolean; label: string; value: number; className?: string }) {
  return (
    <Link
      href={href}
      aria-current={active ? 'true' : undefined}
      className={cn('relative flex min-w-0 flex-col gap-0.5 px-4 pb-4 pt-3.5 transition-colors sm:px-5', active ? 'bg-accent/[0.06]' : 'hover:bg-card-hover', className)}
    >
      {active && <span aria-hidden className="absolute inset-x-0 bottom-0 h-[3px] bg-accent" />}
      <span className={cn('text-[13px] font-semibold', active ? 'text-text-primary' : 'text-text-secondary')}>{label}</span>
      <span className={cn('text-[26px] font-semibold leading-tight tracking-tight tabular-nums sm:text-[30px]', active ? 'text-text-primary' : 'text-text-secondary')}>
        {nf.format(value)}
      </span>
    </Link>
  )
}

/**
 * A trainee report's Compare: ready once it and its customer report are both
 * submitted. The customer report is its session's, else the one matched by car
 * (VIN / plate within 2 days) — re-resolved on every load, so one written later
 * is picked up as soon as it's submitted.
 */
function trainingCard(
  r: InspectionReport,
  sessions: Map<string, SessionSummary>,
  matches: Map<string, { reference: string | null }>,
  own: boolean,
): TrainingCardInfo {
  const draft = r.status !== 'completed' ? (own ? 'submit your report first' : 'trainee report is a draft') : null
  const s = r.training_session_id ? sessions.get(r.training_session_id) : undefined
  if (!s) {
    const m = matches.get(r.id)
    return { linkedReference: m?.reference ?? null, pending: draft ?? (m ? null : 'no customer report for this car yet') }
  }
  return {
    linkedReference: s.main.reference,
    pending: draft ?? (!s.main.reportId ? 'customer report not started' : s.main.status !== 'completed' ? 'customer report not submitted yet' : null),
  }
}
