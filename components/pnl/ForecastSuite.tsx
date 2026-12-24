'use client'

import { useRef, useState, useTransition } from 'react'
import { Check, Plus, RotateCcw, Save, Trash2 } from 'lucide-react'
import { cn } from '@/lib/utils'
import { CARD_FEE_FIXED, CARD_FEE_RATE } from '@/lib/marketing-types'
import type { Pnl } from '@/lib/pnl'
import type { ExtraCost, PayEdit, PayMode, Scenario, ScenarioInputs } from '@/lib/pnl-scenarios'
import { deleteScenario, saveScenario } from '@/app/(app)/pnl/actions'
import { WhatIf } from '@/components/marketing/WhatIf'
import { Card, CardTitle } from '@/components/marketing/ui'
import { ClientsBox, NumberBox, PRESET_PRICE, SimpleBox, TEXT_INPUT, amountOf, type BoxResult } from './forecast-boxes'
import { aedPlain, pct } from './format'

/**
 * "What if" (client update, Dec 2026): a box per source, then the team, pay,
 * fixed costs and gateway fees, added up into a forecast month next to the base
 * month's actual. Every figure starts from the base month; nothing here changes a
 * real one. The forecast is the actual plus what each box changes, so the revenue
 * no source explains stays exactly as it was.
 */

const ADS = [
  { key: 'google', label: 'Google' },
  { key: 'meta', label: 'Meta' },
  { key: 'tiktok', label: 'TikTok' },
] as const
/** The forecast table's order and names. */
const TABLE_SOURCES = [
  { key: 'google', label: 'Google · new customers' },
  { key: 'meta', label: 'Meta · new customers' },
  { key: 'tiktok', label: 'TikTok · new customers' },
  { key: 'referral', label: 'Referral' },
  { key: 'other', label: 'Other' },
  { key: 'b2b', label: 'B2B clients (bank transfer)' },
] as const
type SourceId = (typeof TABLE_SOURCES)[number]['key']

const START: ScenarioInputs = {
  cards: {},
  pay: {},
  fixed: { vals: {}, extras: [] },
  perDay: '4',
  days: '26',
  util: '70',
  stripeRate: String(+(CARD_FEE_RATE * 100).toFixed(2)),
  stripeFixed: String(CARD_FEE_FIXED),
  cardShare: null,
}

const PANEL = 'mb-6 scroll-mt-32 border-t border-border pt-5 sm:rounded-[14px] sm:border sm:bg-card sm:p-6'
const EYEBROW = 'text-[12px] font-semibold uppercase tracking-[0.08em] text-text-secondary'
const PANEL_NOTE = 'mt-1 text-[12.5px] leading-snug text-text-secondary'
const PRIMARY = 'inline-flex h-10 shrink-0 items-center gap-1.5 rounded-xl bg-text-primary text-card transition hover:opacity-90 disabled:opacity-60'
const s = (n: number) => (n === 1 ? '' : 's')
const sum = <T,>(xs: T[], f: (x: T) => number) => xs.reduce((a, x) => a + f(x), 0)

const savedOn = (iso: string) => {
  const d = new Date(iso)
  const tz = { timeZone: 'Asia/Dubai' }
  return `${d.toLocaleDateString('en-GB', { weekday: 'short', day: 'numeric', month: 'short', ...tz })}, ${d.toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit', ...tz })}`
}

