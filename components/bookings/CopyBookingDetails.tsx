'use client'

import { useEffect, useState } from 'react'
import { Check, Copy } from 'lucide-react'
import { cn } from '@/lib/utils'

/** Clipboard API first; the old execCommand route for browsers / contexts without it. */
async function copyText(text: string): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(text)
    return true
  } catch {
    try {
      const area = document.createElement('textarea')
      area.value = text
      area.setAttribute('readonly', '')
      area.style.cssText = 'position:fixed;top:0;left:0;opacity:0'
      document.body.appendChild(area)
      area.select()
      const ok = document.execCommand('copy')
      area.remove()
      return ok
    } catch {
      return false
    }
  }
}

/**
 * "Copy details": the booking's summary (bookingSummaryText) to the clipboard,
 * then "Copied" for a moment. `icon` is the compact row control on All bookings.
 */
export function CopyBookingDetails({ text, variant = 'button', className }: { text: string; variant?: 'button' | 'icon'; className?: string }) {
  const [state, setState] = useState<'idle' | 'copied' | 'failed'>('idle')
  useEffect(() => {
    if (state === 'idle') return
    const t = setTimeout(() => setState('idle'), 1800)
    return () => clearTimeout(t)
  }, [state])

  const onClick = async (e: React.MouseEvent) => {
    // The list row is a link: copying mustn't open the booking.
    e.preventDefault()
    e.stopPropagation()
    setState((await copyText(text)) ? 'copied' : 'failed')
  }

  if (variant === 'icon')
    return (
      <button
        type="button"
        onClick={onClick}
        aria-label={state === 'copied' ? 'Copied' : 'Copy booking details'}
        title={state === 'copied' ? 'Copied' : state === 'failed' ? 'Could not copy' : 'Copy details'}
        className={cn(
          'flex h-9 w-9 items-center justify-center rounded-lg transition-colors hover:bg-subtle',
          state === 'copied' ? 'text-chart-positive' : state === 'failed' ? 'text-fail' : 'text-text-muted hover:text-text-primary',
          className,
        )}
      >
        {state === 'copied' ? <Check size={15} strokeWidth={2.5} /> : <Copy size={15} />}
        <span role="status" className="sr-only">
          {state === 'copied' ? 'Copied' : ''}
        </span>
      </button>
    )

  return (
    <button type="button" onClick={onClick} className={cn('btn-secondary', className)}>
      {state === 'copied' ? <Check size={17} strokeWidth={2.5} className="text-chart-positive" /> : <Copy size={17} />}
      {/* "Copy details" holds the width, so "Copied" doesn't shrink the button under the thumb. */}
      <span className="grid text-left">
        <span role="status" className="col-start-1 row-start-1">
          {state === 'copied' ? 'Copied' : state === 'failed' ? 'Could not copy' : 'Copy details'}
        </span>
        <span aria-hidden className="invisible col-start-1 row-start-1 h-0">
          Copy details
        </span>
      </span>
    </button>
  )
}
