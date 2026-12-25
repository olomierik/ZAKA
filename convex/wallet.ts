// What a wallet holds (the portfolio) and what SOL it can claim back (SOL Finder). Public chain data, read here because
// Solana's own node refuses browsers and the free ones refuse these lookups.
import { v } from 'convex/values'
import { SOL_RPC_SERVER, PROGRAMS } from '../api/_solCore'
import { action } from './_generated/server'
import { find, type Found, type RawAccount } from './lib/claim'
import { isAddress } from './lib/market'
import { through } from './market'

export type Holding = { mint: string; amount: number }

// Helius first when HELIUS_API_KEY is set in Convex. The key stays here: visitors' browsers never see it.
const NODES = [...(process.env.HELIUS_API_KEY ? [`https://mainnet.helius-rpc.com/?api-key=${process.env.HELIUS_API_KEY}`] : []), ...SOL_RPC_SERVER]

/** Solana's answer from the first node that gives one. */
export async function solana<T>(method: string, params: unknown[]): Promise<T> {
  let last = 'no node answered'
  for (const url of NODES) {
    try {
      const res = await fetch(url, {
        method: 'POST', headers: { 'content-type': 'application/json' }, signal: AbortSignal.timeout(20_000),
        body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }),
      })
      const j = (await res.json()) as { result?: T; error?: { message?: string } }
      if (j.result !== undefined) return j.result
      last = `${new URL(url).hostname} answered ${res.status} ${j.error?.message ?? ''}`
    } catch (e) {
      // Only the host and the kind of failure: a failed request's own message can carry the address, key included.
      last = `${new URL(url).hostname} failed (${e instanceof Error ? e.name : 'unknown'})`
    }
  }
  throw new Error(`${method}: ${last}`)
}

export const holdings = action({
  args: { address: v.string() },
  handler: async (ctx, { address }): Promise<Holding[]> => {
    if (!isAddress(address)) return []
    return await through(ctx, `holdings:${address}`, 8_000, async () => {
      type Item = { account: { data: { parsed?: { info?: { mint?: string; tokenAmount?: { uiAmount?: number | null; decimals?: number } } } } } }
      const lists = await Promise.all([PROGRAMS.token, PROGRAMS.token2022].map(programId =>
        solana<{ value: Item[] }>('getTokenAccountsByOwner', [address, { programId }, { encoding: 'jsonParsed', commitment: 'confirmed' }])))
      const sum = new Map<string, number>()
      for (const a of lists.flatMap(l => l.value)) {
        const info = a.account.data.parsed?.info
        // One indivisible token is an NFT, not a coin.
        if (!info?.mint || !info.tokenAmount?.uiAmount || (info.tokenAmount.decimals === 0 && info.tokenAmount.uiAmount === 1)) continue
        sum.set(info.mint, (sum.get(info.mint) ?? 0) + info.tokenAmount.uiAmount)
      }
      return [...sum].map(([mint, amount]) => ({ mint, amount })).slice(0, 300)
    })
  },
})

/** The SOL a wallet can claim back from its coin accounts. Null when the address isn't one. */
export const claimable = action({
  args: { address: v.string() },
  handler: async (ctx, { address }): Promise<Found | null> => {
    if (!isAddress(address)) return null
    return await through(ctx, `claim:${address}`, 5_000, async () => {
      const [empty, ...lists] = await Promise.all([
        solana<number>('getMinimumBalanceForRentExemption', [0]),
        ...[PROGRAMS.token, PROGRAMS.token2022].map(programId =>
          solana<{ value: RawAccount[] }>('getTokenAccountsByOwner', [address, { programId }, { encoding: 'base64', commitment: 'confirmed' }])),
      ])
      return find(lists.flatMap(l => l.value), address, empty)
    })
  },
})
