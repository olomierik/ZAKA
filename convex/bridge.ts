// Bridge quotes from Relay. Its API key (RELAY_API_KEY in Convex) stays here: visitors' browsers never see it. The browser
// checks every answer itself before anything is signed (src/soldex/lib/bridge.ts), so it doesn't have to trust this one.
import { v } from 'convex/values'
import { internal } from './_generated/api'
import { action, internalMutation, query } from './_generated/server'
import { isAddress } from './lib/market'

const SOLANA = 792703809, NETWORKS = [8453, 1, 42161, 56]
const OUT = ['11111111111111111111111111111111', 'EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v']
/** Relay allows 50 quotes a minute. */
const PER_MINUTE = 45

/** Whether the bridge is switched on. */
export const ready = query({ args: {}, handler: async () => !!process.env.RELAY_API_KEY })

export const room = internalMutation({
  args: {},
  handler: async (ctx): Promise<boolean> => {
    const now = Date.now(), lease = await ctx.db.query('leases').withIndex('by_key', q => q.eq('key', 'relay')).unique()
    if (!lease) { await ctx.db.insert('leases', { key: 'relay', at: now, count: 1 }); return true }
    const fresh = now - lease.at >= 60_000
    if (!fresh && lease.count >= PER_MINUTE) return false
    await ctx.db.patch(lease._id, fresh ? { at: now, count: 1 } : { count: lease.count + 1 })
    return true
  },
})

/** Relay's answer as text, or why there is none. */
export const quote = action({
  args: { from: v.string(), to: v.string(), network: v.number(), currencyIn: v.string(), currencyOut: v.string(), amount: v.string() },
  handler: async (ctx, a): Promise<{ answer: string } | { error: string }> => {
    const key = process.env.RELAY_API_KEY
    if (!key) return { error: 'off' }
    if (!isAddress(a.from) || !/^0x[0-9a-fA-F]{40}$/.test(a.to) || !NETWORKS.includes(a.network) || !OUT.includes(a.currencyIn) || !/^0x[0-9a-fA-F]{40}$/.test(a.currencyOut) || !/^[1-9]\d{0,19}$/.test(a.amount)) return { error: 'invalid' }
    if (!(await ctx.runMutation(internal.bridge.room, {}))) return { error: 'busy' }
    try {
      const res = await fetch('https://api.relay.link/quote/v3', {
        method: 'POST', headers: { 'content-type': 'application/json', 'x-api-key': key }, signal: AbortSignal.timeout(20_000),
        body: JSON.stringify({ user: a.from, recipient: a.to, originChainId: SOLANA, destinationChainId: a.network, originCurrency: a.currencyIn, destinationCurrency: a.currencyOut, amount: a.amount, tradeType: 'EXACT_INPUT' }),
      })
      const text = await res.text()
      if (res.ok) return text.length < 200_000 ? { answer: text } : { error: 'none' }
      const said = (JSON.parse(text) as { errorCode?: string; message?: string }) ?? {}
      // Never the message itself: only which kind of refusal it was.
      console.warn('Relay refused a quote', res.status, said.errorCode)
      return { error: res.status === 429 ? 'busy' : /TOO_LOW|TOO_SMALL|MINIMUM/i.test(said.errorCode ?? '') ? 'small' : /LIQUIDITY|TOO_HIGH|TOO_LARGE|EXCEED/i.test(said.errorCode ?? '') ? 'large' : 'none' }
    } catch (e) {
      console.warn('Relay didn’t answer', e instanceof Error ? e.name : 'unknown')
      return { error: 'busy' }
    }
  },
})
