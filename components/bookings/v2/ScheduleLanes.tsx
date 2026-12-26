'use client'

import { memo, useEffect, useMemo, useRef, useState, useTransition } from 'react'
import { createPortal } from 'react-dom'
import Link from 'next/link'
import { ArrowUpRight, Check, Clock, Home, Loader2, MapPin, MoreHorizontal, Phone, Receipt, TriangleAlert, X } from 'lucide-react'
import { cn } from '@/lib/utils'
import type { ScheduleCardInfo } from '@/lib/bookings-data'
import { formatMin, type DayBlock, type DayPlan } from '@/lib/scheduling'
import { DAILY_JOB_TARGET, WEEKDAYS, formatMinutes, hmToMinutes, minutesToHm, paymentLink, weekdayOf } from '@/lib/booking-types'
import { cancelBooking, moveBooking, type MoveResult } from '@/app/(app)/bookings/actions'
import { NowLine } from './NowLine'
import { toneOf } from './laneTones'
import { ExplainerDialog } from './ProtocolDialog'

/** 9:00 AM – 10:30 PM, exactly proportional (v591: 75 px an hour, so a 90-minute job has room for car, customer and chips). */
const START = 9 * 60
const END = 22 * 60 + 30
const HOUR = 75
/** A day-off inspector's column (with others on the schedule) — hatched, slimmer on a laptop. */
const OFF_COL = 132
const GUTTER = 60
const COL = 210
const HOURS = Array.from({ length: Math.floor((END - START) / 60) + 1 }, (_, h) => h)
const px = (min: number) => ((min - START) / 60) * HOUR

/** Quarter hours a job may be moved to (the engine refuses what the area or the day can't take). */
const MOVE_TIMES = Array.from({ length: (21 * 60 - START) / 15 + 1 }, (_, i) => minutesToHm(START + i * 15))

type Target = { inspectorId: string; date: string; time: string }
type Toast = { id: number; kind: 'done' | 'error'; message: string; undo?: { bookingId: string; to: Target } }
/** A card the manager can act on (drag, menu). */
type CardRef = { id: string; startMin: number; endMin: number; area: string; laneId: string; info?: ScheduleCardInfo }

/**
 * The team timeline's lanes (v456 layout; v591 manager tools). Every
 * inspector's day side by side — confirmed jobs, pending payments (dashed
 * gold; two competing for one inspector's time drawn as one First Paid Wins
 * card), paid jobs waiting for dispatch, and the drive / wait / home break
 * between jobs. CEO and Admin (`manager`) can drag a card onto another lane or
 * time, and open its menu by right-click, long-press or the ⋯ button: Change
 * time, payment page / link, Cancel. Every move is checked on the server first
 * and refused with the reason; a successful one can be undone. Inspectors see
 * the same picture, read-only.
 */
