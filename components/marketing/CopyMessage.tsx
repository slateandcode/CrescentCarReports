'use client'

import { useState } from 'react'

/** Pre-formatted agency message with Copy + open-in-WhatsApp (no Business API — wa.me only). */
export function CopyMessage({ text }: { text: string }) {
  const [copied, setCopied] = useState(false)
  return (
    <>
      {/* An inset well (no border of its own): the message exactly as it will be sent. */}
      <pre className="whitespace-pre-wrap break-words rounded-[10px] bg-background px-3.5 py-3 font-mono text-[11.5px] leading-[18px] text-text-primary">{text}</pre>
      <div className="flex gap-2">
        <button
          type="button"
          onClick={async () => {
            try {
              await navigator.clipboard.writeText(text)
            } catch {
              return // clipboard blocked; the text above can still be selected and copied by hand
            }
            setCopied(true)
            setTimeout(() => setCopied(false), 1800)
          }}
          className="flex-1 rounded-[10px] bg-chart-1 py-2.5 text-[12.5px] font-semibold text-card"
        >
          {copied ? 'Copied ✓' : 'Copy message'}
        </button>
        <a
          href={`https://wa.me/?text=${encodeURIComponent(text)}`}
          target="_blank"
          rel="noreferrer"
          className="rounded-[10px] border border-border px-3 py-2.5 text-[12.5px] font-semibold text-text-primary hover:bg-subtle"
        >
          WhatsApp
        </a>
      </div>
    </>
  )
}
