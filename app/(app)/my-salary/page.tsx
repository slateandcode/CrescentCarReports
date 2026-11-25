import Link from 'next/link'
import { redirect } from 'next/navigation'
import { Fuel } from 'lucide-react'
import { requireUser } from '@/lib/auth'
import { IS_DEMO } from '@/lib/env'
import { getMySalary } from '@/lib/payroll'
import { PageHeader, BTN_SECONDARY } from '@/components/business/PageHeader'
import { MonthStepper } from '@/components/payroll/parts'
import { NotOnPayroll, PayFigures } from '@/components/payroll/views'
import { DailyLedger } from '@/components/payroll/DailyLedger'

export const metadata = { title: 'My salary' }
export const dynamic = 'force-dynamic'

/**
 * My salary — for everyone who inspects: inspectors, trainees and the manager
 * (client mockup v305–v307, v315, v515). What they'll be paid first, then the
 * month as one labelled grid (pay, distance, fuel) and the daily ledger. (Meal
 * credit was dropped on 2026-11-23 at Ronit's request.)
 *
 * Preview mode only: `?as=inspector` shows an inspector's view to the CEO; the
 * parameter is ignored outside IS_DEMO.
 */
export default async function MySalaryPage({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  const [session, sp] = await Promise.all([requireUser(), searchParams])

  let personId = session.id
  // The CEO runs Payroll; the manager (who also inspects) has his own salary here.
  const previewing = IS_DEMO && session.access === 'ceo' && sp.as === 'inspector'
  if (previewing) {
    const { DEMO_PAYROLL_INSPECTOR } = await import('@/lib/payroll-demo')
    personId = DEMO_PAYROLL_INSPECTOR
  } else if (session.access === 'ceo') {
    redirect('/payroll')
  }

  const manager = session.access === 'manager' && !previewing
  const data = await getMySalary(personId, sp.m)
  const base = previewing ? '/my-salary?as=inspector' : '/my-salary'
  const slip = data.slip
  // Their own fuel & travel: an inspector's Operating costs is scoped to them; the manager's needs ?staff.
  const fuelHref = previewing ? null : manager ? `/operating-costs?staff=${encodeURIComponent(session.id)}&m=${data.month}` : `/operating-costs?m=${data.month}`

  return (
    <div className="space-y-5 sm:space-y-6">
      <PageHeader
        crumb="My salary"
        title="My salary"
        description="Your pay for the month, and every working day behind it."
        controls={
          <>
            <MonthStepper nav={data} basePath={base} />
            {fuelHref && (
              <Link href={fuelHref} className={BTN_SECONDARY}>
                <Fuel size={15} strokeWidth={2.25} /> My fuel &amp; travel
              </Link>
            )}
            {previewing && (
              <Link href="/payroll" className={BTN_SECONDARY}>
                Back to admin view
              </Link>
            )}
          </>
        }
      />

      {slip ? (
        <>
          <PayFigures
            line={slip.line}
            month={data.month}
            monthLabel={data.label}
            monthShort={data.short}
            admin={false}
            own
            payslipHref={`/payroll/payslip/${encodeURIComponent(slip.line.id)}?m=${data.month}${previewing ? '&as=inspector' : ''}`}
          />
          <DailyLedger
            days={slip.ledger}
            monthLabel={data.label}
            perKm={slip.line.fuel.perKm}
            rateIsDefault={slip.line.fuel.rateIsDefault}
            carLabel={slip.line.fuel.carLabel}
            showPay={slip.line.payRole !== 'trainee'}
            mode="salary"
            sub="Every day of the month. Open a working day for its jobs and route."
            allDays={data.month}
          />
        </>
      ) : (
        <NotOnPayroll text="Your pay hasn’t been set up yet. Ask the office to add your salary in Payroll." />
      )}

    </div>
  )
}
