// The five agents, at work once a minute (convex/crons.ts), and the pretend wallets they trade: ArcSense's own and the
// ones people make. Scout finds coins, Guard refuses the dangerous ones, Analyst scores what's left, Risk Manager sizes
// or vetoes, Trader buys and sells. The rules are in lib/agents.ts. No real money moves in here: live.ts follows these
// trades with it, for people who chose to.
import { v } from 'convex/values'
import { internal } from './_generated/api'
import type { Doc, Id } from './_generated/dataModel'
import { internalAction, internalMutation, internalQuery, mutation, query, type MutationCtx, type QueryCtx } from './_generated/server'
import {
  buyPrice, costOf, DRIFT, END_WORDS, FAIR, FEW, funnel, hold, LATE, learn, LIMITS, longestLoss, marks, NETWORK_FEE, NO_LUCK, NO_OWN, OWN, PER_PERSON, proof, refuse, replay, safeSettings, score, sellPrice, settle, shouldEnd, sizeOf, SMALLEST, STARTS, strange, streakIn, upOf,
  STRATEGIES, STRATEGY_NAMES, type Plan, type Safety, type Settings, type Snap,
} from './lib/agents'
import type { Facts } from './lib/standard'
import { dayLines, decision, moodOf, tally, wentWrong, type Done } from './lib/agentsReport'
import { DEFAULTS, RECORD } from './lib/agentsSettings'
import { finished, forget, recordOf, skipped } from './bots'
import { cleanName, pathOf, seenPath, short, snapsOf, solPriceOf, together, type Seen } from './lib/agentsFeed'
import { letGo } from './copies'
import { letLiveGo } from './live'
import { jupiter } from './launches'
import { isAddress } from './lib/market'
import { dexPairs, getGecko } from './market'
import { agentFit, agentMood, agentSettings, signalFields } from './schema'

/** SOL that agents made before there was a choice began with. */
const OLD_START = 10
const gainOf = (a: { worth: number; start?: number }) => (a.worth / (a.start ?? OLD_START) - 1) * 100
const HOUSE = 'house'
/** Agents that may run at once altogether, so a minute's work always fits in a minute. */
const RUNNING = 100
/** Every trade there could be at once: no open one is ever left unwatched. */
const MOST_OPEN = RUNNING * LIMITS.maxOpen[1] + 100
const MIN = 60_000
/** A coin nobody can price for this long is counted as worth nothing. */
const LOST = 30 * MIN
/** Minutes of a signal's path: the longest hold, and the buy and the sale. */
const PATH = LIMITS.hold[1] + 3
export const dayOf = (at: number) => new Date(at).toISOString().slice(0, 10)
export const round = (n: number, places = 6) => Math.round(n * 10 ** places) / 10 ** places

// ── A minute's work ──────────────────────────────────────────────────

/** Takes the minute, unless the last one is still running or the agents are switched off (setting `agents` = `off`). */
export const begin = internalMutation({
  args: {},
  handler: async ctx => {
    if ((await ctx.db.query('settings').withIndex('by_key', q => q.eq('key', 'agents')).unique())?.value === 'off') return null
    const now = Date.now()
    const lease = await ctx.db.query('leases').withIndex('by_key', q => q.eq('key', 'agents')).unique()
    if (lease && now - lease.at < 45_000) return null
    if (lease) await ctx.db.patch(lease._id, { at: now, count: lease.count + 1 })
    else await ctx.db.insert('leases', { key: 'agents', at: now, count: 0 })
    const live = await unfinished(ctx)
    const memory = await ctx.db.query('agentMemory').first()
    return { held: [...new Set(live.map(t => t.mint))], follow: (memory?.follow ?? []).filter(f => f.until > now).map(f => f.mint), coins: memory?.coins ?? [], seen: memory?.seen ?? [] }
  },
})

/** Switches the minute's work off and on again: `npx convex run agents:power '{"on":false}'`. */
export const power = internalMutation({
  args: { on: v.boolean() },
  handler: async (ctx, { on }) => {
    const d = await ctx.db.query('settings').withIndex('by_key', q => q.eq('key', 'agents')).unique(), value = on ? 'on' : 'off'
    if (d) await ctx.db.patch(d._id, { value })
    else await ctx.db.insert('settings', { key: 'agents', value })
    return value
  },
})

const unfinished = async (ctx: MutationCtx) => (await Promise.all((['buying', 'open', 'selling'] as const).map(s => ctx.db.query('agentTrades').withIndex('by_state', q => q.eq('state', s)).take(MOST_OPEN)))).flat()

