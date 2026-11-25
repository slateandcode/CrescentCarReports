'use client'

import { createClient } from '@/lib/supabase/client'
import { PHOTO_BUCKET, pathFromStorageUrl } from '@/lib/utils'
import type { PhotoRef } from '@/lib/report-types'

function uuid(): string {
  if (globalThis.crypto?.randomUUID) return globalThis.crypto.randomUUID()
  return Math.random().toString(36).slice(2) + Date.now().toString(36)
}

function extOf(file: File): string {
  const fromName = file.name.split('.').pop()?.toLowerCase()
  if (fromName && fromName.length <= 5) return fromName
  return file.type.split('/').pop() || 'jpg'
}

/** Don't bother recompressing anything already this small. */
const COMPRESS_MIN_BYTES = 400_000
/**
 * Longest edge after downscale. Report photos print in grid cells well under
 * half an A4 width, and even a full-width shot at 186mm needs only ~1600px for
 * ~220dpi — visually indistinguishable from the old 2000px on paper or screen.
 *
 * Why it was lowered (2000 → 1600, quality 0.85 → 0.78): Chromium embeds every
 * photo in the PDF at its stored size, and photo-heavy reports (80+ images)
 * crossed the Supabase project's HARD 50 MiB storage upload limit — past it the
 * rendered PDF gets a 413 and can never be cached, killing the download. The
 * two changes together roughly halve the bytes per photo, which keeps even the
 * biggest reports comfortably under the ceiling (and makes uploads + downloads
 * lighter on mobile data). Quality 0.78 is still visually clean at print size;
 * don't lower it much further without eyeballing a real report.
 */
const COMPRESS_MAX_EDGE = 1600
/** JPEG quality for the re-encode — see the sizing rationale above. */
const COMPRESS_QUALITY = 0.78

/**
 * Signed-URL TTL (seconds). The bucket is PRIVATE (migration 013), so every
 * rendered photo URL is a short-lived signed URL. 24h comfortably outlives an
 * editing/preview session and the PDF render; it MUST match SIGNED_URL_TTL_SECONDS
 * in lib/photo-sign.ts so client-minted and server-re-signed URLs behave alike.
 */
const SIGNED_URL_TTL_SECONDS = 60 * 60 * 24

// ─── Off-main-thread image processing (lib/photo-worker.ts) ──────────────────
// Decoding/scaling/re-encoding a big photo on the main thread froze mobile UIs.
// We run it on a Web Worker when available and fall back to the main thread
// otherwise, so this is a pure performance layer, never a correctness dependency.
let _worker: Worker | null = null
let _workerBroken = false
let _reqId = 0
const _pending = new Map<number, (blob: Blob | null) => void>()

function getWorker(): Worker | null {
  if (_workerBroken) return null
  if (
    typeof window === 'undefined' ||
    typeof Worker === 'undefined' ||
    typeof OffscreenCanvas === 'undefined'
  ) {
    return null
  }
  if (!_worker) {
    try {
      _worker = new Worker(new URL('./photo-worker.ts', import.meta.url), { type: 'module' })
      _worker.onmessage = (e: MessageEvent<{ id: number; ok: boolean; blob?: Blob }>) => {
        const { id, ok, blob } = e.data
        const cb = _pending.get(id)
        if (cb) {
          _pending.delete(id)
          cb(ok && blob ? blob : null)
        }
      }
      _worker.onerror = () => {
        _workerBroken = true
        for (const cb of _pending.values()) cb(null)
        _pending.clear()
        _worker = null
      }
    } catch {
      _workerBroken = true
      _worker = null
    }
  }
  return _worker
}

/** Re-encode (and optionally rotate) an image on the worker; resolves null when a
 *  worker isn't available so the caller can use the main-thread path. */
function processInWorker(blob: Blob, degrees = 0): Promise<Blob | null> {
  const w = getWorker()
  if (!w) return Promise.resolve(null)
  return new Promise((resolve) => {
    const id = ++_reqId
    _pending.set(id, resolve)
    setTimeout(() => {
      if (_pending.has(id)) {
        _pending.delete(id)
        resolve(null)
      }
    }, 20000)
    w.postMessage({ id, blob, maxEdge: COMPRESS_MAX_EDGE, quality: COMPRESS_QUALITY, degrees })
  })
}

