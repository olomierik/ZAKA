// Demo accounts at people's own brokers, following the seven agents' public record (desk.ts). This file decides and
// remembers; brokerHands.ts does the talking. An order is written down as sent before it's sent, and is never sent again
// unless the broker definitely said no, so nothing is bought twice.
//
// Shut until it's opened: npx convex run brokers:open '{"to":"on"}' for everyone, one account's tokenIdentifier for that
// person alone, or "off", which also stops every new order. Keys: METAAPI_TOKEN for MT4 and MT5; CTRADER_CLIENT_ID,
// CTRADER_CLIENT_SECRET and BROKER_KEY (64 hex characters) for cTrader.
import { v } from 'convex/values'
import { internal } from './_generated/api'
import type { Doc, Id } from './_generated/dataModel'
import { internalMutation, mutation, query, type MutationCtx, type QueryCtx } from './_generated/server'
import { LATE, serverOk, type Follow } from './lib/broker'
import { grantUrl } from './lib/ctrader'
import { brokerFields, orderFields } from './schema'

const MIN = 60_000, DAY = 86_400_000
/** Accounts MetaApi may charge for at one time, unless the setting `brokersMost` says otherwise. */
const MOST = 5
/** Connections one person may start in a day. */
const STARTS = 5
/** One piece of work at a time on each account. */
const LEASE = 4 * MIN
/** Longer than this after the first try, a refused buy is given up. */
const KEEP_TRYING = 60 * MIN
const market = v.union(v.literal('major'), v.literal('stock'), v.literal('forex'))
const MARKETS = ['major', 'stock', 'forex'] as const
export const back = () => process.env.CTRADER_REDIRECT?.trim() || 'https://arcsense.site/brokers'

export const ways = () => ({ mt: !!process.env.METAAPI_TOKEN?.trim(), ct: !!(process.env.CTRADER_CLIENT_ID?.trim() && process.env.CTRADER_CLIENT_SECRET?.trim() && /^[0-9a-f]{64}$/i.test(process.env.BROKER_KEY?.trim() ?? '')) })
const setting = async (ctx: QueryCtx, key: string) => (await ctx.db.query('settings').withIndex('by_key', q => q.eq('key', key)).unique())?.value
const openTo = async (ctx: QueryCtx, owner: string | null) => { const to = await setting(ctx, 'brokers') ?? 'off', w = ways(); return (w.mt || w.ct) && (to === 'on' || !!owner && to === owner) }
const rowOf = (ctx: QueryCtx, owner: string) => ctx.db.query('brokers').withIndex('by_owner', q => q.eq('owner', owner)).unique()
const ACTIVE = ['making', 'login', 'choose', 'checking', 'on'] as const
type Status = Doc<'brokers'>['status']

export const open = internalMutation({
  args: { to: v.string() },
  handler: async (ctx, { to }) => {
    const value = to.trim(), w = ways()
    if (!value) throw new Error('Say "on", "off" or one account')
    if (value !== 'off' && !w.mt && !w.ct) throw new Error('Set METAAPI_TOKEN, or CTRADER_CLIENT_ID, CTRADER_CLIENT_SECRET and BROKER_KEY, first')
    const doc = await ctx.db.query('settings').withIndex('by_key', q => q.eq('key', 'brokers')).unique()
    if (doc) await ctx.db.patch(doc._id, { value })
    else await ctx.db.insert('settings', { key: 'brokers', value })
    return { value, ...w }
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
    // Someone with an account connected keeps seeing it, even if new connections are shut.
    if (!row || row.status === 'off') return { open: can, ways: ways(), account: null, orders: [] }
    const orders = await ctx.db.query('brokerOrders').withIndex('by_broker', q => q.eq('broker', row._id)).order('desc').take(40)
    const { kind, status, problem, link, choices, platform, server, name, login, balance, equity, markets, offered, resting, began, at } = row
    return {
      open: can, ways: ways(),
      account: { kind, status, problem, link: status === 'login' ? link : undefined, choices, platform, server, name, login, balance, equity, markets, offered, resting, began, at },
      orders: orders.filter(o => o._creationTime >= row.agreed).map(({ _id, symbol, market, units, state, price, pnl, profit, why, sell, opened, closed, _creationTime }) => ({ id: _id, symbol, market, units, state, price, pnl, profit, why, sell, opened, closed, made: _creationTime })),
    }
  },
})

