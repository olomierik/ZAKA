// The connector: a person's own AI makes and looks after their agents, through a private link they switch on at
// /agents/connect. Their browser makes the link and only its fingerprint comes here, so nobody can read a link out of the
// database. A link reaches its owner's pretend agents and nothing else: no wallet, no real money, no deleting, and no
// agent that real money follows.
import { v } from 'convex/values'
import { internal } from './_generated/api'
import type { Doc } from './_generated/dataModel'
import { httpAction, internalMutation, internalQuery, mutation, query, type MutationCtx } from './_generated/server'
import { agentsOf, alter, detail, make } from './agents'
import { botServer, walletOf } from './bots'
import { END_WORDS, marks, PER_PERSON, RULES, STRATEGIES, STRATEGY_NAMES, type Plan, type Settings } from './lib/agents'
import { DEFAULTS, RECORD, TESTED_ON } from './lib/agentsSettings'
import { BIGGEST, CHANGES, fingerprint, INFO, INSTRUCTIONS, mayCall, PER_MINUTE, readWish, rulesOf, SECRET, tame, TOOLS, trust, wished, type Wish } from './lib/connector'
import { answer, problem, type Reply } from './lib/mcp'
import { PLACE } from './lib/tournament'

const SITE = 'https://arcsense.site'
const MIN = 60_000, HOUR = 60 * MIN

// ── The link ─────────────────────────────────────────────────────────

const linkOf = async (ctx: { db: MutationCtx['db'] | import('./_generated/server').QueryCtx['db'] }, owner: string) => ctx.db.query('aiLinks').withIndex('by_owner', q => q.eq('owner', owner)).unique()
const known = async (ctx: { db: MutationCtx['db'] | import('./_generated/server').QueryCtx['db'] }, hash: string) => ctx.db.query('aiLinks').withIndex('by_hash', q => q.eq('hash', hash)).unique()

/** Switches on a link the browser just made. The one before it stops working. */
export const on = mutation({
  args: { hash: v.string() },
  handler: async (ctx, { hash }) => {
    const user = await ctx.auth.getUserIdentity()
    if (!user) throw new Error('Sign in first')
    if (!/^[0-9a-f]{64}$/.test(hash) || (await known(ctx, hash))) throw new Error('Make another link')
    const had = await linkOf(ctx, user.tokenIdentifier)
    if (had) await ctx.db.delete(had._id)
    await ctx.db.insert('aiLinks', { owner: user.tokenIdentifier, hash, createdAt: Date.now(), minute: 0, calls: 0, hour: 0, changes: 0, did: [] })
  },
})
export const off = mutation({
  args: {},
  handler: async ctx => {
    const user = await ctx.auth.getUserIdentity(), had = user && (await linkOf(ctx, user.tokenIdentifier))
    if (had) await ctx.db.delete(had._id)
  },
})
/** Whether the person's link is on, when it was last used, and what it did. */
export const mine = query({
  args: {},
  handler: async ctx => {
    const user = await ctx.auth.getUserIdentity(), link = user && (await linkOf(ctx, user.tokenIdentifier))
    return link ? { createdAt: link.createdAt, usedAt: link.usedAt, did: link.did } : null
  },
})

export const isOn = internalQuery({ args: { hash: v.string() }, handler: async (ctx, { hash }) => !!(await known(ctx, hash)) })

// ── What an AI asks for ──────────────────────────────────────────────

type Said = { text: string; failed?: boolean }
const say = (x: object): Said => ({ text: JSON.stringify(x, null, 1) })
const no = (text: string): Said => ({ text, failed: true })
const one = (n: number, places = 1) => Math.round(n * 10 ** places) / 10 ** places
const PRETEND = 'All of this is pretend money at real prices.'

/** Runs one tool for the link's owner. Everything it reads and changes belongs to that one person. */
export const use = internalMutation({
  args: { hash: v.string(), tool: v.string(), args: v.any() },
  handler: async (ctx, { hash, tool, args }): Promise<Said | null> => {
    const link = await known(ctx, hash)
    if (!link) return null
    const now = Date.now(), minute = Math.floor(now / MIN), hour = Math.floor(now / HOUR)
    const calls = link.minute === minute ? link.calls : 0, changes = link.hour === hour ? link.changes : 0
    if (calls >= PER_MINUTE) return no(`Slow down: ${PER_MINUTE} requests a minute at most. Wait a minute.`)
    const mark = (more: Partial<Doc<'aiLinks'>> = {}) => ctx.db.patch(link._id, { usedAt: now, minute, calls: calls + 1, hour, changes, ...more })
    const wish = readWish(tool, args)
    if ('problem' in wish) { await mark(); return no(wish.problem) }
    if (!CHANGING[tool]) { await mark(); return READING[tool](ctx, link.owner, wish) }
    if (changes >= CHANGES) { await mark(); return no(`That’s ${CHANGES} changes this hour, the most there can be. Try again in the next hour, or do it at ${SITE}/agents.`) }
    const { did, ...said } = await CHANGING[tool](ctx, link.owner, wish)
    await mark(did ? { changes: changes + 1, did: [{ at: now, text: did }, ...link.did].slice(0, 12) } : {})
    return said
  },
})

