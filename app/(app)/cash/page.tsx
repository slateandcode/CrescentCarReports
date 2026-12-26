import Link from 'next/link'
import { requireUser } from '@/lib/auth'
import { IS_DEMO } from '@/lib/env'
import { dubaiToday, getCashBook, parseCashMonth } from '@/lib/cash'
import { getCashHands } from '@/lib/cash-passes'
import { MONTH_CLOSE_AVAILABLE, getMonthClose, tooEarlyToFinalize } from '@/lib/month-close'
import { PageHeader, BTN_SECONDARY } from '@/components/business/PageHeader'
import { CashMonthStepper } from '@/components/cash/CashParts'
import { sumOwed } from '@/components/cash/CashRow'
import { CashControlView } from '@/components/cash/CashViews'
import { MyCash } from '@/components/cash/MyCash'

export async function generateMetadata() {
  const session = await requireUser()
  return { title: session.access === 'ceo' ? 'Cash control' : 'My cash' }
}
export const dynamic = 'force-dynamic'

/**
 * Who has the cash from jobs (client brief, 22 Dec 2026). The CEO gets Cash
 * control (Business menu): everyone's cash, what was handed to the CEO, and the
 * month close. Everyone else gets My cash: what they hold right now, and
 * handing it on; the admin also sees what each inspector still has. One month
 * at a time (?m=YYYY-MM, default this month), by job date.
 */
export default async function CashPage({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  const [session, sp] = await Promise.all([requireUser(), searchParams])
  const ceo = session.access === 'ceo'
  const admin = session.access === 'manager'
  const today = dubaiToday()
  const month = parseCashMonth(sp.m, today)
  // Preview mode: the inspector sessions use the demo ids the cash books use.
  const me = IS_DEMO ? (await import('@/lib/cash-demo')).demoCustodyId(session.id) : session.id
  const [book, close] = await Promise.all([getCashBook(ceo || admin ? { month } : { month, personId: me }), ceo ? getMonthClose('cash', month) : null])
  const hands = await getCashHands(book, ceo || admin ? null : me, today)
  const stepper = <CashMonthStepper month={book.month} />
  const label = book.month.label

  if (ceo)
    return (
      <div className="space-y-5 sm:space-y-6">
        <PageHeader crumb="Business / Cash control" title="Cash control" description={`${label} · cash each person should have until ${book.ceoName} receives it.`} controls={stepper} />
        <CashControlView book={book} hands={hands} today={today} close={close} closeAvailable={MONTH_CLOSE_AVAILABLE} tooEarly={tooEarlyToFinalize(book.month.month)} viewerId={me} />
      </div>
    )

  const others = admin
    ? book.people
        .filter((p) => p.id !== me)
        .map((p) => {
          const jobs = hands.held.filter((j) => j.holderId === p.id && !j.waiting)
          return { name: p.name, jobs: jobs.length, amount: sumOwed(jobs) }
        })
        .filter((o) => o.jobs > 0)
    : []
  return (
    <div className="space-y-5 sm:space-y-6">
      <PageHeader
        title="My cash"
        description={admin ? `${label} · your cash, and cash inspectors hand to you.` : `${label} · the cash you collected.`}
        controls={
          <>
            {stepper}
            {/* Their car, travel and fuel allowance: a phone has no room for another tab, so it's linked from here. */}
            {!admin && (
              <Link href="/operating-costs" className={BTN_SECONDARY}>
                My costs
              </Link>
            )}
          </>
        }
      />
      <MyCash key={month} hands={{ ...hands, held: hands.held.filter((j) => j.holderId === me) }} viewerId={me} others={others} canOpenAll={admin} />
    </div>
  )
}
