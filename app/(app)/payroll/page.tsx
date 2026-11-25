import Link from 'next/link'
import { ArrowDown } from 'lucide-react'
import { requireCeo } from '@/lib/auth'
import { getPayrollPage } from '@/lib/payroll'
import { PageHeader, BTN_PRIMARY } from '@/components/business/PageHeader'
import { MonthStepper } from '@/components/payroll/parts'
import { StaffTabs } from '@/components/payroll/StaffTabs'
import { PayoutHistory, PayrollStaff, PersonView, SummaryStrip } from '@/components/payroll/views'

export const metadata = { title: 'Payroll' }
export const dynamic = 'force-dynamic'

/**
 * Business → Payroll (Figma "Payroll", 120:2), the CEO's. `?m=YYYY-MM` picks
 * the month (monthly only), `?staff=<id>` switches from All staff to one person.
 */
export default async function PayrollPage({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  const sp = await searchParams
  // CEO check and page data load in one parallel round.
  const [session, data] = await Promise.all([requireCeo(), getPayrollPage({ m: sp.m, staff: sp.staff })])
  const sel = data.selected
  const base = sel ? `/payroll?staff=${encodeURIComponent(sel.line.id)}` : '/payroll'
  const slipHref = `/payroll/payslip/${sel ? encodeURIComponent(sel.line.id) : 'all'}?m=${data.month}`

  return (
    <div className="space-y-5 sm:space-y-6">
      <PageHeader
        crumb="Business / Payroll"
        title="Payroll"
        description="Salaries, commission and fuel, month by month."
        controls={
          <>
            <MonthStepper nav={data} basePath={base} />
            <Link href={slipHref} className={BTN_PRIMARY}>
              <ArrowDown size={16} strokeWidth={2.5} /> {sel ? `${sel.line.name.split(' ')[0]}’s payslip` : 'Payslips PDF'}
            </Link>
          </>
        }
      />

      <StaffTabs staff={data.staff} active={sel?.line.id ?? null} month={data.month} />

      {sel ? (
        <>
          <PersonView
            line={sel.line}
            ledger={sel.ledger}
            month={data.month}
            monthLabel={data.label}
            monthShort={data.short}
            admin
            payslipHref={slipHref}
          />
          {/* The payout history follows the staff tab (client v325): this person's months. */}
          <PayoutHistory rows={data.history} selected={data.month} current={data.max} person={{ id: sel.line.id, name: sel.line.name }} />
        </>
      ) : (
        <>
          <SummaryStrip totals={data.totals} />
          <PayrollStaff lines={data.lines} totals={data.totals} month={data.month} monthShort={data.short} editable={session.access === 'ceo'} />
          <PayoutHistory rows={data.history} selected={data.month} current={data.max} />
        </>
      )}
    </div>
  )
}
