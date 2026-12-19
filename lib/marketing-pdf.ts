import { jsPDF } from 'jspdf'
import autoTable, { type CellHookData, type UserOptions } from 'jspdf-autotable'
import type { ChannelMetrics, MonthReportData, PeriodRecord } from './marketing'
import { AD_CHANNELS, CARD_FEE_RATE, FIELD_EXTRAS_PER_CAR, QUALITY_LABEL, formatPhone, type AdChannel } from './marketing-types'
import { LEAD_QUALITY_LABEL, dayLabel, viewDays, viewLong, viewShort, type MonthView, type ReportWho } from './marketing-halves'

/**
 * The marketing PDF reports (client handover, Dec 2026): 1–15, 16–month end,
 * Month-End, Quarterly and Annual, for Google, TikTok, Meta and All channels.
 * Drawn in the browser from figures the server works out at that moment
 * (loadMonthReport / loadPeriodReport). Imported on demand only: jsPDF is big.
 */

type RGB = [number, number, number]
const INK: RGB = [20, 20, 20]
const GREY: RGB = [110, 110, 110]
const GOLD: RGB = [255, 196, 0]
const RULE: RGB = [228, 228, 228]
const SHADE: RGB = [246, 246, 244]
const GREEN: RGB = [22, 128, 74]
const AMBER: RGB = [176, 98, 10]
const RED: RGB = [200, 45, 45]
const TEAL: RGB = [16, 60, 60]
const WHITE: RGB = [255, 255, 255]
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']

/** The built-in PDF font knows Western letters only. Anything else is left out rather than printed as garbage. */
const clean = (s: string) => s.replace(/−/g, '-').replace(/→/g, 'to').replace(/[^\n\x20-\x7E\u00A0-\u00FF–—‘’“”•…€™]/g, '').replace(/ {2,}/g, ' ')
const cleanNote = (s: string) => {
  const out = clean(s).trim()
  return out || !s.trim() ? out : '(Not in English letters: see the app)'
}
const aed = (v: number) => `${Math.round(v) < 0 ? '-' : ''}AED ${Math.abs(Math.round(v)).toLocaleString('en-AE')}`
const aedOr = (v: number | null) => (v === null ? '-' : aed(v))
const less = (v: number) => `- ${aed(v)}`
const timesOr = (v: number | null) => (v === null ? '-' : `${v.toFixed(2)}x`)
const pctOr = (v: number | null) => (v === null ? '-' : `${(v * 100).toFixed(1)}%`)
const int = (v: number) => v.toLocaleString('en-AE')
const labelOf = (who: ReportWho) => (who === 'all' ? 'All' : AD_CHANNELS.find((c) => c.key === who)!.label)
const titleOf = (who: ReportWho) => (who === 'all' ? 'All Channels' : `${labelOf(who)} Ads`)

type Box = [label: string, value: string, note?: string]

