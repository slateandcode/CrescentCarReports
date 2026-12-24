import Link from 'next/link'
import { ArrowDown, ChevronDown } from 'lucide-react'
import { cn } from '@/lib/utils'
import { ALAAN_FROM } from '@/lib/alaan-types'
import { dubaiToday, type PayDay, type PayHistoryRow, type PayLine, type PayTotals } from '@/lib/payroll'
import { BTN_SECONDARY } from '@/components/business/PageHeader'
import { Adjustments, DASH, PaidBar, PaidPill, Signed, TD, TH, aed, aed0, paidDifference } from './parts'
import { PaidButton } from './PaidButton'
import { MarkAllPaid } from './MarkAllPaid'
import { PaySettings } from './PaySettings'
import { DailyLedger } from './DailyLedger'
import { AlaanEntryCells } from './AlaanEntry'
import { PayInput, PayRowEditor } from './PayrollCells'

/** Business → Payroll views (Figma "Payroll", 120:2) and My salary. Server components. */

const nf = new Intl.NumberFormat('en-AE', { maximumFractionDigits: 0 })
const nf1 = new Intl.NumberFormat('en-AE', { maximumFractionDigits: 1 })
const km = (v: number) => `${nf1.format(v)} km`
const plural = (n: number, one: string) => `${nf.format(n)} ${one}${n === 1 ? '' : 's'}`
/** "AED 0.18 / km · Sunny 2021" — the rate behind the fuel credit (per-km rates keep their fils). */
const rateText = (l: PayLine) =>
  `AED ${l.fuel.perKm.toFixed(2)} / km${l.fuel.pricePerLitre && l.fuel.kmPerLitre ? ` = AED ${l.fuel.pricePerLitre.toFixed(2)} a litre ÷ ${l.fuel.kmPerLitre} km/L` : ''}${l.fuel.rateIsDefault ? ' (default rate)' : l.fuel.carLabel ? ` · ${l.fuel.carLabel}` : ''}`
/** A plain "How this is worked out" disclosure: the rules sit behind it, not in paragraphs. */
function Rules({ summary = 'How this is worked out', children }: { summary?: string; children: React.ReactNode }) {
  return (
    <details className="group border-t border-border">
      <summary className="flex min-h-11 cursor-pointer list-none items-center gap-1.5 px-5 py-2.5 text-[12.5px] font-semibold text-text-secondary hover:text-text-primary sm:px-[22px] [&::-webkit-details-marker]:hidden">
        {summary}
        <ChevronDown size={14} className="transition-transform group-open:rotate-180" aria-hidden />
      </summary>
      <ul className="list-disc space-y-1 px-5 pb-4 pl-9 text-[12px] leading-snug text-text-secondary sm:px-[22px] sm:pl-[38px]">{children}</ul>
    </details>
  )
}

// ── Summary strip ────────────────────────────────────────────────────────────

/**
 * One figure in the summary panel: a label, a whole-dirham number and a short
 * note. `op` is the arithmetic the strip spells out (+ = −), set before the
 * label; `hero` is the payout — the figure the month is about.
 */
function Cell({
  op,
  label,
  value,
  note,
  hero = false,
  alert = false,
  children,
  className,
}: {
  op?: '+' | '=' | '−'
  label: string
  value: string
  note: string
  hero?: boolean
  /** Money still owed: the value in red. */
  alert?: boolean
  children?: React.ReactNode
  className?: string
}) {
  return (
    <div className={cn('flex min-w-0 flex-col bg-card', className)}>
      <div className={cn('flex flex-1 flex-col px-4 py-4 sm:px-5 xl:px-4', hero && 'bg-chart-1/[0.06]')}>
        <p className="flex items-baseline gap-1.5 text-[13px] font-medium leading-tight text-text-secondary">
          {op && (
            <span aria-hidden className="w-3 shrink-0 text-center text-[14px] font-semibold text-text-secondary">
              {op}
            </span>
          )}
          <span className="min-w-0">{label}</span>
        </p>
        <p
          className={cn(
            'mt-1.5 whitespace-nowrap font-semibold leading-none tracking-tight tabular-nums',
            hero ? 'text-[30px] sm:text-[32px]' : 'text-[22px] sm:text-[24px]',
            alert ? 'text-fail' : 'text-text-primary',
          )}
        >
          {value}
        </p>
        {children}
        <p className="mt-auto pt-2 text-[12px] leading-snug text-text-secondary">{note}</p>
      </div>
    </div>
  )
}

