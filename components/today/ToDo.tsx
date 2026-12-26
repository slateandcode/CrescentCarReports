import type { RoutineData } from '@/lib/routines-db'
import { greeting } from '@/lib/greeting'
import { dayText } from '@/lib/routines'
import { LateBanner } from '@/components/routines/Banner'
import { RoutineLists } from '@/components/routines/RoutineLists'
import { RoutinesProvider } from '@/components/routines/Routines'

/**
 * To do: where the admin and the inspectors land (client handover, Dec 2026) —
 * their daily, weekly, mid-month and month-end lists, and their own reminders.
 * The day's jobs, route and trip are on My jobs.
 */
export function ToDo({ firstName, who, role, data }: { firstName: string; who: string; role: string; data: RoutineData }) {
  return (
    <RoutinesProvider data={data} who={who}>
      <div className="space-y-4">
        <div className="pt-2">
          <h1 className="text-xl font-semibold text-text-primary">
            {greeting()}, {firstName}
          </h1>
          <p className="text-[13px] text-text-secondary">
            {dayText(data.today)} · {role}
          </p>
        </div>
        <LateBanner />
        {data.ready ? (
          <RoutineLists title="My tasks" />
        ) : (
          <p className="rounded-card-lg border border-dashed border-border px-5 py-9 text-center text-sm text-text-secondary">Your task lists are being set up. Your jobs are on My jobs.</p>
        )}
      </div>
    </RoutinesProvider>
  )
}