export function ScheduleLanes({
  plans,
  info,
  monthJobs,
  date,
  today,
  manager,
  tones = {},
}: {
  plans: DayPlan[]
  info: Record<string, ScheduleCardInfo>
  /** Confirmed + assigned jobs this month, per inspector (v437). */
  monthJobs: Record<string, number>
  date: string
  today: string
  manager: boolean
  /** Each inspector's colour (index into LANE_TONES), by team order. */
  tones?: Record<string, number>
}) {
  const cols = Math.max(plans.length, 1)
  // Phones: two inspectors fill the screen beside the hours and the rest slide in, a lane at a time.
  const colOf = (off: boolean) => (off && cols > 1 ? 'var(--off)' : 'var(--lane)')
  const template = plans.length ? `${GUTTER}px ${plans.map((p) => colOf(p.dayOff)).join(' ')}` : `${GUTTER}px var(--lane)`
  const deskWidth = GUTTER + (plans.length ? plans.reduce((w, p) => w + (p.dayOff && cols > 1 ? OFF_COL : COL), 0) : COL)

  const [drag, setDrag] = useState<{ card: CardRef; grab: number } | null>(null)
  const [hover, setHover] = useState<{ lane: string; min: number } | null>(null)
  const [menu, setMenu] = useState<{ card: CardRef; x: number; y: number } | null>(null)
  const [editing, setEditing] = useState<CardRef | null>(null)
  const [toast, setToast] = useState<Toast | null>(null)
  const [pending, start] = useTransition()
  const seq = useRef(0)
  // Optimistic moves (Ronit 2026-11-25: dragging felt "laggy / sometimes doesn't move"): a dropped card
  // jumps to its new lane and time at once, faded while the server checks and saves it, and snaps back
  // if the move is refused. The server's answer (the action revalidates /bookings) replaces it.
  const [moved, setMoved] = useState<Record<string, { laneId: string; startMin: number }>>({})
  const shown = useMemo(() => applyMoves(plans, moved), [plans, moved])
  const unmove = (id: string) =>
    setMoved((m) => {
      if (!(id in m)) return m
      const rest = { ...m }
      delete rest[id]
      return rest
    })

  // A toast clears itself (an Undo stays a little longer).
  useEffect(() => {
    if (!toast) return
    const t = setTimeout(() => setToast((c) => (c?.id === toast.id ? null : c)), toast.undo ? 8000 : 6000)
    return () => clearTimeout(t)
  }, [toast])

  const say = (kind: Toast['kind'], message: string, undo?: Toast['undo']) => setToast({ id: ++seq.current, kind, message, undo })

  /** Show a card at its new place right away (same day only — another day leaves this board). */
  const place = (id: string, to: Target) => {
    if (to.date === date) setMoved((m) => ({ ...m, [id]: { laneId: to.inspectorId, startMin: hmToMinutes(to.time) } }))
  }

  /**
   * Move a card; on success the toast offers Undo (back where it was — checked again like any move).
   * No router.refresh(): moveBooking revalidates /bookings, so its reply already carries the updated
   * board — refreshing again rendered the whole page twice per drag.
   */
  const move = (card: CardRef, to: Target, after?: () => void) => {
    place(card.id, to)
    start(async () => {
      const r: MoveResult = await moveBooking(card.id, to).catch(() => ({ ok: false, error: 'Could not reach the server. Nothing was changed.' }))
      unmove(card.id)
      if (!r.ok) return say('error', r.error ?? 'Could not move it.')
      after?.()
      say('done', r.message ?? 'Moved.', r.undo?.inspectorId ? { bookingId: card.id, to: { inspectorId: r.undo.inspectorId, date: r.undo.date, time: r.undo.time } } : undefined)
    })
  }

  const undo = (u: NonNullable<Toast['undo']>) => {
    setToast(null)
    place(u.bookingId, u.to)
    start(async () => {
      const r = await moveBooking(u.bookingId, u.to).catch(() => ({ ok: false, error: 'Could not reach the server.' }) as MoveResult)
      unmove(u.bookingId)
      say(r.ok ? 'done' : 'error', r.ok ? 'Move undone.' : `Can’t undo: ${r.error ?? 'try again'}`)
    })
  }

  const minAt = (e: React.DragEvent, el: HTMLElement) => {
    const y = e.clientY - el.getBoundingClientRect().top - (drag?.grab ?? 0)
    return Math.max(START, Math.min(21 * 60, Math.round((START + (y * 60) / HOUR) / 15) * 15))
  }

  // Stable between renders, so the cards (memoised LaneBlocks) don't all redraw on every dragover.
  const busy = drag?.card.id ?? null
  const savingKey = Object.keys(moved).sort().join('|')
  const tools = useMemo<Tools | null>(
    () =>
      manager
        ? {
        dragStart: (card, e) => {
          const r = (e.currentTarget as HTMLElement).getBoundingClientRect()
          e.dataTransfer.setData('text/plain', card.id)
          e.dataTransfer.effectAllowed = 'move'
          setMenu(null)
          setDrag({ card, grab: e.clientY - r.top })
        },
        dragEnd: () => {
          setDrag(null)
          setHover(null)
        },
        openMenu: (card, x, y) => setMenu({ card, x, y }),
        busy,
        saving: new Set(savingKey ? savingKey.split('|') : []),
      }
        : null,
    [manager, busy, savingKey],
  )

  return (
    <div
      className="-mx-4 mt-4 overflow-x-auto [--lane:calc((100vw_-_60px)/var(--per))] [--off:var(--lane)] [--sheet:calc(60px_+_var(--n)_*_((100vw_-_60px)/var(--per)))] max-sm:snap-x max-sm:snap-mandatory max-sm:[scroll-padding-left:60px] sm:mx-0 sm:[--lane:minmax(210px,1fr)] sm:[--off:minmax(132px,0.8fr)] sm:[--sheet:var(--desk)]"
      style={{ ['--n' as string]: cols, ['--per' as string]: Math.min(2, cols), ['--desk' as string]: `${deskWidth}px` }}
    >
      {/* v591: one bordered sheet — a TIME gutter, a pill per inspector, then the hour rows. */}
      <div className="overflow-clip border border-[var(--bk-grid-border)] bg-card max-sm:border-x-0 sm:rounded-xl" style={{ minWidth: 'var(--sheet)' }}>
        <div className="grid border-b border-[var(--bk-grid-line)] bg-[var(--bk-grid-head)]" style={{ gridTemplateColumns: template }}>
          <span className="sticky left-0 z-20 flex items-center bg-[var(--bk-grid-head)] px-2.5 text-[10px] font-black uppercase tracking-[0.08em] text-text-muted">Time</span>
          {plans.length === 0 && <span className="px-3 py-3 text-[12.5px] text-text-secondary">No active inspectors.</span>}
          {shown.map((p) => (
            <LaneHead key={p.crew.id} p={p} date={date} month={monthJobs[p.crew.id] ?? 0} tone={tones[p.crew.id]} slim={p.dayOff && cols > 1} />
          ))}
        </div>

        <div className="relative grid" style={{ gridTemplateColumns: template, height: px(END) + 8 }}>
          {/* The hour rows: a line across every lane; the hours ("10 AM") stay put while a phone slides the lanes. */}
          {HOURS.slice(1).map((h) => (
            <span key={h} aria-hidden className="pointer-events-none absolute inset-x-0 h-px bg-[var(--bk-grid-line)]" style={{ top: h * HOUR }} />
          ))}
          <div className="sticky left-0 z-20 border-r border-[var(--bk-grid-line)] bg-[var(--bk-grid-head)]">
            {HOURS.map((h) => {
              const [hh, ap] = formatMinutes(START + h * 60)
                .replace(':00', '')
                .split(' ')
              return (
                <div key={h} aria-hidden className="absolute inset-x-0" style={{ top: h * HOUR }}>
                  {h > 0 && <span className="absolute inset-x-0 top-0 h-px bg-[var(--bk-grid-line)]" />}
                  <span className="absolute left-3 top-2 flex items-baseline gap-0.5 leading-none text-text-primary">
                    <span className="text-[12.5px] font-bold tabular-nums">{hh}</span>
                    <span className="text-[8.5px] font-semibold uppercase text-text-muted">{ap}</span>
                  </span>
                </div>
              )
            })}
          </div>
          {shown.map((p) => (
            <div
              key={p.crew.id}
              className={cn('relative border-l border-[var(--bk-grid-line)]', p.dayOff && 'bg-[var(--bk-grid-off)]', drag && hover?.lane === p.crew.id && 'bg-chart-1/[0.05]')}
                onDragOver={
                  tools
                    ? (e) => {
                        if (!drag) return
                        e.preventDefault()
                        e.dataTransfer.dropEffect = 'move'
                        const min = minAt(e, e.currentTarget)
                        if (hover?.lane !== p.crew.id || hover.min !== min) setHover({ lane: p.crew.id, min })
                      }
                    : undefined
                }
                onDragLeave={tools ? (e) => !e.currentTarget.contains(e.relatedTarget as Node) && setHover((h) => (h?.lane === p.crew.id ? null : h)) : undefined}
                onDrop={
                  tools
                    ? (e) => {
                        e.preventDefault()
                        if (!drag) return
                        const min = minAt(e, e.currentTarget)
                        const card = drag.card
                        setDrag(null)
                        setHover(null)
                        if (card.laneId === p.crew.id && min === card.startMin) return
                        move(card, { inspectorId: p.crew.id, date, time: minutesToHm(min) })
                      }
                    : undefined
                }
              >
              {p.dayOff ? (
                // v591: the whole day hatched, a DAY OFF tag at the top.
                <div className="absolute inset-0 bg-[repeating-linear-gradient(135deg,rgba(128,128,128,0.16)_0_1px,transparent_1px_9px)]">
                  <span className="absolute left-1/2 top-2 -translate-x-1/2 whitespace-nowrap rounded-md border border-border bg-card px-2 py-0.5 text-[10px] font-bold tracking-[0.12em] text-text-muted">
                    DAY OFF
                  </span>
                </div>
              ) : (
                <LaneBlocks p={p} info={info} tools={tools} manager={manager} />
              )}
              {/* Where the dragged card would land. */}
              {drag && hover?.lane === p.crew.id && (
                <div
                  aria-hidden
                  className="pointer-events-none absolute inset-x-1.5 z-20 flex items-start rounded-xl border-2 border-dashed border-chart-1 bg-chart-1/10 px-2 py-1"
                  style={{ top: px(hover.min) + 1, height: Math.max(24, px(START + drag.card.endMin - drag.card.startMin) - 2) }}
                >
                  <span className="rounded bg-card px-1.5 text-[11.5px] font-semibold text-text-primary tabular-nums">
                    {formatMin(hover.min)} · {p.crew.name}
                  </span>
                </div>
              )}
            </div>
          ))}
          {plans.length === 0 && <div className="border-l border-border" />}
          {date === today && <NowLine startMin={START} endMin={END} hourPx={HOUR} leftPx={GUTTER} />}
        </div>
      </div>

      {menu && (
        <CardMenu
          menu={menu}
          pending={pending}
          onClose={() => setMenu(null)}
          onChange={() => {
            setEditing(menu.card)
            setMenu(null)
          }}
          onCopied={(ok) => {
            setMenu(null)
            say(ok ? 'done' : 'error', ok ? 'Payment link copied.' : 'Copy failed — open the booking to see the link.')
          }}
          onCancel={() => {
            const card = menu.card
            setMenu(null)
            start(async () => {
              const r = await cancelBooking(card.id).catch(() => ({ ok: false, error: 'Could not reach the server.' }))
              say(r.ok ? 'done' : 'error', r.ok ? `${card.info?.customer.split(' ')[0] ?? 'Booking'} cancelled.` : (r.error ?? 'Could not cancel.'))
            })
          }}
        />
      )}
      {editing && <MoveDialog card={editing} plans={plans} date={date} today={today} onClose={() => setEditing(null)} onMoved={(r) => {
        setEditing(null)
        say('done', r.message ?? 'Moved.', r.undo?.inspectorId ? { bookingId: editing.id, to: { inspectorId: r.undo.inspectorId, date: r.undo.date, time: r.undo.time } } : undefined)
      }} />}
      {toast &&
        typeof document !== 'undefined' &&
        createPortal(
          <div className="no-print pointer-events-none fixed inset-x-0 bottom-[calc(76px+env(safe-area-inset-bottom))] z-[60] flex justify-center px-4 md:bottom-6">
            <div
              role={toast.kind === 'error' ? 'alert' : 'status'}
              className="pointer-events-auto flex w-full max-w-[460px] animate-fade-in-up items-center gap-2 rounded-xl border border-border bg-card py-1 pl-4 pr-1 shadow-[0_10px_32px_rgba(0,0,0,0.22)]"
            >
              <p className={cn('min-w-0 flex-1 py-2 text-[13px] font-medium leading-snug', toast.kind === 'error' ? 'text-fail' : 'text-text-primary')}>{toast.message}</p>
              {/* Undo isn't disabled while the move's refresh is still running: that left it dead for the first second
                  or two — exactly when people tap it. undo() hides the toast first, so it can't be tapped twice. */}
              {toast.undo && (
                <button type="button" onClick={() => undo(toast.undo!)} className="min-h-9 shrink-0 rounded-lg px-3.5 text-[13px] font-semibold text-chart-1 transition-colors hover:bg-subtle">
                  Undo
                </button>
              )}
              <button type="button" onClick={() => setToast(null)} aria-label="Dismiss" className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg text-text-secondary hover:bg-subtle">
                <X size={16} />
              </button>
            </div>
          </div>,
          document.body,
        )}
      {pending && (
        <span className="sr-only" role="status">
          Saving…
        </span>
      )}
    </div>
  )
}