/**
 * Downscale + re-encode a camera photo in the browser before upload. A modern
 * phone shot is 4–12 MB; at A4 print size 1600px/JPEG-0.78 looks near identical
 * but is a fraction of the bytes — so uploads are quicker and the preview/PDF
 * have far less to re-fetch. Always falls back to the original file on any failure
 * (unsupported codec, no canvas, bigger result), so it can never break upload.
 * Exported for other photo uploads — same settings.
 */
export async function compressImage(file: File): Promise<File> {
  const name = file.name.toLowerCase()
  const isHeicLike =
    file.type === 'image/heic' || file.type === 'image/heif' || /\.(heic|heif)$/.test(name)
  // Attempt a transcode for real images, for files the browser left type-less
  // (iOS often hands picked photos with an empty MIME), and for anything that
  // LOOKS like an image by name. createImageBitmap decodes by bytes, so this is
  // safe — anything undecodable falls through to the catch and returns the original.
  const looksImage =
    file.type.startsWith('image/') ||
    file.type === '' ||
    /\.(heic|heif|jpe?g|png|webp|gif|bmp|tiff?)$/.test(name)
  if (!looksImage) return file
  // Always transcode HEIC-like / unknown-type files (Chrome can't show HEIC);
  // only the size short-circuit is for plain images already small enough.
  if (!isHeicLike && file.type !== '' && file.size < COMPRESS_MIN_BYTES) return file

  // Prefer the worker so the heavy decode/encode is off the main thread. Its
  // output is always JPEG, so a worker success also handles the HEIC transcode on
  // browsers that can decode it. Keep the original only when the re-encode didn't
  // help AND the source is already a displayable typed image.
  const workerBlob = await processInWorker(file)
  if (workerBlob) {
    if (workerBlob.size >= file.size && !isHeicLike && file.type !== '') return file
    return new File([workerBlob], file.name.replace(/\.[^.]+$/, '') + '.jpg', {
      type: 'image/jpeg',
      lastModified: file.lastModified,
    })
  }

  try {
    // `imageOrientation: 'from-image'` applies the EXIF orientation tag when
    // decoding, so phone photos (which encode rotation in EXIF rather than the
    // pixels) get rotated upright. Without it the orientation is dropped and the
    // re-encoded JPEG renders sideways in the report/PDF.
    const bitmap = await createImageBitmap(file, { imageOrientation: 'from-image' })
    const scale = Math.min(1, COMPRESS_MAX_EDGE / Math.max(bitmap.width, bitmap.height))
    const w = Math.max(1, Math.round(bitmap.width * scale))
    const h = Math.max(1, Math.round(bitmap.height * scale))
    const canvas = document.createElement('canvas')
    canvas.width = w
    canvas.height = h
    const ctx = canvas.getContext('2d')
    if (!ctx) {
      bitmap.close?.()
      return file
    }
    ctx.drawImage(bitmap, 0, 0, w, h)
    bitmap.close?.()
    const blob = await new Promise<Blob | null>((resolve) =>
      canvas.toBlob(resolve, 'image/jpeg', COMPRESS_QUALITY),
    )
    // Keep the original if re-encoding somehow didn't actually save anything.
    if (!blob || blob.size >= file.size) return file
    const name = file.name.replace(/\.[^.]+$/, '') + '.jpg'
    return new File([blob], name, { type: 'image/jpeg', lastModified: file.lastModified })
  } catch {
    return file
  }
}

export interface UploadTarget {
  reportId: string
  sectionId?: string | null
  itemId?: string | null
  caption?: string | null
}

/**
 * The report-photos bucket's server-side limits (see migration 002/013 and the
 * live bucket config): file_size_limit = 10 MB, allowed_mime_types = jpeg / png /
 * webp / heic / heif. An upload outside these is rejected by Storage with an
 * opaque error ("mime type not supported" / "exceeded the maximum allowed size"),
 * so pre-check client-side and fail with a message the inspector can act on.
 */
