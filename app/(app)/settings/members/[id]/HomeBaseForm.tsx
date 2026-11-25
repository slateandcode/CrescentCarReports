'use client'

import { useState, useTransition } from 'react'
import { useRouter } from 'next/navigation'
import { Check, Loader2 } from 'lucide-react'
import { knownAreas } from '@/lib/travel'
import { setInspectorHome } from './actions'

const AREAS = knownAreas()

/** Home base for dispatch + travel: an area, optionally an exact pin (migration 031). */
export function HomeBaseForm({ memberId, label, lat, lng }: { memberId: string; label: string | null; lat: number | null; lng: number | null }) {
  const router = useRouter()
  const [place, setPlace] = useState(label ?? '')
  const [pin, setPin] = useState(lat != null && lng != null ? `${lat}, ${lng}` : '')
  const [pending, start] = useTransition()
  const [error, setError] = useState<string | null>(null)
  const [saved, setSaved] = useState(false)
  const dirty = place !== (label ?? '') || pin !== (lat != null && lng != null ? `${lat}, ${lng}` : '')

  const save = () => {
    setError(null)
    setSaved(false)
    start(async () => {
      const r = await setInspectorHome(memberId, place, pin).catch(() => ({ ok: false as const, error: 'Could not reach the server. Try again.' }))
      if (!r.ok) return setError(r.error ?? 'Could not save.')
      setSaved(true)
      router.refresh()
    })
  }

  return (
    <form
      onSubmit={(e) => {
        e.preventDefault()
        save()
      }}
      className="space-y-3"
    >
      <div className="grid gap-3 sm:grid-cols-2">
        <label className="block">
          <span className="text-[12px] font-medium text-text-secondary">Area</span>
          <input list={`home-areas-${memberId}`} value={place} onChange={(e) => setPlace(e.target.value)} placeholder="e.g. Ajman" className="input-base mt-1" />
          <datalist id={`home-areas-${memberId}`}>
            {AREAS.map((a) => (
              <option key={a} value={a} />
            ))}
          </datalist>
        </label>
        <label className="block">
          <span className="text-[12px] font-medium text-text-secondary">Exact pin (optional)</span>
          <input value={pin} onChange={(e) => setPin(e.target.value)} placeholder="25.40, 55.51" inputMode="decimal" className="input-base mt-1" />
        </label>
      </div>
      <div className="flex items-center gap-2">
        <button type="submit" disabled={pending || !dirty} className="btn-secondary">
          {pending ? <Loader2 size={15} className="animate-spin" /> : null} Save home
        </button>
        {saved && !pending && !dirty && (
          <span className="inline-flex items-center gap-1 text-xs text-pass">
            <Check size={12} /> Saved
          </span>
        )}
      </div>
      {error && <p className="text-xs text-fail">{error}</p>}
    </form>
  )
}