interface Tools {
  dragStart: (card: CardRef, e: React.DragEvent) => void
  dragEnd: () => void
  openMenu: (card: CardRef, x: number, y: number) => void
  /** The card being dragged (drawn faded). */
  busy: string | null
  /** Cards moved on screen whose save is still running (drawn faded too). */
  saving: Set<string>
}

/** v591 lane head: the inspector's colour pill, "(N jobs this month)", then the day's load. */
function LaneHead({ p, date, month, tone, slim }: { p: DayPlan; date: string; month: number; tone?: number; slim?: boolean }) {
  const t = toneOf(tone)
  const first = p.crew.name.split(' ')[0]
  const training = p.blocks.filter((b) => b.kind === 'job' && b.item?.id.includes('#')).length
  const real = p.jobs - training
  return (
    <div className={cn('min-w-0 snap-start border-l border-[var(--bk-grid-line)] px-3 py-[9px]', p.dayOff && 'bg-[var(--bk-grid-off)]')} title={p.dayOff ? `${p.crew.name} · day off` : undefined}>
      <p className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1">
        <span className={cn('inline-flex min-w-0 items-center gap-1.5 rounded-full border px-2.5 py-0.5 text-[12.5px] font-bold', t.pill)}>
          <span className={cn('h-2 w-2 shrink-0 rounded-full', t.dot)} />
          <span className="truncate">{slim ? first : p.crew.name}</span>
        </span>
        {!slim && <span className="text-[12px] font-bold text-[var(--bk-lane-count)] tabular-nums">({month} job{month === 1 ? '' : 's'} this month)</span>}
        {p.dayOff && !slim && <span className="ml-auto rounded-md border border-border px-1.5 py-px text-[9.5px] font-bold tracking-[0.1em] text-text-muted">DAY OFF</span>}
      </p>
      <p className={cn('mt-1 truncate text-[11px] tabular-nums', p.dayOff ? 'font-black text-text-muted' : 'text-text-secondary')}>
        {p.dayOff
          ? slim
            ? `DAY OFF · ${month} this month`
            : `DAY OFF · ${WEEKDAYS[weekdayOf(date)]}`
          : `${real} job${real === 1 ? '' : 's'} on this day${training ? ` + ${training} training` : ''} · target ${DAILY_JOB_TARGET}`}
      </p>
    </div>
  )
}

