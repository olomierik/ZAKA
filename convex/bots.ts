// Bots from outside: somebody's own program or AI trades one pretend wallet here and gets a public record next to luck.
// The wallet is an agent like any other (agents.ts): the same minute fills it at the same prices, costs and limits. Only the
// picking, and the word to sell, come from outside. A key reaches that one wallet and nothing else, and only its fingerprint
// is kept. lib/bots.ts has the words and the rules. No real money in here, and nobody can follow a bot with any.
import { v } from 'convex/values'
import { api, internal } from './_generated/api'
import type { Doc, Id } from './_generated/dataModel'
import { httpAction, internalMutation, internalQuery, mutation, query, type ActionCtx, type MutationCtx, type QueryCtx } from './_generated/server'
import { blank, dayOf, mayMake, openOf, roll, round, sumOf } from './agents'
import { alone, END_WORDS, hold, LIMITS, NETWORK_FEE, OWN, proof, refuse, sizeOf, SMALLEST, STARTS } from './lib/agents'
import { solPriceOf, snapsOf } from './lib/agentsFeed'
import { DEFAULTS } from './lib/agentsSettings'
import { ALL_CHECKS, ALL_READS, bearer, BOT_CHECKS, BOT_INFO, BOT_INSTRUCTIONS, BOT_MINUTE, BOT_ORDERS, BOT_TOOLS, minutesSince, PATHS, readBotWish, type BotTool } from './lib/bots'
import { BIGGEST, fingerprint, mayCall, tame, trust } from './lib/connector'
import type { Server } from './lib/mcp'
import { judge, VERDICTS, type Facts } from './lib/standard'
import { dexPairs, through } from './market'

const SITE = 'https://arcsense.site'
const MIN = 60_000, HOUR = 60 * MIN
/** New bots one person may make in a day. Trying again until one is lucky should at least take a while, and it shows. */
const A_DAY = 5
type Db = { db: QueryCtx['db'] | MutationCtx['db'] }

const keyOf = (ctx: Db, agent: Id<'agents'>) => ctx.db.query('botKeys').withIndex('by_agent', q => q.eq('agent', agent)).unique()
const known = (ctx: Db, hash: string) => ctx.db.query('botKeys').withIndex('by_hash', q => q.eq('hash', hash)).unique()
const luckOf = async (ctx: Db) => (await ctx.db.query('agents').withIndex('by_strategy', q => q.eq('settings.strategy', 'random')).first())

// ── What the minute's work tells a bot (called from agents.ts) ───────

/** An order that didn't fill, kept so the bot can see why. */
export async function skipped(ctx: MutationCtx, agent: Id<'agents'>, what: { at: number; mint: string; symbol: string; why: string }) {
  const k = await keyOf(ctx, agent)
  if (k) await ctx.db.patch(k._id, { skipped: [what, ...k.skipped].slice(0, 10) })
}
/** A finished trade, for the bot's record. */
export async function finished(ctx: MutationCtx, agent: Id<'agents'>, percent: number) {
  const k = await keyOf(ctx, agent)
  if (k) await ctx.db.patch(k._id, { percents: [...k.percents, percent].slice(-1_000) })
}
export async function forget(ctx: MutationCtx, agent: Id<'agents'>) {
  const k = await keyOf(ctx, agent)
  if (k) await ctx.db.delete(k._id)
}

/** How a bot has done: the six checks every strategy here faces, and what random buys made a trade since the bot began. */
export async function recordOf(ctx: Db, a: Doc<'agents'>) {
  const k = await keyOf(ctx, a._id), luck = await luckOf(ctx)
  if (!k) return null
  // Sense Luck started afresh since has only made trades the bot was here for.
  const p = proof(k.percents, a.createdAt, Date.now()), then = k.luckThen.agent === luck?._id ? k.luckThen : { trades: 0, sum: 0 }, trades = (luck?.trades ?? 0) - then.trades
  return {
    checks: p.checks, passed: p.passed, trades: p.marks.trades, percent: p.marks.percent, usedAt: k.usedAt, skipped: k.skipped, nth: a.nth ?? 1,
    luck: luck && trades > 0 ? { trades, percent: ((luck.sum ?? 0) - then.sum) / trades } : { trades: 0, percent: 0 },
  }
}

