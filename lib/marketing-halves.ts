import type { AdChannel } from './marketing-types'

/**
 * Marketing in half months (client handover, Dec 2026). Every month is reported
 * as 1–15, 16–month end, and the full month. The admin types each half's ad
 * spend once it has finished: 1–15 on the 16th, 16–end on the 1st of the next
 * month. Client + server safe; days are YYYY-MM-DD, months YYYY-MM (Dubai).
 */

/** The first month the typed figures are asked for. Earlier months keep their bank charges. */
export const SPEND_FROM = '2026-12'

export type HalfLine = 'ads_1' | 'ads_2'
export type SpendLine = HalfLine | 'agency_fee'
/** mid = 1–15, h2 = 16–month end, end = the full month. */
export type MonthView = 'mid' | 'h2' | 'end'
export const MONTH_VIEWS: MonthView[] = ['mid', 'h2', 'end']

export const isMonth = (s: unknown): s is string => typeof s === 'string' && /^\d{4}-(0[1-9]|1[0-2])$/.test(s)
export const lineOfDay = (day: string): HalfLine => (Number(day.slice(8, 10)) <= 15 ? 'ads_1' : 'ads_2')
export const lastDayOf = (ym: string) => new Date(Date.UTC(Number(ym.slice(0, 4)), Number(ym.slice(5, 7)), 0)).getUTCDate()
export const nextMonth = (ym: string) => {
  const [y, m] = ym.split('-').map(Number)
  return m === 12 ? `${y + 1}-01` : `${y}-${String(m + 1).padStart(2, '0')}`
}

/** First and last day of a view, plus the day after (an exclusive end). */
export function viewDays(ym: string, view: MonthView): { from: string; to: string; end: string } {
  const last = `${ym}-${String(lastDayOf(ym)).padStart(2, '0')}`
  if (view === 'mid') return { from: `${ym}-01`, to: `${ym}-15`, end: `${ym}-16` }
  return { from: view === 'h2' ? `${ym}-16` : `${ym}-01`, to: last, end: `${nextMonth(ym)}-01` }
}

/** The day a half's ad spend is due, and its report opens. */
export const dueDay = (ym: string, line: HalfLine) => (line === 'ads_1' ? `${ym}-16` : `${nextMonth(ym)}-01`)

/** Which view a month opens on: ?view=h2 / end once the 16th has come, otherwise 1–15. */
export function monthViewOf(param: string | undefined, ym: string, today: string): MonthView {
  return (param === 'h2' || param === 'end') && today >= `${ym}-16` ? param : 'mid'
}

const part = (ym: string, month: 'short' | 'long', year = false) =>
  new Date(`${ym}-15T12:00:00Z`).toLocaleDateString('en-GB', { month, ...(year ? { year: 'numeric' } : {}), timeZone: 'UTC' })
const daysText = (ym: string, view: MonthView) => (view === 'mid' ? '1–15' : `${view === 'h2' ? 16 : 1}–${lastDayOf(ym)}`)

/** "1–15 Dec" */
export const viewShort = (ym: string, view: MonthView) => `${daysText(ym, view)} ${part(ym, 'short')}`
/** "1–15 December 2026" */
export const viewLong = (ym: string, view: MonthView) => `${daysText(ym, view)} ${part(ym, 'long', true)}`
/** "16–31 December" */
export const halfName = (ym: string, line: HalfLine) => `${daysText(ym, line === 'ads_1' ? 'mid' : 'h2')} ${part(ym, 'long')}`

/** "16 Dec" / "16 December" */
export const dayLabel = (day: string, month: 'short' | 'long' = 'short') =>
  new Date(`${day}T12:00:00Z`).toLocaleDateString('en-GB', { day: 'numeric', month, timeZone: 'UTC' })

export const daysLate = (due: string, today: string) => Math.round((Date.parse(`${today}T12:00:00Z`) - Date.parse(`${due}T12:00:00Z`)) / 86_400_000)
/** "due today" / "3 days overdue"; null before it's due. */
export function lateText(due: string, today: string): string | null {
  const n = daysLate(due, today)
  return n < 0 ? null : n === 0 ? 'due today' : `${n} day${n === 1 ? '' : 's'} overdue`
}

/** One channel's ad spend for one half. */
export interface HalfSpend {
  /** null = nobody entered it (and no bank charges were recorded before). */
  amount: number | null
  /** Typed on the new screens, rather than summed from older bank charges. */
  typed: boolean
  as: 'admin' | 'ceo' | null
  at: string | null
}

/** A half month on the admin's Ad spend tab. */
export interface SpendHalf {
  ym: string
  line: HalfLine
  due: string
  amounts: Record<AdChannel, HalfSpend>
  /** All three channels are in. */
  sent: boolean
  /** The month was finalized: nothing to enter any more. */
  locked: boolean
}

/** The CEO's comments, printed at the end of a report. */
export type LeadQualityNote = 'good' | 'mixed' | 'poor'
export interface ReportComments {
  leadQuality: LeadQualityNote | null
  leadNote: string
  notes: string
}
export const NO_COMMENTS: ReportComments = { leadQuality: null, leadNote: '', notes: '' }
export const LEAD_QUALITY_LABEL: Record<LeadQualityNote, string> = { good: 'Good', mixed: 'Mixed', poor: 'Poor' }
export type ReportWho = AdChannel | 'all'
