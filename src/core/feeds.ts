/** Live-feed parsers and deterministic replay. Network stays in the page; this file is pure. */
import { PASSING, quoteOf, sessionOf } from './adapters'
import { thinMarket, type Bar, type FeedMode, type MarketKind, type Quote, type Safety, type Scenario } from './types'
import { explorerToken } from './tokenConfig'

export type FeedStatus = { mode: FeedMode; source: string; at: number; why?: string }

const num = (v: unknown) => {
  const n = typeof v === 'number' ? v : typeof v === 'string' ? Number(v) : NaN
  return Number.isFinite(n) ? n : 0
}
const obj = (v: unknown): Record<string, unknown> => (v && typeof v === 'object' ? (v as Record<string, unknown>) : {})

export function coinbaseTicker(raw: unknown): { price: number; bid: number; ask: number; volume: number } | null {
  const o = obj(raw)
  const price = num(o.price), bid = num(o.bid) || price, ask = num(o.ask) || price
  if (!(price > 0)) return null
  return { price, bid, ask, volume: num(o.volume) }
}

/** Coinbase candles are [time, low, high, open, close, volume], newest first. */
export function coinbaseBars(raw: unknown): Bar[] {
  if (!Array.isArray(raw)) return []
  return raw.flatMap(row => {
    if (!Array.isArray(row) || row.length < 6) return []
    const t = num(row[0]) * 1000, l = num(row[1]), h = num(row[2]), o = num(row[3]), c = num(row[4]), v = num(row[5])
    return t > 0 && c > 0 ? [{ t, o, h, l, c, v }] : []
  }).sort((a, b) => a.t - b.t)
}

export function krakenTicker(raw: unknown, pair: string): { price: number; bid: number; ask: number; volume: number } | null {
  const result = obj(obj(raw).result)
  const row = obj(result[pair] ?? Object.values(result)[0])
  const price = num(Array.isArray(row.c) ? row.c[0] : 0)
  const bid = num(Array.isArray(row.b) ? row.b[0] : 0) || price
  const ask = num(Array.isArray(row.a) ? row.a[0] : 0) || price
  if (!(price > 0)) return null
  return { price, bid, ask, volume: num(Array.isArray(row.v) ? row.v[1] : 0) }
}

export function krakenBars(raw: unknown, pair: string): Bar[] {
  const result = obj(obj(raw).result)
  const rows = result[pair] ?? Object.values(result).find(Array.isArray)
  if (!Array.isArray(rows)) return []
  return rows.flatMap(row => {
    if (!Array.isArray(row) || row.length < 7) return []
    const t = num(row[0]) * 1000, o = num(row[1]), h = num(row[2]), l = num(row[3]), c = num(row[4]), v = num(row[6])
    return t > 0 && c > 0 ? [{ t, o, h, l, c, v }] : []
  })
}

/** Coinbase USD rates are units of the quote per 1 USD. EUR/USD is the inverse. */
export function coinbaseFx(raw: unknown): Record<string, number> {
  const rates = obj(obj(raw).data).rates ?? obj(raw).rates
  const o = obj(rates)
  const out: Record<string, number> = {}
  const eur = num(o.EUR), gbp = num(o.GBP), jpy = num(o.JPY)
  if (eur > 0) out['EUR/USD'] = 1 / eur
  if (gbp > 0) out['GBP/USD'] = 1 / gbp
  if (jpy > 0) out['USD/JPY'] = jpy
  return out
}

export function frankfurterFx(raw: unknown): Record<string, number> {
  if (Array.isArray(raw)) {
    const out: Record<string, number> = {}
    for (const row of raw) {
      const o = obj(row), q = String(o.quote ?? ''), rate = num(o.rate)
      if (q === 'EUR' && rate > 0) out['EUR/USD'] = 1 / rate
      if (q === 'GBP' && rate > 0) out['GBP/USD'] = 1 / rate
      if (q === 'JPY' && rate > 0) out['USD/JPY'] = rate
    }
    return out
  }
  const rates = obj(obj(raw).rates)
  const out: Record<string, number> = {}
  if (num(rates.EUR) > 0) out['EUR/USD'] = 1 / num(rates.EUR)
  if (num(rates.GBP) > 0) out['GBP/USD'] = 1 / num(rates.GBP)
  if (num(rates.JPY) > 0) out['USD/JPY'] = num(rates.JPY)
  return out
}

export function goldSpot(raw: unknown): number {
  return num(obj(raw).price)
}