export const run = internalAction({
  args: {},
  handler: async ctx => {
    const start: { held: string[]; follow: string[]; coins: string[]; seen: Seen[] } | null = await ctx.runMutation(internal.agents.begin, {})
    if (!start) return
    // Scout: the busiest graduated pump.fun coins right now. When Jupiter is busy, the last list again.
    const lists = await Promise.allSettled([jupiter('/toptrending/5m?limit=100'), jupiter('/toptraded/1h?limit=100'), jupiter('/toptraded/24h?limit=100')])
    type Listed = { id?: string; launchpad?: string; graduatedAt?: string }
    const found = lists.flatMap(l => (l.status === 'fulfilled' && Array.isArray(l.value) ? (l.value as Listed[]) : [])).filter(t => t.launchpad === 'pump.fun' && t.graduatedAt && t.id && isAddress(t.id)).map(t => t.id!)
    const coins = [...new Set(found.length ? found : start.coins)].slice(0, 150)
    if (!found.length) console.warn('agents: no new list this minute')
    const pairs = await dexPairs([...new Set([...start.held, ...start.follow, ...coins])])
    const solUsd = solPriceOf(pairs)
    if (!solUsd) { console.warn('agents: no prices this minute'); return }
    const now = Date.now()
    const snaps = snapsOf(pairs, now)
    const book: Record<string, Safety> = await ctx.runQuery(internal.agents.safetyBook, { mints: [...snaps.keys()] })
    for (const s of snaps.values()) if (book[s.mint]) s.safety = book[s.mint]
    // Guard, then Analyst.
    const before = new Map(start.seen.map(s => [s.mint, s.why]))
    const seen: Seen[] = [], blocked: (Seen & { symbol: string; icon?: string })[] = [], signals: (Snap & { pair: string; strategy: Settings['strategy']; score: number; why: string })[] = []
    type Coin = Parameters<typeof refuse>[0] & { pair: string }
    const passed: Coin[] = [], best = new Map<Plan, { mint: string; symbol: string; score: number }>()
    let refused = 0
    for (const s of snaps.values()) {
      const why = refuse(s)
      if (why) {
        refused++
        seen.push({ mint: s.mint, why })
        if (before.get(s.mint) !== why) blocked.push({ mint: s.mint, why, symbol: s.symbol, ...(s.icon ? { icon: s.icon } : {}) })
        continue
      }
      passed.push(s)
      for (const strategy of STRATEGIES) {
        const r = score(strategy, s)
        if (r && r.score > (best.get(strategy)?.score ?? -1)) best.set(strategy, { mint: s.mint, symbol: s.symbol, score: r.score })
        if (r && r.score >= LIMITS.minScore[0]) signals.push({ ...s, strategy, score: r.score, why: r.why })
      }
    }
    const sent = ({ m5, h1, vol5: _v5, vol60, age, buys5: _b, sells5: _s, ...s }: (typeof signals)[number]) => ({
      ...s, price: s.price / solUsd, facts: { m5: round(m5, 1), h1: round(h1, 1), turn: round(vol60 / s.liquidity, 3), cap: Math.round(s.marketCap), pool: Math.round(s.liquidity), age: Math.round(age) },
    })
    const mood = moodOf(passed)
    await ctx.runMutation(internal.agents.tick, {
      readAt: now, ...(mood ? { mood } : {}), solUsd, watching: snaps.size, refused, coins, seen,
      held: start.held.flatMap(mint => { const s = snaps.get(mint); return s ? [{ mint, price: s.price / solUsd, liquidity: s.liquidity, marketCap: s.marketCap }] : [] }),
      prices: Object.fromEntries(start.follow.flatMap(mint => { const s = snaps.get(mint); return s && s.price > 0 ? [[short(mint), Number((s.price / solUsd).toPrecision(6))]] : [] })),
      newlyRefused: blocked.length, blocked: blocked.slice(0, 4),
      signals: signals.sort((a, b) => b.score - a.score).slice(0, 16).map(sent),
      // Coins drawn blind from everything Guard let through, for pure luck.
      draw: shuffled(passed).slice(0, 12).map(s => sent({ ...s, strategy: 'random', score: 0, why: 'picked at random' })),
      fits: STRATEGIES.map(strategy => ({ strategy, steps: funnel(strategy, passed), ...(best.has(strategy) ? { best: best.get(strategy)! } : {}) })),
    })
  },
})

function shuffled<T>(list: T[]): T[] {
  const out = [...list]
  for (let i = out.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [out[i], out[j]] = [out[j], out[i]] }
  return out
}

type Who = Doc<'agentLog'>['who']
const said = (ctx: MutationCtx, at: number, who: Who, text: string, more: Partial<Pick<Doc<'agentLog'>, 'mint' | 'symbol' | 'icon' | 'tone' | 'agent'>> = {}) =>
  ctx.db.insert('agentLog', { at, who, text, ...more })
/** The same, for what's done with ArcSense's own wallets. People's agents have their own pages; in here they'd drown the crew. */
const saidFor = async (agent: Doc<'agents'>, ...a: Parameters<typeof said>) => { if (agent.owner === HOUSE) await said(...a) }

const NOTHING = { looks: 0, refused: 0, signals: 0, vetoes: 0, buys: 0, sells: 0 }

