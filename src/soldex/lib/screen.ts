// What the screener shows: which coins, in which order.
import { heat, type Row, type Windows } from '../../../convex/lib/market'

export type Frame = keyof Windows
export const FRAMES: { id: Frame; label: string }[] = [
  { id: 'm5', label: '5m' }, { id: 'h1', label: '1h' }, { id: 'h6', label: '6h' }, { id: 'h24', label: '24h' },
]

export type SortKey = 'heat' | 'price' | 'age' | 'txns' | 'volume' | 'm5' | 'h1' | 'h6' | 'h24' | 'liquidity' | 'marketCap'
export type Sort = { key: SortKey; dir: 'asc' | 'desc' }

export const VIEWS = {
  trending: { label: 'Trending', sort: { key: 'heat', dir: 'desc' } },
  volume: { label: 'Top volume', sort: { key: 'volume', dir: 'desc' } },
  gainers: { label: 'Gainers', sort: { key: 'h24', dir: 'desc' } },
  new: { label: 'New pairs', sort: { key: 'age', dir: 'asc' } },
} as const satisfies Record<string, { label: string; sort: Sort }>
export type View = keyof typeof VIEWS

export type Filters = { liquidity: number; volume: number; maxAgeHours: number; launchpad: string }
export const NO_FILTERS: Filters = { liquidity: 0, volume: 0, maxAgeHours: 0, launchpad: '' }

/** Gainers and New follow the timeframe where that makes sense: gainers rank by the frame's own change. */
export const viewSort = (view: View, frame: Frame): Sort => (view === 'gainers' ? { key: frame, dir: 'desc' } : VIEWS[view].sort)

/** The launchpads these coins came from, the one with most coins first. */
export function launchpadsOf(rows: { launchpad?: string }[]): string[] {
  const count = new Map<string, number>()
  for (const r of rows) if (r.launchpad) count.set(r.launchpad, (count.get(r.launchpad) ?? 0) + 1)
  return [...count].sort((a, b) => b[1] - a[1]).map(([name]) => name)
}

function valueOf(r: Row, key: SortKey, frame: Frame, now: number): number {
  switch (key) {
    case 'heat': return heat(r)
    case 'price': return r.price
    // A coin with no known creation time sorts as the oldest.
    case 'age': return r.createdAt ? now - r.createdAt : Number.MAX_SAFE_INTEGER
    case 'txns': return r.buys[frame] + r.sells[frame]
    case 'volume': return r.volume[frame]
    case 'liquidity': return r.liquidity
    case 'marketCap': return r.marketCap
    default: return r.change[key]
  }
}

export function screen(rows: Row[], sort: Sort, frame: Frame, f: Filters, now = Date.now()): Row[] {
  const sign = sort.dir === 'desc' ? -1 : 1
  return rows
    .filter(r => !f.launchpad || r.launchpad === f.launchpad)
    .filter(r => r.liquidity >= f.liquidity && r.volume[frame] >= f.volume && (!f.maxAgeHours || (r.createdAt > 0 && now - r.createdAt <= f.maxAgeHours * 3_600_000)))
    .map(r => ({ r, v: valueOf(r, sort.key, frame, now) }))
    .sort((a, b) => sign * (a.v - b.v) || b.r.volume.h24 - a.r.volume.h24)
    .map(x => x.r)
}