// ── Its owner ────────────────────────────────────────────────────────

const HASH = /^[0-9a-f]{64}$/
/** Makes a bot's wallet for a key the browser just made. Answers with what went wrong in words, or its id. */
export const create = mutation({
  args: { name: v.string(), face: v.number(), usd: v.union(...STARTS.map(n => v.literal(n))), hash: v.string() },
  handler: async (ctx, { name, face, usd, hash }): Promise<{ id?: string; problem?: string }> => {
    const user = await ctx.auth.getUserIdentity(), now = Date.now(), day = dayOf(now)
    if (!user) return { problem: 'Sign in to make a bot' }
    const owner = user.tokenIdentifier
    if (!HASH.test(hash) || (await known(ctx, hash))) return { problem: 'Try once more: that key was used before' }
    const may = await mayMake(ctx, owner, name)
    if ('problem' in may) return may
    const maker = await ctx.db.query('botMakers').withIndex('by_owner', q => q.eq('owner', owner)).unique(), today = maker?.day === day ? maker.today : 0
    if (today >= A_DAY) return { problem: `That’s ${A_DAY} new bots today, the most there can be. Try again tomorrow.` }
    const nth = (maker?.made ?? 0) + 1
    if (maker) await ctx.db.patch(maker._id, { made: nth, day, today: today + 1 })
    else await ctx.db.insert('botMakers', { owner, made: nth, day, today: 1 })
    const luck = await luckOf(ctx), sum = luck ? luck.sum ?? round(await sumOf(ctx, luck._id), 2) : 0
    if (luck && luck.sum === undefined) await ctx.db.patch(luck._id, { sum })
    const id = await ctx.db.insert('agents', { ...blank(owner, may.clean, Number.isFinite(face) ? Math.abs(Math.floor(face)) % 1000 : 0, DEFAULTS.own, false, usd / may.solUsd), nameKey: may.clean.toLowerCase(), nth, sum: 0 })
    await ctx.db.insert('botKeys', { owner, agent: id, hash, createdAt: now, minute: 0, calls: 0, hour: 0, orders: 0, checks: 0, skipped: [], percents: [], luckThen: { ...(luck ? { agent: luck._id } : {}), trades: luck?.trades ?? 0, sum } })
    return { id }
  },
})
/** A new key for a bot. The one before it stops working; the wallet and its record stay. */
export const newKey = mutation({
  args: { id: v.id('agents'), hash: v.string() },
  handler: async (ctx, { id, hash }): Promise<{ problem?: string }> => {
    const user = await ctx.auth.getUserIdentity(), k = await keyOf(ctx, id)
    if (!user || !k || k.owner !== user.tokenIdentifier) return { problem: 'That isn’t your bot' }
    if (!HASH.test(hash) || (await known(ctx, hash))) return { problem: 'Try once more: that key was used before' }
    await ctx.db.patch(k._id, { hash, createdAt: Date.now(), usedAt: undefined })
    return {}
  },
})

/** Every outside bot, best first, and Sense Luck to measure them by. */
export const board = query({
  args: {},
  handler: async ctx => {
    const bots = await ctx.db.query('agents').withIndex('by_strategy', q => q.eq('settings.strategy', 'own')).order('desc').take(50), luck = await luckOf(ctx)
    const row = (a: Doc<'agents'>) => ({ id: a._id, name: a.name, face: a.face, running: a.running, gain: a.gain ?? 0, trades: a.trades, won: a.won, each: a.trades && a.sum !== undefined ? a.sum / a.trades : null, nth: a.nth ?? 1, createdAt: a.createdAt })
    return { bots: bots.map(row), luck: luck ? row(luck) : null }
  },
})

// ── Letting a bot in ─────────────────────────────────────────────────

/** One more of something everyone shares this minute. False when it's used up. */
async function share(ctx: MutationCtx, key: string, most: number, now: number) {
  const l = await ctx.db.query('leases').withIndex('by_key', q => q.eq('key', key)).unique(), same = l && now - l.at < MIN
  if (same && l.count >= most) return false
  if (l) await ctx.db.patch(l._id, same ? { count: l.count + 1 } : { at: now, count: 1 })
  else await ctx.db.insert('leases', { key, at: now, count: 1 })
  return true
}
type No = { problem: string; status: number }
const no = (status: number, problem: string): No => ({ status, problem })
const GONE = no(401, `This key doesn’t open a bot’s wallet. Its owner can make a new one at ${SITE}/agents/bots`)

