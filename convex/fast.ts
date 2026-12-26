// The practice pace: the seven agents on Bitcoin and Ether every 15 minutes, for MT5 demo accounts whose robot was put on it
// (robot.ts, `pace`). It's for watching the agents and the robot work, not for making money: on the 90 days before
// 26 December 2026 it made about 3 trades a day and lost about 4% at a cheap broker's costs. So it's never for real money,
// and it has a book of its own: the public record (desk.ts) never hears of it.
//
// The rules are the daily ones (src/core/daily.ts). Each quarter of an hour is handed to them as if it were a day.
import { v } from 'convex/values'
import { advance, DAY, oneADay, openDays, pack, TRADED, unpack, WARMUP, type History } from '../src/core/daily'
import { coinbaseBars } from '../src/core/feeds'
import type { Bar } from '../src/core/types'
import { internal } from './_generated/api'
import { internalAction, internalMutation, internalQuery } from './_generated/server'

export const STEP = 15 * 60_000
/** A new book starts within this long of a quarter opening, or waits for the next one, so its first buy isn't late. */
const FRESH = 5 * 60_000
const MARKETS = TRADED.filter(t => t.market === 'major')
/** Quarters of an hour the book's own history keeps: about three weeks. */
const KEPT = 2_000

/** A quarter of an hour, as the day it stands for. And back again. */
export const asDay = (t: number) => Math.floor(t / STEP) * DAY
export const asTime = (day: number) => Math.floor(day / DAY) * STEP

/** Whether anybody's robot is on this pace, and the newest quarter dealt with. */
export const known = internalQuery({
  args: {},
  handler: async (ctx): Promise<{ on: boolean; day: number }> => {
    const on = (await ctx.db.query('robots').withIndex('by_on', q => q.eq('on', true)).collect()).some(r => r.fast && !r.real), row = await ctx.db.query('fastDesk').first()
    return { on, day: row ? Math.min(...MARKETS.map(m => unpack(row.state).done[m.symbol] ?? 0)) : 0 }
  },
})

export const tick = internalAction({
  args: {},
  handler: async (ctx): Promise<string> => {
    const k = await ctx.runQuery(internal.fast.known, {}), now = Date.now()
    if (!k.on) return 'nobody is on this pace'
    if (k.day >= Math.floor(now / STEP)) return 'this quarter is dealt with'
    const feeds = await Promise.all(MARKETS.map(async m => {
      const r = await fetch(`https://api.exchange.coinbase.com/products/${m.asks}/candles?granularity=${STEP / 1000}&start=${new Date(now - 299 * STEP).toISOString()}&end=${new Date(now).toISOString()}`, { headers: { accept: 'application/json', 'user-agent': 'SOLSENSE desk' }, signal: AbortSignal.timeout(12_000) })
      if (!r.ok) throw new Error(`Coinbase answered ${r.status}`)
      return { symbol: m.symbol, bars: JSON.stringify(coinbaseBars(await r.json()).map(b => [b.t, b.o, b.h, b.l, b.c])) }
    }))
    return ctx.runMutation(internal.fast.take, { feeds })
  },
})

export const take = internalMutation({
  args: { feeds: v.array(v.object({ symbol: v.string(), bars: v.string() })) },
  handler: async (ctx, { feeds }): Promise<string> => {
    const now = Date.now(), quarter = asDay(now), all: History[] = MARKETS.flatMap(m => {
      const f = feeds.find(x => x.symbol === m.symbol)
      const bars = f ? oneADay((JSON.parse(f.bars) as number[][]).map(([t, o, h, l, c]): Bar => ({ t: asDay(t), o, h, l, c, v: 0 })).sort((a, b) => a.t - b.t)) : []
      return bars.length >= WARMUP ? [{ market: m.market, symbol: m.symbol, bars }] : []
    })
    // Both, up to this quarter, or it's tried again in two minutes. One without the other would be dealt with out of step.
    if (all.length < MARKETS.length || all.some(h => h.bars[h.bars.length - 1].t !== quarter)) return 'the newest prices aren’t in yet'
    const row = await ctx.db.query('fastDesk').first()
    if (!row && now - asTime(quarter) > FRESH) return 'starting at the next quarter'
    const desk = row ? unpack(row.state) : openDays(), before = desk.fills.length, worth = desk.book.equity
    if (!advance(desk, all, quarter - (row ? 200 * DAY : 0), undefined, () => 0)) return 'nothing new'
    const fresh = desk.fills.slice(before)
    for (const k of ['equity', 'luckEquity', 'days'] as const) desk[k] = desk[k].slice(-KEPT)
    if (row) await ctx.db.patch(row._id, { state: pack(desk), at: now })
    else await ctx.db.insert('fastDesk', { state: pack(desk), at: now })
    const trades = fresh.map(f => ({ id: `fast ${f.id}`, symbol: f.symbol, market: 'major' as const, side: f.side, at: asTime(f.at), share: f.side === 'buy' ? f.notional / worth : 0 }))
    if (trades.length) await ctx.scheduler.runAfter(0, internal.robot.follow, { trades, fast: true })
    return trades.map(t => `${t.side} ${t.symbol}`).join(', ') || 'no trade this quarter'
  },
})
