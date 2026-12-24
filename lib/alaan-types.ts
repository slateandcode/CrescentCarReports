import { dueDay, type HalfLine } from './marketing-halves'

/**
 * Alaan spend per inspector, per half month (054): Fuel, Salik and Parking from
 * the Alaan statement, typed for 1–15 on the 16th and for 16–month end on the
 * 1st. Client + server safe. The halves are the same as Marketing's ad spend.
 */

/** The first month typed in halves. Earlier months keep their one figure a month. */
export const ALAAN_FROM = '2026-12'

export type AlaanField = 'fuel' | 'salik' | 'parking'
export const ALAAN_FIELDS: { key: AlaanField; label: string }[] = [
  { key: 'fuel', label: 'Fuel' },
  { key: 'salik', label: 'Salik' },
  { key: 'parking', label: 'Parking' },
]

/** One inspector's figures for a half; null = not typed yet (a typed 0 counts as typed). */
export interface AlaanPerson extends Record<AlaanField, number | null> {
  id: string
  name: string
}

export interface AlaanHalf {
  /** YYYY-MM */
  ym: string
  line: HalfLine
  /** Typed in halves. False for a month typed once, whole (before ALAAN_FROM). */
  byHalf: boolean
  /** Everyone whose spend this half needs. */
  people: AlaanPerson[]
  /** Fuel is in for everyone / Salik and parking are in for everyone. */
  fuelIn: boolean
  extrasIn: boolean
  /** All three figures are in for everyone — the costs can be worked out. */
  recorded: boolean
  fuel: number
  /** Salik + parking. */
  extras: number
  /** Cars the company inspected in the half. */
  cars: number
  /** Salik & parking shared equally between those cars, in whole dirhams. */
  extrasPerCar: number
}

export const halfKey = (ym: string, line: HalfLine) => `${ym}|${line}`
/** A half can be typed once it has finished: 1–15 from the 16th, the rest from the 1st. */
export const alaanOpen = (ym: string, line: HalfLine, today: string) => today >= dueDay(ym, line)
