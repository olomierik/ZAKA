// The analytics page's numbers. Browsers are counted by a random number, never by a name or a wallet. Claims are read from
// Solana (convex/crons.ts), so nobody can make them up.
import { v } from 'convex/values'
import { internal } from './_generated/api'
import { internalAction, internalMutation, internalQuery, mutation, query, type MutationCtx } from './_generated/server'
import type { Doc } from './_generated/dataModel'
import { FEE_WALLET } from './lib/claim'
import { isAddress } from './lib/market'
import { appOf, dayOf, isVisitor, toClaim, type Claimed, type RawTx } from './lib/stats'
import { solana } from './wallet'

/** SOL Finder opened on 24 December 2026. Nothing before that can be a claim. */
const OPENED = Date.UTC(2026, 11, 23, 21)
const SEEN = 'claimsReadTo'
/** New browsers counted in a minute, so a script can't run the number up without limit. */
const NEW_PER_MINUTE = 200
/** Transactions looked up in one run. The rest wait for the next. */
const PER_RUN = 150

type Totals = Omit<Doc<'totals'>, '_id' | '_creationTime'>
type Sums = { [K in keyof Totals]?: number }

async function addTotals(ctx: MutationCtx, more: Sums, set: { readAt?: number } = {}) {
  const doc = await ctx.db.query('totals').first()
  const now: Totals = doc ?? { visitors: 0, checked: 0, pressed: 0, claims: 0, wallets: 0, lamports: 0, fees: 0, ownClaims: 0, ownLamports: 0, since: Date.now(), readAt: 0 }
  const next: Totals = {
    visitors: now.visitors + (more.visitors ?? 0), checked: now.checked + (more.checked ?? 0), pressed: now.pressed + (more.pressed ?? 0),
    claims: now.claims + (more.claims ?? 0), wallets: now.wallets + (more.wallets ?? 0), lamports: now.lamports + (more.lamports ?? 0), fees: now.fees + (more.fees ?? 0),
    ownClaims: now.ownClaims + (more.ownClaims ?? 0), ownLamports: now.ownLamports + (more.ownLamports ?? 0), since: now.since, readAt: set.readAt ?? now.readAt,
    sharedClaims: (now.sharedClaims ?? 0) + (more.sharedClaims ?? 0), shared: (now.shared ?? 0) + (more.shared ?? 0),
  }
  if (doc) await ctx.db.replace(doc._id, next)
  else await ctx.db.insert('totals', next)
}

async function addDay(ctx: MutationCtx, day: string, more: { visitors?: number; claims?: number; lamports?: number }) {
  const doc = await ctx.db.query('days').withIndex('by_day', q => q.eq('day', day)).unique()
  const next = { day, visitors: (doc?.visitors ?? 0) + (more.visitors ?? 0), claims: (doc?.claims ?? 0) + (more.claims ?? 0), lamports: (doc?.lamports ?? 0) + (more.lamports ?? 0) }
  if (doc) await ctx.db.replace(doc._id, next)
  else await ctx.db.insert('days', next)
}

/** True while this minute still has room for one more of these. */
async function room(ctx: MutationCtx, key = 'visitors'): Promise<boolean> {
  const now = Date.now()
  const lease = await ctx.db.query('leases').withIndex('by_key', q => q.eq('key', key)).unique()
  if (!lease) { await ctx.db.insert('leases', { key, at: now, count: 1 }); return true }
  const fresh = now - lease.at >= 60_000
  if (!fresh && lease.count >= NEW_PER_MINUTE) return false
  await ctx.db.patch(lease._id, fresh ? { at: now, count: 1 } : { count: lease.count + 1 })
  return true
}

/** Counts a browser: once ever, and once a day. `did` marks the first time it checked a wallet or pressed Claim. */
export const visit = mutation({
  args: { id: v.string(), did: v.optional(v.union(v.literal('checked'), v.literal('pressed'))) },
  handler: async (ctx, { id, did }) => {
    if (!isVisitor(id)) return
    const day = dayOf(Date.now())
    const seen = await ctx.db.query('visitors').withIndex('by_key', q => q.eq('key', id)).unique()
    if (!seen && !(await room(ctx))) return
    const marks = { checked: !!seen?.checked || did === 'checked', pressed: !!seen?.pressed || did === 'pressed' }
    const more: Sums = {}
    if (!seen) more.visitors = 1
    if (marks.checked && !seen?.checked) more.checked = 1
    if (marks.pressed && !seen?.pressed) more.pressed = 1
    if (Object.keys(more).length) await addTotals(ctx, more)
    if (seen?.day !== day) await addDay(ctx, day, { visitors: 1 })
    if (!seen) await ctx.db.insert('visitors', { key: id, day, ...marks })
    else if (seen.day !== day || Object.keys(more).length) await ctx.db.patch(seen._id, { day, ...marks })
  },
})

/** Counts how pressing Claim went: when it starts and how it ended. More starts than ends means pages closed, or wallets that never answered. */
export const tried = mutation({
  args: {
    id: v.string(), app: v.string(),
    end: v.union(...(['started', 'claimed', 'refused', 'no-sol', 'nothing', 'checks', 'wallet', 'failed', 'unsure'] as const).map(e => v.literal(e))),
  },
  handler: async (ctx, { id, end, app: name }) => {
    if (!isVisitor(id) || !(await room(ctx, 'tries'))) return
    const day = dayOf(Date.now()), app = appOf(name)
    const doc = await ctx.db.query('tries').withIndex('by_day_app_end', q => q.eq('day', day).eq('app', app).eq('end', end)).unique()
    if (doc) await ctx.db.patch(doc._id, { count: doc.count + 1 })
    else await ctx.db.insert('tries', { day, app, end, count: 1 })
  },
})

