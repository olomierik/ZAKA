// The terminal's prices: the board of every pair, and one pair's candles. Both from /desk/fx (netlify/soldex-edge/desk-fx.ts).
import { yahooBars } from '../../core/feeds'
import { daysOf } from '../../core/daily'
import { joined, pairOf } from '../../core/terminal'
import type { Bar } from '../../core/types'

export const FRAMES = [{ id: '5m', name: '5m', ms: 300_000, says: '5 minutes' }, { id: '15m', name: '15m', ms: 900_000, says: '15 minutes' }, { id: '1h', name: '1H', ms: 3_600_000, says: '1 hour' }, { id: '4h', name: '4H', ms: 14_400_000, says: '4 hours' }, { id: '1d', name: '1D', ms: 86_400_000, says: '1 day' }] as const
export type Frame = (typeof FRAMES)[number]['id']
/** [price, percent since the day before, when it last traded] */
export type Board = Record<string, [number, number, number]>

/** `what`: what the answer has to be for. An answer to another question is refused. */
export const get = async (query: string, what: string): Promise<unknown> => {
  const r = await fetch(`/desk/fx?${query}`, { headers: { accept: 'application/json' }, signal: AbortSignal.timeout(12_000) })
  if (!r.ok) throw new Error(`prices answered ${r.status}`)
  if (r.headers.get('x-desk') !== what) throw new Error('prices for something else came back')
  return r.json()
}
export const slash = (pair: string) => pair.slice(0, -3) + '/' + pair.slice(-3)

export async function loadBoard(): Promise<Board> {
  const raw = await get('board=1', 'board') as Record<string, unknown>
  return Object.fromEntries(Object.entries(raw).flatMap(([k, v]) => (Array.isArray(v) && v.length === 3 && v.every(n => Number.isFinite(n)) && v[0] > 0 && pairOf(slash(k)) ? [[slash(k), v as [number, number, number]]] : [])))
}

export async function loadBars(symbol: string, frame: Frame): Promise<Bar[]> {
  const f = FRAMES.find(x => x.id === frame)!, p = pairOf(symbol)
  const name = symbol.replace('/', ''), asks = frame === '1d' ? 'days' : frame === '4h' ? '1h' : frame
  const got = yahooBars(await get(`pair=${name}&${asks === 'days' ? 'days=1' : `frame=${asks}`}`, `${name} ${asks}`))
  if (!got?.bars.length || !p) throw new Error('no candles')
  // On holidays Yahoo leaves the newest candle's close out. Its last real trade says where that candle ended.
  const c = got.price, at = got.at ?? 0, bars = c > 0 && at >= got.bars[got.bars.length - 1].t ? [...got.bars, { t: at, o: c, h: c, l: c, c, v: 0 }] : got.bars
  return frame === '1d' ? daysOf(p.market, symbol, bars) : joined(bars, f.ms)
}
