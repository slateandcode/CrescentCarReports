import { viewShort, type HalfSpend } from '@/lib/marketing-halves'
import type { ChannelMetrics } from '@/lib/marketing'
import { aed, num, pct, times } from './ui'

/** "First half vs second half" rows; spend figures stay blank while a half's ad spend is missing. */
export function halfRows(h1: ChannelMetrics, h2: ChannelMetrics, total: ChannelMetrics, in1: boolean, in2: boolean): [string, string, string, string][] {
  const row = (label: string, f: (m: ChannelMetrics) => string, needsSpend = false): [string, string, string, string] => [
    label,
    needsSpend && !in1 ? '–' : f(h1),
    needsSpend && !in2 ? '–' : f(h2),
    needsSpend && !(in1 && in2) ? '–' : f(total),
  ]
  return [
    row('Ad spend', (m) => aed(m.adSpend), true),
    row('Inquiries', (m) => num(m.inquiries)),
    row('Customers', (m) => num(m.customers)),
    row('Cars inspected', (m) => num(m.cars)),
    row('Conversion rate', (m) => (m.inquiries ? pct(m.conversion) : '–')),
    row('Revenue', (m) => aed(m.revenue)),
    row('Cost per lead', (m) => (m.cpl === null ? '–' : aed(m.cpl)), true),
    row('ROAS', (m) => (m.roas === null ? '–' : times(m.roas)), true),
    row('Contribution profit', (m) => aed(m.contribution ?? 0), true),
  ]
}

export function HalvesTable({ ym, h1, h2, total, first, second, hint }: { ym: string; h1: ChannelMetrics; h2: ChannelMetrics; total: ChannelMetrics; first: HalfSpend[]; second: HalfSpend[]; hint: string }) {
  const [in1, in2] = [first, second].map((half) => half.every((s) => s.amount !== null))
  return (
    <section className="overflow-hidden rounded-card-lg border border-border bg-card">
      <div className="px-4 pb-2 pt-5 sm:px-5">
        <h3 className="text-[17px] font-semibold text-text-primary">First half vs second half</h3>
        {!(in1 && in2) && <p className="mt-1 text-[12.5px] font-medium text-attention">{hint}</p>}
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
          {halfRows(h1, h2, total, in1, in2).map(([label, a, b, t]) => (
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