/**
 * One panel, in the client's order: base + commission = payout − fuel; then
 * total staff cost and what is still to pay. Whole dirhams throughout. Phones:
 * two figures a row, the payout and the outstanding figure full width.
 */
export function SummaryStrip({ totals }: { totals: PayTotals }) {
  const t = totals
  const adj = t.adjustments
  const payoutNote = adj > 0 ? `incl. ${aed0(adj)} bonus` : adj < 0 ? `incl. − ${aed0(-adj)} deductions` : 'Base + commission'
  return (
    <section
      aria-label="Payroll this month"
      className="grid grid-cols-2 gap-px overflow-hidden rounded-card-lg border border-border bg-border lg:grid-cols-3 xl:grid-cols-[1fr_1fr_1.2fr_1fr_1fr_1.1fr]"
    >
      <Cell label="Base salaries" value={aed0(t.base)} note={`${nf.format(t.people)} staff`} />
      <Cell op="+" label="Commissions" value={aed0(t.commission)} note={`${plural(t.cars, 'car')} led`} />
      <Cell op="=" hero className="col-span-2 lg:col-span-1" label="Payroll payout" value={aed0(t.gross)} note={payoutNote} />
      <Cell op="−" label="Recover from salary" value={t.fuelRecovered ? aed0(t.fuelRecovered) : DASH} note="Alaan above justified fuel" />
      <Cell label="Total staff cost" value={aed0(t.staffCost)} note="Payroll + fuel" />
      <Cell
        className="col-span-2 lg:col-span-1"
        label="Outstanding payroll"
        value={aed0(t.outstanding)}
        alert={t.outstanding > 0}
        note={t.net > 0 ? `${aed0(t.paid)} of ${aed0(t.net)} paid` : 'Nothing to pay yet'}
      >
        <PaidBar paid={t.paid} total={t.net} className="mt-2.5" />
      </Cell>
    </section>
  )
}

// ── All staff ────────────────────────────────────────────────────────────────

const personHref = (id: string, month: string) => `/payroll?m=${month}&staff=${encodeURIComponent(id)}`
const slipHref = (id: string, month: string) => `/payroll/payslip/${encodeURIComponent(id)}?m=${month}`

/** "Admin", "Inspector", "Trainee", "Pay not set up". */
const roleShort = (l: PayLine) => (!l.configured ? 'Pay not set up' : l.payRole === 'trainee' ? 'Trainee' : l.admin ? 'Admin' : 'Inspector')

/** Fuel to recover: the amount deducted, or "–" when nothing (the Alaan figure says when it isn't entered). */
function FuelValue({ l }: { l: PayLine }) {
  if (!(l.fuelRecovery > 0)) return <span className="text-text-muted">{DASH}</span>
  return <span className="text-fail">− {aed0(l.fuelRecovered)}</span>
}

/** One figure in a person's grid: a small label, the value (or its input), and a short note. */
function StaffFig({ label, children, note, muted = false }: { label: string; children: React.ReactNode; note?: string; muted?: boolean }) {
  return (
    <div className="flex min-w-0 flex-col bg-card px-4 py-3.5 sm:px-5">
      <p className="text-[12px] font-medium text-text-secondary">{label}</p>
      <div className={cn('mt-1.5 text-[18px] font-semibold leading-tight tracking-tight tabular-nums', muted ? 'text-text-muted' : 'text-text-primary')}>{children}</div>
      {note && <p className="mt-auto pt-1.5 text-[11.5px] leading-snug text-text-secondary">{note}</p>}
    </div>
  )
}

