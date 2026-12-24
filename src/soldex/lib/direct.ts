// Charts and trades come from Convex, which every visitor shares. When GeckoTerminal turns Convex away (it limits calls
// by address), the visitor's own browser asks it instead, on that visitor's own allowance.
import { bestPairs, TIMEFRAMES, toCandles, toTrades, type Candle, type Detail, type Timeframe, type Trade } from '../../../convex/lib/market'

/** A coin's page from whichever answers first: Convex, or DexScreener asked straight from this browser. Null means Convex
 *  found no pool; it fails only when both do. */
export function detailFirst(shared: Promise<Detail | null>, mint: string, ask: typeof fetch = fetch): Promise<Detail | null> {
  const own = (async () => {
    const res = await ask(`https://api.dexscreener.com/tokens/v1/solana/${mint}`, { signal: AbortSignal.timeout(12_000) })
    const pairs: unknown = res.ok ? await res.json() : null
    return (Array.isArray(pairs) ? bestPairs(pairs) : []).find(d => d.mint === mint) ?? null
  })().catch(() => null)
  return new Promise((done, fail) => {
    own.then(d => { if (d) done(d) })
    // DexScreener lists a coin a little after its launch, so only Convex can say there is no pool.
    shared.then(done, e => own.then(d => (d ? done(d) : fail(e))))
  })
}

async function gecko(path: string): Promise<unknown> {
  const res = await fetch(`https://api.geckoterminal.com/api/v2/networks/solana/pools/${path}`, { signal: AbortSignal.timeout(12_000) })
  if (!res.ok) throw new Error(`GeckoTerminal answered ${res.status}`)
  return await res.json()
}

/** The shared answer, unless it fails or takes over `patience` ms: then this browser asks too, and the first good one wins. */
export function orOwn<T>(shared: Promise<T>, own: () => Promise<T>, patience = 1_200): Promise<T> {
  return new Promise((done, fail) => {
    let asked = false
    let failed = 0
    const bad = (e: unknown) => { if (++failed === 2) fail(e) }
    const ask = () => { if (!asked) { asked = true; own().then(done, bad) } }
    const timer = setTimeout(ask, patience)
    shared.then(v => { clearTimeout(timer); done(v) }, e => { clearTimeout(timer); bad(e); ask() })
  })
}

export const candlesOr = (shared: Promise<Candle[]>, pair: string, mint: string, timeframe: Timeframe) =>
  orOwn(shared, async () => {
    const { unit, aggregate } = TIMEFRAMES[timeframe]
    return toCandles(await gecko(`${pair}/ohlcv/${unit}?aggregate=${aggregate}&limit=300&currency=usd&token=${mint}`))
  })

export const tradesOr = (shared: Promise<Trade[]>, pair: string, mint: string) =>
  orOwn(shared, async () => toTrades(await gecko(`${pair}/trades`), mint))
