// The market side of a check, the same on every chain: a coin's best pool, its links, and whether a much bigger coin has
// its name (DexScreener's lists).
import { httpsUrl } from './market'
import { CHAINS, LINES, type Chain, type Facts } from './standard'

type Pair = {
  chainId?: string; dexId?: string; pairAddress?: string; labels?: string[]
  baseToken?: { address?: string; name?: string; symbol?: string }; quoteToken?: { address?: string; symbol?: string }
  priceUsd?: string; txns?: { h24?: { buys?: number; sells?: number } }; liquidity?: { usd?: number }; marketCap?: number; fdv?: number; pairCreatedAt?: number
  info?: { imageUrl?: string; websites?: { label?: string; url?: string }[]; socials?: { type?: string; url?: string }[] }
}
const list = (raw: unknown): Pair[] => (Array.isArray(raw) ? raw : Array.isArray((raw as { pairs?: unknown })?.pairs) ? (raw as { pairs: Pair[] }).pairs : []) as Pair[]
const n = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) ? v : 0)
/** A coin's name or ticker, cut to what fits. Anyone can name a coin anything, at any length. */
export const short = (s: unknown, max: number) => { const t = String(s ?? '').replace(/[\p{C}\s]+/gu, ' ').trim(); return [...t].length > max ? [...t].slice(0, max - 1).join('') + '…' : t }
/** Ethereum-type addresses are the same in any case; Solana's aren't. */
export const same = (a: string | undefined, b: string) => !!a && (b.startsWith('0x') ? a.toLowerCase() === b.toLowerCase() : a === b)

export type Pool = Pick<Facts, 'name' | 'symbol' | 'icon' | 'dex' | 'pair' | 'price' | 'marketCap' | 'liquidity' | 'createdAt' | 'buys24' | 'sells24' | 'links'> & { version: string }
/** The coin's deepest pool, with a day's trades from all of them. */
export function poolOf(raw: unknown, chain: Chain, address: string): Pool | null {
  const mine = list(raw).filter(p => p.chainId === chain && same(p.baseToken?.address, address) && p.pairAddress)
  if (!mine.length) return null
  const best = [...mine].sort((a, b) => n(b.liquidity?.usd) - n(a.liquidity?.usd) || n(b.txns?.h24?.buys) - n(a.txns?.h24?.buys))[0], info = mine.find(p => p.info)?.info
  const links = [...(info?.websites ?? []).map(w => ({ label: w.label || 'Website', url: httpsUrl(w.url) })), ...(info?.socials ?? []).map(s => ({ label: s.type === 'twitter' ? 'X' : short(s.type, 20), url: httpsUrl(s.url) }))]
  return {
    name: short(best.baseToken?.name, 40), symbol: short(best.baseToken?.symbol, 16), ...(httpsUrl(info?.imageUrl) ? { icon: httpsUrl(info?.imageUrl) } : {}),
    dex: short(best.dexId, 30), pair: best.pairAddress!, price: Number(best.priceUsd) || 0, marketCap: n(best.marketCap) || n(best.fdv), liquidity: typeof best.liquidity?.usd === 'number' ? best.liquidity.usd : null,
    createdAt: mine.map(p => n(p.pairCreatedAt)).filter(Boolean).sort((a, b) => a - b)[0] ?? 0, version: best.labels?.find(l => /^v[234]$/.test(l)) ?? '',
    buys24: mine.reduce((a, p) => a + n(p.txns?.h24?.buys), 0), sells24: mine.reduce((a, p) => a + n(p.txns?.h24?.sells), 0),
    links: links.filter((l): l is { label: string; url: string } => !!l.url).slice(0, 6),
  }
}

const bare = (s: string | undefined) => (s ?? '').toLowerCase().replace(/[$\s.]/g, '')
/** An older coin with the same ticker that's far bigger, on any chain. A market cap is easy to fake, so its pool must be deeper
 *  and people must be trading it too. */
export function copyOf(raw: unknown, me: { address: string; symbol: string; name: string; marketCap: number; liquidity: number | null; createdAt: number }): Facts['copy'] {
  const it = list(raw).filter(p => p.baseToken?.address && !same(p.baseToken.address, me.address) && bare(p.baseToken.symbol) === bare(me.symbol) && bare(me.symbol)
    && n(p.marketCap) >= Math.max(1_000_000, me.marketCap * LINES.copy) && n(p.liquidity?.usd) >= Math.max(50_000, (me.liquidity ?? 0) * 2)
    && n(p.txns?.h24?.buys) + n(p.txns?.h24?.sells) >= 100 && (!me.createdAt || !p.pairCreatedAt || p.pairCreatedAt < me.createdAt)).sort((a, b) => n(b.liquidity?.usd) - n(a.liquidity?.usd))[0]
  return it ? { name: short(it.baseToken!.name, 40), symbol: short(it.baseToken!.symbol, 16), chain: String(it.chainId), address: it.baseToken!.address!, marketCap: n(it.marketCap), sameName: bare(it.baseToken!.name) === bare(me.name) } : null
}

export type Match = { chain: Chain; address: string; name: string; symbol: string; icon?: string; liquidity: number; marketCap: number }
/** Coins an address or a name could mean, on the chains we check: one row a coin, the deepest pool first. */
export function matches(raw: unknown, address?: string): Match[] {
  const best = new Map<string, Match>()
  for (const p of list(raw)) {
    const chain = p.chainId as Chain, at = p.baseToken?.address
    if (!CHAINS.includes(chain) || !at || (address && !same(at, address))) continue
    const m: Match = { chain, address: chain === 'solana' ? at : at.toLowerCase(), name: short(p.baseToken?.name, 40), symbol: short(p.baseToken?.symbol, 16), ...(httpsUrl(p.info?.imageUrl) ? { icon: httpsUrl(p.info?.imageUrl) } : {}), liquidity: n(p.liquidity?.usd), marketCap: n(p.marketCap) || n(p.fdv) }
    const had = best.get(chain + m.address)
    if (!had || had.liquidity < m.liquidity) best.set(chain + m.address, { ...m, icon: m.icon ?? had?.icon })
  }
  return [...best.values()].sort((a, b) => b.liquidity - a.liquidity).slice(0, 8)
}

/** An address in what someone pasted: bare, or inside a link to a screener or an explorer. */
export function addressIn(s: string): string | null {
  const evm = s.match(/0x[0-9a-fA-F]{40}(?![0-9a-fA-F])/)
  if (evm) return evm[0].toLowerCase()
  return s.match(/(?<![1-9A-HJ-NP-Za-km-z])[1-9A-HJ-NP-Za-km-z]{32,44}(?![1-9A-HJ-NP-Za-km-z])/)?.[0] ?? null
}
