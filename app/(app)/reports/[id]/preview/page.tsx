import Link from 'next/link'
import { notFound } from 'next/navigation'
import { format } from 'date-fns'
import { ArrowLeft, ArrowLeftRight, Info, Pencil, ReceiptText } from 'lucide-react'
import { requireUser } from '@/lib/auth'
import { getInspectorNames, getReportById, getReportWithInspector } from '@/lib/data'
import { getPackage } from '@/lib/report-templates'
import { B2B_ACCOUNTS, isB2B } from '@/lib/b2b-accounts'
import { vehicleTitle } from '@/lib/report-utils'
import { cn } from '@/lib/utils'
import { ReportStatusBadge } from '@/components/ui/Badge'
import { ReportDocument } from '@/components/report-document/ReportDocument'
import { PrintButton } from '@/components/report-document/PrintButton'
import { AutoPrint } from '@/components/report-document/AutoPrint'

export const dynamic = 'force-dynamic'

// Title = the report reference. The browser print dialog (the fallback when the
// server PDF is unavailable) names the saved file after document.title, so a
// static "Report preview" title made every fallback download save as
// "Report preview.pdf" instead of "CCR-2026-0042.pdf".
export async function generateMetadata({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params
  const report = await getReportById(id)
  // `absolute` bypasses the layout's "%s · Crescent Car Reports" template — the
  // title IS the filename in the print dialog, so keep it to the bare reference.
  return { title: { absolute: report?.report_reference || 'Report preview' } }
}

export default async function PreviewPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>
  searchParams: Promise<{ print?: string }>
}) {
  const { id } = await params
  const { print } = await searchParams
  const session = await requireUser()
  const result = await getReportWithInspector(id)
  if (!result) notFound()
  const { report } = result
  // The demo store names every report's inspector after the signed-in profile; the
  // team lookup gives the real one (live reads it from the same embed).
  const inspectorName = (report.inspector_id && (await getInspectorNames([report.inspector_id])).get(report.inspector_id)) || result.inspectorName
  const trainee = report.report_role === 'training'
  const b2b = isB2B(report.report_brand) ? B2B_ACCOUNTS[report.report_brand] : null
  // Invoice as on the Reports list: a completed customer report, CEO / Admin, B2B work billed in its account's batch.
  const canInvoice = !trainee && !b2b && report.status === 'completed' && session.profile.role === 'admin'
  const dated = Boolean(report.inspection_date && /^\d{4}-\d{2}-\d{2}$/.test(report.inspection_date))
  // The six facts the client's viewer leads with (v591), above our full document.
  const facts: { label: string; value: React.ReactNode }[] = [
    { label: 'Reference', value: <span className="font-mono">{report.report_reference}</span> },
    {
      label: 'Car',
      value: (
        <>
          {vehicleTitle(report)}
          {report.plate_number && <span className="block text-[13px] font-medium tabular-nums text-text-secondary">{report.plate_number}</span>}
        </>
      ),
    },
    { label: 'Customer', value: trainee ? <span className="text-text-secondary">Internal · trainee report</span> : report.customer_name || '–' },
    { label: 'Inspector', value: inspectorName || '–' },
    { label: 'Date', value: dated ? format(new Date(`${report.inspection_date}T12:00:00`), 'EEE d MMM yyyy') : '–' },
    { label: 'Package', value: `${getPackage(report.package_type).name}${b2b ? ` · ${b2b.name}` : ''}` },
  ]
  const ACTION = 'btn-secondary h-11 min-w-0 gap-1.5 px-3 text-sm sm:px-4'
  // Phones: the actions as a 2-up grid. At most one of Compare / Invoice joins Edit; then the PDF
  // takes the full width under them.
  const twoUp = trainee || canInvoice

  return (
    <div>
      {print === '1' && <AutoPrint />}
      {/* Header — hidden in print */}
      <div className="no-print mb-4 space-y-3">
        <Link
          href={trainee ? '/reports?role=trainee' : '/reports'}
          className="inline-flex min-h-9 items-center gap-1.5 text-sm text-text-secondary hover:text-text-primary"
        >
          <ArrowLeft size={16} /> {trainee ? 'Trainee reports' : 'Reports'}
        </Link>
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="flex min-w-0 flex-wrap items-center gap-2">
            <h1 className="min-w-0 break-words text-[22px] font-semibold leading-tight tracking-tight text-text-primary sm:text-[26px]">{vehicleTitle(report)}</h1>
            <ReportStatusBadge status={report.status} />
            {trainee && <span className="inline-flex items-center rounded-tag bg-accent-muted px-2 py-0.5 text-xs font-semibold text-accent">Trainee</span>}
          </div>
          <div className="grid w-full grid-cols-2 gap-2 sm:flex sm:w-auto">
            <Link href={`/reports/${id}/edit`} className={ACTION}>
              <Pencil size={15} className="shrink-0" /> Edit
            </Link>
            {trainee && (
              <Link href={`/reports/${id}/compare`} className={ACTION}>
                <ArrowLeftRight size={15} className="shrink-0" /> Compare
              </Link>
            )}
            {canInvoice && (
              <Link href={`/alpha?generate=1&report=${encodeURIComponent(id)}`} className={ACTION} aria-label={`Invoice ${report.report_reference}`}>
                <ReceiptText size={15} className="shrink-0" /> Invoice
              </Link>
            )}
            <PrintButton reportId={id} className={cn('btn-primary h-11 min-w-0 gap-1.5 px-3 text-sm sm:px-4', twoUp && 'col-span-2')} />
          </div>
        </div>
        <dl className="grid grid-cols-2 gap-px overflow-hidden rounded-card-lg border border-border bg-border sm:grid-cols-3 xl:grid-cols-6">
          {facts.map((f) => (
            <div key={f.label} className="min-w-0 bg-card px-3.5 py-2.5 sm:px-4">
              <dt className="text-[12px] font-medium text-text-muted">{f.label}</dt>
              <dd className="mt-0.5 break-words text-[14px] font-semibold leading-snug text-text-primary">{f.value}</dd>
            </div>
          ))}
        </dl>
        {/* The Download button is the reliable path; print is the fallback — its settings behind a disclosure. */}
        <details className="group text-xs text-text-muted">
          <summary className="inline-flex min-h-9 cursor-pointer list-none items-center gap-1.5 hover:text-text-secondary [&::-webkit-details-marker]:hidden">
            <Info size={13} className="shrink-0 text-accent" />
            Printing instead of downloading?
          </summary>
          <p className="mt-1 max-w-2xl leading-relaxed">
            <strong className="text-text-secondary">Download PDF</strong> generates a correctly-sized A4 file on the server. In the browser print dialog, set{' '}
            <strong className="text-text-secondary">Margins → None</strong> and turn <strong className="text-text-secondary">off Headers and footers</strong> to avoid
            white margins.
          </p>
        </details>
      </div>

      {/* Document — breaks out of the shell padding and scrolls on small screens */}
      <div className="-mx-4 overflow-x-auto rounded-lg bg-[#3A3A3A] sm:-mx-6 print:!m-0 print:overflow-visible print:rounded-none print:bg-white">
        <ReportDocument report={report} inspectorName={inspectorName} />
      </div>
    </div>
  )
}