export const tick = internalMutation({
  args: {
    /** When these prices were read. */
    readAt: v.optional(v.number()), mood: v.optional(agentMood),
    solUsd: v.number(), watching: v.number(), refused: v.number(), newlyRefused: v.number(), coins: v.array(v.string()), seen: v.array(v.object({ mint: v.string(), why: v.string() })),
    prices: v.record(v.string(), v.number()),
    held: v.array(v.object({ mint: v.string(), price: v.number(), liquidity: v.number(), marketCap: v.number() })),
    blocked: v.array(v.object({ mint: v.string(), why: v.string(), symbol: v.string(), icon: v.optional(v.string()) })),
    signals: v.array(v.object(signalFields)), draw: v.array(v.object(signalFields)),
    fits: v.array(v.object({ strategy: agentFit.fields.strategy, steps: v.array(v.number()), best: v.optional(v.object({ mint: v.string(), symbol: v.string(), score: v.number() })) })),
  },
  handler: async (ctx, a) => {
    const now = Date.now(), day = dayOf(now)
    const crew = await ctx.db.query('agentCrew').first()
    // A slow minute that finishes after a newer one would trade at old prices, so it's left out.
    if (a.readAt !== undefined && (now - a.readAt > 90_000 || (crew && a.readAt < crew.at - 5_000))) { console.warn('agents: a minute came too late and was left out'); return }
    // How long nobody looked, beyond a missed minute. A coin isn't unpriced for that long just because the crew was away.
    const away = crew ? Math.max(0, now - crew.at - 2 * MIN) : 0
    const today = crew?.day === day ? { ...crew.today } : { ...NOTHING }
    let fees = crew?.fees ?? 0
    const agents = new Map<Id<'agents'>, Doc<'agents'>>()
    const get = async (id: Id<'agents'>) => { let d = agents.get(id) ?? null; if (!d) { d = await ctx.db.get(id); if (d) agents.set(id, roll(d, day)) } return d ? agents.get(id)! : null }

    today.looks++
    today.refused += a.newlyRefused
    for (const b of a.blocked) await said(ctx, now, 'guard', `Refused: ${b.why}`, { mint: b.mint, symbol: b.symbol, icon: b.icon })

    // Trader first settles what was decided a minute ago, then looks at what's open.
    const prices = new Map(a.held.map(h => [h.mint, h]))
    const live = await unfinished(ctx)
    const worth = new Map<Id<'agents'>, number>(), closed = new Set<Id<'agents'>>()
    for (const t of live) {
      const agent = await get(t.agent)
      if (!agent) { await ctx.db.delete(t._id); continue }
      const coin = prices.get(t.mint)
      const seenAt = t.seenAt + (coin ? 0 : away), lost = !coin && now - seenAt > LOST
      if (seenAt !== t.seenAt) await ctx.db.patch(t._id, { seenAt })
      const price = coin?.price ?? (lost ? 0 : t.price), cost = costOf(t.sol, a.solUsd, coin?.liquidity ?? t.liquidity, coin?.marketCap ?? t.marketCap)
      const about = { mint: t.mint, symbol: t.symbol, icon: t.icon, agent: agent.name }
      // A bot's order waits for a price read well after it, so nobody can trade at one they already know is old.
      const early = t.askedAt !== undefined && (a.readAt ?? now) < t.askedAt + OWN.soon
      if (t.state === 'buying') {
        if (early) continue
        const moved = (price / t.signalPrice - 1) * 100, late = now - t.at > LATE * MIN
        if (coin && !late && Math.abs(moved) <= DRIFT) {
          const paid = buyPrice(price, cost)
          await ctx.db.patch(t._id, { state: 'open', askedAt: undefined, paid, units: t.sol / paid, best: price, price, seenAt: now, openedAt: now, poolThen: coin.liquidity, liquidity: coin.liquidity, marketCap: coin.marketCap })
          worth.set(agent._id, (worth.get(agent._id) ?? 0) + (t.sol / paid) * sellPrice(price, cost))
          today.buys++
          if (agent.copiers) await ctx.scheduler.runAfter(0, internal.copies.opened, { trade: t._id, price, liquidity: coin.liquidity, marketCap: coin.marketCap, solUsd: a.solUsd })
          if (agent.lives) await ctx.scheduler.runAfter(0, internal.live.opened, { trade: t._id, price, liquidity: coin.liquidity, solUsd: a.solUsd })
          await saidFor(agent, ctx, now, 'trader', `Bought for ${t.sol.toFixed(3)} SOL`, about)
        } else {
          agent.cash += t.sol + NETWORK_FEE
          await ctx.db.delete(t._id)
          if (agent.settings.strategy === 'own') await skipped(ctx, agent._id, { at: now, mint: t.mint, symbol: t.symbol, why: !coin ? 'no price for it' : late ? 'prices came too late' : `the price moved ${moved.toFixed(0)}% first` })
          await saidFor(agent, ctx, now, 'trader', !coin ? 'Didn’t buy: no price' : late ? 'Didn’t buy: the signal was too old by then' : `Didn’t buy: the price moved ${moved.toFixed(0)}% first`, about)
        }
        continue
      }
      // No price this minute: nothing is sold at an old one. It waits, up to LOST.
      if (!coin && !lost) { worth.set(agent._id, (worth.get(agent._id) ?? 0) + t.units * sellPrice(price, cost)); continue }
      // Nor at one that looks wrong: it's looked at once more first.
      if (coin && !t.odd && strange(t, coin)) {
        await ctx.db.patch(t._id, { odd: true, seenAt: now })
        worth.set(agent._id, (worth.get(agent._id) ?? 0) + t.units * sellPrice(t.price, cost))
        continue
      }
      if (t.odd) await ctx.db.patch(t._id, { odd: undefined })
      if ((t.state === 'selling' && !early) || lost) {
        const { got, fee, kept, won } = settle(t.sol, t.units, price, cost), ended = lost ? 'pool' : t.ended ?? 'time'
        // Someone may have stopped copying since the buy, so this doesn't look at who copies now.
        if (ended !== 'asked') await ctx.scheduler.runAfter(0, internal.copies.closed, { trade: t._id, ended, price, liquidity: coin?.liquidity ?? t.liquidity, marketCap: coin?.marketCap ?? t.marketCap, solUsd: a.solUsd })
        await ctx.db.patch(t._id, { state: 'closed', ended, price, got: round(got), fee: round(fee), profit: round(kept), percent: round((kept / t.sol) * 100, 2), closedAt: now, best: Math.max(t.best, price) })
        agent.cash += got - fee
        agent.trades++
        const made = round((kept / t.sol) * 100, 2), own = agent.settings.strategy === 'own'
        // Added up for bots and for the luck they're measured by. Luck from before this was kept is added up once.
        if (own || agent.settings.strategy === 'random') agent.sum = round(agent.sum === undefined ? await sumOf(ctx, agent._id) : agent.sum + made, 2)
        if (own) await finished(ctx, agent._id, made)
        agent.profit += kept
        agent.fees += fee
        fees += fee
        if (won) { agent.won++; agent.losses = 0 } else { agent.losses++; agent.lastLossAt = now }
        agent.worst = Math.max(agent.worst ?? (await worstOf(ctx, agent._id)), agent.losses)
        agent.recent = [...agent.recent.filter(r => r.mint !== t.mint && now - r.at < LIMITS.again * MIN), { mint: t.mint, at: now }].slice(-30)
        closed.add(agent._id)
        today.sells++
        await saidFor(agent, ctx, now, 'trader', `Sold, ${kept >= 0 ? 'made' : 'lost'} ${Math.abs(kept).toFixed(4)} SOL: it ${END_WORDS[ended]}`, { ...about, tone: kept >= 0 ? 'up' : 'down' })
        continue
      }
      const best = Math.max(t.best, price), up = upOf(t.sol, t.units, price, cost), high = Math.max(t.high ?? up, up)
      const held = (now - (t.openedAt ?? t.at)) / MIN
      // A sale the bot asked for is still waiting its minute. Until it asks, nothing but time sells for it.
      const end = !coin || t.state !== 'open' ? null : agent.settings.strategy === 'own' ? (held >= OWN.hold ? 'time' as const : null) : shouldEnd(agent.settings, up, high, held, { then: t.poolThen ?? coin.liquidity, now: coin.liquidity })
      await ctx.db.patch(t._id, { best, price, up: round(up, 2), high: round(high, 2), ...(coin ? { seenAt: now, liquidity: coin.liquidity, marketCap: coin.marketCap } : {}), ...(end ? { state: 'selling' as const, ended: end } : {}) })
      worth.set(agent._id, (worth.get(agent._id) ?? 0) + t.units * sellPrice(price, cost))
      // Real money sells now, rather than a minute later like the pretend trade.
      if (end && agent.lives) await ctx.scheduler.runAfter(0, internal.live.ending, { trade: t._id })
    }

    // Analyst's new signals, then Risk Manager's say for each agent that follows the strategy.
    const orders = new Map<Id<'agents'>, { mint: string }[]>()
    const follow = new Map<string, number>()
    if (a.signals.length) {
      for (const t of await unfinished(ctx)) orders.set(t.agent, [...(orders.get(t.agent) ?? []), { mint: t.mint }])
      const running = await ctx.db.query('agents').withIndex('by_running', q => q.eq('running', true)).take(RUNNING)
      const ours = new Map((await ctx.db.query('agents').withIndex('by_owner', q => q.eq('owner', HOUSE)).collect()).map(h => [h.settings.strategy, h.settings]))
      type Signal = (typeof a.signals)[number]
      const fresh = async (s: Signal) => { const last = await ctx.db.query('agentCalls').withIndex('by_mint_strategy_at', q => q.eq('mint', s.mint).eq('strategy', s.strategy)).order('desc').first(); return !last || now - last.at >= 30 * MIN }
      const keep = ({ liquidity, marketCap, icon: _i, ...rest }: Signal, rules?: Settings) => {
        follow.set(rest.mint, now + (PATH + 2) * MIN)
        return ctx.db.insert('agentCalls', { ...rest, ...(a.mood ? { mood: a.mood } : {}), cost: round(costOf(2 / a.solUsd, a.solUsd, liquidity, marketCap), 3), ...(rules ? { rules } : {}), at: now, done: false })
      }
      const offer = async (s: Signal) => {
        const { liquidity, marketCap, icon } = s
        for (const doc of running) {
          if (doc.settings.strategy !== s.strategy || (s.strategy !== 'random' && s.score < doc.settings.minScore)) continue
          const agent = (await get(doc._id))!
          const open = orders.get(agent._id) ?? []
          const about = { mint: s.mint, symbol: s.symbol, icon, agent: agent.name }
          const veto = hold({ ...agent, open }, agent.settings, s.mint, now)
          const sol = veto ? 0 : sizeOf({ ...agent, open }, agent.settings, liquidity, a.solUsd)
          if (veto || sol < SMALLEST) {
            today.vetoes++
            agent.no = tally(agent.no ?? [], veto ?? 'too little SOL to spend')
            await saidFor(agent, ctx, now, 'risk', `Said no: ${veto ?? 'too little SOL to spend'}`, about)
            continue
          }
          agent.cash -= sol + NETWORK_FEE
          await ctx.db.insert('agentTrades', {
            agent: agent._id, mint: s.mint, symbol: s.symbol, ...(icon ? { icon } : {}), strategy: s.strategy, score: s.score, why: s.why, state: 'buying', at: now, seenAt: now,
            signalPrice: s.price, sol, units: 0, paid: 0, best: s.price, price: s.price, liquidity, marketCap,
          })
          orders.set(agent._id, [...open, { mint: s.mint }])
          await saidFor(agent, ctx, now, 'risk', `Allowed ${sol.toFixed(3)} SOL, ${((sol / agent.worth) * 100).toFixed(1)}% of the wallet`, about)
        }
      }
      const draw = [...a.draw]
      for (const s of a.signals) {
        if (!(await fresh(s))) continue
        const rules = ours.get(s.strategy) ?? DEFAULTS[s.strategy], counts = s.score >= rules.minScore
        await keep(s, counts ? rules : undefined)
        today.signals++
        await said(ctx, now, 'analyst', `${STRATEGY_NAMES[s.strategy]} ${s.score}/100: ${s.why}`, { mint: s.mint, symbol: s.symbol, icon: s.icon })
        await offer(s)
        // Each signal that counts is matched with a random coin at the same minute: remembered under the same rules, and offered to pure luck.
        while (counts && draw.length) {
          const pick = draw.shift()!
          if (pick.mint === s.mint || !(await fresh(pick))) continue
          await keep(pick, rules)
          await offer(pick)
          break
        }
      }
    }

    // Each agent's wallet, counted again.
    const waiting = new Map<Id<'agents'>, number>()
    for (const t of await ctx.db.query('agentTrades').withIndex('by_state', q => q.eq('state', 'buying')).take(MOST_OPEN)) waiting.set(t.agent, (waiting.get(t.agent) ?? 0) + t.sol + NETWORK_FEE)
    for (const agent of agents.values()) {
      agent.worth = agent.cash + (worth.get(agent._id) ?? 0) + (waiting.get(agent._id) ?? 0)
      agent.peak = Math.max(agent.peak, agent.worth)
      if (agent.running && agent.worth <= agent.peak * (1 - LIMITS.drop / 100)) {
        agent.running = false
        agent.stopped = `Down ${LIMITS.drop}% from its best, so it stopped itself`
        await saidFor(agent, ctx, now, 'risk', `Stopped ${agent.name}: down ${LIMITS.drop}% from its best`, { agent: agent.name, tone: 'down' })
      }
      const { _id, _creationTime, ...doc } = agent
      await ctx.db.replace(_id, { ...doc, cash: round(agent.cash), worth: round(agent.worth), peak: round(agent.peak), profit: round(agent.profit), fees: round(agent.fees), gain: round(gainOf(agent), 3) })
      await mark(ctx, _id, now, round(agent.worth), closed.has(_id))
    }

    const memory = await ctx.db.query('agentMemory').first()
    const kept = { coins: a.coins, seen: a.seen, follow: [...(memory?.follow ?? []).filter(f => f.until > now && !follow.has(f.mint)), ...[...follow].map(([mint, until]) => ({ mint, until }))].slice(-300) }
    if (memory) await ctx.db.replace(memory._id, kept)
    else await ctx.db.insert('agentMemory', kept)
    if (memory?.follow?.length) await ctx.db.insert('agentPrices', { at: now, prices: a.prices })
    const next = { at: now, day, solUsd: a.solUsd, watching: a.watching, refusedNow: a.refused, today, fees: round(fees), since: crew?.since ?? now, ...(a.mood ? { mood: a.mood } : {}),
      fits: a.fits.map(({ best, ...f }) => { const last = best ? { ...best, at: now } : crew?.fits?.find(c => c.strategy === f.strategy)?.last; return { ...f, ...(best ? { best: best.score } : {}), ...(last ? { last } : {}) } }) }
    if (crew) await ctx.db.replace(crew._id, next)
    else await ctx.db.insert('agentCrew', next)
  },
})

