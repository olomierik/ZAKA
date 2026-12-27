// The launchpad lists (New, About to graduate, Graduated), refreshed only while someone is looking at them.
import { v } from 'convex/values'
import { readCurves, SOL_RPC_SERVER } from '../api/_solCore'
import { internal } from './_generated/api'
import type { Id } from './_generated/dataModel'
import { internalAction, internalMutation, internalQuery, mutation, query, type ActionCtx } from './_generated/server'
import { curveName, DEX_VENUES, geckoRows, jupiterRow, PAD_VENUES, pickLaunches, toLaunch, toOrigin, type LaunchRow, type Origin } from './lib/launch'
import { bestPairs, isAddress, QUOTE_MINTS, toRow, type Row } from './lib/market'
import { packRows, rowsOf } from './lib/packed'
import { dexPairs, getGecko, getJson, listEvery, poolMints, through, DEX } from './market'
import { launchRow, origin } from './schema'

const JUP = 'https://api.jup.ag/tokens/v2'
/** The newest graduated coins nobody has checked yet, in `cache`. */
export const GRADUATES = 'launches:graduates'
/** Jupiter's own rate limit when JUPITER_API_KEY is set in Convex; its free allowance (a few calls every ten seconds) otherwise. */
export const jupiter = (path: string): Promise<unknown> => {
  const key = process.env.JUPITER_API_KEY?.trim()
  return getJson(JUP + path, key ? { 'x-api-key': key } : {})
}

const asList = (v: unknown): unknown[] => (Array.isArray(v) ? v : [])

export const board = query({
  args: {},
  handler: async ctx => {
    const doc = await ctx.db.query('launches').first()
    return doc ? { rows: rowsOf<LaunchRow>(doc), updatedAt: doc.updatedAt } : null
  },
})

/** Open launchpad pages call this; the first call after `listEvery` starts a refresh. */
export const touch = mutation({
  args: {},
  handler: async ctx => {
    const now = Date.now()
    const lease = await ctx.db.query('leases').withIndex('by_key', q => q.eq('key', 'launches')).unique()
    if (lease && now - lease.at < listEvery()) return
    const turn = lease ? lease.count + 1 : 0
    if (lease) await ctx.db.patch(lease._id, { at: now, count: turn })
    else await ctx.db.insert('leases', { key: 'launches', at: now, count: turn })
    await ctx.scheduler.runAfter(0, internal.launches.refresh, { turn })
  },
})

export const known = internalQuery({
  args: {},
  handler: async (ctx): Promise<{ id?: Id<'launches'>; rows: Row[] }> => { const doc = await ctx.db.query('launches').first(); return { id: doc?._id, rows: rowsOf(doc) } },
})

export const save = internalMutation({
  args: { rows: v.array(launchRow), id: v.optional(v.id('launches')) },
  handler: async (ctx, { rows, id }) => {
    const value = { packed: packRows(rows), updatedAt: Date.now() }
    if (id) await ctx.db.replace(id, value)
    else await ctx.db.insert('launches', value)
    // The newest graduates on their own, so the coin checker doesn't read the whole list for them (check.ts).
    const json = JSON.stringify(rows.filter(r => r.stage === 'graduated').sort((a, b) => (b.graduatedAt ?? 0) - (a.graduatedAt ?? 0)).slice(0, 20).map(r => r.mint))
    const kept = await ctx.db.query('cache').withIndex('by_key', q => q.eq('key', GRADUATES)).unique(), next = { key: GRADUATES, json, expiresAt: Date.now() + 30 * 86_400_000 }
    if (kept) await ctx.db.replace(kept._id, next)
    else await ctx.db.insert('cache', next)
  },
})

// ── Where each coin came from ────────────────────────────────────────

export const savedOrigins = internalQuery({
  args: { mints: v.array(v.string()) },
  handler: async (ctx, { mints }) => {
    const docs = await Promise.all(mints.map(mint => ctx.db.query('origins').withIndex('by_mint', q => q.eq('mint', mint)).unique()))
    return docs.flatMap(d => (d ? [{ mint: d.mint, launchpad: d.launchpad, graduatedAt: d.graduatedAt, holders: d.holders, ...(d.icon ? { icon: d.icon } : {}), at: d.at }] : []))
  },
})

