// All-day practice accounts: pretend money in the app, following the agents' practice trades (fast.ts and wide.ts), and the
// public record's trades in the main currency pairs and gold (desk.ts), so an account has every pair on the terminal. An
// account here is only how it began; src/core/follow.ts works out the rest from the trades kept in `practiceFills`.
//
// Shut until it's opened: npx convex run practice:open '{"to":"on"}'. While it's on, the two practice books are kept
// running, so somebody who starts joins what the agents hold at that moment.
import { v } from 'convex/values'
import { unpack, usualNights, type DayDesk } from '../src/core/daily'
import type { Joined, PracticeFill, PracticeGroup } from '../src/core/follow'
import { practiceGroupOf } from '../src/core/terminal'
import type { DeskFill } from '../src/core/types'
import { groupOf, wideNights } from '../src/core/wide'
import { internalMutation, mutation, query, type MutationCtx, type QueryCtx } from './_generated/server'

const GROUPS = ['coin', 'index', 'oil', 'silver', 'currency'] as const
const group = v.union(v.literal('coin'), v.literal('index'), v.literal('oil'), v.literal('silver'), v.literal('currency'))
export const PRACTICE = { min: 100, max: 100_000 } as const
/** Trades sent to a page: about a year of them. */
const SENT = 2_000
/** What the agents hold is only joined while its price is this fresh. */
const FRESH = 45 * 60_000
/** What Bitcoin and Ether cost each way by the quarter hour: about half the spread at the broker the owner tried (Exness: 0.013% and 0.063%). The book's own costs are a crypto exchange's, four times as much. */
const QUICK_COST = 0.0003
/** The same for joining one of the once-a-day trades. */
const JOINING = 0.001

const isOn = async (ctx: QueryCtx) => (await ctx.db.query('settings').withIndex('by_key', q => q.eq('key', 'practice')).unique())?.value === 'on'
/** Whether the practice books have anybody to run for: this, or an MT5 demo account on the practice pace. */
export const needed = async (ctx: QueryCtx) => await isOn(ctx) || (await ctx.db.query('robots').withIndex('by_on', q => q.eq('on', true)).collect()).some(r => r.fast && !r.real)

export const open = internalMutation({
  args: { to: v.union(v.literal('on'), v.literal('off')) },
  handler: async (ctx, { to }) => {
    const doc = await ctx.db.query('settings').withIndex('by_key', q => q.eq('key', 'practice')).unique()
    if (doc) await ctx.db.patch(doc._id, { value: to })
    else await ctx.db.insert('settings', { key: 'practice', value: to })
    return to
  },
})

const kindOf = (symbol: string): PracticeGroup => practiceGroupOf(symbol) ?? 'coin'
/** Bitcoin and Ether trade by the quarter hour and cost nothing to hold in a wallet. The rest pays what a broker charges. */
const nightOf = (symbol: string) => (groupOf(symbol) ? wideNights(symbol, 'major', 0) : practiceGroupOf(symbol) ? usualNights(symbol, 'forex', 0) : 0)
const whyBuy = (f: Pick<DeskFill, 'strategy' | 'market'>, quick: boolean) => f.strategy === 'breakout'
  ? quick ? 'It’s been climbing for hours' : 'It’s been climbing for a month'
  : f.market === 'stock' ? 'A short dip while it’s going up' : 'A sharp drop while it’s going up'
const SOLD: Record<string, string> = { 'the trend ended': 'It stopped climbing', 'back over its average': 'It bounced back', 'time ran out': 'It took too long' }

/** Keeps the agents' new practice trades. `worth`: the book before them. `quick`: from the 15-minute book, with the market's price at each trade. */
export async function keep(ctx: MutationCtx, desk: DayDesk, fresh: DeskFill[], worth: number, time: (f: DeskFill) => number, quick?: (f: DeskFill) => number) {
  for (const f of fresh) {
    const buy = f.side === 'buy', price = quick ? quick(f) * (1 + (buy ? QUICK_COST : -QUICK_COST)) : buy ? f.notional / f.qty : f.price - f.fee / f.qty
    const why = buy ? whyBuy(f, !!quick) : SOLD[desk.book.closed.find(c => c.symbol === f.symbol && c.at === f.at)?.reason ?? ''] ?? 'The agents sold'
    await ctx.db.insert('practiceFills', { fill: `${quick ? 'fast' : groupOf(f.symbol) ? 'wide' : 'daily'} ${f.id}`, symbol: f.symbol, group: kindOf(f.symbol), side: f.side, price, share: buy ? f.notional / worth : 0, night: nightOf(f.symbol), at: time(f), why })
  }
}

const booksOf = async (ctx: QueryCtx) => {
  const [quick, wide, now] = await Promise.all([ctx.db.query('fastDesk').first(), ctx.db.query('wideDesk').first(), ctx.db.query('deskNow').first()])
  return { quick, wide, daily: now?.holding ?? [], prices: { ...now?.prices, ...wide?.prices } as Record<string, number>, freshest: { quick: Math.min(quick?.at ?? 0, now?.at ?? 0), wide: wide?.at ?? 0, daily: now?.at ?? 0 } }
}
const me = async (ctx: QueryCtx) => (await ctx.auth.getUserIdentity())?.tokenIdentifier ?? null
const rowOf = (ctx: QueryCtx, owner: string) => ctx.db.query('practices').withIndex('by_owner', q => q.eq('owner', owner)).unique()

