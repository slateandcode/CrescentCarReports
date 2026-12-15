import Link from 'next/link'
import { ArrowLeft } from 'lucide-react'
import { requireUser } from '@/lib/auth'
import { getTraineeLookup } from '@/lib/payroll'
import { getUnstartedJobsToday } from '@/lib/bookings-data'
import { timeLabel, isCashDue } from '@/lib/booking-types'
import { PackageSelector } from '@/components/reports/PackageSelector'
import { BookedJobsFirst } from './BookedJobsFirst'
import { TraineePackagePicker } from './TraineePackagePicker'

export const metadata = { title: 'New report' }

export default async function NewReportPage() {
  const session = await requireUser()
  // v591: trainees use this builder too — their report is a trainee report (no job, no payment).
  const isTrainee = await getTraineeLookup().catch(() => () => false)
  // Today in Dubai (pay roles change on Dubai days; UTC lags 4 hours behind).
  const today = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Dubai' }).format(new Date())
  const trainee = isTrainee(session.id, today)
  // Booked jobs still to start today: asked about first, so a booked car never gets a second, walk-in job.
  const booked = trainee ? [] : await getUnstartedJobsToday(session.id).catch(() => [])

  return (
    <div className="space-y-5">
      <div>
        <Link href={trainee ? '/reports?role=trainee' : '/reports'} className="-ml-1 inline-flex min-h-[44px] items-center gap-1.5 px-1 text-sm font-medium text-text-secondary hover:text-text-primary">
          <ArrowLeft size={16} /> Reports
        </Link>
        <h1 className="text-[26px] font-semibold leading-tight tracking-tight text-text-primary sm:text-[30px]">{booked.length > 0 ? 'New report' : 'Choose a package'}</h1>
        {!trainee && booked.length === 0 && <p className="mt-1 text-sm text-text-secondary">The report builder adapts to the package — pick the inspection level to begin.</p>}
      </div>

      {trainee ? (
        <TraineePackagePicker />
      ) : booked.length > 0 ? (
        <BookedJobsFirst
          today={today}
          holder={session.profile.full_name}
          jobs={booked.map((b) => ({
            id: b.id,
            date: b.inspection_date,
            time: timeLabel(b.slot_time),
            reportId: null,
            reportStatus: null,
            status: b.booking_status,
            cashDue: isCashDue(b) ? Number(b.total_price ?? 0) : null,
            customer: b.customer_name || 'Customer',
            car: [b.car_year, b.car_make, b.car_model].filter(Boolean).join(' ') || 'Vehicle not entered',
          }))}
        />
      ) : (
        <PackageSelector />
      )}
    </div>
  )
}
