'use client'

import { useState, useTransition } from 'react'
import { useRouter } from 'next/navigation'
import { Loader2 } from 'lucide-react'
import { setInspectorHomeFromLink } from '@/app/(app)/settings/members/[id]/actions'
import { ExplainerDialog } from './ProtocolDialog'

export interface HomeRow {
  id: string
  name: string
  label: string
  lat: number | null
  lng: number | null
}

/** Where each inspector's day starts and ends, changed by pasting a Google Maps link. The same home Settings shows. */
export function HomeLocations({ team, className }: { team: HomeRow[]; className?: string }) {
  const [open, setOpen] = useState(false)
  return (
    <>
      <button type="button" onClick={() => setOpen(true)} className={className}>
        Home locations
      </button>
      {open && (
        <ExplainerDialog title="Home locations" sub="Where each inspector’s day starts and ends. Drives are measured from here." onClose={() => setOpen(false)}>
          <div className="space-y-4">
            {team.map((row) => (
              <Home key={row.id} row={row} />
            ))}
            <div className="flex justify-end">
              <button type="button" onClick={() => setOpen(false)} className="min-h-10 rounded-[10px] border border-border px-4 text-[13px] font-semibold text-text-primary hover:bg-subtle">
                Close
              </button>
            </div>
          </div>
        </ExplainerDialog>
      )}
    </>
  )
}

const linkOf = (r: HomeRow) => (r.lat != null && r.lng != null ? `https://www.google.com/maps?q=${r.lat},${r.lng}` : '')

function Home({ row }: { row: HomeRow }) {
  const router = useRouter()
  const [label, setLabel] = useState(row.label)
  const [saved, setSaved] = useState(linkOf(row))
  const [link, setLink] = useState(saved)
  const [note, setNote] = useState<{ ok: boolean; text: string } | null>(null)
  const [pending, start] = useTransition()
  const same = !link.trim() || link.trim() === saved
  const save = () =>
    start(async () => {
      setNote(null)
      const r = await setInspectorHomeFromLink(row.id, link).catch(() => ({ ok: false as const, error: 'Could not reach the server. Nothing was changed.', label: undefined }))
      if (!r.ok) return setNote({ ok: false, text: r.error ?? 'Could not save.' })
      setLabel(r.label ?? '')
      setSaved(link.trim())
      setNote({ ok: true, text: `${row.name.split(' ')[0]}’s home is now ${r.label}.` })
      router.refresh()
    })
  return (
    <div className="rounded-[12px] border border-border p-3">
      <p className="text-[14px] font-bold text-text-primary">{row.name}</p>
      <p className="text-[12px] text-text-secondary">
        {label ? `Now ${label}` : 'No home saved yet'}
        {!saved && label ? ' — no exact pin yet' : ''}
      </p>
      <label className="mt-2 block text-[12.5px] font-semibold text-text-primary">
        Google Maps link of the home
        <input
          value={link}
          onChange={(e) => {
            setLink(e.target.value)
            setNote(null)
          }}
          inputMode="url"
          placeholder="Paste the link from Google Maps"
          className="mt-1.5 h-10 w-full rounded-input border border-border bg-card px-3 text-[13.5px] font-normal text-text-primary focus:outline-none focus:ring-2 focus:ring-chart-1/30"
        />
      </label>
      <p className="mt-1 text-[11.5px] text-text-secondary">In Google Maps tap Share, then Copy link, and paste it here. The area is read from the pin.</p>
      {note && (
        <p role="status" className={note.ok ? 'mt-2 text-[12.5px] font-semibold text-text-primary' : 'mt-2 text-[12.5px] text-fail'}>
          {note.text}
        </p>
      )}
      <div className="mt-2 flex justify-end">
        <button
          type="button"
          disabled={pending || same}
          onClick={save}
          className="inline-flex min-h-10 items-center gap-1.5 rounded-[10px] bg-chart-2 px-4 text-[13px] font-semibold text-[#103C3B] hover:brightness-95 disabled:cursor-not-allowed disabled:opacity-50"
        >
          {pending && <Loader2 size={14} className="animate-spin" />} Save home
        </button>
      </div>
    </div>
  )
}
