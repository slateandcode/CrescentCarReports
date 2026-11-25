import { Banknote, Car, CheckCircle2, MapPin, MessageCircle, Navigation, Phone, StickyNote } from 'lucide-react'
import { hmToMinutes } from '@/lib/booking-types'
import type { MyJob } from '@/lib/my-day'
import { cn } from '@/lib/utils'
import { StartJobButton } from './StartJobButton'
import { BalanceActions } from './BalanceActions'
import { OnMyWay } from './OnMyWay'

const aed = (n: number) => `AED ${n.toLocaleString('en-AE')}`

/** "Thu 8 Oct" for a yyyy-MM-dd day (no timezone drift). */
export function dayLabel(day: string, opts: Intl.DateTimeFormatOptions = { weekday: 'short', day: 'numeric', month: 'short' }) {
  return new Date(`${day}T12:00:00Z`).toLocaleDateString('en-GB', { ...opts, timeZone: 'UTC' })
}

/** "in 1h 20m" / "now" / "late" (well past its time, report not started) for a job today; null otherwise. */
export function startsIn(job: MyJob, today: string, nowMinutes: number): string | null {
  if (job.date !== today) return null
  const diff = hmToMinutes(job.slot) - nowMinutes
  if (diff <= 0) return diff > -90 ? 'now' : job.reportId ? null : 'late'
  const h = Math.floor(diff / 60)
  const m = diff % 60
  return `in ${h ? `${h}h ` : ''}${m}m`.trim()
}

/** The words for `startsIn` ("Starts in 1h 20m" / "Now" / "Report not started"). */
export const whenText = (when: string) => (when === 'now' ? 'Now' : when === 'late' ? 'Report not started' : `Starts ${when}`)

// A linked report decides (a reopened report is back to work even if the booking says Completed).
export const isDone = (j: MyJob) => (j.reportId ? j.reportStatus === 'completed' : j.status === 'report_sent')

/** "On my way" is for today's confirmed jobs still to do (holds never reach these lists). */
const canSayOnMyWay = (j: MyJob, today: string) => j.date === today && !isDone(j)
const firstNameOf = (name: string) => name.trim().split(/\s+/)[0] || name

const TAG = 'inline-flex items-center gap-1 rounded-tag px-2 py-0.5 text-[12px] font-semibold'

/** Package, money and report state — each tag is coloured by what it means. */
function Chips({ job, hideCash = false, className }: { job: MyJob; hideCash?: boolean; className?: string }) {
  return (
    <div className={cn('flex flex-wrap items-center gap-1.5', className)}>
      <span className={cn(TAG, job.alpha ? 'bg-chart-2/15 text-text-primary' : 'bg-subtle text-text-secondary')}>
        {job.alpha ? `${job.b2bName ?? 'B2B'} · ${job.packageName}` : job.packageName}
      </span>
      {job.cashDue != null && !hideCash && (
        <span className={cn(TAG, 'bg-attention-muted text-attention')}>
          <Banknote size={12} /> Cash {aed(job.cashDue)}
        </span>
      )}
      {job.cashCollected && <span className={cn(TAG, 'bg-pass-muted text-pass')}>Cash collected</span>}
      {/* v449: the deposit is shown with what's left, then "paid in full" once the balance is in. */}
      {job.deposit &&
        (job.deposit.inFull ? (
          <span className={cn(TAG, 'bg-pass-muted text-pass')}>Deposit · paid in full</span>
        ) : (
          <span className={cn(TAG, 'bg-chart-1/10 text-chart-1')}>Deposit paid · {aed(job.deposit.paid)}</span>
        ))}
      {job.balanceDue != null && (
        <span className={cn(TAG, 'bg-attention-muted text-attention')}>
          <Banknote size={12} /> Balance {aed(job.balanceDue)}
        </span>
      )}
      {isDone(job) ? (
        <span className={cn(TAG, 'bg-pass-muted text-pass')}>
          <CheckCircle2 size={12} /> Report done
        </span>
      ) : (
        job.reportStatus === 'draft' && <span className={cn(TAG, 'bg-accent-muted text-accent')}>Report started</span>
      )}
    </div>
  )
}

/** A 44px round icon button (Call / WhatsApp / Maps): a thumb-sized target on a phone. */
const ROUND =
  'flex h-11 w-11 shrink-0 items-center justify-center rounded-full border border-border bg-card text-text-secondary transition-colors hover:bg-subtle hover:text-text-primary'

