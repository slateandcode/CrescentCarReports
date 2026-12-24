import Link from 'next/link'
import { redirect } from 'next/navigation'
import { requireUser } from '@/lib/auth'
import { IS_DEMO } from '@/lib/env'
import { dubaiToday, getMySalary, isYm, lastDayOf } from '@/lib/payroll'
import { PageHeader, BTN_SECONDARY } from '@/components/business/PageHeader'
import { MonthStepper, carDay } from '@/components/payroll/parts'
import { NotOnPayroll } from '@/components/payroll/views'
import { JobsDone, PayTiles, PayslipCard } from '@/components/payroll/MyPayParts'

export const metadata = { title: 'My pay' }
export const dynamic = 'force-dynamic'

/**
 * My pay — for everyone who inspects: inspectors, trainees and the manager
 * (client design, 22 Dec 2026). Four figures, every job of the month with what
 * it earned, and the payslip, which opens on the month's last day. Opens on the
 * running month; while it runs the total is "so far" and leaves out fuel, which
 * is only taken off at month end.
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

  const today = dubaiToday()
  const data = await getMySalary(personId, isYm(sp.m) ? sp.m : today.slice(0, 7))
  const base = previewing ? '/my-salary?as=inspector' : '/my-salary'
  const slip = data.slip
  const last = lastDayOf(data.month)
  const partial = today < last

  return (
    <div className="space-y-5 sm:space-y-6">
      <PageHeader
        crumb="My pay"
        title="My pay"
        description="Your pay and every job behind it, this month."
        controls={
          <>
            <MonthStepper nav={data} basePath={base} />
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
          <PayTiles
            base={slip.line.baseSalary}
            jobs={slip.cars.length}
            commission={slip.line.commission}
            total={partial ? slip.line.gross : slip.line.net}
            partial={partial}
            recovered={partial ? 0 : slip.line.fuelRecovered}
          />
          <JobsDone cars={slip.cars} monthLabel={data.label} />
          <PayslipCard
            monthLabel={data.label}
            href={`/payroll/payslip/${encodeURIComponent(slip.line.id)}?m=${data.month}${previewing ? '&as=inspector' : ''}`}
            locked={partial}
            readyOn={carDay(last)}
          />
        </>
      ) : (
        <NotOnPayroll text="Your pay hasn’t been set up yet. Ask the office to add your salary in Payroll." />
      )}
    </div>
  )
}
