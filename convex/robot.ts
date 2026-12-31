// People's own MT5 accounts, following the seven agents' public record (desk.ts) through the SOLSENSE robot in their own
// MetaTrader (public/robot/SOLSENSE.mq5). No broker, password or middleman comes near us: the robot calls here about once a
// minute with its owner's key, says how the account stands, and is told what to do.
//
// A buy is written down as sent before the robot hears of it, and is handed out once. If the answer is lost, the trade is
// missed, never bought twice. A sale is asked for until the position is gone.
//
// Demo accounts, unless its owner set the robot up for a real one. That needs real money to be open to them (real.ts),
// their yes here with a loss limit, and their yes in MT5: RealMoney, the most the agents may hold there. The robot and this
// file each hold them to it.
//
// Shut until it's opened: npx convex run robot:open '{"to":"on"}' for everyone, one account's tokenIdentifier for that
// person alone, or "off", which also stops every new buy. What's held is still sold.
import { v } from 'convex/values'
import { TRADED, unpack } from '../src/core/daily'
import { PLAYS, SMALL } from '../src/core/gold'
import { EXTRA, groupOf, quoteOfExtra } from '../src/core/wide'
import { internal } from './_generated/api'
import type { Doc, Id } from './_generated/dataModel'
import { httpAction, internalMutation, mutation, query, type MutationCtx, type QueryCtx } from './_generated/server'
import { bearer } from './lib/bots'
import { daysLeft, SOON_DAYS } from './lib/plan'
import { callIn } from './fast'
import { trusts } from './gold'
import { fingerprint } from './lib/connector'
import { accountProblem, ANY_MONEY_SINCE, believable, GOLD_SINCE, kindProblem, LATE, least, LONGEST, lotsFor, masked, near as nearly, OLDEST, pickSymbol, readHello, refusal, pastLimit, STOPS, tagOf, unitAt, unitUsd, workingMoney, type Follow } from './lib/robot'
import { standing } from './plan'
import { needed as kept } from './practice'
import { realOpen } from './real'

const MIN = 60_000, DAY = 86_400_000, HASH = /^[0-9a-f]{64}$/
/** The same as LATE, for the practice pace: a quarter of an hour's trade is old much sooner. */
const FAST_LATE = 12 * MIN
/** What a practice account takes from the practice books instead of the daily agents: two coins every 15 minutes (fast.ts), and more markets once a day (wide.ts). */
const QUICK = new Set(['BTC/USD', 'ETH/USD'])
const practised = (row: Pick<Doc<'robots'>, 'fast' | 'real'>, symbol: string) => !!row.fast && !row.real && (QUICK.has(symbol) || !!groupOf(symbol))
/** Many brokers shut most coins at weekends. A once-a-day practice trade waits this long for its market to open, unless the agents sell first. */
const WEEKEND = 54 * 60 * MIN
/** Some brokers list coins they've stopped trading, with a price from months ago. This far from ours while shut, it isn't waited for. */
const FROZEN = 0.15
/** Practice trades are small, and some brokers' smallest silver or index trade is bigger. It's taken anyway, up to this part of the account. */
const ROUND_UP = 0.15
/** Oil's price is for next month's barrels, and brokers don't all mean the same month. */
const near = (symbol: string, ours: number, theirs: number) => nearly(ours, theirs, groupOf(symbol) === 'oil' ? 0.08 : undefined)
/** Seconds between calls, and when there's something to do. */
const USUAL = 60, SOON = 5
/** Calls one key may make in a minute. */
const CALLS = 30
/** Keys one person may make in a day. */
const KEYS = 10
/** A refused buy is tried again for this long. */
const KEEP_TRYING = 60 * MIN
/** After this long, a buy the robot never mentions again didn't happen. */
const SILENT = 3 * MIN
/** How long one computer keeps the account, when a second one starts calling with the same key. */
const HOLD = 3 * MIN
const market = v.union(v.literal('major'), v.literal('stock'), v.literal('forex'))
const MARKETS = ['major', 'stock', 'forex'] as const

const setting = async (ctx: QueryCtx) => (await ctx.db.query('settings').withIndex('by_key', q => q.eq('key', 'robot')).unique())?.value ?? 'off'
const openTo = async (ctx: QueryCtx, owner: string | null) => { const to = await setting(ctx); return to === 'on' || !!owner && to === owner }
const rowOf = (ctx: QueryCtx, owner: string) => ctx.db.query('robots').withIndex('by_owner', q => q.eq('owner', owner)).unique()

