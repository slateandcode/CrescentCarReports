import Link from 'next/link'
import { Pencil, Eye, ArrowLeftRight, UserRound, CalendarDays } from 'lucide-react'
import { format } from 'date-fns'
import { getSessionUser } from '@/lib/auth'
import type { InspectionReport } from '@/lib/report-types'
import { getPackage } from '@/lib/report-templates'
import { BRANDS } from '@/lib/report-brand'
import { isB2B } from '@/lib/b2b-accounts'
import { vehicleTitle } from '@/lib/report-utils'
import { cn } from '@/lib/utils'
import { ReportStatusBadge } from '@/components/ui/Badge'
import { DeleteReportButton } from './DeleteReportButton'
import { ReceiptButton } from './ReceiptButton'

/**
 * A trainee report's row (v591: no Training page — the row opens "↔ Compare",
 * the read-only side-by-side with the customer report of the same car).
 */
export interface TrainingCardInfo {
  /** The customer report it is compared against (same booking / car), when known. */
  linkedReference?: string | null
  /** Why Compare can't open yet ("Customer report not submitted yet"); null = ready. */
  pending: string | null
}

// Each card's actions share its width (the trash stays an icon), so they line up card to card.
const ACTION = 'h-10 min-w-0 flex-1 gap-1.5 whitespace-nowrap px-2 text-[13px]'

/** What a receipt's amount starts at (client brief, 23 Dec 2026); anything not listed uses its package price. */
const RECEIPT_PRICE: Partial<Record<InspectionReport['package_type'], number>> = { standard: 299, premium: 399, comprehensive: 599 }

/** "12 Oct 2026" for a YYYY-MM-DD inspection date (no timezone drift). */
const dayText = (day: string) => format(new Date(`${day}T12:00:00`), 'd MMM yyyy')

/**
 * One report as a card in the Reports grid (client mockup v591: 3 per row on desktop,
 * 2 on tablets, 1 on phones) — plus what his card lacks: status, customer and plate,
 * and Edit / Preview / Receipt (or ↔ Compare on a trainee report) / delete.
 */
export async function ReportCard({
  report,
  canDelete = false,
  training,
  inspectorName,
}: {
  report: InspectionReport
  canDelete?: boolean
  /** Set for a trainee report (report_role 'training'). */
  training?: TrainingCardInfo
  /** Who inspected (client mockup v320); resolved once for the whole list. */
  inspectorName?: string | null
}) {
  // The inspection date (client mockup v320); a draft without one shows when it was last updated.
  const dated = Boolean(report.inspection_date && /^\d{4}-\d{2}-\d{2}$/.test(report.inspection_date))
  const when = dated ? dayText(report.inspection_date!) : report.updated_at ? `Updated ${format(new Date(report.updated_at), 'd MMM yyyy')}` : ''
  // "Receipt" on a completed customer report (client, 23 Dec 2026: the customer has already paid, so never an invoice);
  // Alpha / Cash & Cars work is billed on the account's invoice. CEO / manager only; the session lookup is cached per request.
  const receiptable = report.status === 'completed' && !isB2B(report.report_brand) && !training && report.report_role !== 'training'
  const canReceipt = receiptable && (await getSessionUser())?.profile.role === 'admin'
  // A reseller brand (Alpha, Cash & Cars) is the one tag worth a word: a list only ever holds one report type, so "Trainee" would repeat on every card.
  const resold = report.report_brand && report.report_brand !== 'crescent' && !training ? BRANDS[report.report_brand]?.name : null
  const who = [!training ? report.customer_name : null, report.plate_number].filter(Boolean)

  return (
    <li className="flex min-w-0 flex-col rounded-card-lg border border-border bg-card p-4 transition-colors hover:border-text-muted/40 sm:p-[18px]">
      <div className="flex items-center justify-between gap-2">
        <span className="truncate font-mono text-[12.5px] font-semibold text-accent">{report.report_reference}</span>
        <span className="flex shrink-0 items-center gap-1.5">
          {resold && <span className="inline-flex items-center rounded-tag bg-chart-2/15 px-2 py-0.5 text-xs font-semibold text-text-primary">{resold}</span>}
          <ReportStatusBadge status={report.status} />
        </span>
      </div>

      <p className="mt-2 line-clamp-2 break-words text-[16px] font-semibold leading-snug text-text-primary">{vehicleTitle(report)}</p>

      <p className="mt-2 flex flex-wrap items-center gap-x-3 gap-y-1.5 text-[12.5px] text-text-secondary">
        <span className="rounded-tag bg-subtle px-2 py-0.5 text-[12px] font-semibold text-text-primary">{getPackage(report.package_type).name}</span>
        {inspectorName && (
          <span className="inline-flex items-center gap-1" title="Inspector">
            <UserRound size={13} aria-hidden className="shrink-0" />
            <span className="sr-only">Inspector </span>
            {inspectorName}
          </span>
        )}
        {when && (
          <span className="inline-flex items-center gap-1 tabular-nums" title={dated ? 'Inspection date' : undefined}>
            <CalendarDays size={13} aria-hidden className="shrink-0" />
            {when}
          </span>
        )}
      </p>
      {who.length > 0 && <p className="mt-1.5 truncate text-[12.5px] text-text-secondary">{who.join(' · ')}</p>}

      {training?.pending ? (
        <p className="mt-1.5 text-[12px] leading-snug text-text-muted">Compare pending · {training.pending}</p>
      ) : (
        training?.linkedReference && (
          <p className="mt-1.5 flex items-center gap-1.5 text-[12px] text-text-secondary" title="The customer report it’s compared with">
            <ArrowLeftRight size={12} aria-hidden className="shrink-0" />
            Customer report <span className="font-mono text-text-primary">{training.linkedReference}</span>
          </p>
        )
      )}

      {/* Actions sit on the card's floor, so a short card's buttons line up with its neighbours'. */}
      <div className="mt-auto flex gap-1.5 pt-4">
        <Link href={`/reports/${report.id}/edit`} className={cn('btn-secondary', ACTION)}>
          <Pencil size={15} className="shrink-0" />
          Edit
        </Link>
        <Link href={`/reports/${report.id}/preview`} className={cn('btn-secondary', ACTION)}>
          <Eye size={15} className="shrink-0" />
          Preview
        </Link>
        {training &&
          (training.pending ? (
            <span aria-disabled title={training.pending} className={cn('btn-secondary cursor-not-allowed opacity-50', ACTION)}>
              <ArrowLeftRight size={15} className="shrink-0" />
              Compare
            </span>
          ) : (
            <Link href={`/reports/${report.id}/compare`} className={cn('btn-secondary', ACTION)}>
              <ArrowLeftRight size={15} className="shrink-0" />
              Compare
            </Link>
          ))}
        {canReceipt && (
          <ReceiptButton
            className={ACTION}
            report={{
              reference: report.report_reference,
              packageName: getPackage(report.package_type).name,
              price: RECEIPT_PRICE[report.package_type] ?? getPackage(report.package_type).price,
              date: dated ? report.inspection_date : null,
              customer: report.customer_name,
              phone: report.customer_phone,
              email: report.customer_email,
              car: vehicleTitle(report),
              plate: report.plate_number,
              vin: report.vin,
              location: report.inspection_location,
            }}
          />
        )}
        {canDelete && <DeleteReportButton id={report.id} reference={report.report_reference} variant="icon" className="h-10 w-10 shrink-0" />}
      </div>
    </li>
  )
}
