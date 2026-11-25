import Link from 'next/link'
import { notFound } from 'next/navigation'
import { ArrowLeft } from 'lucide-react'
import { requireAdmin } from '@/lib/auth'
import { dubaiToday, getMarketingOverview } from '@/lib/marketing'
import { Logo } from '@/components/ui/Logo'
import { PrintButton } from '@/components/alpha/PrintButton'
import { AutoPrint } from '@/components/report-document/AutoPrint'
import { MONTHLY_NOTE, googleMonthlyCalculation, googleMonthlySummary } from '@/components/marketing/monthly'
import { aed } from '@/components/marketing/ui'
import { cn } from '@/lib/utils'

export const metadata = { title: 'Google monthly performance · Marketing' }
export const dynamic = 'force-dynamic'

const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December']
const nextMonth = (ym: string) => {
  const i = Number(ym.slice(0, 4)) * 12 + Number(ym.slice(5, 7))
  return `${Math.floor(i / 12)}-${String((i % 12) + 1).padStart(2, '0')}`
}

/**
 * Printable A4 "Google monthly performance" (client mockup v456
 * downloadGoogleMonthlyPdf), same pattern as the payslip and Alpha invoice:
 * the document renders light (it is paper), app chrome is `no-print`, and
 * "Print / save PDF" — or `?print=1`, from the channel page's Download PDF —
 * opens the browser's print dialog.
 */
