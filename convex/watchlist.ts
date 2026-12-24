// A signed-in person's watchlist. The person is always read from their Privy sign-in, never from an argument.
import { v } from 'convex/values'
import { mutation, query, type MutationCtx } from './_generated/server'
import { isAddress } from './lib/market'

const MAX = 200

async function add(ctx: MutationCtx, userId: string, mint: string, count: number): Promise<boolean> {
  const had = await ctx.db.query('watchlist').withIndex('by_user_mint', q => q.eq('userId', userId).eq('mint', mint)).unique()
  if (had || !isAddress(mint) || count >= MAX) return false
  await ctx.db.insert('watchlist', { userId, mint })
  return true
}

const countOf = async (ctx: MutationCtx, userId: string) =>
  (await ctx.db.query('watchlist').withIndex('by_user', q => q.eq('userId', userId)).take(MAX)).length

export const list = query({
  args: {},
  handler: async ctx => {
    const user = await ctx.auth.getUserIdentity()
    if (!user) return []
    const docs = await ctx.db.query('watchlist').withIndex('by_user', q => q.eq('userId', user.tokenIdentifier)).order('desc').take(MAX)
    return docs.map(d => d.mint)
  },
})

export const set = mutation({
  args: { mint: v.string(), on: v.boolean() },
  handler: async (ctx, { mint, on }) => {
    const user = await ctx.auth.getUserIdentity()
    if (!user) throw new Error('Sign in to save a watchlist')
    const userId = user.tokenIdentifier
    if (on) {
      await add(ctx, userId, mint, await countOf(ctx, userId))
      return
    }
    const had = await ctx.db.query('watchlist').withIndex('by_user_mint', q => q.eq('userId', userId).eq('mint', mint)).unique()
    if (had) await ctx.db.delete(had._id)
  },
})

/** Brings in the coins someone starred in this browser before signing in. */
export const importLocal = mutation({
  args: { mints: v.array(v.string()) },
  handler: async (ctx, { mints }) => {
    const user = await ctx.auth.getUserIdentity()
    if (!user) throw new Error('Sign in to save a watchlist')
    let count = await countOf(ctx, user.tokenIdentifier)
    for (const mint of [...new Set(mints)].slice(0, MAX)) if (await add(ctx, user.tokenIdentifier, mint, count)) count++
  },
})