export const roll = (d: Doc<'agents'>, day: string): Doc<'agents'> => (d.day === day ? { ...d } : { ...d, day, dayStart: d.worth, no: [], before: { day: d.day, percent: round((d.worth / d.dayStart - 1) * 100, 2), no: (d.no ?? []).reduce((a, b) => a + b.n, 0) } })

/** A point on the agent's line: one an hour, and one when a trade closes. */
async function mark(ctx: MutationCtx, agent: Id<'agents'>, at: number, worth: number, now: boolean) {
  const doc = await ctx.db.query('agentCurves').withIndex('by_agent', q => q.eq('agent', agent)).unique()
  if (!doc) { await ctx.db.insert('agentCurves', { agent, points: [{ at, worth }] }); return }
  const last = doc.points[doc.points.length - 1]
  if (last && !now && at - last.at < 60 * MIN) return
  const points = [...doc.points, { at, worth }]
  // Past 300, every second one of the older half goes.
  await ctx.db.patch(doc._id, { points: points.length > 300 ? points.filter((_, i) => i > 150 || i % 2 === 0) : points })
}

// ── Learning ─────────────────────────────────────────────────────────

/** Every half hour: how the signals turned out, from the prices the crew itself saw. Then the prices nobody needs any more go. */
export const readSeen = internalMutation({
  args: {},
  handler: async ctx => {
    const now = Date.now()
    const due = await ctx.db.query('agentCalls').withIndex('by_done_at', q => q.eq('done', false).gt('at', now - WAIT).lt('at', now - (PATH + 2) * MIN)).take(120)
    if (due.length) {
      const looks = await ctx.db.query('agentPrices').withIndex('by_at', q => q.gt('at', due[0].at).lt('at', due[due.length - 1].at + (PATH + 2) * MIN)).take(700)
      for (const c of due) {
        const path = seenPath(c, looks, PATH)
        if (!path) continue
        await ctx.db.patch(c._id, { path, done: true })
        if (c.rules) await prove(ctx, c, replay(path, c.rules, c.cost)?.percent)
      }
    }
    for (const d of await ctx.db.query('agentPrices').withIndex('by_at', q => q.lt('at', now - WAIT - PATH * MIN)).take(200)) await ctx.db.delete(d._id)
  },
})
/** After this long, a signal the crew's own prices couldn't answer is asked of GeckoTerminal instead. */
const WAIT = 5 * 60 * MIN