export const saveOrigins = internalMutation({
  args: { origins: v.array(origin) },
  handler: async (ctx, { origins }) => {
    for (const o of origins) {
      const doc = await ctx.db.query('origins').withIndex('by_mint', q => q.eq('mint', o.mint)).unique()
      const value = { ...o, at: Date.now() }
      if (doc) await ctx.db.replace(doc._id, value)
      else await ctx.db.insert('origins', value)
    }
  },
})

/** Origins nobody has needed for a week, a batch at a time (convex/crons.ts). */
export const sweep = internalMutation({
  args: {},
  handler: async ctx => {
    const old = await ctx.db.query('origins').withIndex('by_at', q => q.lt('at', Date.now() - 7 * 86_400_000)).take(300)
    for (const doc of old) await ctx.db.delete(doc._id)
    if (old.length === 300) await ctx.scheduler.runAfter(0, internal.launches.sweep, {})
  },
})

/**
 * Each coin's launchpad. A launchpad never changes, so an answer is kept; a coin that hadn't graduated is asked about
 * again after ten minutes. At most 100 coins are asked about per call, in one request, and the rest wait their turn.
 */
export async function originsOf(ctx: ActionCtx, mints: string[], fresh: Origin[] = []): Promise<Map<string, Origin>> {
  const now = Date.now()
  const saved: (Origin & { at: number })[] = await ctx.runQuery(internal.launches.savedOrigins, { mints })
  const out = new Map<string, Origin>(saved.map(({ at: _at, ...o }) => [o.mint, o]))
  for (const o of fresh) out.set(o.mint, o)
  const settled = new Set(saved.filter(o => o.graduatedAt || (!o.launchpad && now - o.at < 6 * 3_600_000) || now - o.at < 600_000).map(o => o.mint))
  fresh.forEach(o => settled.add(o.mint))
  // Coins never asked about go first.
  const ask = mints.filter(m => !settled.has(m)).sort((a, b) => Number(out.has(a)) - Number(out.has(b))).slice(0, 100)
  const learned = [...fresh]
  if (ask.length) {
    try {
      const answer = await jupiter(`/search?query=${ask.join(',')}`)
      const got = new Map((Array.isArray(answer) ? answer : []).flatMap(t => { const o = toOrigin(t); return o ? [[o.mint, o] as const] : [] }))
      // A coin Jupiter doesn't list has no launchpad as far as anyone knows; it's asked about again later.
      for (const mint of ask) learned.push(got.get(mint) ?? out.get(mint) ?? { mint, launchpad: '', graduatedAt: 0, holders: 0 })
    } catch (e) {
      console.warn('launchpads not read:', String(e))
    }
  }
  for (const o of learned) out.set(o.mint, o)
  if (learned.length) await ctx.runMutation(internal.launches.saveOrigins, { origins: learned })
  return out
}

// ── The refresh ──────────────────────────────────────────────────────

