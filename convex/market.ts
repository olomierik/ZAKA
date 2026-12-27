// Market data: the shared board every visitor watches, and per-coin reads cached for a few seconds.
import { v } from 'convex/values'
import { internal } from './_generated/api'
import type { Id } from './_generated/dataModel'
import { action, internalAction, internalMutation, internalQuery, mutation, query, type ActionCtx } from './_generated/server'
import { createUpstream } from '../api/_geckoterminal'
import { originsOf, jupiter } from './launches'
import { jupiterRow } from './lib/launch'
import { packRows, rowsOf } from './lib/packed'
import { row } from './schema'
import {
  bestPairs, heat, isAddress, listable, QUOTE_MINTS, TIMEFRAMES, toCandles, toRow, toTrades,
  type Candle, type Detail, type Row, type Trade,
} from './lib/market'

export const DEX = 'https://api.dexscreener.com'
// GeckoTerminal: free without a key. With COINGECKO_API_KEY set in Convex, CoinGecko's copy of the same data, on a rate
// limit of our own; a refused or used-up key falls back to the free one.
const gecko = createUpstream(process.env.COINGECKO_API_KEY, ((url: string, init?: RequestInit) => {
  const headers = new Headers(init?.headers)
  headers.delete('user-agent')
  return fetch(url, { ...init, headers })
}) as typeof fetch)

/** How often the coin lists are refreshed at most, and only while someone has one open (see `touch`). They're the largest thing
 *  Convex reads and writes for us, and the free plan counts it. The test copy waits longer: LIST_MINUTES in its environment. */
export const listEvery = () => (Number(process.env.LIST_MINUTES) || 3) * 60_000 - 5_000
const BOARD_SIZE = 200
/** Upstream calls a minute that visitors' pages may cause, all together. The free APIs refuse more. */
const CALLS_PER_MINUTE = 150

export async function getJson(url: string, extra: Record<string, string> = {}): Promise<unknown> {
  const res = await fetch(url, { headers: { accept: 'application/json', ...extra }, signal: AbortSignal.timeout(12_000) })
  if (!res.ok) throw new Error(`${new URL(url).hostname} answered ${res.status}`)
  return await res.json()
}

export async function getGecko(path: string, network = 'solana'): Promise<unknown> {
  const res = await gecko.fetch(`/networks/${network}${path}`, { signal: AbortSignal.timeout(12_000) })
  if (!res.ok) throw new Error(`GeckoTerminal answered ${res.status}`)
  return await res.json()
}

/** DexScreener's pools for these coins, 30 coins to a call. Calls that fail leave their coins out. */
export async function dexPairs(mints: string[]): Promise<unknown[]> {
  const batches: string[][] = []
  for (let i = 0; i < mints.length; i += 30) batches.push(mints.slice(i, i + 30))
  const answers = await Promise.allSettled(batches.map(b => getJson(`${DEX}/tokens/v1/solana/${b.join(',')}`)))
  return answers.flatMap(a => (a.status === 'fulfilled' && Array.isArray(a.value) ? (a.value as unknown[]) : []))
}

// ── The board ────────────────────────────────────────────────────────

export const board = query({
  args: {},
  handler: async ctx => {
    const doc = await ctx.db.query('boards').withIndex('by_key', q => q.eq('key', 'main')).unique()
    return doc ? { rows: rowsOf<Row>(doc), updatedAt: doc.updatedAt } : null
  },
})

/** Open pages call this. The first call after `listEvery` starts a refresh; the rest do nothing. */
export const touch = mutation({
  args: {},
  handler: async ctx => {
    const now = Date.now()
    const lease = await ctx.db.query('leases').withIndex('by_key', q => q.eq('key', 'board')).unique()
    if (lease && now - lease.at < listEvery()) return
    if (lease) await ctx.db.patch(lease._id, { at: now })
    else await ctx.db.insert('leases', { key: 'board', at: now, count: 0 })
    await ctx.scheduler.runAfter(0, internal.market.refresh, {})
  },
})

