'use client'

import { useEffect, useState } from 'react'
import { Sun, Moon } from 'lucide-react'
import { cn } from '@/lib/utils'

type Theme = 'light' | 'dark'

const OPTIONS: { value: Theme; label: string; icon: typeof Sun }[] = [
  { value: 'light', label: 'Light', icon: Sun },
  { value: 'dark', label: 'Dark', icon: Moon },
]

const THEME_COOKIE_MAX_AGE = 60 * 60 * 24 * 365 // 1 year

/**
 * Appearance toggle. Applies the theme instantly by switching the `data-theme`
 * attribute on <html> (all shell colours are CSS variables keyed off it) and
 * persists the choice in a `theme` cookie, which the server layout reads to
 * render the right palette on first paint (no flash, no client boot script).
 * Per-device, not per-account — theme is a lighting/readability preference.
 */
export function PreferencesForm() {
  // Start from the SSR default (dark) to match the server HTML, then sync to the
  // value the server actually rendered onto <html> from the theme cookie.
  const [theme, setTheme] = useState<Theme>('dark')

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- one-time sync from the SSR data-theme
    setTheme(document.documentElement.getAttribute('data-theme') === 'light' ? 'light' : 'dark')
  }, [])

  function apply(next: Theme) {
    setTheme(next)
    document.documentElement.setAttribute('data-theme', next)
    // eslint-disable-next-line react-hooks/immutability -- setting a cookie is the intended side effect of this click handler
    document.cookie = `theme=${next}; path=/; max-age=${THEME_COOKIE_MAX_AGE}; samesite=lax`
  }

  return (
    <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between sm:gap-6">
      <div className="min-w-0">
        <p className="text-[14px] font-semibold text-text-primary">Appearance</p>
        <p className="mt-0.5 text-[13px] text-text-secondary">Light is easier to read in bright sunlight. Saved on this device.</p>
      </div>
      <div role="group" aria-label="Appearance" className="grid shrink-0 grid-cols-2 gap-0.5 rounded-input bg-subtle p-[3px] sm:w-[220px]">
        {OPTIONS.map(({ value, label, icon: Icon }) => {
          const active = theme === value
          return (
            <button
              key={value}
              type="button"
              onClick={() => apply(value)}
              aria-pressed={active}
              className={cn(
                'flex min-h-[40px] items-center justify-center gap-2 rounded-[8px] text-sm font-semibold transition-colors',
                active ? 'bg-card text-text-primary shadow-[0_1px_3px_rgba(13,26,26,0.12)]' : 'text-text-secondary hover:text-text-primary',
              )}
            >
              <Icon size={16} />
              {label}
            </button>
          )
        })}
      </div>
    </div>
  )
}
