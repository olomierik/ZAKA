// SOLSENSE's market logic, with no Convex or network in it, so scripts/test-soldex.ts can test it directly.

export const SOL_MINT = 'So11111111111111111111111111111111111111112'
/** Quote assets: they are what coins are priced in, not coins to list. */
export const QUOTE_MINTS = new Set([
  SOL_MINT,
  'EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v', // USDC
  'Es9vMFrzaCERmJfrF4H2FYD4KCoNkY11McCe8BenwNYB', // USDT
])

export type Windows = { m5: number; h1: number; h6: number; h24: number }
export type Link = { label: string; url: string }

export type Row = {
  mint: string
  pair: string
  dex: string
  name: string
  symbol: string
  quote: string
  icon?: string
  price: number
  change: Windows
  volume: Windows
  buys: Windows
  sells: Windows
  liquidity: number
  marketCap: number
  createdAt: number
  boosts: number
  launchpad?: string
}
export type Detail = Row & { header?: string; links: Link[] }

/** A Solana address: 32 to 44 base58 characters. Everything put into an upstream URL passes through this. */
export const isAddress = (s: string) => /^[1-9A-HJ-NP-Za-km-z]{32,44}$/.test(s)

const num = (v: unknown): number => {
  const n = typeof v === 'number' ? v : typeof v === 'string' ? Number(v) : NaN
  return Number.isFinite(n) ? n : 0
}
const obj = (v: unknown): Record<string, unknown> => (v && typeof v === 'object' ? (v as Record<string, unknown>) : {})
const str = (v: unknown, max: number): string => (typeof v === 'string' ? v.slice(0, max) : '')
const windows = (v: unknown): Windows => {
  const o = obj(v)
  return { m5: num(o.m5), h1: num(o.h1), h6: num(o.h6), h24: num(o.h24) }
}
const side = (v: unknown, key: 'buys' | 'sells'): Windows => {
  const o = obj(v)
  return windows({ m5: obj(o.m5)[key], h1: obj(o.h1)[key], h6: obj(o.h6)[key], h24: obj(o.h24)[key] })
}

/** A coin's own links and images are written by strangers: only https gets through. */
export function httpsUrl(v: unknown): string | undefined {
  if (typeof v !== 'string' || v.length > 600) return undefined
  try {
    return new URL(v).protocol === 'https:' ? v : undefined
  } catch {
    return undefined
  }
}

/** DexScreener serves icons at 800px; a list needs 64. */
function smallIcon(v: unknown): string | undefined {
  const url = httpsUrl(v)
  if (!url) return undefined
  const u = new URL(url)
  if (u.hostname === 'cdn.dexscreener.com' && u.searchParams.has('width')) {
    u.searchParams.set('width', '64')
    u.searchParams.set('height', '64')
  }
  return u.toString()
}

export function toDetail(raw: unknown, boosts = 0): Detail | null {
  const p = obj(raw)
  const base = obj(p.baseToken)
  const mint = str(base.address, 60)
  const pair = str(p.pairAddress, 60)
  const price = num(p.priceUsd)
  if (p.chainId !== 'solana' || !isAddress(mint) || !isAddress(pair) || price <= 0) return null
  const info = obj(p.info)
  const links: Link[] = []
  for (const w of Array.isArray(info.websites) ? info.websites : []) {
    const url = httpsUrl(obj(w).url)
    if (url) links.push({ label: str(obj(w).label, 24) || 'Website', url })
  }
  for (const s of Array.isArray(info.socials) ? info.socials : []) {
    const url = httpsUrl(obj(s).url)
    const type = str(obj(s).type, 24)
    if (url) links.push({ label: type === 'twitter' ? 'X' : type.charAt(0).toUpperCase() + type.slice(1) || 'Link', url })
  }
  return {
    mint,
    pair,
    dex: str(p.dexId, 32),
    name: str(base.name, 64) || 'Unnamed',
    symbol: str(base.symbol, 24) || '?',
    quote: str(obj(p.quoteToken).symbol, 16),
    icon: smallIcon(info.imageUrl),
    header: httpsUrl(info.header),
    price,
    change: windows(p.priceChange),
    volume: windows(p.volume),
    buys: side(p.txns, 'buys'),
    sells: side(p.txns, 'sells'),
    liquidity: num(obj(p.liquidity).usd),
    marketCap: num(p.marketCap) || num(p.fdv),
    createdAt: num(p.pairCreatedAt),
    boosts,
    links: links.slice(0, 6),
  }
}

