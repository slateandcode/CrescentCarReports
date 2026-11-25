import Link from 'next/link'
import { notFound, redirect } from 'next/navigation'
import { format } from 'date-fns'
import { ArrowLeft, Clock, Eye } from 'lucide-react'
import { requireUser } from '@/lib/auth'
import { getReportById } from '@/lib/data'
import { getTraineeCompare, resolveViewer, type CompareParty, type PairComparison } from '@/lib/training'
import { cn } from '@/lib/utils'
import { ReportStatusBadge } from '@/components/ui/Badge'
import { CompareView } from '@/components/reports/CompareView'
import { evidenceGap, pctText } from '@/components/reports/compare-parts'

export const metadata = { title: 'Compare' }
export const dynamic = 'force-dynamic'

const nf = new Intl.NumberFormat('en-AE')
const dayText = (day: string | null) => (day && /^\d{4}-\d{2}-\d{2}$/.test(day) ? format(new Date(`${day}T12:00:00`), 'EEE d MMM yyyy') : null)

/**
 * Reports ▸ Trainee reports ▸ ↔ Compare (client mockup v591, which replaced the
 * Training page): the trainee's report beside the customer report of the same
 * car / booking — agreement first, then section by section, item by item, the
 * disagreements highlighted. Read-only: v591 dropped the trainer's review and
 * feedback workflow. The CEO / Admin open any trainee report's Compare; a
 * trainee their own (and the session's main inspector theirs). Anything else
 * is a 404; a customer report goes to its preview.
 */
export default async function ComparePage({ params }: { params: Promise<{ id: string }> }) {
  const [{ id }, session] = await Promise.all([params, requireUser()])
  const report = await getReportById(id)
  if (!report) notFound()
  if (report.report_role !== 'training') redirect(`/reports/${id}/preview`)
  const viewer = await resolveViewer(session)
  const data = await getTraineeCompare(viewer, report)
  if (!data) notFound()
  const { cmp } = data
  const sub = [dayText(data.date), data.pkg, data.tag, data.location].filter(Boolean).join(' · ')

  return (
    <div className="space-y-5">
      <div className="space-y-2">
        <Link href="/reports?role=trainee" className="inline-flex min-h-9 items-center gap-1.5 text-sm text-text-secondary hover:text-text-primary">
          <ArrowLeft size={16} /> Trainee reports
        </Link>
        <div>
          <p className="text-[12.5px] font-semibold text-accent">Trainee ↔ customer report</p>
          <h1 className="break-words text-[24px] font-semibold leading-tight tracking-tight text-text-primary sm:text-[28px]">{data.car}</h1>
          {sub && <p className="mt-1 text-[13px] text-text-secondary">{sub}</p>}
        </div>
      </div>

      {/* Who wrote what: trainee left, customer report right (stacked on a phone). */}
      <div className="grid gap-3 md:grid-cols-2">
        <PartyCard kind="Trainee report" party={data.trainee} canOpen />
        {data.customer ? (
          <PartyCard kind="Customer report" party={data.customer} canOpen={cmp ? cmp.ref.canOpen : viewer.admin} />
        ) : (
          <div className="flex items-center rounded-card-lg border border-dashed border-border px-4 py-3.5 text-[13px] text-text-secondary sm:px-5">No customer report found yet.</div>
        )}
      </div>

      {!cmp ? (
        <div className="flex flex-col items-center justify-center rounded-card-lg border border-dashed border-border px-6 py-12 text-center">
          <Clock size={24} className="text-text-secondary" />
          <h2 className="mt-3 text-lg font-semibold text-text-primary">Compare pending</h2>
          <p className="mt-1 max-w-sm text-sm text-text-secondary">{data.pending}</p>
        </div>
      ) : (
        <>
          <Summary cmp={cmp} />
          <CompareView sections={cmp.sections} />
        </>
      )}
    </div>
  )
}

function PartyCard({ kind, party, canOpen }: { kind: string; party: CompareParty; canOpen: boolean }) {
  return (
    <div className="flex items-center justify-between gap-3 rounded-card-lg border border-border bg-card px-4 py-3 sm:px-5">
      <div className="min-w-0">
        <p className="text-[12px] font-medium text-text-muted">{kind}</p>
        <p className="mt-0.5 flex flex-wrap items-center gap-x-2 gap-y-1 text-[14.5px] font-semibold text-text-primary">
          <span>{party.name}</span>
          {party.reference && <span className="font-mono text-[12.5px] font-medium text-text-secondary">{party.reference}</span>}
          {party.status && <ReportStatusBadge status={party.status} />}
        </p>
      </div>
      {canOpen && (
        <Link href={`/reports/${party.reportId}/preview`} className="btn-secondary h-10 shrink-0 gap-1.5 px-3 text-[13px]" aria-label={`Preview ${kind.toLowerCase()}`}>
          <Eye size={15} />
          <span className="hidden sm:inline">Preview</span>
        </Link>
      )}
    </div>
  )
}

