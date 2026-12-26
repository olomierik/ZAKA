// Real money following an agent: a person's budget in their own trading wallet, and every real trade made with it.
// This file decides and keeps the books. liveTrader.ts does what needs a key: it asks Privy to sign and sends to Solana.
//
// Real trading is off until the owner of SOLSENSE turns it on. For everyone, or for one signed-in account to try first:
//   npx convex run live:turn '{"to":"on"}'        npx convex run live:turn '{"to":"<token identifier>"}'
// and '{"to":"off"}' stops every new buy at once. What's already open is still sold.
import { v } from 'convex/values'
import { internal } from './_generated/api'
import type { Doc, Id } from './_generated/dataModel'
import { internalMutation, internalQuery, mutation, query, type MutationCtx, type QueryCtx } from './_generated/server'
import { coinsOpen, permissionGone } from './coins'
import { alone, copySizes, END_WORDS, hold, proof, STARTS } from './lib/agents'
import { BLIND, EVERYBODY, finish, KEEP, LATE, LIMITS, PER_WALLET, SMALLEST_LIVE, startProblem, wait, worthNow } from './lib/live'

type Ctx = QueryCtx | MutationCtx
const round = (n: number, places = 9) => Math.round(n * 10 ** places) / 10 ** places
const dayOf = (at: number) => new Date(at).toISOString().slice(0, 10)
const LAMPORTS = 1e9
const UNFINISHED = ['buying', 'open', 'selling', 'last'] as const
/** The app has every key it needs to trade. */
const hasKeys = () => !!(process.env.PRIVY_APP_SECRET && process.env.PRIVY_SIGNER_KEY && process.env.PRIVY_SIGNER_ID)

const switchOf = async (ctx: Ctx) => (await ctx.db.query('settings').withIndex('by_key', q => q.eq('key', 'live')).unique())?.value ?? 'off'
const openTo = (value: string, owner: string) => hasKeys() && (value === 'on' || value === owner)

export const turn = internalMutation({
  args: { to: v.string() },
  handler: async (ctx, { to }) => {
    const value = to.trim()
    if (!value) throw new Error('Say "on", "off" or one account')
    if (value !== 'off' && !hasKeys()) throw new Error('Set PRIVY_APP_SECRET, PRIVY_SIGNER_KEY and PRIVY_SIGNER_ID first')
    const doc = await ctx.db.query('settings').withIndex('by_key', q => q.eq('key', 'live')).unique()
    if (doc) await ctx.db.patch(doc._id, { value })
    else await ctx.db.insert('settings', { key: 'live', value })
    return value
  },
})

const unfinished = async (ctx: Ctx, live: Id<'agentLives'>) => (await Promise.all(UNFINISHED.map(s => ctx.db.query('liveTrades').withIndex('by_live_state', q => q.eq('live', live).eq('state', s)).collect()))).flat()

/** What a budget is worth now, in SOL: its cash, and each open trade at the agent's latest price. */
async function worthOf(ctx: Ctx, live: Doc<'agentLives'>, open: Doc<'liveTrades'>[]) {
  let worth = live.cash
  for (const t of open) {
    // Sold, but not booked until its last transaction lands.
    if (t.state === 'last') worth += (t.got ?? 0) / LAMPORTS
    else if (t.state === 'buying') worth += t.sol
    else worth += worthNow({ sol: (t.spent ?? 0) / LAMPORTS, price: t.price }, (await ctx.db.get(t.trade))?.price)
  }
  return worth
}

// ── Following the agent ──────────────────────────────────────────────

