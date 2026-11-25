/** v591's inspector colours (Khalid blue, Fahad purple, Abdullah green, …): light values are v591's own, with dark-theme tints. */
export const LANE_TONES = [
  { dot: 'bg-[#3b82c4]', pill: 'border-[#bfd5ef] bg-[#e6f1ff] text-[#245c94] dark:border-[#3b82c4]/45 dark:bg-[#3b82c4]/15 dark:text-[#9cc4ee]' },
  { dot: 'bg-[#8a5ac2]', pill: 'border-[#d9c4ef] bg-[#f2e9ff] text-[#68409b] dark:border-[#8a5ac2]/45 dark:bg-[#8a5ac2]/15 dark:text-[#cdb4f0]' },
  { dot: 'bg-[#36a267]', pill: 'border-[#bfe2cd] bg-[#e7f7ed] text-[#24764a] dark:border-[#36a267]/45 dark:bg-[#36a267]/15 dark:text-[#8fdcb1]' },
  { dot: 'bg-[#d0862a]', pill: 'border-[#f0d3b0] bg-[#fdf1e3] text-[#9a5a12] dark:border-[#d0862a]/45 dark:bg-[#d0862a]/15 dark:text-[#f2c38c]' },
  { dot: 'bg-[#c94c74]', pill: 'border-[#efc3d1] bg-[#fcebf1] text-[#9b2f52] dark:border-[#c94c74]/45 dark:bg-[#c94c74]/15 dark:text-[#f0a7bf]' },
  { dot: 'bg-[#1b9aaa]', pill: 'border-[#b5e0e6] bg-[#e6f6f8] text-[#16707c] dark:border-[#1b9aaa]/45 dark:bg-[#1b9aaa]/15 dark:text-[#8bd8e2]' },
] as const
export const toneOf = (i: number | undefined) => LANE_TONES[Math.max(0, i ?? 0) % LANE_TONES.length]

/**
 * Each inspector's colour, by v591's order: the manager first (blue), then
 * inspectors by name, trainees last — stable whichever day or tab is open.
 */
export function laneOrder(crew: { id: string; name: string; alpha: boolean; trainee: boolean }[]): Record<string, number> {
  const rank = (c: (typeof crew)[number]) => (c.alpha ? 0 : c.trainee ? 2 : 1)
  return Object.fromEntries(
    crew
      .slice()
      .sort((a, b) => rank(a) - rank(b) || a.name.localeCompare(b.name))
      .map((c, i) => [c.id, i]),
  )
}
