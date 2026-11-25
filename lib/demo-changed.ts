/**
 * "A demo booking just changed." Does nothing on localhost or in production.
 * The client preview runs on several serverless instances, each with its own
 * in-memory demo data, so its copy of the app registers a saver here (see that
 * copy's lib/preview-sync.ts) and other instances pick the change up.
 */
const g = globalThis as unknown as { __crescentDemoSave?: () => Promise<void> }

export function demoChanged(): Promise<void> {
  return g.__crescentDemoSave?.() ?? Promise.resolve()
}