export function ForecastSuite({ base, scenarios: initial }: { base: Pnl['base']; scenarios: Scenario[] }) {
  const { lines, forecast: f, short } = base
  const [scenarios, setScenarios] = useState(initial)
  const [openId, setOpenId] = useState<string | null>(null)
  const [name, setName] = useState('')
  const [justSaved, setJustSaved] = useState<string | null>(null)
  const [deleting, setDeleting] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [busy, startBusy] = useTransition()

  /** What the boxes start from; a new `round` mounts them afresh with it. */
  const [startCards, setStartCards] = useState<ScenarioInputs['cards']>({})
  const [round, setRound] = useState(0)
  /** What is typed in the boxes now, for saving. */
  const cards = useRef<ScenarioInputs['cards']>({})
  const [results, setResults] = useState<Partial<Record<SourceId, BoxResult | null>>>({})
  const [tab, setTab] = useState<SourceId>(f.channels ? 'google' : 'b2b')

  const [pay, setPay] = useState(START.pay)
  const [fixed, setFixed] = useState(START.fixed)
  const [knobs, setKnobs] = useState(() => knobsOf(START))
  const [cardShare, setCardShare] = useState<string | null>(null)

  const start = (inputs: ScenarioInputs) => {
    setStartCards(inputs.cards)
    cards.current = { ...inputs.cards }
    setPay(inputs.pay)
    setFixed(inputs.fixed)
    setKnobs(knobsOf(inputs))
    setCardShare(inputs.cardShare)
    setResults({})
    setRound((r) => r + 1)
    setError(null)
  }
  const report = (key: SourceId) => (r: BoxResult | null) => setResults((o) => ({ ...o, [key]: r }))
  const remember = (key: SourceId) => (v: unknown) => {
    cards.current = { ...cards.current, [key]: v }
  }

  // ── The base month, source by source ───────────────────────────────────────
  const actual = {} as Record<SourceId, BoxResult>
  if (f.channels) for (const { key } of ADS) {
    const c = f.channels[key]
    actual[key] = { revenue: c.revenue, marketing: c.adSpend + c.agencyFee + c.otherCosts, inspection: c.inspectionCost, cars: c.cars }
  }
  for (const x of f.sources) actual[x.key] = { revenue: x.cars * (x.aov ?? 0), marketing: 0, inspection: x.cars * x.costPerCar, cars: x.cars }
  const keys = Object.keys(actual) as SourceId[]
  const known = (field: 'revenue' | 'marketing' | 'inspection') => sum(keys, (k) => actual[k][field])
  const inspectionWas = f.inspectionCost > 0 ? f.inspectionCost : known('inspection')
  const fixedWas = lines.totalCosts - lines.marketing - lines.paymentFees - inspectionWas - f.salaries

  // ── The forecast: the actual plus what each box changes ────────────────────
  /** The boxes show rounded figures: a few dirhams apart is still "unchanged". */
  const forecastOf = (k: SourceId): BoxResult => {
    const [now, was] = [results[k], actual[k]]
    if (!now) return was
    return Math.abs(now.revenue - was.revenue) + Math.abs(now.marketing - was.marketing) + Math.abs(now.inspection - was.inspection) < 25 ? was : now
  }
  const change = (field: 'revenue' | 'marketing' | 'inspection' | 'cars', of = keys) => sum(of, (k) => forecastOf(k)[field] - actual[k][field])
  const cardable = keys.filter((k) => k !== 'b2b')
  const revenue = lines.revenue + change('revenue')
  const marketing = lines.marketing + change('marketing')
  const jobs = Math.max(0, f.jobs + change('cars'))

  const cardRevenue = Math.max(0, f.cardable.revenue + change('revenue', cardable))
  const cardJobs = Math.max(0, f.cardable.jobs + change('cars', cardable))
  const shareWas = f.cardable.revenue > 0 ? Math.min(100, (lines.paymentFees / (CARD_FEE_RATE * f.cardable.revenue + CARD_FEE_FIXED * Math.max(1, f.cardable.jobs))) * 100) : 0
  const share = cardShare === null ? shareWas : Math.min(100, amountOf(cardShare))
  const fees = (share / 100) * ((amountOf(knobs.stripeRate) / 100) * cardRevenue + amountOf(knobs.stripeFixed) * cardJobs)

  // ── Team ───────────────────────────────────────────────────────────────────
  const full = amountOf(knobs.perDay) * amountOf(knobs.days)
  const each = full * (Math.min(100, amountOf(knobs.util)) / 100)
  const needed = each > 0 ? Math.max(1, Math.ceil(jobs / each - 1e-9)) : 0
  const room = Math.max(0, Math.floor(needed * each - jobs))
  const modeOf = (id: string): PayMode => pay[id]?.mode ?? 'car'
  const staff = f.people.map((p) => ({ key: p.id, name: p.name, role: p.admin ? 'Admin' : p.trainee ? 'Trainee' : 'Inspector', base: p.base, comm: p.commission, trainee: p.trainee, isNew: false }))
  /** A trainee rides along on someone's car, so they take no jobs of their own until they are given a commission. */
  const takesJobs = (p: { key: string; trainee: boolean }) => modeOf(p.key) === 'car' && (!p.trainee || amountOf(pay[p.key]?.comm ?? '') > 0)
  const inspecting = staff.filter(takesJobs).length
  const hire = needed - inspecting
  const newBase = staff.length ? sum(staff, (p) => p.base) / staff.length : 2000
  const hires = Array.from({ length: Math.max(0, hire) }, (_, i) => ({ key: `new-${i}`, name: `New inspector ${i + 1}`, role: 'To hire', base: newBase, comm: f.avgCommission, trainee: false, isNew: true }))
  const team = [...staff, ...hires]
  const sharing = Math.max(1, team.filter(takesJobs).length)
  const typed = (edit: string | undefined, was: number) => (edit === undefined ? was : amountOf(edit))
  const paid = team.map((p) => {
    const edit = pay[p.key] ?? {}
    const mode = modeOf(p.key)
    const counted = mode === 'all' ? jobs : takesJobs(p) ? jobs / sharing : 0
    const salary = typed(edit.base, p.base)
    const commission = typed(edit.comm, p.comm) * counted
    return { ...p, mode, counted, salary, commission, baseText: edit.base ?? String(Math.round(p.base)), commText: edit.comm ?? String(Math.round(p.comm * 100) / 100) }
  })
  const salaries = sum(paid, (p) => p.salary)
  const commissions = sum(paid, (p) => p.commission)
  /** The boxes' cost per car already holds the average commission. */
  const commissionChange = commissions - f.avgCommission * jobs
  const inspection = inspectionWas + change('inspection') + commissionChange
  const setPerson = (key: string, edit: PayEdit) => setPay((o) => ({ ...o, [key]: { ...o[key], ...edit } }))

  // ── Fixed costs ────────────────────────────────────────────────────────────
  const unlisted = fixedWas - sum(f.fixedLines, (l) => l.amount)
  const fixedLines = [...f.fixedLines, ...(Math.abs(unlisted) >= 1 ? [{ key: 'unlisted', label: 'Other costs not listed', recurring: true, amount: unlisted }] : [])].map((l) => ({
    ...l,
    now: typed(fixed.vals[l.key], l.amount),
    text: fixed.vals[l.key] ?? String(Math.round(l.amount)),
  }))
  const monthly = fixedLines.filter((l) => l.recurring)
  const oneOffs = fixedLines.filter((l) => !l.recurring)
  const fixedNow = sum(fixedLines, (l) => l.now) + sum(fixed.extras, (x) => amountOf(x.amount))
  const setExtra = (id: string, edit: Partial<ExtraCost>) => setFixed((o) => ({ ...o, extras: o.extras.map((x) => (x.id === id ? { ...x, ...edit } : x)) }))

  const contribution = revenue - marketing - inspection - fees
  const net = contribution - salaries - fixedNow

  // ── Saving ─────────────────────────────────────────────────────────────────
  const open = scenarios.find((x) => x.id === openId) ?? null
  const save = (asNew: boolean) => {
    const id = !asNew && open ? open.id : undefined
    const data = {
      base: base.label,
      summary: { net, jobs: Math.round(jobs), inspectors: needed },
      inputs: { cards: cards.current, pay, fixed, ...knobs, cardShare },
    }
    startBusy(async () => {
      const r = await saveScenario({ id, name: name.trim() || `Scenario ${scenarios.length + 1}`, data }).catch(() => ({ ok: false as const, error: 'That didn’t save. Check your connection and try again.' }))
      if (!r.ok) return setError(r.error)
      setError(null)
      setScenarios((xs) => (id ? xs.map((x) => (x.id === id ? r.scenario : x)) : [r.scenario, ...xs]))
      setOpenId(r.scenario.id)
      setName(r.scenario.name)
      setJustSaved(r.scenario.id)
      setTimeout(() => setJustSaved(null), 2200)
    })
  }
  const openScenario = (x: Scenario) => {
    start({ ...START, ...x.data.inputs })
    setOpenId(x.id)
    setName(x.name)
  }
  const remove = (id: string) =>
    startBusy(async () => {
      const r = await deleteScenario(id).catch(() => ({ ok: false as const, error: 'That didn’t delete. Check your connection and try again.' }))
      setDeleting(null)
      if (!r.ok) return setError(r.error)
      setError(null)
      setScenarios((xs) => xs.filter((x) => x.id !== id))
      if (openId === id) setOpenId(null)
    })
  const saved = open !== null && justSaved === open.id
  const cardSave = (
    <button type="button" onClick={() => save(false)} disabled={busy} className={cn(PRIMARY, 'px-4 text-sm font-semibold')}>
      {saved ? <Check size={14} strokeWidth={2.6} /> : <Save size={14} strokeWidth={2.4} />}
      {saved ? 'Saved' : 'Save'}
    </button>
  )
  const errorNote = error && (
    <p role="alert" className="text-[12.5px] font-semibold text-fail">
      {error}
    </p>
  )

  // ── The table ──────────────────────────────────────────────────────────────
  const rows = TABLE_SOURCES.filter((x) => actual[x.key])
  const clientsNow = results.b2b?.parts
  const clientRows: Line[] = [
    ...f.b2bClients.map((c) => ({ label: c.label, was: c.cars * c.aov, now: clientsNow ? (clientsNow.find((x) => x.label === c.label)?.revenue ?? 0) : c.cars * c.aov, kind: 'sub' as const })),
    ...(clientsNow ?? []).filter((x) => !f.b2bClients.some((c) => c.label === x.label)).map((x) => ({ label: x.label || 'New client', was: 0, now: x.revenue, kind: 'sub' as const })),
  ]
  const restRevenue = lines.revenue - known('revenue')
  const restProfit = restRevenue - (lines.marketing - known('marketing')) - (inspectionWas - known('inspection'))
  const own = (r: BoxResult) => r.revenue - r.marketing - r.inspection
  const table: Line[] = [
    { label: 'Revenue by source', kind: 'head' },
    ...rows.flatMap((x): Line[] => [{ label: x.label, was: actual[x.key].revenue, now: forecastOf(x.key).revenue }, ...(x.key === 'b2b' ? clientRows : [])]),
    { label: 'Direct, returning and not tracked to a source', was: restRevenue, now: restRevenue },
    { label: 'Total revenue', was: lines.revenue, now: revenue, kind: 'total' },
    { label: 'Contribution profit', kind: 'head' },
    { label: 'Less marketing (ads, agency, other)', was: lines.marketing, now: marketing },
    { label: 'Less inspection costs (fuel, commission, Salik, parking)', was: inspectionWas, now: inspection },
    { label: 'Less payment gateway fees (card jobs only)', was: lines.paymentFees, now: fees },
    { label: 'Contribution profit', was: lines.revenue - lines.marketing - inspectionWas - lines.paymentFees, now: contribution, kind: 'total', note: `${pct(revenue > 0 ? contribution / revenue : null)} of revenue` },
    { label: 'Contribution profit by source', kind: 'head' },
    ...rows.map((x): Line => ({ label: x.label, was: own(actual[x.key]), now: own(forecastOf(x.key)) })),
    { label: 'Direct, returning and not tracked', was: restProfit, now: restProfit },
    ...(Math.abs(commissionChange) >= 1 ? [{ label: 'Commission rate changes (pay above)', was: 0, now: -commissionChange }] : []),
    { label: 'Less payment gateway fees', was: -lines.paymentFees, now: -fees },
    { label: 'Salaries and fixed costs', kind: 'head' },
    { label: `Base salaries (${team.length} ${team.length === 1 ? 'person' : 'people'})`, was: f.salaries, now: salaries },
    ...monthly.map((l) => ({ label: l.label, was: l.amount, now: l.now })),
    ...oneOffs.map((l) => ({ label: `${l.label} (one-off)`, was: l.amount, now: l.now })),
    ...fixed.extras.map((x) => ({ label: x.label || 'New cost', was: 0, now: amountOf(x.amount) })),
    { label: 'Total salaries and fixed costs', was: f.salaries + fixedWas, now: salaries + fixedNow, kind: 'total' },
  ]
  const scale = Math.max(1, Math.abs(lines.netProfit), Math.abs(net))
  const tabs = [...(f.channels ? ADS : []), ...f.sources]

  const fixedRow = (l: (typeof fixedLines)[number]) => (
    <div key={l.key} className="flex items-center justify-between gap-3 px-3 py-2 sm:px-4">
      <label htmlFor={`fx-${l.key}`} className="min-w-0 text-[13.5px] font-medium text-text-primary">
        {l.label}
        <span className="block text-[11.5px] font-normal text-text-secondary">
          {short} was {aedPlain(l.amount)}
        </span>
      </label>
      <NumberBox id={`fx-${l.key}`} unit="AED" value={l.text} onChange={(v) => setFixed((o) => ({ ...o, vals: { ...o.vals, [l.key]: v } }))} className="h-10 w-[128px] shrink-0" inputClass="w-full min-w-0 text-[15px]" />
    </div>
  )

  return (
    <div className="space-y-6 sm:space-y-8">
      <Card>
        <CardTitle title="Saved scenarios" sub="Set up the what-ifs, then name and save them at the bottom of this page. Open one here to compare." />
        {scenarios.length === 0 ? (
          <p className="mt-4 text-[12.5px] text-text-secondary">Nothing saved yet.</p>
        ) : (
          <div className="mt-4 divide-y divide-border overflow-hidden rounded-card border border-border">
            {scenarios.map((x) => (
              <div key={x.id} className={cn('grid grid-cols-[1fr_auto] items-center gap-x-4 gap-y-2 px-4 py-3 sm:grid-cols-[1fr_auto_auto]', x.id === openId && 'bg-subtle/50')}>
                <div className="min-w-0">
                  <p className="truncate text-[14px] font-semibold text-text-primary">
                    {x.name}
                    {x.id === openId && <span className="ml-2 text-[11px] font-medium text-text-secondary">open now</span>}
                  </p>
                  <p className="text-[12px] text-text-secondary">
                    Saved {savedOn(x.savedAt)} · from {x.data.base}
                  </p>
                </div>
                <div className="col-span-2 text-[12.5px] tabular-nums text-text-secondary sm:col-span-1 sm:text-right">
                  <span className={cn('block text-[15px] font-semibold', x.data.summary.net < 0 ? 'text-fail' : 'text-text-primary')}>{aedPlain(x.data.summary.net)} net profit</span>
                  {x.data.summary.jobs} jobs · {x.data.summary.inspectors} inspector{s(x.data.summary.inspectors)}
                </div>
                <div className="col-span-2 flex gap-2 sm:col-span-1">
                  <button type="button" onClick={() => openScenario(x)} className="h-9 rounded-[10px] bg-subtle px-3.5 text-[12.5px] font-semibold text-text-primary transition hover:brightness-95">
                    Open
                  </button>
                  {deleting === x.id ? (
                    <button type="button" autoFocus onBlur={() => setDeleting(null)} onClick={() => remove(x.id)} disabled={busy} className="h-9 rounded-[10px] bg-fail px-3.5 text-[12.5px] font-semibold text-white disabled:opacity-60">
                      Delete it
                    </button>
                  ) : (
                    <button type="button" aria-label={`Delete ${x.name}`} onClick={() => setDeleting(x.id)} className="grid h-9 w-9 place-items-center rounded-[10px] text-text-secondary transition hover:bg-subtle">
                      <Trash2 size={15} strokeWidth={2.2} />
                    </button>
                  )}
                </div>
              </div>
            ))}
          </div>
        )}
        {errorNote && <div className="mt-3">{errorNote}</div>}
      </Card>

      <p className="px-1 text-[12.5px] leading-snug text-text-secondary">
        Every box starts from {base.label}, with the price per car at AED {PRESET_PRICE} (B2B clients keep their own price). Change any of them and the overall forecast further down moves with it. Google, Meta and TikTok count new customers only, as on the Marketing pages.
      </p>

      {/* Phones: one source at a time; all of them still count. */}
      <div role="tablist" aria-label="Source" className="-mx-1 flex gap-1.5 overflow-x-auto px-1 [scrollbar-width:none] sm:hidden [&::-webkit-scrollbar]:hidden">
        {tabs.map((t) => (
          <button
            key={t.key}
            type="button"
            role="tab"
            aria-selected={tab === t.key}
            onClick={() => setTab(t.key)}
            className={cn('min-h-10 shrink-0 rounded-full border px-4 text-[13.5px] font-semibold transition-colors', tab === t.key ? 'border-accent/50 bg-accent/10 text-text-primary' : 'border-border bg-card text-text-secondary')}
          >
            {t.label}
          </button>
        ))}
      </div>

      {f.channels ? (
        ADS.map((c) => (
          <div key={`${c.key}-${round}`} className={cn(tab !== c.key && 'hidden sm:block')}>
            <WhatIf
              title={`${c.label} · what if`}
              label={c.label}
              ready
              emptyNote={`No ${c.label} inspections from new customers in ${base.label}, so there is nothing to start from.`}
              note={c.key === 'google' ? 'The agency fee and other marketing costs stay as they were.' : 'Other marketing costs stay as they were.'}
              base={f.channels![c.key]}
              onResult={report(c.key)}
              presetAov={PRESET_PRICE}
              costNote="Fuel, commission, Salik. Payment gateway fees are separate"
              resetLabel="Reset"
              headerExtra={cardSave}
              values={startCards[c.key]}
              onValues={remember(c.key)}
            />
          </div>
        ))
      ) : (
        <Card>
          <h2 className="text-base font-semibold text-text-primary">Google, Meta and TikTok</h2>
          <p className="mt-1 text-[13px] text-text-secondary">The marketing figures for {base.label} could not be loaded.</p>
        </Card>
      )}
      {f.sources.map((x) => (
        <div key={`${x.key}-${round}`} className={cn(tab !== x.key && 'hidden sm:block')}>
          {x.key === 'b2b' ? (
            <ClientsBox seed={x} clients={f.b2bClients} baseLabel={base.label} initial={startCards.b2b} onResult={report('b2b')} onValues={remember('b2b')} header={cardSave} />
          ) : (
            <SimpleBox seed={x} baseLabel={base.label} initial={startCards[x.key]} onResult={report(x.key)} onValues={remember(x.key)} header={cardSave} />
          )}
        </div>
      ))}

      <div id="pnl-overall" className="scroll-mt-32">
        <Card className="p-4 sm:p-[22px]">
          <CardTitle
            title="Overall profit & loss · forecast"
            sub="All the what-ifs above added together"
            right={
              <button
                type="button"
                onClick={() => {
                  start(START)
                  setOpenId(null)
                  setName('')
                }}
                className="inline-flex items-center gap-1.5 rounded-[10px] bg-subtle px-3 py-2 text-[12.5px] font-semibold text-text-primary transition hover:brightness-95"
              >
                <RotateCcw size={13} strokeWidth={2.4} />
                Reset everything
              </button>
            }
          />

          <div id="pnl-team" className={PANEL}>
            <p className={EYEBROW}>Team needed</p>
            <div className="mt-3 grid gap-3 sm:grid-cols-3 sm:gap-4">
              <BigFigure value={String(Math.round(jobs))} label={`jobs a month · about ${(jobs / Math.max(1, amountOf(knobs.days))).toFixed(1)} a day`} sub={`${short} was ${f.jobs}`} />
              <BigFigure
                value={String(needed)}
                label={`inspector${s(needed)} needed`}
                sub={`You have ${inspecting} inspecting now · ${hire > 0 ? `hire ${hire} more` : hire < 0 ? `${-hire} spare` : 'no change'}`}
              />
              <BigFigure value={pct(needed > 0 && full > 0 ? jobs / (needed * full) : null)} label="of full capacity used" sub={`Room for ${room} more job${s(room)} before the next hire`} />
            </div>
            <div className="mt-5 grid grid-cols-2 gap-x-4 gap-y-4 border-t border-border pt-5 sm:grid-cols-3 sm:gap-x-6">
              <Knob id="kn-day" label="Jobs per inspector a day" hint="Most one can do" unit="jobs" value={knobs.perDay} onChange={(v) => setKnobs((o) => ({ ...o, perDay: v }))} />
              <Knob id="kn-days" label="Working days a month" hint="Each inspector works 6 days a week" unit="days" value={knobs.days} onChange={(v) => setKnobs((o) => ({ ...o, days: v }))} />
              <Knob id="kn-util" label="Hire at this utilisation" hint="Add an inspector once the team is this full" unit="%" value={knobs.util} onChange={(v) => setKnobs((o) => ({ ...o, util: v }))} />
            </div>
            <p className="mt-4 text-[12px] leading-snug text-text-secondary">
              One inspector takes about {Math.round(each)} jobs a month at {Math.round(amountOf(knobs.util))}% ({amountOf(knobs.perDay)} a day × {amountOf(knobs.days)} days).
            </p>
          </div>

          <div id="pnl-pay" className={PANEL}>
            <p className={EYEBROW}>Pay per person</p>
            <p className={PANEL_NOTE}>
              Change anyone’s base salary or commission per car. Jobs are shared evenly between the people who inspect. Commission is either per car a person does, or on every job the company books.
            </p>
            <div className="mt-4 overflow-hidden rounded-card border border-border">
              <div className="hidden grid-cols-[1fr_150px_150px_170px] gap-x-4 bg-subtle/50 px-4 py-2.5 text-[10.5px] font-semibold uppercase tracking-[0.06em] text-text-secondary sm:grid">
                <span>Person</span>
                <span className="text-right">Base salary a month</span>
                <span className="text-right">Commission rate</span>
                <span className="text-right text-text-primary">Paid this month</span>
              </div>
              {paid.map((p) => (
                <div key={p.key} className="grid grid-cols-2 items-center gap-x-4 gap-y-2 border-t border-border px-4 py-3 first:border-t-0 sm:grid-cols-[1fr_150px_150px_170px]">
                  <div className="col-span-2 min-w-0 sm:col-span-1">
                    <p className="text-[14px] font-semibold text-text-primary">{p.name}</p>
                    <p className="text-[12px] text-text-secondary">
                      {p.role}
                      {p.isNew ? ' · needed for the jobs above' : ''}
                    </p>
                    <div role="group" aria-label={`${p.name} commission type`} className="mt-2 grid grid-cols-2 rounded-[10px] bg-subtle p-0.5 text-[12px] font-semibold sm:inline-grid sm:grid-cols-[auto_auto]">
                      {(
                        [
                          ['car', 'Per car they do', 'Per car'],
                          ['all', 'On every job the company books', 'Every job'],
                        ] as const
                      ).map(([mode, long, brief]) => (
                        <button
                          key={mode}
                          type="button"
                          aria-pressed={p.mode === mode}
                          onClick={() => setPerson(p.key, { mode })}
                          className={cn('rounded-[8px] px-3 py-2 text-center transition sm:py-1.5', p.mode === mode ? 'bg-card text-text-primary shadow-sm' : 'text-text-secondary')}
                        >
                          <span className="sm:hidden">{brief}</span>
                          <span className="hidden sm:inline">{long}</span>
                        </button>
                      ))}
                    </div>
                  </div>
                  <PayBox id={`pay-${p.key}-base`} label="Base salary" value={p.baseText} onChange={(v) => setPerson(p.key, { base: v })} />
                  <PayBox id={`pay-${p.key}-comm`} label={p.mode === 'all' ? 'Commission per company job' : 'Commission per car'} value={p.commText} onChange={(v) => setPerson(p.key, { comm: v })} />
                  <div className="col-span-2 flex items-baseline justify-between gap-3 border-t border-border pt-2 sm:col-span-1 sm:block sm:border-0 sm:pt-0 sm:text-right">
                    <p className="whitespace-nowrap text-[17px] font-semibold tabular-nums text-text-primary">{aedPlain(p.salary + p.commission)}</p>
                    <p className="text-[11.5px] leading-snug tabular-nums text-text-secondary">
                      {aedPlain(p.salary)} base + {aedPlain(p.commission)} on {Math.round(p.counted)} job{s(Math.round(p.counted))}
                    </p>
                  </div>
                </div>
              ))}
              <div className="grid grid-cols-[1fr_auto] items-center gap-x-4 border-t border-border bg-subtle/35 px-4 py-3 text-[13px] font-semibold text-text-primary sm:grid-cols-[1fr_150px_150px_170px]">
                <span>Total paid</span>
                <span className="hidden text-right tabular-nums sm:block">{aedPlain(salaries)}</span>
                <span className="hidden text-right tabular-nums sm:block">{aedPlain(commissions)}</span>
                <span className="text-right text-[15px] tabular-nums">{aedPlain(salaries + commissions)}</span>
              </div>
            </div>
          </div>

          <div id="pnl-fixed" className={PANEL}>
            <p className={EYEBROW}>Fixed costs</p>
            <p className={PANEL_NOTE}>What you pay every month whatever the number of jobs: phone, software and the rest. They start at {short}’s real bills. Change one, or add a cost.</p>
            <div className="mt-4 divide-y divide-border overflow-hidden rounded-card border border-border">
              <p className="bg-subtle/60 px-3 py-1.5 text-[10.5px] font-semibold uppercase tracking-[0.07em] text-text-secondary sm:px-4">Every month</p>
              {monthly.map(fixedRow)}
              {oneOffs.length > 0 && <p className="bg-subtle/60 px-3 py-1.5 text-[10.5px] font-semibold uppercase tracking-[0.07em] text-text-secondary sm:px-4">One-off in {short} (set to 0 if it will not repeat)</p>}
              {oneOffs.map(fixedRow)}
              {fixed.extras.map((x) => (
                <div key={x.id} className="flex items-center gap-2 px-3 py-2 sm:px-4">
                  <input aria-label="Name of the cost" value={x.label} maxLength={60} placeholder="Name, e.g. Office rent" onChange={(e) => setExtra(x.id, { label: e.target.value })} className={TEXT_INPUT} />
                  <label htmlFor={`fx-${x.id}`} className="sr-only">
                    Amount
                  </label>
                  <NumberBox id={`fx-${x.id}`} unit="AED" value={x.amount} onChange={(v) => setExtra(x.id, { amount: v })} className="h-10 w-[112px] shrink-0" inputClass="w-full min-w-0 text-[15px]" />
                  <button
                    type="button"
                    aria-label="Remove this cost"
                    onClick={() => setFixed((o) => ({ ...o, extras: o.extras.filter((e) => e.id !== x.id) }))}
                    className="grid h-10 w-9 shrink-0 place-items-center rounded-[10px] text-text-secondary hover:bg-subtle"
                  >
                    <Trash2 size={15} strokeWidth={2.2} />
                  </button>
                </div>
              ))}
              <div className="flex items-center justify-between gap-3 bg-subtle/35 px-3 py-3 text-[13px] font-semibold text-text-primary sm:px-4">
                <span>Total fixed costs</span>
                <span className="text-[15px] tabular-nums">{aedPlain(fixedNow)}</span>
              </div>
            </div>
            <button
              type="button"
              onClick={() => setFixed((o) => ({ ...o, extras: [...o.extras, { id: `x${Date.now()}`, label: '', amount: '0' }] }))}
              className="mt-3 inline-flex h-10 items-center gap-1.5 rounded-xl bg-subtle px-3.5 text-[13px] font-semibold text-text-primary transition hover:brightness-95"
            >
              <Plus size={14} strokeWidth={2.4} /> Add a cost
            </button>
          </div>

          <div id="pnl-gateway" className={PANEL}>
            <p className={EYEBROW}>Payment gateway settings</p>
            <p className={PANEL_NOTE}>
              Stripe fees, kept apart from the cost per car. They grow with card revenue and the number of card payments. Alpha and Cash & Cars are paid by bank transfer, so they are left out.
            </p>
            <div className="mt-4 grid grid-cols-2 gap-x-4 gap-y-4 sm:grid-cols-4 sm:gap-x-6">
              <Knob id="kn-rate" label="Gateway rate" hint="Of each card payment" unit="%" value={knobs.stripeRate} onChange={(v) => setKnobs((o) => ({ ...o, stripeRate: v }))} />
              <Knob id="kn-fee" label="Fixed fee" hint="Per card payment" unit="AED" value={knobs.stripeFixed} onChange={(v) => setKnobs((o) => ({ ...o, stripeFixed: v }))} />
              <Knob id="kn-share" label="Paid by card" hint={`Of non-B2B jobs and revenue · ${short} was ${Math.round(shareWas)}%`} unit="%" value={cardShare ?? String(Math.round(shareWas))} onChange={setCardShare} />
              <div>
                <p className="text-[13px] font-semibold leading-snug text-text-primary">Gateway fees this month</p>
                <p className="mb-2 text-[11.5px] leading-snug text-text-secondary">
                  {short} was {aedPlain(lines.paymentFees)}
                </p>
                <p className="flex h-11 items-center whitespace-nowrap text-[22px] font-semibold tabular-nums text-text-primary">{aedPlain(fees)}</p>
              </div>
            </div>
          </div>

          <div id="pnl-table" className="grid scroll-mt-32 gap-6 border-t border-border pt-5 sm:border-0 sm:pt-0 lg:grid-cols-2 lg:items-start lg:gap-9">
            <div className="overflow-hidden rounded-card border border-border">
              <div className="grid grid-cols-[1fr_auto_auto] gap-x-3 bg-subtle/50 px-3 py-2.5 text-[10.5px] font-semibold uppercase tracking-[0.06em] text-text-secondary sm:gap-x-4 sm:px-4">
                <span />
                <span className="min-w-[72px] text-right sm:min-w-[84px]">{short} actual</span>
                <span className="min-w-[72px] text-right text-text-primary sm:min-w-[84px]">Forecast</span>
              </div>
              {table.map((l, i) => (
                <TableRow key={`${l.label}-${i}`} line={l} />
              ))}
              <div className="grid grid-cols-[1fr_auto_auto] items-center gap-x-3 border-t border-border bg-subtle/35 px-3 py-3 text-[14px] font-semibold sm:gap-x-4 sm:px-4">
                <span className="text-text-primary">Net profit</span>
                <span className={cn('min-w-[72px] whitespace-nowrap text-right tabular-nums sm:min-w-[84px]', lines.netProfit < 0 ? 'text-fail' : 'text-text-secondary')}>{aedPlain(lines.netProfit)}</span>
                <span className={cn('min-w-[72px] whitespace-nowrap text-right tabular-nums sm:min-w-[84px]', net < 0 ? 'text-fail' : 'text-chart-positive')}>{aedPlain(net)}</span>
              </div>
            </div>

            <div className="rounded-[14px] border border-border bg-card p-5 sm:p-6">
              <p className={EYEBROW}>Forecast net profit</p>
              <p className={cn('mt-2 whitespace-nowrap text-[40px] font-semibold leading-none tracking-tight tabular-nums sm:text-[44px]', net < 0 ? 'text-fail' : 'text-text-primary')}>{aedPlain(net)}</p>
              <p className="mt-2.5 text-[13px] tabular-nums text-text-secondary">
                {pct(revenue > 0 ? net / revenue : null)} margin{jobs > 0 && ` · ${Math.round(jobs)} jobs · ${needed} inspector${s(needed)}`}
              </p>
              <div className="mt-5 space-y-3.5">
                {[
                  { label: `${short} actual`, value: lines.netProfit, bar: 'bg-border' },
                  { label: 'Forecast', value: net, bar: 'bg-text-secondary' },
                ].map((b) => (
                  <div key={b.label}>
                    <div className="mb-1.5 flex items-center justify-between text-[12.5px]">
                      <span className="text-text-secondary">{b.label}</span>
                      <span className={cn('font-semibold tabular-nums', b.value < 0 ? 'text-fail' : 'text-text-primary')}>{aedPlain(b.value)}</span>
                    </div>
                    <div className="h-2 overflow-hidden rounded-full bg-subtle">
                      <div className={cn('h-full rounded-full transition-[width] duration-200', b.value < 0 ? 'bg-fail' : b.bar)} style={{ width: `${(Math.abs(b.value) / scale) * 100}%` }} />
                    </div>
                  </div>
                ))}
              </div>
            </div>
          </div>
        </Card>
      </div>

      <div id="pnl-save" className="mb-16 scroll-mt-32 rounded-card-lg border border-border bg-card p-4 sm:mb-0 sm:p-[22px]">
        <p className="mb-3 text-[14px] font-semibold text-text-primary">Save this scenario</p>
        <div className="flex items-center gap-2">
          <input aria-label="Scenario name" value={name} maxLength={80} onChange={(e) => setName(e.target.value)} placeholder="Name this scenario" className={TEXT_INPUT} />
          {open && (
            <button type="button" onClick={() => save(false)} disabled={busy} className={cn(PRIMARY, 'px-3 text-[13px] font-semibold sm:px-4')}>
              {saved ? <Check size={14} strokeWidth={2.6} /> : <Save size={14} strokeWidth={2.4} />}
              {saved ? 'Saved' : <Both brief="Save" long="Save changes" />}
            </button>
          )}
          <button
            type="button"
            onClick={() => save(true)}
            disabled={busy}
            className={cn(open ? 'inline-flex h-10 shrink-0 items-center gap-1.5 rounded-xl bg-subtle text-text-primary transition hover:brightness-95 disabled:opacity-60' : PRIMARY, 'px-3 text-[13px] font-semibold sm:px-4')}
          >
            <Save size={14} strokeWidth={2.4} />
            {open ? <Both brief="New" long="Save as new" /> : <Both brief="Save" long="Save scenario" />}
          </button>
        </div>
        {errorNote && <div className="mt-3">{errorNote}</div>}
      </div>
    </div>
  )
}