/** `name`: Yahoo's own name for the market asked about. Prices of any other market are refused. */
export function yahooBars(raw: unknown, name?: string): { price: number; bars: Bar[]; at?: number } | null {
  const chart = obj(obj(raw).chart)
  const first = obj(Array.isArray(chart.result) ? chart.result[0] : null)
  const meta = obj(first.meta)
  if (name && meta.symbol !== name) return null
  const ts = Array.isArray(first.timestamp) ? first.timestamp as unknown[] : []
  const quote = obj(Array.isArray(obj(first.indicators).quote) ? (obj(first.indicators).quote as unknown[])[0] : {})
  const close = Array.isArray(quote.close) ? quote.close as unknown[] : []
  const open = Array.isArray(quote.open) ? quote.open as unknown[] : []
  const high = Array.isArray(quote.high) ? quote.high as unknown[] : []
  const low = Array.isArray(quote.low) ? quote.low as unknown[] : []
  const vol = Array.isArray(quote.volume) ? quote.volume as unknown[] : []
  const bars: Bar[] = ts.flatMap((t, i) => {
    const c = num(close[i]), o = num(open[i]) || c
    if (!(c > 0)) return []
    return [{ t: num(t) * 1000, o, h: num(high[i]) || c, l: num(low[i]) || c, c, v: num(vol[i]) }]
  })
  const price = num(meta.regularMarketPrice) || bars[bars.length - 1]?.c || 0
  return price > 0 ? { price, bars, at: num(meta.regularMarketTime) * 1000 || undefined } : null
}

export type DexPair = {
  mint: string
  symbol: string
  dex: string
  chain: string
  launchpad: string
  price: number
  liquidity: number
  volume: number
  buys: number
  sells: number
  buys5: number
  sells5: number
  buyers5: number
  change5: number
  change60: number
  ageMin: number
  stage: 'bonding' | 'graduated' | 'pool'
  explorer: string
}

const STOCKS = new Set(['NVDA', 'TSLA', 'AAPL', 'SPY', 'MSFT', 'AMZN', 'META', 'QQQ', 'COIN', 'PYPL'])

export function launchpadOf(dex: string, labels: string[] = [], symbol = '', name = ''): string {
  const id = `${dex} ${labels.join(' ')} ${symbol} ${name}`.toLowerCase()
  if (/pons/.test(id)) return 'PONS'
  if (/flap/.test(id)) return 'Flap'
  if (/doppler|bankr|long/.test(id)) return 'Doppler'
  if (/flywheel/.test(id)) return 'Flywheel'
  if (/king/.test(id)) return 'King of the Markets'
  if (/v4/.test(id)) return 'Uniswap v4'
  if (/aero/.test(id)) return 'Aero'
  if (/uniswap/.test(id)) return labels.some(l => /v4/i.test(l)) ? 'Uniswap v4' : 'Uniswap'
  return dex || 'Robinhood Chain'
}

export function stageOf(dex: string, labels: string[] = []): DexPair['stage'] {
  const id = `${dex} ${labels.join(' ')}`.toLowerCase()
  if (/pons-v2|curve|bonding/.test(id)) return 'bonding'
  if (/graduat|v4|uniswap|aero/.test(id)) return 'graduated'
  return 'pool'
}

export function dexPairs(raw: unknown, chain?: string): DexPair[] {
  const pairs = Array.isArray(obj(raw).pairs) ? obj(raw).pairs as unknown[] : Array.isArray(raw) ? raw : []
  return pairs.flatMap(p => {
    const o = obj(p), base = obj(o.baseToken), liq = obj(o.liquidity), vol = obj(o.volume), tx = obj(o.txns), ch = obj(o.priceChange)
    const mint = String(base.address ?? ''), price = num(o.priceUsd), dex = String(o.dexId ?? '')
    const chainId = String(o.chainId ?? '')
    if (!mint || !(price > 0)) return []
    if (chain && chainId && chainId !== chain) return []
    const labels = Array.isArray(o.labels) ? o.labels.map(String) : []
    const m5 = obj(tx.m5), h1 = obj(tx.h1), h24 = obj(tx.h24)
    const created = num(o.pairCreatedAt)
    return [{
      mint, symbol: String(base.symbol ?? '?').slice(0, 16), dex, chain: chainId || chain || '',
      launchpad: launchpadOf(dex, labels, String(base.symbol ?? ''), String(base.name ?? '')), price,
      liquidity: num(liq.usd), volume: num(vol.h24) || num(vol.h1) || num(vol.m5),
      buys: num(h24.buys) || num(h1.buys), sells: num(h24.sells) || num(h1.sells),
      buys5: num(m5.buys), sells5: num(m5.sells), buyers5: num(m5.buys),
      change5: num(ch.m5), change60: num(ch.h24) || num(ch.h1),
      ageMin: created > 0 ? Math.max(0, (Date.now() - created) / 60_000) : 600,
      stage: stageOf(dex, labels),
      explorer: mint.startsWith('0x') ? explorerToken(mint) : '',
    }]
  })
}

