// The weekly tournament: people enter one of their agents, and whoever's has made the most since it entered wins. It's all
// pretend money, with no entry fee and no prize. The standings are counted every few minutes and kept, so a page reads one record.
import { v } from 'convex/values'
import type { Doc, Id } from './_generated/dataModel'
import { internalMutation, mutation, query, type MutationCtx, type QueryCtx } from './_generated/server'
import { endOf, standings, type Row } from './lib/tournament'

const HOUSE = 'house'
const round = (n: number, places = 2) => Math.round(n * 10 ** places) / 10 ** places
const latest = (ctx: QueryCtx | MutationCtx) => ctx.db.query('tournaments').withIndex('by_from').order('desc').first()
const entriesOf = (ctx: QueryCtx | MutationCtx, id: Id<'tournaments'>) => ctx.db.query('tournamentEntries').withIndex('by_tournament', q => q.eq('tournament', id)).take(400)

/** Counts everyone again. */
async function tally(ctx: MutationCtx, t: Doc<'tournaments'>, now: number, done = false) {
  const before = new Map(t.rows.map(r => [r.agent as string, r]))
  const rows: Omit<Row, 'place'>[] = []
  for (const e of await entriesOf(ctx, t._id)) {
    const a = await ctx.db.get(e.agent)
    if (!a) {
      const last = before.get(e.agent)
      if (last && e.owner !== HOUSE) { const { place: _p, ...r } = last; rows.push({ ...r, running: false, gone: true }) }
      continue
    }
    rows.push({ agent: a._id, name: a.name, face: a.face, strategy: a.settings.strategy, percent: round((a.worth / e.worth - 1) * 100), trades: a.trades - e.trades, won: a.won - e.won, running: a.running, ...(e.owner === HOUSE ? { house: true } : {}) })
  }
  await ctx.db.patch(t._id, { rows: standings(rows) as Doc<'tournaments'>['rows'], players: rows.filter(r => !r.house).length, at: now, done })
}

const join = (ctx: MutationCtx, tournament: Id<'tournaments'>, a: Doc<'agents'>, now: number) =>
  ctx.db.insert('tournamentEntries', { tournament, owner: a.owner, agent: a._id, at: now, worth: a.worth, trades: a.trades, won: a.won, stay: true })

/** Every five minutes. When a tournament is over its result is kept, and the next one starts with everyone who's staying. */
export const count = internalMutation({
  args: {},
  handler: async ctx => {
    const now = Date.now(), t = await latest(ctx)
    if (t && !t.done && now < t.to) { await tally(ctx, t, now); return }
    if (t && !t.done) await tally(ctx, t, now, true)
    const id = await ctx.db.insert('tournaments', { from: now, to: endOf(now), done: false, rows: [], players: 0, at: now })
    for (const a of await ctx.db.query('agents').withIndex('by_owner', q => q.eq('owner', HOUSE)).collect()) await join(ctx, id, a, now)
    for (const e of t ? await entriesOf(ctx, t._id) : []) {
      if (e.owner === HOUSE || !e.stay) continue
      const a = await ctx.db.get(e.agent)
      if (a?.running) await join(ctx, id, a, now)
    }
    await tally(ctx, (await ctx.db.get(id))!, now)
  },
})

const luckOf = (t: Doc<'tournaments'>) => t.rows.find(r => r.strategy === 'random')?.percent
/** The tournament that's on, and how the last ones ended. */
export const show = query({
  args: {},
  handler: async ctx => {
    const [t, ...old] = await ctx.db.query('tournaments').withIndex('by_from').order('desc').take(9)
    if (!t) return null
    return {
      id: t._id, from: t.from, to: t.to, at: t.at, players: t.players, rows: t.rows, luck: luckOf(t),
      past: old.map(p => ({ id: p._id, from: p.from, to: p.to, players: p.players, luck: luckOf(p), winner: p.rows.find(r => r.place === 1) ?? null })),
    }
  },
})

/** The signed-in person's entry now, and how their last one ended. */
export const mine = query({
  args: {},
  handler: async ctx => {
    const user = await ctx.auth.getUserIdentity()
    if (!user) return null
    const last = await ctx.db.query('tournaments').withIndex('by_from').order('desc').take(2)
    const of = async (t: Doc<'tournaments'> | undefined) => {
      const e = t && (await ctx.db.query('tournamentEntries').withIndex('by_owner_tournament', q => q.eq('owner', user.tokenIdentifier).eq('tournament', t._id)).unique())
      const row = e && t.rows.find(r => r.agent === e.agent)
      return e && row ? { stay: e.stay, row, from: t.from, to: t.to, done: t.done, luck: luckOf(t), placed: t.rows.filter(r => r.place).length } : null
    }
    return { now: await of(last[0]), before: await of(last[1]) }
  },
})

/** Answers with what went wrong in words, or nothing. */
export const enter = mutation({
  args: { agent: v.id('agents') },
  handler: async (ctx, { agent }): Promise<{ problem?: string }> => {
    const user = await ctx.auth.getUserIdentity(), now = Date.now()
    if (!user) return { problem: 'Sign in to enter' }
    const t = await latest(ctx), a = await ctx.db.get(agent)
    if (!t || t.done || now >= t.to) return { problem: 'The next tournament starts in a few minutes. Try again then.' }
    if (!a || a.owner !== user.tokenIdentifier) return { problem: 'That isn’t your agent' }
    if (!a.running) return { problem: `${a.name} is stopped. Start it, then enter it.` }
    // The entry stays even when its agent is deleted, or people could try again and again until one is lucky.
    if (await ctx.db.query('tournamentEntries').withIndex('by_owner_tournament', q => q.eq('owner', a.owner).eq('tournament', t._id)).unique()) return { problem: 'You’ve already entered an agent this time. You can enter another one next time.' }
    await join(ctx, t._id, a, now)
    await tally(ctx, t, now)
    return {}
  },
})

/** Whether the person's agent goes into the next tournament by itself. */
export const stay = mutation({
  args: { on: v.boolean() },
  handler: async (ctx, { on }) => {
    const user = await ctx.auth.getUserIdentity(), t = await latest(ctx)
    if (!user || !t) return
    const e = await ctx.db.query('tournamentEntries').withIndex('by_owner_tournament', q => q.eq('owner', user.tokenIdentifier).eq('tournament', t._id)).unique()
    if (e) await ctx.db.patch(e._id, { stay: on })
  },
})