/** A4 page with the black and gold header, and the pieces every report is made of. */
function startReport(title: string, range: string) {
  const doc = new jsPDF({ unit: 'pt', format: 'a4' })
  const W = doc.internal.pageSize.getWidth()
  const H = doc.internal.pageSize.getHeight()
  const X = 40
  const R = W - X
  const INNER = W - X * 2

  const r = {
    doc,
    X,
    R,
    INNER,
    y: 122,
    put(s: string, x: number, y: number, size = 9.5, bold = false, color: RGB = INK, align: 'left' | 'right' | 'center' = 'left') {
      doc
        .setFont('helvetica', bold ? 'bold' : 'normal')
        .setFontSize(size)
        .setTextColor(...color)
      doc.text(clean(s), x, y, { align })
    },
    section(s: string) {
      r.put(s, X, r.y, 12.5, true)
      doc
        .setDrawColor(...GOLD)
        .setLineWidth(2)
        .line(X, r.y + 7, X + 28, r.y + 7)
      r.y += 22
    },
    /** A row of boxes under a small heading. */
    group(heading: string, boxes: Box[]) {
      r.put(heading.toUpperCase(), X, r.y, 8, true, GREY)
      r.y += 8
      const gap = 7
      const w = (INNER - gap * (boxes.length - 1)) / boxes.length
      boxes.forEach(([label, value, note], i) => {
        const x = X + i * (w + gap)
        doc
          .setDrawColor(...RULE)
          .setLineWidth(0.8)
          .roundedRect(x, r.y, w, 52, 5, 5, 'S')
        r.put(label, x + 8, r.y + 14, 7.5, false, GREY)
        r.put(value, x + 8, r.y + 32, 13.5, true, label.startsWith('Contribution') && value !== '-' ? (value.startsWith('-') ? RED : GREEN) : INK)
        if (note) r.put(note, x + 8, r.y + 44, 6.5, false, GREY)
      })
      r.y += 70
    },
    note(s: string) {
      doc.setFont('helvetica', 'normal').setFontSize(7.5)
      for (const line of doc.splitTextToSize(clean(s), INNER) as string[]) {
        r.put(line, X, r.y, 7.5, false, GREY)
        r.y += 10
      }
    },
    newPage() {
      doc.addPage()
      r.y = 56
    },
    table(opts: UserOptions) {
      autoTable(doc, {
        margin: { left: X, right: X, top: 48, bottom: 36 },
        theme: 'plain',
        headStyles: { fontStyle: 'bold', textColor: WHITE, fillColor: INK, lineWidth: 0 },
        ...opts,
      })
      r.y = (doc as unknown as { lastAutoTable: { finalY: number } }).lastAutoTable.finalY
    },
    /** A calculation, line by line, ending on a shaded result. */
    line(label: string, value: string, kind: 'plain' | 'bold' | 'result', loss = false) {
      const end = kind === 'result'
      if (end) {
        r.y += 3
        doc.setFillColor(...SHADE).rect(X, r.y - 12, INNER, 19, 'F')
      }
      r.put(label, X + (end ? 6 : 0), r.y, end ? 10 : 9, kind !== 'plain')
      r.put(value, R - (end ? 6 : 0), r.y, end ? 11 : 9, true, end ? (loss ? RED : GREEN) : INK, 'right')
      if (!end)
        doc
          .setDrawColor(...RULE)
          .setLineWidth(0.6)
          .line(X, r.y + 5, R, r.y + 5)
      r.y += 16
    },
    done(): Blob {
      const n = doc.getNumberOfPages()
      for (let p = 1; p <= n; p++) {
        doc.setPage(p)
        if (p > 1) r.put(`Crescent Car Check · ${title} · ${range}`, X, 28, 8, false, GREY)
        r.put(`Page ${p} of ${n}`, R, H - 20, 8, false, GREY, 'right')
      }
      return doc.output('blob')
    },
    H,
  }

  doc.setFillColor(...INK).rect(0, 0, W, 96, 'F')
  doc.setFillColor(...GOLD).rect(0, 96, W, 3, 'F')
  r.put('CRESCENT CAR CHECK', X, 34, 8.5, true, GOLD)
  r.put(title, X, 60, 21, true, WHITE)
  const made = new Date().toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'Asia/Dubai' })
  r.put(`${range}  ·  ${made}`, X, 80, 9.5, false, [190, 190, 190])
  return r
}
type Report = ReturnType<typeof startReport>

// ── Month reports (1–15, 16–end, Month-End) ──────────────────────────────────

const per = (a: number, b: number) => (b ? a / b : null)
const leadAvg = (m: ChannelMetrics) => (m.customers ? (m.cars / m.customers).toFixed(2) : '-')

function summary(r: Report, m: ChannelMetrics, agency: boolean, half: boolean) {
  r.group('Financial summary', [
    ['Revenue', aed(m.revenue), `${m.cars} paid car${m.cars === 1 ? '' : 's'}`],
    ['Ad spend', aed(m.adSpend), m.otherCosts ? `+ ${aed(m.otherCosts)} other marketing` : undefined],
    ...(agency ? [['Agency fee', aed(m.agencyFee), half ? 'Half of monthly fee' : undefined] as Box] : []),
    ['Inspection cost', aed(m.inspectionCost), 'Fuel, commission, cards'],
    ['Contribution profit', aed(m.contribution ?? 0)],
  ])
  r.group('Sales funnel', [
    ['Total inquiries', int(m.inquiries)],
    ['Sales converted', int(m.customers)],
    ['Cars inspected', int(m.cars)],
    ['Cars per customer', leadAvg(m), 'Cars ÷ customers'],
    ['Conversion rate', pctOr(m.conversion), 'Customers ÷ inquiries'],
  ])
  r.group('Marketing efficiency', [
    ['CPL', aedOr(m.cpl), 'Ad spend ÷ inquiries'],
    ['CAC', aedOr(m.cac), 'Ad spend ÷ customers'],
    ['ROAS', timesOr(m.roas), 'Revenue ÷ ad spend'],
    ...(agency ? [['ROAS incl. agency', timesOr(m.roasInclAgency), 'Revenue ÷ (ads + agency)'] as Box] : []),
  ])
  r.group('Per-inspection economics', [
    ['AOV', aedOr(m.aov), 'Revenue ÷ cars'],
    ['Ad spend / car', aedOr(per(m.adSpend, m.cars))],
    ['Avg inspection cost', aedOr(m.jobCostPerCar)],
    ['Contribution profit / car', aedOr(m.contributionPerCar)],
  ])
}

