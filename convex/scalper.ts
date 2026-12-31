// People's own MT5 demo accounts running the SOLSENSE gold scalper (mt5/SOLSENSE-gold-scalper.mq5). The robot makes and
// places its own trades. It calls here every few seconds with its owner's key, says how the account stands and which trades
// finished, and is told the settings its owner chose on /scalper. Demo accounts only: the robot refuses real ones.
import { v } from 'convex/values'
import { internal } from './_generated/api'
import { httpAction, internalMutation, mutation, query, type MutationCtx, type QueryCtx } from './_generated/server'
import { bearer } from './lib/bots'
import { fingerprint } from './lib/connector'
import { DEFAULTS, LONGEST, read, settingsLine, tidy, type Settings } from './lib/scalper'

const HASH = /^[0-9a-f]{64}$/, DAY = 86_400_000
/** Calls one key may make in a minute, and keys one person may make in a day. */
const CALLS = 20, KEYS = 10
/** Seconds between the robot's calls. */
const WAIT = 20
const settings = v.object({ on: v.boolean(), risk: v.number(), most: v.number(), dayLoss: v.number(), trades: v.number(), dip: v.boolean(), burst: v.boolean(), breakout: v.boolean(), pullback: v.boolean(), quick: v.boolean(), lock: v.boolean() })

const rowOf = (ctx: QueryCtx, owner: string) => ctx.db.query('scalpers').withIndex('by_owner', q => q.eq('owner', owner)).unique()
const need = async (ctx: MutationCtx) => {
  const user = await ctx.auth.getUserIdentity()
  if (!user) throw new Error('Sign in first')
  return user.tokenIdentifier
}

export const mine = query({
  args: {},
  handler: async ctx => {
    const owner = (await ctx.auth.getUserIdentity())?.tokenIdentifier, row = owner ? await rowOf(ctx, owner) : null
    if (!row) return null
    const trades = await ctx.db.query('scalperTrades').withIndex('by_scalper', q => q.eq('scalper', row._id)).order('desc').take(200)
    return {
      made: row.made, settings: row.settings, seen: row.seen, state: row.state,
      trades: trades.map(({ deal, strategy, side, lots, price, exit, pnl, opened, at }) => ({ deal, strategy, side, lots, price, exit, pnl, opened, at })),
    }
  },
})

/** The page makes the key and shows it once. Only its fingerprint comes here. The same call replaces a lost key. */
export const start = mutation({
  args: { hash: v.string() },
  handler: async (ctx, { hash }): Promise<{ problem: string | null }> => {
    const owner = await need(ctx), row = await rowOf(ctx, owner), keys = (row?.keys ?? []).filter(t => t > Date.now() - DAY)
    if (!HASH.test(hash) || await ctx.db.query('scalpers').withIndex('by_hash', q => q.eq('hash', hash)).first()) return { problem: 'Try once more: that key was used before.' }
    if (keys.length >= KEYS) return { problem: 'That’s enough new keys for today. Come back tomorrow.' }
    const doc = { hash, keys: [...keys, Date.now()], made: Date.now() }
    if (row) await ctx.db.patch(row._id, doc)
    else await ctx.db.insert('scalpers', { owner, ...doc, settings: DEFAULTS, minute: 0, calls: 0, got: 0 })
    return { problem: null }
  },
})

export const change = mutation({
  args: { settings },
  handler: async (ctx, args) => {
    const row = await rowOf(ctx, await need(ctx))
    if (row) await ctx.db.patch(row._id, { settings: tidy(args.settings as Settings) })
  },
})

export const hello = internalMutation({
  args: { hash: v.string(), text: v.string() },
  handler: async (ctx, { hash, text }): Promise<{ status: number; text: string }> => {
    const row = await ctx.db.query('scalpers').withIndex('by_hash', q => q.eq('hash', hash)).unique(), now = Date.now()
    if (!row) return { status: 401, text: 'STOP|That key isn’t known. Make a new one at arcsense.site/scalper' }
    const minute = Math.floor(now / 60_000), calls = row.minute === minute ? row.calls + 1 : 1
    if (calls > CALLS) return { status: 429, text: 'OK|60' }
    const said = read(text)
    if (!said) return { status: 400, text: 'STOP|SOLSENSE couldn’t read that. Download the scalper again at arcsense.site/scalper' }
    let got = row.got
    // Each finished trade is kept once: the robot sends only those after the last one kept.
    for (const t of said.trades) {
      if (t.deal <= got) continue
      await ctx.db.insert('scalperTrades', { scalper: row._id, ...t })
      got = t.deal
    }
    const { trades: _, ...state } = said
    await ctx.db.patch(row._id, { minute, calls, seen: now, got, state })
    return { status: 200, text: [`OK|${WAIT}`, settingsLine(row.settings), `GOT|${got}`].join('\n') }
  },
})

/** arcsense.site/scalper-ea: only programs may call, never a web page, and the key travels in a header. */
export const door = httpAction(async (ctx, request) => {
  const out = (status: number, text: string) => new Response(text, { status, headers: { 'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'no-store', 'Referrer-Policy': 'no-referrer' } })
  if (request.headers.get('origin') !== null) return out(403, 'STOP|Only the SOLSENSE scalper can call this')
  const secret = bearer(request.headers.get('authorization'))
  if (!secret) return out(401, 'STOP|Paste your SOLSENSE key into the scalper’s settings. You get it at arcsense.site/scalper')
  const text = Number(request.headers.get('content-length') ?? 0) > LONGEST ? null : await request.text()
  if (text === null || text.length > LONGEST) return out(413, 'STOP|That message is too long')
  try { const r = await ctx.runMutation(internal.scalper.hello, { hash: await fingerprint(secret), text }); return out(r.status, r.text) } catch (e) { console.error('scalper:', e); return out(500, 'OK|60') }
})