export const open = internalMutation({
  args: { to: v.string() },
  handler: async (ctx, { to }) => {
    const value = to.trim()
    if (!value) throw new Error('Say "on", "off" or one account')
    const doc = await ctx.db.query('settings').withIndex('by_key', q => q.eq('key', 'robot')).unique()
    if (doc) await ctx.db.patch(doc._id, { value })
    else await ctx.db.insert('settings', { key: 'robot', value })
    return { value }
  },
})

// ── What a person does ───────────────────────────────────────────────

const need = async (ctx: MutationCtx) => {
  const user = await ctx.auth.getUserIdentity()
  if (!user) throw new Error('Sign in first')
  return user.tokenIdentifier
}

export const mine = query({
  args: {},
  handler: async ctx => {
    const owner = (await ctx.auth.getUserIdentity())?.tokenIdentifier ?? null, can = await openTo(ctx, owner), row = owner ? await rowOf(ctx, owner) : null
    // Someone whose robot is running keeps seeing it, even if new ones are shut.
    if (!row?.hash) return { open: can, real: can && await realOpen(ctx, 'mt5', owner), robot: null, orders: [] }
    const orders = await ctx.db.query('robotOrders').withIndex('by_robot', q => q.eq('robot', row._id)).order('desc').take(40)
    const { problem, broker, login, balance, equity, markets, offered, resting, began, seen, made, real, halted, gold, version } = row
    return {
      open: can, real: can && await realOpen(ctx, 'mt5', owner), robot: { problem, broker, login, balance, equity, markets, offered, resting, began, seen, made, real, halted, gold: gold ?? null, version, canGold: !row.real && !!offered?.some(o => o.symbol === 'XAU/USD') },
      orders: orders.filter(o => o._creationTime >= row.agreed).map(({ _id, symbol, market, units, state, price, pnl, profit, why, closed, _creationTime }) => ({ id: _id, symbol, market, units, state, price, pnl, profit, why, closed, made: _creationTime })),
    }
  },
})

