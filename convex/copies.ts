// Copying an agent: a person's own pretend wallet that makes the same trades, at the same moments, sized to its own money.
// It follows what the agent really did (agents.ts schedules `opened` and `closed`), so a copy never decides anything.
import { v } from 'convex/values'
import { internalMutation, mutation, query, type MutationCtx, type QueryCtx } from './_generated/server'
import type { Doc, Id } from './_generated/dataModel'
import { alone, buyPrice, copySizes, costOf, LIMITS, NETWORK_FEE, sellPrice, settle, STARTS } from './lib/agents'

/** Copies one person may have, and copies of one agent, so that following a trade always fits in one step. */
const PER_PERSON = 5
const PER_AGENT = 300
const round = (n: number, places = 6) => Math.round(n * 10 ** places) / 10 ** places
type Ctx = QueryCtx | MutationCtx
type Market = { price: number; liquidity: number; marketCap: number }

const openOf = (ctx: Ctx, copy: Id<'agentCopies'>) => ctx.db.query('agentCopyTrades').withIndex('by_copy_state', q => q.eq('copy', copy).eq('state', 'open')).collect()

/** What a copy is worth now: its cash, and each open trade at the price the agent's own trade last saw. */
async function worthOf(ctx: Ctx, copy: Doc<'agentCopies'>, seen: Map<string, Doc<'agentTrades'> | null>, open?: Doc<'agentCopyTrades'>[]) {
  let worth = copy.cash
  for (const t of open ?? (await openOf(ctx, copy._id))) {
    if (!seen.has(t.trade)) seen.set(t.trade, await ctx.db.get(t.trade))
    worth += t.units * sellPrice(seen.get(t.trade)?.price ?? t.price, t.cost)
  }
  return worth
}

const market = { price: v.number(), liquidity: v.number(), marketCap: v.number(), solUsd: v.number() }

/** The agent's buy just filled: every running copy buys too, at that price. */
export const opened = internalMutation({
  args: { trade: v.id('agentTrades'), ...market },
  handler: async (ctx, { trade, solUsd, ...m }) => {
    const t = await ctx.db.get(trade), agent = t && (await ctx.db.get(t.agent))
    if (!t || !agent) return
    const copies = await ctx.db.query('agentCopies').withIndex('by_agent_running', q => q.eq('agent', agent._id).eq('running', true)).take(PER_AGENT)
    if (!copies.length) return
    const now = Date.now(), seen = new Map<string, Doc<'agentTrades'> | null>(), able: { copy: Doc<'agentCopies'>; worth: number }[] = []
    let stopped = 0
    for (const copy of copies) {
      const worth = await worthOf(ctx, copy, seen), peak = Math.max(copy.peak, worth)
      if (worth <= peak * (1 - LIMITS.drop / 100)) {
        await ctx.db.patch(copy._id, { running: false, stopped: `Down ${LIMITS.drop}% from its best, so it stopped copying`, worth: round(worth), peak: round(peak) })
        stopped++
        continue
      }
      able.push({ copy: { ...copy, peak }, worth })
    }
    const { sizes, total } = copySizes(able.map(a => ({ cash: a.copy.cash, worth: a.worth })), agent.settings, m.liquidity, solUsd)
    // Everyone's order together pushes the price, so everyone pays for that push.
    const cost = costOf(total, solUsd, m.liquidity, m.marketCap), paid = buyPrice(m.price, cost)
    let bought = 0
    for (const [i, { copy, worth }] of able.entries()) {
      const sol = sizes[i]
      if (!sol) continue
      await ctx.db.insert('agentCopyTrades', { copy: copy._id, trade, mint: t.mint, symbol: t.symbol, ...(t.icon ? { icon: t.icon } : {}), state: 'open', at: now, sol, units: sol / paid, paid, price: m.price, cost })
      const next = worth - sol - NETWORK_FEE + (sol / paid) * sellPrice(m.price, cost)
      await ctx.db.patch(copy._id, { cash: round(copy.cash - sol - NETWORK_FEE), worth: round(next), peak: round(copy.peak) })
      bought++
    }
    if (stopped) await ctx.db.patch(agent._id, { copiers: Math.max(0, (agent.copiers ?? 0) - stopped) })
    if (bought && agent.owner === 'house') await ctx.db.insert('agentLog', { at: now, who: 'trader', text: `Copied to ${bought} ${bought === 1 ? 'wallet' : 'wallets'}`, mint: t.mint, symbol: t.symbol, ...(t.icon ? { icon: t.icon } : {}), agent: agent.name })
  },
})