/** GeckoTerminal pool list for Robinhood Chain. */
export function geckoPairs(raw: unknown): DexPair[] {
  const rows = Array.isArray(obj(raw).data) ? obj(raw).data as unknown[] : []
  return rows.flatMap(row => {
    const o = obj(row), a = obj(o.attributes), rel = obj(o.relationships)
    const baseId = String(obj(obj(rel.base_token).data).id ?? '')
    const mint = baseId.includes('_') ? baseId.slice(baseId.indexOf('_') + 1) : String(a.address ?? '')
    const price = num(a.base_token_price_usd)
    if (!mint || !(price > 0)) return []
    const dexId = String(obj(obj(rel.dex).data).id ?? '')
    const name = String(a.name ?? '')
    const symbol = name.split('/')[0]?.trim().slice(0, 16) || '?'
    const tx = obj(a.transactions), h1 = obj(tx.h1), h24 = obj(tx.h24)
    const created = Date.parse(String(a.pool_created_at ?? ''))
    return [{
      mint, symbol, dex: dexId, chain: 'robinhood', launchpad: launchpadOf(dexId),
      price, liquidity: num(a.reserve_in_usd), volume: num(obj(a.volume_usd).h24) || num(obj(a.volume_usd).h1),
      buys: num(h24.buys) || num(h1.buys), sells: num(h24.sells) || num(h1.sells),
      buys5: num(obj(tx.m5).buys), sells5: num(obj(tx.m5).sells), buyers5: num(obj(tx.m5).buys),
      change5: num(obj(a.price_change_percentage).m5), change60: num(obj(a.price_change_percentage).h24),
      ageMin: Number.isFinite(created) ? Math.max(0, (Date.now() - created) / 60_000) : 600,
      stage: stageOf(dexId),
      explorer: mint.startsWith('0x') ? explorerToken(mint) : '',
    }]
  })
}

export function isStockSymbol(symbol: string) {
  return STOCKS.has(symbol.replace(/^\$/, '').toUpperCase())
}

/** EVM safety from what the pair itself shows. Missing sell flow fails closed. */
export function pairSafety(pair: DexPair): Safety {
  const traded = pair.buys + pair.sells
  return {
    mint: 'nobody', freeze: 'nobody',
    sellTried: pair.sells > 0 ? Math.max(1, pair.sells) : 0,
    sellWorked: pair.sells,
    top1: null,
    creator: null,
    lpFixed: pair.stage === 'bonding' || pair.launchpad === 'PONS' ? 100 : pair.liquidity >= 25_000 ? 80 : 40,
    lpHow: pair.stage === 'bonding' || pair.launchpad === 'PONS' ? 'launchpad' : pair.liquidity >= 25_000 ? 'locked' : 'open',
    taxSell: traded > 0 ? 0 : null,
  }
}

export function jupiterSafety(raw: unknown): Safety | undefined {
  const t = Array.isArray(raw) ? obj(raw[0]) : obj(raw)
  const audit = obj(t.audit)
  if (!('audit' in t) && t.mintAuthority === undefined && t.freezeAuthority === undefined) return undefined
  const mintOff = audit.mintAuthorityDisabled === true || t.mintAuthority === null
  const freezeOff = audit.freezeAuthorityDisabled === true || t.freezeAuthority === null
  const mintUnknown = audit.mintAuthorityDisabled !== true && t.mintAuthority === undefined
  const freezeUnknown = audit.freezeAuthorityDisabled !== true && t.freezeAuthority === undefined
  const top = audit.topHoldersPercentage == null ? null : num(audit.topHoldersPercentage)
  const creator = audit.devBalancePercentage == null ? null : num(audit.devBalancePercentage)
  return {
    mint: mintUnknown ? 'unknown' : mintOff ? 'nobody' : 'person',
    freeze: freezeUnknown ? 'unknown' : freezeOff ? 'nobody' : 'person',
    sellTried: 0, sellWorked: 0,
    top1: top, creator,
    lpFixed: 100, lpHow: 'launchpad', taxSell: 0,
  }
}

