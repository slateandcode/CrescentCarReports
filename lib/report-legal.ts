import type { InspectionReport } from './report-types'
import { brandConfig } from './report-brand'

/**
 * The report's legal wording (client brief "Inspection report PDF", 23 Dec 2026,
 * parts 4–6): a note under a passed accident check and a passed odometer check,
 * and the 13-point Legal Disclaimer page.
 *
 * A report keeps the wording it was created under: one created before
 * LEGAL_TEXT_FROM prints the old text, whenever it is opened. The new text points
 * to crescentcarcheck.com/terms, so that page must be live first; set this to the
 * moment the new wording goes live.
 */
export const LEGAL_TEXT_FROM = '2026-12-30T00:00:00+04:00'

type LegalReport = Pick<InspectionReport, 'created_at' | 'hide_branding' | 'report_brand'>

export function hasNewLegalText(report: Pick<InspectionReport, 'created_at'>): boolean {
  const created = Date.parse(report.created_at)
  return Number.isFinite(created) && created >= Date.parse(LEGAL_TEXT_FROM)
}

/** Alpha and Cash & Cars reports have no disclaimer page, so nothing may point to it. */
export function hasDisclaimerPage(report: Pick<InspectionReport, 'hide_branding' | 'report_brand'>): boolean {
  return report.hide_branding || brandConfig(report).disclaimerPage
}

/** The note printed under a check that passed, or null when it has none. */
export function passNote(report: LegalReport, itemId: string): string | null {
  if (!hasNewLegalText(report)) return null
  const see = hasDisclaimerPage(report)
  if (itemId === 'accident-record')
    return `Based on our searches of UAE Ministry of Interior records, free public information and our own physical and visual assessment of the car, we found no signs of an accident. This is our professional opinion and not a guarantee.${see ? ' See Legal Disclaimer, points 04 and 06.' : ''}`
  if (itemId === 'odometer-tampering')
    return `Based on our OBD scan, checks of free public information and our own physical and visual assessment of the car, we found no signs of odometer tampering. This is our professional opinion and not a guarantee.${see ? ' See Legal Disclaimer, point 05.' : ''}`
  return null
}

/** The "Important" box on the accident page when the check is not a pass. */
export function accidentNotice(report: LegalReport): string {
  if (!hasNewLegalText(report))
    return 'no accident record found does not guarantee the car has never been involved in an accident. It only means no accident record was found in the sources checked.'
  return `This result is based on our searches of UAE Ministry of Interior records and free public information. It is our professional opinion and may not show every accident.${hasDisclaimerPage(report) ? ' See Legal Disclaimer, points 04 and 06.' : ''}`
}

/**
 * The Legal Disclaimer page. The B2B invoice's Terms (components/alpha/InvoiceDocument)
 * say the same thing in an invoice's words: change one, change the other.
 */
export const DISCLAIMER_POINTS: { title: string; body: string }[] = [
  { title: 'Scope of Inspection', body: 'This report records the condition of the vehicle as observed at the date, time and place of inspection, within the package selected. The inspection is non-invasive. Accessible covers may be removed where safe and permitted, but mechanical components are not dismantled and sealed parts are not opened.' },
  { title: 'No Guarantee', body: 'This report is a professional opinion. It is not a warranty, guarantee, valuation or certification, nor confirmation that the vehicle is free from faults. A pass means that no issue was found at the time of inspection. Hidden, intermittent or inaccessible defects may not be identified.' },
  { title: 'Not an Official Test', body: 'This is a private inspection, not an RTA, registration, insurance or roadworthiness test.' },
  { title: 'Accident History', body: 'Accident history is based on UAE Ministry of Interior records, free publicly available information and our physical assessment of the vehicle. These records contain only accidents that were reported. Accidents that were not reported, or were repaired privately, may not appear. For imported vehicles, records from outside the UAE or before UAE registration may be incomplete or unavailable. No record found does not mean that the vehicle has never been in an accident.' },
  { title: 'Odometer and Mileage', body: 'This assessment compares the displayed mileage with the OBD scan data, the condition of the vehicle and the service information available. We can identify tampering where it leaves a trace, such as a mismatch between the mileage stored in different electronic modules, and any mismatch found is noted in this report. Extremely advanced manipulation can sometimes leave no trace and may be impossible to detect. A pass is our professional opinion based on our own assessment. It does not verify or guarantee actual mileage.' },
  { title: 'Third-Party Reports', body: 'Separately paid reports, such as international CARFAX or similar, are not part of our service. They rely on records supplied by others, such as garages, insurers and authorities, so they may contain errors or missing entries, and may hold records we cannot access. A difference alone does not mean our inspection was incorrect.' },
  { title: 'Equipment and Diagnostics', body: 'Our findings are based on the readings of the brands of equipment we use, such as paint thickness gauges and OBD scanners. Equipment from other manufacturers may show slightly different results, and we are not liable for variations between brands or models of tools. The OBD scan covers the systems our scanner can access and the faults stored at the time.' },
  { title: 'Luxury Cars, Supercars and Hypercars', body: 'Cars of this calibre often restrict full OBD scanning to dealership-level scanners. These are the manufacturer’s own diagnostic tools, generally supplied only to its authorised dealers. Each brand needs its own tool, which can cost over USD 20,000, so they are not part of our service. What our scanner can read varies by make, model and year. On many of these cars we can still run an EOBD scan, which covers the essentials: engine, transmission and emissions-related fault codes. We cannot guarantee that every car will be compatible. Any system not scanned is noted in this report.' },
  { title: 'Changes After Inspection', body: 'We are not responsible for any change in the vehicle’s condition after the inspection, including before handover, or for its condition or performance after purchase.' },
  { title: 'Buyer and Seller', body: 'The decision to buy, reject or negotiate rests solely with the customer. We act for the customer, not the seller, and are not a party to any sale or any dispute between them.' },
  { title: 'Photographs', body: 'Photographs are supporting evidence only and may not show every issue or every item inspected.' },
  { title: 'Limitation of Liability', body: 'To the fullest extent permitted by law, our total liability is limited to the fee paid for this inspection. We are not liable for indirect or consequential loss, including repair costs, loss of profit or loss of resale value, or for matters that could not reasonably have been identified at the time of inspection.' },
  { title: 'Reliance', body: 'This report is prepared solely for the customer, and no other person may rely on it.' },
]

export const TERMS_LINE =
  'By booking and paying for our service, you have agreed to our Terms and Conditions, which are available before payment and at any time at crescentcarcheck.com/terms. This page is a summary of the key points in those terms.'
