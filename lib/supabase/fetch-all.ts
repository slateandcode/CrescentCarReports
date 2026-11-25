/**
 * Read every row of a query, 1000 at a time. PostgREST caps a response at the
 * project's max-rows (1000 by default) and says nothing when it does, so a
 * plain select on a growing table (reports, bookings, inquiries) silently
 * undercounts "Year" / "All time" views. `page(from, to)` must build the same
 * query each time with `.range(from, to)` and a stable `.order(...)`.
 */
const PAGE = 1000

/**
 * True when a PostgREST error only means "this table / column isn't there yet"
 * (a migration not applied). Pages degrade gracefully for that; any other error
 * is real and should reach the error boundary instead of rendering as zeros.
 */
export const isMissingSchema = (error: { code?: string; message?: string } | null | undefined) =>
  !!error && (error.code === '42P01' || error.code === '42703' || error.code === 'PGRST205' || error.code === 'PGRST200' || /does not exist|schema cache/i.test(error.message ?? ''))

/**
 * For reads a page's numbers depend on: a real failure throws (so the
 * (app)/error.tsx retry screen shows instead of misleading zeros); a missing
 * table / column passes, and the caller treats it as "nothing recorded yet".
 */
export function assertRead(label: string, error: { code?: string; message?: string } | null | undefined) {
  if (error && !isMissingSchema(error)) throw new Error(`${label}: ${error.message ?? 'read failed'}`)
}

export async function fetchAll<T>(
  page: (from: number, to: number) => PromiseLike<{ data: T[] | null; error: { message: string } | null }>,
): Promise<{ data: T[]; error: { message: string } | null }> {
  const rows: T[] = []
  for (let from = 0; ; from += PAGE) {
    const { data, error } = await page(from, from + PAGE - 1)
    if (error) return { data: rows, error }
    rows.push(...(data ?? []))
    if (!data || data.length < PAGE) return { data: rows, error: null }
  }
}
