/** Browser live feeds for the multi-market desk. Falls back to replay when an upstream is down. */
import { PASSING } from '../../core/adapters'
import {
  applyTick, coinbaseBars, coinbaseFx, coinbaseTicker, dexPairs, frankfurterFx, geckoPairs, goldSpot,
  isStockSymbol, krakenBars, krakenTicker, launchQuote, pairSafety, quoteFromBars, yahooBars,
} from '../../core/feeds'
import type { Bar, FeedStatus, MarketKind, Quote } from '../../core/types'
import type { DexPair } from '../../core/feeds'

const MAJORS = [
  { symbol: 'BTC/USD', coinbase: 'BTC-USD', kraken: 'XXBTZUSD' },
  { symbol: 'ETH/USD', coinbase: 'ETH-USD', kraken: 'XETHZUSD' },
] as const

const FX = ['EUR/USD', 'GBP/USD', 'USD/JPY', 'XAU/USD'] as const
const STOCKS = ['NVDA', 'TSLA', 'AAPL', 'SPY', 'MSFT', 'AMZN', 'META', 'QQQ'] as const

export type DeskLive = {
  quotes: Quote[]
  feeds: Record<MarketKind, FeedStatus>
}

export type ScreenRow = DexPair & { feed: 'live' | 'replay' }

type Hist = Map<string, Bar[]>

async function getJson(url: string, ms = 6_000): Promise<unknown> {
  const res = await fetch(url, { headers: { accept: 'application/json' }, signal: AbortSignal.timeout(ms) })
  if (!res.ok) throw new Error(`${res.status}`)
  return await res.json()
}

async function first<T>(tries: (() => Promise<T | null>)[]): Promise<T | null> {
  for (const t of tries) {
    try { const v = await t(); if (v) return v } catch { /* next source */ }
  }
  return null
}

export async function loadMajors(hist: Hist, now = Date.now()): Promise<{ quotes: Quote[]; status: FeedStatus }> {
  const quotes: Quote[] = []
  let source = ''
  for (const m of MAJORS) {
    const tick = await first([
      async () => { const t = coinbaseTicker(await getJson(`https://api.exchange.coinbase.com/products/${m.coinbase}/ticker`)); return t ? { ...t, source: 'Coinbase' } : null },
      async () => { const t = krakenTicker(await getJson(`https://api.kraken.com/0/public/Ticker?pair=${m.kraken}`), m.kraken); return t ? { ...t, source: 'Kraken' } : null },
    ])
    if (!tick) continue
    source = tick.source
    let bars = hist.get(m.symbol) ?? []
    if (bars.length < 30) {
      const pulled = await first([
        async () => { const b = coinbaseBars(await getJson(`https://api.exchange.coinbase.com/products/${m.coinbase}/candles?granularity=60`)); return b.length ? b : null },
        async () => { const b = krakenBars(await getJson(`https://api.kraken.com/0/public/OHLC?pair=${m.kraken}&interval=1`), m.kraken); return b.length ? b : null },
      ])
      if (pulled) bars = pulled.slice(-120)
    }
    bars = applyTick(bars, tick.price, now, tick.volume)
    hist.set(m.symbol, bars)
    const spreadBps = tick.price > 0 ? ((tick.ask - tick.bid) / tick.price) * 10_000 : 2
    quotes.push(quoteFromBars('major', m.symbol, bars, { feed: 'live', source: tick.source, spreadBps: Math.max(0.4, spreadBps), liquidity: 12_000_000, buys: 20, sells: 18 }))
  }
  if (!quotes.length) return { quotes: [], status: { mode: 'replay', source: 'replay', at: now, why: 'Coinbase and Kraken did not answer.' } }
  return { quotes, status: { mode: 'live', source, at: now } }
}

