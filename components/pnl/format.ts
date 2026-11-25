/** Number formatting shared by the P&L components (server- and client-safe). */

export const DASH = '–'
const nf = new Intl.NumberFormat('en-AE', { maximumFractionDigits: 0 })

/** "AED 12,345" / "AED –" */
export const aed = (v: number | null | undefined) => `AED ${v === null || v === undefined ? DASH : nf.format(Math.round(v))}`

/** "+ AED 1,200" / "− AED 300" — the sign sits outside the currency. */
export const aedSigned = (v: number | null | undefined) =>
  v === null || v === undefined ? `AED ${DASH}` : `${v < 0 ? '−' : '+'} AED ${nf.format(Math.abs(Math.round(v)))}`

/** Negative amounts with a true minus: "−AED 300" is avoided in favour of "− AED 300". */
export const aedPlain = (v: number | null | undefined) =>
  v === null || v === undefined ? `AED ${DASH}` : v < 0 ? `− AED ${nf.format(Math.abs(Math.round(v)))}` : `AED ${nf.format(Math.round(v))}`

/** "12.3k" / "940" / "1.2M" */
export function compact(v: number): string {
  const a = Math.abs(v)
  const s = v < 0 ? '−' : ''
  if (a >= 1_000_000) return `${s}${+(a / 1_000_000).toFixed(1)}M`
  if (a >= 1000) return `${s}${+(a / 1000).toFixed(a >= 10_000 ? 0 : 1)}k`
  return `${s}${Math.round(a)}`
}

/** "18.4%" / "– %" (input is a fraction). */
/** "12.3%" / "−4.0%"; a missing value is a plain "–" (not "– %"). */
export const pct = (v: number | null | undefined, digits = 1) => (v === null || v === undefined || !Number.isFinite(v) ? DASH : `${(v * 100).toFixed(digits).replace('-', '−')}%`)

export const num = (v: number | null | undefined) => (v === null || v === undefined ? DASH : nf.format(v))

/** Nice axis: `steps` equal steps covering `max`. */
export function niceStep(max: number, steps = 4): number {
  if (max <= 0) return 1000
  const raw = max / steps
  const mag = 10 ** Math.floor(Math.log10(raw))
  return [1, 2, 2.5, 5, 10].map((m) => m * mag).find((s) => s >= raw)!
}
