// A coin's trades straight from Solana: the pool's newest transactions, read by the visitor's own browser a second or two
// after they land. The reading itself is in api/_solSwaps.ts. GeckoTerminal adds older trades and
// chart history, and takes over for pools this can't read.
import { useEffect, useMemo, useState } from 'react'
import { SOL_USDC } from '../../../api/_solCore'
import { loadSolSwaps, watchSolSwaps, type SolPoolMeta, type SolSwap as Swap } from '../../../api/_solSwaps'
import { SOL_MINT, TIMEFRAMES, type Candle, type Timeframe, type Trade } from '../../../convex/lib/market'

/** Newest trades kept on a coin's page. */
const KEEP = 150
/** How often a pool is asked for new trades. A transaction is ~4 KB, so this stays light on a slow line. */
const EVERY_MS = 2_000

export type { Swap }

/** The pool to watch, or null when its other coin has no dollar price here. */
export function poolOf(t: { pair: string; mint: string; quote: string }): SolPoolMeta | null {
  const quoteMint = { SOL: SOL_MINT, USDC: SOL_USDC }[t.quote]
  return t.pair && quoteMint ? { pool: t.pair, mint: t.mint, quoteMint } : null
}

const middle = (xs: number[]) => [...xs].sort((a, b) => a - b)[xs.length >> 1]

/** Swaps as trades in dollars, newest first. One far off the trades around it is left out: its transaction did more than
 *  one swap, so what moved isn't a price. */
export function toDollars(swaps: Swap[], quoteUsd: number): Trade[] {
  if (!(quoteUsd > 0)) return []
  const list = [...swaps].sort((a, b) => b.time - a.time)
  return list.flatMap((s, i) => {
    const near = (from: number, to: number) => list.slice(Math.max(0, from), Math.max(0, to)).map(x => x.price)
    const sides = [near(i - 5, i), near(i + 1, i + 6)].filter(x => x.length >= 2)
    // A real move agrees with the trades on at least one side of it.
    if (sides.length && sides.every(x => { const r = s.price / middle(x); return r > 1.6 || r < 1 / 1.6 })) return []
    return [{ id: s.id, at: s.time, side: s.kind, usd: s.quoteAmount * quoteUsd, price: s.price * quoteUsd, amount: s.tokenAmount, wallet: s.maker ?? '', tx: s.txHash }]
  })
}

/** Whether a pool's trades agree with the coin's price from elsewhere. If they don't, they aren't shown. */
export function agrees(trades: Trade[], price: number): boolean {
  if (!trades.length) return false
  const r = middle(trades.slice(0, 9).map(t => t.price)) / price
  return !(price > 0) || (r > 0.5 && r < 2)
}

/** Live trades on top of GeckoTerminal's, each transaction once, newest first. */
export function mergeTrades(live: Trade[], older: Trade[]): Trade[] {
  const seen = new Set(live.map(t => t.tx))
  return [...live, ...older.filter(t => !seen.has(t.tx))].sort((a, b) => b.at - a.at).slice(0, KEEP)
}

const SECONDS = { minute: 60, hour: 3_600, day: 86_400 }

/** Candles brought up to now with live trades: the last one moved, and newer ones added. Without any history, the trades
 *  make the whole chart. */
export function liveCandles(history: Candle[], trades: Trade[], frame: Timeframe): Candle[] {
  const { unit, aggregate } = TIMEFRAMES[frame]
  const size = SECONDS[unit] * aggregate
  const out = history.slice()
  const last = out[out.length - 1]
  for (const t of [...trades].sort((a, b) => a.at - b.at)) {
    const time = Math.floor(t.at / 1000 / size) * size
    const c = out[out.length - 1]
    if (c && time < c.time) continue
    if (c && time === c.time) {
      // GeckoTerminal's own volume already counts trades in its last candle.
      out[out.length - 1] = { ...c, high: Math.max(c.high, t.price), low: Math.min(c.low, t.price), close: t.price, volume: c.time === last?.time ? c.volume : c.volume + t.usd }
    } else {
      const open = c?.close ?? t.price
      out.push({ time, open, high: Math.max(open, t.price), low: Math.min(open, t.price), close: t.price, volume: t.usd })
    }
  }
  return out
}

/** A coin's live trades while its page is open. Empty when the pool can't be read from Solana. */
export function useLiveTrades(t: { pair: string; mint: string; quote: string; price: number }, solUsd: number): Trade[] {
  const [state, setState] = useState<{ pair: string; swaps: Swap[] }>({ pair: '', swaps: [] })
  const pool = poolOf(t)
  const key = pool ? `${pool.pool}:${pool.mint}:${pool.quoteMint}` : ''
  useEffect(() => {
    if (!pool) return
    let live = true
    let stop = () => {}
    let timer: ReturnType<typeof setTimeout> | undefined
    const add = (fresh: Swap[]) => {
      if (live) setState(s => {
        const had = s.pair === pool.pool ? s.swaps : []
        const ids = new Set(had.map(x => x.id))
        return { pair: pool.pool, swaps: [...fresh.filter(x => !ids.has(x.id)), ...had].sort((a, b) => b.time - a.time).slice(0, KEEP) }
      })
    }
    const start = (tries: number) => {
      loadSolSwaps(pool).then(({ swaps, newest }) => {
        if (!live) return
        add(swaps)
        stop = watchSolSwaps(pool, newest, swaps.map(s => s.txHash), add, EVERY_MS)
      }, e => {
        console.warn('live trades not read', e)
        if (live) timer = setTimeout(() => start(tries + 1), Math.min(30_000, 2_000 * 2 ** tries))
      })
    }
    start(0)
    return () => { live = false; stop(); clearTimeout(timer) }
  }, [key])

  const usd = pool?.quoteMint === SOL_MINT ? solUsd : 1
  const trades = useMemo(() => (state.pair === t.pair ? toDollars(state.swaps, usd) : []), [state, t.pair, usd])
  return agrees(trades, t.price) ? trades : NONE
}
const NONE: Trade[] = []