/** One lane's blocks: travel behind, jobs on top; overlapping pending payments become one First Paid Wins card. Memoised: a drag's hover changes don't redraw them. */
const LaneBlocks = memo(function LaneBlocks({ p, info, tools, manager }: { p: DayPlan; info: Record<string, ScheduleCardInfo>; tools: Tools | null; manager: boolean }) {
  const pendings = p.blocks.filter((b) => b.kind === 'pending')
  // Clusters of pending payments that overlap each other (sorted by start) — 2+ = First Paid Wins.
  const clusters: DayBlock[][] = []
  for (const b of [...pendings].sort((a, c) => a.startMin - c.startMin)) {
    const last = clusters[clusters.length - 1]
    if (last && b.startMin < Math.max(...last.map((x) => x.endMin))) last.push(b)
    else clusters.push([b])
  }
  const races = clusters.filter((c) => c.length > 1)
  const inRace = new Set(races.flat())
  const laneManager = p.crew.alpha
  // A drive that ends in a wait is one instruction, so it's one block.
  const blocks: DayBlock[] = []
  for (let i = 0; i < p.blocks.length; i++) {
    const b = p.blocks[i]
    const next = p.blocks[i + 1]
    if (b.kind === 'drive' && next?.kind === 'wait' && b.endMin === next.startMin) {
      blocks.push({ ...next, startMin: b.startMin, label: 'Drive, then wait', detail: next.label.replace(/^Wait near (.*) · (\d+) min$/, 'Near $1 · $2 min wait'), warn: b.warn || next.warn })
      i++
    } else blocks.push(b)
  }
  return (
    <>
      {blocks
        // A pending payment under a confirmed job is hidden here (v398) — it's in Awaiting payment.
        .filter((b) => b.kind !== 'pending' || !p.blocks.some((j) => j.kind === 'job' && j.startMin < b.endMin && b.startMin < j.endMin))
        .filter((b) => !inRace.has(b))
        .map((b, i) => (
          <Block key={`${b.kind}-${b.item?.id ?? i}-${b.startMin}`} b={b} info={b.item ? info[b.item.id] : undefined} laneId={p.crew.id} laneManager={laneManager} tools={tools} manager={manager} />
        ))}
      {races.map((race) => (
        <RaceCard key={race.map((b) => b.item!.id).join('|')} race={race} info={info} laneId={p.crew.id} tools={tools} manager={manager} />
      ))}
    </>
  )
})

/**
 * The board with optimistic moves applied: each moved card leaves its lane and
 * lands in the target lane at its new time (same length). Lanes nothing moved
 * in or out of keep their object, so their memoised cards don't redraw.
 */
function applyMoves(plans: DayPlan[], moved: Record<string, { laneId: string; startMin: number }>): DayPlan[] {
  const ids = Object.keys(moved)
  if (!ids.length) return plans
  const isMoved = (b: DayBlock) => !!b.item && ids.includes(b.item.id) && (b.kind === 'job' || b.kind === 'pending' || b.kind === 'paid_waiting')
  const taken: DayBlock[] = []
  for (const p of plans) for (const b of p.blocks) if (isMoved(b)) taken.push(b)
  if (!taken.length) return plans
  return plans.map((p) => {
    const incoming = taken
      .filter((b) => moved[b.item!.id].laneId === p.crew.id)
      .map((b) => {
        const startMin = moved[b.item!.id].startMin
        return { ...b, startMin, endMin: startMin + (b.endMin - b.startMin) }
      })
    const leaving = p.blocks.some(isMoved)
    if (!leaving && !incoming.length) return p
    return { ...p, blocks: [...p.blocks.filter((b) => !isMoved(b)), ...incoming] }
  })
}

const range = (a: number, b: number) => {
  const from = formatMin(a)
  const to = formatMin(b)
  return from.slice(-2) === to.slice(-2) ? `${from.slice(0, -3)} – ${to}` : `${from} – ${to}`
}
/** Tighter, for a block in a narrow column: "10:30 AM–12 PM", "1–2:30 PM". */
const shortRange = (a: number, b: number) => {
  const trim = (t: string) => t.replace(':00 ', ' ')
  const from = trim(formatMin(a))
  const to = trim(formatMin(b))
  return from.slice(-2) === to.slice(-2) ? `${from.slice(0, -3)}–${to}` : `${from}–${to}`
}

/** Drag + right-click + long-press + ⋯ wiring for one card (managers only). */
function useCardTools(card: CardRef, tools: Tools | null) {
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null)
  const origin = useRef<{ x: number; y: number } | null>(null)
  const pressed = useRef(false)
  if (!tools || card.info?.completed) return { props: {}, more: null as null | ((e: React.MouseEvent) => void), faded: false }
  const clear = () => {
    if (timer.current) clearTimeout(timer.current)
    timer.current = null
  }
  return {
    faded: tools.busy === card.id || tools.saving.has(card.id),
    more: (e: React.MouseEvent) => {
      e.preventDefault()
      e.stopPropagation()
      const r = (e.currentTarget as HTMLElement).getBoundingClientRect()
      tools.openMenu(card, r.right, r.bottom)
    },
    props: {
      draggable: true,
      onDragStart: (e: React.DragEvent) => tools.dragStart(card, e),
      onDragEnd: tools.dragEnd,
      onContextMenu: (e: React.MouseEvent) => {
        e.preventDefault()
        clear()
        tools.openMenu(card, e.clientX, e.clientY)
      },
      // Long-press on a phone opens the same menu (iOS never fires contextmenu).
      onPointerDown: (e: React.PointerEvent) => {
        if (e.pointerType === 'mouse') return
        pressed.current = false
        origin.current = { x: e.clientX, y: e.clientY }
        const { clientX, clientY } = e
        clear()
        timer.current = setTimeout(() => {
          pressed.current = true
          tools.openMenu(card, clientX, clientY)
        }, 550)
      },
      onPointerMove: (e: React.PointerEvent) => {
        if (origin.current && Math.hypot(e.clientX - origin.current.x, e.clientY - origin.current.y) > 10) clear()
      },
      onPointerUp: clear,
      onPointerCancel: clear,
      // The long-press already opened the menu: don't also follow the card's link.
      onClickCapture: (e: React.MouseEvent) => {
        if (pressed.current) {
          e.preventDefault()
          e.stopPropagation()
          pressed.current = false
        }
      },
    },
  }
}

function MoreButton({ onClick, label, light }: { onClick: (e: React.MouseEvent) => void; label: string; light?: boolean }) {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-label={label}
      title="Change time or inspector, payment link, cancel"
      className={cn('relative z-[1] -my-3 -mr-3 flex h-11 w-11 shrink-0 items-center justify-center rounded-md', light ? 'text-card hover:bg-card/15' : 'text-text-secondary hover:bg-subtle')}
    >
      <MoreHorizontal size={15} />
    </button>
  )
}

/** "✓ Paid" / "AED 300 due": green when there's nothing left to collect, gold while money is still to come in. */
function PaymentLine({ mark, wrap = false }: { mark: ScheduleCardInfo['payment']; wrap?: boolean }) {
  const Icon = mark.tone === 'paid' ? Check : mark.tone === 'due' ? Clock : Receipt
  return (
    <span className={cn('mt-0.5 flex min-w-0 gap-1 text-[11px] font-bold leading-[15px]', wrap ? 'items-start' : 'items-center', mark.tone === 'paid' ? 'text-pass' : mark.tone === 'due' ? 'text-[var(--bk-cal-pend-text)]' : 'text-text-secondary')}>
      <Icon size={11} strokeWidth={2.75} className={cn('shrink-0', wrap && 'mt-0.5')} aria-hidden />
      <span className={wrap ? 'min-w-0 break-words' : 'truncate'}>{mark.text}</span>
    </span>
  )
}