/**
 * The month's staff, one roomy card per person (Fahad, after the client's
 * v591: "bigger sections, more breathing room") instead of a fourteen-column
 * table. Each card leads with the person and their net payable, paid status and
 * payslip; underneath, every figure behind it in a grid — base salary, rate per
 * car, bonus and deductions are inputs for the CEO that save on blur / Enter
 * (client v456). A totals card closes the list.
 */
export function PayrollStaff({
  lines,
  totals,
  month,
  monthShort,
  editable = false,
}: {
  lines: PayLine[]
  totals: PayTotals
  month: string
  monthShort: string
  editable?: boolean
}) {
  const deductions = Math.round(lines.reduce((a, l) => a + l.deduction, 0) * 100) / 100
  const first = (l: PayLine) => l.name.split(' ')[0]
  const shadow = lines.filter((l) => l.payRole === 'trainee' && l.shadowCars > 0)
  const noAlaan = lines.filter((l) => l.alaan === null && l.fuel.km > 0)

  return (
    <section aria-label={`${monthShort} payroll`} className="space-y-4">
      <div className="flex flex-wrap items-end justify-between gap-x-4 gap-y-3">
        <div className="min-w-0">
          <h2 className="text-lg font-semibold leading-tight text-text-primary">{monthShort} payroll</h2>
          <p className="mt-1 text-[13px] leading-snug text-text-secondary">
            {editable ? 'Edits save when you leave the field. Open a name for their month.' : 'Open a name for their month and payslip.'}
          </p>
        </div>
        {/* PaidButton's rules: pay set up, not paid yet, and a month that has started (the action refuses later ones). */}
        {editable && month <= dubaiToday().slice(0, 7) && (
          <MarkAllPaid people={lines.filter((l) => l.configured && !l.paidAt).map((l) => ({ id: l.id, name: l.name, net: l.net }))} month={month} monthShort={monthShort} />
        )}
      </div>

      {lines.length === 0 && (
        <p className="rounded-card-lg border border-border bg-card px-5 py-10 text-center text-[13px] text-text-secondary">
          Nobody on payroll yet — active inspectors appear here automatically.
        </p>
      )}

      {lines.map((l) => {
        const diff = paidDifference(l)
        const trainee = l.payRole === 'trainee'
        const card = (
          <article key={l.id} className="overflow-hidden rounded-card-lg border border-border bg-card">
            <div className="flex flex-wrap items-center justify-between gap-x-6 gap-y-4 px-5 py-5 sm:px-6">
              <Link href={personHref(l.id, month)} className="group/name flex min-w-0 items-center gap-3.5">
                <span aria-hidden className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full bg-subtle text-[15px] font-semibold text-text-primary">
                  {l.name.charAt(0)}
                </span>
                <span className="min-w-0">
                  <span className="block truncate text-[17px] font-semibold leading-tight text-text-primary group-hover/name:underline">{l.name}</span>
                  <span className="mt-0.5 block text-[13px] text-text-secondary">
                    {roleShort(l)}
                    {l.configured && !trainee ? ` · AED ${nf.format(l.rate)} per car` : ''}
                  </span>
                </span>
              </Link>
              <div className="flex flex-wrap items-center gap-x-5 gap-y-3">
                <div className="text-right">
                  <p className="text-[12px] font-medium text-text-secondary">Net payable · {monthShort}</p>
                  <p className="text-[26px] font-semibold leading-tight tracking-tight text-text-primary tabular-nums">{aed0(l.net)}</p>
                  <p className="text-[12px] text-text-secondary tabular-nums">Gross {aed0(l.gross)}</p>
                </div>
                {l.configured || l.paidAt ? (
                  <span className="inline-flex items-center gap-1.5">
                    <PaidButton staffId={l.id} month={month} paidAt={l.paidAt} size="md" />
                    <Link
                      href={slipHref(l.id, month)}
                      aria-label={`${l.name}’s ${monthShort} payslip`}
                      title="Payslip PDF"
                      className="inline-flex h-11 w-11 items-center justify-center rounded-input border border-border text-chart-1 transition-colors hover:bg-subtle"
                    >
                      <ArrowDown size={16} strokeWidth={2.5} />
                    </Link>
                  </span>
                ) : (
                  <Link href={personHref(l.id, month)} className={BTN_SECONDARY}>
                    Set up pay →
                  </Link>
                )}
              </div>
              {diff && <p className="w-full text-right text-[12px] font-medium leading-snug text-attention">{diff}</p>}
            </div>

            {/* Ten figures: 2 × 5 from lg, 5 × 2 below — no half-empty row. */}
            <div className="grid grid-cols-2 gap-px border-t border-border bg-border lg:grid-cols-5">
              <StaffFig label="Base salary" note="Monthly, fixed">
                {editable ? (
                  <PayInput field="salary" initial={l.baseSalary} label={`${first(l)}’s base salary (AED)`} placeholder={l.configured ? '0' : 'Set'} className="w-[132px]" />
                ) : l.configured ? (
                  aed0(l.baseSalary)
                ) : (
                  DASH
                )}
              </StaffFig>
              <StaffFig label={trainee ? 'Shadow cars' : 'Cars led'} note={trainee ? 'Never paid as commission' : 'As primary inspector'} muted={trainee}>
                {nf.format(trainee ? l.shadowCars : l.cars)}
              </StaffFig>
              <StaffFig label="Rate / car" note={trainee ? 'Trainees earn none' : 'From this month on'} muted={trainee}>
                {trainee ? 'None' : editable ? <PayInput field="rate" initial={l.rate} label={`${first(l)}’s rate per car (AED)`} className="w-[132px]" /> : l.configured ? aed(l.rate) : DASH}
              </StaffFig>
              <StaffFig label="Commission" note={l.commission ? `${nf.format(l.cars)} × AED ${nf.format(l.rate)}` : undefined} muted={!l.commission}>
                {l.commission ? aed0(l.commission) : DASH}
              </StaffFig>
              <StaffFig label="Bonus" note={`${monthShort} only`}>
                {editable ? <PayInput field="bonus" initial={l.bonus} label={`${first(l)}’s ${monthShort} bonus (AED)`} className="w-[132px]" /> : <Signed value={l.bonus} />}
              </StaffFig>
              <StaffFig label="Deductions" note={`${monthShort} only`}>
                {editable ? <PayInput field="deduction" initial={l.deduction} label={`${first(l)}’s ${monthShort} deductions (AED)`} className="w-[132px]" /> : <Signed value={-l.deduction} />}
              </StaffFig>
              <StaffFig label="Justified business fuel" note={l.fuel.km > 0 ? `${km(l.fuel.km)} · ${rateText(l)}` : 'No business travel'} muted={!l.fuelCredit}>
                {l.fuelCredit ? aed0(l.fuelCredit) : DASH}
              </StaffFig>
              <StaffFig label="Alaan fuel spend" note={l.alaan === null ? 'Not entered yet — Operating costs' : 'Fuel-card total'} muted={l.alaan === null}>
                {l.alaan === null ? DASH : aed0(l.alaan)}
              </StaffFig>
              <StaffFig label="Recover from salary" note={l.fuelRecovery > l.fuelRecovered ? 'Capped at gross pay' : l.fuelRecovery > 0 ? 'Alaan above justified fuel' : 'Within justified fuel'}>
                <FuelValue l={l} />
              </StaffFig>
            </div>
          </article>
        )
        return editable ? (
          <PayRowEditor key={`${l.id}-${month}`} line={l} month={month}>
            {card}
          </PayRowEditor>
        ) : (
          card
        )
      })}

      {lines.length > 0 && (
        <section aria-label={`${monthShort} totals`} className="overflow-hidden rounded-card-lg border border-border bg-card">
          <div className="flex flex-wrap items-center justify-between gap-x-6 gap-y-2 px-5 py-4 sm:px-6">
            <h3 className="text-base font-semibold text-text-primary">Everyone · {monthShort}</h3>
            <span className="inline-flex items-center gap-2 text-[13px] font-semibold">
              {totals.outstanding > 0 ? <span className="text-fail">{aed0(totals.outstanding)} still to pay</span> : <span className="text-chart-positive">{totals.net > 0 ? 'All paid' : DASH}</span>}
              <Link href={`/payroll/payslip/all?m=${month}`} className={cn(BTN_SECONDARY, 'h-10 gap-1.5 px-3.5 text-[13px]')} title="All payslips (PDF)">
                <ArrowDown size={15} strokeWidth={2.5} /> All payslips
              </Link>
            </span>
          </div>
          <div className="grid grid-cols-2 gap-px border-t border-border bg-border md:grid-cols-3 xl:grid-cols-5">
            <StaffFig label="Base salaries">{aed0(totals.base)}</StaffFig>
            <StaffFig label="Commission" note={plural(totals.cars, 'car')}>
              {aed0(totals.commission)}
            </StaffFig>
            <StaffFig label="Bonus / deductions">
              <span className="flex flex-wrap gap-x-2">
                <Signed value={totals.bonus} />
                {deductions > 0 && <Signed value={-deductions} />}
              </span>
            </StaffFig>
            <StaffFig label="Recover from salary" muted={!totals.fuelRecovered}>
              {totals.fuelRecovered ? <span className="text-fail">− {aed0(totals.fuelRecovered)}</span> : DASH}
            </StaffFig>
            <StaffFig label="Net payable">{aed0(totals.net)}</StaffFig>
          </div>
          <p className="border-t border-border px-5 py-3 text-[12px] text-text-secondary sm:px-6">Net payable = payroll payout − recover from salary (never below zero).</p>
          <Rules summary="Notes">
            {editable && (
              <li>
                Salary and rate changes apply from {monthShort} on; bonus and deductions are {monthShort} only.
              </li>
            )}
            <li>
              {shadow.length
                ? `${shadow.map((l) => `${first(l)}’s ${l.shadowCars} car${l.shadowCars === 1 ? '' : 's'}`).join(' and ')} ${shadow.length === 1 && shadow[0].shadowCars === 1 ? 'is a shadow report' : 'are shadow reports'} — shown for visibility, never paid as commission.`
                : 'Trainee and shadow reports never earn commission.'}
            </li>
            <li>Justified business fuel = business km × the car’s fuel rate. Recovery = Alaan fuel spend − justified business fuel, never below zero.</li>
            {noAlaan.length > 0 && (
              <li>
                No Alaan figure for {monthShort} yet for {noAlaan.map(first).join(', ')} — nothing is recovered until it’s entered (Operating costs).
              </li>
            )}
          </Rules>
        </section>
      )}
    </section>
  )
}

