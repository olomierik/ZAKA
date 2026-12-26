// Settings the owner changes without a deploy.
//
// SOLSENSE's official token, once it has an address:
//   npx convex run settings:setOfficialToken '{"mint":"<address>"}'
// and to take it down again:
//   npx convex run settings:setOfficialToken '{"mint":""}'
// Add --prod for the production deployment. It's internal: no visitor's page can call it.
import { v } from 'convex/values'
import { internalMutation, query } from './_generated/server'
const isOfficial = (value: string) => /^0x[a-fA-F0-9]{40}$/.test(value)

const KEY = 'officialToken'

export const officialToken = query({
  args: {},
  handler: async ctx => {
    const doc = await ctx.db.query('settings').withIndex('by_key', q => q.eq('key', KEY)).unique()
    return doc?.value || null
  },
})

export const setOfficialToken = internalMutation({
  args: { mint: v.string() },
  handler: async (ctx, { mint }) => {
    const value = mint.trim()
    if (value && !isOfficial(value)) throw new Error('That is not a Robinhood Chain address')
    const doc = await ctx.db.query('settings').withIndex('by_key', q => q.eq('key', KEY)).unique()
    if (doc) await ctx.db.patch(doc._id, { value })
    else await ctx.db.insert('settings', { key: KEY, value })
    return value || 'cleared'
  },
})
