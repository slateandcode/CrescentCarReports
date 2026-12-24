import Link from 'next/link'
import { dueDay, viewDays, viewLong, type HalfLine } from '@/lib/marketing-halves'
import type { Missing } from '@/lib/marketing'

const monthName = (ym: string) => new Date(`${ym}-15T12:00:00Z`).toLocaleDateString('en-GB', { month: 'long', year: 'numeric', timeZone: 'UTC' })
const list = (xs: string[]) => (xs.length > 1 ? `${xs.slice(0, -1).join(', ')} and ${xs[xs.length - 1]}` : (xs[0] ?? ''))

/** "1–15 and 16–31 December 2026", or the months of a longer period. */
function namesOf(keys: string[], ym: string | null): string {
  if (!ym) return list(keys.map(monthName))
  if (keys.length === 1) return viewLong(ym, keys[0] === 'ads_1' ? 'mid' : 'h2')
  return `1–15 and 16–${viewDays(ym, 'h2').to.slice(8)} ${monthName(ym)}`
}
/** "1–15" / "1–15 and 16–31" */
const halvesOnly = (keys: string[], ym: string) => list(keys.map((k) => (k === 'ads_1' ? '1–15' : `16–${viewDays(ym, 'h2').to.slice(8)}`)))
const longDay = (day: string) => new Date(`${day}T12:00:00Z`).toLocaleDateString('en-GB', { weekday: 'short', day: 'numeric', month: 'short', timeZone: 'UTC' })

/**
 * The strip above "Financial summary" that names what isn't recorded yet and which
 * figures it holds back. `ym`: the month on screen; null on Quarter, Year and All time,
 * where the months named are left out of those figures.
 */
export function MissingStrip({ missing, ym, who, overall, today }: { missing: Missing; ym: string | null; who: string; overall?: boolean; today: string }) {
  if (!missing.ads.length && !missing.alaan.length) return null
  const rest = (n: number) => (ym ? 'stay blank until it is' : `leave ${n === 1 ? 'that month' : 'those months'} out until it is`)
  const open = ym ? missing.alaan.filter((l) => today >= dueDay(ym, l as HalfLine)) : missing.alaan
  const shut = ym ? missing.alaan.filter((l) => !open.includes(l)) : []
  return (
    <div role="alert" className="flex flex-wrap items-center gap-3 rounded-card-lg border border-border bg-card px-4 py-3">
      <p className="min-w-0 flex-1 basis-64 text-[13.5px] font-semibold text-attention">
        {missing.ads.length > 0 && (
          <span className="block">
            {overall ? 'Ad' : `${who} ad`} spend for {namesOf(missing.ads, ym)} is not recorded. Cost per lead, cost per customer, ROAS and contribution profit {rest(missing.ads.length)}.
            {overall && ' Enter it on each channel page.'}
          </span>
        )}
        {open.length > 0 && (
          <span className="block">
            Alaan spend for {namesOf(open, ym)} is not recorded. Total inspection cost and contribution profit {rest(open.length)}.
          </span>
        )}
        {ym && shut.length > 0 && (
          <span className="block">
            Alaan spend for {namesOf(shut, ym)} opens on {longDay(dueDay(ym, shut[0] as HalfLine))}. Total inspection cost and contribution profit stay blank until it is in.
          </span>
        )}
      </p>
      {open.length > 0 && (
        <Link href="/operating-costs" className="btn-primary h-10 min-h-0 px-4 text-sm">
          Enter Alaan spend
        </Link>
      )}
    </div>
  )
}

/** "ad" / "Alaan" / "ad and Alaan": what a figure is waiting for; null when both are in. */
export const waitingFor = (m: Missing): string | null => (m.ads.length && m.alaan.length ? 'ad and Alaan' : m.ads.length ? 'ad' : m.alaan.length ? 'Alaan' : null)

/** Why the PDF can't be made yet, or null. */
export function pdfBlock(missing: Missing, ym: string, who: string | null): string | null {
  if (missing.ads.length) return who ? `Enter the ${who} ad spend for ${halvesOnly(missing.ads, ym)} first.` : `Enter the ad spend for ${halvesOnly(missing.ads, ym)} on each channel page first.`
  return missing.alaan.length ? 'Enter the Alaan spend on Operating costs first.' : null
}