// ── Payout history ───────────────────────────────────────────────────────────

/**
 * Month-by-month payout history. It follows the staff tab (client v325): All
 * staff shows the team's totals; with `person` set, just that person's months.
 */
export function PayoutHistory({ rows, selected, current, person }: { rows: PayHistoryRow[]; selected: string; current: string; person?: { id: string; name: string } }) {
  const first = person?.name.split(' ')[0]
  const monthLink = (m: string) => (person ? personHref(person.id, m) : `/payroll?m=${m}`)
  return (
    <section className="overflow-hidden rounded-card-lg border border-border bg-card">
      <div className="px-5 py-4 sm:px-[22px]">
        <h2 className="text-base font-semibold leading-tight text-text-primary">{person ? `${first}’s payout history` : 'Payout history'}</h2>
        <p className="mt-1 text-[12.5px] leading-tight text-text-secondary">{person ? 'Month by month, and what has been paid' : 'Every month’s payroll, and what has been paid'}</p>
      </div>
      <div className="overflow-x-auto overscroll-x-contain">
        <table className="w-full min-w-[900px] border-collapse text-[13px]">
          <thead>
            <tr className="border-t border-border bg-subtle">
              <th className={cn(TH, 'pl-5 sm:pl-[22px]')}>Month</th>
              <th className={cn(TH, 'text-right')}>{person ? 'Base salary' : 'Base salaries'}</th>
              <th className={cn(TH, 'text-right')}>Commission</th>
              <th className={cn(TH, 'text-right')}>Bonus / deductions</th>
              <th className={cn(TH, 'text-right')}>{person ? 'Total pay' : 'Total payroll'}</th>
              <th className={TH}>Paid</th>
              <th className={cn(TH, 'pr-5 sm:pr-[22px]')} />
            </tr>
          </thead>
          <tbody>
            {rows.length === 0 && (
              <tr className="border-t border-border">
                <td colSpan={8} className="px-5 py-10 text-center text-[13px] text-text-secondary">
                  {person ? `No payroll for ${first} yet.` : 'No payroll yet — open a person and set their salary to start.'}
                </td>
              </tr>
            )}
            {rows.map(({ month, label, totals: t }) => {
              const allPaid = t.net > 0 && t.outstanding === 0
              return (
                <tr key={month} className={cn('relative border-t border-border transition-colors hover:bg-subtle/50', month === selected && 'bg-subtle/40')}>
                  <td className={cn(TD, 'pl-5 font-semibold text-text-primary sm:pl-[22px]')}>
                    <Link href={monthLink(month)} className="after:absolute after:inset-0">
                      {label}
                    </Link>
                  </td>
                  <td className={cn(TD, 'text-right')}>{aed0(t.base)}</td>
                  <td className={cn(TD, 'text-right')}>{aed0(t.commission)}</td>
                  <td className={cn(TD, 'text-right')}>
                    <Signed value={t.adjustments} />
                  </td>
                  <td className={cn(TD, 'text-right font-semibold text-text-primary')}>{aed0(t.gross)}</td>
                  <td className={TD}>
                    <span className="flex items-center gap-3">
                      <PaidBar paid={t.paid} total={t.net} className="w-[120px] sm:w-[150px]" />
                      <span className="text-[12px] text-text-secondary">{allPaid ? 'All paid' : t.net > 0 ? `${nf.format(t.paid)} of ${nf.format(t.net)}` : DASH}</span>
                    </span>
                  </td>
                  <td className={cn(TD, 'pr-5 text-right sm:pr-[22px]')}>
                    {month === current && t.paid === 0 ? (
                      // The running month isn't due until it ends.
                      <span className="rounded-full bg-subtle px-2 py-[3px] text-[11.5px] font-semibold text-text-secondary">In progress</span>
                    ) : t.outstanding > 0 ? (
                      <span className="rounded-full bg-fail/10 px-2 py-[3px] text-[11.5px] font-semibold text-fail">{aed0(t.outstanding)} due</span>
                    ) : allPaid ? (
                      <span className="rounded-full bg-chart-positive/15 px-2 py-[3px] text-[11.5px] font-semibold text-chart-positive">Paid</span>
                    ) : null}
                  </td>
                </tr>
              )
            })}
          </tbody>
        </table>
      </div>
    </section>
  )
}

