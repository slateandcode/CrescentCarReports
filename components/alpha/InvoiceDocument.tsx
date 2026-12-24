/* eslint-disable @next/next/no-img-element -- a printed sheet: the logo must be a plain image, ready before the print dialog. */

/** One line of an invoice or receipt: one inspection. */
export interface InvoiceDocLine {
  /** YYYY-MM-DD, or null when the report has no date. */
  date: string | null
  ref: string
  car: string
  /** Second line under the car ("Plate … · VIN …"). */
  sub?: string
  loc: string
  price: number
}

/** What the sheet prints. A receipt has a payment method; an invoice has terms, a due date and bank details. */
export interface InvoiceDoc {
  number: string
  kind?: 'invoice' | 'receipt'
  /** YYYY-MM-DD: the invoice date, or the day the receipt says it was paid. */
  issued: string
  customer: string
  contact?: string[]
  description?: string
  periodLabel?: string
  method?: string
  lines: InvoiceDocLine[]
  /** B2B invoices end with the summary of our terms on its own page. */
  terms?: boolean
}

export const PAYMENT_TERM_DAYS = 14

const BANK = {
  holder: 'CRESCENT CAR CARE FZE',
  iban: 'AE270860000009071764146',
  bic: 'WIOBAEADXXX',
  address: 'Etihad Airways Centre 5th Floor, Abu Dhabi, UAE',
}

/**
 * Last page of every B2B invoice. The points match the Legal Disclaimer page of
 * the inspection report (components/report-document): change one, change the other.
 */
const TERMS: { title: string; text: string }[] = [
  { title: 'Scope of Inspection', text: 'Each report records the condition of the vehicle as observed at the date, time and place of inspection, within the package selected. The inspection is non-invasive. Accessible covers may be removed where safe and permitted, but mechanical components are not dismantled and sealed parts are not opened.' },
  { title: 'No Guarantee', text: 'Our reports are a professional opinion. They are not a warranty, guarantee, valuation or certification, nor confirmation that the vehicle is free from faults. A pass means that no issue was found at the time of inspection. Hidden, intermittent or inaccessible defects may not be identified.' },
  { title: 'Not an Official Test', text: 'Ours is a private inspection, not an RTA, registration, insurance or roadworthiness test.' },
  { title: 'Accident History', text: 'Accident history is based on UAE Ministry of Interior records, free publicly available information and our physical assessment of the vehicle. These records contain only accidents that were reported. Accidents that were not reported, or were repaired privately, may not appear. For imported vehicles, records from outside the UAE or before UAE registration may be incomplete or unavailable. No record found does not mean that the vehicle has never been in an accident.' },
  { title: 'Odometer and Mileage', text: 'The odometer tampering assessment compares the displayed mileage with the OBD scan data, the condition of the vehicle and the service information available. We can identify tampering where it leaves a trace, such as a mismatch between the mileage stored in different electronic modules, and any mismatch found is noted in the report. Extremely advanced manipulation can sometimes leave no trace and may be impossible to detect. A pass is our professional opinion based on our own assessment. It does not verify or guarantee actual mileage.' },
  { title: 'Third-Party Reports', text: 'Separately paid reports, such as international CARFAX or similar, are not part of our service. They rely on records supplied by others, such as garages, insurers and authorities, so they may contain errors or missing entries, and may hold records we cannot access. A difference alone does not mean our inspection was incorrect.' },
  { title: 'Equipment and Diagnostics', text: 'Our findings are based on the readings of the brands of equipment we use, such as paint thickness gauges and OBD scanners. Equipment from other manufacturers may show slightly different results, and we are not liable for variations between brands or models of tools. The OBD scan covers the systems our scanner can access and the faults stored at the time.' },
  { title: 'Luxury Cars, Supercars and Hypercars', text: 'Cars of this calibre often restrict full OBD scanning to dealership-level scanners. These are the manufacturer’s own diagnostic tools, generally supplied only to its authorised dealers. Each brand needs its own tool, which can cost over USD 20,000, so they are not part of our service. What our scanner can read varies by make, model and year. On many of these cars we can still run an EOBD scan, which covers the essentials: engine, transmission and emissions-related fault codes. We cannot guarantee that every car will be compatible. Any system not scanned is noted in the report.' },
  { title: 'Changes After Inspection', text: 'We are not responsible for any change in the vehicle’s condition after the inspection, including before handover, or for its condition or performance after purchase.' },
  { title: 'Buyer and Seller', text: 'The decision to buy, reject or negotiate rests solely with you. We act for you, not the seller, and are not a party to any sale or any dispute between them.' },
  { title: 'Photographs', text: 'Photographs are supporting evidence only and may not show every issue or every item inspected.' },
  { title: 'Limitation of Liability', text: 'To the fullest extent permitted by law, our total liability for an inspection is limited to the fee paid for that inspection. We are not liable for indirect or consequential loss, including repair costs, loss of profit or loss of resale value, or for matters that could not reasonably have been identified at the time of inspection.' },
  { title: 'Reliance', text: 'Our reports are prepared solely for you, and no other person may rely on them.' },
]

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']

