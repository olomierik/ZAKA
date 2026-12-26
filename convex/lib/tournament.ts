// The weekly tournament's rules: when it runs, how agents are counted and who gets a place. No Convex and no network in here.
import type { Strategy } from './agents'

const DAY = 86_400_000
/** Finished trades an agent needs before it gets a place. One lucky trade shouldn't win a week. */
export const PLACE = 5
/** Days a tournament lasts at the least. One that would be shorter runs through the next week as well. */
const SHORTEST = 4

/** When a tournament that starts now ends: midnight UTC as a Monday begins. */
export function endOf(now: number): number {
  const day = new Date(now).getUTCDay(), today = Math.floor(now / DAY) * DAY
  const monday = today + ((8 - day) % 7 || 7) * DAY
  return monday - now < SHORTEST * DAY ? monday + 7 * DAY : monday
}

export type Row = {
  agent: string; name: string; face: number; strategy: Strategy
  /** Percent since it entered, and its finished trades since then. */
  percent: number; trades: number; won: number
  running: boolean
  /** ArcSense's own: shown to compare with, never given a place. */
  house?: boolean
  /** Deleted by its owner. Its last result stays. */
  gone?: boolean
  place?: number
}

/** Best first, with places for people's agents that have traded enough. A tie goes to the one that traded more, and one level with luck isn't under it. */
export function standings(rows: Omit<Row, 'place'>[]): Row[] {
  let place = 0
  return [...rows].sort((a, b) => b.percent - a.percent || Number(a.strategy === 'random') - Number(b.strategy === 'random') || b.trades - a.trades || a.name.localeCompare(b.name)).map(r => (r.house || r.gone || r.trades < PLACE ? { ...r } : { ...r, place: ++place }))
}

export const nth = (n: number) => `${n}${n % 100 >= 11 && n % 100 <= 13 ? 'th' : ['th', 'st', 'nd', 'rd'][n % 10] ?? 'th'}`
