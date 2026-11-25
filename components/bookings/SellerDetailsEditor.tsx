'use client'

import { useState, useTransition } from 'react'
import { useRouter } from 'next/navigation'
import { Check, Loader2 } from 'lucide-react'
import { saveBookingDetails } from '@/app/(app)/bookings/actions'

/**
 * Seller / showroom number and the exact pin (v306 / v432). The customer gives
 * them on the payment page after paying online; staff record them here for
 * cash, bank-transfer and invoice bookings — or when the customer never did.
 */
export function SellerDetailsEditor({ bookingId, sellerPhone, locationUrl }: { bookingId: string; sellerPhone: string | null; locationUrl: string | null }) {
  const router = useRouter()
  const [phone, setPhone] = useState(sellerPhone ?? '')
  const [url, setUrl] = useState(locationUrl ?? '')
  const [error, setError] = useState<string | null>(null)
  const [saved, setSaved] = useState(false)
  const [pending, start] = useTransition()
  // The server saves both trimmed — compare the same way, or a saved value stays "unsaved".
  const dirty = phone.trim() !== (sellerPhone ?? '').trim() || url.trim() !== (locationUrl ?? '').trim()

  return (
    <form
      onSubmit={(e) => {
        e.preventDefault()
        setError(null)
        setSaved(false)
        start(async () => {
          const r = await saveBookingDetails(bookingId, phone, url).catch(() => ({ ok: false, error: 'Could not reach the server. Try again.' }))
          if (!r.ok) return setError(r.error ?? 'Could not save.')
          setSaved(true)
          router.refresh()
        })
      }}
      className="space-y-3"
    >
      <div className="grid gap-3 sm:grid-cols-2">
        <label className="block">
          <span className="label-base">Seller / showroom number</span>
          <input value={phone} onChange={(e) => setPhone(e.target.value)} inputMode="tel" placeholder="+971 55 123 4567" className="input-base" />
        </label>
        <label className="block">
          <span className="label-base">Exact pin (Google Maps link)</span>
          <input value={url} onChange={(e) => setUrl(e.target.value)} placeholder="https://maps.app.goo.gl/…" className="input-base" />
        </label>
      </div>
      <div className="flex items-center gap-2">
        <button type="submit" disabled={pending || !dirty} className="btn-secondary h-9 px-3 text-sm">
          {pending && <Loader2 size={14} className="animate-spin" />} Save details
        </button>
        {saved && !dirty && (
          <span className="inline-flex items-center gap-1 text-xs text-pass">
            <Check size={12} /> Saved
          </span>
        )}
        {error && <span className="text-xs text-fail">{error}</span>}
      </div>
    </form>
  )
}