/** Sells every copy of one of the agent's trades, and takes ArcSense's share of each profit. */
export async function sellCopies(ctx: MutationCtx, trade: Id<'agentTrades'>, m: Market, solUsd: number, ended: NonNullable<Doc<'agentCopyTrades'>['ended']>) {
  const mine = await ctx.db.query('agentCopyTrades').withIndex('by_trade_state', q => q.eq('trade', trade).eq('state', 'open')).collect()
  if (!mine.length) return
  const now = Date.now(), seen = new Map<string, Doc<'agentTrades'> | null>()
  const cost = m.price > 0 ? costOf(mine.reduce((n, t) => n + t.units, 0) * m.price, solUsd, m.liquidity, m.marketCap) : 0
  let fees = 0
  for (const t of mine) {
    const { got, fee, kept, won } = settle(t.sol, t.units, m.price, cost)
    await ctx.db.patch(t._id, { state: 'closed', closedAt: now, price: m.price, ended, got: round(got), fee: round(fee), profit: round(kept), percent: round((kept / t.sol) * 100, 2) })
    const copy = await ctx.db.get(t.copy)
    if (!copy) continue
    fees += fee
    const next = { ...copy, cash: copy.cash + got - fee }, worth = await worthOf(ctx, next, seen)
    await ctx.db.patch(copy._id, {
      cash: round(next.cash), worth: round(worth), peak: round(Math.max(copy.peak, worth)),
      trades: copy.trades + 1, won: copy.won + (won ? 1 : 0), profit: round(copy.profit + kept), fees: round(copy.fees + fee),
    })
  }
  const crew = await ctx.db.query('agentCrew').first()
  if (crew && fees > 0) await ctx.db.patch(crew._id, { fees: round(crew.fees + fees) })
}
export const closed = internalMutation({
  args: { trade: v.id('agentTrades'), ended: v.union(v.literal('take'), v.literal('stop'), v.literal('trail'), v.literal('time'), v.literal('pool')), ...market },
  handler: async (ctx, { trade, ended, solUsd, ...m }) => sellCopies(ctx, trade, m, solUsd, ended),
})

/** An agent is about to go: its copies sell what they hold at the last price, and stop. */
export async function letGo(ctx: MutationCtx, agent: Id<'agents'>) {
  const solUsd = (await ctx.db.query('agentCrew').first())?.solUsd ?? 0
  for (const t of (await ctx.db.query('agentTrades').withIndex('by_agent_at', q => q.eq('agent', agent)).order('desc').take(12)).filter(t => t.state === 'open' || t.state === 'selling'))
    await sellCopies(ctx, t._id, t, solUsd || 1, 'time')
  for (const c of await ctx.db.query('agentCopies').withIndex('by_agent_running', q => q.eq('agent', agent)).collect()) await ctx.db.patch(c._id, { running: false, stopped: 'This agent was deleted' })
}

// ── What people see and do ───────────────────────────────────────────

const card = async (ctx: Ctx, c: Doc<'agentCopies'>) => {
  const worth = await worthOf(ctx, c, new Map())
  return { id: c._id, agent: c.agent, name: c.name, face: c.face, running: c.running, stopped: c.stopped, worth, start: c.start, gain: (worth / c.start - 1) * 100, trades: c.trades, won: c.won, fees: c.fees, createdAt: c.createdAt }
}

export const mine = query({
  args: {},
  handler: async ctx => {
    const user = await ctx.auth.getUserIdentity()
    if (!user) return []
    return Promise.all((await ctx.db.query('agentCopies').withIndex('by_owner_agent', q => q.eq('owner', user.tokenIdentifier)).take(PER_PERSON)).map(c => card(ctx, c)))
  },
})