/** The page makes the key and shows it once. Only its fingerprint comes here. */
async function keyProblem(ctx: MutationCtx, row: Doc<'robots'> | null, hash: string): Promise<{ problem: string } | { keys: number[] }> {
  const keys = (row?.keys ?? []).filter(t => t > Date.now() - DAY)
  if (!HASH.test(hash) || await ctx.db.query('robots').withIndex('by_hash', q => q.eq('hash', hash)).first()) return { problem: 'Try once more: that key was used before.' }
  return keys.length >= KEYS ? { problem: 'That’s enough new keys for today. Come back tomorrow.' } : { keys: [...keys, Date.now()] }
}
export const start = mutation({
  args: { hash: v.string(), markets: v.array(market), agreed: v.boolean(), /** Set for a real-money account: the loss limit, in %. */ stop: v.optional(v.number()) },
  handler: async (ctx, { hash, markets, agreed, stop }): Promise<{ problem: string | null }> => {
    const owner = await need(ctx), row = await rowOf(ctx, owner), picked = MARKETS.filter(m => markets.includes(m))
    if (!await openTo(ctx, owner)) return { problem: 'The MT5 robot isn’t open yet.' }
    if (row?.hash) return { problem: 'You already have a robot. Remove it first.' }
    if (stop !== undefined && !await realOpen(ctx, 'mt5', owner)) return { problem: 'Real-money accounts aren’t open yet.' }
    if (stop !== undefined && !(STOPS as readonly number[]).includes(stop)) return { problem: 'Pick a loss limit.' }
    if (!agreed) return { problem: 'Tick the box to let the agents trade on your account.' }
    if (!picked.length) return { problem: 'Pick at least one market.' }
    const k = await keyProblem(ctx, row, hash)
    if ('problem' in k) return k
    const doc = { owner, hash, markets: picked, resting: false, agreed: Date.now(), made: Date.now(), keys: k.keys, on: false, minute: 0, calls: 0, ...(stop === undefined ? {} : { real: { stop, limit: 0, made: 0 } }) }
    if (row) await ctx.db.replace(row._id, doc)
    else await ctx.db.insert('robots', doc)
    return { problem: null }
  },
})
/** A new key for the same account. The one before it stops working at once; trades and settings stay. */
export const newKey = mutation({
  args: { hash: v.string() },
  handler: async (ctx, { hash }): Promise<{ problem: string | null }> => {
    const row = await rowOf(ctx, await need(ctx))
    if (!row?.hash) return { problem: 'Set up the robot first.' }
    const k = await keyProblem(ctx, row, hash)
    if ('problem' in k) return k
    await ctx.db.patch(row._id, { hash, keys: k.keys, made: Date.now(), run: undefined })
    return { problem: null }
  },
})
/** Pauses buying, or starts it again. What was bought is still sold when it's due. */
export const rest = mutation({
  args: { on: v.boolean() },
  handler: async (ctx, { on }) => { const row = await rowOf(ctx, await need(ctx)); if (row?.hash) await ctx.db.patch(row._id, { resting: on }) },
})
/** Turns gold by the hour on or off, on a demo account. Off, what it holds is closed. */
export const gold = mutation({
  args: { on: v.boolean() },
  handler: async (ctx, { on }): Promise<{ problem: string | null }> => {
    return turnGold(ctx, await rowOf(ctx, await need(ctx)), on)
  },
})
async function turnGold(ctx: MutationCtx, row: Doc<'robots'> | null, on: boolean): Promise<{ problem: string | null }> {
  if (!row?.hash) return { problem: 'Set up the robot first.' }
  if (row.real) return { problem: 'Gold by the hour is for demo accounts only.' }
  await ctx.db.patch(row._id, { gold: { held: [], done: [], ...row.gold, on, why: undefined, whyAt: undefined } })
  return { problem: null }
}
/** The same, by us, for an account of our own. */
export const goldFor = internalMutation({ args: { owner: v.string(), on: v.boolean() }, handler: async (ctx, { owner, on }) => turnGold(ctx, await rowOf(ctx, owner), on) })
/** Sells everything the agents hold there, as soon as the robot calls, and buys nothing until `resume`. */
export const quit = mutation({
  args: {},
  handler: async ctx => { const row = await rowOf(ctx, await need(ctx)); if (row?.hash) await halt(ctx, row, 'you') },
})
async function halt(ctx: MutationCtx, row: Doc<'robots'>, why: 'you' | 'loss') {
  await ctx.db.patch(row._id, { halted: why })
  for (const o of await pending(ctx, row._id)) await ctx.db.patch(o._id, o.state === 'ready' ? { state: 'missed', why: why === 'you' ? 'you’d stopped it' : 'the loss limit was reached', closed: Date.now() } : { sell: true, sellAt: undefined, ...(o.state === 'open' ? { state: 'selling' as const } : {}) })
}
/** Starts buying again after everything was sold. The loss limit counts from here. */
export const resume = mutation({
  args: {},
  handler: async (ctx): Promise<{ problem: string | null }> => {
    const row = await rowOf(ctx, await need(ctx))
    if (!row?.hash || !row.halted) return { problem: null }
    if ((await pending(ctx, row._id)).length) return { problem: 'The last trades are still being sold. Try again once they’re gone.' }
    await ctx.db.patch(row._id, { halted: undefined, ...(row.real ? { real: { ...row.real, made: 0 } } : {}) })
    return { problem: null }
  },
})
/** Stops the robot and forgets the account. Trades already open stay open in MT5. */
export const leave = mutation({
  args: {},
  handler: async ctx => {
    const row = await rowOf(ctx, await need(ctx))
    if (!row?.hash) return
    for (const o of await pending(ctx, row._id)) await ctx.db.patch(o._id, o.state === 'ready' ? { state: 'missed', why: 'you removed the robot', closed: Date.now() } : { state: 'left', why: 'still open in MT5 when you removed the robot', closed: Date.now() })
    await ctx.db.replace(row._id, { owner: row.owner, markets: row.markets, resting: false, agreed: row.agreed, made: row.made, keys: row.keys, on: false, minute: 0, calls: 0 })
  },
})