// ── One person ───────────────────────────────────────────────────────────────

/** One labelled figure in the person's grid (same cell as Alaan entry's, so the two sit side by side). */
function Fig({ label, value, note, tone }: { label: string; value: React.ReactNode; note?: string; tone?: 'fail' | 'muted' }) {
  return (
    <div className="min-w-0 bg-card px-4 py-3.5 sm:px-5">
      <dt className="text-[12px] font-medium text-text-secondary">{label}</dt>
      <dd className={cn('mt-0.5 whitespace-nowrap text-[18px] font-semibold tracking-tight tabular-nums', tone === 'fail' ? 'text-fail' : tone === 'muted' ? 'text-text-muted' : 'text-text-primary')}>
        {value}
      </dd>
      {note && <p className="mt-0.5 text-[11.5px] leading-snug text-text-secondary">{note}</p>}
    </div>
  )
}

/**
 * A person's month as one plain labelled grid (client v515's per-person block):
 * what they're paid first, then base, jobs, commission, adjustments and gross,
 * then distance, fuel credit, Alaan and fuel to recover — nine figures,
 * five a row from laptop width (two on phones). `alaanMonth` (the CEO on
 * Payroll): the Alaan figure is an input with a live recovery preview. `own`
 * (My salary): spoken to the person, with their paid status beside the total.
 */
