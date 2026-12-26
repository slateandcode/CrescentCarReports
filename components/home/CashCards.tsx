'use client'

import { useState } from 'react'
import { useRoutines } from '@/components/routines/Routines'
import { ageOf, money, type TeamCash } from '@/lib/home-types'
import { addDays } from '@/lib/routines'
import { TeamCashDialog } from './DayDialogs'

const CARD = 'w-full rounded-card-lg border border-border bg-card px-4 py-3.5 text-left transition-colors hover:border-border-hover sm:px-5 sm:py-4'

/** Money that is on its way: cash the team still has, and unpaid business invoices. */
export function CashCards({ cash }: { cash: TeamCash[] }) {
  const { invoices, today, showOwed } = useRoutines()
  const [open, setOpen] = useState(false)
  const unpaid = invoices.filter((i) => !i.paidOn)
  const old = unpaid.filter((i) => ageOf(i, today) > 30).length
  return (
    <section className="min-w-0">
      <h2 className="mb-2 text-[11px] font-semibold uppercase tracking-[0.08em] text-text-secondary">Cash</h2>
      <div className="grid gap-3 md:grid-cols-2">
        <button type="button" data-cash onClick={() => setOpen(true)} className={CARD}>
          <span className="block text-[12.5px] font-medium text-text-secondary">Cash with team</span>
          <span className="mt-1 block text-[22px] font-semibold tabular-nums text-text-primary lg:text-[26px]">{money(cash.reduce((a, c) => a + c.amount, 0))}</span>
          <span className="mt-1 block text-[11.5px] text-text-muted">Collected by inspectors, not yet handed to you</span>
          <span className="mt-2 block text-[12px] font-semibold text-chart-1">See who has it →</span>
        </button>
        <button type="button" data-owed onClick={() => showOwed(null)} className={CARD}>
          <span className="block text-[12.5px] font-medium text-text-secondary">Owed by businesses</span>
          <span className="mt-1 block text-[22px] font-semibold tabular-nums text-text-primary lg:text-[26px]">{money(unpaid.reduce((a, i) => a + i.amount, 0))}</span>
          <span className="mt-1 block text-[11.5px] text-text-muted">
            {unpaid.length} unpaid {unpaid.length === 1 ? 'invoice' : 'invoices'}
            {old ? ` · ${old} over 30 days` : ''}
          </span>
          <span className="mt-2 block text-[12px] font-semibold text-chart-1">See invoices and mark received →</span>
        </button>
      </div>
      {open && <TeamCashDialog cash={cash} week={cash.every((c) => c.collectedOn >= addDays(today, -6))} onClose={() => setOpen(false)} />}
    </section>
  )
}
