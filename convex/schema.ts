import { defineSchema, defineTable } from 'convex/server'
import { v } from 'convex/values'

export const windows = v.object({ m5: v.number(), h1: v.number(), h6: v.number(), h24: v.number() })

const rowFields = {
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
}
export const row = v.object({ ...rowFields, launchpad: v.optional(v.string()) })
export const launchRow = v.object({
  ...rowFields,
  launchpad: v.string(),
  stage: v.union(v.literal('new'), v.literal('final'), v.literal('graduated')),
  progress: v.optional(v.number()),
  graduatedAt: v.optional(v.number()),
  holders: v.optional(v.number()),
})
/** Where a coin came from. `launchpad` is empty for a coin from none. */
export const origin = v.object({ mint: v.string(), launchpad: v.string(), graduatedAt: v.number(), holders: v.number(), icon: v.optional(v.string()) })

export default defineSchema({
  // The whole screener is one document, so every visitor shares one cached read of it.
  boards: defineTable({ key: v.string(), rows: v.array(row), updatedAt: v.number() }).index('by_key', ['key']),
  // The three launchpad lists, one document.
  launches: defineTable({ rows: v.array(launchRow), updatedAt: v.number() }),
  origins: defineTable({ mint: v.string(), launchpad: v.string(), graduatedAt: v.number(), holders: v.number(), icon: v.optional(v.string()), at: v.number() })
    .index('by_mint', ['mint'])
    .index('by_at', ['at']),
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
  // The analytics page (stats.ts). A visitor is a random number from one browser, with the last day it came.
  visitors: defineTable({ key: v.string(), day: v.string(), checked: v.boolean(), pressed: v.boolean() }).index('by_key', ['key']),
  days: defineTable({ day: v.string(), visitors: v.number(), claims: v.number(), lamports: v.number() }).index('by_day', ['day']),
  // How pressing Claim went, by day and wallet app. Kept for ourselves: read it with `convex data tries`.
  tries: defineTable({ day: v.string(), app: v.string(), end: v.string(), count: v.number() }).index('by_day_app_end', ['day', 'app', 'end']),
  // One document. `own` numbers are the fee wallet's own claims, kept out of the others.
  totals: defineTable({
    visitors: v.number(), checked: v.number(), pressed: v.number(), claims: v.number(), wallets: v.number(), lamports: v.number(), fees: v.number(),
    ownClaims: v.number(), ownLamports: v.number(), since: v.number(), readAt: v.number(),
    // Claims that came through a share link, and what the people who shared them were paid.
    sharedClaims: v.optional(v.number()), shared: v.optional(v.number()),
  }),
  // Quantum keys wallets have linked, copied from Solana.
  quantumKeys: defineTable({ wallet: v.string(), root: v.string(), signature: v.string(), at: v.number() }).index('by_wallet_at', ['wallet', 'at']).index('by_signature', ['signature']),
  // What each share link has earned.
  sharers: defineTable({ wallet: v.string(), claims: v.number(), lamports: v.number() }).index('by_wallet', ['wallet']),
  claims: defineTable({ signature: v.string(), wallet: v.string(), lamports: v.number(), fee: v.number(), accounts: v.number(), at: v.number(), own: v.boolean(), sharer: v.optional(v.string()), shared: v.optional(v.number()) })
    .index('by_signature', ['signature'])
    .index('by_wallet', ['wallet'])
    .index('by_own_at', ['own', 'at']),
})
