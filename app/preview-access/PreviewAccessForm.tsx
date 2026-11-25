'use client'

import { useActionState, useState } from 'react'
import { Eye, EyeOff } from 'lucide-react'
import { Spinner } from '@/components/ui/Spinner'
import { unlockPreview, type PreviewAccessState } from './actions'

export function PreviewAccessForm({ next }: { next: string }) {
  const [state, action, pending] = useActionState<PreviewAccessState, FormData>(unlockPreview, {})
  const [showPw, setShowPw] = useState(false)
  return (
    <form action={action} className="space-y-4">
      <input type="hidden" name="next" value={next} />
      <div>
        <label className="label-base" htmlFor="password">
          Password
        </label>
        <div className="relative">
          <input
            id="password"
            name="password"
            type={showPw ? 'text' : 'password'}
            autoComplete="current-password"
            required
            autoFocus
            className="input-base pr-11"
            placeholder="••••••••"
          />
          <button
            type="button"
            onClick={() => setShowPw((v) => !v)}
            className="absolute right-3 top-1/2 -translate-y-1/2 text-text-muted hover:text-text-secondary"
            aria-label={showPw ? 'Hide password' : 'Show password'}
          >
            {showPw ? <EyeOff size={18} /> : <Eye size={18} />}
          </button>
        </div>
      </div>

      {state.error && <p className="text-sm text-fail">{state.error}</p>}

      <button type="submit" disabled={pending} className="btn-primary w-full">
        {pending ? <Spinner /> : 'Open preview'}
      </button>
    </form>
  )
}
