import Link from 'next/link'
import { notFound, redirect } from 'next/navigation'
import { ArrowLeft } from 'lucide-react'
import { requireUser } from '@/lib/auth'
import { IS_DEMO } from '@/lib/env'
import { dubaiToday, getPayslips, lastDayOf } from '@/lib/payroll'
import { PrintButton } from '@/components/alpha/PrintButton'
import { PayslipDoc } from '@/components/payroll/PayslipDoc'

export const metadata = { title: 'Payslip · Payroll' }
export const dynamic = 'force-dynamic'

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
  // Preview mode: the demo admin previewing My pay may open that inspector's payslip.
  const previewOwn = IS_DEMO && admin && sp.as === 'inspector'
  if (!admin && staffId !== id) notFound()
  if (staffId === 'all' && !admin) notFound()

  // An inspector's own payslip needs other people's reports to know who led each car (lib/payroll.ts).
  const data = await getPayslips(staffId, sp.m, { service: !admin })
  if (!data.slips.length) notFound()
  // Staff get a month's payslip from its last day (My pay shows the card locked until then).
  if (!admin && dubaiToday() < lastDayOf(data.month)) redirect(`/my-salary?m=${data.month}`)

  const back = admin && !previewOwn ? (staffId === 'all' ? `/payroll?m=${data.month}` : `/payroll?m=${data.month}&staff=${encodeURIComponent(staffId)}`) : `/my-salary?m=${data.month}`

  return (
    <div className="space-y-4 print:space-y-0">
      <div className="no-print flex flex-wrap items-center justify-between gap-3">
        <Link href={back} className="inline-flex min-h-9 items-center gap-1.5 text-[13px] font-semibold text-text-secondary hover:text-text-primary">
          <ArrowLeft size={16} /> {admin && !previewOwn ? 'Payroll' : 'My pay'}
        </Link>
        <PrintButton />
      </div>
      {data.slips.map((s, i) => (
        <PayslipDoc key={s.line.id} line={s.line} cars={s.cars} ledger={s.ledger} label={data.label} last={i === data.slips.length - 1} />
      ))}
    </div>
  )
}