/** "Day by day": inquiries, cars and revenue for every day. */
function dayByDay(r: Report, from: string, to: string, daily: MonthReportData['daily']) {
  const days: string[] = []
  for (let t = Date.parse(`${from}T12:00:00Z`); t <= Date.parse(`${to}T12:00:00Z`); t += 86_400_000) days.push(new Date(t).toISOString().slice(0, 10))
  const jobs = (d: string) => daily.jobs.filter((j) => j.date === d)
  r.newPage()
  r.section('Day by day')
  const graphs: [string, number[], RGB, boolean][] = [
    ['Inquiries per day', days.map((d) => daily.inquiries.filter((x) => x === d).length), TEAL, false],
    ['Cars per day', days.map((d) => jobs(d).length), GREEN, false],
    ['Revenue per day (AED)', days.map((d) => jobs(d).reduce((a, j) => a + j.revenue, 0)), GREEN, true],
  ]
  for (const [title, values, color, money] of graphs) {
    const total = values.reduce((a, v) => a + v, 0)
    r.put(title, r.X, r.y + 8, 10, true)
    r.put(`${money ? aed(total) : int(total)} in total`, r.R, r.y + 8, 8, false, GREY, 'right')
    lineGraph(r, { values: [values], labels: days.map((d) => String(Number(d.slice(8)))), color, money, height: 140, dot: 1.8, offset: 24 })
    r.y += 40
  }
}

/** One line graph under `r.y`, with a 4-step axis; `r.y` ends on its base line. */
function lineGraph(
  r: Report,
  o: { values: [(number | null)[], ...(number | null)[][]]; labels: string[]; color: RGB; money: boolean; height: number; dot: number; offset: number; shadeLast?: number },
) {
  const { doc, R } = r
  const all = o.values.flat().filter((v): v is number => v !== null)
  const hi = Math.max(0, ...all)
  const lo = Math.min(0, ...all)
  const rough = Math.max(1, (hi - lo) / 4)
  const mag = 10 ** Math.floor(Math.log10(rough))
  const step = o.money ? Math.ceil(rough / mag) * mag : Math.ceil(rough)
  const top = step * Math.max(1, Math.ceil(hi / step))
  const bottom = step * Math.floor(lo / step)
  const left = r.X + 28
  const base = r.y + o.offset + o.height
  const each = (R - left) / o.labels.length
  const x = (i: number) => left + each * (i + 0.5)
  const y = (v: number) => base - ((v - bottom) / (top - bottom)) * o.height
  if (o.shadeLast) doc.setFillColor(...SHADE).rect(R - each * o.shadeLast, base - o.height - 4, each * o.shadeLast, o.height + 4, 'F')
  for (let v = bottom; v <= top + step / 2; v += step) {
    doc
      .setDrawColor(...RULE)
      .setLineWidth(0.6)
      .line(left, y(v), R, y(v))
    r.put(o.money && Math.abs(v) >= 1000 ? `${+(v / 1000).toFixed(1)}k` : String(v), left - 6, y(v) + 2.5, 7.5, false, GREY, 'right')
  }
  const size = each < 17 ? 6.5 : 7.5
  o.labels.forEach((l, i) => r.put(l, x(i), base + 12, size, false, GREY, 'center'))
  doc.setDrawColor(...o.color).setFillColor(...o.color).setLineWidth(1.4)
  const line = o.values[0]
  for (let i = 1; i < line.length; i++) {
    const [a, b] = [line[i - 1], line[i]]
    if (a !== null && b !== null) doc.line(x(i - 1), y(a), x(i), y(b))
  }
  line.forEach((v, i) => v !== null && doc.circle(x(i), y(v), o.dot, 'F'))
  r.y = base
}

function halvesTable(r: Report, d: MonthReportData) {
  const pick = (v: MonthView) => (d.who === 'all' ? d.halves[v].all : d.halves[v].channels[d.who])
  const rows: [string, (m: ChannelMetrics) => string][] = [
    ['Ad spend', (m) => aed(m.adSpend)],
    ['Inquiries', (m) => int(m.inquiries)],
    ['Customers', (m) => int(m.customers)],
    ['Cars inspected', (m) => int(m.cars)],
    ['Conversion rate', (m) => (m.inquiries ? pctOr(m.conversion) : '-')],
    ['Revenue', (m) => aed(m.revenue)],
    ['Cost per lead', (m) => aedOr(m.cpl)],
    ['ROAS', (m) => timesOr(m.roas)],
    ['Contribution profit', (m) => aed(m.contribution ?? 0)],
  ]
  r.newPage()
  r.section('First half vs second half')
  r.table({
    startY: r.y - 4,
    head: [['', viewShort(d.halves.ym, 'mid'), viewShort(d.halves.ym, 'h2'), 'Total']],
    body: rows.map(([l, f]) => [l, f(pick('mid')), f(pick('h2')), f(pick('end'))]),
    styles: { font: 'helvetica', fontSize: 9, textColor: INK, cellPadding: 6, halign: 'right', lineColor: RULE, lineWidth: { bottom: 0.5 } },
    columnStyles: { 0: { halign: 'left' }, 3: { fontStyle: 'bold', fillColor: SHADE } },
  })
  r.y += 34
}