/** Where the car is, one tap from the map. */
function AreaLink({ place, area, onSite, className }: { place: { label?: string; lat?: number | null; lng?: number | null } | undefined; area: string; onSite?: boolean; className?: string }) {
  const chip = 'relative z-[1] inline-flex min-w-0 items-center gap-1 rounded-md border border-border bg-card px-1.5 py-0.5 text-[11px] font-semibold leading-[14px]'
  // A walk-in came to the inspector: there is nowhere to drive to.
  if (onSite) {
    return (
      <span className={cn(chip, className)}>
        <span className="truncate">{area}</span>
      </span>
    )
  }
  const query = place?.lat != null && place?.lng != null ? `${place.lat},${place.lng}` : [place?.label, area].filter(Boolean).join(', ')
  return (
    <a
      href={`https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(query)}`}
      target="_blank"
      rel="noreferrer"
      draggable={false}
      onClick={(e) => e.stopPropagation()}
      aria-label={`Open ${area} on the map`}
      className={cn(chip, 'text-chart-1 hover:underline', className)}
    >
      <MapPin size={12} className="shrink-0" aria-hidden />
      <span className="truncate">{area}</span>
    </a>
  )
}

function Block({ b, info, laneId, laneManager, tools, manager }: { b: DayBlock; info?: ScheduleCardInfo; laneId: string; laneManager: boolean; tools: Tools | null; manager: boolean }) {
  const top = Math.max(0, px(b.startMin))
  const height = Math.max(4, px(Math.min(b.endMin, END)) - top)
  const style = { top: top + 1, height: height - 2 }
  const card: CardRef = { id: b.item?.id ?? '', startMin: b.startMin, endMin: b.endMin, area: b.item?.area ?? '', laneId, info }
  // A trainee's shadowing slot (id "…#training") follows its job — it isn't moved on its own.
  const t = useCardTools(card, b.item && !b.item.id.includes('#') ? tools : null)

  if (b.kind === 'job' || b.kind === 'pending' || b.kind === 'paid_waiting') {
    const id = b.item!.id
    const unpaid = b.kind === 'pending'
    const waiting = b.kind === 'paid_waiting'
    const title = `${range(b.startMin, b.endMin)} · ${b.label}${b.detail ? ` · ${b.detail}` : ''}${unpaid && info ? ` · ${info.customer}${info.vehicle ? ` · ${info.vehicle}` : ''}` : ''}${b.kind === 'job' && info ? ` · ${info.payment.text}` : ''}${t.more ? ' · drag to move, right-click for options' : ''}`
    // v591 card: light teal with a solid teal edge (confirmed), dashed gold (pending payment), outlined (paid, waiting for dispatch).
    const cls = cn(
      'absolute inset-x-1.5 z-10 flex flex-col overflow-hidden rounded-[10px] border px-2.5 text-text-primary transition-shadow hover:shadow-[0_6px_18px_rgba(0,0,0,0.14)]',
      height < 120 ? 'py-1' : 'py-1.5',
      b.kind === 'job' && 'border-[var(--bk-job-border)] border-l-4 border-l-[var(--bk-job-edge)] bg-[var(--bk-job-bg)] shadow-[0_4px_11px_rgba(14,89,90,0.14),0_1px_2px_rgba(20,35,28,0.08)]',
      unpaid && 'rounded-[9px] border-dashed border-[var(--bk-cal-pend-border)] border-l-[5px] border-l-[var(--bk-cal-pend-edge)] bg-[var(--bk-cal-pend-bg)] text-[var(--bk-cal-pend-text)] shadow-[0_2px_6px_rgba(151,107,0,0.06)] [border-left-style:solid] [container-type:inline-size]',
      waiting && 'border-[var(--bk-job-border)] border-l-4 border-l-[var(--bk-dot-exception)] bg-card',
      t.props && 'draggable' in t.props && 'cursor-grab active:cursor-grabbing',
      t.faded && 'opacity-40',
    )
    const accent = unpaid ? 'text-[var(--bk-cal-pend-text)]' : 'text-[var(--bk-job-time)]'
    const short = height < 64
    const car = info?.vehicle || b.label
    const who = info?.vehicle ? (info.customer ?? b.label) : null
    const b2b = !!info?.job && /alpha|cash/i.test(info.job)
    // The manager's own pending payment: he calls the customer himself, so the number is one tap away.
    const call = unpaid && laneManager && manager && info?.phone ? info.phone : null
    // Phones: a lane is half the screen, so the card stacks: time, customer, car, payment, area.
    const small = (
      <>
        <span className="flex min-w-0 flex-wrap items-baseline gap-x-1.5 pr-9">
          <span className={cn('shrink-0 text-[15px] font-bold leading-tight tabular-nums', accent)}>{formatMin(b.startMin)}</span>
        </span>
        {t.more && (
          <span className="absolute right-0 top-0 z-[1]">
            <MoreButton onClick={t.more} label={`Options for ${info?.customer ?? 'this booking'}`} />
          </span>
        )}
        <span className="mt-0.5 block text-[13px] font-bold leading-tight [overflow-wrap:anywhere]">{info?.customer ?? b.label}</span>
        {info?.vehicle && <span className="block truncate text-[11px] font-medium leading-snug text-text-secondary">{info.vehicle}</span>}
        {unpaid && (
          <span className="mt-0.5 flex min-w-0 items-center gap-1.5 text-[10.5px] font-bold leading-tight">
            <span className="rounded bg-chart-2 px-1.5 py-[2px] text-[8.5px] uppercase leading-none tracking-[0.04em] text-[#3D2C00]">Pending payment</span>
            {call && (
              <a href={`tel:${call.replace(/[^\d+]/g, '')}`} aria-label={`Call ${info!.customer}`} className="relative z-[1] -my-2 inline-flex min-h-9 items-center gap-1 font-semibold text-chart-1">
                <Phone size={11} aria-hidden /> Call
              </a>
            )}
          </span>
        )}
        {b.kind === 'job' && info && <PaymentLine mark={info.payment} wrap />}
        {waiting && <span className="mt-0.5 block text-[10px] font-bold uppercase tracking-[0.04em] text-chart-1">{b.detail ?? 'Paid · waiting'}</span>}
        <span className="mt-1 flex min-w-0 max-w-full flex-col items-start gap-1">
          {b2b && <span className="truncate rounded-full bg-text-primary px-2 py-0.5 text-[10px] font-bold text-background">{info!.job}</span>}
          {b.item?.area && <AreaLink place={b.item.place} area={b.item.area} onSite={b.item.onSite} className="max-w-full" />}
        </span>
      </>
    )
    const wide = (
      <>
        <span className="flex items-center gap-1.5">
          <span className={cn('min-w-0 flex-1 truncate font-bold leading-tight tabular-nums', short ? 'text-[12.5px]' : 'text-[15px]', accent)}>{formatMin(b.startMin)}</span>
          {unpaid && height >= 52 && (
            <span className="shrink-0 rounded bg-chart-2 px-1.5 py-[2px] text-[8.5px] font-bold uppercase leading-none tracking-[0.04em] text-[#3D2C00] [@container(max-width:270px)]:hidden">Pending payment</span>
          )}
          {!short && (
            <span
              className={cn(
                'shrink-0 rounded-full border bg-card px-1.5 py-px text-[9.5px] font-bold leading-[1.4] tabular-nums',
                unpaid ? 'border-[var(--bk-cal-pend-border)] text-[var(--bk-cal-pend-text)]' : 'border-[var(--bk-job-border)] text-[var(--bk-job-time)]',
              )}
            >
              {formatMin(Math.min(b.endMin, 24 * 60 - 1))}
            </span>
          )}
          {call && height < 104 && (
            <a
              href={`tel:${call.replace(/[^\d+]/g, '')}`}
              aria-label={`Call ${info!.customer}`}
              className="relative z-[1] -my-2.5 -mr-1 inline-flex min-h-9 shrink-0 items-center gap-1 rounded-md px-1.5 text-[11px] font-semibold text-chart-1 hover:underline"
            >
              <Phone size={11} aria-hidden /> Call
            </a>
          )}
          {t.more && <MoreButton onClick={t.more} label={`Options for ${info?.customer ?? 'this booking'}`} />}
        </span>
        {height >= 34 && (
          <span className={cn('mt-0.5 block truncate text-[13px] font-bold', unpaid ? 'leading-tight' : 'leading-snug')}>
            {car}
            {short && b.item?.area ? <span className="font-medium text-text-secondary"> · {b.item.area}</span> : null}
          </span>
        )}
        {who && height >= 84 && <span className={cn('block truncate text-[11px] font-medium text-text-secondary', unpaid ? 'leading-tight' : 'leading-snug')}>{who}</span>}
        {/* v591: what to do about an unpaid one — the manager follows up himself; everyone else confirms with the manager. */}
        {unpaid && info && height >= 104 && (
          <span className="mt-0.5 flex min-w-0 items-center gap-2 rounded-md border border-border bg-card px-2 py-[3px] text-[10.5px] leading-tight">
            <span className="min-w-0 truncate font-bold">{laneManager ? `Not paid · follow up with ${info.customer.split(' ')[0]}` : 'Not paid · confirm with manager'}</span>
            {call ? (
              <a href={`tel:${call.replace(/[^\d+]/g, '')}`} aria-label={`Call ${info.customer}`} className="relative z-[1] -my-3 ml-auto inline-flex min-h-9 shrink-0 items-center gap-1 font-semibold text-chart-1 hover:underline">
                <Phone size={10} aria-hidden /> Call
              </a>
            ) : (
              manager && info.phone && <span className="ml-auto min-w-0 truncate text-text-secondary tabular-nums">{info.phone}</span>
            )}
          </span>
        )}
        {/* Has the customer paid? On every job card, whatever its length (a 90-minute card is 112 px tall). */}
        {b.kind === 'job' && info && height >= 84 && <PaymentLine mark={info.payment} />}
        {!short && (
          <span className={cn('mt-auto flex min-w-0 items-center gap-1.5', unpaid ? 'pt-0.5' : 'pt-1')}>
            {waiting ? (
              <span className="min-w-0 truncate rounded-full bg-chart-1/15 px-2 py-0.5 text-[9.5px] font-bold uppercase tracking-[0.04em] text-chart-1">{b.detail ?? 'Paid · waiting'}</span>
            ) : (
              info?.job && (
                <span
                  className={cn(
                    'min-w-0 truncate rounded-full px-2 text-[10px] font-bold', unpaid ? 'py-px leading-[14px]' : 'py-0.5',
                    b2b ? 'bg-text-primary text-background' : unpaid ? 'bg-[#8B5CF6]/15 text-[#6D28D9] dark:text-[#C4B0FA]' : 'bg-[#CBE6DF] text-chart-1 dark:bg-chart-1/15',
                  )}
                >
                  {info.job}
                </span>
              )
            )}
            {b.item?.area && (
              <AreaLink place={b.item.place} area={b.item.area} onSite={b.item.onSite} className="ml-auto" />
            )}
          </span>
        )}
      </>
    )
    const content = (
      <>
        <div className="flex min-h-0 flex-1 flex-col sm:hidden [&>*]:shrink-0">{small}</div>
        <div className="hidden sm:contents">{wide}</div>
      </>
    )
    // An inspector sees the picture only: no link into other people's bookings.
    if (!manager) {
      return (
        <div title={title} className={cls} style={style}>
          <div className="relative flex min-h-0 flex-1 flex-col [&>*]:shrink-0">{content}</div>
        </div>
      )
    }
    // Buttons can't sit inside the block's own link: the block is a box with a stretched link under its content.
    return (
      <div title={title} className={cls} style={style} {...t.props}>
        <Link href={`/bookings/${id}`} draggable={false} aria-label={`${range(b.startMin, b.endMin)} · ${info?.customer ?? b.label} · open the booking`} className="absolute inset-0" />
        <div className="pointer-events-none relative flex min-h-0 flex-1 flex-col [&>*]:shrink-0 [&_a]:pointer-events-auto [&_button]:pointer-events-auto">{content}</div>
      </div>
    )
  }

  // Travel / wait / home (v591): an outlined card behind the jobs, coloured edge, icon, the instruction and its times.
  const home = b.kind === 'home'
  const waits = b.kind === 'wait' || /wait/i.test(b.label)
  const edge = b.warn ? 'border-l-fail' : home ? 'border-l-[var(--bk-edge-home)]' : waits ? 'border-l-[var(--bk-edge-wait)]' : 'border-l-[var(--bk-edge-drive)]'
  const Icon = b.warn ? TriangleAlert : home || b.kind === 'drive_home' ? Home : b.kind === 'wait' ? Clock : ArrowUpRight
  // A few minutes between two jobs: just the coloured edge (the detail is on hover) — an empty outlined sliver reads as a glitch.
  if (height < 14) {
    return <div title={`${range(b.startMin, b.endMin)} · ${b.label}${b.detail ? ` · ${b.detail}` : ''}`} className={cn('absolute left-1.5 w-1 rounded', b.warn ? 'bg-fail' : waits ? 'bg-[var(--bk-edge-wait)]' : 'bg-[var(--bk-edge-drive)]')} style={style} />
  }
  return (
    <div
      title={`${range(b.startMin, b.endMin)} · ${b.label}${b.detail ? ` · ${b.detail}` : ''}`}
      className={cn(
        'absolute inset-x-1.5 flex items-center gap-[7px] overflow-hidden rounded-[7px] border border-l-4 border-[var(--bk-travel-border)] bg-[var(--bk-travel-bg)] px-2 leading-tight shadow-[0_1px_4px_rgba(28,47,38,0.04)]',
        edge,
      )}
      style={style}
    >
      {height >= 30 && (
        <span className={cn('flex h-5 w-5 shrink-0 items-center justify-center rounded-md border border-border bg-card', b.warn ? 'text-fail' : home ? 'text-chart-1' : 'text-text-secondary')}>
          <Icon size={11} aria-hidden />
        </span>
      )}
      {height >= 14 && (
        <span className="min-w-0 flex-1">
          <span className={cn('flex items-center gap-1 truncate text-[11px] font-bold', b.warn ? 'text-fail' : 'text-text-primary')}>
            {height < 30 && <Icon size={10} className="shrink-0" aria-hidden />}
            {/* A short bar has room for one line only. */}
            <span className={cn('min-w-0', height < 44 ? 'truncate' : 'max-sm:whitespace-normal sm:truncate')}>{b.label}</span>
          </span>
          {height >= 30 && <span className="block text-[10px] text-text-muted tabular-nums max-sm:whitespace-normal sm:truncate">{b.detail ?? `${formatMin(b.startMin)} → ${formatMin(b.endMin)}`}</span>}
        </span>
      )}
    </div>
  )
}

