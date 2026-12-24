import { cn } from '@/lib/utils'
import type { PayCar, PayDay, PayLine } from '@/lib/payroll'
import { B2B_ACCOUNTS } from '@/lib/b2b-accounts'
import { Logo } from '@/components/ui/Logo'
import { gradeLabel } from '@/components/operating-costs/categories'
import { carDay, paidDay } from '@/components/payroll/parts'

const money = (v: number) => `AED ${v.toLocaleString('en-AE', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`
const km = (v: number) => `${v.toLocaleString('en-AE', { maximumFractionDigits: 1 })} km`
/** Who the car was for: the report's customer, else the B2B account for an Alpha / Cash & Cars job. */
export const customerOf = (c: PayCar) =>
  c.customer?.trim() || (c.pkg === 'Alpha' ? B2B_ACCOUNTS.alpha.customerName : c.pkg === 'Cash & Cars' ? B2B_ACCOUNTS.cashandcars.customerName : null)
const LABEL = 'text-[10px] font-semibold uppercase tracking-[0.1em] text-[#8a8a8a]'

/**
 * One printable payslip (client sample, 22 Dec 2026): dark header, pay table with
 * the net band, the month day by day, then how the fuel was worked out. Always
 * light — it is paper. A month paid before is printed from its frozen figures.
 */
