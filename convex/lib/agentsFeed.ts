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

/** What a coin is called in the kept prices: enough letters to tell a few hundred coins apart. */
export const short = (mint: string) => mint.slice(0, 10)
export type Minute = { at: number; prices: Record<string, number> }
/**
 * A signal's path from the prices the crew itself saw, minute by minute: the ones agents really trade at. A minute the crew
 * missed keeps the last price. A coin nobody can price for `lost` of the crew's looks is worth nothing, as it is for an
 * agent holding it. Null when the crew looked too rarely to say: over 10 minutes apart, or not yet at the end.
 */
export function seenPath(call: { mint: string; at: number; price: number }, looks: Minute[], minutes: number, lost = 30): number[] | null {
  const key = short(call.mint), out = [Number(call.price.toPrecision(6))]
  let last = out[0], gone = 0, before = 0
  for (const l of looks) {
    const i = Math.round((l.at - call.at) / 60_000)
    if (i < 1 || i <= before) continue
    if (i - before > 10) return null
    const p = l.prices[key]
    if (p > 0) { while (out.length < i) out.push(last); last = p; gone = 0 } else { while (out.length < i) out.push(last); if (++gone >= lost) last = 0 }
    out.push(last)
    before = i
    if (i >= minutes - 1) return out.slice(0, minutes)
  }
  return null
}

/** Due signals, gathered so that one question to the price service answers as many as it can: each coin's together, oldest coin first.
 *  `from` and `minutes` cover them all, in one answer of at most `most` minutes. */
export function together<T extends { pair: string; at: number }>(calls: T[], minutes: number, coins: number, most = 990): { pair: string; from: number; minutes: number; calls: T[] }[] {
  const out = new Map<string, { pair: string; from: number; minutes: number; calls: T[] }>()
  for (const c of [...calls].sort((a, b) => a.at - b.at)) {
    const start = Math.floor(c.at / 60_000), had = out.get(c.pair)
    if (!had) { if (out.size < coins) out.set(c.pair, { pair: c.pair, from: start, minutes, calls: [c] }) }
    else if (start + minutes - had.from <= most) { had.minutes = start + minutes - had.from; had.calls.push(c) }
  }
  return [...out.values()]
}

/** A name people can read and nobody can hide things in. Empty when it isn't one. */
export function cleanName(raw: string): string {
  const s = raw.normalize('NFKC').replace(/\s+/g, ' ').trim()
  return /^[\p{L}\p{N}][\p{L}\p{N} _.-]{1,19}$/u.test(s) ? s : ''
}
