/**
 * Placeholder page shown the instant a link is tapped, while the server builds
 * the real page (loading.tsx files). 'detail' = a report, booking or person;
 * 'list' = rows. The top bar and bottom nav stay in place around it.
 */
export function PageSkeleton({ variant = 'detail' }: { variant?: 'detail' | 'list' }) {
  const block = 'animate-pulse rounded-card-lg border border-border bg-card'
  return (
    <div aria-busy="true" aria-label="Loading" className="space-y-5">
      <div className="space-y-2.5 pt-1">
        <div className="h-3 w-24 animate-pulse rounded bg-subtle" />
        <div className="h-7 w-56 max-w-full animate-pulse rounded-lg bg-subtle" />
        <div className="h-3.5 w-72 max-w-full animate-pulse rounded bg-subtle" />
      </div>
      {variant === 'detail' ? (
        <div className="grid gap-3 lg:grid-cols-3">
          <div className="space-y-3 lg:col-span-2">
            <div className={`${block} h-44`} />
            <div className={`${block} h-64`} />
          </div>
          <div className={`${block} h-72`} />
        </div>
      ) : (
        <div className="space-y-2.5">
          {[0, 1, 2, 3, 4, 5].map((i) => (
            <div key={i} className={`${block} h-[72px]`} />
          ))}
        </div>
      )}
    </div>
  )
}