export function PayFigures({
  line,
  month,
  monthLabel,
  monthShort,
  admin,
  own = false,
  payslipHref,
}: {
  line: PayLine
  month: string
  monthLabel: string
  monthShort: string
  admin: boolean
  own?: boolean
  payslipHref: string
}) {
  const l = line
  const f = l.fuel
  const trainee = l.payRole === 'trainee'
  const reason = l.reason?.trim() || null
  const capped = l.fuelRecovery > l.fuelRecovered
  const jobs = l.cars + l.shadowCars
  const sum = [`${aed0(l.gross)} gross`, l.fuelRecovered ? `− ${aed0(l.fuelRecovered)} fuel` : ''].filter(Boolean).join(' ')
  const diff = paidDifference(l)

  const distanceNote =
    f.km === 0
      ? 'No business travel'
      : f.estimatedKm > 0
        ? `incl. ${km(f.estimatedKm)} estimated`
        : `${plural(f.legs, 'travel leg')} · ${plural(f.legDays, 'day')}`

  return (
    <section className="overflow-hidden rounded-card-lg border border-border bg-card">
      <div className="flex flex-wrap items-end justify-between gap-x-6 gap-y-4 px-5 py-5 sm:px-[22px]">
        <div className="min-w-0">
          <p className="text-[13px] font-medium text-text-secondary">
            {own ? 'What you’ll be paid' : `${l.name.split(' ')[0]}’s net payable`} · {monthLabel}
          </p>
          <p className="mt-1.5 whitespace-nowrap text-[36px] font-semibold leading-none tracking-tight text-text-primary tabular-nums sm:text-[42px]">{aed0(l.net)}</p>
          <p className="mt-2 text-[12.5px] text-text-secondary tabular-nums">{sum}</p>
          {l.frozen && <p className="mt-1 text-[12px] text-text-muted">Locked at payment — these are the figures {own ? 'you were' : 'it was'} paid on.</p>}
        </div>
        <div className="flex flex-wrap items-center gap-2.5">
          {(own || !l.paidAt) && <PaidPill paidAt={l.paidAt} month={monthShort} />}
          {admin && <PaidButton staffId={l.id} month={month} paidAt={l.paidAt} size="md" />}
          <Link href={payslipHref} className={BTN_SECONDARY}>
            <ArrowDown size={16} strokeWidth={2.25} /> Payslip PDF
          </Link>
        </div>
      </div>
      {diff && <p className="mx-5 mb-4 rounded-xl bg-attention-muted px-3.5 py-2 text-[12.5px] font-medium text-attention sm:mx-[22px]">{diff} — this month changed after it was marked paid.</p>}

      <dl className="grid grid-cols-2 gap-px border-t border-border bg-border lg:grid-cols-5">
        <Fig label="Base salary" value={aed0(l.baseSalary)} note={l.configured ? 'Monthly, fixed' : 'Pay not set up yet'} />
        <Fig
          label="Jobs completed"
          value={nf.format(jobs)}
          note={trainee ? 'Shadow reports' : l.shadowCars ? `${l.cars} led · ${l.shadowCars} shadow` : 'As primary inspector'}
        />
        <Fig
          label="Commission"
          value={trainee || !l.commission ? DASH : aed0(l.commission)}
          tone={trainee || !l.commission ? 'muted' : undefined}
          note={trainee ? 'Trainees earn none' : `${nf.format(l.cars)} × ${aed(l.rate)}`}
        />
        <Fig
          label="Bonus / deductions"
          value={<Adjustments bonus={l.bonus} deduction={l.deduction} />}
          note={l.bonus || l.deduction ? (reason ?? `${monthShort} only`) : 'None this month'}
        />
        <Fig label="Gross payroll" value={aed0(l.gross)} note="Salary + commission ± adjustments" />
        <Fig label="Business km" value={km(f.km)} note={distanceNote} />
        <Fig label="Justified business fuel" value={aed0(l.fuelCredit)} note={rateText(l)} />
        {admin && !own && month < ALAAN_FROM ? (
          <AlaanEntryCells
            key={`${l.id}:${month}:${l.alaan ?? ''}`}
            inspectorId={l.id}
            month={month}
            monthShort={monthShort}
            initial={l.alaan}
            fuelCredit={l.fuelCredit}
            gross={l.gross}
          />
        ) : (
          <>
            <Fig
              label="Alaan fuel spend"
              value={l.alaan === null ? 'Not entered' : aed0(l.alaan)}
              tone={l.alaan === null ? 'muted' : undefined}
              note={admin && !own ? 'Entered on Operating costs, for 1–15 and 16 to month end' : l.alaan === null ? `The ${monthShort} card total isn’t in yet` : 'Fuel-card total'}
            />
            <Fig
              label="Recover from salary"
              value={l.fuelRecovered ? `− ${aed0(l.fuelRecovered)}` : DASH}
              tone={l.fuelRecovered ? 'fail' : 'muted'}
              note={l.alaan === null ? 'Nothing until Alaan is entered' : l.fuelRecovery ? (capped ? 'Capped at gross pay' : 'Alaan above justified fuel') : 'Within justified fuel'}
            />
          </>
        )}
      </dl>

      <Rules>
        <li>Gross payroll = base salary + commission + bonus − deductions.</li>
        <li>
          {trainee
            ? 'Trainees earn no commission — their reports are shadow reports.'
            : `Commission is ${aed(l.rate)} a car ${own ? 'you led' : 'led'} as primary inspector; trainee and shadow reports never earn it.`}
        </li>
        <li>Justified business fuel = business km × the car’s fuel rate ({rateText(l)}).</li>
        <li>
          Alaan fuel spend above justified business fuel is recovered from {own ? 'your' : 'net'} salary, never taking it below zero{capped ? ` (${aed0(l.fuelRecovery)} over justified fuel this month, capped at gross)` : ''}; below it costs {own ? 'you' : 'them'} nothing.
        </li>
        <li>Net payable = gross − recover from salary (never below zero).</li>
      </Rules>
    </section>
  )
}

