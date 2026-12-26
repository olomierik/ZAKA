'use node'
// The hands of coins.ts: swaps USDC for Bitcoin or Ether and back, in people's own trading wallets. Privy signs, under rules
// that only let the wallet swap through Jupiter (lib/live.ts). Every swap is checked and tried out first, compared with the
// agents' own price, and written down before it leaves. Then only what Solana says happened is believed.
import { v } from 'convex/values'
import { tokenAccounts, tokenAmount } from '../src/soldex/lib/chain'
import { execute, SwapError } from '../src/soldex/lib/swap'
import { internal } from './_generated/api'
import type { Id } from './_generated/dataModel'
import { action, internalAction, type ActionCtx } from './_generated/server'
import { BUY_APART, BUY_SLIP, COINS, quoteProblem, sellApart, sellSlip, SOL_KEEP, USDC } from './lib/coins'
import { movedBy } from './lib/live'
import { accountsOf, ask, me, outcome, signAt, swapFor } from './liveTrader'
import { solana } from './wallet'

type Job = {
  id: Id<'coinTrades'>; state: 'buying' | 'selling'; symbol: string; put: number; units?: string; tries: number; late: boolean; price: number
  sent?: { signature: string; until: number; at: number; kind: 'buy' | 'sell' }; wallet: string; walletId: string; ready: boolean
}
const heldOf = async (wallet: string, mint: string) => (await accountsOf(await tokenAccounts(wallet, mint))).reduce((n, a) => n + tokenAmount(a?.data[0]), 0n)
const solOf = async (wallet: string) => (await solana<{ value: number }>('getBalance', [wallet, { commitment: 'confirmed' }])).value / 1e9

/** Books what a signed swap did, from Solana's own record. */
async function settle(ctx: ActionCtx, job: Job, sent: NonNullable<Job['sent']>, tries: number): Promise<void> {
  const end = await outcome(sent.signature, sent.until, tries)
  if (end === 'waiting') return void (await ctx.runMutation(internal.coins.again, { id: job.id, over: false, note: 'Waiting for Solana to confirm it' }))
  const coin = end === 'gone' ? null : movedBy(end.tx, job.wallet, COINS[job.symbol].mint)
  if (end === 'gone' || !coin || coin.failed) return void (await ctx.runMutation(internal.coins.again, { id: job.id, over: true, note: end === 'gone' ? 'It didn’t reach Solana in time. Trying again.' : 'Solana turned it down. Trying again.' }))
  const dollars = Number(movedBy(end.tx, job.wallet, USDC).units)
  if (sent.kind === 'buy') await ctx.runMutation(internal.coins.bought, { id: job.id, units: coin.units.toString(), spent: -dollars })
  else await ctx.runMutation(internal.coins.sold, { id: job.id, got: Math.max(0, dollars) })
}

async function trade(ctx: ActionCtx, job: Job, side: 'buy' | 'sell', amount: bigint) {
  const mint = COINS[job.symbol].mint, buy = side === 'buy'
  const { order, tx, until } = await swapFor({ inputMint: buy ? USDC : mint, outputMint: buy ? mint : USDC, amount, taker: job.wallet, slippageBps: buy ? BUY_SLIP : sellSlip(job.tries) })
  // Judged by the least it could fill at, not by the hopeful number.
  // With no fresh price of ours, nothing is bought, but a sale goes by Jupiter's own idea of the market: getting out can't wait.
  const price = job.price || (buy ? 0 : order.inUsd / (Number(amount) / 10 ** COINS[job.symbol].decimals))
  const wrong = quoteProblem(job.symbol, side, buy ? amount : order.minOut, buy ? order.minOut : amount, price, (buy ? BUY_APART : sellApart(job.tries)) + order.slippageBps / 10_000)
  if (wrong) throw new SwapError(`Not ${buy ? 'bought' : 'sold'} yet: ${wrong}`)
  const { bytes, signature } = await signAt(job.walletId, job.wallet, tx)
  if (!(await ctx.runMutation(internal.coins.leaving, { id: job.id, kind: side, signature, until }))) { if (buy) await ctx.runMutation(internal.coins.drop, { id: job.id, note: 'Stopped before it was sent' }); return }
  // Whatever Jupiter answers, Solana has the last word.
  await execute(bytes, order.requestId, ask).catch(e => console.warn('jupiter said', e instanceof Error ? e.message : e))
  await settle(ctx, job, { signature, until, at: Date.now(), kind: side }, 8)
}

async function step(ctx: ActionCtx, job: Job) {
  try {
    if (job.sent) return await settle(ctx, job, job.sent, 1)
    if (job.state === 'buying') {
      const no = (note: string) => ctx.runMutation(internal.coins.drop, { id: job.id, note })
      if (job.late) return void (await no('Not bought in time'))
      if (!job.ready) return void (await no('SOLSENSE no longer has permission to trade'))
      const [usdc, sol] = await Promise.all([heldOf(job.wallet, USDC), solOf(job.wallet)])
      if (usdc < BigInt(job.put)) return void (await no('There wasn’t enough USDC in the trading wallet'))
      if (sol < SOL_KEEP) return void (await no('There wasn’t enough SOL in the trading wallet for network costs'))
      return await trade(ctx, job, 'buy', BigInt(job.put))
    }
    const held = await heldOf(job.wallet, COINS[job.symbol].mint), want = BigInt(job.units ?? '0')
    // Its owner moved or sold them.
    if (held === 0n) return void (await ctx.runMutation(internal.coins.sold, { id: job.id, got: 0, left: true }))
    await trade(ctx, job, 'sell', held < want ? held : want)
  } catch (e) {
    console.warn(`coins ${job.state} stopped:`, e instanceof Error ? e.message : e)
    await ctx.runMutation(internal.coins.again, { id: job.id, over: false, note: e instanceof SwapError ? e.message : 'It didn’t work this time. Trying again.' })
  }
}

/** Works through everything that's due, four trades at a time. */
export const work = internalAction({
  args: {},
  handler: async ctx => {
    const until = Date.now() + 4 * 60_000
    while (Date.now() < until) {
      const jobs: Job[] = await ctx.runMutation(internal.coins.take, {})
      if (!jobs.length) return
      await Promise.all(jobs.map(j => step(ctx, j)))
    }
  },
})

/** Goes LIVE, if the trading wallet really holds the money. */
export const start = action({
  args: { usd: v.number(), stop: v.number(), agreed: v.literal(true) },
  handler: async (ctx, { usd, stop }): Promise<{ problem?: string }> => {
    const { owner } = await me(ctx), { purse } = await ctx.runQuery(internal.live.purseOf, { owner })
    if (!purse) return { problem: 'Set up your trading wallet first.' }
    const [usdc, sol] = await Promise.all([heldOf(purse.address, USDC), solOf(purse.address)])
    return await ctx.runMutation(internal.coins.begin, { owner, usd, stop, usdc: Number(usdc), sol })
  },
})