/** The agent's buy just filled: every running real budget buys too. */
export const opened = internalMutation({
  args: { trade: v.id('agentTrades'), price: v.number(), liquidity: v.number(), solUsd: v.number() },
  handler: async (ctx, { trade, price, liquidity, solUsd }) => {
    const t = await ctx.db.get(trade), agent = t && (await ctx.db.get(t.agent)), to = await switchOf(ctx)
    if (!t || !agent || to === 'off') return
    const now = Date.now(), day = dayOf(now), able: { live: Doc<'agentLives'>; worth: number }[] = []
    for (const l of await ctx.db.query('agentLives').withIndex('by_agent_running', q => q.eq('agent', agent._id).eq('running', true)).take(EVERYBODY)) {
      const purse = await ctx.db.get(l.purse)
      if (!purse?.ready || !openTo(to, l.owner)) continue
      const open = await unfinished(ctx, l._id), worth = await worthOf(ctx, l, open)
      const live = { ...l, peak: Math.max(l.peak, worth), ...(l.day === day ? {} : { day, dayStart: worth }) }
      await ctx.db.patch(l._id, { peak: round(live.peak), day: live.day, dayStart: round(live.dayStart) })
      if (worth <= live.peak * (1 - LIMITS.drop / 100)) { await stop(ctx, l, `Down ${LIMITS.drop}% from its best, so it stopped`); continue }
      if (hold({ ...live, worth, open, recent: l.recent ?? [] }, agent.settings, t.mint, now)) continue
      able.push({ live, worth })
    }
    const { sizes } = copySizes(able.map(a => ({ cash: a.live.cash, worth: a.worth })), agent.settings, liquidity, solUsd)
    let any = false
    for (const [i, { live }] of able.entries()) {
      const sol = sizes[i]
      if (sol < SMALLEST_LIVE) continue
      await ctx.db.insert('liveTrades', { live: live._id, purse: live.purse, trade, mint: t.mint, symbol: t.symbol, ...(t.icon ? { icon: t.icon } : {}), state: 'buying', at: now, next: now, tries: 0, sol, price })
      await ctx.db.patch(live._id, { cash: round(live.cash - sol) })
      any = true
    }
    if (any) await ctx.scheduler.runAfter(0, internal.liveTrader.work, {})
  },
})

/** Starts selling an open trade. */
const sell = (ctx: MutationCtx, t: Doc<'liveTrades'>, ended: string) => ctx.db.patch(t._id, { state: 'selling', ended, next: Date.now(), tries: 0, note: undefined })

/** The agent has decided to sell: real money sells with it. */
export const ending = internalMutation({
  args: { trade: v.id('agentTrades') },
  handler: async (ctx, { trade }) => {
    const t = await ctx.db.get(trade), mine = await ctx.db.query('liveTrades').withIndex('by_trade', q => q.eq('trade', trade)).collect()
    let any = false
    for (const m of mine) if (m.state === 'open') { await sell(ctx, m, END_WORDS[t?.ended ?? 'time']); any = true }
    if (any) await ctx.scheduler.runAfter(0, internal.liveTrader.work, {})
  },
})

/** Once a minute: catches anything missed. No real trade stays open after its agent's has ended, or while nobody can see prices. */
export const watch = internalMutation({
  args: {},
  handler: async ctx => {
    const now = Date.now(), open = await ctx.db.query('liveTrades').withIndex('by_state_next', q => q.eq('state', 'open')).take(500)
    if (open.length) {
      const seen = (await ctx.db.query('agentCrew').first())?.at ?? 0, blind = now - seen > BLIND
      for (const t of open) {
        const lead = await ctx.db.get(t.trade)
        if (blind) await sell(ctx, t, 'was sold because prices stopped arriving')
        else if (!lead) await sell(ctx, t, 'was sold because its agent was deleted')
        else if (lead.state === 'selling' || lead.state === 'closed') await sell(ctx, t, END_WORDS[lead.ended ?? 'time'])
      }
    }
    if ((await due(ctx, now)).length) await ctx.scheduler.runAfter(0, internal.liveTrader.work, {})
  },
})

const due = async (ctx: Ctx, now: number) =>
  // Sales come first: getting out matters more than getting in.
  (await Promise.all((['selling', 'buying', 'last'] as const).map(s => ctx.db.query('liveTrades').withIndex('by_state_next', q => q.eq('state', s).lte('next', now)).take(4)))).flat().slice(0, 4)

