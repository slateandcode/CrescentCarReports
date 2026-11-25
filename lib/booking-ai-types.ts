import type { BookingJobType, TimingMode } from '@/lib/booking-types'

/**
 * The AI inquiry assistant's shapes (client-safe). The model reads a customer's
 * message into an InquiryDraft; the scheduling engine — not the model — decides
 * what's possible; the model then advises which feasible option to offer and
 * drafts the reply (InquiryAdvice).
 */

export interface InquiryDraft {
  /** The place as the customer said it ("JVC, near Circle Mall"). */
  location: string | null
  /** The engine recognises the area (travel can be estimated). */
  areaKnown: boolean
  /** Area name the engine matched ("JVC"). */
  area: string | null
  jobType: BookingJobType | null
  /** yyyy-MM-dd (Dubai), or null when the customer didn't say. */
  day: string | null
  timing: TimingMode
  /** 'HH:mm' on the quarter hour. */
  time: string | null
  from: string | null
  to: string | null
  /** "2020 Nissan Patrol". */
  vehicle: string | null
  customerName: string | null
  /** "+971 50 123 4567". */
  phone: string | null
  /** A SOURCE_OPTIONS key. */
  sourceKey: string | null
  /** At a dealership / car left there — the time can flex a little. */
  atDealer: boolean
  /** 'en' | 'ar' — the reply follows the customer's language. */
  language: 'en' | 'ar'
  /** Other facts worth knowing ("wants the report by tonight"). */
  notes: string[]
  /** What to ask the customer before booking ("Exact location pin"). */
  missing: string[]
}

export interface InquiryOption {
  /** Stable index into the options the engine cleared. */
  id: number
  date: string
  slot: string
  /** "Tomorrow · 4:30 PM". */
  label: string
  inspector: string
  /** Soft holds this time would move or displace. */
  affectsSoftHold: boolean
}

export interface InquiryAdvice {
  /** The option the assistant recommends offering (index into options), or null. */
  pick: number | null
  headline: string
  reasons: string[]
  flags: string[]
  /** WhatsApp reply to the customer (their language), only ever offering engine-cleared times. */
  reply: string
  /** 'ai' = the model wrote it; 'rules' = the built-in fallback (AI unavailable). */
  by: 'ai' | 'rules'
}
