// Launchpad logic, with no Convex or network in it, so scripts/test-soldex.ts can test it directly: which launchpad a coin
// came from, how far it is to graduating, and which of the three lists it belongs on.
import { httpsUrl, isAddress, QUOTE_MINTS, type Row, type Windows } from './market'

export type Stage = 'new' | 'final' | 'graduated'
export type LaunchRow = Row & {
  launchpad: string
  stage: Stage
  /** Percent of the way to graduating, read from the launch curve on Solana. Absent when it couldn't be read. */
  progress?: number
  graduatedAt?: number
  holders?: number
}

/** Launchpads by the name Jupiter gives them. A new one still shows, under the name Jupiter uses. */
const PADS: Record<string, string> = {
  'pump.fun': 'Pump.fun', 'met-dbc': 'Meteora', 'raydium-launchlab': 'LaunchLab', 'letsbonk.fun': 'LetsBonk', 'bags.fun': 'Bags',
  stonkfun: 'StonkFun', metadao: 'MetaDAO', moonshot: 'Moonshot', 'boop.fun': 'Boop', heaven: 'Heaven', believe: 'Believe', 'jup-studio': 'Jupiter Studio',
}
/** DexScreener's launch-curve venues: a coin whose main pool is on one hasn't graduated. */
export const CURVE_DEXES: Record<string, string> = {
  pumpfun: 'Pump.fun', meteoradbc: 'Meteora', launchlab: 'LaunchLab', moonshot: 'Moonshot', moonit: 'Moonit', boop: 'Boop', heaven: 'Heaven', bags: 'Bags',
}

/** Venues DexScreener lists when searched by name: launch curves, and PumpSwap, where Pump.fun's coins graduate to. */
export const DEX_VENUES = ['pumpfun', 'meteoradbc', 'bags', 'pumpswap']
/** Launch curves DexScreener doesn't list, by GeckoTerminal's name. One is read per refresh; its free API refuses more. */
export const PAD_VENUES: Record<string, string> = {
  'raydium-launchlab': 'LaunchLab', 'letsbonk-fun': 'LetsBonk', stonkfun: 'StonkFun', moonshot: 'Moonshot', heaven: 'Heaven', 'boop-fun': 'Boop', moonit: 'Moonit',
}

/** GeckoTerminal's pools as rows, for the venues above. `dex` is the venue's own name there. */
export function geckoRows(raw: unknown, venue: string): Row[] {
  const page = obj(raw)
  const tokens = new Map((Array.isArray(page.included) ? page.included : []).map(i => [String(obj(i).id), obj(obj(i).attributes)]))
  const n = (v: unknown) => { const x = Number(v); return Number.isFinite(x) ? x : 0 }
  return (Array.isArray(page.data) ? page.data : []).flatMap(p => {
    const a = obj(obj(p).attributes)
    const id = (side: string) => String(obj(obj(obj(obj(p).relationships)[side]).data).id ?? '')
    const mint = id('base_token').replace(/^solana_/, '')
    const pair = String(a.address ?? '')
    const price = n(a.base_token_price_usd)
    if (!isAddress(mint) || !isAddress(pair) || QUOTE_MINTS.has(mint) || price <= 0) return []
    const t = tokens.get(id('base_token')) ?? {}
    const pick = (f: (k: keyof Windows) => unknown): Windows => ({ m5: n(f('m5')), h1: n(f('h1')), h6: n(f('h6')), h24: n(f('h24')) })
    const tx = obj(a.transactions), icon = httpsUrl(t.image_url)
    const [base = '', quote = ''] = String(a.name ?? '').split(' / ')
    return [{
      mint, pair, dex: venue, quote: quote.split(' ')[0].slice(0, 16),
      name: String(t.name ?? base).slice(0, 64) || 'Unnamed', symbol: String(t.symbol ?? base).slice(0, 24) || '?', ...(icon ? { icon } : {}),
      price, change: pick(k => obj(a.price_change_percentage)[k]), volume: pick(k => obj(a.volume_usd)[k]),
      buys: pick(k => obj(tx[k]).buys), sells: pick(k => obj(tx[k]).sells),
      liquidity: n(a.reserve_in_usd), marketCap: n(a.market_cap_usd) || n(a.fdv_usd), createdAt: when(a.pool_created_at), boosts: 0,
    }]
  })
}

export function padName(raw: unknown): string {
  if (typeof raw !== 'string' || !raw) return ''
  return PADS[raw] ?? raw.slice(0, 24)
}

const obj = (v: unknown): Record<string, unknown> => (v && typeof v === 'object' ? (v as Record<string, unknown>) : {})
const num = (v: unknown): number => (typeof v === 'number' && Number.isFinite(v) ? v : 0)
const when = (v: unknown): number => (typeof v === 'string' ? Date.parse(v) || 0 : 0)

export type Origin = { mint: string; launchpad: string; graduatedAt: number; holders: number; icon?: string }