export async function letLiveGo(ctx: MutationCtx, agent: Id<'agents'>) {
  for (const l of await ctx.db.query('agentLives').withIndex('by_agent_running', q => q.eq('agent', agent).eq('running', true)).collect()) await ctx.db.patch(l._id, { running: false, stopped: 'This agent was deleted' })
}

async function stop(ctx: MutationCtx, l: Doc<'agentLives'>, why?: string) {
  await ctx.db.patch(l._id, { running: false, stopped: why })
  if (l.running) await count(ctx, l.agent, -1)
}
async function count(ctx: MutationCtx, agent: Id<'agents'>, by: 1 | -1) {
  const a = await ctx.db.get(agent)
  if (a) await ctx.db.patch(agent, { lives: Math.max(0, (a.lives ?? 0) + by) })
}

// ── What the trader does, one trade at a time ────────────────────────

/** Hands out up to four trades that are due. Each is held for two minutes, so no two runs ever work on the same one. */
export const take = internalMutation({
  args: {},
  handler: async ctx => {
    const now = Date.now(), jobs = []
    for (const t of await due(ctx, now)) {
      const purse = await ctx.db.get(t.purse)
      if (!purse) continue
      await ctx.db.patch(t._id, { next: now + 120_000 })
      jobs.push({ id: t._id, state: t.state as 'buying' | 'selling' | 'last', mint: t.mint, sol: t.sol, units: t.units, spent: t.spent ?? 0, got: t.got ?? 0, fee: t.fee ?? 0, back: t.back ?? 0, tries: t.tries, sent: t.sent, late: now - t.at > LATE, wallet: purse.address, walletId: purse.walletId, ready: purse.ready })
    }
    return jobs
  },
})

const kind = v.union(v.literal('buy'), v.literal('sell'), v.literal('last'))
/** Written down before a signed transaction leaves. False when the trade has moved on: then it must not be sent. */
export const leaving = internalMutation({
  args: { id: v.id('liveTrades'), kind, signature: v.string(), until: v.number(), fee: v.optional(v.number()), back: v.optional(v.number()) },
  handler: async (ctx, { id, fee, back, ...sent }) => {
    const t = await ctx.db.get(id)
    if (!t || t.sent || t.state !== { buy: 'buying', sell: 'selling', last: 'last' }[sent.kind]) return false
    if (sent.kind === 'buy') {
      // Turned off, or the owner pressed stop, since this trade was decided.
      const live = await ctx.db.get(t.live), to = await switchOf(ctx)
      if (!live?.running || !openTo(to, live.owner)) return false
    }
    await ctx.db.patch(id, { sent: { ...sent, at: Date.now() }, ...(fee === undefined ? {} : { fee }), ...(back === undefined ? {} : { back }) })
    return true
  },
})

