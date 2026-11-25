import { cn } from '@/lib/utils'

/**
 * Label/value pair for the booking detail page. Renders an em dash when empty
 * and an anchor (tel/mailto/maps) when an href is supplied. Server-safe.
 * `strong` is for money that matters (total, amount paid); `tone` colours a
 * value that needs action (a live payment hold, a dispatch-review reason).
 */
export function BookingDetailField({
  label,
  value,
  href,
  mono,
  strong,
  tone,
}: {
  label: string
  value?: string | null
  href?: string
  mono?: boolean
  strong?: boolean
  tone?: 'attention' | 'fail'
}) {
  const hasValue = Boolean(value && value.trim())
  const display = hasValue ? (value as string) : '—'
  const external = href?.startsWith('http')

  return (
    <div className="min-w-0">
      <dt className="text-[12px] font-medium text-text-secondary">{label}</dt>
      <dd
        className={cn(
          'mt-0.5 text-[14px] text-text-primary',
          mono && 'font-mono',
          strong && 'font-semibold tabular-nums',
          tone === 'attention' && 'font-semibold text-attention',
          tone === 'fail' && 'font-medium text-fail',
          !hasValue && 'text-text-muted',
        )}
      >
        {href && hasValue ? (
          <a
            href={href}
            target={external ? '_blank' : undefined}
            rel={external ? 'noopener noreferrer' : undefined}
            className="-my-2 inline-block break-words py-2 text-accent hover:text-accent-hover"
          >
            {display}
          </a>
        ) : (
          <span className="break-words">{display}</span>
        )}
      </dd>
    </div>
  )
}
