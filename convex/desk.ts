// The seven agents on the server. Every ten minutes `tick` reads real prices for their 14 markets. When a market has opened
// for a new day, the agents deal with it once: in the public record, and in each person's own simulation. The rules are in
// src/core/daily.ts, which the pages use too. It's all pretend money in
// here. robot.ts passes the record's trades on to the robots in people's own MT5, and coins.ts to their own trading wallets.
import { v } from 'convex/values'
import { advance, daysOf, addDays, openDays, pack, SINCE, TRADED, unpack, type History } from '../src/core/daily'
import { coinbaseBars, yahooBars } from '../src/core/feeds'
import { practiceGroupOf } from '../src/core/terminal'
import type { Bar, MarketKind } from '../src/core/types'
import { internal } from './_generated/api'
import { internalAction, internalMutation, internalQuery, mutation, query, type MutationCtx, type QueryCtx } from './_generated/server'
import { keep } from './practice'

const DAY = 86_400_000
/** Days kept for each market. The longest rule needs 200, and every number is worked out from at most 400. */
const KEPT = 520
/** Simulations dealt with in one go. */
const BATCH = 40
/** What a simulation may start with, in pretend dollars. */
export const AMOUNT = { min: 100, max: 100_000 } as const
const MARKETS = ['major', 'stock', 'forex'] as const
const market = v.union(v.literal('major'), v.literal('stock'), v.literal('forex'))
const SITE = 'https://arcsense.site'

type Small = [number, number, number, number, number]
const small = (b: Bar[]): string => JSON.stringify(b.slice(-KEPT).map((x): Small => [x.t, x.o, x.h, x.l, x.c]))
const large = (s: string): Bar[] => (JSON.parse(s) as Small[]).map(([t, o, h, l, c]) => ({ t, o, h, l, c, v: 0 }))

// ── Prices ───────────────────────────────────────────────────────────

async function getJson(url: string): Promise<unknown> {
  const r = await fetch(url, { headers: { accept: 'application/json', 'user-agent': 'Mozilla/5.0 SOLSENSE desk' }, signal: AbortSignal.timeout(12_000) })
  if (!r.ok) throw new Error(`${new URL(url).host} answered ${r.status}`)
  return r.json()
}

/** One market's days: the last few, or two years of them the first time. */
async function daysFrom(m: (typeof TRADED)[number], all: boolean): Promise<{ bars: Bar[]; price: number; at: number } | null> {
  const now = Date.now()
  if (m.market === 'major') {
    const page = (to: number) => getJson(`https://api.exchange.coinbase.com/products/${m.asks}/candles?granularity=86400&start=${new Date(to - 299 * DAY).toISOString()}&end=${new Date(to).toISOString()}`).then(coinbaseBars)
    const bars = daysOf(m.market, m.symbol, [...(all ? await page(now - 300 * DAY) : []), ...(await page(now))].sort((a, b) => a.t - b.t))
    return bars.length ? { bars, price: bars[bars.length - 1].c, at: now } : null
  }
  const ask = (host: string) => getJson(`https://${host}.finance.yahoo.com/v8/finance/chart/${encodeURIComponent(m.asks)}?interval=1d&range=${all ? '2y' : '1mo'}`)
  // Yahoo turns some servers away. SOLSENSE's own page asks the same thing, so its answer does as well.
  const raw = await ask('query1').catch(() => ask('query2')).catch(() => getJson(`${SITE}/desk/fx?pair=${m.symbol.replace('/', '')}&days=1`))
  const got = yahooBars(raw, m.asks), bars = daysOf(m.market, m.symbol, got?.bars ?? [])
  return got && bars.length ? { bars, price: got.price, at: got.at ?? bars[bars.length - 1].t } : null
}

/** The newest day kept for each market. Small on purpose: the full histories are only read when a market opens. */
export const known = internalQuery({ args: {}, handler: async (ctx): Promise<Record<string, number>> => (await ctx.db.query('deskNow').first())?.last ?? {} })

export const tick = internalAction({
  args: {},
  handler: async (ctx): Promise<string> => {
    const last = await ctx.runQuery(internal.desk.known, {}), have = new Set(Object.keys(last))
    const got = await Promise.all(TRADED.map(m => daysFrom(m, !have.has(m.symbol)).then(r => r && { market: m.market as (typeof MARKETS)[number], symbol: m.symbol, bars: small(have.has(m.symbol) ? r.bars.slice(-12) : r.bars), price: r.price, at: r.at }, e => { console.warn('desk: no prices for', m.symbol, String(e).slice(0, 90)); return null })))
    const feeds = got.flatMap(x => (x ? [x] : []))
    if (feeds.length) await ctx.runMutation(internal.desk.take, { feeds })
    return `${feeds.length} of ${TRADED.length} markets answered`
  },
})

