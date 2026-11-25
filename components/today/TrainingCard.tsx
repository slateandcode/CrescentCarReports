import { MapPin, Navigation } from 'lucide-react'
import type { TraineeSessionJob } from '@/lib/training'
import { StartSessionReportButton } from '@/components/training/SessionButtons'
import { ContactNumbers } from './JobCard'
import { LIST_PANEL, SectionHead } from './section'

/**
 * Training inspections the trainee shadows (v338): the session sits on the main
 * inspector's job — no shadow booking — and the trainee writes their own report
 * from here. They drive there themselves, so each shows the customer, the
 * buyer's and seller's numbers and the map (exact pin when the customer shared
 * one), like a job of their own. Upcoming ones and anything still unfinished —
 * or, with `all` (My Jobs on a picked day), every one it's given.
 */
export function TrainingCard({ jobs, today, dayWord, all = false }: { jobs: TraineeSessionJob[]; today: string; dayWord: (d: string) => string; all?: boolean }) {
  const shown = all ? jobs : jobs.filter((j) => j.date >= today || j.reportStatus !== 'completed')
  if (!shown.length) return null
  return (
    <section>
      <SectionHead title="Training inspections" right={shown.length} />
      <ul className={LIST_PANEL}>
        {shown.map((j) => (
          <li key={j.sessionId} className="flex flex-col gap-3 px-4 py-4 sm:flex-row sm:gap-5 sm:px-5">
            <div className="flex items-baseline gap-2.5 sm:w-[96px] sm:shrink-0 sm:flex-col sm:gap-0.5">
              <p className="text-[16px] font-semibold tabular-nums text-text-primary">{j.time}</p>
              <p className="text-[12.5px] text-text-secondary">{dayWord(j.date)}</p>
            </div>
            {/* Same shape as a job row: the buttons beside the car on desktop, so the numbers get the full width. */}
            <div className="grid min-w-0 flex-1 gap-2.5 sm:grid-cols-[minmax(0,1fr)_auto] sm:gap-x-4">
              <div className="min-w-0">
                <p className="truncate text-[15px] font-semibold text-text-primary">{j.car}</p>
                <p className="truncate text-[13px] text-text-secondary">
                  {j.customer} · {j.packageName} · with {j.mainName.split(' ')[0]}
                </p>
                <p className="mt-1 flex items-start gap-1.5 text-[13px] text-text-secondary">
                  <MapPin size={13} className="mt-0.5 shrink-0" />
                  <span className="min-w-0">{j.address || j.area}</span>
                </p>
              </div>
              <div className="order-last flex flex-wrap items-start gap-2 sm:order-none sm:flex-col sm:items-end">
                <StartSessionReportButton sessionId={j.sessionId} reportId={j.reportId} status={j.reportStatus} role="trainee" date={j.date} />
                <a href={j.mapsUrl} target="_blank" rel="noreferrer" className="btn-secondary whitespace-nowrap px-4 text-[13px]">
                  <Navigation size={15} /> Open in Google Maps{j.exactPin ? ' · exact pin' : ''}
                </a>
              </div>
              <ContactNumbers buyer={j.buyer} seller={j.seller} customer={j.customer} className="max-w-2xl sm:col-span-2" />
            </div>
          </li>
        ))}
      </ul>
    </section>
  )
}
