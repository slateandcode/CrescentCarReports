'use client'

import { useOptimistic, useTransition } from 'react'
import { useRouter } from 'next/navigation'
import { SPEND_CHANNELS, type SpendChannel } from '@/lib/marketing-types'
import { Segmented } from './Segmented'

/**
 * Spend tab: Google | TikTok | Meta | Shared. Each channel's spend is kept
 * separate, as in the client's brief; Shared holds costs for every channel. The
 * URL (?channel=) is the state; the pill moves at once while the page loads.
 */
export function ChannelSwitch({ value, hrefs, channels }: { value: SpendChannel; hrefs: Record<SpendChannel, string>; /** Only these (Spend's other-costs panel: Google | Shared). */ channels?: SpendChannel[] }) {
  const router = useRouter()
  const [, start] = useTransition()
  const [active, setActive] = useOptimistic(value)
  return (
    <Segmented
      label="Channel"
      className="rounded-xl p-1 [&>button]:px-4 [&>button]:py-2 [&>button]:text-[13.5px]"
      options={SPEND_CHANNELS.filter((c) => !channels || channels.includes(c.key)).map((c) => ({ value: c.key, label: c.label, color: c.color }))}
      value={active}
      onChange={(v) =>
        start(() => {
          setActive(v)
          router.push(hrefs[v])
        })
      }
    />
  )
}