export const isBot = internalQuery({ args: { hash: v.string() }, handler: async (ctx, { hash }) => !!(await known(ctx, hash)) })

/** Counts what a bot asks for, and says no when it's too much. */
export const enter = internalMutation({
  args: { hash: v.string(), tool: v.string(), coin: v.string() },
  handler: async (ctx, { hash, tool, coin }): Promise<No | null> => {
    const k = await known(ctx, hash)
    if (!k) return GONE
    const now = Date.now(), minute = Math.floor(now / MIN), hour = Math.floor(now / HOUR), same = k.hour === hour
    const calls = k.minute === minute ? k.calls : 0, orders = same ? k.orders : 0, checks = same ? k.checks : 0
    if (calls >= BOT_MINUTE) return no(429, `Slow down: ${BOT_MINUTE} requests a minute at most`)
    const count = (more: { orders?: number; checks?: number } = {}) => ctx.db.patch(k._id, { usedAt: now, minute, calls: calls + 1, hour, orders, checks, ...more })
    if (tool === 'buy') {
      if (orders >= BOT_ORDERS) { await count(); return no(429, `That’s ${BOT_ORDERS} buys this hour, the most there can be`) }
      if (!(await share(ctx, 'bot-reads', ALL_READS, now))) { await count(); return no(429, 'Too many bots are asking for prices this minute. Try again in the next one') }
      await count({ orders: orders + 1 })
    } else if (tool === 'check_coin') {
      const had = await ctx.db.query('checks').withIndex('by_coin', q => q.eq('chain', 'solana').eq('address', coin)).unique()
      // Asking again for one that's on its way, or just done, costs nothing.
      if (had && now - (had.state === 'done' ? had.doneAt ?? 0 : had.at) < 2 * MIN) { await count(); return null }
      if (checks >= BOT_CHECKS) { await count(); return no(429, `That’s ${BOT_CHECKS} coin checks this hour, the most there can be`) }
      if (!(await share(ctx, 'bot-checks', ALL_CHECKS, now))) { await count(); return no(429, 'Too many bots are checking coins this minute. Try again in the next one') }
      await count({ checks: checks + 1 })
    } else await count()
    return null
  },
})

// ── What it can do ───────────────────────────────────────────────────

const one = (n: number, places = 2) => Math.round(n * 10 ** places) / 10 ** places
const STATES = { buying: 'ordered, not filled yet', open: 'holding', selling: 'being sold', closed: 'sold' } as const