/** Two (or more) unpaid customers competing for one inspector's time: one card, a half each (v591 split card). */
function RaceCard({ race, info, laneId, tools, manager }: { race: DayBlock[]; info: Record<string, ScheduleCardInfo>; laneId: string; tools: Tools | null; manager: boolean }) {
  const from = Math.min(...race.map((b) => b.startMin))
  const to = Math.max(...race.map((b) => b.endMin))
  const top = Math.max(0, px(from))
  const height = Math.max(4, px(Math.min(to, END)) - top)
  return (
    <div className="absolute inset-x-1.5 z-10 flex flex-col overflow-hidden rounded-xl border-2 border-chart-7/70 bg-card" style={{ top: top + 1, height: height - 2 }} title={`${range(from, to)} · First Paid Wins — neither customer owns this time yet; the first successful payment confirms it`}>
      <p className="truncate bg-chart-7/15 px-2 py-0.5 text-[10.5px] font-bold uppercase tracking-[0.04em] text-text-primary">First Paid Wins · {formatMin(from)}</p>
      {/* Side by side; on a phone's narrow lane, one under the other. */}
      <div className="flex min-h-0 flex-1 divide-border max-sm:flex-col max-sm:divide-y sm:divide-x">
        {race.map((b) => (
          <RaceHalf key={b.item!.id} b={b} info={info[b.item!.id]} laneId={laneId} tools={tools} manager={manager} />
        ))}
      </div>
      {height >= 110 && <p className="truncate border-t border-border px-2 py-0.5 text-[10.5px] text-text-secondary">Neither owns it yet · first payment confirms it</p>}
    </div>
  )
}