// ── The agents' work ─────────────────────────────────────────────────

/** Every market's days, in the agents' order. */
async function histories(ctx: QueryCtx): Promise<History[]> {
  const rows = new Map((await ctx.db.query('deskBars').take(TRADED.length + 5)).map(r => [r.symbol, r]))
  return TRADED.flatMap(m => { const r = rows.get(m.symbol); return r ? [{ market: m.market, symbol: m.symbol, bars: large(r.bars) }] : [] })
}

/** Keeps the latest prices, and has the agents deal with any market that has opened for a new day. */
export const take = internalMutation({
  args: { feeds: v.array(v.object({ market, symbol: v.string(), bars: v.string(), price: v.number(), at: v.number() })) },
  handler: async (ctx, { feeds }): Promise<{ opened: number; dealt: number }> => {
    const now = await ctx.db.query('deskNow').first(), last: Record<string, number> = { ...now?.last }
    const isNew = (f: (typeof feeds)[number]) => { const newest = large(f.bars).pop(); return !!newest && (!(f.symbol in last) || Math.floor(newest.t / DAY) > Math.floor(last[f.symbol] / DAY)) }
    const opened = feeds.filter(isNew).length
    // When one market opens, every market's day is brought up to date, so the day before is closed at its real closing prices.
    if (opened) for (const f of feeds) {
      const had = await ctx.db.query('deskBars').withIndex('by_symbol', q => q.eq('symbol', f.symbol)).unique()
      const next = addDays(had ? large(had.bars) : [], large(f.bars))
      if (!next.length) continue
      const doc = { market: f.market, symbol: f.symbol, bars: small(next) }
      last[f.symbol] = next[next.length - 1].t
      if (had) await ctx.db.replace(had._id, doc)
      else await ctx.db.insert('deskBars', doc)
    }
    const row = {
      prices: { ...now?.prices, ...Object.fromEntries(feeds.map(f => [f.symbol, f.price])) }, traded: { ...now?.traded, ...Object.fromEntries(feeds.map(f => [f.symbol, f.at])) }, last, at: Date.now(), ...(now?.holding ? { holding: now.holding } : {}),
    }
    if (now) await ctx.db.replace(now._id, row)
    else await ctx.db.insert('deskNow', row)
    if (!opened) return { opened, dealt: 0 }
    const all = await histories(ctx)
    // The first time, it waits until every market is in, so none misses the first day.
    const record = await ctx.db.query('deskRecord').first()
    if (!record && all.length < TRADED.length) return { opened, dealt: 0 }
    const desk = record ? unpack(record.state) : openDays(), before = desk.fills.length, worth = desk.book.equity
    const dealt = advance(desk, all, SINCE), fresh = desk.fills.slice(before)
    if (record && dealt) await ctx.db.patch(record._id, { state: pack(desk), at: Date.now() })
    if (!record) await ctx.db.insert('deskRecord', { state: pack(desk), at: Date.now() })
    await ctx.scheduler.runAfter(0, internal.desk.people, { cursor: null })
    // Its currencies and gold go to the all-day practice accounts too. What it holds of them is kept beside the prices, so those pages needn't read the whole record.
    const pairs = (x: { market: MarketKind; symbol: string }) => x.market === 'forex' && !!practiceGroupOf(x.symbol)
    if (record) await keep(ctx, desk, fresh.filter(pairs), worth, () => Date.now())
    const beside = await ctx.db.query('deskNow').first()
    if (beside) await ctx.db.patch(beside._id, { holding: desk.book.positions.filter(pairs).map(p => ({ symbol: p.symbol, strategy: p.strategy, entry: p.entry, share: p.cost / desk.book.equity })) })
    // The same trades, as shares of an account, for the robots in people's own MT5.
    const passed = fresh.map(f => ({ id: f.id, symbol: f.symbol, market: f.market as (typeof MARKETS)[number], side: f.side, at: f.at, share: f.side === 'buy' ? f.notional / worth : 0 }))
    if (passed.length) await ctx.scheduler.runAfter(0, internal.robot.follow, { trades: passed })
    // And for the trading wallets that hold real money. When it was bought counts from now: the day opened minutes ago.
    const crypto = passed.filter(f => f.market === 'major').map(({ market: _, at: __, ...f }) => ({ ...f, at: Date.now() }))
    if (crypto.length) await ctx.scheduler.runAfter(0, internal.coins.follow, { trades: crypto })
    return { opened, dealt }
  },
})