export const unread = internalQuery({
  args: {},
  handler: async ctx => (await ctx.db.query('agentCalls').withIndex('by_done_at', q => q.eq('done', false).lt('at', Date.now() - WAIT)).take(150)).map(c => ({ id: c._id, pair: c.pair, at: c.at, tries: c.tries ?? 0 })),
})
export const saveCall = internalMutation({
  args: { id: v.id('agentCalls'), path: v.union(v.array(v.number()), v.null()) },
  handler: async (ctx, { id, path }) => {
    const doc = await ctx.db.get(id)
    if (!doc) return
    // Three tries, then it's left out rather than guessed.
    if (path) {
      await ctx.db.patch(id, { path, done: true })
      if (doc.rules) await prove(ctx, doc, replay(path, doc.rules, doc.cost)?.percent)
    }
    else if ((doc.tries ?? 0) >= 2) await ctx.db.patch(id, { done: true })
    else await ctx.db.patch(id, { tries: (doc.tries ?? 0) + 1 })
  },
})

/** Asks again for signals that were given up on without a result: `npx convex run agents:askAgain`. */
export const askAgain = internalMutation({
  args: {},
  handler: async ctx => {
    const lost = (await ctx.db.query('agentCalls').withIndex('by_done_at', q => q.eq('done', true)).order('desc').take(1_000)).filter(c => !c.path)
    for (const c of lost) await ctx.db.patch(c._id, { done: false, tries: 0 })
    return lost.length
  },
})

/** Adds a finished signal to its strategy's record. The same coin counts once in four hours, as an agent would trade it. */
async function prove(ctx: MutationCtx, call: Doc<'agentCalls'>, percent: number | undefined) {
  if (percent === undefined || !call.rules) return
  // A random coin counts for the strategy whose rules sold it.
  const luck = call.strategy === 'random', strategy = call.rules.strategy
  const doc = await ctx.db.query('agentProof').withIndex('by_strategy', q => q.eq('strategy', strategy)).unique()
  const had = luck ? doc?.luck : doc
  const recent = (had?.recent ?? []).filter(r => Math.abs(call.at - r.at) < LIMITS.again * MIN)
  if (recent.some(r => r.mint === call.mint)) return
  const next = { percents: [...(had?.percents ?? []), round(percent, 2)].slice(-1_000), recent: [...recent, { mint: call.mint, at: call.at }].slice(-300) }
  if (doc) await ctx.db.patch(doc._id, luck ? { luck: next } : next)
  else await ctx.db.insert('agentProof', { strategy, since: call.at, ...(luck ? { percents: [], recent: [], luck: next } : next) })
}

/** The same from GeckoTerminal, for signals the crew's own prices have a hole in. It answers slowly, so these can wait. */
export const readCalls = internalAction({
  args: {},
  handler: async ctx => {
    const calls: { id: Id<'agentCalls'>; pair: string; at: number }[] = await ctx.runQuery(internal.agents.unread, {})
    const each = PATH
    for (const [i, g] of together(calls, each, 6).entries()) {
      if (i) await new Promise(r => setTimeout(r, 4_000))
      let raw: unknown
      try { raw = await getGecko(`/pools/${g.pair}/ohlcv/minute?aggregate=1&limit=${g.minutes + 10}&currency=usd&before_timestamp=${(g.from + g.minutes) * 60}`) } catch (e) {
        // Only an unknown pool is the signal's own fault. Too many questions, or no answer, says nothing about it: the rest waits.
        if (!/answered 404/.test(String(e))) { console.warn(`agents: signal results wait, ${String(e).slice(0, 80)}`); return }
        raw = null
      }
      for (const c of g.calls) await ctx.runMutation(internal.agents.saveCall, { id: c.id, path: raw ? pathOf(raw, Math.floor(c.at / MIN), each) : null })
    }
  },
})

/** Every night each agent looks back. One at a time, so a hundred of them fit. */
export const review = internalMutation({
  args: {},
  handler: async ctx => {
    const running = await ctx.db.query('agents').withIndex('by_running', q => q.eq('running', true)).take(RUNNING)
    for (const [i, a] of running.filter(a => a.settings.strategy !== 'random' && a.settings.strategy !== 'own').entries()) await ctx.scheduler.runAfter(i * 2_000, internal.agents.teach, { id: a._id })
  },
})

/** An agent looks at how every recent signal of its strategy turned out, and may take one small step. One that doesn't learn by
 *  itself only leaves it for its owner to say yes or no to (`decide`). */
export const teach = internalMutation({
  args: { id: v.id('agents') },
  handler: async (ctx, { id }) => {
    const agent = await ctx.db.get(id), now = Date.now()
    if (!agent?.running) return
    const calls = await ctx.db.query('agentCalls').withIndex('by_strategy_done_at', q => q.eq('strategy', agent.settings.strategy).eq('done', true)).order('desc').take(250)
    const got = learn(calls.reverse().flatMap(c => (c.path ? [{ score: c.score, cost: c.cost, path: c.path }] : [])), agent.settings, agent.previous)
    if (!got) return
    const text = got.note.charAt(0).toUpperCase() + got.note.slice(1)
    if (!agent.learns) { await ctx.db.patch(id, { idea: { at: now, settings: got.settings, note: text, version: agent.version } }); return }
    await ctx.db.patch(id, { settings: got.settings, previous: agent.settings, version: agent.version + 1, notes: [{ at: now, text }, ...agent.notes].slice(0, 12) })
    await saidFor(agent, ctx, now, 'analyst', `Learned. ${text}`, { agent: agent.name })
  },
})

