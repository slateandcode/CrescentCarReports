/** A part of the page under its own slim title bar ("Charts", "What if"). Always open. */
export function Section({ title, sub, children }: { title: string; sub: string; children: React.ReactNode }) {
  return (
    <section>
      <div className="rounded-card-lg border border-border bg-card px-5 py-3 sm:px-[22px]">
        <h2 className="text-[14px] font-semibold text-text-primary">{title}</h2>
        <p className="text-[12px] leading-snug text-text-secondary">{sub}</p>
      </div>
      <div className="mt-5 space-y-6 sm:space-y-8">{children}</div>
    </section>
  )
}
