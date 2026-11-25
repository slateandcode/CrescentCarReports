'use client'

import { useEffect, useState } from 'react'

const dubaiMinutes = () => {
  const hm = new Intl.DateTimeFormat('en-GB', { timeZone: 'Asia/Dubai', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).format(new Date())
  const [h, m] = hm.split(':').map(Number)
  return h * 60 + m
}

/** Red "now" line across the team timeline (today only), moving every minute. */
export function NowLine({ startMin, endMin, hourPx, leftPx }: { startMin: number; endMin: number; hourPx: number; leftPx: number }) {
  const [now, setNow] = useState<number | null>(null)
  useEffect(() => {
    const tick = () => setNow(dubaiMinutes())
    const first = setTimeout(tick, 0)
    const t = setInterval(tick, 60_000)
    return () => {
      clearTimeout(first)
      clearInterval(t)
    }
  }, [])
  if (now === null || now < startMin || now > endMin) return null
  return (
    <div aria-hidden className="pointer-events-none absolute right-0 z-20 flex h-0 items-center" style={{ top: ((now - startMin) / 60) * hourPx, left: leftPx - 5 }}>
      <span className="h-2.5 w-2.5 shrink-0 rounded-full bg-fail" />
      <span className="h-[2px] flex-1 bg-fail" />
    </div>
  )
}