function RaceHalf({ b, info, laneId, tools, manager }: { b: DayBlock; info?: ScheduleCardInfo; laneId: string; tools: Tools | null; manager: boolean }) {
  const card: CardRef = { id: b.item!.id, startMin: b.startMin, endMin: b.endMin, area: b.item!.area, laneId, info }
  const t = useCardTools(card, tools)
  const body = (
    <>
      <span className="flex items-start gap-1">
        <span className="min-w-0 flex-1 truncate text-[11.5px] font-semibold text-text-primary">{(info?.customer ?? b.label).split(' ')[0]}</span>
        {t.more && <MoreButton onClick={t.more} label={`Options for ${info?.customer ?? 'this booking'}`} />}
      </span>
      <span className="block truncate text-[11px] tabular-nums text-text-secondary">{shortRange(b.startMin, b.endMin)}</span>
      {info?.vehicle && <span className="hidden truncate text-[11px] text-text-secondary sm:block">{info.vehicle}</span>}
    </>
  )
  if (!manager) return <div className="min-w-0 flex-1 px-2 py-1">{body}</div>
  return (
    <div className={cn('relative min-w-0 flex-1 cursor-grab px-2 py-1 hover:bg-subtle active:cursor-grabbing', t.faded && 'opacity-40')} {...t.props}>
      <Link href={`/bookings/${b.item!.id}`} draggable={false} aria-label={`${info?.customer ?? b.label} · open the booking`} className="absolute inset-0" />
      <div className="pointer-events-none relative [&_button]:pointer-events-auto">{body}</div>
    </div>
  )
}

