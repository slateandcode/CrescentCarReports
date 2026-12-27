import Link from 'next/link'
import { notFound } from 'next/navigation'
import { ArrowLeft } from 'lucide-react'
import { inspects, requireUser } from '@/lib/auth'
import { getInspectorNames, getReportById } from '@/lib/data'
import { vehicleTitle } from '@/lib/report-utils'
import { getJobContext } from '@/lib/report-job'
import { ReportEditor } from '@/components/reports/ReportEditor'

export const metadata = { title: 'Edit report' }
export const dynamic = 'force-dynamic'

export default async function EditReportPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params
  const session = await requireUser()
  const { profile } = session
  const report = await getReportById(id)
  if (!report) notFound()
  // The booking behind it (job context, source question) — null for walk-in reports —
  // and, when someone else opens it, the name of the inspector who wrote it.
  const other = report.inspector_id && report.inspector_id !== session.id ? report.inspector_id : null
  const [job, names] = await Promise.all([
    getJobContext(report, session).catch(() => null),
    other ? getInspectorNames([other]).catch(() => new Map<string, string>()) : Promise.resolve(null),
  ])
  // The report's own inspector — not whoever has it open (the CEO used to see their own name).
  const inspectorName = other ? (names?.get(other) ?? 'Another inspector') : profile.full_name
  // Back to where the work came from (client mockup v456): people who inspect
  // (manager, inspectors, trainees) start reports from My Jobs; the CEO from Reports.
  const back = inspects(session) ? { href: '/my-jobs', label: 'My Jobs' } : { href: '/reports', label: 'Reports' }

  const car = vehicleTitle(report)

  return (
    <div>
      <div className="no-print -mx-4 -mt-5 mb-5 flex items-center gap-3 border-b border-border px-3 py-2 sm:-mx-6 sm:px-6">
        <Link
          href={back.href}
          className="inline-flex h-9 shrink-0 items-center gap-1 rounded-lg bg-[#ffbf00] px-3 text-[13px] font-bold text-[#111] transition-[filter] hover:brightness-95"
        >
          <ArrowLeft size={14} /> {back.label}
        </Link>
        {car && <span className="truncate text-[13px] font-semibold text-text-primary">{car}</span>}
      </div>
      <ReportEditor
        report={report}
        inspectorName={inspectorName}
        canDelete={profile.role === 'admin'}
        job={job}
      />
    </div>
  )
}
