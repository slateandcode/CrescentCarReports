/**
 * Reserves the semibold width so a label getting bolder when selected doesn't
 * nudge its neighbours sideways (e.g. while a segmented pill is sliding).
 */
export function SteadyLabel({ children }: { children: string }) {
  return (
    <span className="grid">
      <span className="col-start-1 row-start-1">{children}</span>
      <span aria-hidden className="invisible col-start-1 row-start-1 h-0 font-semibold">
        {children}
      </span>
    </span>
  )
}
