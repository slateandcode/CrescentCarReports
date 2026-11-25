import Link from 'next/link'
import { notFound } from 'next/navigation'
import { ArrowLeft } from 'lucide-react'
import { requireUser } from '@/lib/auth'
import { IS_DEMO } from '@/lib/env'
import { getPayslips, type PayCar, type PayLine } from '@/lib/payroll'
import { B2B_ACCOUNTS } from '@/lib/b2b-accounts'
import { Logo } from '@/components/ui/Logo'
import { PrintButton } from '@/components/alpha/PrintButton'
import { carDay, paidDay } from '@/components/payroll/parts'
import { cn } from '@/lib/utils'

export const metadata = { title: 'Payslip · Payroll' }
export const dynamic = 'force-dynamic'

const money = (v: number) => `AED ${v.toLocaleString('en-AE', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`
const km = (v: number) => `${v.toLocaleString('en-AE', { maximumFractionDigits: 1 })} km`

/**
 * Printable A4 payslips (same pattern as the Alpha invoice): one person, or
 * `all` — everyone on payroll that month, one payslip per printed page. The
 * document always renders light (it is paper); app chrome is `no-print`.
 * Admins can open any payslip; inspectors only their own.
 */
export default async function PayslipPage({ params, searchParams }: { params: Promise<{ staffId: string }>; searchParams: Promise<Record<string, string | undefined>> }) {
  const [session, { staffId }, sp] = await Promise.all([requireUser(), params, searchParams])
  const { id } = session
  // Payroll is the CEO's; everyone else (the manager too) sees only their own payslip.
  const admin = session.access === 'ceo'
  // Preview mode: the demo admin previewing My salary may open that inspector's payslip.
  const previewOwn = IS_DEMO && admin && sp.as === 'inspector'
  if (!admin && staffId !== id) notFound()
  if (staffId === 'all' && !admin) notFound()

  // An inspector's own payslip needs other people's reports to know who led each car (lib/payroll.ts).
  const data = await getPayslips(staffId, sp.m, { service: !admin })
  if (!data.slips.length) notFound()

  const back = admin && !previewOwn ? (staffId === 'all' ? `/payroll?m=${data.month}` : `/payroll?m=${data.month}&staff=${encodeURIComponent(staffId)}`) : `/my-salary?m=${data.month}`

  return (
    <div className="space-y-4 print:space-y-0">
      <div className="no-print flex flex-wrap items-center justify-between gap-3">
        <Link href={back} className="inline-flex min-h-9 items-center gap-1.5 text-[13px] font-semibold text-text-secondary hover:text-text-primary">
          <ArrowLeft size={16} /> {admin && !previewOwn ? 'Payroll' : 'My salary'}
        </Link>
        <PrintButton />
      </div>
      {data.slips.map((s, i) => (
        <Payslip key={s.line.id} line={s.line} cars={s.cars} label={data.label} last={i === data.slips.length - 1} />
      ))}
    </div>
  )
}

/** Who the car was for: the report's customer, else the B2B account for an Alpha / Cash & Cars job. */
const customerOf = (c: PayCar) =>
  c.customer?.trim() || (c.pkg === 'Alpha' ? B2B_ACCOUNTS.alpha.customerName : c.pkg === 'Cash & Cars' ? B2B_ACCOUNTS.cashandcars.customerName : null)