export const refresh = internalAction({
  args: {},
  handler: async ctx => {
    const sources = await Promise.allSettled([
      getJson(`${DEX}/token-boosts/top/v1`),
      getJson(`${DEX}/token-profiles/latest/v1`),
      // GeckoTerminal only says which coins to look at, and allows few calls, so these are kept for minutes: its calls
      // are needed for coin pages' charts and trades. Prices come from DexScreener below, every time.
      poolMints(ctx, '/trending_pools?page=1', 240_000),
      poolMints(ctx, '/trending_pools?page=2', 420_000),
      poolMints(ctx, '/new_pools?page=1', 150_000),
      poolMints(ctx, '/pools?page=1&sort=h24_volume_usd_desc', 600_000),
    ])
    const [boosted, profiles, ...pools] = sources.map(s => (s.status === 'fulfilled' ? s.value : null))
    const failed = sources.filter(s => s.status === 'rejected').map(s => String((s as PromiseRejectedResult).reason))
    if (failed.length) console.warn('board sources failed:', failed.join('; '))

    const mints = new Set<string>()
    const boosts = new Map<string, number>()
    const add = (mint: unknown) => {
      if (typeof mint === 'string' && isAddress(mint) && !QUOTE_MINTS.has(mint)) mints.add(mint)
    }
    type Profile = { chainId?: string; tokenAddress?: string; totalAmount?: number }
    for (const page of pools) for (const mint of Array.isArray(page) ? page : []) add(mint)
    for (const list of [boosted, profiles]) {
      for (const t of Array.isArray(list) ? (list as Profile[]) : []) {
        if (t.chainId !== 'solana') continue
        add(t.tokenAddress)
        if (t.tokenAddress && typeof t.totalAmount === 'number') boosts.set(t.tokenAddress, t.totalAmount)
      }
    }
    // Coins already on the board stay candidates, so the list builds up instead of flickering with its sources.
    const before = await ctx.runQuery(internal.market.boardBefore, {}), was = new Map(before.coins.map(c => [c.mint, c]))
    before.coins.forEach(c => add(c.mint))

    const pairs = await dexPairs([...mints].slice(0, 330))


    const rows = bestPairs(pairs, boosts).map(toRow).filter(listable).sort((a, b) => heat(b) - heat(a)).slice(0, BOARD_SIZE)
    // Better an older board than an empty one when the sources are down.
    if (rows.length < 10) {
      console.error(`board refresh kept the old board: only ${rows.length} coins came back`)
      return
    }
    // A coin's launchpad never changes, so only the ones the last board didn't name are looked up.
    const origins = await originsOf(ctx, rows.map(r => r.mint).filter(m => !was.get(m)?.launchpad))
    await ctx.runMutation(internal.market.saveBoard, { id: before.id, rows: rows.map(r => {
      const from = origins.get(r.mint) ?? was.get(r.mint), icon = r.icon ?? from?.icon
      return { ...r, ...(from?.launchpad ? { launchpad: from.launchpad } : {}), ...(icon ? { icon } : {}) }
    }) })
  },
})

/** The last board, read once a refresh: its coins, and where to save the next one. */
export const boardBefore = internalQuery({
  args: {},
  handler: async (ctx): Promise<{ id?: Id<'boards'>; coins: { mint: string; launchpad?: string; icon?: string }[] }> => {
    const doc = await ctx.db.query('boards').withIndex('by_key', q => q.eq('key', 'main')).unique()
    return { id: doc?._id, coins: rowsOf<Row>(doc).map(({ mint, launchpad, icon }) => ({ mint, launchpad, icon })) }
  },
})

export const saveBoard = internalMutation({
  args: { rows: v.array(row), id: v.optional(v.id('boards')) },
  handler: async (ctx, { rows, id }) => {
    const value = { key: 'main', packed: packRows(rows), updatedAt: Date.now() }
    if (id) await ctx.db.replace(id, value)
    else await ctx.db.insert('boards', value)
  },
})

// ── Cached reads ─────────────────────────────────────────────────────

export const cached = internalQuery({
  args: { key: v.string() },
  handler: async (ctx, { key }) => {
    const doc = await ctx.db.query('cache').withIndex('by_key', q => q.eq('key', key)).unique()
    return doc ? { json: doc.json, expiresAt: doc.expiresAt } : null
  },
})

export const store = internalMutation({
  args: { key: v.string(), json: v.string(), ttl: v.number() },
  handler: async (ctx, { key, json, ttl }) => {
    const doc = await ctx.db.query('cache').withIndex('by_key', q => q.eq('key', key)).unique()
    const value = { key, json, expiresAt: Date.now() + ttl }
    if (doc) await ctx.db.replace(doc._id, value)
    else await ctx.db.insert('cache', value)
  },
})

/** Takes one of this minute's upstream calls. False when they're used up. */
export const spend = internalMutation({
  args: {},
  handler: async (ctx): Promise<boolean> => {
    const now = Date.now()
    const lease = await ctx.db.query('leases').withIndex('by_key', q => q.eq('key', 'calls')).unique()
    if (!lease) {
      await ctx.db.insert('leases', { key: 'calls', at: now, count: 1 })
      return true
    }
    if (now - lease.at >= 60_000) {
      await ctx.db.patch(lease._id, { at: now, count: 1 })
      return true
    }
    if (lease.count >= CALLS_PER_MINUTE) return false
    await ctx.db.patch(lease._id, { count: lease.count + 1 })
    return true
  },
})

/** Deletes expired answers, a batch at a time (convex/crons.ts). */
export const sweep = internalMutation({
  args: {},
  handler: async ctx => {
    // An hour's grace: an expired answer is still served when the source is down.
    const old = await ctx.db.query('cache').withIndex('by_expiry', q => q.lt('expiresAt', Date.now() - 3_600_000)).take(300)
    for (const doc of old) await ctx.db.delete(doc._id)
    if (old.length === 300) await ctx.scheduler.runAfter(0, internal.market.sweep, {})
  },
})