/** One number with its Call / WhatsApp, or "Not provided". */
function NumberRow({ label, shown, dial, who }: { label: string; shown: string | null; dial: string | null; who: string }) {
  return (
    <div className="flex min-h-[44px] min-w-0 items-center gap-2">
      <div className="min-w-0 flex-1 leading-tight">
        <p className="text-[12px] font-medium text-text-secondary">{label}</p>
        <p className={cn('truncate text-[14px] tabular-nums', shown ? 'font-medium text-text-primary' : 'text-text-muted')}>{shown ?? 'Not provided'}</p>
      </div>
      {dial && (
        <>
          <a href={`tel:+${dial}`} className={ROUND} aria-label={`Call ${who}`}>
            <Phone size={16} />
          </a>
          <a href={`https://wa.me/${dial}`} target="_blank" rel="noreferrer" className={ROUND} aria-label={`WhatsApp ${who}`}>
            <MessageCircle size={16} />
          </a>
        </>
      )}
    </div>
  )
}

/**
 * The buyer's and the seller's numbers as text, each with Call / WhatsApp —
 * "Not provided" when missing (mockup v303 contact grid). The seller's number
 * arrives after payment (v306).
 */
export function ContactNumbers({
  buyer,
  seller,
  customer,
  className,
}: {
  buyer: { shown: string | null; dial: string | null }
  seller: { shown: string | null; dial: string | null }
  customer: string
  className?: string
}) {
  return (
    <div className={cn('grid grid-cols-1 gap-x-6 gap-y-1.5 sm:grid-cols-2', className)}>
      <NumberRow label="Buyer" shown={buyer.shown} dial={buyer.dial} who={customer} />
      <NumberRow label="Seller" shown={seller.shown} dial={seller.dial} who="the seller" />
    </div>
  )
}

/** Directions to the job (the exact pin when the customer shared one). */
export function MapsLink({ href, compact = false, className }: { href: string; compact?: boolean; className?: string }) {
  return (
    <a href={href} target="_blank" rel="noreferrer" className={cn(compact ? ROUND : 'btn-secondary px-4', className)} aria-label="Open in Google Maps">
      <Navigation size={16} />
      {!compact && 'Open in Google Maps'}
    </a>
  )
}

const numbersOf = (job: MyJob) => ({
  buyer: { shown: job.phoneLabel, dial: job.phone },
  seller: { shown: job.sellerPhoneLabel, dial: job.sellerPhone },
})

/**
 * The next job, big: when (the largest thing on the page), what and where,
 * who to call, then the cash to collect sitting right on top of Start report —
 * the button the cash gate guards.
 */
export function NextJobCard({ job, today, nowMinutes, holder, handover }: { job: MyJob; today: string; nowMinutes: number; holder: string; handover?: string }) {
  const when = startsIn(job, today, nowMinutes)
  return (
    <section aria-label="Next job" className="overflow-hidden rounded-card-lg border border-accent/40 bg-card">
      <div className="px-5 pb-5 pt-4 sm:px-6 sm:pt-5">
        <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
          <span className="text-[13px] font-semibold text-text-primary">Next job</span>
          {job.date !== today && (
            <span className="text-[13px] text-text-secondary">· {dayLabel(job.date, { weekday: 'long', day: 'numeric', month: 'short' })}</span>
          )}
          {when && (
            <span
              className={cn(
                'rounded-full px-2 py-0.5 text-[12px] font-semibold tabular-nums',
                when === 'late' ? 'bg-fail-muted text-fail' : 'bg-accent-muted text-accent',
              )}
            >
              {whenText(when)}
            </span>
          )}
          <span className="ml-auto text-[12px] tabular-nums text-text-muted">{job.id}</span>
        </div>

        {/* Desktop: the job on the left, who to call on the right (the card is wide; a phone stacks them). */}
        <div className="lg:grid lg:grid-cols-[minmax(0,1fr)_minmax(0,340px)] lg:gap-10">
          <div className="min-w-0">
            <p className="mt-2 text-[40px] font-semibold leading-none tracking-tight tabular-nums text-text-primary sm:text-[46px]">{job.time}</p>
            <p className="mt-3 text-lg font-semibold leading-snug text-text-primary">{job.car}</p>
            <p className="text-[14px] text-text-secondary">{job.customer}</p>

            <div className="mt-3 space-y-1.5">
              <p className="flex items-start gap-2 text-[15px] font-medium leading-snug text-text-primary">
                <MapPin size={16} className="mt-0.5 shrink-0 text-text-secondary" />
                <span className="min-w-0">{job.address}</span>
              </p>
              {job.getThere && (
                <p className="flex items-start gap-2 text-[13px] text-text-secondary">
                  <Car size={15} className="mt-0.5 shrink-0" />
                  <span className="min-w-0">{job.getThere}</span>
                </p>
              )}
              {job.notes && (
                <p className="flex items-start gap-2 text-[13px] text-text-secondary">
                  <StickyNote size={15} className="mt-0.5 shrink-0" />
                  <span className="min-w-0">{job.notes}</span>
                </p>
              )}
            </div>
            <Chips job={job} hideCash className="mt-3" />
          </div>

          <ContactNumbers
            {...numbersOf(job)}
            customer={job.customer}
            className="mt-4 max-w-2xl border-t border-border pt-3 lg:mt-2 lg:grid-cols-1 lg:self-start lg:border-l lg:border-t-0 lg:pl-8 lg:pt-0"
          />
        </div>

        {job.balanceDue != null && (
          <div className="mt-4">
            <BalanceActions bookingId={job.id} balance={job.balanceDue} deposit={job.deposit?.paid ?? null} payLink={job.payLink} early={job.date > today} />
          </div>
        )}
      </div>

      <div className="space-y-3 border-t border-border px-5 py-4 sm:px-6">
        {job.cashDue != null && (
          <div className="flex items-center justify-between gap-4 rounded-input border border-attention/30 bg-attention-muted px-3.5 py-2.5">
            <div className="min-w-0 leading-tight">
              <p className="text-[13px] font-semibold text-attention">Cash to collect</p>
              <p className="mt-0.5 text-[12px] text-text-secondary">Collect before starting the report</p>
            </div>
            <p className="shrink-0 text-[22px] font-bold tabular-nums text-text-primary">{aed(job.cashDue)}</p>
          </div>
        )}
        <div className="flex flex-col gap-2 sm:flex-row sm:flex-wrap sm:items-start">
          <StartJobButton job={job} today={today} holder={holder} handover={handover} size="lg" />
          <MapsLink href={job.mapsUrl} className="w-full sm:w-auto" />
          {/* Secondary next to the gold Start report; its sheet opens on a row of its own. */}
          {canSayOnMyWay(job, today) && <OnMyWay job={job} inspector={firstNameOf(holder)} className="w-full sm:w-auto" />}
        </div>
      </div>
    </section>
  )
}

