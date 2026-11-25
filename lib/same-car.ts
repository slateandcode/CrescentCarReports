/**
 * One car is one inspection, however many reports describe it: a trainee
 * shadowing the inspector, two inspectors on the same car, or a report redone
 * the next day all count once. Shared by Home / P&L (cars inspected), Alpha
 * (one billable job per car) and Operating costs (fuel per inspection), so the
 * whole app counts cars the same way.
 *
 * Rule: reports of the same car dated within SAME_JOB_DAYS of each other are
 * one inspection. Two reports are the same car when their VINs match, or when
 * their plates match and at least one of them has no VIN (an inspector who
 * typed VIN + plate and a trainee who typed only the plate still pair; two
 * different VINs never do). The same car weeks later is a new inspection (a
 * returning customer). A report with neither VIN nor plate stands alone.
 */
export const SAME_JOB_DAYS = 2

export interface CarFacts {
  vin: string | null | undefined
  plate: string | null | undefined
  /** YYYY-MM-DD */
  date: string
}

const clean = (s: string | null | undefined) => (s ?? '').replace(/[^0-9a-z]/gi, '').toUpperCase()

/** The car's identity: its VIN, else its plate; null when neither was entered. */
export function carIdentity(vin: string | null | undefined, plate: string | null | undefined): string | null {
  const v = clean(vin)
  if (v.length >= 11) return `vin:${v}`
  const p = clean(plate)
  return p.length >= 3 ? `plate:${p}` : null
}

const vinKey = (vin: string | null | undefined) => {
  const v = clean(vin)
  return v.length >= 11 ? v : null
}
const plateKey = (plate: string | null | undefined) => {
  const p = clean(plate)
  return p.length >= 3 ? p : null
}

/** Whether two reports describe the same car (ignores dates). */
export function sameCar(a: Omit<CarFacts, 'date'>, b: Omit<CarFacts, 'date'>): boolean {
  const [va, vb, pa, pb] = [vinKey(a.vin), vinKey(b.vin), plateKey(a.plate), plateKey(b.plate)]
  if (va && vb) return va === vb
  return Boolean(pa && pb && pa === pb)
}

const dayNumber = (d: string) => Date.parse(`${d}T00:00:00Z`) / 86_400_000

/** Groups rows into inspections (each group = one car, one job), oldest report first. */
export function groupSameCar<T>(rows: T[], facts: (r: T) => CarFacts): T[][] {
  const nodes = rows.map((row) => {
    const f = facts(row)
    return { row, date: f.date, day: dayNumber(f.date), vin: vinKey(f.vin), plate: plateKey(f.plate) }
  })
  // Union-find over the reports: join neighbours (by date) that share a VIN, or a
  // plate when one side has no VIN, and are within SAME_JOB_DAYS of each other.
  const parent = nodes.map((_, i) => i)
  const find = (i: number): number => (parent[i] === i ? i : (parent[i] = find(parent[i])))
  const join = (a: number, b: number) => {
    parent[find(a)] = find(b)
  }
  const link = (key: (n: (typeof nodes)[number]) => string | null, ok: (a: (typeof nodes)[number], b: (typeof nodes)[number]) => boolean) => {
    const byKey = new Map<string, number[]>()
    nodes.forEach((n, i) => {
      const k = key(n)
      if (k) byKey.set(k, [...(byKey.get(k) ?? []), i])
    })
    for (const idx of byKey.values()) {
      idx.sort((a, b) => nodes[a].date.localeCompare(nodes[b].date))
      for (let i = 1; i < idx.length; i++) {
        // Chain to the nearest earlier report this one may join.
        for (let j = i - 1; j >= 0; j--) {
          const [a, b] = [nodes[idx[j]], nodes[idx[i]]]
          if (b.day - a.day > SAME_JOB_DAYS) break
          if (ok(a, b)) {
            join(idx[j], idx[i])
            break
          }
        }
      }
    }
  }
  link((n) => n.vin, () => true)
  link((n) => n.plate, (a, b) => !a.vin || !b.vin || a.vin === b.vin)

  const groups = new Map<number, (typeof nodes)[number][]>()
  nodes.forEach((n, i) => {
    const root = find(i)
    groups.set(root, [...(groups.get(root) ?? []), n])
  })
  return [...groups.values()].map((g) => g.sort((a, b) => a.date.localeCompare(b.date)).map((n) => n.row))
}