const knobsOf = ({ perDay, days, util, stripeRate, stripeFixed }: ScenarioInputs) => ({ perDay, days, util, stripeRate, stripeFixed })

interface Line {
  label: string
  was?: number
  now?: number
  kind?: 'head' | 'total' | 'sub'
  note?: string
}

function TableRow({ line: { label, was = 0, now = 0, kind, note } }: { line: Line }) {
  if (kind === 'head') return <div className="border-t border-border bg-subtle/60 px-3 py-2 text-[10.5px] font-semibold uppercase tracking-[0.07em] text-text-secondary sm:px-4">{label}</div>
  const total = kind === 'total'
  return (
    <div
      className={cn(
        'grid grid-cols-[1fr_auto_auto] items-center gap-x-3 border-t border-border px-3 sm:gap-x-4 sm:px-4',
        kind === 'sub' ? 'py-1.5 text-[12px]' : 'py-2 text-[12.5px] sm:text-[13px]',
        total && 'bg-subtle/35 font-semibold',
      )}
    >
      <span className={cn('min-w-0', total ? 'text-text-primary' : kind === 'sub' ? 'pl-4 text-text-muted' : 'text-text-secondary')}>
        {label}
        {note && <span className="block text-[11px] font-normal text-text-secondary">{note}</span>}
      </span>
      <span className={cn('min-w-[72px] whitespace-nowrap text-right tabular-nums sm:min-w-[84px]', total ? 'text-text-primary' : 'text-text-secondary')}>{aedPlain(was)}</span>
      <span className="min-w-[72px] whitespace-nowrap text-right font-semibold tabular-nums text-text-primary sm:min-w-[84px]">{aedPlain(now)}</span>
    </div>
  )
}