function comments(r: Report, c: MonthReportData['comments']) {
  const rows = [
    ['Lead quality', [c.leadQuality ? LEAD_QUALITY_LABEL[c.leadQuality] : '', cleanNote(c.leadNote)].filter(Boolean).join('. ')],
    ['Notes', cleanNote(c.notes)],
  ].filter(([, v]) => v)
  if (!rows.length) return
  if (r.y > r.H - 140) r.newPage()
  r.section('Manager’s comments')
  r.table({
    startY: r.y - 4,
    body: rows,
    styles: { font: 'helvetica', fontSize: 9.5, textColor: INK, cellPadding: 7, lineColor: RULE, lineWidth: { bottom: 0.6 } },
    columnStyles: { 0: { cellWidth: 140, fontStyle: 'bold' } },
  })
}

const PART: Record<MonthView, (ym: string) => string> = {
  mid: () => '1–15',
  h2: (ym) => `16–${viewDays(ym, 'h2').to.slice(8)}`,
  end: () => 'Month-End',
}
/** "Crescent Google Ads 1-15 Report December 2026.pdf" */
export function monthFileName(who: ReportWho, ym: string, view: MonthView): string {
  const month = new Date(`${ym}-15T12:00:00Z`).toLocaleDateString('en-GB', { month: 'long', year: 'numeric', timeZone: 'UTC' })
  return `Crescent ${titleOf(who)} ${PART[view](ym).replace('–', '-')} Report ${month}.pdf`
}

export function monthReportPdf(d: MonthReportData): Blob {
  const { who, view } = d
  const ym = d.halves.ym
  const range = viewLong(ym, view)
  const { from, to } = viewDays(ym, view)
  const half = view !== 'end'
  const now = d.halves[view]
  const google = who === 'google'
  const label = labelOf(who)
  const r = startReport(`${titleOf(who)} ${PART[view](ym)} Report`, who === 'all' ? `${range}  ·  Google, TikTok and Meta` : google ? `${range}  ·  Prepared for Baher` : range)

  if (who === 'all') {
    const m = now.all
    summary(r, m, true, half)
    r.y += 22
    r.section('Channel comparison')
    const cols = [...AD_CHANNELS.map((c) => now.channels[c.key]), m]
    const rows: [string, (x: ChannelMetrics) => string][] = [
      ['Ad spend', (x) => aed(x.adSpend)],
      ['Agency fee', (x) => (x.agencyFee ? aed(x.agencyFee) : '-')],
      ...(m.otherCosts ? [['Other marketing', (x) => (x.otherCosts ? aed(x.otherCosts) : '-')] as [string, (x: ChannelMetrics) => string]] : []),
      ['Inquiries', (x) => int(x.inquiries)],
      ['Customers', (x) => int(x.customers)],
      ['Cars inspected', (x) => int(x.cars)],
      ['Conversion rate', (x) => pctOr(x.conversion)],
      ['Revenue', (x) => aed(x.revenue)],
      ['Cost per lead', (x) => aedOr(x.cpl)],
      ['CAC', (x) => aedOr(x.cac)],
      ['ROAS', (x) => timesOr(x.roas)],
      ['Contribution profit', (x) => aed(x.contribution ?? 0)],
    ]
    r.table({
      startY: r.y,
      head: [['', ...AD_CHANNELS.map((c) => c.label), 'Total']],
      body: rows.map(([l, f]) => [l, ...cols.map(f)]),
      styles: { font: 'helvetica', fontSize: 8.5, textColor: INK, halign: 'right', cellPadding: { top: 3.2, bottom: 3.2, left: 6, right: 6 }, lineColor: RULE, lineWidth: { bottom: 0.5 } },
      columnStyles: { 0: { halign: 'left', cellWidth: 130 }, 4: { fontStyle: 'bold', fillColor: SHADE } },
    })
    dayByDay(r, from, to, d.daily)
    if (view === 'end') halvesTable(r, d)
    comments(r, d.comments)
    return r.done()
  }

  const m = now.channels[who]
  // Agency rows are Google's; a fee once recorded on another channel still has to show, or the sum wouldn't add up.
  const agency = google || m.agencyFee > 0
  summary(r, m, agency, half)
  r.y += 22
  r.section('How contribution profit is calculated')
  r.y += 16
  const heading = (s: string) => {
    r.put(s.toUpperCase(), r.X, r.y, 7.5, true, GREY)
    r.y += 14
  }
  r.line(`${label} revenue`, aed(m.revenue), 'bold')
  r.y += 2
  heading(`${label} marketing`)
  r.line(`${label} ad spend`, less(m.adSpend), 'plain')
  if (agency) r.line('Agency fee', less(m.agencyFee), 'plain')
  if (m.otherCosts) r.line(`Other ${label} costs`, less(m.otherCosts), 'plain')
  r.y += 2
  heading('Direct inspection costs')
  r.line('Fuel', less(m.fuel), 'plain')
  r.line('Inspector commission', less(m.commission), 'plain')
  r.line(`Card processing (${(CARD_FEE_RATE * 100).toFixed(1)}% of card / online payments)`, less(m.cardFees), 'plain')
  r.line('Total inspection costs', aed(m.inspectionCost), 'bold')
  r.y += 2
  heading('Other direct costs')
  r.line(`Salik / parking / field extras (AED ${FIELD_EXTRAS_PER_CAR} × ${int(m.cars)} cars)`, less(m.fieldExtras), 'plain')
  r.y += 2
  r.line('Contribution profit', aed(m.contribution ?? 0), 'result', (m.contribution ?? 0) < 0)
  r.y += 10
  r.note(
    google
      ? 'ROAS uses direct Google Ads spend only. ROAS incl. agency adds the agency fee. Contribution profit is before fixed salaries and general company overhead.'
      : `ROAS uses ${label} ad spend. Contribution profit is before fixed salaries and general company overhead.`,
  )
  dayByDay(r, from, to, d.daily)
  if (view === 'end') halvesTable(r, d)
  leadLog(r, d, label, range)
  r.y += 30
  comments(r, d.comments)
  return r.done()
}

