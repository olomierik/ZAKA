/** Browser live feeds for the multi-market desk. Falls back to replay when an upstream is down. */
import { PASSING } from '../../core/adapters'
import {
  applyTick, coinbaseBars, coinbaseFx, coinbaseTicker, dexPairs, factsSafety, frankfurterFx, goldSpot,
  jupiterSafety, krakenBars, krakenTicker, memeQuote, quoteFromBars, yahooBars,
} from '../../core/feeds'
import type { Bar, FeedStatus, MarketKind, Quote, Safety } from '../../core/types'
import type { LaunchRow } from '../../../convex/lib/launch'
import type { Facts } from '../../../convex/lib/standard'

const MAJORS = [
  { symbol: 'BTC/USD', coinbase: 'BTC-USD', kraken: 'XXBTZUSD' },
  { symbol: 'ETH/USD', coinbase: 'ETH-USD', kraken: 'XETHZUSD' },
  { symbol: 'SOL/USD', coinbase: 'SOL-USD', kraken: 'SOLUSD' },
] as const

const FX = ['EUR/USD', 'GBP/USD', 'USD/JPY', 'XAU/USD'] as const

export type DeskLive = {
  quotes: Quote[]
  feeds: Record<MarketKind, FeedStatus>
}

type Hist = Map<string, Bar[]>

const jupCache = new Map<string, { at: number; raw: unknown }>()
let jupQuietUntil = 0

async function getJson(url: string, ms = 6_000): Promise<unknown> {
  const res = await fetch(url, { headers: { accept: 'application/json' }, signal: AbortSignal.timeout(ms) })
  if (res.status === 429) {
    if (url.includes('jup.ag')) jupQuietUntil = Date.now() + 30_000
    throw new Error('429')
  }
  if (!res.ok) throw new Error(`${res.status}`)
  return await res.json()
}

async function jupiterToken(mint: string): Promise<unknown> {
  const hit = jupCache.get(mint)
  if (hit && Date.now() - hit.at < 60_000) return hit.raw
  if (Date.now() < jupQuietUntil) return hit?.raw ?? null
  const raw = await getJson(`https://lite-api.jup.ag/tokens/v2/search?query=${mint}`)
  jupCache.set(mint, { at: Date.now(), raw })
  return raw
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

export async function loadMemes(
  hist: Hist,
  launches: LaunchRow[] | undefined,
  checks: Record<string, Facts | null | undefined>,
  now = Date.now(),
): Promise<{ quotes: Quote[]; status: FeedStatus; mints: string[] }> {
  const graduated = (launches ?? []).filter(r => r.stage === 'graduated' && (r.launchpad === 'Pump.fun' || r.dex === 'pumpswap')).slice(0, 6)
  let pairs = graduated.map(r => ({
    mint: r.mint, symbol: r.symbol, dex: r.dex || 'pumpswap', price: r.price, liquidity: r.liquidity, volume: r.volume.h1,
    buys: r.buys.h1, sells: r.sells.h1, buys5: r.buys.m5, sells5: r.sells.m5, buyers5: r.buys.m5,
    change5: r.change.m5, change60: r.change.h1, ageMin: r.createdAt ? Math.max(0, (now - r.createdAt) / 60_000) : 600,
  }))
  let source = pairs.length ? 'Convex launches' : ''
  if (pairs.length < 2) {
    try {
      const found = dexPairs(await getJson('https://api.dexscreener.com/latest/dex/search?q=pumpswap')).filter(p => p.dex === 'pumpswap' || p.mint.endsWith('pump')).slice(0, 6)
      if (found.length) { pairs = found; source = 'DexScreener' }
    } catch { /* replay below */ }
  }
  if (!pairs.length) return { quotes: [], status: { mode: 'replay', source: 'replay', at: now, why: 'No graduated Solana coins arrived.' }, mints: [] }
  const quotes: Quote[] = []
  let jupLeft = 2
  for (const pair of pairs) {
    let safety: Safety | undefined = factsSafety(checks[pair.mint])
    if (!safety && jupLeft > 0) {
      jupLeft--
      try { safety = jupiterSafety(await jupiterToken(pair.mint)) } catch { /* Guard fails closed */ }
    }
    let bars = hist.get(pair.mint) ?? []
    bars = applyTick(bars, pair.price, now, pair.volume)
    hist.set(pair.mint, bars)
    quotes.push(memeQuote(pair, bars, safety, 'live', source))
  }
  return { quotes, status: { mode: 'live', source, at: now }, mints: pairs.map(p => p.mint) }
}

export function replaySlice(all: Quote[], kind: MarketKind): Quote[] {
  return all.filter(q => q.market === kind).map(q => ({ ...q, feed: 'replay', source: 'replay', safety: q.market === 'meme' ? (q.safety ?? PASSING) : q.safety }))
}
