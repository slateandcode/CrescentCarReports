import 'server-only'
import { GROQ_ENDPOINT, GROQ_MODEL, reasoningParams, sanitizeModelText, stripReasoning } from '@/lib/groq'
import { areaKey, areaName, knownAreas, regionOf, type Region } from '@/lib/travel'
import { normalizePhone, formatPhone } from '@/lib/marketing-types'
import { PACKAGES } from '@/lib/report-templates'
import { SOURCE_OPTIONS, TRAVEL_FEE_AED, formatMinutes, hmToMinutes, isLongDistance, minutesToHm, type BookingJobType, type TimingMode } from '@/lib/booking-types'
import type { AvailabilityView } from '@/lib/bookings-data'
import type { InquiryAdvice, InquiryDraft, InquiryOption } from '@/lib/booking-ai-types'

/**
 * AI inquiry assistant (Bookings → Quick availability).
 *
 * The split of responsibilities is deliberate:
 *  1. the model READS the customer's message into structured fields
 *     (readInquiry) — it never decides capacity;
 *  2. the scheduling engine (quickCheck, lib/scheduling.ts) decides what's
 *     possible — hard rules, travel, holds, the 5–6 job rule;
 *  3. the model ADVISES which of the engine's feasible times to offer given
 *     what the customer asked for, flags risks and drafts the WhatsApp reply
 *     (adviseInquiry). The reply is checked: it may only offer engine-cleared
 *     times and never names an inspector — otherwise the template is used.
 *
 * Every step has a rule-based fallback, so a Groq outage, a retired model or
 * a missing key degrades to "Quick reader" instead of breaking the page.
 * All model text passes sanitizeModelText (gpt-oss Unicode → drawable).
 */

const OPEN_MIN = 9 * 60 + 30
const CLOSE_MIN = 21 * 60
const AI_TIMEOUT_MS = 8000
const MAX_MESSAGE = 2000

export const REGION_EMIRATE: Record<Region, string> = {
  dubai: 'Dubai',
  sharjah: 'Sharjah',
  ajman: 'Ajman',
  uaq: 'Umm Al Quwain',
  rak: 'Ras Al Khaimah',
  abudhabi: 'Abu Dhabi',
  fujairah: 'Fujairah',
  alain: 'Al Ain',
}
const WEEKDAYS = ['sunday', 'monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday']
const JOB_PRICE: Record<BookingJobType, number> = { standard: PACKAGES.standard.price, premium: PACKAGES.premium.price, supercar: PACKAGES.supercar.price, alpha: PACKAGES.premium.price, cashandcars: PACKAGES.premium.price }
const JOB_NAME: Record<BookingJobType, string> = { standard: 'Standard', premium: 'Premium', supercar: 'Supercar', alpha: 'Alpha', cashandcars: 'Cash & Cars' }

export const dubaiToday = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Dubai' }).format(new Date())
const addDays = (d: string, n: number) => {
  const x = new Date(`${d}T12:00:00Z`)
  x.setUTCDate(x.getUTCDate() + n)
  return x.toISOString().slice(0, 10)
}
const weekdayOf = (d: string) => new Date(`${d}T12:00:00Z`).getUTCDay()
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/
const HM_RE = /^([01]?\d|2[0-3]):([0-5]\d)$/

/** "Today" / "Tomorrow" / "Thu 16 Oct". */
export function dayLabel(date: string, today = dubaiToday()): string {
  if (date === today) return 'Today'
  if (date === addDays(today, 1)) return 'Tomorrow'
  return new Date(`${date}T12:00:00Z`).toLocaleDateString('en-GB', { weekday: 'short', day: 'numeric', month: 'short', timeZone: 'UTC' })
}

/** Snap 'HH:mm' to the bookable quarter-hour grid (9:30 AM – 9:00 PM); null when unusable. */
function snapTime(raw: unknown, mode: 'floor' | 'ceil' = 'ceil'): string | null {
  if (typeof raw !== 'string' || !HM_RE.test(raw.trim())) return null
  const m = hmToMinutes(raw.trim().padStart(5, '0'))
  const q = mode === 'ceil' ? Math.ceil(m / 15) * 15 : Math.floor(m / 15) * 15
  return minutesToHm(Math.min(CLOSE_MIN, Math.max(OPEN_MIN, q)))
}

