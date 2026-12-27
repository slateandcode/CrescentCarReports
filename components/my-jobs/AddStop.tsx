'use client'

import { useState } from 'react'
import { Loader2 } from 'lucide-react'
import { PlaceInput } from '@/components/bookings/v2/PlaceInput'
import { Select } from '@/components/ui/Select'
import { STOP_TYPES, type StopType } from '@/lib/journey-types'
import { LEG_TYPE_LABELS } from '@/lib/travel-legs-types'
import { AskDialog } from './AskDialog'
import styles from './ask.module.css'

export interface StopDraft {
  type: StopType
  here: { lat: number; lng: number } | null
  text: string
}

/** A stop on one arrow: what it was, and where — standing there now (today only), or a Google Maps link or area. */
export function AddStop({ between, today, onSave, onClose }: { between: [string, string]; today: boolean; onSave: (d: StopDraft) => Promise<string | null>; onClose: () => void }) {
  const [type, setType] = useState<StopType>('fuel')
  const [text, setText] = useState('')
  const [pin, setPin] = useState<StopDraft['here']>(null)
  const [finding, setFinding] = useState(false)
  const [saving, setSaving] = useState(false)
  const [msg, setMsg] = useState('')

  function drop() {
    const fail = () => {
      setFinding(false)
      setMsg('Location isn’t available here. Paste a link or type the area.')
    }
    if (!navigator.geolocation) return fail()
    setFinding(true)
    navigator.geolocation.getCurrentPosition(
      (p) => {
        setFinding(false)
        setPin({ lat: p.coords.latitude, lng: p.coords.longitude })
        setText('')
        setMsg('')
      },
      fail,
      { timeout: 8000, enableHighAccuracy: true },
    )
  }

  async function save() {
    if (saving) return
    if (!text.trim() && !pin) return setMsg(today ? 'Press “Drop my pin here”, or paste a link or type the area.' : 'Paste a link or type the area.')
    setSaving(true)
    setMsg('')
    // Something typed after dropping a pin is the place they mean.
    const error = await onSave({ type, here: text.trim() ? null : pin, text: text.trim() })
    setSaving(false)
    if (error) setMsg(error)
  }

  return (
    <AskDialog title="Add a stop" onClose={onClose} busy={saving}>
      <p>
        Between {between[0]} and {between[1]}
      </p>
      <Select label="Stop type" value={type} onChange={setType} options={STOP_TYPES.map((t) => ({ value: t, label: LEG_TYPE_LABELS[t] }))} buttonClassName="h-[46px] rounded-[10px]" />
      {today && (
        <>
          <button type="button" className={styles.here} onClick={drop} disabled={finding || saving}>
            {finding ? 'Finding you…' : pin && !text.trim() ? '✓ Pin saved' : '⌖ Drop my pin here'}
          </button>
          <p className={styles.or}>Saves where you are now. Already left? Use this</p>
        </>
      )}
      <form
        onSubmit={(e) => {
          e.preventDefault()
          void save()
        }}
      >
        <PlaceInput value={text} onChange={setText} placeholder="Google Maps link or area" hint={false} boxClassName="h-[46px] rounded-[10px] border border-border bg-card px-3" />
      </form>
      {msg && (
        <p className={styles.msg} role="alert">
          {msg}
        </p>
      )}
      <button type="button" className={styles.yes} onClick={save} disabled={saving || finding}>
        {saving && <Loader2 size={16} className="animate-spin" />}Add stop
      </button>
    </AskDialog>
  )
}
