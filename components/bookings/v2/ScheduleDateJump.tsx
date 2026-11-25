'use client'

import { useRouter } from 'next/navigation'
import { DatePicker } from '@/components/ui/DatePicker'

/** Team schedule: jump straight to any day (v456 calendar input), keeping the inspector filter and `kept` ("&status=…" list filters). */
export function ScheduleDateJump({ date, inspector, kept = '' }: { date: string; inspector: string | null; kept?: string }) {
  const router = useRouter()
  return (
    <DatePicker
      value={date}
      label="Go to date"
      className="w-[170px]"
      onChange={(d) => router.push(`/bookings?date=${d}${inspector ? `&inspector=${encodeURIComponent(inspector)}` : ''}${kept}#schedule`, { scroll: false })}
    />
  )
}