const BUCKET_MAX_BYTES = 10 * 1024 * 1024

/**
 * Bound a network step. On a flaky mobile connection a stalled request (or an
 * auth-token refresh that stalls after the camera app backgrounded the tab) never
 * settles, which left the uploader spinning on "0/2" forever with its button
 * disabled. Rejecting frees the UI so the inspector can simply tap to retry.
 * storage-js `upload` takes no abort signal, so the request itself isn't
 * cancelled — a late success only leaves an unreferenced file; a retry uses a
 * fresh path, so nothing collides.
 */
function withTimeout<T>(p: PromiseLike<T>, ms: number, message: string): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined
  return Promise.race([
    Promise.resolve(p),
    new Promise<never>((_, reject) => {
      timer = setTimeout(() => reject(new Error(message)), ms)
    }),
  ]).finally(() => clearTimeout(timer))
}

/** Upload budget: a minute of headroom plus time for the bytes at a slow-3G
 *  ~50 KB/s, so a large (compression-failed) original isn't cut off early. */
const uploadTimeoutMs = (bytes: number) => 60_000 + bytes / 50
const TIMEOUT_MESSAGE = 'Photo upload timed out — check your signal and try again.'

/**
 * Identify an image's real type from its magic bytes. Used when the browser
 * hands us a file with an EMPTY type (common for iOS gallery picks) AND the
 * compress/transcode path failed — previously that fell through to uploading
 * with contentType 'application/octet-stream', which the bucket's mime allowlist
 * REJECTS, so the upload always failed with a cryptic storage error.
 */