/** Solana has confirmed the buy. */
export const bought = internalMutation({
  args: { id: v.id('liveTrades'), units: v.string(), spent: v.number() },
  handler: async (ctx, { id, units, spent }) => {
    const t = await ctx.db.get(id)
    if (t?.state !== 'buying') return
    await ctx.db.patch(id, { state: 'open', units, spent, buy: t.sent?.signature, sent: undefined, tries: 0, note: undefined })
    const live = await ctx.db.get(t.live)
    if (live) await ctx.db.patch(live._id, { cash: round(live.cash + t.sol - spent / LAMPORTS) })
  },
})
/** Solana has confirmed the sale. What's left is the last transaction, if there's anything for it to do. */
export const sold = internalMutation({
  args: { id: v.id('liveTrades'), got: v.number() },
  handler: async (ctx, { id, got }) => {
    const t = await ctx.db.get(id)
    if (t?.state === 'selling') await ctx.db.patch(id, { state: 'last', got, sell: t.sent?.signature, sent: undefined, tries: 0, next: Date.now(), note: undefined })
  },
})
/** Closed: the books are done. `back` and `fee` are what the last transaction moved, 0 when there was none. */
export const done = internalMutation({
  args: { id: v.id('liveTrades'), back: v.number(), fee: v.number() },
  handler: async (ctx, { id, back, fee }) => {
    const t = await ctx.db.get(id), now = Date.now()
    if (t?.state !== 'last') return
    const end = finish(t.spent!, t.got!, back), sent = !!t.sent
    // A last transaction that couldn't be made leaves the trade as it was without one.
    const kept = sent ? end.kept : t.got! - t.spent!
    await ctx.db.patch(id, { state: 'closed', closedAt: now, last: t.sent?.signature, sent: undefined, back, fee, kept, percent: round((kept / t.spent!) * 100, 2), note: undefined })
    const live = await ctx.db.get(t.live)
    if (live) await ctx.db.patch(live._id, {
      cash: round(live.cash + (t.spent! + kept) / LAMPORTS), trades: live.trades + 1, won: live.won + (kept > 0 ? 1 : 0), profit: round(live.profit + kept / LAMPORTS), fees: round(live.fees + fee / LAMPORTS),
      ...(kept > 0 ? { losses: 0 } : { losses: live.losses + 1, lastLossAt: now }),
      recent: [...(live.recent ?? []).filter(r => r.mint !== t.mint && now - r.at < LIMITS.again * 60_000), { mint: t.mint, at: now }].slice(-30),
    })
  },
})
/** A buy that won't be made: its money goes back to the budget. */
export const drop = internalMutation({
  args: { id: v.id('liveTrades'), note: v.string() },
  handler: async (ctx, { id, note }) => {
    const t = await ctx.db.get(id)
    if (t?.state !== 'buying') return
    await ctx.db.patch(id, { state: 'skipped', sent: undefined, closedAt: Date.now(), note })
    const live = await ctx.db.get(t.live)
    if (live) await ctx.db.patch(live._id, { cash: round(live.cash + t.sol) })
  },
})
/** Not done yet. `over`: the transaction that was on its way ended without doing anything, so a new one may be made. */
export const again = internalMutation({
  args: { id: v.id('liveTrades'), note: v.optional(v.string()), over: v.boolean() },
  handler: async (ctx, { id, note, over }) => {
    const t = await ctx.db.get(id)
    if (!t || t.state === 'closed' || t.state === 'skipped' || t.state === 'open') return
    await ctx.db.patch(id, { ...(over ? { sent: undefined, tries: t.tries + 1 } : {}), next: Date.now() + (over ? wait(t.tries) : 10_000), ...(note ? { note } : {}) })
  },
})

/** Something went wrong before or after sending. What was sent, if anything, is looked up again; nothing is forgotten. */
export const stuck = internalMutation({
  args: { id: v.id('liveTrades'), note: v.string() },
  handler: async (ctx, { id, note }) => {
    const t = await ctx.db.get(id)
    if (!t || t.state === 'closed' || t.state === 'skipped' || t.state === 'open') return
    await ctx.db.patch(id, t.sent ? { next: Date.now() + 10_000 } : { tries: t.tries + 1, next: Date.now() + wait(t.tries), note })
  },
})

// ── The trading wallet ───────────────────────────────────────────────

