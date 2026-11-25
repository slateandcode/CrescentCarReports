'use client'

import { useId, useState } from 'react'
import { Check, Copy, MessageCircle, Send, X } from 'lucide-react'
import { formatMinutes, hmToMinutes } from '@/lib/booking-types'
import type { MyJob } from '@/lib/my-day'
import { BRAND_NAME, cn } from '@/lib/utils'

type Who = 'buyer' | 'seller'
type Lang = 'en' | 'ar'

/** Without a day plan (e.g. a walk-in): assume a half-hour drive. */
const FALLBACK_DRIVE_MIN = 30
const NUDGES = [5, 10, 15] as const

/** Minutes since midnight in Dubai, read when the sheet opens (the phone's own zone doesn't matter). */
function dubaiNowMin(): number {
  const hm = new Intl.DateTimeFormat('en-GB', { timeZone: 'Asia/Dubai', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).format(new Date())
  return hmToMinutes(hm)
}

const ceil5 = (min: number) => Math.ceil(min / 5) * 5

/** "10:35 صباحاً" — the time as a Gulf customer reads it (Latin digits, as WhatsApp shows them). */
function arTime(min: number): string {
  const h24 = Math.floor(min / 60) % 24
  const h12 = h24 % 12 === 0 ? 12 : h24 % 12
  return `${h12}:${String(min % 60).padStart(2, '0')} ${h24 < 12 ? 'صباحاً' : 'مساءً'}`
}

/**
 * The prefilled arrival: before the planned departure for this job it's the
 * job's start time; once that's passed, now + the planned drive into it,
 * rounded up to the next 5 minutes — never earlier than the start (the
 * inspector waits nearby rather than ask the customer to start early).
 */
function prefill(job: Pick<MyJob, 'slot' | 'leg'>): { eta: number; basis: string } {
  const start = hmToMinutes(job.slot)
  const leg = job.leg ?? { leaveMin: start - FALLBACK_DRIVE_MIN, driveMin: FALLBACK_DRIVE_MIN }
  const now = dubaiNowMin()
  if (now < leg.leaveMin) return { eta: start, basis: `Job starts ${formatMinutes(start)}` }
  const eta = ceil5(now + leg.driveMin)
  return eta > start
    ? { eta, basis: `Now + ${leg.driveMin} min drive${job.leg ? '' : ' (estimate)'}` }
    : { eta: start, basis: `On time for the ${formatMinutes(start)} start` }
}

function message({ lang, who, customer, car, inspector, eta }: { lang: Lang; who: Who; customer: string; car: string; inspector: string; eta: number }) {
  // The seller's name isn't on the booking, and a missing buyer name is stored as "Customer".
  const first = who === 'buyer' && customer !== 'Customer' ? customer.trim().split(/\s+/)[0] : ''
  const knownCar = car !== 'Vehicle to confirm'
  if (lang === 'ar') {
    return `مرحباً${first ? ` ${first}` : ''}، معك ${inspector} من ${BRAND_NAME}. أنا في الطريق لفحص ${knownCar ? car : 'السيارة'}، وأتوقع الوصول حوالي الساعة ${arTime(eta)}.`
  }
  return `Hi${first ? ` ${first}` : ''}, this is ${inspector} from ${BRAND_NAME}. I'm on my way for the ${knownCar ? `${car} ` : 'car '}inspection and should arrive around ${formatMinutes(eta)}.`
}

/** Two-or-more option toggle (each a 40px target). */
function Segmented<T extends string>({ label, value, options, onChange }: { label: string; value: T; options: { value: T; label: string; lang?: string }[]; onChange: (v: T) => void }) {
  return (
    <div role="radiogroup" aria-label={label} className="flex rounded-input border border-border bg-card p-0.5">
      {options.map((o) => (
        <button
          key={o.value}
          type="button"
          role="radio"
          aria-checked={value === o.value}
          lang={o.lang}
          onClick={() => onChange(o.value)}
          className={cn(
            'min-h-[40px] flex-1 rounded-[8px] px-3 text-[13.5px] font-semibold transition-colors',
            value === o.value ? 'bg-subtle text-text-primary' : 'text-text-secondary hover:text-text-primary',
          )}
        >
          {o.label}
        </button>
      ))}
    </div>
  )
}

/**
 * "On my way" (today's confirmed jobs): a small inline sheet that writes the
 * customer a WhatsApp — who (buyer / seller), when (a prefilled arrival with
 * +5 / +10 / +15), English or Arabic — then opens wa.me with it, or copies it.
 * No server calls: it works on a weak signal. `inspector` = my first name.
 */
export function OnMyWay({ job, inspector, className }: { job: MyJob; inspector: string; className?: string }) {
  const sheetId = useId()
  const [open, setOpen] = useState(false)
  const [who, setWho] = useState<Who>(job.phone ? 'buyer' : 'seller')
  const [lang, setLang] = useState<Lang>('en')
  const [base, setBase] = useState<{ eta: number; basis: string } | null>(null)
  const [nudge, setNudge] = useState(0)
  const [copied, setCopied] = useState(false)

  if (!job.phone && !job.sellerPhone) return null
  const dial = who === 'buyer' ? job.phone : job.sellerPhone
  const shown = who === 'buyer' ? job.phoneLabel : job.sellerPhoneLabel
  const eta = (base?.eta ?? hmToMinutes(job.slot)) + nudge
  const text = message({ lang, who, customer: job.customer, car: job.car, inspector, eta })

  function toggle() {
    if (!open) {
      // Re-read the clock every time it opens: the ETA is about now, not when the page loaded.
      setBase(prefill(job))
      setNudge(0)
      setCopied(false)
    }
    setOpen(!open)
  }

  async function copy() {
    try {
      await navigator.clipboard.writeText(text)
    } catch {
      return // clipboard blocked; the preview can still be selected by hand
    }
    setCopied(true)
    setTimeout(() => setCopied(false), 1800)
  }

  return (
    <>
      <button type="button" onClick={toggle} aria-expanded={open} aria-controls={sheetId} className={cn('btn-secondary whitespace-nowrap px-4', className)}>
        <MessageCircle size={17} className="text-pass" />
        On my way
      </button>
      {open && (
        <div id={sheetId} role="group" aria-label="On my way message" className="w-full basis-full space-y-3.5 rounded-card bg-subtle p-3.5 text-left sm:p-4">
          <div className="flex items-center justify-between gap-3">
            <p className="text-[14px] font-semibold text-text-primary">Tell them you’re on the way</p>
            <button
              type="button"
              onClick={() => setOpen(false)}
              aria-label="Close"
              className="-my-1 -mr-1.5 flex h-10 w-10 shrink-0 items-center justify-center rounded-full text-text-secondary hover:bg-card hover:text-text-primary"
            >
              <X size={17} />
            </button>
          </div>

          {/* Who: the buyer by default; the seller only when their number came in. */}
          {job.phone && job.sellerPhone ? (
            <Segmented
              label="Send to"
              value={who}
              onChange={setWho}
              options={[
                { value: 'buyer', label: 'Buyer' },
                { value: 'seller', label: 'Seller' },
              ]}
            />
          ) : null}
          <p className="-mt-1.5 truncate text-[12.5px] text-text-secondary">
            To the {who} · <span className="tabular-nums text-text-primary">{shown ?? `+${dial}`}</span>
          </p>

          {/* Arrival: the time is the thing to check, so it's the biggest. */}
          <div className="flex flex-wrap items-end justify-between gap-x-3 gap-y-2">
            <div className="min-w-0 leading-none">
              <p className="text-[12px] font-medium text-text-secondary">Arrive around</p>
              <p className="mt-1 text-[32px] font-semibold tabular-nums tracking-tight text-text-primary">{formatMinutes(eta)}</p>
              {base && <p className="mt-1 text-[12px] leading-snug text-text-secondary">{nudge ? `${base.basis} · +${nudge} min` : base.basis}</p>}
            </div>
            <div className="flex gap-1.5" role="group" aria-label="Add time">
              {NUDGES.map((n) => (
                <button
                  key={n}
                  type="button"
                  aria-pressed={nudge === n}
                  onClick={() => setNudge(nudge === n ? 0 : n)}
                  className={cn(
                    'min-h-[40px] min-w-[52px] rounded-full border px-2.5 text-[13px] font-semibold tabular-nums transition-colors',
                    nudge === n ? 'border-accent/50 bg-accent-muted text-accent' : 'border-border bg-card text-text-secondary hover:text-text-primary',
                  )}
                >
                  +{n}
                </button>
              ))}
            </div>
          </div>

          <Segmented
            label="Language"
            value={lang}
            onChange={setLang}
            options={[
              { value: 'en', label: 'English' },
              { value: 'ar', label: 'العربية', lang: 'ar' },
            ]}
          />

          {/* The message exactly as it will be sent. */}
          <p
            dir={lang === 'ar' ? 'rtl' : 'ltr'}
            lang={lang}
            className="whitespace-pre-wrap break-words rounded-input bg-card px-3.5 py-3 text-[13.5px] leading-relaxed text-text-primary"
          >
            {text}
          </p>

          {/* Sized for a 375px phone: both fit on one line inside the card. */}
          <div className="grid grid-cols-[1fr_auto] gap-2">
            <a
              href={dial ? `https://wa.me/${dial}?text=${encodeURIComponent(text)}` : undefined}
              target="_blank"
              rel="noreferrer"
              className="inline-flex min-h-[44px] min-w-0 items-center justify-center gap-2 rounded-input bg-pass px-3 text-center text-[14px] font-semibold text-black transition-opacity hover:opacity-90"
            >
              <Send size={16} className="shrink-0" />
              Send on WhatsApp
            </a>
            <button type="button" onClick={copy} className="btn-secondary px-3 text-[14px]">
              {copied ? <Check size={16} className="text-pass" /> : <Copy size={16} />}
              {copied ? 'Copied' : 'Copy'}
            </button>
          </div>
        </div>
      )}
    </>
  )
}