export async function loadForex(hist: Hist, now = Date.now()): Promise<{ quotes: Quote[]; status: FeedStatus }> {
  const mids = await first([
    async () => { const fx = coinbaseFx(await getJson('https://api.coinbase.com/v2/exchange-rates?currency=USD')); return Object.keys(fx).length ? { fx, source: 'Coinbase FX' } : null },
    async () => { const fx = frankfurterFx(await getJson('https://api.frankfurter.dev/v2/rates?base=USD&quotes=EUR,GBP,JPY')); return Object.keys(fx).length ? { fx, source: 'Frankfurter' } : null },
    async () => {
      try {
        const y = yahooBars(await getJson('/desk/fx?pair=EURUSD'))
        return y ? { fx: { 'EUR/USD': y.price }, source: 'Yahoo FX' } : null
      } catch { return null }
    },
  ])
  const gold = await first([
    async () => { const p = goldSpot(await getJson('https://api.gold-api.com/price/XAU')); return p > 0 ? p : null },
  ])
  if (!mids && !(gold && gold > 0)) return { quotes: [], status: { mode: 'replay', source: 'replay', at: now, why: 'FX and gold feeds did not answer.' } }
  const quotes: Quote[] = []
  for (const symbol of FX) {
    const price = symbol === 'XAU/USD' ? (gold ?? 0) : (mids?.fx[symbol] ?? 0)
    if (!(price > 0)) continue
    let bars = hist.get(symbol) ?? []
    if (symbol !== 'XAU/USD' && bars.length < 20) {
      try {
        const y = yahooBars(await getJson(`/desk/fx?pair=${symbol.replace('/', '')}`))
        if (y?.bars.length) bars = y.bars.slice(-120)
      } catch { /* keep ticks */ }
    }
    bars = applyTick(bars, price, now, 1)
    hist.set(symbol, bars)
    quotes.push(quoteFromBars('forex', symbol, bars, { feed: 'live', source: symbol === 'XAU/USD' ? 'gold-api' : (mids?.source ?? 'fx') }))
  }
  if (!quotes.length) return { quotes: [], status: { mode: 'replay', source: 'replay', at: now, why: 'No FX mid arrived.' } }
  return { quotes, status: { mode: 'live', source: mids?.source ?? 'gold-api', at: now } }
}

export async function loadStocks(hist: Hist, now = Date.now()): Promise<{ quotes: Quote[]; status: FeedStatus }> {
  const quotes: Quote[] = []
  let source = ''
  const all = await Promise.all(STOCKS.map(symbol => first([
      async () => {
        const y = yahooBars(await getJson(`/desk/fx?pair=${symbol}`))
        return y ? { ...y, source: 'Yahoo' } : null
      },
      async () => {
        const pairs = dexPairs(await getJson(`https://api.dexscreener.com/latest/dex/search?q=${symbol}`), 'robinhood').filter(p => p.symbol.toUpperCase() === symbol)
        const best = pairs.sort((a, b) => b.liquidity - a.liquidity)[0]
        return best ? { price: best.price, bars: [] as Bar[], source: 'DexScreener stock' } : null
      },
    ])))
  for (const [i, symbol] of STOCKS.entries()) {
    const pulled = all[i]
    if (!pulled) continue
    source = pulled.source
    let bars = pulled.bars.length ? pulled.bars.slice(-120) : (hist.get(symbol) ?? [])
    bars = applyTick(bars, pulled.price, now, 1)
    hist.set(symbol, bars)
    quotes.push(quoteFromBars('stock', symbol, bars, { feed: 'live', source: pulled.source, liquidity: 6_000_000, spreadBps: 6, buys: 18, sells: 16 }))
  }
  if (!quotes.length) return { quotes: [], status: { mode: 'replay', source: 'replay', at: now, why: 'Stock quotes did not answer.' } }
  return { quotes, status: { mode: 'live', source, at: now } }
}

function pickLaunch(pairs: DexPair[]) {
  const seen = new Set<string>()
  return pairs
    .filter(p => p.chain === 'robinhood' || p.mint.startsWith('0x'))
    .filter(p => !isStockSymbol(p.symbol))
    .sort((a, b) => b.volume - a.volume || b.liquidity - a.liquidity)
    .filter(p => { const k = p.mint.toLowerCase(); if (seen.has(k)) return false; seen.add(k); return true })
    .slice(0, 8)
}