/** The signed-in person's account, the trades since it began, and today's prices. */
export const mine = query({
  args: {},
  handler: async ctx => {
    const owner = await me(ctx), on = await isOn(ctx), row = owner ? await rowOf(ctx, owner) : null
    if (!row) return { open: on, account: null, fills: [], prices: {}, at: 0 }
    const fills = await ctx.db.query('practiceFills').withIndex('by_at', q => q.gte('at', row.began)).order('desc').take(SENT), b = await booksOf(ctx)
    const { start, groups, joined, began, restarts } = row
    return { open: on, account: { start, groups, joined: joined as Joined[], began, restarts }, fills: fills.map(({ _id, _creationTime, fill, ...f }): PracticeFill => ({ id: fill, ...f })), prices: b.prices, at: Math.max(b.freshest.quick, b.freshest.wide) }
  },
})

/** The agents' newest practice trades, what they hold, and when they last looked, for anybody to see. `made`: percent, costs taken off. */
export const latest = query({
  args: {},
  handler: async ctx => {
    if (!await isOn(ctx)) return null
    const [fills, b] = await Promise.all([ctx.db.query('practiceFills').withIndex('by_at').order('desc').take(60), booksOf(ctx)])
    const bought = (symbol: string, i: number) => fills.slice(i).find(f => f.symbol === symbol && f.side === 'buy')
    const shown = (p: { symbol: string; entry: number } & Parameters<typeof whyBuy>[0], quick: boolean) => {
      const from = bought(p.symbol, 0)?.price ?? p.entry, price = b.prices[p.symbol]
      return { symbol: p.symbol, why: whyBuy(p, quick), strategy: p.strategy, from, made: price > 0 ? (price / from - 1) * 100 : 0 }
    }
    const held = [...[b.quick, b.wide].flatMap((r, i) => (r ? unpack(r.state).book.positions.map(p => shown(p, !i)) : [])), ...b.daily.map(p => shown({ ...p, market: 'forex' }, false))]
    return {
      at: b.quick?.at ?? 0, held, holds: held.map(h => h.symbol), // `holds` is for pages opened before 27 December 2026.
      trades: fills.map(({ fill, symbol, side, at, why, price }, i) => { const from = side === 'sell' ? bought(symbol, i + 1) : null; return { id: fill, symbol, side, at, why, price, made: from ? (price / from.price - 1) * 100 : null } }),
    }
  },
})

/** The agents' practice trades since they began, the newest `SENT` at most, for the page about how they've done. */
export const story = query({
  args: {},
  handler: async ctx => {
    if (!await isOn(ctx)) return null
    const [fills, b] = await Promise.all([ctx.db.query('practiceFills').withIndex('by_at').order('desc').take(SENT), booksOf(ctx)])
    return { since: fills[fills.length - 1]?.at ?? 0, prices: b.prices, fills: fills.map(({ _id, _creationTime, fill, ...f }): PracticeFill => ({ id: fill, ...f })) }
  },
})

const need = async (ctx: QueryCtx) => { const owner = await me(ctx); if (!owner) throw new Error('Sign in first'); return owner }

/** Starts an account, or starts it over. It joins what the agents hold now, at the price of now. */
export const begin = mutation({
  args: { start: v.number(), groups: v.array(group), /** Only if they have none: never starts one over. */ first: v.optional(v.boolean()) },
  handler: async (ctx, { start, groups, first }): Promise<{ problem: string | null }> => {
    const owner = await need(ctx), picked = GROUPS.filter(g => groups.includes(g)), now = Date.now()
    if (!await isOn(ctx)) return { problem: 'All-day practice isn’t open right now.' }
    if (!Number.isFinite(start) || start < PRACTICE.min || start > PRACTICE.max) return { problem: `Start with $${PRACTICE.min} to $${PRACTICE.max.toLocaleString('en-US')}.` }
    if (!picked.length) return { problem: 'Pick at least one market.' }
    const row = await rowOf(ctx, owner)
    if (row && first) return { problem: null }
    const b = await booksOf(ctx)
    const from = (state: string | undefined, fresh: number, quick: boolean): Joined[] => {
      if (!state || now - fresh > FRESH) return []
      const { book } = unpack(state)
      return book.positions.flatMap(p => { const price = b.prices[p.symbol]; return price > 0 ? [{ symbol: p.symbol, group: kindOf(p.symbol), price: price * (1 + (quick ? QUICK_COST : JOINING)), share: Math.min(0.25, p.cost / book.equity), night: nightOf(p.symbol), why: whyBuy(p, quick) }] : [] })
    }
    const daily = now - b.freshest.daily > FRESH ? [] : b.daily.flatMap((p): Joined[] => { const price = b.prices[p.symbol]; return price > 0 ? [{ symbol: p.symbol, group: kindOf(p.symbol), price: price * (1 + JOINING), share: Math.min(0.25, p.share), night: nightOf(p.symbol), why: whyBuy({ ...p, market: 'forex' }, false) }] : [] })
    const joined = [...from(b.quick?.state, b.freshest.quick, true), ...from(b.wide?.state, b.freshest.wide, false), ...daily].filter(j => picked.includes(j.group))
    const doc = { owner, start: Math.round(start * 100) / 100, groups: picked, joined, began: now, restarts: row ? row.restarts + 1 : 0 }
    if (row) await ctx.db.replace(row._id, doc)
    else await ctx.db.insert('practices', doc)
    return { problem: null }
  },
})

/** Closes the account and forgets it. */
export const stop = mutation({ args: {}, handler: async ctx => { const row = await rowOf(ctx, await need(ctx)); if (row) await ctx.db.delete(row._id) } })
