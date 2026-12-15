import Link from 'next/link'
import { requireUser } from '@/lib/auth'
import { IS_DEMO } from '@/lib/env'
import { dubaiToday, getCashBook, parseCashMonth } from '@/lib/cash'
import { MONTH_CLOSE_AVAILABLE, getMonthClose, tooEarlyToFinalize } from '@/lib/month-close'
import { PageHeader, BTN_SECONDARY } from '@/components/business/PageHeader'
import { CashMonthStepper } from '@/components/cash/CashParts'
import { CashControlView, MyCashView } from '@/components/cash/CashViews'

export async function generateMetadata() {
  const session = await requireUser()
  return { title: session.access === 'inspector' ? 'My cash' : 'Cash control' }
}
export const dynamic = 'force-dynamic'

/**
 * Business → Cash control (client mockup v591). Every inspector — the admin
 * too — keeps the cash they collect until the CEO records receiving it. The
 * CEO and the admin get everyone ("Cash control"); only the CEO receives cash
 * and finalizes the month — the admin's overview is read-only, his own card
 * first. Inspectors and trainees get their own cash ("My cash") at the same
 * route. One month at a time (?m=YYYY-MM, default this month), by job date.
 */
export default async function CashPage({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  const [session, sp] = await Promise.all([requireUser(), searchParams])
  const ceo = session.access === 'ceo'
  const overview = ceo || session.access === 'manager'
  const today = dubaiToday()
  const month = parseCashMonth(sp.m, today)
  // Preview mode: the inspector sessions use the demo ids the cash books use.
  const me = IS_DEMO ? (await import('@/lib/cash-demo')).demoCustodyId(session.id) : session.id
  const [book, close] = await Promise.all([getCashBook(overview ? { month } : { month, personId: me }), getMonthClose('cash', month)])
  const stepper = <CashMonthStepper month={book.month} />
  const label = book.month.label

  return (
    <div className="space-y-5 sm:space-y-6">
      {overview ? (
        <>
          <PageHeader crumb="Business / Cash control" title="Cash control" description={`${label} · cash each person should have until ${book.ceoName} receives it.`} controls={stepper} />
          <CashControlView book={book} today={today} close={close} closeAvailable={MONTH_CLOSE_AVAILABLE} tooEarly={tooEarlyToFinalize(book.month.month)} viewer={ceo ? null : me} />
        </>
      ) : (
        <>
          <PageHeader
            crumb="My cash"
            title="My cash"
            description={`${label} · the cash you collected, until ${book.ceoName} receives it.`}
            controls={
              <>
                {stepper}
                {/* Phones have no room for more tabs, so My costs and My salary are linked from here. */}
                <Link href="/operating-costs" className={BTN_SECONDARY}>
                  My costs
                </Link>
                <Link href="/my-salary" className={BTN_SECONDARY}>
                  My salary
                </Link>
              </>
            }
          />
          <MyCashView book={book} today={today} close={close} viewerId={me} />
        </>
      )}
    </div>
  )
}