/** A bot's wallet in words and numbers: for the bot itself, and for its owner's AI (connector.ts). */
export async function walletOf(ctx: Db, a: Doc<'agents'>) {
  const now = Date.now(), solUsd = (await ctx.db.query('agentCrew').first())?.solUsd ?? 0, usd = (sol: number) => one(sol * solUsd)
  const open = await openOf(ctx, a._id), r = await recordOf(ctx, a), trades = r?.trades ?? 0
  const last = (await ctx.db.query('agentTrades').withIndex('by_agent_at', q => q.eq('agent', a._id)).order('desc').take(20)).filter(t => t.state === 'closed').slice(0, 10)
  const block = a.running ? hold({ ...roll(a, dayOf(now)), open }, most(LIMITS.size[1]), '', now) : null
  return {
    note: 'Pretend money at real prices.', name: a.name, page: `${SITE}/agents/${a._id}`, state: a.running ? 'running' : `stopped: ${a.stopped ?? 'its owner stopped it'}`,
    worth_usd: usd(a.worth), to_spend_usd: usd(a.cash), started_with_usd: usd(a.start ?? a.worth), result_percent: one(((a.worth / (a.start ?? a.worth)) - 1) * 100),
    ...(block ? { cannot_buy_now: block } : {}),
    coins: open.map(t => ({ coin: t.mint, symbol: tame(t.symbol), state: STATES[t.state], put_in_usd: usd(t.sol), ...(t.up === undefined ? {} : { up_percent: one(t.up) }), minutes: minutesSince(t.openedAt ?? t.at, now) })),
    orders_that_did_not_fill: (r?.skipped ?? []).map(s => ({ coin: s.mint, symbol: tame(s.symbol), why: s.why, minutes_ago: minutesSince(s.at, now) })),
    last_trades: last.map(t => ({ coin: t.mint, symbol: tame(t.symbol), result_percent: t.percent ?? 0, why: t.ended ? `it ${END_WORDS[t.ended]}` : 'it ended', minutes_ago: minutesSince(t.closedAt ?? t.at, now) })),
    record: {
      finished_trades: trades, ...(trades ? { average_percent_a_trade: one(r!.percent) } : {}), ...(r?.luck.trades ? { buying_at_random_since_you_began: { trades: r.luck.trades, average_percent_a_trade: one(r.luck.percent) } } : {}),
      checks_passed: `${r?.checks.filter(c => c.ok).length ?? 0} of ${r?.checks.length ?? 6}`, how_far_to_trust_this: trust(trades),
    },
    limits: { most_in_one_trade_percent: LIMITS.size[1], coins_at_once: LIMITS.maxOpen[1], no_buying_after_losing_in_a_day_percent: LIMITS.dayLoss, stops_when_down_from_its_best_percent: LIMITS.drop, hours_a_coin_is_held_at_most: OWN.hold / 60 },
  }
}
/** The most a bot may do, whatever its record says. */
const most = (size: number) => ({ ...DEFAULTS.own, size, maxOpen: LIMITS.maxOpen[1] })

export const wallet = internalQuery({
  args: { hash: v.string() },
  handler: async (ctx, { hash }) => { const k = await known(ctx, hash), a = k && (await ctx.db.get(k.agent)); return a ? await walletOf(ctx, a) : null },
})
export const watched = internalQuery({ args: {}, handler: async ctx => (await ctx.db.query('agentMemory').first())?.coins ?? [] })

const FILLS = `It fills at the first price read at least ${OWN.soon / 1000} seconds from now, usually within two minutes. my_wallet shows it.`
/** Orders a coin whose price was just read. */
export const place = internalMutation({
  args: { hash: v.string(), percent: v.number(), solUsd: v.number(), coin: v.object({ mint: v.string(), symbol: v.string(), icon: v.optional(v.string()), price: v.number(), liquidity: v.number(), marketCap: v.number() }) },
  handler: async (ctx, { hash, percent, solUsd, coin }): Promise<No | { said: object }> => {
    const k = await known(ctx, hash), a = k && (await ctx.db.get(k.agent)), now = Date.now()
    if (!a) return GONE
    if (!a.running) return no(409, `This bot is stopped: ${a.stopped ?? 'its owner stopped it'}`)
    const purse = { ...roll(a, dayOf(now)), open: await openOf(ctx, a._id) }, settings = most(percent), veto = hold(purse, settings, coin.mint, now)
    if (veto) return no(409, `Not bought: ${veto}`)
    const sol = sizeOf(purse, settings, coin.liquidity, solUsd)
    if (sol < SMALLEST) return no(409, `Not bought: that would be under ${SMALLEST} SOL, too small to trade`)
    await ctx.db.patch(a._id, { cash: round(a.cash - sol - NETWORK_FEE) })
    await ctx.db.insert('agentTrades', {
      agent: a._id, mint: coin.mint, symbol: coin.symbol, ...(coin.icon ? { icon: coin.icon } : {}), strategy: 'own', score: 0, why: 'Its own pick', state: 'buying', at: now, askedAt: now, seenAt: now,
      signalPrice: coin.price, sol, units: 0, paid: 0, best: coin.price, price: coin.price, liquidity: coin.liquidity, marketCap: coin.marketCap,
    })
    return { said: { note: `Ordered. ${FILLS} It won’t fill if the price moves more than a few percent before that.`, coin: coin.mint, symbol: tame(coin.symbol), putting_in_usd: one(sol * solUsd), price_now_usd: Number((coin.price * solUsd).toPrecision(5)) } }
  },
})
export const drop = internalMutation({
  args: { hash: v.string(), mint: v.string() },
  handler: async (ctx, { hash, mint }): Promise<No | { said: object }> => {
    const k = await known(ctx, hash), a = k && (await ctx.db.get(k.agent)), now = Date.now()
    if (!a) return GONE
    const t = (await openOf(ctx, a._id)).find(t => t.mint === mint)
    if (!t) return no(409, 'You don’t hold that coin')
    if (t.state === 'buying') return no(409, 'That order hasn’t filled yet. Sell it once it has')
    // A stopped bot may always sell what it holds.
    if (t.state === 'open') await ctx.db.patch(t._id, { state: 'selling', ended: 'asked', askedAt: now })
    return { said: { note: t.state === 'open' ? `Selling. ${FILLS}` : 'It’s already being sold.', coin: mint, symbol: tame(t.symbol), ...(t.up === undefined ? {} : { up_percent_now: one(t.up) }) } }
  },
})