/** Everything the analytics page shows. No visitor's number and no wallet is in it. */
export const report = query({
  args: {},
  handler: async ctx => {
    const totals = await ctx.db.query('totals').first()
    if (!totals) return null
    const { _id, _creationTime, ...rest } = totals
    const days = await ctx.db.query('days').withIndex('by_day').order('desc').take(14)
    const latest = await ctx.db.query('claims').withIndex('by_own_at', q => q.eq('own', false)).order('desc').take(10)
    return {
      ...rest,
      days: days.map(d => ({ day: d.day, visitors: d.visitors, claims: d.claims, lamports: d.lamports })),
      latest: latest.map(c => ({ signature: c.signature, lamports: c.lamports, accounts: c.accounts, at: c.at })),
    }
  },
})

/** What a wallet's share link has earned. Every payment is on Solana's public record. */
export const earned = query({
  args: { address: v.string() },
  handler: async (ctx, { address }) => {
    const s = isAddress(address) ? await ctx.db.query('sharers').withIndex('by_wallet', q => q.eq('wallet', address)).unique() : null
    return { claims: s?.claims ?? 0, lamports: s?.lamports ?? 0 }
  },
})

export const readTo = internalQuery({
  args: {},
  handler: async ctx => (await ctx.db.query('settings').withIndex('by_key', q => q.eq('key', SEEN)).unique())?.value ?? null,
})

export const saveClaims = internalMutation({
  args: {
    claims: v.array(v.object({ signature: v.string(), wallet: v.string(), lamports: v.number(), fee: v.number(), accounts: v.number(), at: v.number(), sharer: v.optional(v.string()), shared: v.optional(v.number()) })),
    readTo: v.union(v.string(), v.null()),
  },
  handler: async (ctx, { claims, readTo }) => {
    const more = { claims: 0, wallets: 0, lamports: 0, fees: 0, ownClaims: 0, ownLamports: 0, sharedClaims: 0, shared: 0 }
    for (const c of claims) {
      if (await ctx.db.query('claims').withIndex('by_signature', q => q.eq('signature', c.signature)).unique()) continue
      const own = c.wallet === FEE_WALLET
      if (own) {
        more.ownClaims++
        more.ownLamports += c.lamports
      } else {
        if (!(await ctx.db.query('claims').withIndex('by_wallet', q => q.eq('wallet', c.wallet)).first())) more.wallets++
        more.claims++
        more.lamports += c.lamports
        more.fees += c.fee
        await addDay(ctx, dayOf(c.at), { claims: 1, lamports: c.lamports })
        if (c.sharer) {
          more.sharedClaims++
          more.shared += c.shared ?? 0
          const was = await ctx.db.query('sharers').withIndex('by_wallet', q => q.eq('wallet', c.sharer!)).unique()
          if (was) await ctx.db.patch(was._id, { claims: was.claims + 1, lamports: was.lamports + (c.shared ?? 0) })
          else await ctx.db.insert('sharers', { wallet: c.sharer, claims: 1, lamports: c.shared ?? 0 })
        }
      }
      await ctx.db.insert('claims', { ...c, own })
    }
    await addTotals(ctx, more, { readAt: Date.now() })
    if (!readTo) return
    const doc = await ctx.db.query('settings').withIndex('by_key', q => q.eq('key', SEEN)).unique()
    if (doc) await ctx.db.patch(doc._id, { value: readTo })
    else await ctx.db.insert('settings', { key: SEEN, value: readTo })
  },
})

/** Reads the claims made since the last run, oldest first, so a run that stops halfway leaves no gap. */
export const readClaims = internalAction({
  args: {},
  handler: async ctx => {
    const until: string | null = await ctx.runQuery(internal.stats.readTo, {})
    type Sig = { signature: string; err: unknown; blockTime?: number | null }
    const fresh: Sig[] = []
    for (let before: string | undefined; ;) {
      const page: Sig[] = await solana<Sig[]>('getSignaturesForAddress', [FEE_WALLET, { limit: 1000, commitment: 'finalized', ...(until ? { until } : {}), ...(before ? { before } : {}) }])
      const recent = page.filter(s => (s.blockTime ?? 0) * 1000 >= OPENED)
      fresh.push(...recent)
      if (page.length < 1000 || recent.length < page.length) break
      before = page[page.length - 1].signature
    }
    const list = fresh.reverse().slice(0, PER_RUN)
    const claims: Claimed[] = []
    let done: string | null = null
    for (let i = 0; i < list.length; i += 5) {
      const part = list.slice(i, i + 5)
      const txs = await Promise.all(part.map(s => (s.err ? null : solana<RawTx | null>('getTransaction', [s.signature, { encoding: 'jsonParsed', maxSupportedTransactionVersion: 0, commitment: 'finalized' }]).catch(() => null))))
      const gap = part.findIndex((s, k) => !s.err && !txs[k])
      const read = gap < 0 ? part : part.slice(0, gap)
      read.forEach((s, k) => { const tx = txs[k], c = tx && toClaim(s.signature, tx); if (c) claims.push(c); done = s.signature })
      if (gap >= 0) { console.warn('a claim could not be read yet, trying again next time'); break }
    }
    await ctx.runMutation(internal.stats.saveClaims, { claims, readTo: done })
    return { looked: list.length, claims: claims.length, waiting: fresh.length - list.length }
  },
})
