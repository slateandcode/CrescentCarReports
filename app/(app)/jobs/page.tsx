import { requireCeo } from '@/lib/auth'
import { loadPeriod } from '@/lib/overview'
import { getFirstJobMonth, getJobs } from '@/lib/jobs'
import { dubaiToday } from '@/lib/payroll'
import { PeriodControl } from '@/components/home/PeriodControl'
import { PageHeader } from '@/components/business/PageHeader'
import { JobsBoard } from '@/components/jobs/JobsBoard'

export const metadata = { title: 'Jobs' }
export const dynamic = 'force-dynamic'

/** Business → Jobs (CEO only): every job, what it was paid, and what was left after commission and fuel. */
export default async function JobsPage({ searchParams }: { searchParams: Promise<{ period?: string; m?: string }> }) {
  const [, sp] = await Promise.all([requireCeo(), searchParams])
  const first = getFirstJobMonth()
  const [period, jobs] = await loadPeriod(sp, first, async (p) => getJobs({ start: p.start, end: p.end, floor: (await first) ?? undefined }))
  return (
    <div className="space-y-4 sm:space-y-5">
      <PageHeader
        crumb="Business / Jobs"
        title="Jobs"
        description="Every job, newest first. Filter by period, inspector or where the customer came from."
        controls={<PeriodControl period={period} basePath="/jobs" />}
      />
      <JobsBoard jobs={jobs} today={dubaiToday()} />
    </div>
  )
}
