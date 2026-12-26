// More markets for MT5 demo accounts on the practice pace (fast.ts): indexes, oil, silver, more currencies and more coins
// (src/core/wide.ts), with the agents' daily rules. A book of its own, apart from the public record, so it's plain which
// groups earn their place. Never for real money: robot.ts only passes these to robots on the practice pace.
import { v } from 'convex/values'
import { advance, DAY, daysOf, openDays, pack, unpack, WARMUP, type History } from '../src/core/daily'
import { yahooBars } from '../src/core/feeds'
import type { Bar } from '../src/core/types'
import { EXTRA, WIDE_PART, wideNights } from '../src/core/wide'
import { internal } from './_generated/api'
import { internalAction, internalMutation, internalQuery } from './_generated/server'
import { keep, needed } from './practice'

/** Days sent for each market: the rules look at 400 at most, the longest needs 200. */
const SENT = 420
/** Sydney's day opens the evening before in UTC, so it's how long ago a day opened that counts. */
const LATEST = 20 * 3_600_000
const today = (now: number) => Math.floor(now / DAY)

/** The markets still to be dealt with today. Only coins trade at weekends. Null: nobody is on the practice pace. */
export const waiting = internalQuery({
  args: {},
  handler: async (ctx): Promise<string[] | null> => {
    if (!await needed(ctx)) return null
    const row = await ctx.db.query('wideDesk').first(), done = row ? unpack(row.state).done : {}, now = Date.now(), weekend = [0, 6].includes(new Date(now).getUTCDay())
    return EXTRA.filter(e => (done[e.symbol] ?? 0) < today(now) && (e.market === 'major' || !weekend)).map(e => e.symbol)
  },
})

/** What the book holds, in markets open today: their prices are read again each time, so people see what their trades are worth. */
export const holding = internalQuery({
  args: {},
  handler: async (ctx): Promise<string[]> => {
    const row = await ctx.db.query('wideDesk').first(), weekend = [0, 6].includes(new Date(Date.now()).getUTCDay())
    return row ? unpack(row.state).book.positions.filter(p => p.market === 'major' || !weekend).map(p => p.symbol) : []
  },
})

export const tick = internalAction({
  args: {},
  handler: async (ctx): Promise<string> => {
    const left = await ctx.runQuery(internal.wide.waiting, {})
    if (!left) return 'nobody is on this pace'
    const want = new Set([...left, ...await ctx.runQuery(internal.wide.holding, {})])
    if (!want.size) return 'every market is dealt with for today'
    const ask = async (host: string, asks: string) => {
      const r = await fetch(`https://${host}.finance.yahoo.com/v8/finance/chart/${encodeURIComponent(asks)}?interval=1d&range=2y`, { headers: { accept: 'application/json', 'user-agent': 'Mozilla/5.0 SOLSENSE desk' }, signal: AbortSignal.timeout(12_000) })
      if (!r.ok) throw new Error(`${host} answered ${r.status}`)
      return yahooBars(await r.json())
    }
    const got = await Promise.all(EXTRA.filter(e => want.has(e.symbol)).map(async e => {
      const f = await ask('query1', e.asks).catch(() => ask('query2', e.asks)).catch(() => null), bars = f ? daysOf(e.market, e.symbol, f.bars) : []
      return f && f.price > 0 && bars.length ? [{ symbol: e.symbol, price: f.price, bars: JSON.stringify(bars.slice(-SENT).map(b => [b.t, b.o, b.h, b.l, b.c])) }] : []
    }))
    return ctx.runMutation(internal.wide.take, { feeds: got.flat() })
  },
})

export const take = internalMutation({
  args: { feeds: v.array(v.object({ symbol: v.string(), price: v.number(), bars: v.string() })) },
  handler: async (ctx, { feeds }): Promise<string> => {
    const now = Date.now(), row = await ctx.db.query('wideDesk').first(), first = !row, began = row?.began ?? today(now)
    const all: History[] = EXTRA.flatMap(e => {
      const f = feeds.find(x => x.symbol === e.symbol)
      if (!f) return []
      const bars = (JSON.parse(f.bars) as number[][]).map(([t, o, h, l, c]): Bar => ({ t, o, h, l, c, v: 0 })), last = bars[bars.length - 1]
      // The first day has been open a while: the agents join it at the price of this moment, not at one that's gone.
      if (first && today(last.t) === began) bars[bars.length - 1] = { ...last, o: f.price }
      return bars.length > WARMUP ? [{ market: e.market, symbol: e.symbol, bars, rules: e.rules }] : []
    })
    if (!all.length) return 'no prices yet'
    const desk = row ? unpack(row.state) : { ...openDays(), part: WIDE_PART }, before = desk.fills.length, worth = desk.book.equity
    // A practice book that stopped after a 20% fall starts counting again once it has sold everything: it's there to be watched.
    if (desk.book.halted && !desk.book.positions.length) { desk.book.halted = null; desk.book.peak = desk.book.equity }
    const dealt = advance(desk, all, began * DAY, undefined, wideNights), fresh = desk.fills.slice(before)
    const prices = { ...row?.prices, ...Object.fromEntries(feeds.map(f => [f.symbol, f.price])) }, doc = { state: pack(desk), prices, began, at: now }
    if (row) await ctx.db.replace(row._id, doc)
    else await ctx.db.insert('wideDesk', doc)
    // A day that opened hours ago was dealt with now, at its opening price, so that's when it's told: nobody joins in between.
    await keep(ctx, desk, fresh, worth, () => now)
    // A day found late is still today's, and the robot checks its broker's price against ours before it buys.
    const trades = fresh.filter(f => first || now - f.at < LATEST).map(f => ({ id: `wide ${f.id}`, symbol: f.symbol, market: f.market as 'major' | 'stock' | 'forex', side: f.side, at: now, share: f.side === 'buy' ? f.notional / worth : 0 }))
    if (trades.length) await ctx.scheduler.runAfter(0, internal.robot.follow, { trades, fast: true })
    return `${dealt} markets dealt with: ${trades.map(t => `${t.side} ${t.symbol}`).join(', ') || 'no trades'}`
  },
})