/** Plain labelled numbers (v591 style): agreement first, then what kind of differences. */
function Summary({ cmp }: { cmp: PairComparison }) {
  const gaps = cmp.sections.flatMap((s) => s.items).filter((i) => evidenceGap(i)).length
  const tiles = [
    { label: 'Trainee missed', value: cmp.missed, hint: 'Flagged on the customer report, passed by the trainee' },
    { label: 'Trainee extra', value: cmp.over, hint: 'Flagged by the trainee, passed on the customer report' },
    { label: 'Different grade', value: cmp.different, hint: 'Both flagged, at a different grade' },
    { label: 'Photo / note gaps', value: gaps, hint: 'Flagged on both, with its photo or note on one report only' },
  ]
  const verdicts = [
    { label: 'Recommendation', t: cmp.other.recommendation, c: cmp.ref.recommendation, differs: cmp.recommendationDiffers },
    { label: 'Overall condition', t: cmp.other.condition, c: cmp.ref.condition, differs: cmp.conditionDiffers },
  ]
  return (
    <section aria-label="Agreement" className="space-y-3">
      <div className="grid grid-cols-2 gap-px overflow-hidden rounded-card-lg border border-border bg-border lg:grid-cols-5">
        <div className="col-span-2 bg-card px-4 py-3.5 sm:px-5 lg:col-span-1">
          <p className="text-[12.5px] font-medium text-text-secondary">Agreement</p>
          <p className="mt-0.5 text-[26px] font-semibold leading-tight tracking-tight tabular-nums text-text-primary">
            {nf.format(cmp.matched)} <span className="text-[16px] font-medium text-text-secondary">of {nf.format(cmp.compared)} items</span>
          </p>
          <p className="text-[12.5px] tabular-nums text-text-muted">{pctText(cmp.agreement)} the same grade</p>
        </div>
        {tiles.map((t) => (
          <div key={t.label} className="bg-card px-4 py-3.5 sm:px-5" title={t.hint}>
            <p className="text-[12.5px] font-medium text-text-secondary">{t.label}</p>
            <p className={cn('mt-0.5 text-[26px] font-semibold leading-tight tracking-tight tabular-nums', t.value ? 'text-text-primary' : 'text-text-muted')}>{nf.format(t.value)}</p>
          </div>
        ))}
      </div>
      <div className="overflow-hidden rounded-card-lg border border-border bg-card">
        <div className="hidden grid-cols-[minmax(0,1fr)_minmax(0,1fr)_minmax(0,1fr)] gap-x-5 border-b border-border bg-subtle/50 px-5 py-1.5 text-[12px] font-semibold text-text-muted sm:grid">
          <span />
          <span>Trainee</span>
          <span>Customer report</span>
        </div>
        <ul className="divide-y divide-border">
          {verdicts.map((v) => (
            <li key={v.label} className={cn('grid grid-cols-2 gap-x-4 gap-y-1 px-4 py-2.5 text-[13.5px] sm:grid-cols-[minmax(0,1fr)_minmax(0,1fr)_minmax(0,1fr)] sm:gap-x-5 sm:px-5', v.differs && 'bg-chart-7/[0.07]')}>
              <span className="col-span-2 flex items-center gap-2 font-medium text-text-primary sm:col-span-1">
                {v.label}
                {v.differs && <span className="whitespace-nowrap rounded-full bg-chart-7/15 px-2 py-[2px] text-[11.5px] font-semibold text-chart-7">Differs</span>}
              </span>
              <Verdict side="Trainee" value={v.t} />
              <Verdict side="Customer" value={v.c} />
            </li>
          ))}
        </ul>
      </div>
    </section>
  )
}

function Verdict({ side, value }: { side: string; value: string | null }) {
  return (
    <span className="min-w-0 text-text-secondary">
      <span className="text-text-muted sm:hidden">{side}: </span>
      <span className={value ? 'font-semibold text-text-primary' : undefined}>{value ?? '–'}</span>
    </span>
  )
}
