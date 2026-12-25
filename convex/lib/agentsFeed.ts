// What the agents read, turned into what their rules need. No Convex and no network in here (scripts/test-soldex-agents.ts).
import type { Snap } from './agents'
import { bestPairs, SOL_MINT, toCandles } from './market'

export type Seen = { mint: string; why: string }

type Raw = { dexId?: string; priceUsd?: string; priceNative?: string; quoteToken?: { address?: string } }
const onPumpSwap = (p: unknown): p is Raw => { const r = p as Raw | null; return !!r && r.dexId === 'pumpswap' && r.quoteToken?.address === SOL_MINT }

/** SOL's price in dollars, as these pools have it: the middle one, so a strange pool can't set it. 0 when none says. */
export function solPriceOf(pairs: unknown[]): number {
  const all = pairs.filter(onPumpSwap).map(p => Number(p.priceUsd) / Number(p.priceNative)).filter(n => Number.isFinite(n) && n > 0).sort((a, b) => a - b)
  return all.length ? all[Math.floor(all.length / 2)] : 0
}

/** Each coin's PumpSwap pool right now, as the rules read it. */
export function snapsOf(pairs: unknown[], now: number): Map<string, Snap & { pair: string }> {
  return new Map(bestPairs(pairs.filter(onPumpSwap)).map(d => [d.mint, {
    mint: d.mint, pair: d.pair, symbol: d.symbol, ...(d.icon ? { icon: d.icon } : {}), price: d.price, m5: d.change.m5, h1: d.change.h1, vol5: d.volume.m5, vol60: d.volume.h1,
    liquidity: d.liquidity, marketCap: d.marketCap, age: d.createdAt ? (now - d.createdAt) / 60_000 : 0, buys5: d.buys.m5, sells5: d.sells.m5,
  }]))
}

/** A coin's price each minute from `from` on, for `minutes` minutes. A minute without trades keeps the last price. Null when it's not known. */
export function pathOf(raw: unknown, from: number, minutes: number): number[] | null {
  const candles = toCandles(raw), at = new Map(candles.map(c => [Math.floor(c.time / 60), c.close]))
  let last = candles.filter(c => Math.floor(c.time / 60) <= from).pop()?.close ?? 0
  if (!last) return null
  const out: number[] = []
  for (let m = from; m < from + minutes; m++) { last = at.get(m) ?? last; out.push(Number(last.toPrecision(6))) }
  return out
}

/** A name people can read and nobody can hide things in. Empty when it isn't one. */
export function cleanName(raw: string): string {
  const s = raw.normalize('NFKC').replace(/\s+/g, ' ').trim()
  return /^[\p{L}\p{N}][\p{L}\p{N} _.-]{1,19}$/u.test(s) ? s : ''
}
