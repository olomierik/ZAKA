// The Screener's and Launchpads' coin lists, packed small. Convex counts every byte read and written, and each list is read
// and written whole at every refresh, so field names, repeated words and digits nobody sees are left out.
import type { LaunchRow } from './launch'
import type { Row } from './market'

type Any = Row & Partial<LaunchRow>
const TIMES = ['m5', 'h1', 'h6', 'h24'] as const
const ICONS = ['https://cdn.dexscreener.com/cms/images/', 'https://dd.dexscreener.com/ds-data/tokens/solana/', 'https://ipfs.io/ipfs/', 'https://']
/** Six digits are more than the page shows. Whole numbers and times are kept as they are. */
const short = (n: number) => (Number.isInteger(n) ? n : Number(n.toPrecision(6)))
const icon = (s: string | undefined) => { if (!s) return 0; const i = ICONS.findIndex(p => s.startsWith(p)); return i < 0 ? s : `${i}${s.slice(ICONS[i].length)}` }
const image = (s: string | 0) => (!s ? undefined : /^[0-3]/.test(s) ? ICONS[Number(s[0])] + s.slice(1) : s)

export function packRows(rows: Any[]): string {
  const words: string[] = [], word = (s: string | undefined) => { if (s === undefined) return -1; const i = words.indexOf(s); return i < 0 ? words.push(s) - 1 : i }
  const list = rows.map(r => [
    r.mint, r.pair, word(r.dex), r.name, r.symbol, word(r.quote), icon(r.icon), short(r.price),
    ...[r.change, r.volume, r.buys, r.sells].flatMap(w => TIMES.map(t => short(w[t]))),
    short(r.liquidity), short(r.marketCap), r.createdAt, r.boosts, word(r.launchpad),
    ...(r.stage ? [word(r.stage), r.progress ?? null, r.graduatedAt ?? null, r.holders ?? null] : []),
  ])
  return JSON.stringify({ words, list })
}

export function unpackRows<T extends Row = Row>(packed: string): T[] {
  const { words, list } = JSON.parse(packed) as { words: string[]; list: any[][] }
  return list.map(a => {
    const times = (at: number) => Object.fromEntries(TIMES.map((t, i) => [t, a[at + i]])) as Row['change'], img = image(a[6])
    return {
      mint: a[0], pair: a[1], dex: words[a[2]], name: a[3], symbol: a[4], quote: words[a[5]], ...(img ? { icon: img } : {}), price: a[7],
      change: times(8), volume: times(12), buys: times(16), sells: times(20), liquidity: a[24], marketCap: a[25], createdAt: a[26], boosts: a[27],
      ...(a[28] >= 0 ? { launchpad: words[a[28]] } : {}),
      ...(a.length > 29 ? { stage: words[a[29]], ...(a[30] !== null ? { progress: a[30] } : {}), ...(a[31] !== null ? { graduatedAt: a[31] } : {}), ...(a[32] !== null ? { holders: a[32] } : {}) } : {}),
    } as unknown as T
  })
}
/** A kept list, whichever way it was saved. */
export const rowsOf = <T extends Row = Row>(doc: { rows?: unknown[]; packed?: string } | null): T[] => (doc?.packed ? unpackRows<T>(doc.packed) : ((doc?.rows ?? []) as T[]))