export const purseOf = internalQuery({
  args: { owner: v.string() },
  handler: async (ctx, { owner }) => {
    const purse = await ctx.db.query('purses').withIndex('by_owner', q => q.eq('owner', owner)).unique()
    return { purse, allowed: openTo(await switchOf(ctx), owner) || await coinsOpen(ctx, owner) }
  },
})
export const keepPurse = internalMutation({
  args: { owner: v.string(), address: v.string(), walletId: v.string(), policy: v.string() },
  handler: async (ctx, a) => {
    const had = await ctx.db.query('purses').withIndex('by_owner', q => q.eq('owner', a.owner)).unique(), now = Date.now()
    // One trading wallet a person, for good: open trades live in it.
    if (had && had.address !== a.address) throw new Error('This account already has a trading wallet')
    if (had) await ctx.db.patch(had._id, { policy: a.policy, ready: false, checkedAt: now })
    else await ctx.db.insert('purses', { ...a, ready: false, checkedAt: now, createdAt: now })
  },
})
export const setReady = internalMutation({
  args: { owner: v.string(), ready: v.boolean() },
  handler: async (ctx, { owner, ready }) => {
    const purse = await ctx.db.query('purses').withIndex('by_owner', q => q.eq('owner', owner)).unique()
    if (!purse) return
    await ctx.db.patch(purse._id, { ready, checkedAt: Date.now() })
    if (!ready) await permissionGone(ctx, owner)
    if (!ready) for (const l of await ctx.db.query('agentLives').withIndex('by_owner_agent', q => q.eq('owner', owner)).collect()) if (l.running) await stop(ctx, l, 'SOLSENSE no longer has permission to trade')
  },
})

// ── What people see and do ───────────────────────────────────────────

/** Starts a real budget. liveTrader.start has read the wallet's balance, in SOL. */
export const begin = internalMutation({
  args: { owner: v.string(), agent: v.id('agents'), usd: v.union(...STARTS.map(n => v.literal(n))), balance: v.number() },
  handler: async (ctx, { owner, agent, usd, balance }): Promise<{ problem?: string }> => {
    const a = await ctx.db.get(agent), purse = await ctx.db.query('purses').withIndex('by_owner', q => q.eq('owner', owner)).unique(), crew = await ctx.db.query('agentCrew').first()
    if (!openTo(await switchOf(ctx), owner)) return { problem: 'Live trading isn’t open yet' }
    if (!a) return { problem: 'This agent isn’t here any more' }
    const no = alone(a.settings.strategy)
    if (no) return { problem: no }
    if (!a.running) return { problem: `${a.name} isn’t trading right now, so there’s nothing to follow` }
    const rec = await ctx.db.query('agentProof').withIndex('by_strategy', q => q.eq('strategy', a.settings.strategy as 'momentum' | 'rebound' | 'trend' | 'scalp')).unique()
    const gate = proof(rec?.percents ?? [], rec?.since ?? Date.now(), Date.now(), rec?.luck?.percents ?? [])
    if (!gate.passed) return { problem: 'Live capital stays locked until this strategy passes proof against Sense Luck' }
    if (!purse?.ready) return { problem: 'Set up your trading wallet first' }
    if (!crew || Date.now() - crew.at > 5 * 60_000) return { problem: 'Prices aren’t arriving right now. Try again in a few minutes.' }
    const all = await ctx.db.query('agentLives').withIndex('by_owner_agent', q => q.eq('owner', owner)).collect(), had = all.find(l => l.agent === agent)
    if (had?.running) return { problem: 'It’s already trading real money for you' }
    if (all.filter(l => l.running).length >= PER_WALLET) return { problem: `Your wallet can follow ${PER_WALLET} agents at once. Stop one first.` }
    if ((await ctx.db.query('agentLives').withIndex('by_running', q => q.eq('running', true)).take(EVERYBODY)).length >= EVERYBODY) return { problem: 'Every live place is taken right now. Try again later.' }
    // SOL other running budgets haven't spent is theirs. What's in open trades isn't in the balance any more.
    const promised = all.filter(l => l.running && l !== had).reduce((n, l) => n + Math.max(0, l.cash), 0)
    const sol = round(usd / crew.solUsd), wrong = startProblem(sol, a.settings.size, balance - promised - KEEP)
    if (wrong) return { problem: wrong }
    if (had && (await unfinished(ctx, had._id)).length) return { problem: 'Its last trades are still being sold. Try again in a minute.' }
    const now = Date.now(), fresh = { purse: purse._id, name: a.name, face: a.face, running: true, stopped: undefined, start: sol, cash: sol, peak: sol, day: dayOf(now), dayStart: sol, losses: 0, lastLossAt: 0, agreedAt: now }
    // Starting again begins a new budget and keeps the record of trades and fees.
    if (had) await ctx.db.patch(had._id, fresh)
    else await ctx.db.insert('agentLives', { owner, agent, ...fresh, trades: 0, won: 0, profit: 0, fees: 0, createdAt: now, recent: [] })
    await count(ctx, agent, 1)
    return {}
  },
})

