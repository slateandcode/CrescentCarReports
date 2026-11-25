'use client'

import { createContext, useContext } from 'react'
import type { PhotoRef } from '@/lib/report-types'

/**
 * Deferred deletion of photo files the editor has stopped using (removed,
 * replaced, or swapped for a rotated copy).
 *
 * Deleting the storage file the moment the inspector tapped Remove/Rotate/
 * Change was evidence loss waiting to happen: the SAVED report still pointed at
 * the file until the next save landed, and on flaky mobile data that save can
 * fail, conflict or never run (the OS discards the tab) — leaving a report whose
 * photo 404s forever. Uploaders now only RETIRE the old ref; ReportEditor queues
 * it and deletes it after a save succeeds whose saved data no longer references
 * it (and the current form doesn't either). An orphaned file is the acceptable
 * failure mode; a deleted referenced file is not.
 *
 * Without a provider (an uploader rendered outside the editor) retiring is a
 * no-op — the file is simply kept.
 */
export const PhotoCleanupContext = createContext<(photo: PhotoRef) => void>(() => {})

/** Hand a no-longer-used photo to the editor's deferred cleanup queue. */
export function useRetirePhoto() {
  return useContext(PhotoCleanupContext)
}