/** "7 Jan 2027", spelled by hand (ICU prints "Sept"). */
const day = (iso: string) => {
  const [y, m, d] = iso.split('-').map(Number)
  return `${d} ${MONTHS[m - 1]} ${y}`
}

/** The invoice date plus the 14-day payment term, as YYYY-MM-DD. */
export function dueDate(issued: string, days = PAYMENT_TERM_DAYS): string {
  const d = new Date(`${issued}T12:00:00Z`)
  d.setUTCDate(d.getUTCDate() + days)
  return d.toISOString().slice(0, 10)
}

const money = (v: number) => v.toLocaleString('en-AE', { minimumFractionDigits: 2, maximumFractionDigits: 2 })

const LABEL = 'text-[9.5px] font-semibold uppercase tracking-[0.14em] text-[#6b6b6b]'

function SheetFooter({ number, className }: { number: string; className: string }) {
  return (
    <footer className={`${className} flex items-center justify-between border-t border-[#dcdcd8] pt-3 text-[10px] text-[#6b6b6b]`}>
      <span>Crescent Car Care FZE · Crescent Car Check</span>
      <span className="tabular-nums">{number}</span>
    </footer>
  )
}

/**
 * The printed A4 sheet shared by B2B invoices and customer receipts (client
 * templates, 23 Dec 2026): plain black and white, always light — it is paper.
 */
