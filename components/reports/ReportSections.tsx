'use client'

import { createContext, useMemo, useRef, useState } from 'react'
import type { ResolvedTemplate } from '@/lib/report-templates'
import type { ChecklistData } from '@/lib/report-types'
import { commonIssuesForItem } from '@/lib/issues'
import { isCustomItem, itemsOf } from '@/lib/report-items'
import { cn } from '@/lib/utils'

/**
 * The report builder's ten sections (client handover, Dec 2026): an icon bar
 * that shows one section at a time, and a search over every check in the
 * package that opens the right section and highlights the check.
 */

const ICONS = {
  Details: 'M5 3h10l4 4v14H5zM15 3v4h4M8 11h8M8 15h8',
  Accident: 'M12 3l8 3v6c0 5-3.5 8-8 9-4.5-1-8-4-8-9V6zM12 8v5M12 16h.01',
  Exterior: 'M3 16v-4l3-1 3-4h6l3 4 3 1v4h-2M9 16h6M7 14a2 2 0 1 0 0 4 2 2 0 0 0 0-4M17 14a2 2 0 1 0 0 4 2 2 0 0 0 0-4',
  Interior: 'M7 3h3l1.5 10H17v4H9.5L7 5zM10 17v4M16 17v4M8 21h10',
  Wheels: 'M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18M12 7.5a4.5 4.5 0 1 0 0 9 4.5 4.5 0 0 0 0-9',
  Engine: 'M2 10v7M2 13.5h3M5 10h3l2-2h6v3h2v-1h3v8h-3v-2h-2v3h-7l-2-2H5zM10 5h6M13 5v3',
  Underbody: 'M5 10V7l2-4h10l2 4v3zM2 14h20M7 14v6M17 14v6M4 20h6M14 20h6',
  Steering: 'M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18M12 10a2 2 0 1 0 0 4 2 2 0 0 0 0-4M3.3 10.5L10 12M20.7 10.5L14 12M12 14v7',
  Electronics: 'M3 8h18v12H3zM6 8V5h3v3M15 8V5h3v3M6 14h4M8 12v4M14 14h4',
  Summary: 'M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18M8 12l3 3 5-6',
}

export type SectionTab = keyof typeof ICONS

/** Which tab each checklist section sits under (the camera check goes with Engine). */
const TAB_OF: Record<string, SectionTab> = {
  'accident-history': 'Accident',
  exterior: 'Exterior',
  interior: 'Interior',
  'tyres-brakes': 'Wheels',
  'engine-bay': 'Engine',
  endoscopic: 'Engine',
  'underbody-transmission': 'Underbody',
  'suspension-steering': 'Steering',
  'electrical-obd': 'Electronics',
}
export const tabOf = (sectionId: string): SectionTab => TAB_OF[sectionId] ?? 'Summary'

/** The package's tabs: Details and Summary, and every section it checks. */
export function tabsFor(template: ResolvedTemplate): SectionTab[] {
  const used = new Set<SectionTab>(['Details', 'Summary', ...template.sections.map((s) => tabOf(s.id))])
  return (Object.keys(ICONS) as SectionTab[]).filter((t) => used.has(t))
}

export function SectionBar({ tabs, current, onPick }: { tabs: SectionTab[]; current: SectionTab; onPick: (tab: SectionTab) => void }) {
  return (
    <nav
      aria-label="Report sections"
      className="no-print my-3 grid grid-cols-5 gap-x-1 gap-y-1.5 rounded-[20px] border border-[#2a2417] bg-[#0d0d0d] p-2 shadow-[0_6px_18px_rgba(0,0,0,.14)] min-[900px]:grid-cols-10"
    >
      {tabs.map((t) => {
        const on = t === current
        return (
          <button
            key={t}
            type="button"
            onClick={() => onPick(t)}
            aria-current={on}
            className={cn(
              'flex min-h-[62px] min-w-0 flex-col items-center justify-center gap-[5px] rounded-[14px] py-2 text-[11px] leading-[1.1] transition-colors',
              on ? 'bg-[#ffc500] font-bold text-[#0d0d0d]' : 'font-semibold text-[#d9d6cc] hover:bg-[#1d1b16]',
            )}
          >
            <svg
              viewBox="0 0 24 24"
              aria-hidden
              className={cn('h-[25px] w-[25px] fill-none', on ? 'stroke-[#0d0d0d]' : 'stroke-[#ffc500]')}
              strokeWidth={1.7}
              strokeLinecap="round"
              strokeLinejoin="round"
            >
              <path d={ICONS[t]} />
            </svg>
            <span>{t}</span>
          </button>
        )
      })}
    </nav>
  )
}

/** Goes up each time a tab is tapped: its sections open again (SectionAccordion). */
export const OpenSignal = createContext(0)

/**
 * One tab's content. Built on its first visit and then only hidden, so a photo
 * still uploading, or a half-typed note, survives a look at another section.
 */
export function TabPanel({ name, current, visits, children }: { name: SectionTab; current: SectionTab; visits: Partial<Record<SectionTab, number>>; children: React.ReactNode }) {
  const n = visits[name]
  if (n === undefined) return null
  return (
    <OpenSignal.Provider value={n}>
      <div hidden={name !== current} className="space-y-3">
        {children}
      </div>
    </OpenSignal.Provider>
  )
}

// ─── Search ────────────────────────────────────────────────────────────────