/** The answer from the cache, else from upstream; and the last good answer when upstream is busy or down. */
export async function through<T>(ctx: ActionCtx, key: string, ttl: number, load: () => Promise<T>): Promise<T> {
  const hit: { json: string; expiresAt: number } | null = await ctx.runQuery(internal.market.cached, { key })
  if (hit && hit.expiresAt > Date.now()) return JSON.parse(hit.json) as T
  try {
    const allowed: boolean = await ctx.runMutation(internal.market.spend, {})
    if (!allowed) throw new Error('This minute’s market data calls are used up')
    const value = await load()
    await ctx.runMutation(internal.market.store, { key, json: JSON.stringify(value), ttl })
    return value
  } catch (e) {
    if (hit) return JSON.parse(hit.json) as T
    throw e
  }
}

/** The coins in one of GeckoTerminal's pool lists. */
export async function poolMints(ctx: ActionCtx, path: string, ttl: number): Promise<string[]> {
  return await through(ctx, `pools:${path}`, ttl, async () => {
    type Pool = { relationships?: { base_token?: { data?: { id?: string } } } }
    const page = (await getGecko(path)) as { data?: Pool[] }
    return (page.data ?? []).map(p => p.relationships?.base_token?.data?.id?.replace(/^solana_/, '') ?? '').filter(isAddress)
  })
}

/** A coin's page: its best pool, with links. Null when no Solana pool trades it. */
export const token = action({
  args: { mint: v.string() },
  handler: async (ctx, { mint }): Promise<Detail | null> => {
    if (!isAddress(mint)) return null
    return await through(ctx, `token:${mint}`, 12_000, async () => {
      const pairs = await getJson(`${DEX}/tokens/v1/solana/${mint}`)
      const listed = bestPairs(Array.isArray(pairs) ? pairs : []).find(d => d.mint === mint)
      if (listed) return listed
      const launch: Row | null = await ctx.runQuery(internal.launches.byMint, { mint })
      if (launch) return { ...launch, links: [] }
      // Too young for DexScreener: Jupiter lists a coin within seconds of its launch.
      const found = await jupiter(`/search?query=${mint}`).catch(() => null)
      const row = (Array.isArray(found) ? found : []).map(jupiterRow).find(r => r?.mint === mint)
      return row ? { ...row, links: [] } : null
    })
  },
})

/** Rows for coins that aren't on the board (a watchlist's), up to 30 at once. */
export const tokens = action({
  args: { mints: v.array(v.string()) },
  handler: async (ctx, { mints }): Promise<Row[]> => {
    const list = [...new Set(mints)].filter(isAddress).sort().slice(0, 30)
    if (!list.length) return []
    return await through(ctx, `tokens:${list.join(',')}`, 30_000, async () => {
      const pairs = await getJson(`${DEX}/tokens/v1/solana/${list.join(',')}`)
      return bestPairs(Array.isArray(pairs) ? pairs : []).map(toRow)
    })
  },
})

export const search = action({
  args: { q: v.string() },
  handler: async (ctx, { q }): Promise<Row[]> => {
    const text = q.trim().slice(0, 60)
    if (text.length < 2) return []
    // Addresses are case-sensitive; names aren't.
    const key = isAddress(text) ? text : text.toLowerCase()
    return await through(ctx, `search:${key}`, 30_000, async () => {
      const found = isAddress(text)
        ? { pairs: await getJson(`${DEX}/tokens/v1/solana/${text}`) }
        : ((await getJson(`${DEX}/latest/dex/search?q=${encodeURIComponent(text)}`)) as { pairs?: unknown })
      return bestPairs(Array.isArray(found.pairs) ? found.pairs : [])
        .map(toRow)
        .sort((a, b) => b.liquidity - a.liquidity)
        .slice(0, 12)
    })
  },
})

export const candles = action({
  args: {
    pair: v.string(),
    mint: v.string(),
    timeframe: v.union(v.literal('1m'), v.literal('5m'), v.literal('15m'), v.literal('1h'), v.literal('4h'), v.literal('1d')),
  },
  handler: async (ctx, { pair, mint, timeframe }): Promise<Candle[]> => {
    if (!isAddress(pair) || !isAddress(mint)) return []
    const { unit, aggregate } = TIMEFRAMES[timeframe]
    return await through(ctx, `candles:${pair}:${mint}:${timeframe}`, timeframe === '1m' ? 55_000 : 110_000, async () =>
      toCandles(await getGecko(`/pools/${pair}/ohlcv/${unit}?aggregate=${aggregate}&limit=300&currency=usd&token=${mint}`)))
  },
})

export const trades = action({
  args: { pair: v.string(), mint: v.string() },
  handler: async (ctx, { pair, mint }): Promise<Trade[]> => {
    if (!isAddress(pair) || !isAddress(mint)) return []
    return await through(ctx, `trades:${pair}:${mint}`, 28_000, async () => toTrades(await getGecko(`/pools/${pair}/trades`), mint))
  },
})