export const refresh = internalAction({
  args: { turn: v.number() },
  handler: async (ctx, { turn }) => {
    const pads = Object.keys(PAD_VENUES)
    const venue = pads[turn % pads.length]
    const sources = await Promise.allSettled([
      jupiter('/recent'),
      through(ctx, 'jup:trending5m', 170_000, async () => asList(await jupiter('/toptrending/5m?limit=100')).flatMap(t => toOrigin(t) ?? [])),
      through(ctx, 'jup:traded1h', 290_000, async () => asList(await jupiter('/toptraded/1h?limit=100')).flatMap(t => toOrigin(t) ?? [])),
      venueRows(ctx, venue, true),
      poolMints(ctx, '/new_pools?page=1', 150_000),
      through(ctx, 'dex:profiles', 60_000, async () => asList(await getJson(`${DEX}/token-profiles/latest/v1`)).flatMap(p => { const { chainId, tokenAddress } = p as { chainId?: string; tokenAddress?: string }; return chainId === 'solana' && tokenAddress ? [tokenAddress] : [] })),
    ])
    const failed = sources.filter(s => s.status === 'rejected').map(s => String((s as PromiseRejectedResult).reason))
    if (failed.length) console.warn(`launch sources failed (${venue}):`, failed.join('; '))
    const [recent, trending, traded, , newMints, profiles] = sources.map(s => (s.status === 'fulfilled' ? asList(s.value) : []))

    const fresh = [...recent.flatMap(t => toOrigin(t) ?? []), ...(trending as Origin[]), ...(traded as Origin[])].filter(o => o.launchpad)
    const young = new Map(recent.flatMap(t => { const r = jupiterRow(t); return r ? [[r.mint, r] as const] : [] }))
    const searches = await Promise.allSettled(DEX_VENUES.map(q => getJson(`${DEX}/latest/dex/search?q=${q}`)))
    const found = searches.flatMap(s => (s.status === 'fulfilled' ? asList((s.value as { pairs?: unknown }).pairs) : []))
    // Every venue's last answer, not only the one read this time.
    const gecko = new Map((await Promise.all(pads.map(p => venueRows(ctx, p, false)))).flat().map(r => [r.mint, r]))
    const { id, rows: before }: { id?: Id<'launches'>; rows: Row[] } = await ctx.runQuery(internal.launches.known, {})
    const mints = [...new Set([...young.keys(), ...gecko.keys(), ...before.map(r => r.mint), ...newMints, ...fresh.filter(o => o.graduatedAt > Date.now() - 3 * 86_400_000).map(o => o.mint), ...profiles])]
      .filter((m): m is string => typeof m === 'string' && isAddress(m) && !QUOTE_MINTS.has(m))
      .slice(0, 390)

    const rows = new Map(bestPairs([...found, ...(await dexPairs(mints))]).map(d => [d.mint, toRow(d)]))
    for (const [mint, r] of gecko) if (!rows.has(mint)) rows.set(mint, r)
    // Seconds-old coins DexScreener doesn't have yet, and ones Jupiter showed a moment ago.
    for (const r of before) if (!rows.has(r.mint) && r.pair === '' && Date.now() - r.createdAt < 600_000) rows.set(r.mint, toBare(r))
    for (const [mint, r] of young) if (!rows.has(mint)) rows.set(mint, r)

    const origins = await originsOf(ctx, [...rows.keys()], fresh.filter(o => rows.has(o.mint)))
    const onCurve = [...rows.values()].filter(r => r.pair && !origins.get(r.mint)?.graduatedAt && (curveName(r.dex) || r.liquidity < 100))
    const curves = await readCurves(onCurve.map(r => ({ address: r.mint, pool: r.pair })), SOL_RPC_SERVER, new Map())
    if (onCurve.length && !curves.size) console.warn('no launch curve could be read')

    const now = Date.now()
    const launches = pickLaunches([...rows.values()].flatMap(r => toLaunch(r, origins.get(r.mint), curves.get(r.mint), now) ?? []))
    if (launches.length < 5) {
      console.error(`launch refresh kept the old lists: only ${launches.length} coins came back`)
      return
    }
    await ctx.runMutation(internal.launches.save, { rows: launches, id })
  },
})

/** A launchpad's busiest curves from GeckoTerminal: asked for now, or only what's been kept. */
async function venueRows(ctx: ActionCtx, venue: string, ask: boolean): Promise<Row[]> {
  const key = `venue:${venue}`
  if (ask) return await through(ctx, key, 120_000, async () => geckoRows(await getGecko(`/dexes/${venue}/pools?page=1&sort=h24_volume_usd_desc&include=base_token`), venue))
  const hit: { json: string } | null = await ctx.runQuery(internal.market.cached, { key })
  return hit ? (JSON.parse(hit.json) as Row[]) : []
}

/** One coin's row from the lists, for its page when DexScreener doesn't have it. */
export const byMint = internalQuery({
  args: { mint: v.string() },
  handler: async (ctx, { mint }): Promise<Row | null> => {
    const r = rowsOf<LaunchRow>(await ctx.db.query('launches').first()).find(x => x.mint === mint)
    return r?.pair ? { ...toBare(r), launchpad: r.launchpad } : null
  },
})

/** A saved launch row without its launch fields, to be judged afresh. */
function toBare(r: Row): Row {
  const { mint, pair, dex, name, symbol, quote, icon, price, change, volume, buys, sells, liquidity, marketCap, createdAt, boosts } = r
  return { mint, pair, dex, name, symbol, quote, ...(icon ? { icon } : {}), price, change, volume, buys, sells, liquidity, marketCap, createdAt, boosts }
}