/** Everything a new connection needs to be allowed, or why not. */
async function allowed(ctx: MutationCtx, kind: 'mt' | 'ct', agreed: boolean, markets: readonly string[]) {
  const owner = await need(ctx), row = await rowOf(ctx, owner), starts = (row?.starts ?? []).filter(t => t > Date.now() - DAY), picked = MARKETS.filter(m => markets.includes(m))
  const no = (problem: string) => ({ problem, owner, row, starts, picked })
  if (!await openTo(ctx, owner) || !ways()[kind]) return no('Connecting a broker isn’t open yet.')
  if (!agreed) return no('Tick the box to let the agents trade on your demo account.')
  if (!picked.length) return no('Pick at least one market.')
  if (row && (ACTIVE as readonly string[]).includes(row.status) && !(kind === 'ct' && row.kind === 'ct' && row.status === 'making')) return no('You already have an account here. Disconnect it first.')
  if (starts.length >= STARTS) return no('That’s enough tries for today. Come back tomorrow.')
  if (kind === 'mt') {
    const most = Number(await setting(ctx, 'brokersMost') ?? MOST)
    if ((await ctx.db.query('brokers').withIndex('by_kind_live', q => q.eq('kind', 'mt').eq('live', true)).take(most)).length >= most) return no('Every place is taken right now. Please try again another day.')
  }
  return { problem: null, owner, row, starts, picked }
}
async function begin(ctx: MutationCtx, a: Awaited<ReturnType<typeof allowed>>, more: Partial<Doc<'brokers'>>): Promise<Id<'brokers'>> {
  const doc = { owner: a.owner, status: 'making' as const, live: true, markets: a.picked, resting: false, agreed: Date.now(), starts: [...a.starts, Date.now()], busy: 0, at: Date.now(), kind: 'mt' as const, ...more }
  if (!a.row) return ctx.db.insert('brokers', doc)
  await ctx.db.replace(a.row._id, doc)
  return a.row._id
}

/** MT4 and MT5: makes a place for the account, and then the page where its owner types the login. */
export const startMt = mutation({
  args: { platform: v.union(v.literal('mt4'), v.literal('mt5')), server: v.string(), markets: v.array(market), agreed: v.boolean() },
  handler: async (ctx, { platform, server, markets, agreed }): Promise<{ problem: string | null }> => {
    const name = server.trim()
    if (!serverOk(name)) return { problem: 'Type the server name exactly as your broker shows it, like Exness-MT5Trial7.' }
    const a = await allowed(ctx, 'mt', agreed, markets)
    if (a.problem) return { problem: a.problem }
    const id = await begin(ctx, a, { kind: 'mt', platform, server: name })
    await ctx.scheduler.runAfter(0, internal.brokerHands.make, { id })
    return { problem: null }
  },
})
/** cTrader: the page on cTrader's own site where a person picks what to share. */
export const startCt = mutation({
  args: { markets: v.array(market), agreed: v.boolean() },
  handler: async (ctx, { markets, agreed }): Promise<{ problem: string | null; url?: string }> => {
    const a = await allowed(ctx, 'ct', agreed, markets)
    if (a.problem) return { problem: a.problem }
    await begin(ctx, a, { kind: 'ct', platform: 'ctrader' })
    return { problem: null, url: grantUrl(process.env.CTRADER_CLIENT_ID!.trim(), back()) }
  },
})
/** Back from cTrader. Only for someone who set out from here in the last ten minutes. */
export const finishCt = mutation({
  args: { code: v.string() },
  handler: async (ctx, { code }): Promise<{ problem: string | null }> => {
    const row = await rowOf(ctx, await need(ctx))
    if (!row || row.kind !== 'ct' || row.status !== 'making' || row.access || Date.now() - row.at > 10 * MIN || !/^[\w.~+/=-]{4,2000}$/.test(code)) return { problem: 'That sign-in has run out. Please connect again.' }
    await ctx.db.patch(row._id, { status: 'checking', problem: undefined })
    await ctx.scheduler.runAfter(0, internal.brokerHands.welcome, { id: row._id, code })
    return { problem: null }
  },
})
export const choose = mutation({
  args: { remote: v.string() },
  handler: async (ctx, { remote }) => {
    const row = await rowOf(ctx, await need(ctx))
    if (!row || row.status !== 'choose' || !row.choices?.some(c => c.id === remote)) return
    await ctx.db.patch(row._id, { remote, status: 'checking', choices: undefined })
    await ctx.scheduler.runAfter(0, internal.brokerHands.work, { id: row._id })
  },
})
/** Pauses buying, or starts it again. What was bought is still sold when it's due. */
export const rest = mutation({
  args: { on: v.boolean() },
  handler: async (ctx, { on }) => { const row = await rowOf(ctx, await need(ctx)); if (row?.status === 'on') await ctx.db.patch(row._id, { resting: on }) },
})
/** Stops everything here and forgets the account. Trades already open stay open at the broker. */
export const leave = mutation({
  args: {},
  handler: async ctx => { const row = await rowOf(ctx, await need(ctx)); if (row && row.status !== 'off') await shut(ctx, row, 'off') },
})

