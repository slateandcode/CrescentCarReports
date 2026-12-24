import { viewShort } from '@/lib/marketing-halves'
import type { ChannelMetrics } from '@/lib/marketing'
import { aed, num, pct, times } from './ui'

/** "First half vs second half" rows; a figure stays blank while the spend it's built on is missing. */
export function halfRows(h1: ChannelMetrics, h2: ChannelMetrics, total: ChannelMetrics): [string, string, string, string][] {
  const row = (label: string, f: (m: ChannelMetrics) => string, needs?: 'ads' | 'both'): [string, string, string, string] => {
    const show = (m: ChannelMetrics) => (needs && (m.missing.ads.length || (needs === 'both' && m.missing.alaan.length)) ? '–' : f(m))
    return [label, show(h1), show(h2), show(total)]
  }
  return [
    row('Ad spend', (m) => aed(m.adSpend), 'ads'),
    row('Inquiries', (m) => num(m.inquiries)),
    row('Customers', (m) => num(m.customers)),
    row('Cars inspected', (m) => num(m.cars)),
    row('Conversion rate', (m) => (m.inquiries ? pct(m.conversion) : '–')),
    row('Revenue', (m) => aed(m.revenue)),
    row('Cost per lead', (m) => (m.cpl === null ? '–' : aed(m.cpl)), 'ads'),
    row('ROAS', (m) => (m.roas === null ? '–' : times(m.roas)), 'ads'),
    row('Contribution profit', (m) => aed(m.contribution ?? 0), 'both'),
  ]
}

export function HalvesTable({ ym, h1, h2, total, hint }: { ym: string; h1: ChannelMetrics; h2: ChannelMetrics; total: ChannelMetrics; /** What to enter to fill the blanks; null when there are none. */ hint: string | null }) {
  return (
    <section className="overflow-hidden rounded-card-lg border border-border bg-card">
      <div className="px-4 pb-2 pt-5 sm:px-5">
        <h3 className="text-[17px] font-semibold text-text-primary">First half vs second half</h3>
        {hint && <p className="mt-1 text-[12.5px] font-medium text-attention">{hint}</p>}
      </div>
      <table className="w-full table-fixed text-[12.5px] sm:text-[14px]">
        <thead>
          <tr className="border-b border-border text-[11px] font-semibold uppercase tracking-[0.04em] text-text-secondary">
            <th className="w-[31%] px-4 py-2 text-left sm:px-5">
              <span className="sr-only">Figure</span>
            </th>
            {[viewShort(ym, 'mid'), viewShort(ym, 'h2'), 'Total'].map((l) => (
              <th key={l} className="px-2 py-2 text-right sm:px-5">
                {l}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {halfRows(h1, h2, total).map(([label, a, b, t]) => (
            <tr key={label} className="border-b border-border last:border-0">
              <th scope="row" className="px-4 py-2.5 text-left font-medium text-text-secondary sm:px-5">
                {label}
              </th>
              <td className="px-2 py-2.5 text-right tabular-nums text-text-primary sm:px-5">{a}</td>
              <td className="px-2 py-2.5 text-right tabular-nums text-text-primary sm:px-5">{b}</td>
              <td className="bg-subtle/50 px-2 py-2.5 text-right font-semibold tabular-nums text-text-primary sm:px-5">{t}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </section>
  )
}