/** Puts a demo account's robot on the practice pace (fast.ts), or back on the agents' own. What it holds in Bitcoin and Ether from the other pace is sold. */
export const pace = internalMutation({
  args: { owner: v.string(), fast: v.boolean() },
  handler: async (ctx, { owner, fast }): Promise<string> => {
    const row = await rowOf(ctx, owner)
    if (!row?.hash) throw new Error('They have no robot')
    if (fast && row.real) throw new Error('Only for demo accounts')
    if (fast && !row.markets.includes('major')) throw new Error('Their robot doesn’t trade Bitcoin and Ether')
    if (!!row.fast === fast) return 'already so'
    for (const o of await pending(ctx, row._id)) if (QUICK.has(o.symbol) || groupOf(o.symbol)) await ctx.db.patch(o._id, o.state === 'ready' ? { state: 'missed', why: 'the pace was changed', closed: Date.now() } : { sell: true, sellAt: undefined, ...(o.state === 'open' ? { state: 'selling' as const } : {}) })
    // The first one on starts the practice book afresh, so its trades and the account's begin together.
    const others = (await ctx.db.query('robots').withIndex('by_on', q => q.eq('on', true)).collect()).some(r => r.fast && r._id !== row._id), book = await ctx.db.query('fastDesk').first()
    const more = await ctx.db.query('wideDesk').first()
    if (fast && !others && !await kept(ctx)) for (const b of [book, more, await ctx.db.query('leases').withIndex('by_key', q => q.eq('key', 'fast-quarter')).unique()]) if (b) await ctx.db.delete(b._id)
    await ctx.db.patch(row._id, { fast: fast || undefined })
    if (fast) for (const f of [internal.fast.tick, internal.wide.tick]) await ctx.scheduler.runAfter(0, f, {})
    return fast ? 'every 15 minutes' : 'once a day'
  },
})

// ── Following the agents ─────────────────────────────────────────────

const PENDING = ['ready', 'sent', 'open', 'selling'] as const
const pending = async (ctx: QueryCtx, robot: Id<'robots'>) => (await Promise.all(PENDING.map(s => ctx.db.query('robotOrders').withIndex('by_robot_state', q => q.eq('robot', robot).eq('state', s)).collect()))).flat()
const lastOf = (ctx: QueryCtx, robot: Id<'robots'>, symbol: string) => ctx.db.query('robotOrders').withIndex('by_robot_symbol', q => q.eq('robot', robot).eq('symbol', symbol)).order('desc').first()

/** The agents have just traded: writes the same trade down for every robot that's working, a hundred at a time. */
export const follow = internalMutation({
  args: { trades: v.array(v.object({ id: v.string(), symbol: v.string(), market, side: v.union(v.literal('buy'), v.literal('sell')), at: v.number(), share: v.number() })), cursor: v.optional(v.string()), /** From the practice pace (fast.ts), not the record. */ fast: v.optional(v.boolean()) },
  handler: async (ctx, { trades, cursor, fast }) => {
    const now = Date.now(), page = await ctx.db.query('robots').withIndex('by_on', q => q.eq('on', true)).paginate({ cursor: cursor ?? null, numItems: 100 })
    for (const row of page.page) for (const t of trades as Follow[]) {
      // Each robot takes Bitcoin and Ether from one pace only. A real account is never on the fast one.
      if (!!fast !== practised(row, t.symbol)) continue
      const last = await lastOf(ctx, row._id, t.symbol)
      if (t.side === 'sell') {
        if (last && ['ready', 'sent', 'open'].includes(last.state)) await ctx.db.patch(last._id, last.state === 'ready' ? { state: 'missed', why: 'the agents had already sold', closed: now } : { sell: true, ...(last.state === 'open' ? { state: 'selling' as const } : {}) })
        continue
      }
      if (row.resting || row.halted || !row.markets.includes(t.market) || !row.offered?.some(o => o.symbol === t.symbol) || t.at < (row.began ?? Infinity) || now - t.at > (fast && QUICK.has(t.symbol) ? FAST_LATE : LATE) || !(t.share > 0 && t.share <= 0.3)) continue
      if (last && (last.fill === t.id || ['sent', 'open', 'selling'].includes(last.state))) continue // One at a time of each, and each trade once.
      if (last?.state === 'ready') await ctx.db.patch(last._id, { state: 'missed', why: 'the agents had moved on', closed: now })
      await ctx.db.insert('robotOrders', { robot: row._id, fill: t.id, symbol: t.symbol, market: t.market, share: t.share, at: t.at, tag: tagOf(), state: 'ready', sell: false })
    }
    if (!page.isDone) await ctx.scheduler.runAfter(0, internal.robot.follow, { trades, cursor: page.continueCursor, ...(fast ? { fast } : {}) })
  },
})