/** Ends a connection: its keys go, and MetaApi is told to delete the login. */
async function shut(ctx: MutationCtx, row: Doc<'brokers'>, status: 'off' | 'ended', problem?: string) {
  for (const s of ['ready', 'sent', 'open', 'selling'] as const)
    for (const o of await ctx.db.query('brokerOrders').withIndex('by_broker_state', q => q.eq('broker', row._id).eq('state', s)).collect())
      await ctx.db.patch(o._id, s === 'ready' ? { state: 'missed', why: 'the account was disconnected', closed: Date.now() } : { state: 'left', why: 'still open at your broker when you disconnected', closed: Date.now() })
  await ctx.db.replace(row._id, { owner: row.owner, kind: row.kind, status, problem, live: false, markets: row.markets, resting: false, agreed: row.agreed, starts: row.starts, busy: 0, at: Date.now(), platform: row.platform, server: row.server, name: row.name, login: row.login })
  if (row.kind === 'mt' && row.remote) await ctx.scheduler.runAfter(0, internal.brokerHands.drop, { remote: row.remote, tries: 0 })
}

// ── Following the agents ─────────────────────────────────────────────

/** The agents have just traded: writes the same trade down for every connected account. */
export const follow = internalMutation({
  args: { trades: v.array(v.object({ id: v.string(), symbol: v.string(), market, side: v.union(v.literal('buy'), v.literal('sell')), at: v.number(), share: v.number() })) },
  handler: async (ctx, { trades }) => {
    const now = Date.now(), rows = await ctx.db.query('brokers').withIndex('by_status', q => q.eq('status', 'on')).collect()
    for (const row of rows) {
      let work = false
      for (const t of trades as Follow[]) {
        if (t.side === 'sell') {
          const o = await ctx.db.query('brokerOrders').withIndex('by_broker_symbol', q => q.eq('broker', row._id).eq('symbol', t.symbol)).order('desc').first()
          if (!o || !['ready', 'sent', 'open'].includes(o.state)) continue
          await ctx.db.patch(o._id, o.state === 'ready' ? { state: 'missed', why: 'the agents had already sold', closed: now } : { sell: true, ...(o.state === 'open' ? { state: 'selling' as const } : {}) })
          work = true
        } else {
          if (row.resting || !row.markets.includes(t.market) || !(row.offered ?? []).some(o => o.symbol === t.symbol) || t.at < (row.began ?? Infinity) || now - t.at > LATE || !(t.share > 0 && t.share <= 0.3)) continue
          if (await ctx.db.query('brokerOrders').withIndex('by_broker_fill', q => q.eq('broker', row._id).eq('fill', t.id)).unique()) continue
          const last = await ctx.db.query('brokerOrders').withIndex('by_broker_symbol', q => q.eq('broker', row._id).eq('symbol', t.symbol)).order('desc').first()
          if (last && ['sent', 'open', 'selling'].includes(last.state)) continue // One at a time of each.
          await ctx.db.insert('brokerOrders', { broker: row._id, fill: t.id, symbol: t.symbol, market: t.market, share: t.share, tag: tagOf(), state: 'ready', sell: false, tries: 0 })
          work = true
        }
      }
      if (work) await ctx.scheduler.runAfter(0, internal.brokerHands.work, { id: row._id })
    }
  },
})
const tagOf = () => Array.from({ length: 8 }, () => 'abcdefghjkmnpqrstuvwxyz23456789'[Math.floor(Math.random() * 31)]).join('')

/** Every five minutes: looks at each account, and tidies up ones nobody finished. */
export const watch = internalMutation({
  args: {},
  handler: async ctx => {
    for (const status of ['making', 'login', 'choose', 'checking', 'on'] as const) for (const row of await ctx.db.query('brokers').withIndex('by_status', q => q.eq('status', status)).collect()) {
      const old = Date.now() - row.at
      if (status === 'making' && old > 15 * MIN || status === 'choose' && old > DAY || status === 'login' && Date.now() - row.agreed > 2 * DAY) { await shut(ctx, row, 'ended', 'This connection was never finished, so we’ve removed it. You can start again.'); continue }
      if (status !== 'making' && status !== 'choose') await ctx.scheduler.runAfter(0, internal.brokerHands.work, { id: row._id })
    }
  },
})

// ── For brokerHands.ts only ──────────────────────────────────────────

