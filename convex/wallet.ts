// What a wallet holds, for the portfolio page. Public chain data, read here because Solana's own node refuses browsers.
import { v } from 'convex/values'
import { SOL_RPC_SERVER, PROGRAMS } from '../api/_solCore'
import { action } from './_generated/server'
import { isAddress } from './lib/market'
import { through } from './market'

export type Holding = { mint: string; amount: number }

export const holdings = action({
  args: { address: v.string() },
  handler: async (ctx, { address }): Promise<Holding[]> => {
    if (!isAddress(address)) return []
    return await through(ctx, `holdings:${address}`, 8_000, async () => {
      const lists = await Promise.all([PROGRAMS.token, PROGRAMS.token2022].map(programId => accounts(address, programId)))
      const sum = new Map<string, number>()
      for (const h of lists.flat()) sum.set(h.mint, (sum.get(h.mint) ?? 0) + h.amount)
      return [...sum].map(([mint, amount]) => ({ mint, amount })).slice(0, 300)
    })
  },
})

async function accounts(owner: string, programId: string): Promise<Holding[]> {
  let last: unknown
  for (const url of SOL_RPC_SERVER) {
    try {
      const res = await fetch(url, {
        method: 'POST', headers: { 'content-type': 'application/json' }, signal: AbortSignal.timeout(12_000),
        body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'getTokenAccountsByOwner', params: [owner, { programId }, { encoding: 'jsonParsed', commitment: 'confirmed' }] }),
      })
      type Item = { account: { data: { parsed?: { info?: { mint?: string; tokenAmount?: { uiAmount?: number | null; decimals?: number } } } } } }
      const j = (await res.json()) as { result?: { value?: Item[] }; error?: { message?: string } }
      if (!j.result?.value) throw new Error(j.error?.message ?? `Solana answered ${res.status}`)
      return j.result.value.flatMap(a => {
        const info = a.account.data.parsed?.info
        // One indivisible token is an NFT, not a coin.
        if (!info?.mint || !info.tokenAmount?.uiAmount || (info.tokenAmount.decimals === 0 && info.tokenAmount.uiAmount === 1)) return []
        return [{ mint: info.mint, amount: info.tokenAmount.uiAmount }]
      })
    } catch (e) { last = e }
  }
  throw last
}