const find = async (ctx: MutationCtx, owner: string, w: Wish) => {
  const all = await agentsOf(ctx, owner), name = w.agent!.normalize('NFKC').trim().toLowerCase()
  return all.find(a => a.name.toLowerCase() === name) ?? no(all.length ? `This person has no agent called that. Theirs: ${all.map(a => a.name).join(', ')}.` : 'This person has no agents yet.')
}
const pageOf = (a: { _id: string }) => `${SITE}/agents/${a._id}`

async function shown(ctx: MutationCtx, a: Doc<'agents'>) {
  const d = await detail(ctx, a, tame), usd = (sol: number) => one(sol * d.solUsd, 2), l = d.looking
  const plan = d.strategy as Plan, own = marks(d.trades.filter(t => t.state === 'closed').map(t => t.percent ?? 0))
  const luck = marks((await ctx.db.query('agentProof').withIndex('by_strategy', q => q.eq('strategy', plan)).unique())?.luck?.percents ?? [])
  return {
    name: d.name, page: pageOf(a), strategy: plan, strategy_name: STRATEGY_NAMES[plan], state: d.running ? 'running' : d.stopped ? `stopped: ${d.stopped}` : 'stopped',
    pretend_usd_now: usd(d.worth), pretend_usd_at_start: usd(d.start), result_percent: one(d.gain, 2), days_since_made: one((Date.now() - a.createdAt) / (24 * HOUR)),
    finished_trades: d.count, winning_trades: d.won, how_far_to_trust_this: trust(d.count),
    // Its last trades (detail reads 40) next to random coins sold the way its strategy starts out selling.
    against_luck: { ...(own.trades ? { its_last_trades: own.trades, its_average_percent_a_trade: one(own.percent, 2) } : { its_last_trades: 0 }), ...(luck.trades ? { random_coins: luck.trades, random_coins_average_percent_a_trade: one(luck.percent, 2) } : {}) },
    holding_now: d.trades.filter(t => t.state === 'open' || t.state === 'selling').map(t => ({ coin: tame(t.symbol), up_percent: one(t.now ?? 0) })),
    last_trades: d.trades.filter(t => t.state === 'closed').slice(0, 10).map(t => ({ coin: tame(t.symbol), result_percent: one(t.percent ?? 0), sold_because: t.ended ? `it ${END_WORDS[t.ended]}` : 'it ended', minutes_ago: t.closedAt ? Math.round((Date.now() - t.closedAt) / MIN) : undefined })),
    ...(d.running && l ? {
      why_not_buying_now: l.block ?? (!l.fit ? undefined : (l.fit.best ?? 0) >= d.settings.minScore ? 'A coin fits right now. It buys within a minute, unless it holds that coin or has just traded it.' : 'Waiting for a coin that passes every rule below and scores high enough.'),
      coins_this_minute: { watched: l.watching, passed_safety_checks: l.safe, ...(l.fit ? { then_left_after_each_rule: Object.fromEntries(RULES[plan].map((r, i) => [r.say, l.fit!.steps[i]])), best_score_now: l.fit.best ?? 'no coin fits', score_it_needs: d.settings.minScore } : {}) },
    } : {}),
    today_so_far: d.report.lines, ...(d.report.before ? { yesterday: d.report.before } : {}), ...(d.report.wrong ? { what_its_losses_had_in_common: d.report.wrong } : {}),
    what_its_owner_has_to_decide: d.report.decide, ...(d.report.idea ? { suggested_change: `${d.report.idea.note}. The owner says yes or no on its page.` } : {}), ...(d.mood ? { market_mood: d.mood } : {}),
    rules: rulesOf(d.settings), learns_by_itself: d.learns, versions_of_its_rules_so_far: d.version, what_it_learned: d.notes.slice(0, 3).map(n => n.text),
    longest_losing_streak: d.worst, ...(d.streak ? { losing_streak_to_expect_in_100_trades: d.streak.losses } : {}),
    ...(a.lives ? { real_money: 'Someone follows this agent with real money, so it can only be changed on its page.' } : {}),
  }
}