const PENDING = ['ready', 'sent', 'open', 'selling'] as const
const pending = async (ctx: QueryCtx, id: Id<'brokers'>) => (await Promise.all(PENDING.map(s => ctx.db.query('brokerOrders').withIndex('by_broker_state', q => q.eq('broker', id).eq('state', s)).collect()))).flat()

/** Takes the account for one piece of work, unless another is still at it. */
export const claim = internalMutation({
  args: { id: v.id('brokers') },
  handler: async (ctx, { id }): Promise<{ row: Doc<'brokers'>; orders: Doc<'brokerOrders'>[]; prices: Record<string, number>; busy: number } | null> => {
    const row = await ctx.db.get(id), now = Date.now()
    if (!row || !['login', 'checking', 'on'].includes(row.status) || now - row.busy < LEASE) return null
    await ctx.db.patch(id, { busy: now })
    return { row, orders: await pending(ctx, id), prices: (await ctx.db.query('deskNow').first())?.prices ?? {}, busy: now }
  },
})
/** Writes down what was learned, and lets go. Anything the person changed meanwhile stands. */
export const report = internalMutation({
  args: { id: v.id('brokers'), busy: v.number(), change: v.object(brokerFields).partial(), problem: v.optional(v.string()), keep: v.optional(v.boolean()) },
  handler: async (ctx, { id, busy, change, problem, keep }) => {
    const row = await ctx.db.get(id)
    if (!row || row.busy !== busy || !row.live) return false
    await ctx.db.patch(id, { ...change, problem, at: Date.now(), ...(keep ? {} : { busy: 0 }) })
    // Something new came in while this was going on.
    if (!keep && row.status === 'on' && (await pending(ctx, id)).some(o => o.state === 'ready' && o._creationTime > busy)) await ctx.scheduler.runAfter(0, internal.brokerHands.work, { id })
    return true
  },
})
/** Ends a connection from our side: a real account, or one the broker no longer lets us use. */
export const end = internalMutation({ args: { id: v.id('brokers'), why: v.string() }, handler: async (ctx, { id, why }) => { const row = await ctx.db.get(id); if (row?.live) await shut(ctx, row, 'ended', why) } })

/** The last look before a buy leaves. It's written down as sent first: if this says no, or never answers, nothing is sent. */
export const sending = internalMutation({
  args: { order: v.id('brokerOrders'), busy: v.number(), units: v.number() },
  handler: async (ctx, { order, busy, units }): Promise<boolean> => {
    const o = await ctx.db.get(order), row = o && await ctx.db.get(o.broker)
    if (!o || !row || o.state !== 'ready' || o.sell || row.busy !== busy || row.status !== 'on' || row.resting || Date.now() - busy > LEASE - MIN || !await openTo(ctx, row.owner)) return false
    await ctx.db.patch(order, { state: 'sent', units, sentAt: Date.now(), tries: o.tries + 1 })
    return true
  },
})
/** What became of an order. */
export const became = internalMutation({
  args: { order: v.id('brokerOrders'), change: v.object(orderFields).partial(), again: v.optional(v.boolean()) },
  handler: async (ctx, { order, change, again }) => {
    const o = await ctx.db.get(order)
    if (!o || !(PENDING as readonly string[]).includes(o.state)) return
    // The broker said a clear no, for a reason that may pass: it can be tried again for an hour.
    if (again && o.state === 'sent' && !o.sell && Date.now() - o._creationTime < KEEP_TRYING) { await ctx.db.patch(order, { state: 'ready', why: change.why }); return }
    const state = change.state ?? o.state
    await ctx.db.patch(order, { ...change, ...(state === 'open' && o.sell ? { state: 'selling' as const } : {}), ...(['closed', 'missed', 'gone'].includes(state) ? { closed: Date.now(), profit: undefined } : {}) })
  },
})
/** The account's new keys at cTrader. The old ones stop working at once, so these are kept before anything else. */
export const keys = internalMutation({
  args: { id: v.id('brokers'), access: v.string(), refresh: v.string(), until: v.number() },
  handler: async (ctx, { id, ...k }) => { const row = await ctx.db.get(id); if (row?.live) await ctx.db.patch(id, k); return !!row?.live },
})
/** Moves a new connection along: a login page to show, or accounts to pick from. */
export const moved = internalMutation({
  args: { id: v.id('brokers'), from: v.string(), change: v.object(brokerFields).partial() },
  handler: async (ctx, { id, from, change }): Promise<boolean> => {
    const row = await ctx.db.get(id)
    if (!row?.live || row.status !== (from as Status)) return false
    await ctx.db.patch(id, { ...change, at: Date.now() })
    return true
  },
})
export const one = internalMutation({ args: { id: v.id('brokers') }, handler: async (ctx, { id }) => ctx.db.get(id) })
