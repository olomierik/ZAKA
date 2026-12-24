import { defineSchema, defineTable } from 'convex/server'
import { v } from 'convex/values'

export const windows = v.object({ m5: v.number(), h1: v.number(), h6: v.number(), h24: v.number() })

export const row = v.object({
  mint: v.string(),
  pair: v.string(),
  dex: v.string(),
  name: v.string(),
  symbol: v.string(),
  quote: v.string(),
  icon: v.optional(v.string()),
  price: v.number(),
  change: windows,
  volume: windows,
  buys: windows,
  sells: windows,
  liquidity: v.number(),
  marketCap: v.number(),
  createdAt: v.number(),
  boosts: v.number(),
})

export default defineSchema({
  // The whole screener is one document, so every visitor shares one cached read of it.
  boards: defineTable({ key: v.string(), rows: v.array(row), updatedAt: v.number() }).index('by_key', ['key']),
  // When a refresh last started, and how many upstream calls this minute has used. Kept out of `boards` so that taking
  // a lease doesn't re-send the board to everyone.
  leases: defineTable({ key: v.string(), at: v.number(), count: v.number() }).index('by_key', ['key']),
  // Short-lived upstream answers (candles, trades, a coin's page), as JSON.
  cache: defineTable({ key: v.string(), json: v.string(), expiresAt: v.number() })
    .index('by_key', ['key'])
    .index('by_expiry', ['expiresAt']),
  watchlist: defineTable({ userId: v.string(), mint: v.string() })
    .index('by_user', ['userId'])
    .index('by_user_mint', ['userId', 'mint']),
  settings: defineTable({ key: v.string(), value: v.string() }).index('by_key', ['key']),
})