/** What Jupiter's token list says about where a coin came from. */
export function toOrigin(raw: unknown): Origin | null {
  const t = obj(raw)
  if (typeof t.id !== 'string' || !isAddress(t.id)) return null
  const icon = httpsUrl(t.icon)
  return { mint: t.id, launchpad: padName(t.launchpad), graduatedAt: when(t.graduatedAt), holders: num(t.holderCount), ...(icon ? { icon } : {}) }
}

/** A coin from Jupiter's token list as a row: for coins too young for DexScreener to have. Its pool isn't known. */
export function jupiterRow(raw: unknown): Row | null {
  const t = obj(raw)
  const mint = t.id
  if (typeof mint !== 'string' || !isAddress(mint) || QUOTE_MINTS.has(mint) || num(t.usdPrice) <= 0) return null
  const stats = { m5: obj(t.stats5m), h1: obj(t.stats1h), h6: obj(t.stats6h), h24: obj(t.stats24h) }
  const pick = (f: (s: Record<string, unknown>) => number): Windows => ({ m5: f(stats.m5), h1: f(stats.h1), h6: f(stats.h6), h24: f(stats.h24) })
  return {
    mint, pair: '', dex: '', quote: 'SOL',
    name: (typeof t.name === 'string' && t.name.slice(0, 64)) || 'Unnamed',
    symbol: (typeof t.symbol === 'string' && t.symbol.slice(0, 24)) || '?',
    ...(httpsUrl(t.icon) ? { icon: httpsUrl(t.icon) } : {}),
    price: num(t.usdPrice),
    change: pick(s => num(s.priceChange)),
    volume: pick(s => num(s.buyVolume) + num(s.sellVolume)),
    buys: pick(s => num(s.numBuys)),
    sells: pick(s => num(s.numSells)),
    liquidity: num(t.liquidity),
    marketCap: num(t.mcap) || num(t.fdv),
    createdAt: when(obj(t.firstPool).createdAt) || when(t.createdAt),
    boosts: 0,
  }
}

/** The launchpad whose curve this venue is, or '' for an ordinary exchange. */
export const curveName = (dex: string): string => CURVE_DEXES[dex] ?? PAD_VENUES[dex] ?? ''

const HOUR = 3_600_000
/** A list says "about to graduate" from this far along the curve. */
export const FINAL_FROM = 50
/** Coins a launchpad may have on each list. Pump.fun launches one every few seconds and would push out all the others. */
const PER_PAD = 30

export type Curve = { progress: number; graduated: boolean }

/** The launch lists' row for a coin, or null when it belongs on none of them. */
export function toLaunch(r: Row, origin: Origin | undefined, curve: Curve | undefined, now: number): LaunchRow | null {
  const launchpad = origin?.launchpad || curveName(r.dex)
  if (!launchpad) return null
  const icon = r.icon ?? origin?.icon
  const extra = { ...(origin?.holders ? { holders: origin.holders } : {}), ...(icon ? { icon } : {}) }
  const bonding = !origin?.graduatedAt && !curve?.graduated && (!!curve || !!curveName(r.dex) || r.pair === '')
  if (bonding) {
    const stage: Stage = (curve?.progress ?? 0) >= FINAL_FROM ? 'final' : 'new'
    // A full curve can't be bought on any more; it's back once its new pool opens.
    if (curve && curve.progress >= 100) return null
    // A curve nobody is buying isn't about to graduate, however full it is, and a day-old one isn't new.
    if (stage === 'final' ? r.volume.h1 < 100 || r.marketCap < 2_000 : now - r.createdAt > 24 * HOUR || !r.createdAt) return null
    return { ...r, launchpad, stage, ...extra, ...(curve ? { progress: Math.round(curve.progress * 10) / 10 } : {}) }
  }
  // Its curve has finished but its new pool isn't listed yet: the old curve's price would be wrong.
  if (curveName(r.dex) || r.pair === '') return null
  const graduatedAt = origin?.graduatedAt || r.createdAt
  if (!graduatedAt || now - graduatedAt > 3 * 24 * HOUR || r.liquidity < 1_000) return null
  return { ...r, launchpad, stage: 'graduated', graduatedAt, ...extra }
}

/** Each list in its own order, cut to size: newest, closest to graduating, latest to graduate. */
export function pickLaunches(rows: LaunchRow[]): LaunchRow[] {
  const count = new Map<string, number>()
  const by = (stage: Stage, value: (r: LaunchRow) => number) => rows.filter(r => r.stage === stage).sort((a, b) => value(b) - value(a)).filter(r => {
    const key = `${stage}:${r.launchpad}`
    count.set(key, (count.get(key) ?? 0) + 1)
    return count.get(key)! <= PER_PAD
  })
  return [...by('new', r => r.createdAt), ...by('final', r => r.progress ?? 0), ...by('graduated', r => r.graduatedAt ?? 0)]
}
