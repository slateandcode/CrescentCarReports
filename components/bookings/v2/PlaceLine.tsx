import { AlertTriangle, MapPin, Sparkles, X } from 'lucide-react'
import { cn } from '@/lib/utils'
import type { ResolvedPlace } from '@/lib/place-types'

const km = (n: number | null) => (n == null ? '' : n < 1 ? 'under 1 km' : `${n < 10 ? n.toFixed(1).replace(/\.0$/, '') : Math.round(n)} km`)

/**
 * One line under a location field: where the booking check understood the
 * place to be, and how sure it is. A rough answer says what to ask for.
 */
export function PlaceLine({ place, onRemove, className }: { place: ResolvedPlace; onRemove?: () => void; className?: string }) {
  const rough = place.precision === 'rough'
  const Icon = rough ? AlertTriangle : place.how === 'ai' ? Sparkles : MapPin
  // Context only when it helps: close by, and not already in the label.
  const nearText = place.near && place.nearKm != null && place.nearKm >= 0.5 && place.nearKm <= 15 && !place.label.toLowerCase().includes(place.near.toLowerCase()) ? ` · ${km(place.nearKm)} from ${place.near}` : ''

  let body: React.ReactNode
  if (place.how === 'pin')
    body = (
      <>
        <b className="font-semibold text-text-primary">Map pin</b> · {place.label}
        {nearText}
      </>
    )
  else if (place.how === 'area')
    body = (
      <>
        <b className="font-semibold text-text-primary">{place.label}</b> · known area
      </>
    )
  else if ((place.how === 'ai' || place.how === 'map') && !rough)
    body = (
      <>
        {place.how === 'ai' ? 'AI found it' : 'Found on the map'}: <b className="font-semibold text-text-primary">{place.label}</b>
        {nearText} <span className="whitespace-nowrap text-text-muted">· map © OpenStreetMap</span>
      </>
    )
  else if (place.how === 'ai')
    body = (
      <>
        Rough: <b className="font-semibold text-text-primary">{place.label}</b>
        {place.near && <> — placed at {place.near}</>}. Ask for their Google Maps pin.
      </>
    )
  else
    body = (
      <>
        Only the emirate is clear (<b className="font-semibold text-text-primary">{place.emirate}</b>) — drive times are a guess. Ask for their Google Maps pin.
      </>
    )

  return (
    <span className={cn('flex items-start gap-1.5 text-[12.5px] leading-snug', rough ? 'text-attention' : 'text-text-secondary', className)}>
      <Icon size={13} className={cn('mt-[2px] shrink-0', rough ? 'text-attention' : place.how === 'ai' ? 'text-accent' : 'text-chart-positive')} />
      <span className="min-w-0">{body}</span>
      {onRemove && (
        <button type="button" onClick={onRemove} aria-label="Remove the place" className="-my-0.5 ml-auto shrink-0 rounded p-0.5 text-text-muted hover:bg-subtle hover:text-text-primary">
          <X size={13} />
        </button>
      )}
    </span>
  )
}