// ── What the robot says, and what it's told ──────────────────────────

const say = (text: string, wait = USUAL, more: string[] = []) => [`OK|${wait}`, `SAY|${text}`, ...more].join('\n')

export const hello = internalMutation({
  args: { hash: v.string(), text: v.string() },
  handler: async (ctx, { hash, text }): Promise<{ status: number; text: string }> => {
    const now = Date.now(), row = await ctx.db.query('robots').withIndex('by_hash', q => q.eq('hash', hash)).first()
    if (!row) return { status: 401, text: 'STOP|This key doesn’t work any more. Make a new one at arcsense.site/brokers' }
    const minute = Math.floor(now / MIN), calls = row.minute === minute ? row.calls + 1 : 1
    if (calls > CALLS) return { status: 429, text: say('Calling too often. Waiting a minute.') }
    const h = readHello(text)
    if (!h) { await ctx.db.patch(row._id, { minute, calls }); return { status: 400, text: say('SOLSENSE couldn’t read that. Download the robot again from arcsense.site/brokers') } }
    // Two computers with one key: the one already working keeps it until it's been quiet for a while.
    if (row.run && row.run !== h.run && now - (row.seen ?? 0) < HOLD) return { status: 200, text: say('Your robot is already running on another computer or chart. Stop it there first. This one is waiting.') }
    const a = h.account, seen = { minute, calls, seen: now, run: h.run }
    const stop = async (problem: string) => { await ctx.db.patch(row._id, { ...seen, problem }); return { status: 200, text: say(problem) } }
    // Which account it is, as a fingerprint: one key works on one account.
    const account = await fingerprint(`${a.login}|${a.server}`)
    if (row.account && row.account !== account) return stop('This key belongs to another MT5 account. To use this one instead, remove the robot at arcsense.site/brokers and set it up again.')
    const wrong = kindProblem(a, !!row.real, h.version)
    if (wrong || a.currency !== 'USD') return stop(wrong ?? accountProblem(a)!)
    // Real money also needs its owner's yes in MT5. Before the first one the robot tells us nothing else, and does nothing.
    const silent = !!row.real && !a.limit, ask = 'Real money needs your yes here too. Press F7, open Inputs, and in RealMoney type the most dollars the agents may hold.'
    if (silent && !row.began) return stop(ask)
    // Which of the agents' markets this broker has, and what it calls them.
    const extras = !!row.fast && !row.real, asked = Math.min(h.version, ANY_MONEY_SINCE)
    if ((!row.offered || extras && Number(row.asked ?? 0) < asked) && !h.names) { await ctx.db.patch(row._id, seen); return { status: 200, text: say('Finding the agents’ markets at your broker…', SOON, ['NAMES']) } }
    const names = h.names, known = names ? [...TRADED, ...(extras ? EXTRA.filter(e => !e.quote || h.version >= ANY_MONEY_SINCE) : [])].flatMap(t => { const name = pickSymbol(t.symbol, names); return name ? [{ symbol: t.symbol, name }] : [] }) : row.offered!
    const offered = known.map(k => { const p = h.prices[k.name], was = row.offered?.find(o => o.symbol === k.symbol); return p && p.ask > 0 ? { symbol: k.symbol, name: k.name, least: Math.round(least(k.symbol, p) * 100) / 100 } : { symbol: k.symbol, name: k.name, ...(was?.least !== undefined ? { least: was.least } : {}) } })
    const problem = accountProblem(a) ?? undefined
    await ctx.db.patch(row._id, { ...seen, account, broker: a.broker || a.server, login: masked(a.login), balance: a.balance, equity: a.equity, offered, problem, version: h.version, ...(row.gold && !row.real ? { gold: { on: row.gold.on, held: h.gold.held, done: h.gold.done, ...(h.gold.why ? { why: h.gold.why, whyAt: now } : now - (row.gold.whyAt ?? 0) < DAY && !h.gold.held.length ? { why: row.gold.why, whyAt: row.gold.whyAt } : {}) } } : {}), on: true, began: row.began ?? now, ...(names && extras ? { asked } : {}), ...(row.real && a.limit ? { real: { ...row.real, limit: a.limit } } : {}) })
    if (!offered.length) return { status: 200, text: say('Your broker doesn’t offer any of the agents’ markets on this account.') }

    // Paid for, still in the free days, or neither. Without it nothing new is bought; what's held is still looked after and sold.
    const plan = await standing(ctx, row.owner, now)
    // What the account shows is believed over anything written down here.
    const orders = await pending(ctx, row._id), by = new Map(orders.map(o => [o.tag, o])), jobs: string[] = []
    const change = async (o: Doc<'robotOrders'>, c: Partial<Doc<'robotOrders'>>) => { Object.assign(o, c); await ctx.db.patch(o._id, c) }
    // What finished trades made, for the loss limit. Each counts once, and one that turns out not to be finished is taken back.
    let made = row.real?.made ?? 0
    const book = async (o: Doc<'robotOrders'>, now: number | undefined) => { made += (now ?? 0) - (o.counted ?? 0); await change(o, { counted: now }) }
    for (const n of h.no) {
      const o = by.get(n.tag)
      if (!o) continue
      const { why, again } = refusal(n.code)
      if (o.state === 'sent' && !h.held.some(p => p.tag === n.tag)) await change(o, again && !o.sell && now - o._creationTime < KEEP_TRYING ? { state: 'ready', why, sentAt: now } : { state: 'missed', why, closed: now })
      else if (o.state === 'selling') await change(o, { why: `Selling, but ${why}. The robot will try again.` })
    }
    for (const p of h.held) {
      let o = by.get(p.tag)
      if (!o) {
        // One of ours that we'd given up on, but there it is.
        const lost = await ctx.db.query('robotOrders').withIndex('by_robot_tag', q => q.eq('robot', row._id).eq('tag', p.tag)).unique()
        if (!lost || !['missed', 'gone'].includes(lost.state)) continue
        const newer = await lastOf(ctx, row._id, lost.symbol), record = await ctx.db.query(!practised(row, lost.symbol) ? 'deskRecord' : QUICK.has(lost.symbol) ? 'fastDesk' : 'wideDesk').first(), kept = !!record && unpack(record.state).book.positions.some(x => x.symbol === lost.symbol)
        o = lost; orders.push(o); by.set(o.tag, o)
        await change(o, { closed: undefined, why: undefined, pnl: undefined, sell: o.sell || !!row.halted || !kept || newer?._id !== o._id })
        await book(o, undefined)
      }
      const lot = h.prices[p.name]?.lot, sell = o.sell
      await change(o, { state: sell ? 'selling' : 'open', position: p.ticket, price: p.price, profit: p.profit, lost: undefined, opened: o.opened ?? now, ...(lot ? { units: Number((p.lots * lot).toFixed(8)) } : {}), ...(sell ? {} : { why: undefined }) })
      if (sell && !problem && now - (o.sellAt ?? 0) > 2 * MIN) { jobs.push(`SELL|${o.tag}|${p.ticket}|${o.lots ?? p.lots}`); await change(o, { sellAt: now }) }
    }
    for (const o of orders) {
      if (o.state === 'ready' || h.held.some(p => p.tag === o.tag)) continue
      const d = h.done.find(x => x.tag === o.tag)
      if (d) { await change(o, { state: 'closed', pnl: d.pnl, profit: undefined, why: o.sell ? undefined : 'Closed in MT5 before the agents sold', closed: now }); await book(o, d.pnl) }
      else if (o.state === 'sent') { if (now - (o.sentAt ?? 0) > SILENT) await change(o, { state: 'missed', why: 'the order never reached your broker', closed: now }) }
      // One empty answer isn't believed: MT5 may still be starting up.
      else if (!o.lost) await change(o, { lost: now })
      else if (now - o.lost >= 4 * MIN) { const last = o.profit ?? 0; await change(o, { state: 'gone', why: 'closed in MT5, not by the agents', profit: undefined, closed: now }); await book(o, last) }
    }
    // The loss limit: finished trades and open ones together. Everything is sold, and it stays stopped until its owner says.
    let halted = row.halted
    const result = made + orders.filter(o => ['open', 'selling'].includes(o.state)).reduce((s, o) => s + (o.profit ?? 0), 0), limit = a.limit || row.real?.limit || 0
    if (row.real) {
      if (made !== row.real.made) await ctx.db.patch(row._id, { real: { ...row.real, ...(a.limit ? { limit: a.limit } : {}), made: Math.round(made * 100) / 100 } })
      if (!halted && pastLimit(limit, row.real.stop, result)) {
        halted = 'loss'; await ctx.db.patch(row._id, { halted })
        for (const o of orders) if (o.state === 'ready') await change(o, { state: 'missed', why: 'the loss limit was reached', closed: now })
          else if (['sent', 'open', 'selling'].includes(o.state)) {
            const p = h.held.find(x => x.tag === o.tag)
            await change(o, { sell: true, ...(p ? { state: 'selling' as const } : {}) })
            if (p && !problem && now - (o.sellAt ?? 0) > 2 * MIN) { jobs.push(`SELL|${o.tag}|${p.ticket}|${o.lots ?? p.lots}`); await change(o, { sellAt: now }) }
          }
      }
    }
    const money = row.real ? workingMoney(limit, a.equity, made) : a.equity

    // The extra markets' prices are only read while one of them is wanted or held: this runs every few seconds.
    const ours: Record<string, number> = { ...(await ctx.db.query('deskNow').first())?.prices, ...(extras && orders.some(o => groupOf(o.symbol)) ? (await ctx.db.query('wideDesk').first())?.prices : {}) }, live = !row.real || await realOpen(ctx, 'mt5', row.owner), here = await openTo(ctx, row.owner), may = !problem && !row.resting && !halted && !silent && live && plan.ok && h.version >= OLDEST && here
    // A unit of what's held, in dollars. With no price for it now, its last one is used.
    const worthOf = (o: Doc<'robotOrders'>) => { const p = h.prices[offered.find(k => k.symbol === o.symbol)?.name ?? '']; return quoteOfExtra(o.symbol) !== 'USD' && p ? unitAt(o.symbol, p) : unitUsd(o.symbol, ours[o.symbol] ?? o.price ?? 0) }
    let used = orders.filter(o => ['sent', 'open', 'selling'].includes(o.state)).reduce((s, o) => s + (o.units ?? 0) * worthOf(o), 0), waiting = false
    for (const o of orders.filter(x => x.state === 'ready')) {
      const miss = (why: string) => change(o, { state: 'missed', why, closed: now }), name = offered.find(k => k.symbol === o.symbol)?.name, p = name && h.prices[name]
      const daily = practised(row, o.symbol) && !QUICK.has(o.symbol)
      if (now - o.at > (daily ? WEEKEND : row.fast && QUICK.has(o.symbol) ? FAST_LATE : LATE)) { await miss(here && live ? 'MT5 or the robot was off when the agents bought' : 'SOLSENSE had stopped new trades for this account'); continue }
      if (row.resting) { await miss('you’d paused buying'); continue }
      if (!plan.ok) { await miss(plan.trial ? 'your free days had ended' : 'your subscription had ended'); continue }
      if (!name || !ours[o.symbol]) { await miss('your broker doesn’t offer it'); continue }
      if (!may || o.sentAt && now - o.sentAt < 2 * MIN) continue
      if (!p) { waiting = true; continue }
      // Some brokers only stop buying for the weekend, so a once-a-day trade waits for that too.
      if (p.dead && (!daily || now - o._creationTime > WEEKEND - 5 * MIN)) { await miss('your broker lists this market but doesn’t let anyone buy it'); continue }
      if (!p.open && daily && p.ask > 0 && !nearly(ours[o.symbol], p.ask, FROZEN)) { await miss('your broker has stopped trading this market: its price is an old one'); continue }
      if (!p.open || !(p.ask > 0)) { if (now - o._creationTime > (daily ? WEEKEND : KEEP_TRYING)) await miss('the market was closed at your broker'); else if (daily && !o.why) await change(o, { why: 'waiting for your broker to open this market' }); continue }
      if (!near(o.symbol, ours[o.symbol], p.ask)) { await miss('your broker’s price was too far from ours'); continue }
      // MT5 takes a few minutes to work out what a market it has just started watching is worth in dollars.
      if (!(unitAt(o.symbol, p) > 0) && now - o._creationTime < KEEP_TRYING) { waiting = true; continue }
      if (!believable(o.symbol, p, ours)) { await miss('your broker’s size for this market can’t be told in dollars'); continue }
      const usd = o.share * money, small = least(o.symbol, p), lots = lotsFor(usd, o.symbol, p) || (daily && small <= ROUND_UP * money ? p.min : 0), cost = lots * p.lot * unitAt(o.symbol, p)
      if (!lots) { await miss(`the smallest trade your broker takes is $${Math.ceil(least(o.symbol, p)).toLocaleString('en-US')}, and the agents wanted $${Math.round(usd).toLocaleString('en-US')}`); continue }
      if (used + cost > money) { await miss(row.real ? 'the agents already hold as much as you let them' : 'the account was already fully used, and the agents never borrow'); continue }
      used += cost
      await change(o, { state: 'sent', lots, units: Number((lots * p.lot).toFixed(8)), sentAt: now, why: undefined })
      jobs.push(`BUY|${o.tag}|${name}|${lots}|${Number((p.ask * 1.01).toPrecision(10))}`)
    }
    const words = problem ?? (halted ? `${halted === 'loss' ? `The agents lost ${row.real?.stop}% of the money you gave them, so they` : 'You stopped it, so the agents'} ${orders.some(o => ['sent', 'open', 'selling'].includes(o.state)) ? 'are selling everything' : 'have stopped'}. Start again at arcsense.site/brokers` : silent ? ask : !live ? 'SOLSENSE has stopped buying with real money for now. What the agents hold here is still sold.' : !here ? 'SOLSENSE isn’t taking new trades for this account right now. What the agents hold here is still sold.' : h.version < OLDEST ? 'This robot is out of date and has stopped buying. Download the new one from arcsense.site/brokers' : !plan.ok ? `Your ${plan.trial ? 'free days have' : 'subscription has'} ended, so nothing new is bought. What the agents hold here is still sold. Go on at arcsense.site/brokers` : row.resting ? 'You’ve paused buying. What the agents bought is still sold when it’s due.' : row.fast ? 'Working. For practice, the agents look at Bitcoin and Ether every 15 minutes, and at everything else once a day.' : 'Working. The agents often go days without a trade.') + (!problem && plan.ok && plan.until && plan.until - now < SOON_DAYS * DAY ? ` ${plan.trial ? 'Your free days end' : 'Your subscription ends'} in ${daysLeft(plan.until, now)} ${daysLeft(plan.until, now) === 1 ? 'day' : 'days'}.` : '')
    // Gold by the hour: the robot finds and places these trades itself, so all it needs is whether, how much, and which rules are trusted.
    // The line has to come with every answer. A robot that stops hearing it opens nothing more.
    const xau = !row.real && row.gold && h.version >= GOLD_SINCE ? offered.find(o => o.symbol === 'XAU/USD')?.name : undefined
    if (xau) { const t = await trusts(ctx); jobs.unshift(row.gold!.on && !halted ? `GOLD|${xau}|${may ? SMALL.risk : 0}|${PLAYS.map(p => t[p]).join('|')}` : 'GOLDOUT') }
    return { status: 200, text: say(words, jobs.some(j => !j.startsWith('GOLD')) || waiting ? SOON : row.fast && !row.real ? callIn(now) : USUAL, [`WATCH|${offered.map(o => o.name).join('|')}`, ...jobs]) }
  },
})

/** arcsense.site/ea: only programs may call, never a web page, and the key travels in a header. */
export const door = httpAction(async (ctx, request) => {
  const out = (status: number, text: string) => new Response(text, { status, headers: { 'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'no-store', 'Referrer-Policy': 'no-referrer' } })
  if (request.headers.get('origin') !== null) return out(403, 'STOP|Only the SOLSENSE robot can call this')
  const secret = bearer(request.headers.get('authorization'))
  if (!secret) return out(401, 'STOP|Paste your SOLSENSE key into the robot’s settings. You get it at arcsense.site/brokers')
  const text = Number(request.headers.get('content-length') ?? 0) > LONGEST ? null : await request.text()
  if (text === null || text.length > LONGEST) return out(413, say('That message is too long'))
  try { const r = await ctx.runMutation(internal.robot.hello, { hash: await fingerprint(secret), text }); return out(r.status, r.text) } catch (e) { console.error('robot:', e); return out(500, say('SOLSENSE had a problem. Trying again in a minute.')) }
})