/** Old log lines and lessons, a batch at a time. */
export const sweep = internalMutation({
  args: {},
  handler: async ctx => {
    const logs = await ctx.db.query('agentLog').withIndex('by_at', q => q.lt('at', Date.now() - 2 * 1440 * MIN)).take(300)
    for (const d of logs) await ctx.db.delete(d._id)
    const calls = await ctx.db.query('agentCalls').withIndex('by_done_at', q => q.eq('done', true).lt('at', Date.now() - 30 * 1440 * MIN)).take(100)
    for (const d of calls) await ctx.db.delete(d._id)
    if (logs.length === 300 || calls.length === 100) await ctx.scheduler.runAfter(0, internal.agents.sweep, {})
  },
})

/** ArcSense's own agents, one for each strategy and one that's pure luck, with 10 pretend dollars each: `npx convex run agents:open`. With
 *  `{"fresh":true}` they and their records start over, for new rules; with `{"only":"random"}` just that one is made. */
export const open = internalMutation({
  args: { fresh: v.optional(v.boolean()), only: v.optional(agentSettings.fields.strategy) },
  handler: async (ctx, { fresh, only }) => {
    if (fresh && only) throw new Error('Starting over is for all of them')
    const crew = await ctx.db.query('agentCrew').first()
    if (!crew) throw new Error('Wait for the first minute: it brings SOL’s price')
    let had = await ctx.db.query('agents').withIndex('by_owner', q => q.eq('owner', HOUSE)).collect()
    if (fresh) {
      for (const a of had) await erase(ctx, a._id)
      for (const p of await ctx.db.query('agentProof').collect()) await ctx.db.delete(p._id)
      had = []
    }
    for (const [i, strategy] of ([...STRATEGIES, 'random'] as const).entries()) {
      if ((only && strategy !== only) || had.some(a => a.settings.strategy === strategy)) continue
      await ctx.db.insert('agents', blank(HOUSE, `Sense ${STRATEGY_NAMES[strategy].split(' ').pop()!.replace(/^./, c => c.toUpperCase())}`, i, DEFAULTS[strategy], strategy !== 'random', STARTS[0] / crew.solUsd))
    }
  },
})

export const blank = (owner: string, name: string, face: number, settings: Settings, learns: boolean, sol: number) => {
  const start = round(sol)
  return {
    owner, name, face, settings: safeSettings(settings), learns, running: true, start, gain: 0, cash: start, worth: start, peak: start, day: dayOf(Date.now()), dayStart: start,
    losses: 0, lastLossAt: 0, trades: 0, won: 0, profit: 0, fees: 0, recent: [], version: 1, notes: [], createdAt: Date.now(),
  }
}
async function erase(ctx: MutationCtx, id: Id<'agents'>) {
  await letGo(ctx, id)
  await letLiveGo(ctx, id)
  await forget(ctx, id)
  for (const t of await ctx.db.query('agentTrades').withIndex('by_agent_at', q => q.eq('agent', id)).take(1_000)) await ctx.db.delete(t._id)
  const curve = await ctx.db.query('agentCurves').withIndex('by_agent', q => q.eq('agent', id)).unique()
  if (curve) await ctx.db.delete(curve._id)
  await ctx.db.delete(id)
}

// ── What the page shows ──────────────────────────────────────────────

/** The most losses in a row among an agent's finished trades. */
const worstOf = async (ctx: { db: QueryCtx['db'] }, agent: Id<'agents'>) =>
  longestLoss((await ctx.db.query('agentTrades').withIndex('by_agent_at', q => q.eq('agent', agent)).order('desc').take(500)).filter(t => t.state === 'closed').sort((x, y) => (x.closedAt ?? 0) - (y.closedAt ?? 0)).map(t => t.percent ?? 0))

/** What all its finished trades made, in percent each, added up. */
export const sumOf = async (ctx: { db: QueryCtx['db'] }, agent: Id<'agents'>) => (await ctx.db.query('agentTrades').withIndex('by_agent_state', q => q.eq('agent', agent).eq('state', 'closed')).take(4_000)).reduce((n, t) => n + (t.percent ?? 0), 0)

/** The run of losses to expect in the next `FAIR` trades. The share that wins comes from the agent's own trades once it has
 *  enough, else from every live signal of its strategy, else from the test on past trades. */
async function streakOf(ctx: { db: QueryCtx['db'] }, a: Doc<'agents'>) {
  const from = (losses: number, won: number, of: 'own' | 'live' | 'past') => ({ losses, won: Math.round(won), of })
  if (a.trades >= FEW) { const won = (a.won / a.trades) * 100; return from(streakIn(FAIR, won), won, 'own') }
  const strategy = a.settings.strategy
  if (strategy === 'random' || strategy === 'own') return null
  const live = (await ctx.db.query('agentProof').withIndex('by_strategy', q => q.eq('strategy', strategy)).unique())?.percents ?? []
  const won = live.length >= FEW ? marks(live).won : RECORD[strategy].won
  return from(streakIn(FAIR, won), won, live.length >= FEW ? 'live' : 'past')
}

const card = (a: Doc<'agents'>) => ({
  id: a._id, name: a.name, face: a.face, house: a.owner === HOUSE, strategy: a.settings.strategy, running: a.running, stopped: a.stopped, worth: a.worth, start: a.start ?? OLD_START, gain: gainOf(a), trades: a.trades, won: a.won, profit: a.profit, fees: a.fees, copiers: a.copiers ?? 0, lives: a.lives ?? 0, version: a.version, createdAt: a.createdAt,
})
const tradeCard = (t: Doc<'agentTrades'>) => ({
  id: t._id, mint: t.mint, symbol: t.symbol, icon: t.icon, why: t.why, score: t.score, state: t.state, at: t.at, sol: t.sol, ended: t.ended, closedAt: t.closedAt, profit: t.profit, percent: t.percent,
  /** What an open trade would make if sold now, in percent. */
  now: t.state === 'open' || t.state === 'selling' ? t.up ?? (sellPrice(t.price, 0) / t.paid - 1) * 100 : undefined,
})

