import { clsx, type ClassValue } from 'clsx'
import { twMerge } from 'tailwind-merge'

/** Conditional + conflict-free Tailwind class merge. */
export function cn(...inputs: ClassValue[]) {
  return twMerge(clsx(inputs))
}

export const APP_NAME = process.env.NEXT_PUBLIC_APP_NAME || 'Crescent Car Reports'
export const BRAND_NAME = 'Crescent Car Check'
export const PHOTO_BUCKET = process.env.NEXT_PUBLIC_SUPABASE_PHOTO_BUCKET || 'report-photos'

/**
 * Storage path encoded in a report-photos Storage URL, or null if it isn't one
 * of ours. Handles BOTH legacy public URLs (`/object/public/<bucket>/<path>`,
 * from when the bucket was public) and signed URLs
 * (`/object/sign/<bucket>/<path>?token=`, the current private-bucket form) —
 * the `?token=` query is stripped. Lives here (server+client safe, no 'use
 * client') so both lib/photo-client.ts and the server-side signer can share it.
 */
export function pathFromStorageUrl(url: string): string | null {
  const m = url.match(/\/object\/(?:public|sign)\/([^/]+)\/(.+)$/)
  if (!m || m[1] !== PHOTO_BUCKET) return null
  return decodeURIComponent(m[2].split('?')[0])
}

/**
 * Return `path` only if it is a safe SAME-ORIGIN path, else `fallback`. Guards
 * against open redirects: the value must start with a single '/' and must NOT be
 * protocol-relative ('//host') or backslash-tricked ('/\\host' — browsers and
 * the Next router normalise '\' to '/'), both of which resolve to an EXTERNAL
 * origin. Used for the ?redirect= / ?next= params so a link on our own domain
 * can't bounce a freshly-authenticated user to an attacker site.
 */
export function safeInternalPath(path: string | null | undefined, fallback = '/dashboard'): string {
  if (!path || !path.startsWith('/')) return fallback
  if (path.startsWith('//') || path.startsWith('/\\')) return fallback
  return path
}

/** True when an ISO timestamp is in the past. Lives outside components so it
 *  can read the clock without tripping the react purity lint rule. */
export function isPast(iso: string): boolean {
  return new Date(iso).getTime() < Date.now()
}

/**
 * Normalise a stored phone number to the digits-only E.164 form wa.me needs.
 * Phones are stored with spaces / "+" (e.g. "+971 50 123 4567"). A leading "00"
 * international prefix is converted to no-prefix; everything non-digit is dropped.
 * Returns '' when there are no digits.
 */
export function normalizePhoneForWa(phone?: string | null): string {
  let digits = (phone ?? '').replace(/\D/g, '')
  if (digits.startsWith('00')) digits = digits.slice(2)
  // A local UAE number typed as "050 123 4567" → 971501234567.
  else if (digits.length === 10 && digits.startsWith('05')) digits = `971${digits.slice(1)}`
  return digits
}

/**
 * A price typed by hand, in whole dirhams (bookings and payment links have no
 * fils). "1,899" and "350.00" are fine; "349.50" is NaN, so the form asks again
 * instead of dropping the dot and charging AED 34,950.
 */
export function wholeAed(typed: string): number {
  const t = typed.trim()
  return /^(\d+|\d{1,3}(,\d{3})+)(\.0*)?$/.test(t) ? Number(t.replace(/,/g, '')) : NaN
}
/** What an amount box lets you type. */
export const amountChars = (v: string) => v.replace(/[^\d.,]/g, '')
export const WHOLE_AED_HINT = 'Use whole dirhams, without fils: 350, not 349.50.'

/** A number typed after the "+971" label: "50…", "050…", "971 50…" and "+971 050…" are all the same phone. */
export function fullUaePhone(raw: string): string {
  const t = raw.trim()
  if (!t) return ''
  const d = t.replace(/\D/g, '').replace(/^00/, '')
  const uae = d.match(/^9710*(\d{8,9})$/)
  if (uae) return `+971 ${uae[1]}`
  if (t.startsWith('+') || t.startsWith('00')) return t
  return `+971 ${t.replace(/^0+/, '')}`
}

/** Unguessable id for public report links (URL-safe, ~22 chars). */
export function generatePublicId(): string {
  const bytes = new Uint8Array(16)
  globalThis.crypto.getRandomValues(bytes)
  return Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('')
}

/** Cryptographically-random invite token. */
export function generateInviteToken(): string {
  const bytes = new Uint8Array(24)
  globalThis.crypto.getRandomValues(bytes)
  return Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('')
}