/** Takes people's simulations through the same new days, a few at a time. */
export const people = internalMutation({
  args: { cursor: v.union(v.string(), v.null()) },
  handler: async (ctx, { cursor }): Promise<void> => {
    const all = await histories(ctx), page = await ctx.db.query('sims').paginate({ cursor, numItems: BATCH })
    for (const s of page.page) {
      try {
        const desk = unpack(s.state)
        desk.resting = s.resting
        const mine = all.filter(h => (s.markets as MarketKind[]).includes(h.market))
        // A day that opened before this simulation began is over for it, so it never buys at a price from before then.
        for (const h of mine) for (const b of h.bars.slice(-10)) if (b.t < s._creationTime) desk.done[h.symbol] = Math.max(desk.done[h.symbol] ?? 0, Math.floor(b.t / DAY))
        if (advance(desk, mine, 0)) await ctx.db.patch(s._id, { state: pack(desk), at: Date.now() })
      } catch (e) { console.error('desk: one simulation was left as it was', s._id, String(e).slice(0, 120)) } // One broken book never holds up the rest.
    }
    if (!page.isDone) await ctx.scheduler.runAfter(0, internal.desk.people, { cursor: page.continueCursor })
  },
})

// ── What the pages read ──────────────────────────────────────────────

/** The latest price of each market. Apart from the books, which change once a day, so those aren't sent again with every price. */
export const prices = query({
  args: {},
  handler: async ctx => {
    const now = await ctx.db.query('deskNow').first()
    return now && { prices: now.prices, at: now.at }
  },
})

/** The public record: the agents' own book. */
export const record = query({ args: {}, handler: async ctx => (await ctx.db.query('deskRecord').first())?.state ?? null })

const mineOf = async (ctx: QueryCtx) => {
  const user = await ctx.auth.getUserIdentity()
  if (!user) return null
  return { owner: user.tokenIdentifier, sim: await ctx.db.query('sims').withIndex('by_owner', q => q.eq('owner', user.tokenIdentifier)).unique() }
}

/** The signed-in person's own simulation. Null: they haven't started one. */
export const mine = query({
  args: {},
  handler: async ctx => {
    const me = await mineOf(ctx)
    if (!me?.sim) return null
    const { start, markets, resting, state, restarts, _creationTime } = me.sim
    return { start, markets, resting, state, restarts, began: _creationTime }
  },
})

const need = async (ctx: MutationCtx) => {
  const me = await mineOf(ctx)
  if (!me) throw new Error('Sign in first')
  return me
}

/** Starts a simulation, or starts it over. The agents take it from the next time each market opens. */
export const begin = mutation({
  args: { start: v.number(), markets: v.array(market) },
  handler: async (ctx, { start, markets }) => {
    const me = await need(ctx), picked = MARKETS.filter(m => markets.includes(m))
    if (!Number.isFinite(start) || start < AMOUNT.min || start > AMOUNT.max) return { problem: `Start with $${AMOUNT.min} to $${AMOUNT.max.toLocaleString('en-US')}.` }
    if (!picked.length) return { problem: 'Pick at least one market.' }
    const last = (await ctx.db.query('deskNow').first())?.last ?? {}
    if (Object.keys(last).length < TRADED.length) return { problem: 'The agents are still reading their prices. Try again in a few minutes.' }
    const desk = openDays(Math.round(start * 100) / 100)
    // Days that have already opened are over for this book, so it never buys at a price from before it began.
    for (const [symbol, t] of Object.entries(last)) desk.done[symbol] = Math.floor(t / DAY)
    if (me.sim) await ctx.db.delete(me.sim._id)
    await ctx.db.insert('sims', { owner: me.owner, start: desk.startCash, markets: picked, resting: false, state: pack(desk), at: Date.now(), restarts: me.sim ? me.sim.restarts + 1 : 0 })
    return { problem: null }
  },
})

/** Pauses buying, or starts it again. What it holds is still sold when it's due. */
export const rest = mutation({
  args: { on: v.boolean() },
  handler: async (ctx, { on }) => {
    const me = await need(ctx)
    if (me.sim && me.sim.resting !== on) await ctx.db.patch(me.sim._id, { resting: on })
  },
})