/** Recent checker reports, as Guard reads them. A coin with no fresh report is left out, and Guard refuses it. */
export const safetyBook = internalQuery({
  args: { mints: v.array(v.string()) },
  handler: async (ctx, { mints }) => {
    const out: Record<string, Safety> = {}, now = Date.now()
    for (const mint of mints.slice(0, 160)) {
      const d = await ctx.db.query('checks').withIndex('by_coin', q => q.eq('chain', 'solana').eq('address', mint)).unique()
      if (!d || d.state !== 'done' || !d.facts || now - (d.doneAt ?? d.at) > 6 * 3_600_000) continue
      try { out[mint] = safetyFromFacts(JSON.parse(d.facts) as Facts) } catch { /* a broken report is no report */ }
    }
    return out
  },
})

function safetyFromFacts(f: Facts): Safety {
  const hand = (h: Facts['powers']['more']): Safety['mint'] => h ?? 'unknown'
  return {
    mint: hand(f.powers?.more), freeze: hand(f.powers?.block),
    sellTried: f.sale?.tried ?? 0, sellWorked: f.sale?.worked ?? 0,
    top1: f.holders?.top1 ?? null, creator: f.holders?.creator ?? null,
    lpFixed: f.lp?.fixed ?? null, lpHow: f.lp?.how ?? null,
    taxSell: f.tax?.sell ?? f.sale?.lost ?? null,
  }
}

/** The control room: the crew's numbers and what each agent just did. */
export const room = query({
  args: {},
  handler: async ctx => {
    const crew = await ctx.db.query('agentCrew').first()
    if (!crew) return null
    const { _id, _creationTime, ...rest } = crew
    const log = await ctx.db.query('agentLog').withIndex('by_at').order('desc').take(40)
    return { ...rest, log: log.map(({ _creationTime: _t, _id: id, ...l }) => ({ id, ...l })) }
  },
})

/** Everyone's agents, best first, and the lines of ArcSense's own. */
export const board = query({
  args: {},
  handler: async ctx => {
    const best = await ctx.db.query('agents').withIndex('by_gain').order('desc').take(20)
    const house = await ctx.db.query('agents').withIndex('by_owner', q => q.eq('owner', HOUSE)).collect()
    const lines = await Promise.all(house.map(async a => ({ ...card(a), open: (await openOf(ctx, a._id)).map(tradeCard), points: (await ctx.db.query('agentCurves').withIndex('by_agent', q => q.eq('agent', a._id)).unique())?.points ?? [] })))
    const now = Date.now(), records = await ctx.db.query('agentProof').collect()
    const proofs = STRATEGIES.map(strategy => { const r = records.find(p => p.strategy === strategy); const luck = marks(r?.luck?.percents ?? []); return { strategy, ...proof(r?.percents ?? [], r?.since ?? now, now, r?.luck?.percents ?? []), luck: { trades: luck.trades, percent: luck.percent } } })
    return { best: best.map(card), house: lines, proofs }
  },
})
export const openOf = async (ctx: { db: MutationCtx['db'] | import('./_generated/server').QueryCtx['db'] }, agent: Id<'agents'>) =>
  (await Promise.all((['buying', 'open', 'selling'] as const).map(s => ctx.db.query('agentTrades').withIndex('by_agent_state', q => q.eq('agent', agent).eq('state', s)).take(LIMITS.maxOpen[1])))).flat().sort((a, b) => b.at - a.at)

export const one = query({
  args: { id: v.string() },
  handler: async (ctx, { id }) => {
    const key = ctx.db.normalizeId('agents', id)
    const a = key && (await ctx.db.get(key))
    if (!a) return null
    const user = await ctx.auth.getUserIdentity()
    return { ...(await detail(ctx, a)), mine: !!user && user.tokenIdentifier === a.owner }
  },
})

/** An agent in full, for its page and for its owner's AI. `named` is how coins are called in its report. */
export async function detail(ctx: { db: QueryCtx['db'] }, a: Doc<'agents'>, named = (symbol: string) => symbol) {
  const last = await ctx.db.query('agentTrades').withIndex('by_agent_at', q => q.eq('agent', a._id)).order('desc').take(120), trades = last.slice(0, 40)
  const curve = await ctx.db.query('agentCurves').withIndex('by_agent', q => q.eq('agent', a._id)).unique()
  const crew = await ctx.db.query('agentCrew').first(), solUsd = crew?.solUsd ?? 0
  // Why it isn't buying: its own limits first, then how many coins got past each rule in the last minute.
  const now = Date.now(), purse = { ...roll(a, dayOf(now)), open: await openOf(ctx, a._id) }, resting = a.losses >= LIMITS.streak && now - a.lastLossAt < LIMITS.rest * MIN
  const block = !a.running ? null : hold(purse, a.settings, '', now) ?? (sizeOf(purse, a.settings, Infinity, solUsd || 1) < SMALLEST ? 'too little SOL left to spend' : null)
  const looking = crew && { at: crew.at, watching: crew.watching, safe: crew.watching - crew.refusedNow, block, ...(block && resting ? { rested: a.lastLossAt + LIMITS.rest * MIN } : {}), fit: crew.fits?.find(f => f.strategy === a.settings.strategy) }
  return { ...card(a), bot: a.settings.strategy === 'own' ? await recordOf(ctx, a) : null, solUsd, looking, worst: a.worst ?? (await worstOf(ctx, a._id)), streak: await streakOf(ctx, a), settings: a.settings, learns: a.learns, notes: a.notes, cash: a.cash, trades: trades.map(tradeCard), report: reportOf(a, last.map(t => ({ ...t, symbol: named(t.symbol) })), now), mood: crew?.mood, count: a.trades, points: curve?.points ?? [] }
}

/** How its day went, the day before, what its losses had in common, and what its owner has to decide. */
function reportOf(a: Doc<'agents'>, trades: Doc<'agentTrades'>[], now: number) {
  const day = dayOf(now), b = roll(a, day), old = dayOf(now - 1440 * MIN)
  const done: Done[] = trades.filter(t => t.state === 'closed' && t.closedAt).map(t => ({ symbol: t.symbol, percent: t.percent ?? 0, ended: t.ended ?? 'time', closedAt: t.closedAt! })).sort((x, y) => y.closedAt - x.closedAt)
  const on = (d: string) => done.filter(t => dayOf(t.closedAt) === d), idea = a.idea && a.idea.version === a.version ? { at: a.idea.at, note: a.idea.note } : undefined
  const before = b.before?.day === old ? { percent: b.before.percent, trades: on(old).length, won: on(old).filter(t => t.percent > 0).length } : undefined
  return {
    lines: dayLines({ today: (b.worth / b.dayStart - 1) * 100, ever: gainOf(b), done: on(day), open: trades.filter(t => t.state !== 'closed').map(t => { const { symbol, now: up } = tradeCard(t); return { symbol, now: up } }), no: b.no ?? [] }),
    before, wrong: wentWrong(done.slice(0, FEW)), idea, decide: decision({ running: a.running, stopped: a.stopped, trades: a.trades, idea: !!idea }),
  }
}