/** One person on Payroll: their month's figures, (CEO) pay settings and the daily ledger. */
export function PersonView({
  line,
  ledger,
  month,
  monthLabel,
  monthShort,
  admin,
  payslipHref,
}: {
  line: PayLine
  ledger: PayDay[]
  month: string
  monthLabel: string
  monthShort: string
  admin: boolean
  payslipHref: string
}) {
  return (
    <>
      <PayFigures line={line} month={month} monthLabel={monthLabel} monthShort={monthShort} admin={admin} payslipHref={payslipHref} />
      {admin && <PaySettings key={`${line.id}-${month}`} line={line} month={month} monthShort={monthShort} />}
      <DailyLedger
        days={ledger}
        monthLabel={monthLabel}
        perKm={line.fuel.perKm}
        rateIsDefault={line.fuel.rateIsDefault}
        carLabel={line.fuel.carLabel}
        showPay={line.payRole !== 'trainee'}
        mode="salary"
        sub={`Every day of ${monthShort}. Open a working day for its jobs and route.`}
        allDays={month}
      />
    </>
  )
}

/** Empty state for My salary when the person isn't on payroll yet. */
export function NotOnPayroll({ text }: { text: string }) {
  return <p className="rounded-card-lg border border-dashed border-border bg-card px-5 py-10 text-center text-[13.5px] text-text-secondary">{text}</p>
}
