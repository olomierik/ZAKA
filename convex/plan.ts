// Paying for the MT5 robot, in USDC on Solana, 30 days at a time (lib/plan.ts has the price). A person pays from their own
// wallet; we never take money by ourselves. Each order has a marker, an address nobody owns, that travels in the transfer.
// Our server looks the marker up on Solana and reads what the transfer really did: the page's word is never taken.
//
// Off until it's switched on, and while it's off the robot is free: npx convex run plan:open '{"to":"on"}' (or "off").
// A free stretch for somebody: npx convex run plan:give '{"to":"<tokenIdentifier>","days":30}'.
import { v } from 'convex/values'
import { base58 } from '../api/_solCore'
import { internal } from './_generated/api'
import type { Doc } from './_generated/dataModel'
import { internalAction, internalMutation, internalQuery, mutation, query, type MutationCtx, type QueryCtx } from './_generated/server'
import { isAddress } from './lib/market'
import { AHEAD_DAYS, DAY, DAYS, extended, micro, PRICE, readPayment, TRIAL_DAYS, type PaidTx } from './lib/plan'
import { solana } from './wallet'

const MIN = 60_000
/** New orders one person may start in a day. */
const ORDERS = 20
/** When to look again for a payment the page says was sent, and one nobody mentioned. */
const EAGER = [3_000, 5_000, 8_000, 15_000, 30_000, 60_000, 5 * MIN], CALM = [2 * MIN, 10 * MIN]
/** Orders this old aren't looked for any more by themselves. */
const FORGET = 3 * DAY

export const charging = async (ctx: QueryCtx) => (await ctx.db.query('settings').withIndex('by_key', q => q.eq('key', 'plan')).unique())?.value === 'on'
const planOf = (ctx: QueryCtx, owner: string) => ctx.db.query('plans').withIndex('by_owner', q => q.eq('owner', owner)).unique()

export const open = internalMutation({
  args: { to: v.union(v.literal('on'), v.literal('off')) },
  handler: async (ctx, { to }) => {
    const doc = await ctx.db.query('settings').withIndex('by_key', q => q.eq('key', 'plan')).unique()
    if (doc) await ctx.db.patch(doc._id, { value: to })
    else await ctx.db.insert('settings', { key: 'plan', value: to })
    return { value: to }
  },
})
export const give = internalMutation({
  args: { to: v.string(), days: v.number() },
  handler: async (ctx, { to, days }) => {
    if (!(days > 0 && days <= 3660)) throw new Error('Give between 1 and 3660 days')
    const plan = await planOf(ctx, to), until = Math.max(plan?.until ?? 0, Date.now()) + days * DAY
    if (plan) await ctx.db.patch(plan._id, { until })
    else await ctx.db.insert('plans', { owner: to, until, paid: 0 })
    return { until: new Date(until).toISOString() }
  },
})

/** Whether the robot may buy for someone. The free days start here, the first time their robot calls. */
export async function standing(ctx: MutationCtx, owner: string, now: number): Promise<{ ok: boolean; until?: number; trial?: boolean }> {
  if (!await charging(ctx)) return { ok: true }
  const plan = await planOf(ctx, owner)
  if (!plan) { const until = now + TRIAL_DAYS * DAY; await ctx.db.insert('plans', { owner, until, paid: 0, trial: now }); return { ok: true, until, trial: true } }
  return { ok: plan.until > now, until: plan.until, trial: plan.paid === 0 && plan.trial !== undefined }
}

export const mine = query({
  args: {},
  handler: async ctx => {
    const owner = (await ctx.auth.getUserIdentity())?.tokenIdentifier, on = await charging(ctx), plan = owner ? await planOf(ctx, owner) : null
    const last = owner ? (await ctx.db.query('payments').withIndex('by_owner', q => q.eq('owner', owner)).order('desc').take(ORDERS)).find(p => p.sent || p.state === 'paid') : null
    return {
      on, price: PRICE, days: DAYS, trialDays: TRIAL_DAYS, plan: plan ? { until: plan.until, trial: plan.paid === 0 && plan.trial !== undefined } : null,
      /** The newest payment that was really sent: still looked for, or found. */
      last: last ? { id: last._id, state: last.state, at: last.paidAt ?? last._creationTime, signature: last.signature } : null,
    }
  },
})

const need = async (ctx: MutationCtx) => {
  const user = await ctx.auth.getUserIdentity()
  if (!user) throw new Error('Sign in first')
  return user.tokenIdentifier
}