export const agentsOf = (ctx: { db: QueryCtx['db'] }, owner: string) => ctx.db.query('agents').withIndex('by_owner', q => q.eq('owner', owner)).take(PER_PERSON)

export const mine = query({
  args: {},
  handler: async ctx => {
    const user = await ctx.auth.getUserIdentity()
    if (!user) return []
    return (await agentsOf(ctx, user.tokenIdentifier)).map(card)
  },
})

// ── People's own agents ──────────────────────────────────────────────

async function ownerOf(ctx: MutationCtx): Promise<string> {
  const user = await ctx.auth.getUserIdentity()
  if (!user) throw new Error('Sign in to make an agent')
  return user.tokenIdentifier
}
async function owned(ctx: MutationCtx, id: Id<'agents'>) {
  const owner = await ownerOf(ctx), a = await ctx.db.get(id)
  if (!a || a.owner !== owner) throw new Error('That isn’t your agent')
  return a
}
export async function roomToRun(ctx: MutationCtx) {
  if ((await ctx.db.query('agents').withIndex('by_running', q => q.eq('running', true)).take(RUNNING)).length >= RUNNING) throw new Error('Every place is taken right now. Try again later.')
}

export const create = mutation({
  args: { name: v.string(), face: v.number(), settings: agentSettings, learns: v.boolean(), usd: v.union(...STARTS.map(n => v.literal(n))) },
  handler: async (ctx, wanted): Promise<{ id?: string; problem?: string }> => make(ctx, await ownerOf(ctx), wanted),
})

/** Answers with what went wrong in words, or the new agent. The page and a person's own AI (connector.ts) both make them here. */
export async function make(ctx: MutationCtx, owner: string, { name, face, settings, learns, usd }: { name: string; face: number; settings: Settings; learns: boolean; usd: number }): Promise<{ id?: Id<'agents'>; problem?: string }> {
  if (settings.strategy === 'random') return { problem: NO_LUCK }
  if (settings.strategy === 'own') return { problem: 'A bot of your own is made at /agents/bots' }
  const may = await mayMake(ctx, owner, name)
  if ('problem' in may) return may
  const id = await ctx.db.insert('agents', { ...blank(owner, may.clean, Number.isFinite(face) ? Math.abs(Math.floor(face)) % 1000 : 0, settings, learns, usd / may.solUsd), nameKey: may.clean.toLowerCase() })
  return { id }
}

/** Whether this person may have another agent, or a bot from outside, under this name. */
export async function mayMake(ctx: MutationCtx, owner: string, name: string): Promise<{ problem: string } | { clean: string; solUsd: number }> {
  const clean = cleanName(name)
  if (!clean) return { problem: 'Pick a name of 2 to 20 letters or numbers' }
  if ((await agentsOf(ctx, owner)).length >= PER_PERSON) return { problem: `You can have ${PER_PERSON} agents. Delete one to make another.` }
  if (/^sense\b/i.test(clean) || (await ctx.db.query('agents').withIndex('by_name', q => q.eq('nameKey', clean.toLowerCase())).first())) return { problem: 'That name is taken' }
  const solUsd = (await ctx.db.query('agentCrew').first())?.solUsd
  if (!solUsd) return { problem: 'The agents are just waking up. Try again in a minute.' }
  try { await roomToRun(ctx) } catch (e) { return { problem: (e as Error).message } }
  return { clean, solUsd }
}

/** Settings change for the next trades; an open one follows the new exits too. */
export const change = mutation({
  args: { id: v.id('agents'), settings: v.optional(agentSettings), learns: v.optional(v.boolean()), running: v.optional(v.boolean()) },
  handler: async (ctx, { id, ...to }) => alter(ctx, await owned(ctx, id), to),
})
export async function alter(ctx: MutationCtx, a: Doc<'agents'>, { settings, learns, running }: { settings?: Settings; learns?: boolean; running?: boolean }) {
  if (settings?.strategy === 'random') throw new Error(NO_LUCK)
  if ((settings || learns !== undefined) && (settings?.strategy === 'own' || a.settings.strategy === 'own')) throw new Error(NO_OWN)
  if (running && !a.running) await roomToRun(ctx)
  await ctx.db.patch(a._id, {
    ...(settings ? { settings: safeSettings(settings), version: a.version + 1, previous: undefined, idea: undefined } : {}), ...(learns === undefined ? {} : { learns, idea: undefined }),
    // Starting again after a stop counts from here, or it would stop at once.
    ...(running === undefined ? {} : { running, stopped: undefined, ...(running ? { peak: a.worth, losses: 0 } : {}) }),
  })
}

/** The owner's yes or no to the change the night's look back suggested. */
export const decide = mutation({
  args: { id: v.id('agents'), yes: v.boolean() },
  handler: async (ctx, { id, yes }) => {
    const a = await owned(ctx, id), idea = a.idea
    if (!idea) return
    // Its rules changed since: the suggestion was about the old ones.
    if (!yes || idea.version !== a.version) { await ctx.db.patch(id, { idea: undefined }); return }
    await ctx.db.patch(id, { settings: safeSettings(idea.settings), previous: a.settings, version: a.version + 1, idea: undefined, notes: [{ at: Date.now(), text: `You said yes. ${idea.note}` }, ...a.notes].slice(0, 12) })
  },
})

/** New rules for one agent, from the command line, with its owner's say-so: `npx convex run agents:retune '{"id":"...","settings":{...},"note":"..."}'`.
 *  Real money may be following it, so then its rules are its owner's alone to change. */
export const retune = internalMutation({
  args: { id: v.id('agents'), settings: agentSettings, note: v.string() },
  handler: async (ctx, { id, settings, note }) => {
    const a = await ctx.db.get(id)
    if (!a) throw new Error('No such agent')
    if (a.lives) throw new Error('Real money follows this agent')
    const next = safeSettings(settings)
    await ctx.db.patch(id, { settings: next, previous: undefined, version: a.version + 1, notes: [{ at: Date.now(), text: note.slice(0, 200) }, ...a.notes].slice(0, 12) })
    return { name: a.name, version: a.version + 1, settings: next }
  },
})

export const remove = mutation({
  args: { id: v.id('agents') },
  handler: async (ctx, { id }) => {
    await owned(ctx, id)
    await erase(ctx, id)
  },
})
