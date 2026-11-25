'use client'

import { useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore } from 'react'
import { usePathname } from 'next/navigation'
import { Wifi, WifiOff } from 'lucide-react'
import { cn } from '@/lib/utils'

/**
 * Offline banner. Inspectors work on phones on flaky data: when the browser
 * drops offline we say so — and that nothing is lost (the report editor keeps a
 * local draft) — and flash "Back online" when it returns.
 *
 * It floats just above whatever bar is pinned to the bottom of the screen (the
 * phone tab bar, the report editor's action bar), or above the safe area when
 * there is none, and never takes taps — content underneath stays usable.
 *
 * No pending-photo count: lib/photo-client.ts uploads with a plain awaited call
 * and keeps no observable queue, so there's nothing to read it from.
 *
 * Server snapshot = online, so the server render and hydration always agree
 * (hidden); the real state applies right after.
 */

function subscribe(onChange: () => void) {
  window.addEventListener('online', onChange)
  window.addEventListener('offline', onChange)
  return () => {
    window.removeEventListener('online', onChange)
    window.removeEventListener('offline', onChange)
  }
}
const snapshot = () => navigator.onLine
const serverSnapshot = () => true

const BACK_ONLINE_MS = 3000
const GAP_PX = 8

export function ConnectionBanner() {
  const online = useSyncExternalStore(subscribe, snapshot, serverSnapshot)
  const pathname = usePathname()
  // "Back online" shows for a moment after an offline → online transition.
  const [back, setBack] = useState(false)
  const ref = useRef<HTMLDivElement>(null)

  useEffect(() => {
    const on = () => setBack(true)
    const off = () => setBack(false)
    window.addEventListener('online', on)
    window.addEventListener('offline', off)
    return () => {
      window.removeEventListener('online', on)
      window.removeEventListener('offline', off)
    }
  }, [])

  useEffect(() => {
    if (!back) return
    const t = setTimeout(() => setBack(false), BACK_ONLINE_MS)
    return () => clearTimeout(t)
  }, [back])

  const mode: 'offline' | 'back' | null = !online ? 'offline' : back ? 'back' : null

  // Sit above the tallest bar pinned to the bottom (tab bar / editor action bar).
  // Written straight to the element — no state, no extra render.
  useLayoutEffect(() => {
    const el = ref.current
    if (!el || !mode) return
    const place = () => {
      let h = 0
      for (const bar of document.querySelectorAll<HTMLElement>('.fixed.bottom-0')) {
        if (bar === el || bar.contains(el)) continue
        const r = bar.getBoundingClientRect()
        if (r.height > 0 && r.height < window.innerHeight / 2 && Math.abs(r.bottom - window.innerHeight) < 2) h = Math.max(h, r.height)
      }
      el.style.bottom = h > 0 ? `${Math.round(h) + GAP_PX}px` : `calc(env(safe-area-inset-bottom) + 16px)`
    }
    place()
    // The page under a fresh route may mount its bar a frame later.
    const raf = requestAnimationFrame(place)
    window.addEventListener('resize', place)
    return () => {
      cancelAnimationFrame(raf)
      window.removeEventListener('resize', place)
    }
  }, [mode, pathname])

  return (
    <div
      ref={ref}
      role="status"
      aria-live="polite"
      className="no-print pointer-events-none fixed inset-x-0 z-40 flex justify-center px-4"
      style={{ bottom: 'calc(env(safe-area-inset-bottom) + 16px)' }}
    >
      {mode && (
        <p
          className={cn(
            'flex max-w-md animate-fade-in-up items-start gap-2 rounded-2xl border bg-surface/95 px-3.5 py-2 text-[12.5px] font-medium leading-snug text-text-primary shadow-[0_8px_28px_rgba(0,0,0,0.28)] backdrop-blur',
            mode === 'back' ? 'border-pass/30' : 'border-fail/30',
          )}
        >
          {mode === 'back' ? (
            <Wifi size={15} className="mt-px shrink-0 text-pass" aria-hidden />
          ) : (
            <WifiOff size={15} className="mt-px shrink-0 text-fail" aria-hidden />
          )}
          <span>{mode === 'offline' ? 'You’re offline — your work is kept on this phone and will save when you’re back' : 'Back online'}</span>
        </p>
      )}
    </div>
  )
}