/** The card menu (right-click / long-press / ⋯), kept inside the screen. */
function CardMenu({
  menu,
  pending,
  onClose,
  onChange,
  onCopied,
  onCancel,
}: {
  menu: { card: CardRef; x: number; y: number }
  pending: boolean
  onClose: () => void
  onChange: () => void
  onCopied: (ok: boolean) => void
  onCancel: () => void
}) {
  const ref = useRef<HTMLDivElement>(null)
  const [confirm, setConfirm] = useState(false)
  const [pos, setPos] = useState({ left: menu.x, top: menu.y })
  const { card } = menu
  const info = card.info
  useEffect(() => {
    const el = ref.current
    if (el) {
      const w = el.offsetWidth
      const h = el.offsetHeight
      setPos({ left: Math.max(8, Math.min(menu.x, window.innerWidth - w - 8)), top: Math.max(8, Math.min(menu.y, window.innerHeight - h - 8)) })
      el.focus()
    }
    // A phone follows every touch with emulated mouse events: the lift of the long-press that OPENED this menu
    // fires a mousedown on the card — which closed the menu the moment it appeared. Touch taps close it via
    // touchstart; a mousedown right after a touch is that emulation, not a click outside.
    let touchedAt = -Infinity
    const touchEnd = () => {
      touchedAt = performance.now()
    }
    const down = (e: MouseEvent | TouchEvent) => {
      if (e.type === 'mousedown' && performance.now() - touchedAt < 800) return
      if (!ref.current?.contains(e.target as Node)) onClose()
    }
    const key = (e: KeyboardEvent) => e.key === 'Escape' && onClose()
    document.addEventListener('touchend', touchEnd, true)
    document.addEventListener('mousedown', down)
    document.addEventListener('touchstart', down)
    document.addEventListener('keydown', key)
    window.addEventListener('scroll', onClose, true)
    return () => {
      document.removeEventListener('touchend', touchEnd, true)
      document.removeEventListener('mousedown', down)
      document.removeEventListener('touchstart', down)
      document.removeEventListener('keydown', key)
      window.removeEventListener('scroll', onClose, true)
    }
  }, [menu.x, menu.y, onClose])

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(paymentLink(card.id))
      onCopied(true)
    } catch {
      onCopied(false)
    }
  }
  const item = 'flex min-h-10 w-full items-center rounded-lg px-3 text-left text-[13px] font-medium text-text-primary hover:bg-subtle disabled:opacity-50'
  return createPortal(
    <div
      ref={ref}
      role="menu"
      tabIndex={-1}
      aria-label={`${info?.customer ?? 'Booking'} options`}
      className="fixed z-[70] w-[240px] animate-scale-in rounded-xl border border-border bg-card p-1.5 shadow-[0_12px_40px_rgba(0,0,0,0.22)] focus:outline-none"
      style={pos}
    >
      <div className="border-b border-border px-3 pb-2 pt-1">
        <p className="truncate text-[13px] font-semibold text-text-primary">{info?.customer ?? 'Booking'}</p>
        <p className="truncate text-[11.5px] text-text-secondary tabular-nums">
          {formatMin(card.startMin)} · {card.area}
          {info?.unpaid ? ' · pending payment' : ''}
        </p>
        {info?.rivals.length ? <p className="truncate text-[11.5px] font-medium text-text-primary">First Paid Wins with {info.rivals.map((r) => r.split(' ')[0]).join(', ')}</p> : null}
      </div>
      <div className="pt-1">
        <button type="button" role="menuitem" className={item} onClick={onChange}>
          Change time or inspector…
        </button>
        <Link role="menuitem" href={`/bookings/${card.id}`} className={item} onClick={onClose}>
          Open booking
        </Link>
        {info?.unpaid && info.link && (
          <>
            <a role="menuitem" href={paymentLink(card.id)} target="_blank" rel="noreferrer" className={item} onClick={onClose}>
              Open payment page
            </a>
            <button type="button" role="menuitem" className={item} onClick={copy}>
              Copy payment link
            </button>
          </>
        )}
        {confirm ? (
          <div className="flex items-center gap-1 px-2 py-1">
            <span className="min-w-0 flex-1 text-[12.5px] font-semibold text-text-primary">{info?.unpaid ? 'Cancel this request?' : 'Cancel this job?'}</span>
            <button type="button" disabled={pending} onClick={onCancel} className="min-h-9 rounded-lg px-2 text-[12.5px] font-semibold text-fail hover:bg-fail-muted">
              {pending ? <Loader2 size={13} className="animate-spin" /> : 'Yes'}
            </button>
            <button type="button" onClick={() => setConfirm(false)} className="min-h-9 rounded-lg px-2 text-[12.5px] font-semibold text-text-secondary hover:bg-subtle">
              Keep
            </button>
          </div>
        ) : (
          <button type="button" role="menuitem" className={cn(item, 'text-fail')} onClick={() => setConfirm(true)}>
            {info?.unpaid ? 'Cancel request' : 'Cancel job'}
          </button>
        )}
      </div>
    </div>,
    document.body,
  )
}

/** Change time or inspector (the menu, and the phone's way to move — there's no touch drag). */
function MoveDialog({ card, plans, date, today, onClose, onMoved }: { card: CardRef; plans: DayPlan[]; date: string; today: string; onClose: () => void; onMoved: (r: MoveResult) => void }) {
  const [inspectorId, setInspectorId] = useState(card.laneId)
  const [day, setDay] = useState(date)
  const [time, setTime] = useState(minutesToHm(card.startMin))
  const [error, setError] = useState<string | null>(null)
  const [pending, start] = useTransition()
  const save = () =>
    start(async () => {
      setError(null)
      const r = await moveBooking(card.id, { inspectorId, date: day, time }).catch(() => ({ ok: false, error: 'Could not reach the server. Nothing was changed.' }) as MoveResult)
      if (!r.ok) return setError(r.error ?? 'Could not move it.')
      onMoved(r)
    })
  const field = 'mt-1.5 h-10 w-full rounded-input border border-border bg-card px-3 text-[13.5px] text-text-primary focus:outline-none focus:ring-2 focus:ring-chart-1/30'
  const times = MOVE_TIMES.includes(minutesToHm(card.startMin)) ? MOVE_TIMES : [minutesToHm(card.startMin), ...MOVE_TIMES]
  return (
    <ExplainerDialog title={`Move ${card.info?.customer ?? 'booking'}`} sub={`Now ${formatMin(card.startMin)} · ${card.area} — checked before anything changes`} onClose={onClose}>
      <div className="grid gap-3 sm:grid-cols-3">
        <label className="block">
          <span className="text-[12px] font-medium text-text-secondary">Inspector</span>
          <select value={inspectorId} onChange={(e) => setInspectorId(e.target.value)} className={field}>
            {plans.map((p) => (
              <option key={p.crew.id} value={p.crew.id}>
                {p.crew.name}
                {p.dayOff && day === date ? ' (day off)' : ''}
              </option>
            ))}
          </select>
        </label>
        <label className="block">
          <span className="text-[12px] font-medium text-text-secondary">Date</span>
          <input type="date" min={today} value={day} onChange={(e) => setDay(e.target.value)} className={field} />
        </label>
        <label className="block">
          <span className="text-[12px] font-medium text-text-secondary">Start time</span>
          <select value={time} onChange={(e) => setTime(e.target.value)} className={field}>
            {times.map((t) => (
              <option key={t} value={t}>
                {formatMinutes(Number(t.slice(0, 2)) * 60 + Number(t.slice(3)))}
              </option>
            ))}
          </select>
        </label>
      </div>
      {card.info?.unpaid && <p className="text-[12.5px] text-text-secondary">Moving an unpaid request onto another customer’s pending time makes the two First Paid Wins.</p>}
      {error && <p className="rounded-input border border-fail/30 bg-fail-muted px-3 py-2 text-[13px] font-medium text-fail">{error}</p>}
      <div className="flex justify-end gap-2">
        <button type="button" onClick={onClose} className="min-h-10 rounded-[10px] border border-border px-4 text-[13px] font-semibold text-text-primary hover:bg-subtle">
          Close
        </button>
        <button type="button" disabled={pending} onClick={save} className="inline-flex min-h-10 items-center gap-1.5 rounded-[10px] bg-chart-2 px-4 text-[13px] font-semibold text-[#103C3B] hover:brightness-95 disabled:opacity-60">
          {pending && <Loader2 size={14} className="animate-spin" />} Check & move
        </button>
      </div>
    </ExplainerDialog>
  )
}