type Reader = (ctx: MutationCtx, owner: string, w: Wish) => Promise<Said>
const READING: Record<string, Reader> = {
  list_strategies: async ctx => {
    const live = await ctx.db.query('agentProof').collect()
    return say({
      note: `None of these is proven to make money. The past test used ${TESTED_ON.trades.toLocaleString('en-US')} recorded trades from one day, ${TESTED_ON.day}. Results are percent a trade after costs.`,
      strategies: STRATEGIES.map(s => {
        const p = live.find(r => r.strategy === s), m = marks(p?.percents ?? []), luck = marks(p?.luck?.percents ?? [])
        return {
          strategy: s, name: STRATEGY_NAMES[s], buys_a_coin_that_is: RULES[s].map(r => r.say), starting_rules: rulesOf(DEFAULTS[s]),
          past_test: { trades: RECORD[s].trades, won_percent: RECORD[s].won, average_percent: RECORD[s].percent },
          live_so_far: m.trades ? { trades: m.trades, won_percent: Math.round(m.won), average_percent: one(m.percent, 2), ...(luck.trades ? { random_coins_with_the_same_selling_rules: { trades: luck.trades, average_percent: one(luck.percent, 2) } } : {}) } : 'no results yet',
        }
      }),
    })
  },
  list_my_agents: async (ctx, owner) => {
    const all = await agentsOf(ctx, owner)
    return say({ note: all.length ? PRETEND : 'This person has no agents yet. make_agent makes one.', room_for_more: PER_PERSON - all.length, agents: all.map(a => ({ name: a.name, strategy: a.settings.strategy, state: a.running ? 'running' : a.stopped ? `stopped: ${a.stopped}` : 'stopped', result_percent: one(a.gain ?? (a.worth / (a.start ?? a.worth) - 1) * 100, 2), finished_trades: a.trades, winning_trades: a.won, page: pageOf(a) })) })
  },
  check_agent: async (ctx, owner, w) => { const a = await find(ctx, owner, w); return 'text' in a ? a : a.settings.strategy === 'own' ? say({ ...(await walletOf(ctx, a)), note: `${PRETEND} This one is the person’s own bot: it picks its coins itself, with a key of its own.` }) : say({ note: PRETEND, ...(await shown(ctx, a)) }) },
  see_tournament: async (ctx, owner) => {
    const t = await ctx.db.query('tournaments').withIndex('by_from').order('desc').first()
    if (!t) return say({ note: 'The first tournament hasn’t started.' })
    const ids = new Set<string>((await agentsOf(ctx, owner)).map(a => a._id)), row = (r: (typeof t.rows)[number]) => ({ place: r.place ?? `none until it has ${PLACE} finished trades`, name: r.name, result_percent: one(r.percent, 2), finished_trades: r.trades })
    return say({
      note: `Pretend money, no prize. An agent needs ${PLACE} finished trades for a place, and a good week can be luck. Enter at ${SITE}/agents/tournament.`, ends: new Date(t.to).toISOString(), entered: t.players,
      buying_at_random_made_percent: one(t.rows.find(r => r.strategy === 'random')?.percent ?? 0, 2), leaders: t.rows.filter(r => r.place).slice(0, 10).map(row), this_persons_agent: t.rows.filter(r => ids.has(r.agent)).map(row)[0] ?? 'not entered',
    })
  },
}