export default async function GoogleMonthlyPage({ params, searchParams }: { params: Promise<{ channel: string }>; searchParams: Promise<Record<string, string | undefined>> }) {
  const [session, { channel }, sp] = await Promise.all([requireAdmin(), params, searchParams])
  // Per-job commission is pay — the CEO's to see (v456); trip cost still includes it.
  const ceo = session.access === 'ceo'
  if (channel !== 'google') notFound()
  const current = dubaiToday().slice(0, 7)
  const ym = /^\d{4}-(0[1-9]|1[0-2])$/.test(sp.m ?? '') && sp.m! <= current ? sp.m! : current
  const label = `${MONTHS[Number(ym.slice(5, 7)) - 1]} ${ym.slice(0, 4)}`
  const data = await getMarketingOverview({ start: `${ym}-01`, end: `${nextMonth(ym)}-01`, previous: null, year: Number(ym.slice(0, 4)) }, { jobs: true })
  const m = data.channels.google
  const cars = data.jobs.filter((j) => j.channel === 'google' && j.counted)
  const fmtD = (d: string) => new Date(`${d}T12:00:00+04:00`).toLocaleDateString('en-GB', { day: 'numeric', month: 'short' })
  const back = `/marketing/channel/google?period=month&m=${ym}`

  return (
    <div className="space-y-4 print:space-y-0">
      {sp.print === '1' && <AutoPrint />}
      <div className="no-print flex flex-wrap items-center justify-between gap-3">
        <Link href={back} className="inline-flex items-center gap-1.5 text-[13px] font-semibold text-text-secondary hover:text-text-primary">
          <ArrowLeft size={16} /> Google · {label}
        </Link>
        <PrintButton />
      </div>

      <article className="mx-auto w-full max-w-[210mm] rounded-xl border border-[#e2e2de] bg-white p-6 text-[#0D1A1A] shadow-[0_8px_32px_rgba(0,0,0,0.08)] sm:p-12 print:max-w-none print:rounded-none print:border-0 print:p-[16mm] print:shadow-none">
        <header className="flex flex-wrap items-start justify-between gap-6 border-b border-[#e2e2de] pb-6">
          <div>
            <Logo variant="light" className="h-14 w-[190px]" />
            <p className="mt-3 text-[12px] leading-relaxed text-[#525252]">
              Crescent Car Check
              <br />
              Dubai, United Arab Emirates
            </p>
          </div>
          <div className="text-right">
            <h1 className="text-[24px] font-bold leading-tight tracking-tight text-[#103C3B]">Google monthly performance</h1>
            <p className="mt-1 text-[13px] font-semibold">{label}</p>
            <p className="mt-2 text-[11.5px] text-doc-muted">Google Ads · enquiries, inspections, revenue and costs</p>
          </div>
        </header>

        <section className="py-6">
          <p className="mb-2 text-[10.5px] font-semibold uppercase tracking-[0.08em] text-doc-muted">Summary</p>
          <table className="w-full border-collapse text-[12.5px]">
            <tbody>
              {googleMonthlySummary(m).map((l) => (
                <tr key={l.label} className={cn('border-t border-[#efeee9]', l.label === 'Contribution profit' && 'border-t-2 border-[#0D1A1A]')}>
                  <td className="py-1.5 pl-2">
                    <span className={cn(l.label === 'Contribution profit' ? 'font-bold' : 'font-medium')}>{l.label}</span>
                    {l.note && <span className="ml-2 text-[11px] text-doc-muted">{l.note}</span>}
                  </td>
                  <td className={cn('py-1.5 pr-2 text-right tabular-nums', l.label === 'Contribution profit' ? 'font-bold' : 'font-semibold')}>{l.value}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </section>

        <section className="break-inside-avoid">
          <p className="mb-2 text-[10.5px] font-semibold uppercase tracking-[0.08em] text-doc-muted">Contribution profit calculation</p>
          <table className="w-full border-collapse text-[12.5px]">
            <tbody>
              {googleMonthlyCalculation(m, ceo).flatMap((s, i) => [
                ...(s.title
                  ? [
                      <tr key={`t${i}`}>
                        <td colSpan={2} className="pb-1 pl-2 pt-3 text-[10px] font-semibold uppercase tracking-[0.08em] text-doc-muted">
                          {s.title}
                        </td>
                      </tr>,
                    ]
                  : []),
                ...s.lines.map((l) => {
                  const result = l.label === 'Contribution profit'
                  const total = l.label.startsWith('Total') || l.label === 'Google revenue'
                  return (
                    <tr key={`${i}-${l.label}`} className={cn('border-t border-[#efeee9]', result && 'border-t-2 border-[#0D1A1A]')}>
                      <td className="py-1.5 pl-2">
                        <span className={cn(result ? 'text-[14px] font-bold' : total ? 'font-semibold' : 'font-medium')}>{l.label}</span>
                        {l.note && <span className="ml-2 text-[11px] text-doc-muted">{l.note}</span>}
                      </td>
                      <td className={cn('py-1.5 pr-2 text-right tabular-nums', result ? 'text-[14px] font-bold' : 'font-semibold')}>{l.value}</td>
                    </tr>
                  )
                }),
              ])}
            </tbody>
          </table>
        </section>

        {cars.length > 0 && (
          <section className="mt-8">
            <p className="mb-2 text-[10.5px] font-semibold uppercase tracking-[0.08em] text-doc-muted">Google inspections counted · {cars.length}</p>
            {/* Phones scroll this wide table sideways; print shows it whole. */}
            <div className="-mx-1 overflow-x-auto px-1 print:mx-0 print:overflow-visible print:px-0">
            <table className="w-full min-w-[520px] border-collapse text-[11px] print:min-w-0">
              <thead>
                <tr className="border-y border-[#e2e2de] bg-[#f5f5f4] text-left text-[9px] font-semibold uppercase tracking-[0.08em] text-doc-muted">
                  <th className="py-2 pl-2">Date</th>
                  <th className="py-2">Report · inspector</th>
                  <th className="py-2">Package</th>
                  <th className="py-2 text-right">Paid</th>
                  <th className="py-2 text-right">Travel</th>
                  {ceo && <th className="py-2 text-right">Fuel</th>}
                  {ceo && <th className="py-2 text-right">Commission</th>}
                  <th className="py-2 pr-2 text-right">Trip cost</th>
                </tr>
              </thead>
              <tbody>
                {cars.map((j) => (
                  <tr key={j.id} className="break-inside-avoid border-b border-[#efeee9]">
                    <td className="py-1.5 pl-2 tabular-nums">{fmtD(j.date)}</td>
                    <td className="py-1.5">
                      {j.report ?? j.id} <span className="text-doc-muted">· {j.inspector ?? 'Unassigned'}</span>
                    </td>
                    <td className="py-1.5">{j.pkg}</td>
                    <td className="py-1.5 text-right tabular-nums">{aed(j.revenue)}</td>
                    <td className="py-1.5 text-right tabular-nums">{j.cost ? `${j.cost.km.toLocaleString('en-AE', { maximumFractionDigits: 1 })} km${j.cost.kmEstimated ? '*' : ''}` : '–'}</td>
                    {ceo && <td className="py-1.5 text-right tabular-nums">{j.cost ? aed(j.cost.fuel) : '–'}</td>}
                    {ceo && <td className="py-1.5 text-right tabular-nums">{j.cost ? aed(j.cost.commission) : '–'}</td>}
                    <td className="py-1.5 pr-2 text-right tabular-nums">{j.cost ? aed(j.cost.trip) : '–'}</td>
                  </tr>
                ))}
              </tbody>
              <tfoot>
                <tr className="font-semibold">
                  <td colSpan={3} className="py-2 pl-2">
                    Total
                  </td>
                  <td className="py-2 text-right tabular-nums">{aed(m.revenue)}</td>
                  <td className="py-2 text-right tabular-nums">{Math.round(m.km).toLocaleString('en-AE')} km</td>
                  {ceo && <td className="py-2 text-right tabular-nums">{aed(m.fuel)}</td>}
                  {ceo && <td className="py-2 text-right tabular-nums">{aed(m.commission)}</td>}
                  <td className="py-2 pr-2 text-right tabular-nums">{aed(m.fuel + m.commission)}</td>
                </tr>
              </tfoot>
            </table>
            </div>
            {m.estimatedCars > 0 && <p className="mt-1.5 text-[10.5px] text-doc-muted">* No route recorded on the report — 90 km estimated.</p>}
          </section>
        )}

        <footer className="mt-10 border-t border-[#e2e2de] pt-4 text-[11px] leading-relaxed text-doc-muted">
          {MONTHLY_NOTE} Cars, customers and revenue count paid Google jobs from new customers inspected in {label}; inquiries are the Google leads logged that month.
        </footer>
      </article>
    </div>
  )
}