function leadLog(r: Report, d: MonthReportData, label: string, range: string) {
  r.newPage()
  r.section('Lead log')
  r.put(`Every ${label} lead, ${range}.`, r.X, r.y - 2, 9, false, GREY)
  r.y += 12
  const leads = d.leads.filter((l) => !l.jobOnly)
  const sum = (f: (l: MonthReportData['leads'][number]) => number) => d.leads.reduce((a, l) => a + f(l), 0)
  r.table({
    startY: r.y,
    head: [['Date', 'Phone', 'Quality', 'Notes', 'Cars', 'Revenue (AED)']],
    body: d.leads.length
      ? d.leads.map((l, i) => [
          i && d.leads[i - 1].date === l.date ? '' : dayLabel(l.date),
          l.phone ? formatPhone(l.phone) : '-',
          l.quality ? QUALITY_LABEL[l.quality] : '-',
          cleanNote(l.note),
          l.cars ? String(l.cars) : '-',
          l.revenue ? Math.round(l.revenue).toLocaleString('en-AE') : '-',
        ])
      : [['-', 'No leads', '', '', '', '']],
    foot: [['Total', `${leads.length} lead${leads.length === 1 ? '' : 's'}`, '', '', String(sum((l) => l.cars)), Math.round(sum((l) => l.revenue)).toLocaleString('en-AE')]],
    showFoot: 'lastPage',
    styles: { font: 'helvetica', fontSize: 8.5, textColor: INK, cellPadding: { top: 4, bottom: 4, left: 5, right: 5 }, lineColor: RULE, lineWidth: { bottom: 0.5 } },
    footStyles: { fontStyle: 'bold', fillColor: SHADE, textColor: INK },
    columnStyles: { 0: { cellWidth: 48, fontStyle: 'bold' }, 1: { cellWidth: 92 }, 2: { cellWidth: 62 }, 4: { cellWidth: 34, halign: 'right' }, 5: { cellWidth: 74, halign: 'right' } },
    didParseCell: (c: CellHookData) => {
      if (c.section !== 'body') {
        if (c.column.index >= 4) c.cell.styles.halign = 'right'
        return
      }
      if (c.column.index !== 2) return
      const q = String(c.cell.raw)
      c.cell.styles.textColor = q === 'Good' ? GREEN : q === 'Low intent' ? AMBER : q === 'Irrelevant' ? RED : GREY
      if (q !== '-') c.cell.styles.fontStyle = 'bold'
    },
  })
}

// ── Quarterly and annual reports ─────────────────────────────────────────────

type Records = Record<string, PeriodRecord>
const ZERO: PeriodRecord = { spend: 0, agency: 0, other: 0, inq: 0, paidInq: 0, cust: 0, paidCust: 0, cars: 0, revenue: 0, adRevenue: 0, fuel: 0, comm: 0, card: 0, extras: 0 }
const add = (list: PeriodRecord[]) => list.reduce((a, b) => Object.fromEntries(Object.keys(a).map((k) => [k, a[k as keyof PeriodRecord] + b[k as keyof PeriodRecord]])) as unknown as PeriodRecord, ZERO)
const contribution = (p: PeriodRecord) => p.revenue - p.spend - p.agency - p.other - p.fuel - p.comm - p.card - p.extras
/** Nothing recorded: its cells show a dash. */
const empty = (p: PeriodRecord) => !p.inq && !p.cars && !p.spend && !p.agency && !p.other
const gather = (rec: Records, who: ReportWho, months: string[]) =>
  add(months.flatMap((ym) => (who === 'all' ? [...AD_CHANNELS.map((c) => c.key as string), 'shared'] : [who]).map((c) => rec[`${c}|${ym}`]).filter((x): x is PeriodRecord => !!x)))