export async function loadLaunchpads(hist: Hist, now = Date.now()): Promise<{ quotes: Quote[]; status: FeedStatus; rows: ScreenRow[] }> {
  const found = await first([
    async () => {
      const [hood, pons, flap] = await Promise.all([
        getJson('https://api.dexscreener.com/latest/dex/search?q=robinhood').catch(() => null),
        getJson('https://api.dexscreener.com/latest/dex/search?q=pons').catch(() => null),
        getJson('https://api.dexscreener.com/latest/dex/search?q=flap').catch(() => null),
      ])
      const rows = [...dexPairs(hood, 'robinhood'), ...dexPairs(pons, 'robinhood'), ...dexPairs(flap, 'robinhood')]
      return rows.length ? { rows, source: 'DexScreener' } : null
    },
    async () => {
      const rows = geckoPairs(await getJson('https://api.geckoterminal.com/api/v2/networks/robinhood/trending_pools?page=1'))
      return rows.length ? { rows, source: 'GeckoTerminal' } : null
    },
    async () => {
      const rows = geckoPairs(await getJson('https://api.geckoterminal.com/api/v2/networks/robinhood/pools?page=1'))
      return rows.length ? { rows, source: 'GeckoTerminal' } : null
    },
  ])
  if (!found) return { quotes: [], status: { mode: 'replay', source: 'replay', at: now, why: 'Robinhood Chain pairs did not answer.' }, rows: [] }
  const picked = pickLaunch(found.rows)
  const quotes: Quote[] = []
  for (const pair of picked) {
    let bars = hist.get(pair.mint) ?? []
    bars = applyTick(bars, pair.price, now, pair.volume)
    hist.set(pair.mint, bars)
    quotes.push(launchQuote(pair, bars, pairSafety(pair), 'live', found.source))
  }
  const stockRows = found.rows.filter(p => isStockSymbol(p.symbol)).map(p => ({ ...p, feed: 'live' as const }))
  return {
    quotes,
    status: quotes.length ? { mode: 'live', source: found.source, at: now } : { mode: 'replay', source: 'replay', at: now, why: 'No Robinhood Chain launchpad coin arrived.' },
    rows: [...picked, ...stockRows].map(p => ({ ...p, feed: 'live' as const })),
  }
}

export function replaySlice(all: Quote[], kind: MarketKind): Quote[] {
  return all.filter(q => q.market === kind).map(q => ({ ...q, feed: 'replay', source: 'replay', safety: q.market === 'launchpad' ? (q.safety ?? PASSING) : q.safety }))
}

export function replayScreen(): ScreenRow[] {
  return [
    { mint: '0xponsreplay000000000000000000000000000001', symbol: 'PONS', dex: 'pons', chain: 'robinhood', launchpad: 'PONS', price: 0.024, liquidity: 180_000, volume: 42_000, buys: 40, sells: 18, buys5: 12, sells5: 4, buyers5: 9, change5: 1.2, change60: 6.4, ageMin: 180, stage: 'bonding', explorer: '', feed: 'replay' },
    { mint: '0xflapreplay000000000000000000000000000002', symbol: 'FLAP', dex: 'flap', chain: 'robinhood', launchpad: 'Flap', price: 0.011, liquidity: 96_000, volume: 21_000, buys: 22, sells: 11, buys5: 8, sells5: 3, buyers5: 6, change5: -0.4, change60: 2.1, ageMin: 420, stage: 'graduated', explorer: '', feed: 'replay' },
    { mint: '0xnvda000000000000000000000000000000000003', symbol: 'NVDA', dex: 'uniswap', chain: 'robinhood', launchpad: 'Uniswap v4', price: 140, liquidity: 2_400_000, volume: 800_000, buys: 90, sells: 70, buys5: 10, sells5: 8, buyers5: 8, change5: 0.2, change60: 1.1, ageMin: 8_000, stage: 'pool', explorer: '', feed: 'replay' },
  ]
}
