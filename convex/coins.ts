// The seven agents with real money in people's own trading wallets: Bitcoin and Ether, for USDC, on Solana. This file decides
// and keeps the books. coinTrader.ts does what needs a key: it has Privy sign and sends to Solana.
//
// Somebody's money only follows when real money is open to them (real.ts), they've said yes to the risk and picked a loss
// limit, Privy has shown the wallet's rules hold, and the robot's free or paid days aren't over (plan.ts; one subscription
// covers both). Whatever is switched off, what's held is still sold.
import { v } from 'convex/values'
import { unpack } from '../src/core/daily'
import { internal } from './_generated/api'
import type { Doc, Id } from './_generated/dataModel'
import { internalMutation, mutation, query, type MutationCtx, type QueryCtx } from './_generated/server'
import { COINS, DOLLAR, LATE, pastLimit, PLACES, sizeOf, STALE, startProblem, STOPS, total, wait, worthOf } from './lib/coins'
import { standing } from './plan'
import { realOpen } from './real'

const UNFINISHED = ['buying', 'open', 'selling'] as const
const unfinished = async (ctx: QueryCtx, live: Id<'coinLives'>) => (await Promise.all(UNFINISHED.map(s => ctx.db.query('coinTrades').withIndex('by_live_state', q => q.eq('live', live).eq('state', s)).collect()))).flat()
const pricesNow = async (ctx: QueryCtx) => { const n = await ctx.db.query('deskNow').first(); return { prices: n?.prices ?? {}, traded: n?.traded ?? {}, at: n?.at ?? 0 } }
const hasKeys = () => !!(process.env.PRIVY_APP_SECRET && process.env.PRIVY_SIGNER_KEY && process.env.PRIVY_SIGNER_ID)
/** Open to somebody, and the server has the keys to do it. */
export const coinsOpen = async (ctx: QueryCtx, owner: string | null) => hasKeys() && await realOpen(ctx, 'crypto', owner)
const go = (ctx: MutationCtx, ms = 0) => ctx.scheduler.runAfter(ms, internal.coinTrader.work, {})

// ── Following the agents ─────────────────────────────────────────────

const startSelling = (ctx: MutationCtx, t: Doc<'coinTrades'>, why: string) => ctx.db.patch(t._id, { state: 'selling', why, next: Date.now(), tries: 0, note: undefined })

/** The agents have just traded: the same trade for everyone who's live. */
export const follow = internalMutation({
  args: { trades: v.array(v.object({ id: v.string(), symbol: v.string(), side: v.union(v.literal('buy'), v.literal('sell')), at: v.number(), share: v.number() })) },
  handler: async (ctx, { trades }) => {
    const now = Date.now(), { prices } = await pricesNow(ctx); let any = false
    for (const t of trades.filter(x => x.side === 'sell' && COINS[x.symbol])) {
      for (const m of await ctx.db.query('coinTrades').withIndex('by_symbol_state', q => q.eq('symbol', t.symbol).eq('state', 'open')).take(PLACES * 2)) { await startSelling(ctx, m, 'The agents sold'); any = true }
    }
    const buys = trades.filter(x => x.side === 'buy' && COINS[x.symbol] && now - x.at < LATE && prices[x.symbol] > 0)
    if (buys.length) for (const live of await ctx.db.query('coinLives').withIndex('by_running', q => q.eq('running', true)).take(PLACES)) {
      const purse = await ctx.db.get(live.purse)
      if (!purse?.ready || !await coinsOpen(ctx, live.owner) || !(await standing(ctx, live.owner, now)).ok) continue
      const open = await unfinished(ctx, live._id); let cash = live.cash
      const worth = total(cash, open, prices)
      if (pastLimit(live.start, live.stop, worth)) continue // `watch` is about to sell everything.
      for (const t of buys) {
        if (t.at < live.agreed || open.some(o => o.symbol === t.symbol) || await ctx.db.query('coinTrades').withIndex('by_live_fill', q => q.eq('live', live._id).eq('fill', t.id)).first()) continue
        const put = sizeOf(t.share, cash, worth)
        if (!put) continue
        await ctx.db.insert('coinTrades', { live: live._id, purse: live.purse, fill: t.id, symbol: t.symbol, state: 'buying', at: now, next: now, tries: 0, put, price: prices[t.symbol] })
        cash -= put; any = true
      }
      if (cash !== live.cash) await ctx.db.patch(live._id, { cash })
    }
    if (any) await go(ctx)
  },
})

