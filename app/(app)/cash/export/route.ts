import type { NextRequest } from 'next/server'
import { getSessionUser, isCeo } from '@/lib/auth'
import { dubaiDateTime, dubaiDayOf, dubaiToday, getCashExportRows, isCashMonth, parseHandoverRange } from '@/lib/cash'

export const dynamic = 'force-dynamic'

/**
 * GET /cash/export?m=YYYY-MM — one month's cash receipts as CSV.
 * GET /cash/export?h=30|90|all — a rolling range (the earlier filter; still supported).
 * CEO only. One row per booking per receipt, newest first: cash the CEO
 * received, plus the history from before v591 — the old weekly handovers to
 * the admin and the single-stage handovers. Differences are signed: negative = short.
 */
export async function GET(request: NextRequest) {
  const session = await getSessionUser()
  if (!session) return new Response('Not signed in', { status: 401 })
  if (!isCeo(session)) return new Response('CEO only', { status: 403 })

  const m = request.nextUrl.searchParams.get('m')
  const today = dubaiToday()
  const month = isCashMonth(m) && m <= today.slice(0, 7) ? m : null
  const range = parseHandoverRange(request.nextUrl.searchParams.get('h'))
  const rows = await getCashExportRows(month ? { month } : { range })
  const money = (v: number) => String(Math.round(v * 100) / 100)
  // "2026-10-08 15:21" in Dubai time — sortable, with the year.
  const stamp = (iso: string) => `${dubaiDayOf(iso)} ${dubaiDateTime(iso).split(', ')[1] ?? ''}`.trim()

  const header = [
    'Date',
    'Kind',
    'From',
    'To',
    'Recorded by',
    'Booking',
    'Customer',
    'Car',
    'Job date',
    'Job time',
    'Cash collected (Dubai)',
    'Collected by',
    'Deposit balance',
    'Handed over (AED)',
    'Received (AED)',
    'Difference (AED)',
    'Note',
  ]
  const body = rows.map((r) => [
    r.date,
    r.stage,
    r.from,
    r.to,
    r.recordedBy,
    r.bookingId,
    r.customer,
    r.car,
    r.jobDate,
    r.jobTime,
    r.collectedAt ? stamp(r.collectedAt) : '',
    r.collector,
    r.deposit ? 'Yes' : '',
    money(r.sent),
    money(r.received),
    money(r.received - r.sent),
    r.note,
  ])

  // Quote cells with separators; prefix formula-looking text so spreadsheets don't execute it.
  const esc = (s: string) => {
    const safe = /^[=+\-@\t\r]/.test(s) && !/^-?\d+(\.\d+)?$/.test(s) ? `'${s}` : s
    return /[",\n\r]/.test(safe) ? `"${safe.replace(/"/g, '""')}"` : safe
  }
  const csv = [header, ...body].map((r) => r.map(esc).join(',')).join('\r\n') + '\r\n'
  const label = month ?? (range === 'all' ? 'all' : `last-${range}-days`)

  return new Response(`﻿${csv}`, {
    headers: {
      'Content-Type': 'text/csv; charset=utf-8',
      'Content-Disposition': `attachment; filename="crescent-cash-receipts-${label}-${today}.csv"`,
      'Cache-Control': 'no-store',
    },
  })
}