export function PayslipDoc({ line: l, cars, ledger = [], label, last = true }: { line: PayLine; cars: PayCar[]; ledger?: PayDay[]; label: string; last?: boolean }) {
  const trainee = l.payRole === 'trainee'
  const f = l.fuel
  const capped = l.fuelRecovery > l.fuelRecovered
  const earnings = l.baseSalary + l.commission + l.bonus
  const days = ledger.slice().sort((a, b) => a.date.localeCompare(b.date))
  return (
    <>
      <style>{'@page{margin:12mm 0;background:#fff}@page :first{margin:0}@media print{html,body,:root{background:#fff!important;color-scheme:light!important}}'}</style>
      <article className={cn('mx-auto w-full max-w-[210mm] overflow-hidden rounded-xl border border-[#e2e2de] bg-white text-[#0D1A1A] shadow-[0_8px_32px_rgba(0,0,0,0.08)] print:max-w-none print:rounded-none print:border-0 print:shadow-none', !last && 'break-after-page')}>
        <header className="flex flex-wrap items-center justify-between gap-5 bg-[#0D0D0D] px-6 py-6 text-white sm:px-10 print:px-[14mm]">
          <Logo variant="dark" sizes="440px" className="-my-9 -ml-5 h-36 w-[440px]" />
          <div className="text-left sm:text-right print:text-right">
            <h1 className="text-[26px] font-bold leading-none tracking-tight">Payslip</h1>
            <p className="mt-1.5 text-[13px] font-semibold text-white/90">{label}</p>
            {l.paidAt && <span className="mt-2 inline-block rounded-full bg-[#FFC600] px-2.5 py-0.5 text-[10.5px] font-bold uppercase tracking-[0.08em] text-[#0D0D0D]">Paid {paidDay(l.paidAt)}</span>}
          </div>
        </header>

        <div className="p-6 sm:p-10 print:px-[14mm] print:pb-[2mm] print:pt-[14mm]">
          <section className="grid grid-cols-2 gap-x-6 gap-y-4 rounded-lg bg-[#F5F5F4] px-5 py-4 text-[12.5px] sm:grid-cols-3 print:grid-cols-3">
            <div><p className={LABEL}>Employee</p><p className="mt-1 font-semibold">{l.name}</p></div>
            <div><p className={LABEL}>Pay period</p><p className="mt-1 font-semibold">{label}</p></div>
            <div><p className={LABEL}>Jobs done</p><p className="mt-1 font-semibold tabular-nums">{cars.length}</p></div>
          </section>

          <section className="mt-6">
            <p className={cn(LABEL, 'mb-2')}>Your pay</p>
            <table className="w-full border-collapse text-[13px]">
              <tbody>
                <Row label="Base pay" sub="Fixed monthly salary" value={money(l.baseSalary)} />
                <Row label="Commission" sub={trainee ? 'Shadow reports never earn commission' : `${l.cars} car${l.cars === 1 ? '' : 's'} × ${money(l.rate)}`} value={money(l.commission)} />
                {l.bonus > 0 && <Row label="Bonus" sub={l.reason ?? undefined} value={money(l.bonus)} />}
                <Row label="Total earnings" value={money(earnings)} bold />
                <Row
                  label="Fuel spend over your work allowance"
                  sub={l.alaan === null ? 'Card spend not entered yet, see how fuel is worked out below' : `Card spend ${money(l.alaan)} − allowed ${money(l.fuelCredit)}${l.fuelRecovered > 0 ? '' : ', so nothing taken off'}`}
                  value={l.fuelRecovered ? `− ${money(l.fuelRecovered)}` : money(0)}
                />
                {l.deduction > 0 && <Row label="Other deduction" sub={l.reason ?? undefined} value={`− ${money(l.deduction)}`} />}
                <tr className="bg-[#FFF8E0]">
                  <td className="border-l-4 border-[#FFC600] py-4 pl-4 text-[14px] font-bold">Net pay</td>
                  <td className="whitespace-nowrap py-4 pr-4 text-right text-[24px] font-bold tabular-nums">{money(l.net)}</td>
                </tr>
              </tbody>
            </table>
          </section>

          <section className="mt-8">
            <p className={cn(LABEL, 'mb-2')}>Day by day · {days.length} day{days.length === 1 ? '' : 's'}, {cars.length} job{cars.length === 1 ? '' : 's'}</p>
            {days.length === 0 ? (
              <p className="border-y border-[#e2e2de] py-3 pl-2 text-[11.5px] text-[#8a8a8a]">Nothing recorded for this month.</p>
            ) : (
              <div className="overflow-x-auto print:overflow-visible">
                <table className="w-full min-w-[620px] table-fixed border-collapse text-[10.5px] print:min-w-0">
                  <colgroup>
                    <col className="w-[11%]" /><col className="w-[31%]" /><col className="w-[17%]" /><col className="w-[12%]" /><col className="w-[9%]" /><col className="w-[20%]" />
                  </colgroup>
                  <thead>
                    <tr className="border-y border-[#e2e2de] bg-[#F5F5F4] text-left text-[9px] font-semibold uppercase tracking-[0.06em] text-[#8a8a8a]">
                      <th className="py-2 pl-2 pr-2">Date</th>
                      <th className="py-2 pr-2">Jobs and route</th>
                      <th className="py-2 pr-2 text-right">Odometer</th>
                      <th className="py-2 pr-2 text-right">Commission</th>
                      <th className="py-2 pr-2 text-right">Km</th>
                      <th className="py-2 pr-2 text-right">Fuel allowed</th>
                    </tr>
                  </thead>
                  <tbody>
                    {days.map((d) => {
                      const paid = d.paidKm ?? d.km
                      return (
                        <tr key={d.date} className="break-inside-avoid border-b border-[#efeee9]">
                          <td className="whitespace-nowrap py-1 pl-2 pr-2 align-top tabular-nums">{carDay(d.date)}</td>
                          <td className="py-1 pr-2 align-top">
                            {d.cars.length === 0 ? (
                              <span className="block text-[#8a8a8a]">No jobs</span>
                            ) : (
                              d.cars.map((c) => (
                                <span key={c.reportId} className="block leading-tight">
                                  {c.car}
                                  {customerOf(c) && <span className="text-[#8a8a8a]"> · {customerOf(c)}</span>}
                                </span>
                              ))
                            )}
                            <span className="mt-0.5 block text-[9.5px] leading-tight text-[#8a8a8a]">{d.chain || 'No route recorded'}</span>
                          </td>
                          <td className="py-1 pr-2 text-right align-top tabular-nums">
                            {d.odoStart != null && d.odoEnd != null ? (
                              <>
                                <span className="block">{d.odoStart.toLocaleString('en-AE')} → {d.odoEnd.toLocaleString('en-AE')}</span>
                                <span className="block text-[9.5px] text-[#8a8a8a]">{km(d.odoEnd - d.odoStart)}</span>
                              </>
                            ) : (
                              <span className="text-[#8a8a8a]">Not entered</span>
                            )}
                          </td>
                          <td className="whitespace-nowrap py-1 pr-2 text-right align-top tabular-nums">{money(d.commission)}</td>
                          <td className="whitespace-nowrap py-1 pr-2 text-right align-top tabular-nums">{km(paid)}</td>
                          <td className="whitespace-nowrap py-1 pr-2 text-right align-top tabular-nums">
                            <span className="block font-semibold">{money(d.allowance)}</span>
                            {paid > 0 && <span className="block text-[9.5px] text-[#8a8a8a]">{paid} km × {f.perKm.toFixed(4)}</span>}
                          </td>
                        </tr>
                      )
                    })}
                    <tr className="border-t-2 border-[#0D1A1A]">
                      <td colSpan={3} className="py-2 pl-2 text-[11.5px] font-bold">Total</td>
                      <td className="whitespace-nowrap py-2 pr-2 text-right text-[11px] font-bold tabular-nums">{money(l.commission)}</td>
                      <td className="whitespace-nowrap py-2 pr-2 text-right text-[11px] font-bold tabular-nums">{km(f.km)}</td>
                      <td className="whitespace-nowrap py-2 pr-2 text-right tabular-nums">
                        <span className="block text-[11px] font-bold">{money(l.fuelCredit)}</span>
                        <span className="block text-[9.5px] font-normal text-[#8a8a8a]">{f.km} km × {f.perKm.toFixed(4)}</span>
                      </td>
                    </tr>
                    <tr className="border-t border-[#efeee9]">
                      <td colSpan={5} className="py-1.5 pl-2 text-[11px]">Fuel spent on the company card (Alaan), whole month</td>
                      <td className="whitespace-nowrap py-1.5 pr-2 text-right text-[11px] tabular-nums">{l.alaan === null ? 'Not entered' : money(l.alaan)}</td>
                    </tr>
                    <tr className="border-t border-[#efeee9]">
                      <td colSpan={5} className="py-1.5 pl-2">
                        <span className="block text-[11px] font-bold">Taken off your pay</span>
                        <span className="block text-[11px] text-[#0D1A1A]">
                          {l.alaan === null ? 'Card spend not entered yet' : l.fuelRecovered > 0 ? (
                            <>Spent {money(l.alaan)} on the card − allowed {money(l.fuelCredit)} = <b>{money(l.fuelRecovered)}</b></>
                          ) : (
                            <>Spent {money(l.alaan)} on the card is not more than the allowed {money(l.fuelCredit)}, so nothing is taken off</>
                          )}
                        </span>
                      </td>
                      <td className="whitespace-nowrap py-1.5 pr-2 text-right text-[12px] font-bold tabular-nums">{money(l.fuelRecovered)}</td>
                    </tr>
                  </tbody>
                </table>
              </div>
            )}
          </section>

          <section className="mt-5 break-inside-avoid">
            <p className={cn(LABEL, 'mb-2')}>How your fuel is worked out</p>
            <div className="rounded-lg border border-[#e2e2de] px-5 py-3 text-[12px] leading-[1.45]">
              <p>The company card pays for your work fuel. This is how we work out how much fuel you are allowed.</p>
              <div className="mt-2.5 space-y-2">
                <Step n="1" t="We track your kilometres">
                  We use your odometer (you enter it every morning and every evening) and the Google Maps tracking of your trips to work out the distance you needed for work. This month: <b>{km(f.km)}</b>.
                </Step>
                <Step n="2" t="We work out your car’s mileage">
                  {f.pricePerLitre && f.kmPerLitre ? (
                    <>
                      We collect real-world data on your car. Each time, we record how much it costs to fill your {f.carLabel ?? 'car'} up to a full tank, and how many km you get until the tank is nearly empty. We do this many times. Across all of those fill-ups, this is how many km your car does on 1 litre:
                      <span className="mt-2 block overflow-hidden rounded-md border border-[#e2e2de]">
                        {/* Only the stored figure: the design's "best case" and "average" rows were made up from it. */}
                        <span className="flex items-baseline justify-between gap-3 bg-[#FFF8E0] px-3 py-1.5">
                          <span>
                            <b>Worst case</b> <span className="text-[#8a8a8a]">· hardest driving</span>
                          </span>
                          <span className="whitespace-nowrap tabular-nums">
                            {f.kmPerLitre} km on 1 litre<b> ← we use this</b>
                          </span>
                        </span>
                      </span>
                    </>
                  ) : (
                    <>We use a standard figure for your car.</>
                  )}
                </Step>
                <Step n="3" t="We work out what the fuel should cost, using the worst case">
                  {f.pricePerLitre && f.kmPerLitre ? (
                    <>
                      {gradeLabel(f.grade)} costs AED {f.pricePerLitre.toFixed(2)} a litre this month. AED {f.pricePerLitre.toFixed(2)} ÷ {f.kmPerLitre} km = <b>AED {f.perKm.toFixed(4)} per km</b>. Using the worst case keeps the cost per km on the high side, which is in your favour.
                    </>
                  ) : (
                    <>We use a standard rate of <b>AED {f.perKm.toFixed(4)} per km</b>.</>
                  )}
                </Step>
                <Step n="4" t="We set your allowance">
                  Kilometres × cost of 1 km. {km(f.km)} × AED {f.perKm.toFixed(4)} = <b>{money(l.fuelCredit)}</b>.
                </Step>
                <Step n="5" t="We compare it with the card">
                  {l.alaan === null ? (
                    'The card spend has not been entered yet, so nothing is taken off for now.'
                  ) : l.fuelRecovered > 0 ? (
                    <>The card paid {money(l.alaan)}. Your allowance is {money(l.fuelCredit)}. Anything above the allowance was for personal use, so the difference of <b>{money(l.fuelRecovered)}</b> is taken off your pay{capped ? ' (never more than you earned that month)' : ''}.</>
                  ) : (
                    <>The card paid {money(l.alaan)}. Your allowance is {money(l.fuelCredit)}, so <b>nothing is taken off</b>. Anything above the allowance is treated as personal use and taken off your pay.</>
                  )}
                </Step>
              </div>
            </div>
          </section>

          <footer className="mt-2 border-t border-[#e2e2de] pt-2 text-[9.5px] leading-snug text-[#8a8a8a]">
            Commission is paid on cars you led. Shadow reports earn none.{l.frozen && ' Figures are as on the day it was paid.'} · Crescent Car Check, Dubai, United Arab Emirates
          </footer>
        </div>
      </article>
    </>
  )
}

function Row({ label, sub, value, bold = false }: { label: string; sub?: string; value: string; bold?: boolean }) {
  return (
    <tr className={cn('border-b border-[#efeee9]', bold && 'border-b-0 border-t-2 border-t-[#0D1A1A]')}>
      <td className="py-2.5 pr-3 align-top">
        <span className={bold ? 'font-bold' : 'font-medium'}>{label}</span>
        {sub && <span className="mt-0.5 block text-[10.5px] leading-snug text-[#8a8a8a]">{sub}</span>}
      </td>
      <td className={cn('whitespace-nowrap py-2.5 text-right align-top tabular-nums', bold && 'font-bold')}>{value}</td>
    </tr>
  )
}

function Step({ n, t, children }: { n: string; t: string; children: React.ReactNode }) {
  return (
    <div className="flex items-start gap-3">
      <span className="mt-0.5 flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-[#0D0D0D] text-[11px] font-bold text-white">{n}</span>
      <p><b>{t}.</b> {children}</p>
    </div>
  )
}