async function halt(ctx: MutationCtx, live: Doc<'coinLives'>, why: 'you' | 'loss' | 'permission', sell: boolean) {
  await ctx.db.patch(live._id, { running: false, stopped: why })
  if (sell) for (const t of await unfinished(ctx, live._id)) if (t.state === 'open') await startSelling(ctx, t, why === 'loss' ? 'Your loss limit was reached' : 'You asked')
}

/** Every five minutes: loss limits, sales anyone missed, and work that's waiting. */
export const watch = internalMutation({
  args: {},
  handler: async ctx => {
    const now = Date.now(), { prices, at } = await pricesNow(ctx), open = await ctx.db.query('coinTrades').withIndex('by_state_next', q => q.eq('state', 'open')).take(PLACES * 2)
    if (open.length) {
      const record = await ctx.db.query('deskRecord').first(), held = record && new Set(unpack(record.state).book.positions.map(p => p.symbol))
      const live = new Map<Id<'coinLives'>, Doc<'coinLives'>>()
      for (const t of open) if (!live.has(t.live)) { const l = await ctx.db.get(t.live); if (l) live.set(l._id, l) }
      for (const t of open) {
        const l = live.get(t.live)
        if (held && !held.has(t.symbol)) await startSelling(ctx, t, 'The agents sold')
        else if (l && !l.running && l.stopped !== 'permission' && l.sellAll) await startSelling(ctx, t, l.stopped === 'loss' ? 'Your loss limit was reached' : 'You asked')
      }
      if (now - at < STALE) for (const l of live.values()) if (l.running && pastLimit(l.start, l.stop, total(l.cash, await unfinished(ctx, l._id), prices))) { await ctx.db.patch(l._id, { sellAll: true }); await halt(ctx, l, 'loss', true) }
    }
    if ((await due(ctx, now)).length) await go(ctx)
  },
})

const due = async (ctx: QueryCtx, now: number) =>
  // Sales come first: getting out matters more than getting in.
  (await Promise.all((['selling', 'buying'] as const).map(s => ctx.db.query('coinTrades').withIndex('by_state_next', q => q.eq('state', s).lte('next', now)).take(4)))).flat().slice(0, 4)

// ── What the trader does, one trade at a time ────────────────────────