// ── Groq ─────────────────────────────────────────────────────────────────────

export async function groqJson(system: string, user: string, maxTokens: number): Promise<Record<string, unknown> | null> {
  const apiKey = process.env.GROQ_API_KEY
  if (!apiKey) return null
  const call = async (jsonMode: boolean) => {
    const controller = new AbortController()
    const timer = setTimeout(() => controller.abort(), AI_TIMEOUT_MS)
    try {
      return await fetch(GROQ_ENDPOINT, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${apiKey}` },
        signal: controller.signal,
        body: JSON.stringify({
          model: GROQ_MODEL,
          temperature: 0,
          max_tokens: maxTokens,
          ...reasoningParams(GROQ_MODEL),
          ...(jsonMode ? { response_format: { type: 'json_object' } } : {}),
          messages: [
            { role: 'system', content: system },
            { role: 'user', content: user },
          ],
        }),
      })
    } finally {
      clearTimeout(timer)
    }
  }
  try {
    let res = await call(true)
    // Some models refuse JSON mode — retry once as plain text and parse the object out.
    if (res.status === 400) res = await call(false)
    if (!res.ok) {
      console.error('[booking-ai] Groq error', res.status, (await res.text().catch(() => '')).slice(0, 300))
      return null
    }
    const data = await res.json()
    const content = stripReasoning(String(data?.choices?.[0]?.message?.content ?? ''))
    const body = content.slice(content.indexOf('{'), content.lastIndexOf('}') + 1)
    const parsed = JSON.parse(body)
    return parsed && typeof parsed === 'object' ? (parsed as Record<string, unknown>) : null
  } catch (e) {
    console.error('[booking-ai] Groq call failed', e instanceof Error ? e.message : e)
    return null
  }
}

const str = (v: unknown, max = 120): string | null => {
  if (typeof v !== 'string') return null
  const t = sanitizeModelText(v).replace(/\s+/g, ' ').trim()
  return t ? t.slice(0, max) : null
}
const strList = (v: unknown, n = 4, max = 140): string[] => (Array.isArray(v) ? v.map((x) => str(x, max)).filter((x): x is string => Boolean(x)).slice(0, n) : [])

// ── 1. Reading the message ───────────────────────────────────────────────────

const AREA_LIST = knownAreas().join(', ')
const READ_SYSTEM = (today: string) => `You read customer enquiries for Crescent Car Check, a mobile pre-purchase car inspection company in the UAE (mostly Dubai). Customers write on WhatsApp in English, Arabic or a mix. Extract what they asked for. NEVER invent facts: use null when the message doesn't say.

Today is ${new Date(`${today}T12:00:00Z`).toLocaleDateString('en-GB', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' })} (${today}), Dubai time. We inspect 9:30 AM to 9:00 PM.
Packages: "standard" (AED ${JOB_PRICE.standard}, 250+ checks), "premium" (AED ${JOB_PRICE.premium}, 600+ checks, most popular), "supercar" (AED ${JOB_PRICE.supercar}, 2.5 hours, for supercars and high-value performance cars such as Ferrari, Lamborghini, McLaren), "alpha" (only for the B2B account Alpha Worldwide), "cashandcars" (only for the B2B account Cash & Cars / Cash and Cars Auctions).
Source keys: ${SOURCE_OPTIONS.map((o) => `${o.key} (${o.label})`).join(', ')}.

Return ONLY a JSON object with exactly these keys:
{"location": string|null  (the place IN ENGLISH LETTERS with its emirate — transliterate Arabic, e.g. "الشارقة النهدة" → "Al Nahda, Sharjah"; prefer one of our known areas when it matches: ${AREA_LIST}),
 "emirate": string|null,
 "jobType": "standard"|"premium"|"supercar"|"alpha"|"cashandcars"|null,
 "day": "YYYY-MM-DD"|null  (resolve today/tomorrow/weekday names against today's date; null if not said),
 "timing": "exact"|"asap"|"window"|"any"  (exact = a specific time; asap = now/urgent/today as soon as possible; window = a range like "after 4" or "morning"; any = flexible or not said),
 "time": "HH:mm"|null  (24h, for exact),
 "from": "HH:mm"|null, "to": "HH:mm"|null  (24h, for window; "after 4pm" = from 16:00 to 21:00; "morning" = 09:30–12:00; "afternoon" = 12:00–17:00; "evening" = 17:00–21:00. Gulf Arabic times of day: الصبح/الصباح = 09:30–12:00, الظهر = 12:00–15:00, العصر = 15:30–18:00, المغرب = 18:00–19:30, المسا/المساء/الليل = 18:00–21:00),
 "vehicle": string|null  (year make model as said),
 "customerName": string|null,
 "phone": string|null,
 "sourceKey": one of the source keys|null  (only if they say how they found us),
 "atDealer": boolean  (the car is at a dealership/showroom),
 "language": "en"|"ar",
 "notes": string[]  (max 3 short facts that matter for the booking, e.g. "Seller only free until 6 PM"),
 "missing": string[]  (max 3 things to ask before booking, e.g. "Exact location / Google Maps pin", "Car model year")}`

/**
 * Gulf Arabic times of day → a window. These words are fixed, so they're read
 * by rule, not left to the model (it read العصر, mid-to-late afternoon, as
 * midday). "بعد الظهر" is checked before الظهر.
 */
/** A clock time in the message ("4pm", "16:30", "الساعة 4", "٤ م", "4 مساء"). */
const HAS_CLOCK = /\b\d{1,2}:\d{2}\b|\b\d{1,2}\s*(am|pm)\b|الساعة\s*[\d٠-٩]|[\d٠-٩]\s*(ص|م)(?![؀-ۿ])|[\d٠-٩]\s*(مساء|المساء|صباح|الصبح|العصر|الظهر)/i

function arabicPeriod(text: string): [string, string] | null {
  if (/الصبح|الصباح/.test(text)) return ['09:30', '12:00']
  if (/العصر/.test(text)) return ['15:30', '18:00']
  if (/بعد الظهر/.test(text)) return ['13:00', '17:00']
  if (/الظهر/.test(text)) return ['12:00', '15:00']
  if (/المغرب/.test(text)) return ['18:00', '19:30']
  if (/المسا|الليل/.test(text)) return ['18:00', '21:00']
  return null
}

/** The customer's message → structured fields (AI, else rules). Never throws. */
export async function readInquiry(message: string): Promise<{ draft: InquiryDraft; by: 'ai' | 'rules' }> {
  const text = String(message ?? '').slice(0, MAX_MESSAGE)
  const today = dubaiToday()
  const ai = await groqJson(READ_SYSTEM(today), text, 900)
  const draft = ai ? normaliseDraft(ai, text, today) : null
  if (!draft) return { draft: rulesDraft(text, today), by: 'rules' }
  // An Arabic time of day with no clock time beside it sets the window.
  const period = draft.timing !== 'exact' && !HAS_CLOCK.test(text) ? arabicPeriod(text) : null
  return { draft: period ? { ...draft, timing: 'window', time: null, from: period[0], to: period[1] } : draft, by: 'ai' }
}

/** Re-validate a draft that came back from the browser (the coordinator may have edited it). */
export function cleanDraft(d: unknown): InquiryDraft {
  const o = d && typeof d === 'object' ? (d as Record<string, unknown>) : {}
  return normaliseDraft(o, String(o.location ?? ''), dubaiToday()) ?? rulesDraft('', dubaiToday())
}

function normaliseDraft(o: Record<string, unknown>, text: string, today: string): InquiryDraft | null {
  const location = str(o.location, 160)
  const key = location ? areaKey(location) : areaKey(text)
  const jobType = o.jobType === 'standard' || o.jobType === 'premium' || o.jobType === 'supercar' || o.jobType === 'alpha' || o.jobType === 'cashandcars' ? o.jobType : null
  let day = typeof o.day === 'string' && DATE_RE.test(o.day) ? o.day : null
  if (day && (day < today || day > addDays(today, 60))) day = null
  let timing: TimingMode = o.timing === 'exact' || o.timing === 'asap' || o.timing === 'window' || o.timing === 'any' ? o.timing : 'any'
  const time = snapTime(o.time)
  let from = snapTime(o.from, 'ceil')
  let to = snapTime(o.to, 'floor')
  if (timing === 'exact' && !time) timing = 'any'
  if (timing === 'window') {
    if (!from) from = minutesToHm(OPEN_MIN)
    if (!to) to = minutesToHm(CLOSE_MIN)
    if (hmToMinutes(from) > hmToMinutes(to)) timing = 'any'
  }
  const phoneDigits = typeof o.phone === 'string' ? normalizePhone(o.phone) : ''
  const sourceKey = typeof o.sourceKey === 'string' && SOURCE_OPTIONS.some((s) => s.key === o.sourceKey) ? o.sourceKey : null
  const emirateRaw = str(o.emirate, 40)
  return {
    location: location ?? (key ? areaName(key) : null),
    areaKnown: Boolean(key),
    area: key ? areaName(key) : emirateRaw,
    jobType,
    day,
    timing,
    time: timing === 'exact' ? time : null,
    from: timing === 'window' ? from : null,
    to: timing === 'window' ? to : null,
    vehicle: str(o.vehicle, 80),
    customerName: str(o.customerName, 60),
    phone: phoneDigits ? formatPhone(phoneDigits) : null,
    sourceKey,
    atDealer: o.atDealer === true,
    language: o.language === 'ar' || /[؀-ۿ]/.test(text) ? 'ar' : 'en',
    notes: strList(o.notes, 3),
    missing: strList(o.missing, 3, 80),
  }
}

/** The no-AI reader: enough to fill the form from a typical WhatsApp message. */
export function rulesDraft(text: string, today = dubaiToday()): InquiryDraft {
  const t = ` ${text.toLowerCase().replace(/\s+/g, ' ')} `
  const key = areaKey(text)

  // Day
  let day: string | null = null
  if (/\b(today|tonight|now|asap)\b/.test(t) || /اليوم|الحين|الآن/.test(text)) day = today
  else if (/\b(tomorrow|tmrw|tmr|tomoro)\b/.test(t) || /بكرة|بكره|باكر|غدا|غداً/.test(text)) day = addDays(today, 1)
  else {
    const wd = WEEKDAYS.findIndex((w) => new RegExp(`\\b${w}\\b|\\b${w.slice(0, 3)}\\b`).test(t))
    if (wd >= 0) day = addDays(today, ((wd - weekdayOf(today) + 7) % 7) || 7)
  }

  // Timing
  const clock = (h: number, m: number, ap?: string) => {
    let hh = h % 12
    if (ap === 'pm') hh += 12
    else if (!ap && hh < 9) hh += 12 // "at 4" means the afternoon here
    return `${String(hh).padStart(2, '0')}:${String(m).padStart(2, '0')}`
  }
  const times = [...t.matchAll(/\b(\d{1,2})(?::|\.)?(\d{2})?\s*(am|pm)\b|\bat (\d{1,2})(?::(\d{2}))?\b/g)].map((m) =>
    m[4] ? clock(Number(m[4]), Number(m[5] ?? 0)) : clock(Number(m[1]), Number(m[2] ?? 0), m[3]),
  )
  let timing: TimingMode = 'any'
  let time: string | null = null
  let from: string | null = null
  let to: string | null = null
  if (/\b(asap|urgent|right now|as soon as)\b/.test(t)) timing = 'asap'
  else if (/\b(after|from)\b/.test(t) && times[0]) {
    timing = 'window'
    from = snapTime(times[0], 'ceil')
    to = times[1] ? snapTime(times[1], 'floor') : minutesToHm(CLOSE_MIN)
  } else if (/\bbefore\b/.test(t) && times[0]) {
    timing = 'window'
    from = minutesToHm(OPEN_MIN)
    to = snapTime(times[0], 'floor')
  } else if (times[0]) {
    timing = 'exact'
    time = snapTime(times[0])
  } else if (arabicPeriod(text)) [timing, from, to] = ['window', ...arabicPeriod(text)!]
  else if (/\bmorning\b/.test(t)) [timing, from, to] = ['window', '09:30', '12:00']
  else if (/\bafternoon\b/.test(t)) [timing, from, to] = ['window', '12:00', '17:00']
  else if (/\bevening\b/.test(t)) [timing, from, to] = ['window', '17:00', '21:00']
  if (timing === 'window' && (!from || !to || hmToMinutes(from) > hmToMinutes(to))) [timing, from, to] = ['any', null, null]

  const phoneMatch = text.match(/(?:\+?971|00971|0)?\s?5\d[\s-]?\d{3}[\s-]?\d{4}/)
  const phone = phoneMatch ? normalizePhone(phoneMatch[0]) : ''
  const vehicleMatch = text.match(/\b(19[89]\d|20[0-3]\d)\s+([A-Za-z][\w-]+)(?:\s+([A-Za-z0-9][\w-]+))?/)
  const name = text.match(/\b(?:my name is|i am|i'm|this is)\s+([A-Z][a-z]+(?:\s[A-Z][a-z]+)?)/)
  const sourceKey = /\btik ?tok\b/.test(t) ? 'tiktok_ads' : /\b(instagram|insta|facebook|meta)\b/.test(t) ? 'meta_ads' : /\bgoogle\b/.test(t) ? 'google_ads' : /\b(friend|referr|recommended)\b/.test(t) ? 'referral' : null
  const missing: string[] = []
  if (!key) missing.push('Exact location / Google Maps pin')
  if (!vehicleMatch) missing.push('Car make, model and year')
  if (!day) missing.push('Which day suits them')

  return {
    location: key ? areaName(key) : null,
    areaKnown: Boolean(key),
    area: key ? areaName(key) : null,
    jobType: /\bsuper\s*car\b/.test(t) ? 'supercar' : /\bpremium\b/.test(t) ? 'premium' : /\bstandard\b|\bbasic\b/.test(t) ? 'standard' : /\balpha\b/.test(t) ? 'alpha' : /cash\s*(?:&|and|n)\s*cars/.test(t) ? 'cashandcars' : null,
    day,
    timing,
    time,
    from,
    to,
    vehicle: vehicleMatch ? vehicleMatch[0].trim() : null,
    customerName: name ? name[1] : null,
    phone: phone ? formatPhone(phone) : null,
    sourceKey,
    atDealer: /\b(dealer|dealership|showroom|motors)\b/.test(t),
    language: /[؀-ۿ]/.test(text) ? 'ar' : 'en',
    notes: [],
    missing: missing.slice(0, 3),
  }
}

/** The form values the engine is asked with (defaults filled in). */
export function checkInputOf(d: InquiryDraft, today = dubaiToday()) {
  const address = d.location ?? d.area ?? ''
  return {
    date: d.timing === 'asap' ? today : (d.day ?? today),
    address,
    emirate: REGION_EMIRATE[regionOf(address || 'Dubai')],
    jobType: d.jobType ?? 'premium',
    timing: d.timing,
    time: d.time ?? undefined,
    from: d.from ?? undefined,
    to: d.to ?? undefined,
  } as const
}

// ── 2. Advising on the engine's answer ───────────────────────────────────────

/** The engine's feasible times, best first, deduped — the ONLY times the reply may offer. */
export function optionsOf(result: AvailabilityView, today = dubaiToday()): InquiryOption[] {
  const seen = new Set<string>()
  const out: InquiryOption[] = []
  const add = (o: { date: string; slot: string; inspector: string; soft: { movesTo: string | null }[] } | null | undefined) => {
    if (!o) return
    const k = `${o.date} ${o.slot}`
    if (seen.has(k)) return
    seen.add(k)
    out.push({ id: out.length, date: o.date, slot: o.slot, label: `${dayLabel(o.date, today)} · ${formatMinutes(hmToMinutes(o.slot))}`, inspector: o.inspector, affectsSoftHold: o.soft.length > 0 })
  }
  add(result.recommended)
  add(result.betterFit?.option)
  add(result.laterChoice?.option)
  for (const a of result.alternatives) add(a)
  return out.slice(0, 6)
}

const ADVISE_SYSTEM = `You are the booking coordinator's assistant at Crescent Car Check (mobile pre-purchase car inspections, UAE). A scheduling engine has ALREADY decided which times are possible — you must never offer any other time and never promise a time is reserved (nothing is held until payment — if two customers want the same time, whoever pays first gets it).

Decide which ONE of the feasible options to offer first, given what the customer asked for: closest to their requested time/window, respects the seller/dealer constraints in their message, and prefer options where no other customer is already waiting to pay for that time when they're otherwise equal. Explain briefly, flag real risks (unknown location, long-distance fee, missing car details, dealer timing, tight same-day timing), and draft the WhatsApp reply.

Reply rules: friendly and short (max 5 lines), in the customer's language (English, or Arabic if language is "ar"), greet them by first name if known, offer the picked time first and at most two other listed times, state the package and price, ask them to confirm so we can send the payment link. NEVER name our inspectors. NEVER invent prices, times, discounts or guarantees.

Return ONLY a JSON object: {"pick": number|null (option id), "headline": string (max 110 chars, for the coordinator), "reasons": string[] (max 3, short), "flags": string[] (max 3, short), "reply": string}
"headline", "reasons" and "flags" are for our team: ALWAYS write them in English. Only "reply" follows the customer's language.`

/** Which engine-cleared time to offer, why, risks, and the customer reply (AI, else template). Never throws. */
export async function adviseInquiry(message: string, draft: InquiryDraft, result: AvailabilityView, inspectorNames: string[]): Promise<InquiryAdvice> {
  const today = dubaiToday()
  const options = optionsOf(result, today)
  const fallback = rulesAdvice(draft, result, options)
  if (!options.length) return fallback
  const job = draft.jobType ?? 'premium'
  const emirate = checkInputOf(draft, today).emirate
  const price = JOB_PRICE[job] + (isLongDistance(emirate) ? TRAVEL_FEE_AED : 0)
  const brief = {
    customerMessage: String(message ?? '').slice(0, MAX_MESSAGE),
    understood: draft,
    package: { name: JOB_NAME[job], priceAed: price, longDistanceFeeIncluded: isLongDistance(emirate) },
    requested: result.requested ? { available: result.requested.available, why: result.requested.whyNot.slice(0, 3) } : null,
    engineNote: result.note,
    options: options.map((o) => ({ id: o.id, when: o.label, affectsAnotherCustomersSoftHold: o.affectsSoftHold })),
  }
  const ai = await groqJson(ADVISE_SYSTEM, JSON.stringify(brief), 1100)
  if (!ai) return fallback
  const pick = typeof ai.pick === 'number' && options.some((o) => o.id === ai.pick) ? ai.pick : (options[0]?.id ?? null)
  const reply = typeof ai.reply === 'string' ? sanitizeModelText(stripReasoning(ai.reply)).trim().slice(0, 900) : ''
  return {
    pick,
    headline: str(ai.headline, 140) ?? fallback.headline,
    reasons: strList(ai.reasons, 3),
    flags: strList(ai.flags, 3),
    reply: replyIsSafe(reply, options, inspectorNames) ? reply : fallback.reply,
    by: 'ai',
  }
}

/**
 * The reply may only mention times the engine cleared and must not name an
 * inspector. Any clock time in the text has to match one of the options.
 */
export function replyIsSafe(reply: string, options: InquiryOption[], inspectorNames: string[]): boolean {
  if (!reply || reply.length < 20) return false
  const allowed = new Set(options.map((o) => hmToMinutes(o.slot)))
  const lower = reply.toLowerCase()
  for (const m of lower.matchAll(/\b(\d{1,2})(?:[:.](\d{2}))?\s*(am|pm|ص|م)\b/g)) {
    let h = Number(m[1]) % 12
    if (m[3] === 'pm' || m[3] === 'م') h += 12
    if (!allowed.has(h * 60 + Number(m[2] ?? 0))) return false
  }
  for (const m of lower.matchAll(/\b([01]?\d|2[0-3]):([0-5]\d)\b/g)) {
    if (!allowed.has(Number(m[1]) * 60 + Number(m[2]))) {
      // "4:30" without am/pm: accept if either half of the day was offered.
      if (!allowed.has((Number(m[1]) + 12) * 60 + Number(m[2]))) return false
    }
  }
  return !inspectorNames.some((n) => {
    const first = n.trim().split(/\s+/)[0]?.toLowerCase()
    return first && first.length > 2 && new RegExp(`\\b${first.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\b`).test(lower)
  })
}

/** The built-in advice: the engine's own pick and a plain template reply. */
export function rulesAdvice(draft: InquiryDraft, result: AvailabilityView, options = optionsOf(result)): InquiryAdvice {
  const first = options[0] ?? null
  const job = draft.jobType ?? 'premium'
  const emirate = checkInputOf(draft).emirate
  const long = isLongDistance(emirate)
  const price = JOB_PRICE[job] + (long ? TRAVEL_FEE_AED : 0)
  const name = draft.customerName ? draft.customerName.split(' ')[0] : null
  const flags: string[] = []
  if (!draft.areaKnown) flags.push('Location not recognised — travel is a guess until you get the pin')
  if (long) flags.push(`Outside Dubai/Sharjah — AED ${TRAVEL_FEE_AED} travel fee included`)
  if (!draft.vehicle) flags.push('Car details not given yet')
  if (draft.atDealer) flags.push('At a dealership — the time can usually flex a little')
  const where = draft.location ? ` in ${draft.location}` : ''
  const car = draft.vehicle ? `your ${draft.vehicle}` : 'the car'
  let reply: string
  if (!first) {
    reply = draft.language === 'ar'
      ? `مرحباً${name ? ` ${name}` : ''}، شكراً لتواصلك مع Crescent Car Check. للأسف لا يوجد موعد متاح في الوقت المطلوب. هل يناسبك يوم آخر؟`
      : `Hi${name ? ` ${name}` : ''}, thanks for contacting Crescent Car Check. Unfortunately we're fully booked at that time — would another day work for you?`
  } else {
    const others = options.slice(1, 3).map((o) => o.label)
    reply =
      draft.language === 'ar'
        ? `مرحباً${name ? ` ${name}` : ''}، شكراً لتواصلك مع Crescent Car Check. يمكننا فحص ${car}${where} يوم ${first.label}${others.length ? ` (أو ${others.join(' / ')})` : ''}. فحص ${JOB_NAME[job]} بسعر ${price} درهم. هل نؤكد ونرسل لك رابط الدفع؟`
        : `Hi${name ? ` ${name}` : ''}, thanks for contacting Crescent Car Check. We can inspect ${car}${where} on ${first.label}${others.length ? ` (or ${others.join(' / ')})` : ''}. The ${JOB_NAME[job]} inspection is AED ${price}. Shall I send the payment link? The time is confirmed once payment goes through.`
  }
  return {
    pick: first?.id ?? null,
    headline: first ? `Offer ${first.label}${result.requested && !result.requested.available ? ' — their exact time isn’t possible' : ''}` : result.note || 'Nothing feasible — ask for another day',
    reasons: first ? [result.recommended ? 'The engine’s best fit for travel, load and fairness' : 'Closest feasible time to what they asked'] : [],
    flags: flags.slice(0, 3),
    reply,
    by: 'rules',
  }
}