const quarterMonths = (y: number, q: number) => [1, 2, 3].map((m) => `${y}-${String((q - 1) * 3 + m).padStart(2, '0')}`)
const yearMonths = (y: number) => [1, 2, 3, 4].flatMap((q) => quarterMonths(y, q))

/** A figure, how it prints, and which direction is better (0 = neither). */
type Figure = { label: string; of: (p: PeriodRecord) => number | null; show: (v: number) => string; better: 1 | 0 | -1; only?: 'agency' | 'other' }
const FIGURES: Figure[] = [
  { label: 'Ad spend', of: (p) => p.spend, show: aed, better: 0 },
  { label: 'Agency fee', of: (p) => p.agency, show: aed, better: 0, only: 'agency' },
  { label: 'Other marketing', of: (p) => p.other, show: aed, better: 0, only: 'other' },
  { label: 'Inquiries', of: (p) => p.inq, show: int, better: 1 },
  { label: 'Cars inspected', of: (p) => p.cars, show: int, better: 1 },
  { label: 'Conversion rate', of: (p) => per(p.cust, p.inq), show: (v) => `${(v * 100).toFixed(1)}%`, better: 1 },
  { label: 'Revenue', of: (p) => p.revenue, show: aed, better: 1 },
  { label: 'Cost per lead', of: (p) => (p.spend ? per(p.spend, p.paidInq) : null), show: aed, better: -1 },
  { label: 'CAC', of: (p) => (p.spend ? per(p.spend, p.paidCust) : null), show: aed, better: -1 },
  { label: 'ROAS', of: (p) => per(p.adRevenue, p.spend), show: (v) => `${v.toFixed(2)}x`, better: 1 },
  { label: 'ROAS incl. agency', of: (p) => per(p.adRevenue, p.spend + p.agency), show: (v) => `${v.toFixed(2)}x`, better: 1, only: 'agency' },
  { label: 'Average per car', of: (p) => per(p.revenue, p.cars), show: aed, better: 1 },
  { label: 'Contribution profit', of: contribution, show: aed, better: 1 },
]
const figuresFor = (who: ReportWho, cols: PeriodRecord[]) => FIGURES.filter((f) => (f.only === 'agency' ? who === 'google' || who === 'all' || cols.some((c) => c.agency) : f.only === 'other' ? cols.some((c) => c.other) : true))
const cell = (f: Figure, p: PeriodRecord) => {
  const v = empty(p) ? null : f.of(p)
  return v === null ? '-' : f.show(v)
}

/** "+12%", "-0.8 pts" or "-", and its colour: green is better, red is worse. */
function change(f: Figure, now: PeriodRecord, was: PeriodRecord): [string, RGB] {
  const a = empty(was) ? null : f.of(was)
  const b = empty(now) ? null : f.of(now)
  if (a === null || b === null || (!a && f.label !== 'Conversion rate')) return ['-', GREY]
  const color = !f.better || Math.abs(b - a) < 1e-9 ? GREY : (b - a) * f.better > 0 ? GREEN : RED
  if (f.label === 'Conversion rate') return [`${b >= a ? '+' : ''}${((b - a) * 100).toFixed(1)} pts`, color]
  const p = ((b - a) / Math.abs(a)) * 100
  return [`${p > 0 ? '+' : ''}${p.toFixed(Math.abs(p) < 10 ? 1 : 0)}%`, color]
}

function headline(r: Report, who: ReportWho, now: PeriodRecord, was: PeriodRecord, wasLabel: string) {
  const groups: [string, string[]][] = [
    ['Financial summary', ['Revenue', 'Ad spend', 'Agency fee', 'Contribution profit']],
    ['Sales', ['Inquiries', 'Cars inspected', 'Conversion rate', 'Average per car']],
    ['Marketing efficiency', ['Cost per lead', 'CAC', 'ROAS', 'ROAS incl. agency']],
  ]
  const { doc, X, INNER } = r
  const known = figuresFor(who, [now, was])
  for (const [title, labels] of groups) {
    r.put(title.toUpperCase(), X, r.y, 8, true, GREY)
    r.y += 8
    const list = labels.map((l) => known.find((f) => f.label === l)).filter((f): f is Figure => !!f)
    const w = (INNER - 7 * (list.length - 1)) / list.length
    list.forEach((f, i) => {
      const x = X + i * (w + 7)
      doc
        .setDrawColor(...RULE)
        .setLineWidth(0.8)
        .roundedRect(x, r.y, w, 54, 5, 5, 'S')
      const v = cell(f, now)
      r.put(f.label, x + 8, r.y + 14, 7.5, false, GREY)
      r.put(v, x + 8, r.y + 33, 14, true, f.label === 'Contribution profit' && v !== '-' ? (contribution(now) < 0 ? RED : GREEN) : INK)
      const [diff, color] = change(f, now, was)
      r.put(empty(was) ? `No ${wasLabel} records` : diff === '-' ? `No change to ${wasLabel} to show` : `${diff} vs ${wasLabel}`, x + 8, r.y + 47, 7, true, empty(was) ? GREY : color)
    })
    r.y += 70
  }
}