/** Runs one of the bot's tools. Null never comes back: every answer is a result, or a no in words with its status. */
async function act(ctx: ActionCtx, hash: string, tool: BotTool, args: Record<string, unknown>): Promise<No | { said: object }> {
  const wish = readBotWish(tool, args)
  if ('problem' in wish) return no(400, wish.problem)
  const stop: No | null = await ctx.runMutation(internal.bots.enter, { hash, tool, coin: wish.coin })
  if (stop) return stop
  if (tool === 'my_wallet') { const w: object | null = await ctx.runQuery(internal.bots.wallet, { hash }); return w ? { said: w } : GONE }
  if (tool === 'sell') return await ctx.runMutation(internal.bots.drop, { hash, mint: wish.coin })
  if (tool === 'see_coins') return { said: await coins(ctx) }
  if (tool === 'check_coin') return await check(ctx, wish.coin)
  const pairs = await dexPairs([wish.coin]), solUsd = solPriceOf(pairs), s = snapsOf(pairs, Date.now()).get(wish.coin)
  if (!s || !solUsd) return no(409, 'Not bought: there’s no price for it right now. Only pump.fun coins that have moved to PumpSwap, traded against SOL, can be bought')
  const why = refuse(s)
  if (why) return no(409, `Not bought: ${why}. Every agent here is kept from coins like that`)
  return await ctx.runMutation(internal.bots.place, { hash, percent: wish.percent, solUsd, coin: { mint: s.mint, symbol: s.symbol, ...(s.icon ? { icon: s.icon } : {}), price: s.price / solUsd, liquidity: s.liquidity, marketCap: s.marketCap } })
}

const coins = (ctx: ActionCtx): Promise<object> => through(ctx, 'bot-coins', 45_000, async () => {
  const now = Date.now(), pairs = await dexPairs(await ctx.runQuery(internal.bots.watched, {}))
  const good = [...snapsOf(pairs, now).values()].filter(s => !refuse(s)).sort((a, b) => b.vol5 - a.vol5).slice(0, 60)
  if (!good.length) throw new Error('No prices right now')
  return {
    note: 'Busiest first. Prices can trail the market by half a minute. Passing the safety rules doesn’t make a coin safe.', read_at: new Date(now).toISOString(), sol_usd: one(solPriceOf(pairs)),
    coins: good.map(s => ({ coin: s.mint, symbol: tame(s.symbol), price_usd: Number(s.price.toPrecision(5)), change_5m_percent: one(s.m5, 1), change_1h_percent: one(s.h1, 1), traded_5m_usd: Math.round(s.vol5), traded_1h_usd: Math.round(s.vol60), pool_usd: Math.round(s.liquidity), market_cap_usd: Math.round(s.marketCap), age_minutes: Math.round(s.age), buys_5m: s.buys5 ?? 0, sells_5m: s.sells5 ?? 0 })),
  }
})

