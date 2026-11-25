import type { Access } from './auth'

/**
 * Business menu (admin console), in the client's order (Marketing, Operating
 * costs, Payroll, P&L, Cash control, Alpha). Shared by the desktop
 * nav and the /business hub. Payroll and P&L are the CEO's only (v456 roles);
 * the manager sees the rest.
 */
export const BUSINESS_PAGES = [
  // Opens on Inquiries (its first tab); `section` keeps the menu lit on every Marketing tab.
  { href: '/marketing/inquiries', section: '/marketing', label: 'Marketing', sub: 'Inquiries, ad spend, channels', ceoOnly: false },
  { href: '/operating-costs', label: 'Operating costs', sub: 'Fuel, vehicle, tools, other', ceoOnly: false },
  { href: '/payroll', label: 'Payroll', sub: 'Salaries & commission', ceoOnly: true },
  { href: '/pnl', label: 'P&L', sub: 'What Crescent actually made', ceoOnly: true },
  { href: '/cash', label: 'Cash control', sub: 'Cash each person should have', ceoOnly: false },
  { href: '/alpha', label: 'B2B accounts', sub: 'Alpha and Cash & Cars batches, invoices', ceoOnly: false },
] as const

/**
 * /cash by role (v591): the CEO and the admin see everyone's cash ("Cash
 * control" — only the CEO records receipts); inspectors and trainees see
 * their own ("My cash", reached from their nav, not this menu).
 */
const CASH_ENTRY: Record<Access, { label: string; sub: string }> = {
  ceo: { label: 'Cash control', sub: 'Receive cash, finalize the month' },
  manager: { label: 'Cash control', sub: 'Everyone’s cash · view only' },
  inspector: { label: 'My cash', sub: 'The cash you collected' },
}

export const businessPagesFor = (access: Access) =>
  BUSINESS_PAGES.filter((p) => !p.ceoOnly || access === 'ceo').map((p) => (p.href === '/cash' ? { ...p, ...CASH_ENTRY[access] } : p))