export function toRow(d: Detail): Row {
  const { header: _header, links: _links, ...row } = d
  return row
}

/** One entry per coin: its deepest pool, then its busiest. */
export function bestPairs(raws: unknown[], boosts: Map<string, number> = new Map()): Detail[] {
  const best = new Map<string, Detail>()
  for (const raw of raws) {
    const d = toDetail(raw)
    if (!d) continue
    d.boosts = boosts.get(d.mint) ?? 0
    const had = best.get(d.mint)
    if (!had || d.liquidity > had.liquidity || (d.liquidity === had.liquidity && d.volume.h24 > had.volume.h24)) best.set(d.mint, d)
  }
  return [...best.values()]
}

/**
 * How much is going on in a coin right now: the last hour's trades and volume, with the last five minutes counted
 * extra, and a little for price. Paid boosts are not in it.
 */
export function heat(r: Row): number {
  const trades = r.buys.h1 + r.sells.h1
  const recent = r.buys.m5 + r.sells.m5
  const move = Math.max(-1, Math.min(1, r.change.h1 / 100))
  return Math.log10(1 + trades) * 1.5 + Math.log10(1 + r.volume.h1) + Math.log10(1 + recent) + move * 0.5
}

/** A pool someone could actually trade: priced, traded today, and with real money in it. */
export function listable(r: Row): boolean {
  return !QUOTE_MINTS.has(r.mint) && r.volume.h24 >= 1_000 && r.liquidity >= 1_000
}

export type Candle = { time: number; open: number; high: number; low: number; close: number; volume: number }

/** GeckoTerminal sends newest first; the chart needs oldest first, one candle per time. */
export function toCandles(raw: unknown): Candle[] {
  const list = obj(obj(obj(raw).data).attributes).ohlcv_list
  if (!Array.isArray(list)) return []
  const byTime = new Map<number, Candle>()
  for (const c of list) {
    if (!Array.isArray(c) || c.length < 6) continue
    const [time, open, high, low, close, volume] = c.map(num)
    if (time > 0 && close > 0) byTime.set(time, { time, open, high, low, close, volume })
  }
  return [...byTime.values()].sort((a, b) => a.time - b.time)
}

export type Trade = { id: string; at: number; side: 'buy' | 'sell'; usd: number; price: number; amount: number; wallet: string; tx: string }

export function toTrades(raw: unknown, mint: string): Trade[] {
  const list = obj(raw).data
  if (!Array.isArray(list)) return []
  const out: Trade[] = []
  for (const item of list) {
    const a = obj(obj(item).attributes)
    // The coin can be either side of the pool, so buy or sell is read from which way it moved.
    const bought = a.to_token_address === mint
    if (!bought && a.from_token_address !== mint) continue
    const at = Date.parse(str(a.block_timestamp, 40))
    const tx = str(a.tx_hash, 100)
    if (!Number.isFinite(at) || !tx) continue
    out.push({
      id: str(obj(item).id, 200) || tx,
      at,
      side: bought ? 'buy' : 'sell',
      usd: num(a.volume_in_usd),
      price: num(bought ? a.price_to_in_usd : a.price_from_in_usd),
      amount: num(bought ? a.to_token_amount : a.from_token_amount),
      wallet: str(a.tx_from_address, 60),
      tx,
    })
    if (out.length === 60) break
  }
  return out
}

export const TIMEFRAMES = {
  '1m': { unit: 'minute', aggregate: 1 },
  '5m': { unit: 'minute', aggregate: 5 },
  '15m': { unit: 'minute', aggregate: 15 },
  '1h': { unit: 'hour', aggregate: 1 },
  '4h': { unit: 'hour', aggregate: 4 },
  '1d': { unit: 'day', aggregate: 1 },
} as const
export type Timeframe = keyof typeof TIMEFRAMES