/** Starts a payment. Each has its own marker, so paying from two tabs counts twice and nothing is lost. */
export const order = mutation({
  args: {},
  handler: async (ctx): Promise<{ problem: string } | { problem: null; id: Doc<'payments'>['_id']; marker: string; amount: number }> => {
    const owner = await need(ctx), now = Date.now()
    if (!await charging(ctx)) return { problem: 'There’s nothing to pay yet: the robot is free for now.' }
    if (((await planOf(ctx, owner))?.until ?? 0) > now + AHEAD_DAYS * DAY) return { problem: 'You’ve already paid a long way ahead. Come back nearer the date.' }
    const recent = await ctx.db.query('payments').withIndex('by_owner', q => q.eq('owner', owner).gt('_creationTime', now - DAY)).collect()
    if (recent.length >= ORDERS) return { problem: 'That’s enough tries for today. Come back tomorrow.' }
    const marker = base58(crypto.getRandomValues(new Uint8Array(32))), id = await ctx.db.insert('payments', { owner, marker, amount: micro(PRICE), state: 'waiting' })
    await ctx.scheduler.runAfter(CALM[0], internal.plan.look, { id, step: 0, eager: false })
    return { problem: null, id, marker, amount: micro(PRICE) }
  },
})
/** The page says the transfer has gone, or its owner asks us to look again. All it does is make us look on Solana. */
export const sent = mutation({
  args: { id: v.id('payments') },
  handler: async (ctx, { id }) => {
    const owner = await need(ctx), p = await ctx.db.get(id)
    if (!p || p.owner !== owner || p.state === 'paid' || Date.now() - (p.asked ?? 0) < 8_000) return
    await ctx.db.patch(id, { sent: true, asked: Date.now() })
    await ctx.scheduler.runAfter(0, internal.plan.look, { id, step: 0, eager: true })
  },
})

export const one = internalQuery({ args: { id: v.id('payments') }, handler: async (ctx, { id }) => ctx.db.get(id) })
/** Looks for one order's marker on Solana. */
export const look = internalAction({
  args: { id: v.id('payments'), step: v.number(), eager: v.boolean() },
  handler: async (ctx, { id, step, eager }): Promise<boolean> => {
    const p = await ctx.runQuery(internal.plan.one, { id })
    if (!p || p.state === 'paid') return true
    try {
      const list = await solana<{ signature: string; err: unknown }[]>('getSignaturesForAddress', [p.marker, { limit: 50, commitment: 'confirmed' }])
      for (const s of list.filter(x => !x.err)) {
        const tx = await solana<PaidTx | null>('getTransaction', [s.signature, { encoding: 'jsonParsed', maxSupportedTransactionVersion: 0, commitment: 'confirmed' }]), paid = readPayment(tx, p.marker, p.amount)
        if (paid && await ctx.runMutation(internal.plan.found, { id, signature: s.signature, from: paid.from, got: paid.got })) return true
      }
    } catch (e) { console.warn('payment not read, trying again:', e instanceof Error ? e.message : e) }
    const next = (eager ? EAGER : CALM)[step + 1]
    if (next) await ctx.scheduler.runAfter(next, internal.plan.look, { id, step: step + 1, eager })
    return false
  },
})
/** A payment was found: adds the days. One transfer pays one order, once. */
export const found = internalMutation({
  args: { id: v.id('payments'), signature: v.string(), from: v.string(), got: v.number() },
  handler: async (ctx, { id, signature, from, got }): Promise<boolean> => {
    const p = await ctx.db.get(id), now = Date.now()
    if (!p || p.state === 'paid') return !!p
    if (!isAddress(from) || got < p.amount || await ctx.db.query('payments').withIndex('by_signature', q => q.eq('signature', signature)).first()) return false
    await ctx.db.patch(id, { state: 'paid', signature, from, got, paidAt: now })
    const plan = await planOf(ctx, p.owner), until = extended(plan?.until, now)
    if (plan) await ctx.db.patch(plan._id, { until, paid: plan.paid + 1 })
    else await ctx.db.insert('plans', { owner: p.owner, until, paid: 1 })
    return true
  },
})
/** Every few hours: looks once more for orders nobody finished, in case somebody paid and closed the page. */
export const sweep = internalMutation({
  args: {},
  handler: async ctx => {
    const old = await ctx.db.query('payments').withIndex('by_state', q => q.eq('state', 'waiting').gt('_creationTime', Date.now() - FORGET)).take(200)
    for (const [i, p] of old.entries()) await ctx.scheduler.runAfter(i * 500, internal.plan.look, { id: p._id, step: CALM.length, eager: false })
  },
})