function comparison(r: Report, who: ReportWho, title: string, heads: string[], cols: PeriodRecord[], vs?: { now: PeriodRecord; was: PeriodRecord; label: string }) {
  r.y += 8
  r.section(title)
  const figs = figuresFor(who, cols)
  r.table({
    startY: r.y - 4,
    head: [['', ...heads, ...(vs ? [vs.label] : [])]],
    body: figs.map((f) => [f.label, ...cols.map((c) => cell(f, c)), ...(vs ? [change(f, vs.now, vs.was)[0]] : [])]),
    styles: { font: 'helvetica', fontSize: 8.5, textColor: INK, halign: 'right', cellPadding: { top: 3.4, bottom: 3.4, left: 6, right: 6 }, lineColor: RULE, lineWidth: { bottom: 0.5 } },
    columnStyles: { 0: { halign: 'left', cellWidth: 112 } },
    didParseCell: (c: CellHookData) => {
      if (c.column.index === 0) {
        if (c.section === 'head') c.cell.styles.halign = 'left'
        return
      }
      if (c.section !== 'body') return
      if (c.column.index === cols.length) {
        c.cell.styles.fillColor = SHADE
        c.cell.styles.fontStyle = 'bold'
      }
      if (vs && c.column.index === cols.length + 1) {
        c.cell.styles.textColor = change(figs[c.row.index], vs.now, vs.was)[1]
        c.cell.styles.fontStyle = 'bold'
      }
    },
  })
  r.y += 26
}

function monthTrend(r: Report, list: PeriodRecord[], labels: string[], shadeLast?: number) {
  const graphs: [string, (p: PeriodRecord) => number, RGB, boolean][] = [
    ['Inquiries per month', (p) => p.inq, TEAL, false],
    ['Cars per month', (p) => p.cars, GREEN, false],
    ['Revenue per month (AED)', (p) => p.revenue, GREEN, true],
    ['Contribution profit per month (AED)', contribution, GREEN, true],
  ]
  for (const [title, f, color, money] of graphs) {
    r.put(title, r.X, r.y + 8, 10, true)
    lineGraph(r, { values: [list.map((p) => (empty(p) ? null : f(p)))], labels, color, money, height: 112, dot: 1.9, offset: 20, shadeLast })
    r.y += 30
  }
}

function yearTrend(r: Report, years: PeriodRecord[], labels: string[]) {
  const { doc, X, R } = r
  const graphs: [string, (p: PeriodRecord) => number, (v: number) => string, RGB][] = [
    ['Inquiries per year', (p) => p.inq, int, TEAL],
    ['Cars per year', (p) => p.cars, int, GREEN],
    ['Revenue per year', (p) => p.revenue, aed, GREEN],
    ['Contribution profit per year', contribution, aed, GREEN],
  ]
  for (const [title, f, show, color] of graphs) {
    const v = years.map((p) => (empty(p) ? null : f(p)))
    const known = v.filter((x): x is number => x !== null)
    const lo = Math.min(0, ...known)
    const hi = Math.max(0, ...known)
    const height = 92
    r.put(title, X, r.y + 8, 10, true)
    const base = r.y + 30 + height
    const each = (R - X) / years.length
    const x = (i: number) => X + each * (i + 0.5)
    const y = (n: number) => base - ((n - lo) / (hi - lo || 1)) * height
    doc
      .setDrawColor(...RULE)
      .setLineWidth(0.6)
      .line(X, y(0), R, y(0))
    doc.setDrawColor(...color).setLineWidth(1.5)
    for (let i = 1; i < v.length; i++) {
      const [a, b] = [v[i - 1], v[i]]
      if (a !== null && b !== null) doc.line(x(i - 1), y(a), x(i), y(b))
    }
    v.forEach((n, i) => {
      if (n !== null) {
        doc.setFillColor(...color).circle(x(i), y(n), 2.4, 'F')
        r.put(show(n), x(i), y(n) - 7, 8, true, INK, 'center')
      }
      r.put(labels[i], x(i), base + 13, 8, false, GREY, 'center')
    })
    r.y = base + 34
  }
}

function contributionLines(r: Report, who: AdChannel, p: PeriodRecord) {
  const label = labelOf(who)
  r.y += 8
  r.section('How contribution profit is calculated')
  r.y += 14
  r.line(`${label} revenue`, aed(p.revenue), 'bold')
  r.line(`${label} ad spend`, less(p.spend), 'plain')
  if (who === 'google' || p.agency) r.line('Agency fee', less(p.agency), 'plain')
  if (p.other) r.line(`Other ${label} costs`, less(p.other), 'plain')
  r.line('Fuel', less(p.fuel), 'plain')
  r.line('Inspector commission', less(p.comm), 'plain')
  r.line('Card processing', less(p.card), 'plain')
  r.line('Salik / parking / field extras', less(p.extras), 'plain')
  const c = contribution(p)
  r.line('Contribution profit', aed(c), 'result', c < 0)
}

