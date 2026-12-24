// Charts and trades come from Convex, which every visitor shares. When GeckoTerminal turns Convex away (it limits calls
// by address), the visitor's own browser asks it instead, on that visitor's own allowance.
import { TIMEFRAMES, toCandles, toTrades, type Candle, type Timeframe, type Trade } from '../../../convex/lib/market'

async function gecko(path: string): Promise<unknown> {
  const res = await fetch(`https://api.geckoterminal.com/api/v2/networks/solana/pools/${path}`, { signal: AbortSignal.timeout(12_000) })
  if (!res.ok) throw new Error(`GeckoTerminal answered ${res.status}`)
  return await res.json()
}

export const candlesOr = (shared: Promise<Candle[]>, pair: string, mint: string, timeframe: Timeframe) =>
  shared.catch(async () => {
    const { unit, aggregate } = TIMEFRAMES[timeframe]
    return toCandles(await gecko(`${pair}/ohlcv/${unit}?aggregate=${aggregate}&limit=300&currency=usd&token=${mint}`))
  })

export const tradesOr = (shared: Promise<Trade[]>, pair: string, mint: string) =>
  shared.catch(async () => toTrades(await gecko(`${pair}/trades`), mint))