/** The coin check, waited for as long as a web request may take. */
async function check(ctx: ActionCtx, coin: string): Promise<No | { said: object }> {
  const at = { chain: 'solana', address: coin }, started: 'ok' | 'busy' | 'bad' = await ctx.runMutation(api.check.start, at)
  if (started === 'bad') return no(400, '“coin” must be a coin’s Solana address')
  if (started === 'busy') return no(429, 'Lots of coins are being checked right now. Try again in a minute')
  for (const until = Date.now() + 18_000; Date.now() < until;) {
    const r: { state: string; doneAt?: number | null; facts?: Facts | null } | null = await ctx.runQuery(api.check.report, at)
    if (r?.state === 'done' && r.facts) {
      // Names are strangers' words, and this may be read by an AI.
      const f = r.facts, j = judge({ ...f, name: tame(f.name), symbol: tame(f.symbol), ...(f.copy ? { copy: { ...f.copy, name: tame(f.copy.name), symbol: tame(f.copy.symbol) } } : {}) }), say = (state: string) => j.checks.filter(c => c.state === state).map(c => c.text)
      return { said: { note: 'A check can miss things. No result means a coin is safe.', coin, result: VERDICTS[j.verdict], broken: say('bad'), warnings: say('warn'), not_known: say('unknown'), met: j.ok, minutes_ago: minutesSince(r.doneAt ?? Date.now(), Date.now()), page: `${SITE}/check/solana/${coin}` } }
    }
    if (r?.state === 'failed') return no(502, 'The check didn’t work this time. Try again in a minute')
    await new Promise(r => setTimeout(r, 1_500))
  }
  return { said: { note: 'Still checking. Ask again in 10 seconds: that doesn’t count as another check.', coin } }
}

// ── The door ─────────────────────────────────────────────────────────

const WRONG = 'That didn’t work on our side. Look at my_wallet before you try again.'

/** The bot's tools, for AI apps that speak the connector's language (connector.ts). */
export const botServer = (ctx: ActionCtx, hash: string): Server => ({
  info: BOT_INFO, instructions: BOT_INSTRUCTIONS, tools: BOT_TOOLS,
  call: async (tool, args) => {
    try { const r = await act(ctx, hash, tool as BotTool, args); return 'said' in r ? { text: JSON.stringify(r.said, null, 1) } : { text: r.problem, failed: true } }
    catch (e) { console.error('bot:', tool, e); return { text: WRONG, failed: true } }
  },
})

/** The same as plain web addresses, for programs: arcsense.site/bot/wallet, coins, check, buy and sell. */
export const door = httpAction(async (ctx, request) => {
  const out = (status: number, body: object, more: Record<string, string> = {}) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store', 'Referrer-Policy': 'no-referrer', ...more } })
  const sorry = ({ status, problem }: No, more?: Record<string, string>) => out(status, { ok: false, problem }, more)
  if (!mayCall(request.headers.get('origin'))) return sorry(no(403, 'Call this from your own program, not from a web page: your key would show there'))
  const name = new URL(request.url).pathname.replace(/^\/bot\//, ''), path = Object.keys(PATHS).includes(name) ? PATHS[name] : null
  if (!path) return sorry(no(404, `There’s nothing here. See ${SITE}/agents/bots`))
  if (request.method !== 'POST' && !(path.asks && request.method === 'GET')) return sorry(no(405, `Use ${path.asks ? 'GET' : 'POST'} for this`), { Allow: path.asks ? 'GET, POST' : 'POST' })
  const secret = bearer(request.headers.get('authorization'))
  if (!secret) return sorry(no(401, 'Send your bot’s key as a header: “Authorization: Bearer your-key”'), { 'WWW-Authenticate': 'Bearer' })
  const hash = await fingerprint(secret)
  let args: unknown = {}
  if (request.method === 'POST') {
    const raw = Number(request.headers.get('content-length') ?? 0) > BIGGEST ? null : await request.text()
    if (raw === null || raw.length > BIGGEST) return sorry(no(413, 'That message is too long'))
    try { args = raw.trim() ? JSON.parse(raw) : {} } catch { return sorry(no(400, 'That isn’t JSON')) }
    if (typeof args !== 'object' || args === null || Array.isArray(args)) return sorry(no(400, 'Send one JSON object'))
  }
  try {
    const r = await act(ctx, hash, path.tool, args as Record<string, unknown>)
    return 'said' in r ? out(200, { ok: true, ...r.said }) : sorry(r)
  } catch (e) { console.error('bot:', path.tool, e); return sorry(no(500, WRONG)) }
})