const channelsTable = (r: Report, rec: Records, title: string, months: string[]) => {
  const cols = AD_CHANNELS.map((c) => gather(rec, c.key, months))
  comparison(r, 'all', title, [...AD_CHANNELS.map((c) => c.label), 'Total'], [...cols, gather(rec, 'all', months)])
}
const audience = (who: ReportWho) => (who === 'all' ? 'Google, TikTok and Meta' : who === 'google' ? 'Prepared for Baher' : 'Internal')

/** `soFar`: " (so far, up to 19 Dec)" while the quarter is still running. */
export function quarterReportPdf(who: ReportWho, year: number, quarter: number, rec: Records, soFar: string): Blob {
  const qs = [3, 2, 1, 0].map((back) => {
    const i = year * 4 + (quarter - 1) - back
    return { y: Math.floor(i / 4), q: (i % 4) + 1 }
  })
  const mixed = qs.some((q) => q.y !== year)
  const names = qs.map((q) => (mixed ? `Q${q.q} ${q.y}` : `Q${q.q}`))
  const data = qs.map((q) => gather(rec, who, quarterMonths(q.y, q.q)))
  const months = qs.flatMap((q) => quarterMonths(q.y, q.q))
  const own = quarterMonths(year, quarter)
  const r = startReport(`${titleOf(who)} Quarterly Report`, `Q${quarter} ${year} · ${MONTHS[(quarter - 1) * 3]} to ${MONTHS[quarter * 3 - 1]}${soFar}  ·  ${audience(who)}`)
  headline(r, who, data[3], data[2], names[2])
  comparison(r, who, 'Last four quarters', names, data, { now: data[3], was: data[2], label: `${names[3]} vs ${names[2]}` })
  r.newPage()
  r.section('Trend: last 12 months')
  r.put('This quarter is shaded.', r.X, r.y - 2, 8.5, false, GREY)
  r.y += 14
  monthTrend(
    r,
    months.map((m) => gather(rec, who, [m])),
    months.map((m) => MONTHS[Number(m.slice(5)) - 1]),
    3,
  )
  r.newPage()
  if (who === 'all') channelsTable(r, rec, 'Channels this quarter', own)
  comparison(r, who, 'This quarter, month by month', [...own.map((m) => MONTHS[Number(m.slice(5)) - 1]), `Q${quarter} total`], [...own.map((m) => gather(rec, who, [m])), data[3]])
  if (who !== 'all' && !empty(data[3])) contributionLines(r, who, data[3])
  return r.done()
}

export function yearReportPdf(who: ReportWho, year: number, rec: Records, soFar: string): Blob {
  const years = [3, 2, 1, 0].map((b) => year - b)
  const data = years.map((y) => gather(rec, who, yearMonths(y)))
  const r = startReport(`${titleOf(who)} Annual Report`, `${year}${soFar}  ·  ${audience(who)}`)
  headline(r, who, data[3], data[2], String(year - 1))
  comparison(r, who, 'Last four years', years.map(String), data, { now: data[3], was: data[2], label: `${year} vs ${year - 1}` })
  r.newPage()
  if (data.filter((d) => !empty(d)).length > 1) {
    r.section('Four-year trend')
    r.y += 4
    yearTrend(r, data, years.map(String))
  } else {
    r.section('Month by month')
    r.put('The four-year graphs appear once there are two years of records.', r.X, r.y - 2, 8.5, false, GREY)
    r.y += 14
    monthTrend(
      r,
      yearMonths(year).map((m) => gather(rec, who, [m])),
      MONTHS,
    )
  }
  r.newPage()
  if (who === 'all') channelsTable(r, rec, `Channels in ${year}`, yearMonths(year))
  comparison(r, who, `${year}, quarter by quarter`, ['Q1', 'Q2', 'Q3', 'Q4', String(year)], [...[1, 2, 3, 4].map((q) => gather(rec, who, quarterMonths(year, q))), data[3]])
  if (who !== 'all' && !empty(data[3])) contributionLines(r, who, data[3])
  return r.done()
}

/** "Crescent Google Quarterly 2026 Q4.pdf" / "Crescent All Channels Annual 2026.pdf" */
export const periodFileName = (who: ReportWho, kind: 'quarter' | 'year', year: number, quarter: number) =>
  `Crescent ${who === 'all' ? 'All Channels' : labelOf(who)} ${kind === 'quarter' ? `Quarterly ${year} Q${quarter}` : `Annual ${year}`}.pdf`