/** The signed-in person's own copy of one agent, with its trades, or null. */
export const of = query({
  args: { agent: v.string() },
  handler: async (ctx, { agent }) => {
    const user = await ctx.auth.getUserIdentity(), id = ctx.db.normalizeId('agents', agent)
    if (!user || !id) return null
    const c = await ctx.db.query('agentCopies').withIndex('by_owner_agent', q => q.eq('owner', user.tokenIdentifier).eq('agent', id)).unique()
    if (!c) return null
    const trades = await ctx.db.query('agentCopyTrades').withIndex('by_copy_state', q => q.eq('copy', c._id)).order('desc').take(60)
    const list = await Promise.all(trades.map(async t => {
      const price = t.state === 'open' ? (await ctx.db.get(t.trade))?.price ?? t.price : t.price
      return { id: t._id, mint: t.mint, symbol: t.symbol, icon: t.icon, open: t.state === 'open', at: t.at, closedAt: t.closedAt, sol: t.sol, ended: t.ended, fee: t.fee ?? 0, percent: t.state === 'open' ? settle(t.sol, t.units, price, t.cost).percent : t.percent ?? 0 }
    }))
    return { ...(await card(ctx, c)), list: list.sort((a, b) => Number(b.open) - Number(a.open) || b.at - a.at).slice(0, 30) }
  },
})

async function owned(ctx: MutationCtx, id: Id<'agentCopies'>) {
  const user = await ctx.auth.getUserIdentity(), c = await ctx.db.get(id)
  if (!user || !c || c.owner !== user.tokenIdentifier) throw new Error('That isn’t your copy')
  return c
}
/** Keeps the agent's own count of who follows it. */
async function count(ctx: MutationCtx, agent: Id<'agents'>, by: 1 | -1) {
  const a = await ctx.db.get(agent)
  if (a) await ctx.db.patch(agent, { copiers: Math.max(0, (a.copiers ?? 0) + by) })
}
const FULL = 'This agent has as many copies as it can take. Pick another one.'

/** Answers with what went wrong in words, or nothing when it worked. */
export const start = mutation({
  args: { agent: v.id('agents'), usd: v.union(...STARTS.map(n => v.literal(n))) },
  handler: async (ctx, { agent, usd }): Promise<{ problem?: string }> => {
    const user = await ctx.auth.getUserIdentity()
    if (!user) throw new Error('Sign in to copy an agent')
    const owner = user.tokenIdentifier, a = await ctx.db.get(agent), solUsd = (await ctx.db.query('agentCrew').first())?.solUsd
    if (!a) return { problem: 'This agent isn’t here any more' }
    const no = alone(a.settings.strategy)
    if (no) return { problem: no }
    if (a.owner === owner) return { problem: 'This is your own agent. It already trades for you.' }
    if (!solUsd) return { problem: 'The agents are just waking up. Try again in a minute.' }
    const had = await ctx.db.query('agentCopies').withIndex('by_owner_agent', q => q.eq('owner', owner)).take(PER_PERSON)
    if (had.some(c => c.agent === agent)) return { problem: 'You’re already copying this agent' }
    if (had.length >= PER_PERSON) return { problem: `You can copy ${PER_PERSON} agents. Delete a copy to make room.` }
    if ((a.copiers ?? 0) >= PER_AGENT) return { problem: FULL }
    const sol = round(usd / solUsd)
    await ctx.db.insert('agentCopies', { owner, agent, name: a.name, face: a.face, running: true, start: sol, cash: sol, worth: sol, peak: sol, trades: 0, won: 0, profit: 0, fees: 0, createdAt: Date.now() })
    await count(ctx, agent, 1)
    return {}
  },
})

/** Stopping means no new trades. What's open is still sold when the agent sells. */
export const change = mutation({
  args: { id: v.id('agentCopies'), running: v.boolean() },
  handler: async (ctx, { id, running }): Promise<{ problem?: string }> => {
    const c = await owned(ctx, id)
    if (c.running === running) return {}
    const a = await ctx.db.get(c.agent)
    if (running && !a) return { problem: 'This agent was deleted' }
    if (running && (a!.copiers ?? 0) >= PER_AGENT) return { problem: FULL }
    // Starting again after a stop counts from here, or it would stop at once.
    await ctx.db.patch(id, { running, stopped: undefined, ...(running ? { peak: round(await worthOf(ctx, c, new Map())) } : {}) })
    await count(ctx, c.agent, running ? 1 : -1)
    return {}
  },
})

export const remove = mutation({
  args: { id: v.id('agentCopies') },
  handler: async (ctx, { id }) => {
    const c = await owned(ctx, id)
    for (const t of await ctx.db.query('agentCopyTrades').withIndex('by_copy_state', q => q.eq('copy', id)).take(4_000)) await ctx.db.delete(t._id)
    if (c.running) await count(ctx, c.agent, -1)
    await ctx.db.delete(id)
  },
})