export interface SearchHit {
  title: string
  /** The common fault that matched, when the title didn't. */
  fault?: string
  tab: SectionTab
  /** The `data-item` to scroll to and highlight. */
  anchor: string
}

/** A check's place on the page: the `data-item` its card carries. */
export const itemAnchor = (sectionId: string, itemId: string) => `${sectionId}:${itemId}`

const OTHER: SearchHit[] = [
  { title: 'Vehicle make, model, year', tab: 'Details', anchor: 'vehicle' },
  { title: 'VIN / chassis number', tab: 'Details', anchor: 'vehicle' },
  { title: 'Plate number', tab: 'Details', anchor: 'vehicle' },
  { title: 'Odometer', tab: 'Details', anchor: 'vehicle' },
  { title: 'Customer name and phone', tab: 'Details', anchor: 'customer' },
  { title: 'Inspection date and time', tab: 'Details', anchor: 'setup' },
  { title: 'Inspection location', tab: 'Details', anchor: 'vehicle' },
  { title: 'Main vehicle photo', tab: 'Details', anchor: 'setup' },
  { title: 'Exterior photos', tab: 'Summary', anchor: 'photos-exterior' },
  { title: 'Interior photos', tab: 'Summary', anchor: 'photos-interior' },
  { title: 'Buy, negotiate or avoid recommendation', tab: 'Summary', anchor: 'final' },
  { title: 'Inspector summary', tab: 'Summary', anchor: 'final' },
  { title: 'Paint and panel condition', tab: 'Exterior', anchor: 'paint' },
]

const MAX_HITS = 30

function findChecks(query: string, template: ResolvedTemplate, checklist: ChecklistData): SearchHit[] {
  const words = query.toLowerCase().split(/\s+/).filter(Boolean)
  if (!words.length) return []
  const has = (text: string) => words.every((w) => text.toLowerCase().includes(w))
  const byTitle: SearchHit[] = []
  const byFault: SearchHit[] = []
  for (const section of template.sections) {
    for (const item of itemsOf(section, checklist[section.id])) {
      const hit = { title: item.title, tab: tabOf(section.id), anchor: itemAnchor(section.id, item.id) }
      if (has(item.title)) byTitle.push(hit)
      else {
        const fault = isCustomItem(item.id) ? undefined : commonIssuesForItem(section.id, item.id).find(has)
        if (fault) byFault.push({ ...hit, fault })
      }
    }
  }
  return [...byTitle, ...byFault, ...OTHER.filter((o) => has(`${o.title} ${o.tab}`))].slice(0, MAX_HITS)
}

export function ReportSearch({ template, checklist, onPick }: { template: ResolvedTemplate; checklist: ChecklistData; onPick: (hit: SearchHit) => void }) {
  const [query, setQuery] = useState('')
  const [open, setOpen] = useState(false)
  const box = useRef<HTMLDivElement>(null)
  const hits = useMemo(() => findChecks(query, template, checklist), [query, template, checklist])
  const shown = open && query.trim() !== ''

  function pick(hit: SearchHit) {
    setQuery('')
    setOpen(false)
    if (document.activeElement instanceof HTMLElement) document.activeElement.blur()
    onPick(hit)
  }

  return (
    <div
      ref={box}
      className="no-print relative -mb-1 mt-3"
      onBlur={(e) => {
        if (!box.current?.contains(e.relatedTarget)) setOpen(false)
      }}
      onKeyDown={(e) => {
        if (e.key === 'Escape') setOpen(false)
      }}
    >
      <input
        type="search"
        value={query}
        onChange={(e) => {
          setQuery(e.target.value)
          setOpen(true)
        }}
        onFocus={() => setOpen(true)}
        onKeyDown={(e) => {
          if (e.key === 'Enter' && shown && hits[0]) {
            e.preventDefault()
            pick(hits[0])
          }
        }}
        placeholder="Search, e.g. leak or tyre"
        aria-label="Search the report"
        autoComplete="off"
        className="min-h-[48px] w-full rounded-[14px] border-2 border-text-primary bg-card px-3.5 py-2.5 text-base text-text-primary placeholder:text-text-muted focus:outline focus:outline-[3px] focus:outline-[#ffc500]"
      />
      {shown && (
        // Keeps the field focused while a result is pressed: Safari doesn't focus buttons, so the blur would close the list first.
        <div
          onMouseDown={(e) => e.preventDefault()}
          className="absolute inset-x-0 top-[54px] z-30 max-h-80 overflow-y-auto rounded-[14px] border border-border bg-card shadow-[0_12px_30px_rgba(0,0,0,.2)]"
        >
          {hits.length === 0 && <p className="p-3.5 text-sm text-text-secondary">Nothing matches.</p>}
          {hits.map((h) => (
            <button
              key={`${h.anchor}|${h.title}`}
              type="button"
              onClick={() => pick(h)}
              className="flex min-h-[52px] w-full items-center gap-2.5 border-b border-border px-3.5 py-2 text-left last:border-b-0 hover:bg-subtle"
            >
              <span className="min-w-0 flex-1">
                <span className="block text-sm font-semibold text-text-primary">{h.title}</span>
                {h.fault && <span className="block text-xs text-text-secondary">{h.fault}</span>}
              </span>
              <span className="shrink-0 rounded-full bg-[#0d0d0d] px-[9px] py-1 text-[11px] font-bold text-[#ffc500]">{h.tab}</span>
            </button>
          ))}
        </div>
      )}
    </div>
  )
}
