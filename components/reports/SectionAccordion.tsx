'use client'

import { useContext, useState } from 'react'
import { ChevronDown } from 'lucide-react'
import { cn } from '@/lib/utils'
import { OpenSignal } from './ReportSections'

/** Collapsible section used for every block in the editor. Tapping its tab opens it again. */
export function SectionAccordion({
  title,
  subtitle,
  icon,
  badge,
  defaultOpen = false,
  anchor,
  children,
}: {
  title: string
  subtitle?: string
  icon?: React.ReactNode
  badge?: React.ReactNode
  defaultOpen?: boolean
  /** Where the editor's search lands for this block. */
  anchor?: string
  children: React.ReactNode
}) {
  const signal = useContext(OpenSignal)
  const [seen, setSeen] = useState(signal)
  const [open, setOpen] = useState(defaultOpen || signal > 0)
  if (signal !== seen) {
    setSeen(signal)
    setOpen(true)
  }
  return (
    <section data-item={anchor} className="card-base overflow-hidden">
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        aria-expanded={open}
        className="flex w-full items-center gap-3 px-4 py-3.5 text-left transition-colors hover:bg-card-hover"
      >
        {icon && <span className="text-accent">{icon}</span>}
        <span className="min-w-0 flex-1">
          <span className="block font-semibold text-text-primary">{title}</span>
          {subtitle && <span className="block text-xs text-text-secondary">{subtitle}</span>}
        </span>
        {badge}
        <ChevronDown
          size={18}
          className={cn('shrink-0 text-text-muted transition-transform', open && 'rotate-180')}
        />
      </button>
      {open && <div className="border-t border-border p-4">{children}</div>}
    </section>
  )
}
