'use client'

import { Printer } from 'lucide-react'
import { BTN_PRIMARY } from '@/components/business/PageHeader'

/** Opens the browser print dialog — "Save as PDF" gives the invoice PDF. */
export function PrintButton() {
  return (
    <button type="button" onClick={() => window.print()} className={BTN_PRIMARY}>
      <Printer size={16} strokeWidth={2.25} /> Print / save PDF
    </button>
  )
}