export function factsSafety(facts: unknown): Safety | undefined {
  const f = obj(facts)
  if (!Object.keys(f).length) return undefined
  const powers = obj(f.powers), sale = obj(f.sale), holders = obj(f.holders), lp = obj(f.lp), tax = obj(f.tax)
  const hand = (v: unknown): Safety['mint'] => v === 'nobody' || v === 'contract' || v === 'person' ? v : 'unknown'
  return {
    mint: hand(powers.more), freeze: hand(powers.block),
    sellTried: num(sale.tried), sellWorked: num(sale.worked),
    top1: holders.top1 == null ? null : num(holders.top1),
    creator: holders.creator == null ? null : num(holders.creator),
    lpFixed: lp.fixed == null ? null : num(lp.fixed),
    lpHow: lp.how === 'launchpad' || lp.how === 'burned' || lp.how === 'locked' || lp.how === 'contract' || lp.how === 'open' ? lp.how : null,
    taxSell: tax.sell == null ? null : num(tax.sell),
  }
}

/** Session-aware pip spread. Asia and the closed hour are wider. */
export function fxSpreadBps(symbol: string, session: Quote['session'], shock = false): number {
  const base = symbol === 'XAU/USD' ? 8 : symbol === 'USD/JPY' ? 1.6 : 1.2
  const sessionMul = session === 'overlap' ? 0.8 : session === 'london' || session === 'newyork' ? 1 : session === 'asia' ? 1.6 : 2.4
  return (shock ? base * 18 : base) * sessionMul
}

export function fxLiquidity(session: Quote['session']): number {
  if (session === 'overlap') return 18_000_000
  if (session === 'london' || session === 'newyork') return 12_000_000
  if (session === 'asia') return 6_000_000
  return 80_000
}

export function applyTick(bars: Bar[], price: number, at: number, volume = 0): Bar[] {
  if (!(price > 0)) return bars
  const last = bars[bars.length - 1]
  const minute = Math.floor(at / 60_000) * 60_000
  if (last && last.t === minute) {
    const next = { ...last, h: Math.max(last.h, price), l: Math.min(last.l, price), c: price, v: last.v + volume }
    return [...bars.slice(0, -1), next]
  }
  const o = last?.c ?? price
  return [...bars.slice(-299), { t: minute, o, h: Math.max(o, price), l: Math.min(o, price), c: price, v: volume }]
}

export function quoteFromBars(market: MarketKind, symbol: string, bars: Bar[], extra: Partial<Quote> = {}): Quote {
  const last = bars[bars.length - 1]
  const session = sessionOf(last?.t ?? Date.now())
  const spreadBps = extra.spreadBps ?? (market === 'forex' ? fxSpreadBps(symbol, session) : market === 'major' ? 2 : market === 'stock' ? 6 : 35)
  const liquidity = extra.liquidity ?? (market === 'forex' ? fxLiquidity(session) : thinMarket(market) ? 180_000 : market === 'stock' ? 4_000_000 : 8_000_000)
  return quoteOf(market, symbol, bars, { ...extra, spreadBps, liquidity, session, feed: extra.feed ?? 'replay' })
}

export function scenarioQuote(q: Quote, scenario: Scenario): Quote {
  if (scenario === 'none') return q
  if (scenario === 'spread') {
    const spreadBps = q.market === 'forex' ? 40 : 55
    const half = q.price * (spreadBps / 20_000)
    return { ...q, spreadBps, bid: q.price - half, ask: q.price + half }
  }
  if (scenario === 'shock') {
    const bars = q.bars.map((b, i) => i === q.bars.length - 1 ? { ...b, c: b.c * (thinMarket(q.market) ? 0.55 : 0.95), l: Math.min(b.l, b.c * 0.94) } : b)
    return quoteFromBars(q.market, q.symbol, bars, { ...q, feed: q.feed, safety: q.safety })
  }
  const safety = thinMarket(q.market) ? { ...(q.safety ?? PASSING), lpHow: 'open' as const, lpFixed: 10, taxSell: 25 } : q.safety
  return { ...q, liquidity: Math.max(1, q.liquidity * 0.35), safety, change5: Math.min(q.change5, -38) }
}

export function launchQuote(pair: DexPair, bars: Bar[], safety: Safety | undefined, feed: FeedMode, source: string): Quote {
  const use = bars.length ? bars : [{ t: Date.now(), o: pair.price, h: pair.price, l: pair.price, c: pair.price, v: pair.volume }]
  const stock = isStockSymbol(pair.symbol)
  return quoteFromBars(stock ? 'stock' : 'launchpad', stock ? pair.symbol : `${pair.symbol}/ETH`, use, {
    liquidity: pair.liquidity, volume: pair.volume, buys: pair.buys, sells: pair.sells,
    buys5: pair.buys5, sells5: pair.sells5, buyers5: pair.buyers5,
    change5: pair.change5, change60: pair.change60, ageMin: pair.ageMin,
    safety: stock ? undefined : safety, mint: pair.mint, feed, source,
    launchpad: pair.launchpad, explorer: pair.explorer, stage: pair.stage,
    spreadBps: stock ? 8 : undefined,
  })
}
