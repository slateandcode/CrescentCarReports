'use client'

import { useTransition } from 'react'
import { useRouter } from 'next/navigation'
import { DatePicker } from '@/components/ui/DatePicker'
import { TopProgress } from '@/components/layout/LinkPending'

/**
 * Jump straight to any day (v456 calendar input) beside the ‹ › steppers.
 * `href` is the page's URL without `param`; picking `omit` (today, the default)
 * drops the param instead of setting it. Never after `max`.
 */
export function DayJump({
  value,
  max,
  href,
  param,
  omit,
  label,
  className = 'w-[168px]',
}: {
  value: string
  max: string
  href: string
  param: string
  omit?: string
  label: string
  className?: string
}) {
  const router = useRouter()
  const [pending, start] = useTransition()
  return (
    <>
      {pending && <TopProgress />}
      <DatePicker
        value={value}
        max={max}
        label={label}
        className={className}
        onChange={(d) => {
          const [path, query = ''] = href.split('?')
          const q = new URLSearchParams(query)
          if (d === omit) q.delete(param)
          else q.set(param, d)
          start(() => router.push(`${path}${q.size ? `?${q}` : ''}`, { scroll: false }))
        }}
      />
    </>
  )
}