function Both({ brief, long }: { brief: string; long: string }) {
  return (
    <>
      <span className="sm:hidden">{brief}</span>
      <span className="hidden sm:inline">{long}</span>
    </>
  )
}

function BigFigure({ value, label, sub }: { value: string; label: string; sub: string }) {
  return (
    <div className="flex items-center gap-4 rounded-xl bg-subtle/60 px-4 py-3 sm:block sm:bg-transparent sm:p-0">
      <p className="min-w-[76px] whitespace-nowrap text-[28px] font-semibold leading-none tracking-tight tabular-nums text-text-primary sm:min-w-0 sm:text-[32px]">{value}</p>
      <div className="min-w-0 sm:contents">
        <p className="mt-1.5 text-[13px] text-text-secondary">{label}</p>
        <p className="text-[12px] text-text-secondary">{sub}</p>
      </div>
    </div>
  )
}

function Knob({ id, label, hint, unit, value, onChange }: { id: string; label: string; hint: string; unit: string; value: string; onChange: (v: string) => void }) {
  return (
    <div>
      <label htmlFor={id} className="block text-[13px] font-semibold leading-snug text-text-primary">
        {label}
      </label>
      <p className="mb-2 text-[11.5px] leading-snug text-text-secondary">{hint}</p>
      <NumberBox id={id} unit={unit} value={value} onChange={onChange} className="h-11" inputClass="w-full min-w-0 text-[16px]" />
    </div>
  )
}

function PayBox({ id, label, value, onChange }: { id: string; label: string; value: string; onChange: (v: string) => void }) {
  return (
    <div>
      <label htmlFor={id} className="mb-1 block text-[11px] font-medium text-text-secondary sm:sr-only">
        {label}
      </label>
      <NumberBox id={id} unit="AED" value={value} onChange={onChange} className="h-10" inputClass="w-full min-w-0 text-[15px]" />
    </div>
  )
}