/** Hands out up to four trades that are due. Each is held for two minutes, so no two runs ever work on the same one. */
export const take = internalMutation({
  args: {},
  handler: async ctx => {
    const now = Date.now(), jobs = [], { prices, at } = await pricesNow(ctx)
    for (const t of await due(ctx, now)) {
      const purse = await ctx.db.get(t.purse)
      if (!purse) continue
      await ctx.db.patch(t._id, { next: now + 120_000 })
      jobs.push({ id: t._id, state: t.state as 'buying' | 'selling', symbol: t.symbol, put: t.put, units: t.units, tries: t.tries, sent: t.sent, late: now - t.at > LATE, price: now - at < STALE ? prices[t.symbol] ?? 0 : 0, wallet: purse.address, walletId: purse.walletId, ready: purse.ready })
    }
    return jobs
  },
})
/** Written down before a signed transaction leaves. False when the trade has moved on: then it must not be sent. */
export const leaving = internalMutation({
  args: { id: v.id('coinTrades'), kind: v.union(v.literal('buy'), v.literal('sell')), signature: v.string(), until: v.number() },
  handler: async (ctx, { id, ...sent }) => {
    const t = await ctx.db.get(id)
    if (!t || t.sent || t.state !== (sent.kind === 'buy' ? 'buying' : 'selling')) return false
    if (sent.kind === 'buy') {
      // Switched off, or its owner pressed stop, since this trade was decided.
      const live = await ctx.db.get(t.live)
      if (!live?.running || !await coinsOpen(ctx, live.owner)) return false
    }
    await ctx.db.patch(id, { sent: { ...sent, at: Date.now() } })
    return true
  },
})
/** Solana has confirmed the buy: what it really took and brought. */
export const bought = internalMutation({
  args: { id: v.id('coinTrades'), units: v.string(), spent: v.number() },
  handler: async (ctx, { id, units, spent }) => {
    const t = await ctx.db.get(id)
    if (t?.state !== 'buying') return
    await ctx.db.patch(id, { state: 'open', units, spent, buy: t.sent?.signature, sent: undefined, tries: 0, note: undefined, opened: Date.now() })
    const live = await ctx.db.get(t.live)
    if (!live) return
    await ctx.db.patch(live._id, { cash: live.cash + t.put - spent })
    // Stopped while this was on its way: it goes straight back out.
    if (!live.running && live.sellAll) { await startSelling(ctx, { ...t, state: 'open' }, live.stopped === 'loss' ? 'Your loss limit was reached' : 'You asked'); await go(ctx) }
  },
})
/** Solana has confirmed the sale. `got` is 0 when its owner had already moved the coins. */
export const sold = internalMutation({
  args: { id: v.id('coinTrades'), got: v.number(), left: v.optional(v.boolean()) },
  handler: async (ctx, { id, got, left }) => {
    const t = await ctx.db.get(id)
    if (t?.state !== 'selling') return
    const made = left ? 0 : got - (t.spent ?? 0), live = await ctx.db.get(t.live)
    await ctx.db.patch(id, { state: 'closed', got, made, closed: Date.now(), sell: t.sent?.signature, sent: undefined, note: left ? 'The coins weren’t in the wallet any more' : undefined })
    if (live) await ctx.db.patch(live._id, { cash: live.cash + got, made: live.made + made, trades: live.trades + (left ? 0 : 1), won: live.won + (made > 0 ? 1 : 0) })
  },
})
/** A buy that won't be made: its money goes back. */
export const drop = internalMutation({
  args: { id: v.id('coinTrades'), note: v.string() },
  handler: async (ctx, { id, note }) => {
    const t = await ctx.db.get(id)
    if (t?.state !== 'buying' || t.sent) return
    await ctx.db.patch(id, { state: 'skipped', closed: Date.now(), note })
    const live = await ctx.db.get(t.live)
    if (live) await ctx.db.patch(live._id, { cash: live.cash + t.put })
  },
})
/** Not done yet. `over`: what was on its way ended without doing anything, so a new one may be made. */
export const again = internalMutation({
  args: { id: v.id('coinTrades'), note: v.string(), over: v.boolean() },
  handler: async (ctx, { id, note, over }) => {
    const t = await ctx.db.get(id)
    if (!t || (t.state !== 'buying' && t.state !== 'selling')) return
    // While something signed may still land, it's only looked up, never made again.
    const ms = over || !t.sent ? wait(t.tries) : 10_000
    await ctx.db.patch(id, { ...(over ? { sent: undefined } : {}), ...(over || !t.sent ? { tries: t.tries + 1 } : {}), next: Date.now() + ms, note })
    await go(ctx, ms + 500)
  },
})

// ── What people do and see ───────────────────────────────────────────

