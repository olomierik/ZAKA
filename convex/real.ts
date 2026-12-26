// The switches for real money behind the seven agents: `mt5` for people's own broker accounts (robot.ts), `crypto` for their
// own trading wallets (coins.ts). Both are off until they're opened, and "off" stops every new buy at once.
//
// SOLSENSE has said in public that nobody's real money goes behind the agents until their record passes the Proof Gate
// (src/core/proof.ts). So opening it to everyone is refused here until it does. One account can be let in to try it first:
//   npx convex run real:open '{"what":"mt5","to":"<tokenIdentifier>"}'      or "off", or "on" once the gate has passed
import { v } from 'convex/values'
import { asOf } from '../src/core/daily'
import { proofGate } from '../src/core/proof'
import { internalMutation, query, type QueryCtx } from './_generated/server'

export type What = 'mt5' | 'crypto'
const KEYS = { mt5: 'realMt5', crypto: 'realCrypto' } as const
const what = v.union(v.literal('mt5'), v.literal('crypto'))
const setting = (ctx: QueryCtx, w: What) => ctx.db.query('settings').withIndex('by_key', q => q.eq('key', KEYS[w])).unique()

/** How the public record stands against the gate. Null: there's no record yet. */
async function gateNow(ctx: QueryCtx) {
  const r = await ctx.db.query('deskRecord').first()
  if (!r) return null
  const d = asOf(r.state, (await ctx.db.query('deskNow').first())?.prices ?? {})
  return proofGate(d.book.closed.map(t => t.pnl), d.luck.closed.map(t => t.pnl), d.equity)
}
/** Whether real money is open to someone. Everyone's needs the gate to be passing still, not just on the day it opened. */
export async function realOpen(ctx: QueryCtx, w: What, owner: string | null): Promise<boolean> {
  const to = (await setting(ctx, w))?.value ?? 'off'
  if (owner && to === owner) return true
  return to === 'on' && !!(await gateNow(ctx))?.passed
}
export const open = internalMutation({
  args: { what, to: v.string() },
  handler: async (ctx, a) => {
    const value = a.to.trim()
    if (!value) throw new Error('Say "on", "off" or one account')
    if (value === 'on') {
      const gate = await gateNow(ctx)
      if (!gate?.passed) throw new Error('Not opened. The agents’ public record hasn’t passed yet: ' + (gate ? gate.checks.filter(c => !c.ok).map(c => `${c.what} (now ${c.now})`).join('; ') : 'there’s no record'))
    }
    const doc = await setting(ctx, a.what)
    if (doc) await ctx.db.patch(doc._id, { value })
    else await ctx.db.insert('settings', { key: KEYS[a.what], value })
    return { what: a.what, value }
  },
})
/** For the pages: is real money open to me, and which? */
export const mine = query({
  args: {},
  handler: async ctx => {
    const owner = (await ctx.auth.getUserIdentity())?.tokenIdentifier ?? null
    return { mt5: await realOpen(ctx, 'mt5', owner), crypto: await realOpen(ctx, 'crypto', owner) }
  },
})