/**
 * One job in a day list — quieter than the next job's card: the Start button
 * is secondary unless this row IS the next job (`next` = its "starts in" text,
 * or "" when it has none). `handover` is the cash gate's handover schedule line.
 * `onMyWay` offers the "On my way" WhatsApp on it when it's today's and not done.
 */
export function JobRow({
  job,
  today,
  holder,
  handover,
  next = null,
  onMyWay = false,
}: {
  job: MyJob
  today: string
  holder: string
  handover?: string
  next?: string | null
  onMyWay?: boolean
}) {
  const done = isDone(job)
  const isNext = next !== null
  return (
    <li className={cn('relative flex flex-col gap-3 px-4 py-4 sm:flex-row sm:gap-5 sm:px-5', done && 'opacity-80')}>
      {isNext && <span aria-hidden className="absolute inset-y-0 left-0 w-[3px] bg-accent" />}
      <div className="flex flex-wrap items-baseline gap-x-2.5 gap-y-0.5 sm:w-[96px] sm:shrink-0 sm:flex-col sm:gap-0.5">
        <p className="text-[16px] font-semibold tabular-nums text-text-primary">{job.time}</p>
        <p className="text-[12px] tabular-nums text-text-muted">{job.id}</p>
        {isNext && <p className="text-[12px] font-semibold text-accent sm:mt-1">{next ? `Next · ${whenText(next).replace('Starts ', 'starts ')}` : 'Next job'}</p>}
      </div>
      {/* Desktop: Start report and Maps sit beside the car, so the numbers below get the row's full width. */}
      <div className="grid min-w-0 flex-1 gap-2.5 sm:grid-cols-[minmax(0,1fr)_auto] sm:gap-x-4">
        <div className="min-w-0">
          <p className="truncate text-[15px] font-semibold text-text-primary">{job.car}</p>
          <p className="truncate text-[13px] text-text-secondary">
            {job.customer} · {job.area}
          </p>
          {/* The day's route has the full plan; the row keeps its first step ("Leave Ajman at 9:07 AM"). */}
          {job.getThere && !done && <p className="mt-0.5 text-[12.5px] leading-snug text-text-secondary">{job.getThere.split(' · ')[0]}</p>}
        </div>
        <div className="order-last flex items-start gap-2 sm:order-none">
          <StartJobButton job={job} today={today} holder={holder} handover={handover} quiet={!isNext} />
          <MapsLink href={job.mapsUrl} compact />
        </div>
        <Chips job={job} className="sm:col-span-2" />
        <ContactNumbers {...numbersOf(job)} customer={job.customer} className="max-w-2xl sm:col-span-2" />
        {onMyWay && canSayOnMyWay(job, today) && (
          <div className="flex flex-wrap gap-2 sm:col-span-2">
            <OnMyWay job={job} inspector={firstNameOf(holder)} />
          </div>
        )}
        {/* Any day's deposit job: the link works now; cash follows the cash gate (inspection day only). */}
        {job.balanceDue != null && (
          <div className="sm:col-span-2">
            <BalanceActions bookingId={job.id} balance={job.balanceDue} deposit={job.deposit?.paid ?? null} payLink={job.payLink} early={job.date > today} compact />
          </div>
        )}
      </div>
    </li>
  )
}
