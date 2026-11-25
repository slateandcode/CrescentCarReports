/**
 * Shown the instant a page link is clicked, while the server renders the new
 * page. Without it the old page sat frozen until every query had returned,
 * which read as lag. Next also prefetches this shell for links in view, so it
 * appears with no round-trip at all. The top bar (layout) stays in place.
 */
export default function AppLoading() {
  const block = 'animate-pulse rounded-card-lg bg-card'
  return (
    <div aria-busy="true" aria-label="Loading" className="space-y-5">
      <div className="space-y-2.5 pt-1">
        <div className="h-3 w-28 animate-pulse rounded bg-subtle" />
        <div className="h-7 w-52 animate-pulse rounded-lg bg-subtle" />
      </div>
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        {[0, 1, 2, 3].map((i) => (
          <div key={i} className={`${block} h-[104px] border border-border`} />
        ))}
      </div>
      <div className="grid gap-3 lg:grid-cols-3">
        <div className={`${block} h-72 border border-border lg:col-span-2`} />
        <div className={`${block} h-72 border border-border`} />
      </div>
    </div>
  )
}