type Changer = (ctx: MutationCtx, owner: string, w: Wish) => Promise<Said & { did?: string }>
const RULED = 'Real money follows this agent, so it can only be changed on its page, by its owner.'
/** Finds the agent, and stops before one that real money follows. */
const mayChange = (work: (ctx: MutationCtx, a: Doc<'agents'>, w: Wish) => Promise<Said & { did?: string }>): Changer => async (ctx, owner, w) => {
  const a = await find(ctx, owner, w)
  return 'text' in a ? a : a.lives ? no(`${RULED} ${pageOf(a)}`) : work(ctx, a, w)
}
const running = (to: boolean) => mayChange(async (ctx, a) => {
  if (a.running === to) return say({ note: `${a.name} was already ${to ? 'running' : 'stopped'}.` })
  try { await alter(ctx, a, { running: to }) } catch (e) { return no((e as Error).message) }
  return { ...say({ note: to ? `${a.name} is running again.` : `${a.name} buys nothing more. Trades already open are still looked after.` }), did: `${to ? 'Started' : 'Stopped'} ${a.name}` }
})
const CHANGING: Record<string, Changer> = {
  make_agent: async (ctx, owner, w) => {
    const settings: Settings = wished(w)
    const { id, problem: why } = await make(ctx, owner, { name: w.name!, face: Math.floor(Math.random() * 1000), settings, learns: w.learns ?? true, usd: w.usd ?? 10 })
    if (!id) return no(why ?? 'It wasn’t made. Try again.')
    const a = (await ctx.db.get(id))!
    return { ...say({ note: `${a.name} is made and running, with ${w.usd ?? 10} pretend dollars. It looks at coins once a minute and may wait hours for one that fits.`, name: a.name, page: pageOf(a), strategy: a.settings.strategy, rules: rulesOf(a.settings), learns_by_itself: a.learns }), did: `Made ${a.name}` }
  },
  change_agent: mayChange(async (ctx, a, w) => {
    if (a.settings.strategy === 'own') return no(`${a.name} is the person’s own bot, so it has no rules here to change. It can be stopped and started.`)
    const next = wished(w, a.settings), before = rulesOf(a.settings), after = rulesOf(next)
    const changed = Object.keys(after).filter(k => before[k] !== after[k]), plan = next.strategy !== a.settings.strategy, learns = w.learns !== undefined && w.learns !== a.learns
    if (!changed.length && !plan && !learns) return say({ note: `Nothing to change: ${a.name} already works like that.`, strategy: a.settings.strategy, rules: before, learns_by_itself: a.learns })
    await alter(ctx, a, { ...(changed.length || plan ? { settings: next } : {}), ...(learns ? { learns: w.learns } : {}) })
    return { ...say({ note: `${a.name} works by these rules now, for its open trades too.`, strategy: next.strategy, rules: after, learns_by_itself: w.learns ?? a.learns, changed: Object.fromEntries(changed.map(k => [k, { from: before[k], to: after[k] }])) }), did: `Changed ${a.name}’s rules` }
  }),
  stop_agent: running(false),
  start_agent: running(true),
}

// ── The door ─────────────────────────────────────────────────────────

const reply = ({ status, body }: Reply, more: Record<string, string> = {}) =>
  new Response(body ? JSON.stringify(body) : null, { status, headers: { 'Cache-Control': 'no-store', 'Referrer-Policy': 'no-referrer', ...(body ? { 'Content-Type': 'application/json' } : {}), ...more } })

export const receive = httpAction(async (ctx, request) => {
  if (!mayCall(request.headers.get('origin'))) return reply(problem(403, -32600, 'This site can’t use the connector'))
  if (request.method !== 'POST') return reply(problem(405, -32600, `This link is for an AI app, not a page. See ${SITE}/agents/connect`), { Allow: 'POST' })
  // After the question mark, because Convex writes the path of every request into its logs.
  const secret = new URL(request.url).searchParams.get('key') ?? ''
  const gone = () => reply(problem(404, -32001, `This SOLSENSE link is switched off, or isn’t complete. Make a new one at ${SITE}/agents/connect`))
  const hash = SECRET.test(secret) ? await fingerprint(secret) : ''
  // A person's link to their agents, or one bot's key to its own wallet.
  const bot = !!hash && !(await ctx.runQuery(internal.connector.isOn, { hash }))
  if (!hash || (bot && !(await ctx.runQuery(internal.bots.isBot, { hash })))) return gone()
  if (Number(request.headers.get('content-length') ?? 0) > BIGGEST) return reply(problem(413, -32600, 'That message is too long'))
  const raw = await request.text()
  if (raw.length > BIGGEST) return reply(problem(413, -32600, 'That message is too long'))
  let message: unknown
  try { message = JSON.parse(raw) } catch { return reply(problem(400, -32700, 'That isn’t JSON')) }
  return reply(await answer(message, name => request.headers.get(name), bot ? botServer(ctx, hash) : {
    info: INFO, instructions: INSTRUCTIONS, tools: TOOLS,
    call: async (tool, args) => {
      try { return (await ctx.runMutation(internal.connector.use, { hash, tool, args })) ?? no(`This link was just switched off. Make a new one at ${SITE}/agents/connect`) }
      catch (e) { console.error('connector:', tool, e); return no('That didn’t work on our side. Check with list_my_agents before trying again.') }
    },
  }))
})