async function sniffImageMime(blob: Blob): Promise<string | null> {
  const b = new Uint8Array(await blob.slice(0, 16).arrayBuffer())
  if (b.length >= 3 && b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return 'image/jpeg'
  if (b.length >= 4 && b[0] === 0x89 && b[1] === 0x50 && b[2] === 0x4e && b[3] === 0x47) {
    return 'image/png'
  }
  // RIFF....WEBP
  if (
    b.length >= 12 &&
    b[0] === 0x52 && b[1] === 0x49 && b[2] === 0x46 && b[3] === 0x46 &&
    b[8] === 0x57 && b[9] === 0x45 && b[10] === 0x42 && b[11] === 0x50
  ) {
    return 'image/webp'
  }
  // ISO-BMFF "ftyp" box with a HEIC/HEIF brand.
  if (b.length >= 12 && b[4] === 0x66 && b[5] === 0x74 && b[6] === 0x79 && b[7] === 0x70) {
    const brand = String.fromCharCode(b[8], b[9], b[10], b[11]).toLowerCase()
    if (['heic', 'heix', 'heif', 'hevc', 'mif1', 'msf1'].includes(brand)) return 'image/heic'
  }
  return null
}

/**
 * Upload one image to Storage from the browser, record its metadata row, and
 * return a PhotoRef the editor stores in the report JSON. Throws on failure so
 * the caller can surface an error to the inspector.
 */
export async function uploadPhoto(file: File, target: UploadTarget): Promise<PhotoRef> {
  const supabase = createClient()
  // Shrink the photo before it ever crosses the network (see compressImage).
  const upload = await compressImage(file)

  // HEIC/HEIF guard. The bucket allows these, but Chrome (our PDF renderer)
  // can't display them. compressImage transcodes to JPEG whenever it can decode
  // the bytes; if the result is STILL heic/heif it means decode failed and we'd
  // otherwise upload an undisplayable file that shows blank in the PDF. Reject it
  // so the inspector sees a clear message. (The common iOS path is unaffected —
  // Safari/most browsers already hand us JPEG, so `upload.type` isn't heic here.)
  // Detect HEIC by extension too: a type-less HEIC that couldn't be transcoded
  // above would otherwise slip past a MIME-only check and upload as a blank photo.
  let uploadType = upload.type.toLowerCase()
  const uploadName = upload.name.toLowerCase()

  // Type-less file (compressImage couldn't transcode it): identify the real type
  // from the bytes. The bucket's mime allowlist rejects 'application/octet-stream',
  // so uploading without a concrete image type ALWAYS failed with a cryptic
  // storage error — sniff it instead, and fail clearly if it isn't an image.
  if (!uploadType) {
    const sniffed = await sniffImageMime(upload).catch(() => null)
    if (!sniffed) {
      throw new Error("Couldn't read this file as a photo — please choose a JPEG or PNG.")
    }
    uploadType = sniffed
  }

  if (uploadType === 'image/heic' || uploadType === 'image/heif' || /\.(heic|heif)$/.test(uploadName)) {
    throw new Error("This photo format (HEIC) isn't supported — please choose a JPEG or PNG.")
  }

  // Pre-empt the bucket's 10 MB object limit (hit when compression failed and we
  // fell back to a full-size original) with an actionable message.
  if (upload.size > BUCKET_MAX_BYTES) {
    throw new Error('This photo is over 10 MB and could not be compressed — please retry, or use a smaller photo.')
  }

  const folder = target.itemId
    ? `items/${target.itemId}`
    : target.sectionId
      ? `sections/${target.sectionId}`
      : 'general'
  const path = `${target.reportId}/${folder}/${uuid()}.${extOf(upload)}`

  const { error: uploadErr } = await withTimeout(
    supabase.storage.from(PHOTO_BUCKET).upload(path, upload, { contentType: uploadType, upsert: false }),
    uploadTimeoutMs(upload.size),
    TIMEOUT_MESSAGE,
  )
  if (uploadErr) throw new Error(uploadErr.message)

  // Bucket is PRIVATE (migration 013): mint a signed URL so the editor can show
  // the photo immediately. The durable `path` (below) is what rendering re-signs
  // from — this URL is only good until the TTL lapses. Throw on failure so the
  // inspector sees that the upload didn't fully succeed.
  const { data: signed, error: signErr } = await withTimeout(
    supabase.storage.from(PHOTO_BUCKET).createSignedUrl(path, SIGNED_URL_TTL_SECONDS),
    20_000,
    TIMEOUT_MESSAGE,
  )
  if (signErr || !signed?.signedUrl) {
    throw new Error(signErr?.message || 'Could not sign the uploaded photo URL.')
  }
  const url = signed.signedUrl

  // Best-effort metadata row (the canonical copy lives in the report JSON). The
  // stored url is non-canonical — rendering always re-signs from `path` — so a
  // soon-to-expire signed URL here is fine. Bounded and non-fatal: the photo is
  // already stored, so a stalled insert must not hold the spinner or fail it.
  const row = await withTimeout(
    supabase
      .from('report_photos')
      .insert({
        report_id: target.reportId,
        section_id: target.sectionId ?? null,
        item_id: target.itemId ?? null,
        url,
        path,
        caption: target.caption ?? null,
      })
      .select('id')
      .maybeSingle(),
    15_000,
    TIMEOUT_MESSAGE,
  )
    .then((r) => r.data)
    .catch(() => null)

  return {
    id: row?.id ?? uuid(),
    url,
    path,
    caption: target.caption ?? null,
    sectionId: target.sectionId ?? null,
    itemId: target.itemId ?? null,
  }
}

/**
 * Storage-URL → path parser. The shared implementation lives in lib/utils.ts
 * (server+client safe) and now parses signed URLs as well as legacy public ones.
 * Re-exported here, plus the back-compat `pathFromPublicUrl` alias that existing
 * call sites (e.g. MainImageUploader) import.
 */
export { pathFromStorageUrl }
export const pathFromPublicUrl = pathFromStorageUrl

/**
 * Rotate a photo by re-encoding it client-side and swapping the stored file, so
 * the rotation is baked into the image itself — the report, the PDF and any
 * other consumer of the URL all see it correctly with no CSS tricks. The
 * PhotoRef keeps its id (callers replace by id); url + path change.
 *
 * Note: report_photos has no UPDATE RLS policy, so the metadata row is swapped
 * (insert new here + delete old later) rather than updated — both best-effort,
 * since the canonical copy lives in the report JSON.
 *
 * The OLD file (and its metadata row) is deliberately NOT deleted here: the
 * saved report still points at it until the editor's next save lands, and on
 * flaky mobile data that save can fail, conflict or never run (tab discarded) —
 * deleting now left the report referencing a file that no longer exists. The
 * caller retires the old ref instead (see components/reports/photo-cleanup.ts),
 * which deletes it only after a save that no longer references it succeeds.
 */
export async function rotatePhoto(photo: PhotoRef, degrees: 90 | -90 | 180): Promise<PhotoRef> {
  const supabase = createClient()

  const resp = await fetch(photo.url, { cache: 'no-store' })
  if (!resp.ok) throw new Error('Could not load the photo to rotate.')
  const srcBlob = await resp.blob()

  // Prefer the worker (off the main thread); fall back to a main-thread canvas.
  let blob: Blob | null = await processInWorker(srcBlob, degrees)
  if (!blob) {
    // `imageOrientation: 'from-image'` so the source's EXIF orientation is honoured
    // before we apply the explicit rotation on top (matches compressImage).
    const bitmap = await createImageBitmap(srcBlob, { imageOrientation: 'from-image' })
    // Downscale oversized originals while we're re-encoding anyway.
    const scale = Math.min(1, COMPRESS_MAX_EDGE / Math.max(bitmap.width, bitmap.height))
    const w = Math.max(1, Math.round(bitmap.width * scale))
    const h = Math.max(1, Math.round(bitmap.height * scale))
    const quarter = degrees === 90 || degrees === -90

    const canvas = document.createElement('canvas')
    canvas.width = quarter ? h : w
    canvas.height = quarter ? w : h
    const ctx = canvas.getContext('2d')
    if (!ctx) {
      bitmap.close?.()
      throw new Error('Canvas is not available in this browser.')
    }
    ctx.translate(canvas.width / 2, canvas.height / 2)
    ctx.rotate((degrees * Math.PI) / 180)
    ctx.drawImage(bitmap, -w / 2, -h / 2, w, h)
    bitmap.close?.()

    blob = await new Promise<Blob | null>((resolve) =>
      canvas.toBlob(resolve, 'image/jpeg', COMPRESS_QUALITY),
    )
  }
  if (!blob) throw new Error('Could not rotate the photo.')

  // Upload the rotated copy next to the old file (same report folder, new name).
  const newPath = photo.path.replace(/[^/]+$/, `${uuid()}.jpg`)
  const { error: upErr } = await supabase.storage
    .from(PHOTO_BUCKET)
    .upload(newPath, blob, { contentType: 'image/jpeg', upsert: false })
  if (upErr) throw new Error(upErr.message)

  // Bucket is PRIVATE (migration 013): mint a signed URL for the rotated copy.
  // Best-effort — fall back to the old url if signing hiccups, since rendering
  // re-signs from `path` (which we always update below) regardless.
  const { data: signed } = await supabase.storage
    .from(PHOTO_BUCKET)
    .createSignedUrl(newPath, SIGNED_URL_TTL_SECONDS)
  const url = signed?.signedUrl ?? photo.url

  // Best-effort metadata row for the rotated copy. The old row + file are left
  // for the caller's deferred cleanup (see the doc comment above).
  try {
    const reportId = photo.path.split('/')[0]
    await supabase.from('report_photos').insert({
      report_id: reportId,
      section_id: photo.sectionId ?? null,
      item_id: photo.itemId ?? null,
      url,
      path: newPath,
      caption: photo.caption ?? null,
    })
  } catch {
    // Non-fatal — the JSON reference below is the canonical copy.
  }

  return { ...photo, url, path: newPath }
}

/**
 * Remove a photo from Storage + its metadata row. Returns false if the storage
 * delete failed, so a caller can keep the photo visible (and retryable) rather
 * than orphaning a private file. The report editor only calls it through its
 * deferred cleanup queue (components/reports/photo-cleanup.ts) — never while a
 * saved report may still reference the file.
 */
export async function deletePhoto(photo: PhotoRef): Promise<boolean> {
  const supabase = createClient()
  try {
    const { error: rmErr } = await supabase.storage.from(PHOTO_BUCKET).remove([photo.path])
    if (rmErr) return false
    await supabase.from('report_photos').delete().eq('path', photo.path)
    return true
  } catch {
    return false
  }
}