/** Back to simulation: no new buys. `now` sells what's open at once; otherwise it's sold when the agent sells. */
export const halt = mutation({
  args: { id: v.id('agentLives'), now: v.boolean() },
  handler: async (ctx, { id, now }) => {
    const user = await ctx.auth.getUserIdentity(), l = await ctx.db.get(id)
    if (!user || !l || l.owner !== user.tokenIdentifier) throw new Error('That isn’t yours')
    if (l.running) await stop(ctx, l, 'You stopped it')
    if (!now) return
    for (const t of await unfinished(ctx, id)) if (t.state === 'open') await sell(ctx, t, 'was sold because you asked')
    await ctx.scheduler.runAfter(0, internal.liveTrader.work, {})
  },
})

const card = async (ctx: Ctx, l: Doc<'agentLives'>) => {
  const worth = await worthOf(ctx, l, await unfinished(ctx, l._id))
  return { id: l._id, agent: l.agent, name: l.name, face: l.face, running: l.running, stopped: l.stopped, start: l.start, worth, gain: (worth / l.start - 1) * 100, trades: l.trades, won: l.won, profit: l.profit, fees: l.fees, createdAt: l.agreedAt }
}

/** Whether real trading is open to this person, their trading wallet, and what they follow with it. */
export const mine = query({
  args: {},
  handler: async ctx => {
    const user = await ctx.auth.getUserIdentity(), to = await switchOf(ctx)
    if (!user) return { open: hasKeys() && to === 'on', purse: null, lives: [] }
    const purse = await ctx.db.query('purses').withIndex('by_owner', q => q.eq('owner', user.tokenIdentifier)).unique()
    const lives = await ctx.db.query('agentLives').withIndex('by_owner_agent', q => q.eq('owner', user.tokenIdentifier)).take(20)
    return { open: openTo(to, user.tokenIdentifier), purse: purse && { address: purse.address, ready: purse.ready }, lives: await Promise.all(lives.map(l => card(ctx, l))) }
  },
})

/** The signed-in person's real trades with one agent, or null. */
export const of = query({
  args: { agent: v.string() },
  handler: async (ctx, { agent }) => {
    const user = await ctx.auth.getUserIdentity(), id = ctx.db.normalizeId('agents', agent)
    if (!user || !id) return null
    const l = await ctx.db.query('agentLives').withIndex('by_owner_agent', q => q.eq('owner', user.tokenIdentifier).eq('agent', id)).unique()
    if (!l) return null
    const list = await ctx.db.query('liveTrades').withIndex('by_live_at', q => q.eq('live', l._id)).order('desc').take(30)
    return {
      ...(await card(ctx, l)),
      list: await Promise.all(list.map(async t => {
        const at = (await ctx.db.get(t.trade))?.price, spent = (t.spent ?? 0) / LAMPORTS
        return {
          id: t._id, mint: t.mint, symbol: t.symbol, icon: t.icon, state: t.state, at: t.at, sol: spent || t.sol, fee: (t.fee ?? 0) / LAMPORTS, ended: t.ended, note: t.note, buy: t.buy, sell: t.sell, last: t.last,
          percent: t.state === 'closed' ? t.percent : t.state === 'open' || t.state === 'selling' ? (worthNow({ sol: 1, price: t.price }, at) - 1) * 100 : t.state === 'last' ? (t.got! / t.spent! - 1) * 100 : undefined,
        }
      })),
    }
  },
})
