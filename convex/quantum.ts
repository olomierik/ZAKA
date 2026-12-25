// Quantum keys that wallets have linked on Solana. Solana is the record; this keeps a copy so a busy wallet's key is still
// found once it's far back in its history.
import { v } from 'convex/values'
import { internal } from './_generated/api'
import { action, internalMutation, internalQuery, query } from './_generated/server'
import { isAddress } from './lib/market'
import { rootIn, toKey, type QuantumKey, type RawMemoTx } from './lib/quantum'
import { through } from './market'
import { solana } from './wallet'

const WALLETS = 'quantumWallets'
/** Memos looked into per wallet. Someone else can mention a wallet in a memo; those are read and thrown away. */
const MOST = 10

export const save = internalMutation({
  args: { keys: v.array(v.object({ wallet: v.string(), root: v.string(), signature: v.string(), at: v.number() })) },
  handler: async (ctx, { keys }) => {
    for (const k of keys) {
      if (await ctx.db.query('quantumKeys').withIndex('by_signature', q => q.eq('signature', k.signature)).unique()) continue
      const known = await ctx.db.query('quantumKeys').withIndex('by_wallet_at', q => q.eq('wallet', k.wallet)).first()
      await ctx.db.insert('quantumKeys', k)
      if (known) continue
      const doc = await ctx.db.query('settings').withIndex('by_key', q => q.eq('key', WALLETS)).unique()
      if (doc) await ctx.db.patch(doc._id, { value: String(Number(doc.value) + 1) })
      else await ctx.db.insert('settings', { key: WALLETS, value: '1' })
    }
  },
})

export const saved = internalQuery({
  args: { address: v.string() },
  handler: async (ctx, { address }): Promise<QuantumKey[]> => {
    const list = await ctx.db.query('quantumKeys').withIndex('by_wallet_at', q => q.eq('wallet', address)).order('desc').take(20)
    return list.map(({ wallet, root, signature, at }) => ({ wallet, root, signature, at }))
  },
})

/** Wallets that have linked a key. */
export const count = query({
  args: {},
  handler: async ctx => Number((await ctx.db.query('settings').withIndex('by_key', q => q.eq('key', WALLETS)).unique())?.value ?? 0),
})

/** The keys a wallet has linked, newest first, read from Solana. */
export const keysOf = action({
  args: { address: v.string() },
  handler: async (ctx, { address }): Promise<QuantumKey[]> => {
    if (!isAddress(address)) return []
    return await through(ctx, `quantum:${address}`, 4_000, async () => {
      const list = await solana<{ signature: string; err: unknown; memo: string | null }[]>('getSignaturesForAddress', [address, { limit: 1000, commitment: 'confirmed' }])
      const known = new Set((await ctx.runQuery(internal.quantum.saved, { address })).map((k: QuantumKey) => k.signature))
      const fresh = list.filter(s => !s.err && s.memo && rootIn(s.memo) && !known.has(s.signature)).slice(0, MOST)
      const keys = (await Promise.all(fresh.map(async s => {
        const tx = await solana<RawMemoTx | null>('getTransaction', [s.signature, { encoding: 'jsonParsed', maxSupportedTransactionVersion: 0, commitment: 'confirmed' }])
        const key = tx && toKey(s.signature, tx)
        return key?.wallet === address ? [key] : []
      }))).flat()
      if (keys.length) await ctx.runMutation(internal.quantum.save, { keys })
      return await ctx.runQuery(internal.quantum.saved, { address })
    })
  },
})
