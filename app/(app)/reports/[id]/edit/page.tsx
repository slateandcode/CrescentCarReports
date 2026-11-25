import Link from 'next/link'
import { notFound } from 'next/navigation'
import { ArrowLeft } from 'lucide-react'
import { inspects, requireUser } from '@/lib/auth'
import { getInspectorNames, getReportById } from '@/lib/data'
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
  // The booking behind it (job context, source question, Travel card) — null for walk-in reports —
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

  return (
    <div>
      <Link
        href={back.href}
        className="no-print mb-1 inline-flex min-h-[36px] items-center gap-1.5 text-sm text-text-secondary hover:text-text-primary"
      >
        <ArrowLeft size={16} /> {back.label}
      </Link>
      <ReportEditor
        report={report}
        inspectorName={inspectorName}
        canDelete={profile.role === 'admin'}
        job={job}
      />
    </div>
  )
}
