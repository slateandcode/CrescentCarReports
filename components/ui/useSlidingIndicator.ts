'use client'

import { useLayoutEffect, useRef } from 'react'

/**
 * The selected-option pill slides and stretches to the newly chosen option.
 * Timing and curve come from the Figma motion study (Marketing page, "Period
 * control" → Rectangle 2): 913 ms, cubic-bezier(0.34, -0.02, 0, 0.99). The
 * curve front-loads the movement, so it looks done in roughly 300 ms and the
 * rest is a soft settle. Figma stretched the pill with scaleX; animating its
 * width instead keeps the rounded corners and shadow crisp.
 */
const EASE = 'cubic-bezier(0.34, -0.02, 0, 0.99)'
const SLIDE = `transform 913ms ${EASE}, width 913ms ${EASE}, height 913ms ${EASE}`

/**
 * Positions one shared pill under the option marked `data-seg={activeKey}`.
 * Attach `root` to a `relative group` container and `pill` to a span pinned
 * at its top-left (`absolute left-0 top-0`); the hook sizes and moves it.
 * Until the pill is placed (server render, before hydration), the container
 * lacks `data-ready`, so the active option draws its own background via
 * `group-data-[ready]:` classes and nothing flashes.
 */
export function useSlidingIndicator<R extends HTMLElement = HTMLDivElement>(activeKey: string | null) {
  const root = useRef<R>(null)
  const pill = useRef<HTMLSpanElement>(null)
  const placed = useRef(false)

  useLayoutEffect(() => {
    const r = root.current
    const p = pill.current
    if (!r || !p) return
    const place = (animate: boolean) => {
      const el = activeKey === null ? null : r.querySelector<HTMLElement>(`[data-seg="${CSS.escape(activeKey)}"]`)
      if (!el) {
        p.style.opacity = '0'
        return
      }
      // Appearing from nothing (first selection) snaps into place; only moves slide.
      const fromHidden = p.style.opacity !== '1'
      const reduce = window.matchMedia('(prefers-reduced-motion: reduce)').matches
      p.style.transition = animate && !fromHidden && !reduce ? SLIDE : 'none'
      p.style.transform = `translate(${el.offsetLeft}px, ${el.offsetTop}px)`
      p.style.width = `${el.offsetWidth}px`
      p.style.height = `${el.offsetHeight}px`
      p.style.opacity = '1'
      r.dataset.ready = ''
    }
    place(placed.current)
    placed.current = true

    // Re-measure without animating when the control reflows (fonts loading,
    // wrapping, resizing). The observer's first callback fires straight away,
    // which would cancel the slide above, so it is skipped.
    let first = true
    const ro = new ResizeObserver(() => {
      if (first) first = false
      else place(false)
    })
    ro.observe(r)
    return () => ro.disconnect()
  }, [activeKey])

  return { root, pill }
}