export function InvoiceDocument({ doc }: { doc: InvoiceDoc }) {
  const total = doc.lines.reduce((a, l) => a + l.price, 0)
  const due = dueDate(doc.issued)
  const receipt = doc.kind === 'receipt'
  return (
    <article id="invoice-print" className="mx-auto w-[210mm] max-w-none bg-white p-14 text-[12px] leading-[1.5] text-[#1a1a1a] print:w-auto print:p-0">
      <header className="flex flex-wrap items-start justify-between gap-6">
        <img src="/logo-invoice.png" alt="Crescent Car Check" className="h-[58px] w-auto" />
        <div className="text-right text-[11px] leading-[1.55] text-[#4a4a4a]">
          <p className="text-[12px] font-semibold text-[#1a1a1a]">Crescent Car Care FZE</p>
          <p>United Arab Emirates</p>
        </div>
      </header>
      <div className="mt-6 h-px w-full bg-[#1a1a1a]" />
      <h1 className="mt-7 text-[26px] font-semibold uppercase tracking-[0.18em]">{receipt ? 'Receipt' : 'Invoice'}</h1>

      <section className="mt-6 grid grid-cols-[1.3fr_1fr] gap-6">
        <div>
          <p className={LABEL}>Billed to</p>
          <p className="mt-1.5 text-[14px] font-semibold">{doc.customer}</p>
          {doc.contact?.map((c) => (
            <p key={c} className="text-[#4a4a4a]">
              {c}
            </p>
          ))}
          <p className="mt-1 text-[#4a4a4a]">{doc.description ?? 'Vehicle inspection services'}</p>
          {doc.periodLabel && <p className="text-[#4a4a4a]">{doc.periodLabel}</p>}
        </div>
        <dl className="grid grid-cols-[auto_1fr] gap-x-6 gap-y-1">
          <dt className="text-[#6b6b6b]">{receipt ? 'Receipt number' : 'Invoice number'}</dt>
          <dd className="text-right font-semibold tabular-nums">{doc.number}</dd>
          <dt className="text-[#6b6b6b]">{receipt ? 'Date paid' : 'Invoice date'}</dt>
          <dd className="text-right tabular-nums">{day(doc.issued)}</dd>
          {receipt ? (
            <>
              <dt className="text-[#6b6b6b]">Payment method</dt>
              <dd className="text-right">{doc.method}</dd>
            </>
          ) : (
            <>
              <dt className="text-[#6b6b6b]">Payment terms</dt>
              <dd className="text-right">{PAYMENT_TERM_DAYS} calendar days</dd>
              <dt className="text-[#6b6b6b]">Due date</dt>
              <dd className="text-right font-semibold tabular-nums">{day(due)}</dd>
            </>
          )}
          <dt className="text-[#6b6b6b]">Currency</dt>
          <dd className="text-right">AED</dd>
        </dl>
      </section>

      <table className="mt-8 w-full border-collapse text-[11.5px]">
        <thead>
          <tr className="border-y border-[#1a1a1a] bg-[#f3f3f1] text-left text-[9.5px] font-semibold uppercase tracking-[0.12em] text-[#4a4a4a]">
            <th className="w-8 px-2 py-2">#</th>
            <th className="py-2 pr-2">Date</th>
            <th className="py-2 pr-5">Report no.</th>
            <th className="py-2 pr-2">Vehicle</th>
            <th className="py-2 pr-2">Location</th>
            <th className="py-2 pr-2 text-right">Amount (AED)</th>
          </tr>
        </thead>
        <tbody>
          {doc.lines.map((l, i) => (
            <tr key={l.ref} className="break-inside-avoid border-b border-[#dcdcd8]">
              <td className="px-2 py-2 tabular-nums text-[#6b6b6b]">{i + 1}</td>
              <td className="whitespace-nowrap py-2 pr-2 tabular-nums">{l.date ? day(l.date) : '–'}</td>
              <td className="whitespace-nowrap py-2 pr-5 tabular-nums">{l.ref}</td>
              <td className="py-2 pr-2">
                {l.car}
                {l.sub && <span className="block text-[10.5px] text-[#6b6b6b]">{l.sub}</span>}
              </td>
              <td className="py-2 pr-2">{l.loc}</td>
              <td className="whitespace-nowrap py-2 pr-2 text-right tabular-nums">{money(l.price)}</td>
            </tr>
          ))}
        </tbody>
      </table>
      <div className="mt-1 flex break-inside-avoid justify-end">
        <dl className="w-full max-w-[280px] text-[12px]">
          <div className="flex justify-between border-b border-[#dcdcd8] px-2 py-2">
            <dt className="text-[#4a4a4a]">Inspections</dt>
            <dd className="tabular-nums">{doc.lines.length}</dd>
          </div>
          <div className="flex items-baseline justify-between border-b-2 border-[#1a1a1a] px-2 py-2.5">
            <dt className="text-[11px] font-semibold uppercase tracking-[0.12em]">{receipt ? 'Total paid' : 'Total due'}</dt>
            <dd className="text-[16px] font-bold tabular-nums">AED {money(total)}</dd>
          </div>
        </dl>
      </div>

      {receipt ? (
        <section className="mt-9 break-inside-avoid border-t border-[#dcdcd8] pt-5">
          <p className={LABEL}>Payment received</p>
          <p className="mt-1.5">
            Received in full on {day(doc.issued)} by {doc.method?.toLowerCase()}. Thank you.
          </p>
          <p className="mt-1.5 text-[#4a4a4a]">This receipt confirms payment. No further payment is due.</p>
        </section>
      ) : (
        <section className="mt-9 grid break-inside-avoid grid-cols-2 gap-8 border-t border-[#dcdcd8] pt-5">
          <div>
            <p className={LABEL}>Payment terms</p>
            <p className="mt-1.5">
              Payment is due within {PAYMENT_TERM_DAYS} calendar days of the invoice date, by {day(due)}.
            </p>
            <p className="mt-1.5 text-[#4a4a4a]">Please quote {doc.number} with your transfer.</p>
          </div>
          <div>
            <p className={LABEL}>Bank transfer details</p>
            <dl className="mt-1.5 grid grid-cols-[96px_1fr] gap-y-0.5">
              <dt className="text-[#6b6b6b]">Account holder</dt>
              <dd className="font-semibold">{BANK.holder}</dd>
              <dt className="text-[#6b6b6b]">IBAN</dt>
              <dd className="font-semibold tabular-nums">{BANK.iban}</dd>
              <dt className="text-[#6b6b6b]">BIC / SWIFT</dt>
              <dd className="font-semibold">{BANK.bic}</dd>
              <dt className="text-[#6b6b6b]">Bank address</dt>
              <dd>{BANK.address}</dd>
            </dl>
          </div>
        </section>
      )}
      <SheetFooter number={doc.number} className="mt-12 break-inside-avoid" />

      {!receipt && doc.terms && (
        <section className="mt-16 border-t-[10px] border-[#e4e4e0] pt-12 print:mt-0 print:break-before-page print:border-0 print:pt-0">
          <h2 className="text-[20px] font-semibold uppercase tracking-[0.16em]">Summary of our terms</h2>
          <div className="mt-4 h-px w-full bg-[#1a1a1a]" />
          <ol className="mt-5 space-y-2 text-[12px]">
            {TERMS.map((t, i) => (
              <li key={t.title} className="flex break-inside-avoid gap-3">
                <span className="w-5 shrink-0 font-semibold tabular-nums">{String(i + 1).padStart(2, '0')}</span>
                <span>
                  <span className="font-semibold">{t.title}. </span>
                  {t.text}
                </span>
              </li>
            ))}
          </ol>
          <p className="mt-6 border-t border-[#dcdcd8] pt-4">
            By booking and paying for our service, you agree to our Terms and Conditions, which are available at any time at{' '}
            <a href="https://crescentcarcheck.com/terms" className="font-semibold underline">
              crescentcarcheck.com/terms
            </a>
            . They apply to all our inspections. This page is a summary of the key points in those terms.
          </p>
          <SheetFooter number={doc.number} className="mt-6" />
        </section>
      )}
    </article>
  )
}