/** Starts. coinTrader.start has read what the wallet holds. */
export const begin = internalMutation({
  args: { owner: v.string(), usd: v.number(), stop: v.number(), usdc: v.number(), sol: v.number() },
  handler: async (ctx, { owner, usd, stop, usdc, sol }): Promise<{ problem?: string }> => {
    const now = Date.now(), purse = await ctx.db.query('purses').withIndex('by_owner', q => q.eq('owner', owner)).unique(), had = await ctx.db.query('coinLives').withIndex('by_owner', q => q.eq('owner', owner)).unique()
    if (!await coinsOpen(ctx, owner)) return { problem: 'LIVE isn’t open yet.' }
    if (!purse?.ready) return { problem: 'Set up your trading wallet first.' }
    if (!(STOPS as readonly number[]).includes(stop)) return { problem: 'Pick a loss limit.' }
    if (had?.running) return { problem: 'You’re already LIVE.' }
    if (had && (await unfinished(ctx, had._id)).length) return { problem: 'Your last trades are still being sold. Try again once they’re gone.' }
    const wrong = startProblem(usd, usdc, sol)
    if (wrong) return { problem: wrong }
    if (!(await standing(ctx, owner, now)).ok) return { problem: 'Your free days or subscription have ended. Pay for more days first. One subscription covers this and the MT5 robot.' }
    if ((await ctx.db.query('coinLives').withIndex('by_running', q => q.eq('running', true)).take(PLACES)).length >= PLACES) return { problem: 'Every LIVE place is taken right now. Try again later.' }
    const start = usd * DOLLAR, fresh = { purse: purse._id, running: true, stopped: undefined, sellAll: undefined, start, cash: start, stop, agreed: now, made: 0, trades: 0, won: 0 }
    if (had) await ctx.db.patch(had._id, fresh)
    else await ctx.db.insert('coinLives', { owner, ...fresh })
    return {}
  },
})
const own = async (ctx: QueryCtx) => {
  const user = await ctx.auth.getUserIdentity()
  return user ? await ctx.db.query('coinLives').withIndex('by_owner', q => q.eq('owner', user.tokenIdentifier)).unique() : null
}
/** No new buys. `now` sells what's held at once; otherwise it's sold when the agents sell. */
export const stop = mutation({
  args: { now: v.boolean() },
  handler: async (ctx, { now }) => {
    const live = await own(ctx)
    if (!live) throw new Error('You aren’t LIVE')
    await ctx.db.patch(live._id, { sellAll: now || live.sellAll })
    await halt(ctx, live, live.stopped ?? 'you', now)
    // A buy that hasn't been signed yet doesn't happen.
    for (const t of await unfinished(ctx, live._id)) if (t.state === 'buying' && !t.sent) { await ctx.db.patch(t._id, { state: 'skipped', closed: Date.now(), note: 'You stopped before it was sent' }); const l = await ctx.db.get(live._id); await ctx.db.patch(live._id, { cash: l!.cash + t.put }) }
    if (now) await go(ctx)
  },
})
/** SOLSENSE may no longer trade from this wallet (liveTrader.confirm): nothing new, and nothing can be sold for them either. */
export async function permissionGone(ctx: MutationCtx, owner: string) {
  const live = await ctx.db.query('coinLives').withIndex('by_owner', q => q.eq('owner', owner)).unique()
  if (live?.running) await halt(ctx, live, 'permission', false)
}

export const mine = query({
  args: {},
  handler: async ctx => {
    const owner = (await ctx.auth.getUserIdentity())?.tokenIdentifier ?? null, open = await coinsOpen(ctx, owner)
    const purse = owner ? await ctx.db.query('purses').withIndex('by_owner', q => q.eq('owner', owner)).unique() : null, live = await own(ctx)
    if (!live) return { open, purse: purse && { address: purse.address, ready: purse.ready }, live: null, trades: [] }
    const { prices } = await pricesNow(ctx), list = await ctx.db.query('coinTrades').withIndex('by_live', q => q.eq('live', live._id)).order('desc').take(40), since = list.filter(t => t.at >= live.agreed || UNFINISHED.includes(t.state as 'open'))
    return {
      open, purse: purse && { address: purse.address, ready: purse.ready },
      live: { running: live.running, stopped: live.stopped, start: live.start, stop: live.stop, cash: live.cash, made: live.made, count: live.trades, won: live.won, agreed: live.agreed, worth: total(live.cash, since.filter(t => UNFINISHED.includes(t.state as 'open')), prices) },
      trades: since.map(t => ({ id: t._id, symbol: t.symbol, state: t.state, at: t.at, put: t.spent ?? t.put, worth: t.state === 'open' || t.state === 'selling' ? worthOf(t, prices[t.symbol]) : undefined, made: t.made, why: t.why, note: t.note, buy: t.buy, sell: t.sell })),
    }
  },
})