function Payslip({ line: l, cars, label, last }: { line: PayLine; cars: PayCar[]; label: string; last: boolean }) {
  const trainee = l.payRole === 'trainee'
  // Every completed inspection this month (client payslip "Inspections completed"), commission or not.
  const completed = cars.length
  // The recovery net actually took (capped at gross) — shown wherever it reads as deducted.
  const capped = l.fuelRecovery > l.fuelRecovered
  const rows: { label: string; sub?: string; value: string; tone?: 'plus' | 'minus' }[] = [
    { label: 'Base salary', sub: 'Monthly, fixed', value: money(l.baseSalary) },
    {
      label: 'Commission',
      sub: trainee ? 'Trainee — shadow reports never earn commission' : `${l.cars} car${l.cars === 1 ? '' : 's'} × ${money(l.rate)} as primary inspector`,
      value: money(l.commission),
      tone: 'plus',
    },
    { label: 'Bonus', sub: l.bonus ? (l.reason ?? undefined) : undefined, value: money(l.bonus), tone: 'plus' },
    { label: 'Deductions', sub: l.deduction && !l.bonus ? (l.reason ?? undefined) : undefined, value: l.deduction ? `− ${money(l.deduction)}` : money(0), tone: 'minus' },
    {
      label: 'Recover from salary',
      sub:
        l.alaan === null
          ? `Alaan fuel spend not entered — nothing recovered (justified business fuel ${money(l.fuelCredit)})`
          : `Alaan fuel spend ${money(l.alaan)} vs justified business fuel ${money(l.fuelCredit)}${capped ? ` · ${money(l.fuelRecovery)} over justified fuel; capped at gross` : ''}`,
      // Net = max(0, gross − recovery): the deduction never takes pay below zero.
      value: l.fuelRecovered ? `− ${money(l.fuelRecovered)}` : money(0),
      tone: 'minus',
    },
  ]
  const f = l.fuel

  return (
    <article
      className={cn(
        'mx-auto w-full max-w-[210mm] rounded-xl border border-[#e2e2de] bg-white p-6 text-[#0D1A1A] shadow-[0_8px_32px_rgba(0,0,0,0.08)] sm:p-12 print:max-w-none print:rounded-none print:border-0 print:p-[16mm] print:shadow-none',
        !last && 'break-after-page',
      )}
    >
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
          <h1 className="text-[28px] font-bold tracking-tight text-[#103C3B]">Payslip</h1>
          <p className="mt-1 text-[13px] font-semibold">{label}</p>
          <p className={cn('mt-2 text-[11.5px] font-bold uppercase tracking-[0.08em]', l.paidAt ? 'text-[#1F8A4C]' : 'text-[#B88600]')}>
            {l.paidAt ? `Paid ${paidDay(l.paidAt)}` : 'Not paid yet'}
          </p>
          {l.frozen && <p className="mt-1 text-[11px] text-[#8a8a8a]">Figures as on the day it was paid</p>}
        </div>
      </header>

      <section className="grid grid-cols-1 gap-6 py-6 text-[13px] sm:grid-cols-2 print:grid-cols-2">
        <div>
          <p className="text-[10.5px] font-semibold uppercase tracking-[0.08em] text-[#8a8a8a]">Employee</p>
          <p className="mt-1.5 text-[15px] font-semibold">{l.name}</p>
          <p className="mt-1 text-[#525252]">{trainee ? 'Trainee' : l.admin ? 'Admin' : 'Inspector'}</p>
        </div>
        <dl className="grid grid-cols-[auto_1fr] gap-x-6 gap-y-1.5 sm:justify-self-end print:justify-self-end">
          <dt className="text-[#8a8a8a]">Pay period</dt>
          <dd className="text-right font-semibold">{label}</dd>
          <dt className="text-[#8a8a8a]">Completed inspections</dt>
          <dd className="text-right font-semibold tabular-nums">{completed}</dd>
          <dt className="text-[#8a8a8a]">{trainee ? 'Shadow cars' : 'Eligible cars'}</dt>
          <dd className="text-right font-semibold tabular-nums">{trainee ? l.shadowCars : l.cars}</dd>
          {!trainee && (
            <>
              <dt className="text-[#8a8a8a]">Rate per car</dt>
              <dd className="text-right font-semibold tabular-nums">{money(l.rate)}</dd>
            </>
          )}
          <dt className="text-[#8a8a8a]">Business km</dt>
          <dd className="text-right font-semibold tabular-nums">{km(f.km)}</dd>
          <dt className="text-[#8a8a8a]">Justified business fuel</dt>
          <dd className="text-right font-semibold tabular-nums">{money(l.fuelCredit)}</dd>
        </dl>
      </section>

      <table className="w-full border-collapse text-[13px]">
        <tbody>
          {rows.map((r) => (
            <tr key={r.label} className="border-t border-[#efeee9]">
              <td className="w-6 py-3 align-top text-[#8a8a8a]">{r.tone === 'plus' ? '+' : r.tone === 'minus' ? '−' : ''}</td>
              <td className="py-3">
                <p className="font-semibold">{r.label}</p>
                {r.sub && <p className="mt-0.5 text-[11.5px] text-[#8a8a8a]">{r.sub}</p>}
              </td>
              <td className="py-3 text-right align-top tabular-nums">{r.value}</td>
            </tr>
          ))}
          <tr className="border-t-2 border-[#0D1A1A]">
            <td className="py-3 text-[#8a8a8a]">=</td>
            <td className="py-3 text-[15px] font-bold">Net payable</td>
            <td className="py-3 text-right text-[15px] font-bold tabular-nums">{money(l.net)}</td>
          </tr>
        </tbody>
      </table>

      <section className="mt-8">
        <p className="mb-2 text-[10.5px] font-semibold uppercase tracking-[0.08em] text-[#8a8a8a]">
          Inspections completed · {completed}
          {!trainee && completed > 0 ? ` · ${l.cars} earned commission` : ''}
        </p>
        {completed === 0 ? (
          <p className="border-y border-[#e2e2de] py-3 pl-2 text-[11.5px] text-[#8a8a8a]">No completed inspections recorded for this month.</p>
        ) : (
          <table className="w-full border-collapse text-[11.5px]">
            <thead>
              <tr className="border-y border-[#e2e2de] bg-[#f5f5f4] text-left text-[9.5px] font-semibold uppercase tracking-[0.08em] text-[#8a8a8a]">
                <th className="py-2 pl-2">Date</th>
                <th className="py-2">Car</th>
                <th className="py-2">Customer</th>
                <th className="py-2 pr-2 text-right">Commission</th>
              </tr>
            </thead>
            <tbody>
              {cars
                .slice()
                .sort((a, b) => a.date.localeCompare(b.date))
                .map((c) => (
                  <tr key={c.reportId} className="break-inside-avoid border-b border-[#efeee9]">
                    <td className="py-1.5 pl-2 align-top tabular-nums">{carDay(c.date)}</td>
                    <td className="py-1.5 align-top">{c.car}</td>
                    <td className="py-1.5 align-top">
                      {customerOf(c) ?? '–'}
                      {c.area && <span className="block text-[10.5px] text-[#8a8a8a]">{c.area}</span>}
                    </td>
                    <td className="py-1.5 pr-2 text-right align-top tabular-nums">
                      {c.commission !== null ? (
                        money(c.commission)
                      ) : (
                        <span className="text-[#8a8a8a]">{c.ledBy ? `Shadow · led by ${c.ledBy.split(' ')[0]}` : 'No commission'}</span>
                      )}
                    </td>
                  </tr>
                ))}
            </tbody>
          </table>
        )}
      </section>

      <section className="mt-8 break-inside-avoid">
        <p className="mb-2 text-[10.5px] font-semibold uppercase tracking-[0.08em] text-[#8a8a8a]">Fuel reconciliation</p>
        <table className="w-full border-collapse text-[11.5px]">
          <tbody>
            <tr className="border-y border-[#e2e2de]">
              <td className="py-1.5 pl-2">Business km</td>
              <td className="py-1.5 pr-2 text-right tabular-nums">
                {km(f.km)}
                {f.estimatedKm > 0 ? ` (${km(f.estimatedKm)} estimated at 90 km per job)` : ''}
              </td>
            </tr>
            <tr className="border-b border-[#efeee9]">
              <td className="py-1.5 pl-2">Justified business fuel</td>
              <td className="py-1.5 pr-2 text-right tabular-nums">
                {km(f.km)} × AED {f.perKm.toFixed(2)} / km = {money(l.fuelCredit)}
                {f.pricePerLitre && f.kmPerLitre ? (
                  <span className="block text-[11px] text-[#8a8a8a]">
                    AED {f.pricePerLitre.toFixed(2)} a litre ÷ {f.kmPerLitre} km per litre
                  </span>
                ) : null}
              </td>
            </tr>
            <tr className="border-b border-[#efeee9]">
              <td className="py-1.5 pl-2">Alaan fuel spend</td>
              <td className="py-1.5 pr-2 text-right tabular-nums">{l.alaan === null ? 'Not entered' : money(l.alaan)}</td>
            </tr>
            <tr className="border-b border-[#efeee9]">
              <td className="py-1.5 pl-2 font-semibold">Recover from salary</td>
              <td className="py-1.5 pr-2 text-right font-semibold tabular-nums">
                {l.fuelRecovered ? `− ${money(l.fuelRecovered)}` : money(0)}
                {capped && <span className="block text-[10.5px] font-normal text-[#8a8a8a]">{money(l.fuelRecovery)} over justified fuel; capped at gross</span>}
              </td>
            </tr>
          </tbody>
        </table>
      </section>

      <footer className="mt-10 border-t border-[#e2e2de] pt-4 text-[11px] leading-relaxed text-[#8a8a8a]">
        Commission is paid only on cars where you were the primary inspector; a car shared with a trainee counts once. Trainee and shadow reports never earn
        commission. Net payable = gross pay − recover from salary, never below zero. Recovery = Alaan fuel spend − justified business fuel
        (business km × your car’s fuel rate), never below zero.
      </footer>
    </article>
  )
}
