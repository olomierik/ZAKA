/** Normalized markets and cost models. Brokers are interfaces only: nothing here places a live order. */
import type { Bar, MarketKind, Quote, Safety } from './types'
import { thinMarket } from './types'

export type MarketAdapter = {
  kind: MarketKind
  symbols: string[]
  feeBps: (q: Quote) => number
  slipBps: (q: Quote, notional: number) => number
}

export type BrokerAdapter = {
  name: 'OANDA' | 'Capital.com' | 'Deriv' | 'paper'
  ready: boolean
}

export const BROKERS: BrokerAdapter[] = [
  { name: 'paper', ready: true },
  { name: 'OANDA', ready: false },
  { name: 'Capital.com', ready: false },
  { name: 'Deriv', ready: false },
]

const launchFee = (q: Quote) => (q.liquidity < 50_000 ? 125 : q.liquidity < 250_000 ? 80 : 45)
const launchSlip = (q: Quote, n: number) => (q.liquidity > 0 ? Math.min(400, (n / (q.liquidity / 2)) * 10_000) : 400)

export const ADAPTERS: Record<MarketKind, MarketAdapter> = {
  launchpad: { kind: 'launchpad', symbols: ['PONS/ETH', 'FLAP/ETH', 'DOPPLER/ETH'], feeBps: launchFee, slipBps: launchSlip },
  stock: {
    kind: 'stock', symbols: ['NVDA', 'TSLA', 'AAPL', 'SPY', 'MSFT', 'AMZN', 'META', 'QQQ'],
    feeBps: () => 8,
    slipBps: (q, n) => 4 + (q.liquidity > 0 ? (n / q.liquidity) * 4_000 : 16),
  },
  forex: {
    kind: 'forex', symbols: ['EUR/USD', 'GBP/USD', 'USD/JPY', 'XAU/USD'],
    feeBps: () => 0,
    slipBps: (q) => Math.max(q.spreadBps, q.symbol === 'XAU/USD' ? 8 : 1.2),
  },
  major: {
    kind: 'major', symbols: ['BTC/USD', 'ETH/USD'],
    feeBps: () => 10,
    slipBps: (q, n) => 2 + (q.liquidity > 0 ? (n / q.liquidity) * 5_000 : 20),
  },
}

export function sessionOf(at: number): Quote['session'] {
  const h = new Date(at).getUTCHours()
  if (h >= 12 && h < 16) return 'overlap'
  if (h >= 7 && h < 16) return 'london'
  if (h >= 12 && h < 21) return 'newyork'
  if (h >= 0 && h < 7) return 'asia'
  return 'closed'
}

export function quoteOf(market: MarketKind, symbol: string, bars: Bar[], extra: Partial<Quote> = {}): Quote {
  const last = bars[bars.length - 1], prev5 = bars[Math.max(0, bars.length - 6)], prev60 = bars[Math.max(0, bars.length - 61)]
  const price = last?.c ?? 0
  const spreadBps = market === 'forex' ? (symbol === 'XAU/USD' ? 12 : 1.4) : market === 'major' ? 2 : market === 'stock' ? 6 : 35
  const half = price * (spreadBps / 20_000)
  const extraClean = Object.fromEntries(Object.entries(extra).filter(([, v]) => v !== undefined)) as Partial<Quote>
  return {
    market, symbol, price, bid: price - half, ask: price + half, spreadBps,
    liquidity: extra.liquidity ?? (thinMarket(market) ? 180_000 : market === 'stock' ? 4_000_000 : 8_000_000),
    volume: last?.v ?? 0,
    buys: extra.buys ?? 12, sells: extra.sells ?? 9,
    change5: prev5?.c ? (price / prev5.c - 1) * 100 : 0,
    change60: prev60?.c ? (price / prev60.c - 1) * 100 : 0,
    ageMin: extra.ageMin ?? 600,
    session: sessionOf(last?.t ?? Date.now()),
    bars, safety: extra.safety, ...extraClean,
  }
}

export const PASSING: Safety = { mint: 'nobody', freeze: 'nobody', sellTried: 3, sellWorked: 3, top1: 5, creator: 1, lpFixed: 100, lpHow: 'launchpad', taxSell: 0 }
