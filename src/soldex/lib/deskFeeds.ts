/** Real prices for the desk: days for crypto, forex and stocks, and what Robinhood Chain coins are doing now. */
import { PASSING } from '../../core/adapters'
import { DAY, daysOf, oneADay, quoteDay } from '../../core/daily'
import { applyTick, coinbaseBars, coinbaseTicker, dexPairs, geckoPairs, isStockSymbol, krakenBars, launchQuote, pairSafety, yahooBars } from '../../core/feeds'
import type { Bar, FeedStatus, MarketKind, Quote } from '../../core/types'
import type { DexPair } from '../../core/feeds'
import { get as askDesk } from './terminal'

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

const slash = (s: string) => s.replace('/', '')
type Loaded = { quotes: Quote[]; status: FeedStatus }
const loaded = (quotes: Quote[], source: string, now: number, why: string): Loaded => (quotes.length ? { quotes, status: { mode: 'live', source, at: now } } : { quotes, status: { mode: 'replay', source: 'none', at: now, why } })

/** 600 days of prices, today's included. The older half is asked for once. */
async function cryptoDays(hist: Hist, m: (typeof MAJORS)[number], now: number): Promise<Bar[] | null> {
  const page = async (to: number) => coinbaseBars(await getJson(`https://api.exchange.coinbase.com/products/${m.coinbase}/candles?granularity=86400&start=${new Date(to - 299 * DAY).toISOString()}&end=${new Date(to).toISOString()}`))
  const old = hist.get(m.symbol + ' old') ?? (await page(now - 300 * DAY).catch(() => []))
  if (old.length) hist.set(m.symbol + ' old', old)
  const fresh = await page(now).catch(() => [])
  if (fresh.length && old.length) return oneADay([...old, ...fresh].sort((x, y) => x.t - y.t))
  const kraken = krakenBars(await getJson(`https://api.kraken.com/0/public/OHLC?pair=${m.kraken}&interval=1440`).catch(() => null), m.kraken)
  return kraken.length ? oneADay(kraken) : null
}

export async function loadMajors(hist: Hist, now = Date.now()): Promise<Loaded> {
  const quotes = await Promise.all(MAJORS.map(async m => {
    const [bars, tick] = await Promise.all([cryptoDays(hist, m, now), getJson(`https://api.exchange.coinbase.com/products/${m.coinbase}/ticker`).then(coinbaseTicker).catch(() => null)])
    if (!bars) return []
    const last = bars[bars.length - 1]
    if (tick) { last.c = tick.price; last.h = Math.max(last.h, tick.price); last.l = Math.min(last.l, tick.price) }
    return [quoteDay({ market: 'major', symbol: m.symbol }, bars, { source: 'Coinbase', at: now })]
  }))
  return loaded(quotes.flat(), 'Coinbase', now, 'Coinbase and Kraken did not answer.')
}

/** A market that hasn't traded for this long is shut, or its feed is stuck. */
const SHUT_MS = 20 * 60_000
export function isClosed(q: Quote, now = Date.now()): boolean {
  return (q.market === 'forex' || q.market === 'stock') && now - (q.at ?? q.bars[q.bars.length - 1]?.t ?? 0) > SHUT_MS
}

const yahooDays = (market: MarketKind, symbols: readonly string[]) => Promise.all(symbols.map(async symbol => {
  const got = yahooBars(await askDesk(`pair=${slash(symbol)}&days=1`, `${slash(symbol)} days`).catch(() => null)), bars = daysOf(market, symbol, got?.bars ?? [])
  return bars.length > 1 ? [quoteDay({ market, symbol }, bars, { source: 'Yahoo', at: got!.at })] : []
})).then(x => x.flat())

export const loadForex = async (_: Hist, now = Date.now()): Promise<Loaded> => loaded(await yahooDays('forex', FX), 'Yahoo', now, 'Forex and gold prices did not answer.')
export const loadStocks = async (_: Hist, now = Date.now()): Promise<Loaded> => loaded(await yahooDays('stock', STOCKS), 'Yahoo', now, 'Stock prices did not answer.')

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
