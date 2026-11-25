import Link from 'next/link'
import { redirect } from 'next/navigation'
import { ArrowLeft } from 'lucide-react'
import { requireUser } from '@/lib/auth'
import { getActiveInspectors } from '@/lib/bookings-data'
import { bookingsRole } from '@/lib/bookings-access'
import { ManualBookingForm } from '@/components/bookings/ManualBookingForm'

export const metadata = { title: 'Add booking' }
export const dynamic = 'force-dynamic'

export default async function NewBookingPage({ searchParams }: { searchParams: Promise<{ phone?: string }> }) {
  const session = await requireUser()
  // The old form picks the inspector — the manager's call. Inspectors (v591) book from the
  // Bookings page's New booking instead, opened straight away; trainees have no Bookings.
  if (session.profile.role !== 'admin') redirect((await bookingsRole(session)) ? '/bookings?new=1' : '/my-jobs')
  const [inspectors, sp] = await Promise.all([getActiveInspectors(), searchParams])

  return (
    <div className="space-y-5">
      <div>
        <Link
          href="/bookings"
          className="-my-2 inline-flex min-h-9 items-center gap-1.5 text-sm font-medium text-text-secondary hover:text-text-primary"
        >
          <ArrowLeft size={16} /> Bookings
        </Link>
        <h1 className="mt-2 text-[26px] font-semibold leading-tight tracking-tight text-text-primary sm:text-[30px]">Add a booking</h1>
        <p className="mt-1 max-w-2xl text-[13.5px] text-text-secondary">
          For phone or WhatsApp customers paid offline. Slot rules are relaxed, but a slot can&apos;t
          be double-booked.
        </p>
      </div>

      <ManualBookingForm inspectors={inspectors} initialPhone={sp.phone?.slice(0, 20) ?? ''} />
    </div>
  )
}
