'use node'
// The hands of real trading: the only file that uses SOLSENSE's keys at Privy. For each trade it gets Jupiter's
// transaction, checks that it's exactly that swap, tries it out, has Privy sign it, and then believes only what Solana
// says happened. A trade never has two signed transactions alive at once, so it can't be bought or sold twice.
//
// Keys, set in Convex and nowhere else: PRIVY_APP_SECRET, PRIVY_SIGNER_ID (the key quorum people allow to trade) and
// PRIVY_SIGNER_KEY (its private key, "wallet-auth:…"). JUPITER_API_KEY is optional and makes room for more trades a minute.
import { createPrivateKey, sign as signBytes } from 'node:crypto'
import { Keypair, PublicKey, SystemProgram, ComputeBudgetProgram, TransactionInstruction, TransactionMessage, VersionedTransaction } from '@solana/web3.js'
import { v } from 'convex/values'
import { base58, fromBase64 } from '../api/_solCore'
import { checkOrder, execute, shapeOf, SwapError, trialProblem, type Ask } from '../src/soldex/lib/swap'
import { tokenAccounts, tokenAmount, type Account } from '../src/soldex/lib/chain'
import { internal } from './_generated/api'
import type { Id } from './_generated/dataModel'
import { action, internalAction, type ActionCtx } from './_generated/server'
import authConfig from './auth.config'
import { STARTS } from './lib/agents'
import {
  BUY_SLIPPAGE, FEE_WALLET, finish, KEEP, LAST_PRICE, LAST_UNITS, MOST_LOST, movedBy, ordered, policyOf, sellSlippage, SOL_MINT, swapProblem, TOKEN, TOKEN_2022, type Landed,
} from './lib/live'
import { isAddress } from './lib/market'
import { solana } from './wallet'

const APP = authConfig.providers[0].applicationID
const PRIVY = 'https://api.privy.io'
const pause = (ms: number) => new Promise(r => setTimeout(r, ms))
const env = (name: string) => { const value = process.env[name]?.trim(); if (!value) throw new Error(`${name} isn’t set`); return value }

// ── Privy ────────────────────────────────────────────────────────────

class Refused extends Error {}
async function privy<T>(method: 'GET' | 'POST', path: string, body?: unknown, signed = false): Promise<T> {
  const url = PRIVY + path, headers: Record<string, string> = { 'privy-app-id': APP, authorization: `Basic ${Buffer.from(`${APP}:${env('PRIVY_APP_SECRET')}`).toString('base64')}` }
  if (body !== undefined) headers['content-type'] = 'application/json'
  if (signed) {
    const key = createPrivateKey({ key: Buffer.from(env('PRIVY_SIGNER_KEY').replace('wallet-auth:', ''), 'base64'), format: 'der', type: 'pkcs8' })
    headers['privy-authorization-signature'] = signBytes('sha256', Buffer.from(ordered({ version: 1, method, url, body, headers: { 'privy-app-id': APP } })), key).toString('base64')
  }
  const res = await fetch(url, { method, headers, signal: AbortSignal.timeout(20_000), ...(body === undefined ? {} : { body: JSON.stringify(body) }) })
  const j = (await res.json().catch(() => null)) as (T & { error?: unknown; code?: unknown }) | null
  if (!res.ok || !j) {
    const why = `Privy answered ${res.status} ${String(j?.code ?? '')} ${typeof j?.error === 'string' ? j.error : ''}`.trim().slice(0, 300)
    throw res.status >= 400 && res.status < 500 && res.status !== 429 ? new Refused(why) : new Error(why)
  }
  return j
}

/** Has Privy sign with someone's trading wallet, under that wallet's rules. */
export async function signAt(walletId: string, wallet: string, tx: VersionedTransaction): Promise<{ bytes: string; signature: string }> {
  const r = await privy<{ data: { signed_transaction: string } }>('POST', `/v1/wallets/${walletId}/rpc`, { method: 'signTransaction', params: { transaction: Buffer.from(tx.serialize()).toString('base64'), encoding: 'base64' } }, true)
  const back = VersionedTransaction.deserialize(fromBase64(r.data.signed_transaction)), signature = back.signatures[0]
  if (Buffer.compare(back.message.serialize(), tx.message.serialize()) !== 0) throw new Error('Privy signed something else')
  if (back.message.staticAccountKeys[0].toBase58() !== wallet || !signature || signature.every(b => b === 0)) throw new Error('Privy didn’t sign for this wallet')
  return { bytes: r.data.signed_transaction, signature: base58(signature) }
}

// ── Solana ───────────────────────────────────────────────────────────

export const accountsOf = async (addresses: string[]) => (await solana<{ value: (Account | null)[] }>('getMultipleAccounts', [addresses, { encoding: 'base64', commitment: 'confirmed' }])).value
const key = (s: string) => new PublicKey(s)
const u8 = (...bytes: number[]) => Buffer.from(bytes)
const blockhash = async () => (await solana<{ value: { blockhash: string; lastValidBlockHeight: number } }>('getLatestBlockhash', [{ commitment: 'confirmed' }])).value
const packed = (wallet: string, hash: string, instructions: TransactionInstruction[]) => new VersionedTransaction(new TransactionMessage({ payerKey: key(wallet), recentBlockhash: hash, instructions }).compileToV0Message())

type Status = { value: ({ err: unknown; confirmationStatus?: string } | null)[] }
/** What became of a signed transaction. `gone` is only said when Solana never saw it and never can. */
export async function outcome(signature: string, until: number, tries: number): Promise<{ tx: Landed } | 'gone' | 'waiting'> {
  for (let i = 0; i < tries; i++) {
    if (i) await pause(1_500)
    const tx = await solana<Landed | null>('getTransaction', [signature, { encoding: 'json', commitment: 'confirmed', maxSupportedTransactionVersion: 0 }]).catch(() => null)
    if (tx?.meta) return { tx }
  }
  if ((await solana<number>('getBlockHeight', [{ commitment: 'finalized' }])) <= until) return 'waiting'
  const last = (await solana<Status>('getSignatureStatuses', [[signature], { searchTransactionHistory: true }])).value[0]
  return last ? 'waiting' : 'gone'
}

// ── Jupiter ──────────────────────────────────────────────────────────

const jupiterKey = () => process.env.JUPITER_API_KEY?.trim()
export const ask: typeof fetch = ((url: string, init?: RequestInit) => fetch(url, { ...init, headers: { ...(init?.headers as Record<string, string>), ...(jupiterKey() ? { 'x-api-key': jupiterKey()! } : {}) } })) as typeof fetch
let free = 0
/** One quote at a time, as fast as Jupiter allows. */
async function turnForQuote() {
  const gap = jupiterKey() ? 1_100 : 2_200, at = Math.max(Date.now(), free)
  free = at + gap
  await pause(at - Date.now())
}

/** A swap ready to sign: from Jupiter, checked, and tried out on Solana. Throws in words when it isn't right. */
export async function swapFor(a: Ask & { taker: string }) {
  await turnForQuote()
  const q = new URLSearchParams({
    inputMint: a.inputMint, outputMint: a.outputMint, amount: a.amount.toString(), swapMode: 'ExactIn', taker: a.taker, slippageBps: String(a.slippageBps),
    // Only Jupiter's own router: its transactions need one signature and use programs Privy's rules allow.
    excludeRouters: 'jupiterz,dflow,okx', priorityFeeLamports: '200000', broadcastFeeType: 'maxCap',
  })
  const res = await ask(`https://api.jup.ag/swap/v2/order?${q}`, { signal: AbortSignal.timeout(15_000) })
  if (res.status === 429) throw new SwapError('Jupiter is busy')
  const raw = (await res.json().catch(() => null)) as { lastValidBlockHeight?: unknown } | null
  const order = checkOrder(raw, a, null), until = Number(raw?.lastValidBlockHeight)
  if (!(until > 0)) throw new SwapError('Jupiter didn’t say how long the trade is good for')
  // With almost no SOL left in the wallet, Jupiter would pay and sign too, and then nothing here could follow the trade.
  if (order.feePayer !== a.taker) throw new SwapError('Add 0.02 SOL to your trading wallet, so it can pay network costs')
  const tx = VersionedTransaction.deserialize(fromBase64(order.transaction!))
  const [wrapped] = await tokenAccounts(a.taker, SOL_MINT)
  const wrong = swapProblem(await shapeOf(tx), a.taker, wrapped, a.inputMint === SOL_MINT ? a.amount : 0n)
  if (wrong) throw new SwapError(`Stopped: ${wrong}`)
  const watched = [a.taker, ...(await tokenAccounts(a.taker, a.inputMint)), ...(await tokenAccounts(a.taker, a.outputMint))]
  const before = await accountsOf(watched)
  const run = (await solana<{ value: { err: unknown; logs: string[] | null; accounts: (Account | null)[] | null } }>('simulateTransaction', [
    Buffer.from(tx.serialize()).toString('base64'), { encoding: 'base64', sigVerify: false, replaceRecentBlockhash: true, commitment: 'confirmed', accounts: { encoding: 'base64', addresses: watched } },
  ])).value
  const failed = trialProblem({ before, after: run.accounts ?? [], err: run.err, logs: run.logs ?? [] }, order)
  if (failed) throw new SwapError(failed)
  return { order, tx, until }
}

// ── One trade, one step ──────────────────────────────────────────────

type Job = {
  id: Id<'liveTrades'>; state: 'buying' | 'selling' | 'last'; mint: string; sol: number; units?: string; spent: number; got: number; fee: number; back: number; tries: number; late: boolean
  sent?: { signature: string; until: number; at: number; kind: 'buy' | 'sell' | 'last' }; wallet: string; walletId: string; ready: boolean
}

/** Books what a sent transaction did. True when there's nothing left to wait for. */
async function settle(ctx: ActionCtx, job: Job, sent: NonNullable<Job['sent']>, tries: number, last = { fee: job.fee, back: job.back }): Promise<void> {
  const end = await outcome(sent.signature, sent.until, tries)
  if (end === 'waiting') return void (await ctx.runMutation(internal.live.again, { id: job.id, over: false, note: 'Waiting for Solana to confirm it' }))
  const moved = end === 'gone' ? null : movedBy(end.tx, job.wallet, job.mint)
  if (!moved || moved.failed) return void (await ctx.runMutation(internal.live.again, { id: job.id, over: true, note: moved ? 'Solana turned it down. Trying again.' : 'It didn’t reach Solana in time. Trying again.' }))
  if (sent.kind === 'buy') await ctx.runMutation(internal.live.bought, { id: job.id, units: moved.units.toString(), spent: -moved.sol })
  else if (sent.kind === 'sell') await ctx.runMutation(internal.live.sold, { id: job.id, got: Math.max(0, moved.sol) })
  else await ctx.runMutation(internal.live.done, { id: job.id, ...last })
}

async function trade(ctx: ActionCtx, job: Job, side: 'buy' | 'sell', a: Ask & { taker: string }) {
  const { order, tx, until } = await swapFor(a)
  if (side === 'buy' && order.inUsd > 0 && order.outUsd < order.inUsd * (1 - MOST_LOST)) throw new SwapError('The price was too far from the market')
  const { bytes, signature } = await signAt(job.walletId, job.wallet, tx)
  if (!(await ctx.runMutation(internal.live.leaving, { id: job.id, kind: side, signature, until }))) { if (side === 'buy') await ctx.runMutation(internal.live.drop, { id: job.id, note: 'Stopped before it was sent' }); return }
  // Whatever Jupiter answers, Solana has the last word.
  await execute(bytes, order.requestId, ask).catch(e => console.warn('jupiter said', e instanceof Error ? e.message : e))
  await settle(ctx, job, { signature, until, at: Date.now(), kind: side }, 8)
}

async function buy(ctx: ActionCtx, job: Job) {
  if (job.late || !job.ready) return void (await ctx.runMutation(internal.live.drop, { id: job.id, note: job.ready ? 'Not bought in time' : 'SOLSENSE no longer has permission to trade' }))
  const amount = BigInt(Math.round(job.sol * 1e9)), { value } = await solana<{ value: number }>('getBalance', [job.wallet, { commitment: 'confirmed' }])
  if (BigInt(value) < amount + BigInt(KEEP * 1e9)) return void (await ctx.runMutation(internal.live.drop, { id: job.id, note: 'Not enough SOL in the trading wallet' }))
  await trade(ctx, job, 'buy', { inputMint: SOL_MINT, outputMint: job.mint, amount, taker: job.wallet, slippageBps: BUY_SLIPPAGE })
}

async function sellIt(ctx: ActionCtx, job: Job) {
  const held = (await accountsOf(await tokenAccounts(job.wallet, job.mint))).reduce((n, a) => n + tokenAmount(a?.data[0]), 0n), want = BigInt(job.units ?? '0')
  // The owner moved or sold them.
  if (held === 0n) return void (await ctx.runMutation(internal.live.sold, { id: job.id, got: 0 }))
  await trade(ctx, job, 'sell', { inputMint: job.mint, outputMint: SOL_MINT, amount: held < want ? held : want, taker: job.wallet, slippageBps: sellSlippage(job.tries) })
}

/** Closes the coin's empty account, so its deposit comes back, and pays SOLSENSE's 5% if the trade made a profit. */
async function last(ctx: ActionCtx, job: Job) {
  const places = await tokenAccounts(job.wallet, job.mint), found = await accountsOf(places)
  const empty = found.flatMap((a, i) => (a && tokenAmount(a.data[0]) === 0n ? [{ account: places[i], program: i ? TOKEN_2022 : TOKEN, lamports: a.lamports }] : []))
  // After a few refusals it leaves the account open, and pays only the fee.
  const close = job.tries < 3 ? empty : [], back = close.reduce((n, c) => n + c.lamports, 0)
  const end = finish(job.spent, job.got, back)
  if (!end.last || job.tries >= 30) return void (await ctx.runMutation(internal.live.done, { id: job.id, back: 0, fee: 0 }))
  const { blockhash: hash, lastValidBlockHeight: until } = await blockhash()
  const tx = packed(job.wallet, hash, [
    ComputeBudgetProgram.setComputeUnitLimit({ units: LAST_UNITS }), ComputeBudgetProgram.setComputeUnitPrice({ microLamports: LAST_PRICE }),
    ...close.map(c => new TransactionInstruction({ programId: key(c.program), data: u8(9), keys: [{ pubkey: key(c.account), isSigner: false, isWritable: true }, { pubkey: key(job.wallet), isSigner: false, isWritable: true }, { pubkey: key(job.wallet), isSigner: true, isWritable: false }] })),
    ...(end.fee ? [SystemProgram.transfer({ fromPubkey: key(job.wallet), toPubkey: key(FEE_WALLET), lamports: end.fee })] : []),
  ])
  const { bytes, signature } = await signAt(job.walletId, job.wallet, tx)
  if (!(await ctx.runMutation(internal.live.leaving, { id: job.id, kind: 'last', signature, until, fee: end.fee, back }))) return
  for (let i = 0; i < 6; i++) {
    await solana<string>('sendTransaction', [bytes, { encoding: 'base64', skipPreflight: true, maxRetries: 3 }]).catch(e => console.warn('not taken yet', e instanceof Error ? e.message : e))
    await pause(2_000)
    const seen = (await solana<Status>('getSignatureStatuses', [[signature]]).catch(() => null))?.value[0]
    if (seen && seen.confirmationStatus !== 'processed') break
  }
  await settle(ctx, job, { signature, until, at: Date.now(), kind: 'last' }, 3, { fee: end.fee, back })
}

async function step(ctx: ActionCtx, job: Job) {
  try {
    if (job.sent) await settle(ctx, job, job.sent, 1)
    else await (job.state === 'buying' ? buy : job.state === 'selling' ? sellIt : last)(ctx, job)
  } catch (e) {
    const note = e instanceof SwapError ? e.message : 'It didn’t work this time. Trying again.'
    console.warn(`live ${job.state} stopped`, e instanceof Error ? e.message : e)
    await ctx.runMutation(internal.live.stuck, { id: job.id, note })
  }
}

/** Works through everything that's due, four trades at a time. */
export const work = internalAction({
  args: {},
  handler: async ctx => {
    const until = Date.now() + 4 * 60_000
    while (Date.now() < until) {
      const jobs: Job[] = await ctx.runMutation(internal.live.take, {})
      if (!jobs.length) return
      await Promise.all(jobs.map(j => step(ctx, j)))
    }
  },
})

// ── Setting up a trading wallet ──────────────────────────────────────

type Linked = { type: string; address?: string; id?: string | null; chain_type?: string; wallet_client_type?: string; wallet_index?: number }
export async function me(ctx: ActionCtx) {
  const user = await ctx.auth.getUserIdentity()
  if (!user) throw new Error('Sign in first')
  return { owner: user.tokenIdentifier, did: user.subject }
}

/** Writes the rules for a person's new trading wallet, and answers with what they're asked to allow. */
export const prepare = action({
  args: { address: v.string() },
  handler: async (ctx, { address }): Promise<{ problem?: string; signer?: string; policy?: string }> => {
    const { owner, did } = await me(ctx)
    const { purse, allowed } = await ctx.runQuery(internal.live.purseOf, { owner })
    if (!allowed) return { problem: 'Live trading isn’t open yet' }
    if (!isAddress(address) || (purse && purse.address !== address)) return { problem: 'Use the trading wallet you already have' }
    const user = await privy<{ linked_accounts: Linked[] }>('GET', `/v1/users/${encodeURIComponent(did)}`)
    const ours = user.linked_accounts.filter(a => a.type === 'wallet' && a.chain_type === 'solana' && a.wallet_client_type === 'privy'), wallet = ours.find(a => a.address === address)
    if (!wallet?.id) return { problem: 'That wallet isn’t one of yours at SOLSENSE' }
    // The everyday wallet is never the one SOLSENSE trades from.
    if (wallet.wallet_index === 0 && ours.length > 1) return { problem: 'Trading needs a wallet of its own' }
    const [wrapped] = await tokenAccounts(address, SOL_MINT)
    const policy = await privy<{ id: string }>('POST', '/v1/policies', policyOf(address, wrapped))
    await ctx.runMutation(internal.live.keepPurse, { owner, address, walletId: wallet.id, policy: policy.id })
    return { signer: env('PRIVY_SIGNER_ID'), policy: policy.id }
  },
})

/**
 * Asks Privy what SOLSENSE may do with the wallet now, then proves it: a payment to a stranger must be refused, and the
 * two shapes of transaction trading needs must be signed. They name a block that never existed, so none can ever land.
 */
export const confirm = action({
  args: {},
  handler: async (ctx): Promise<{ ready: boolean; problem?: string }> => {
    const { owner } = await me(ctx), { purse } = await ctx.runQuery(internal.live.purseOf, { owner })
    if (!purse) return { ready: false, problem: 'Set up your trading wallet first' }
    const no = async (problem?: string) => { await ctx.runMutation(internal.live.setReady, { owner, ready: false }); return { ready: false, ...(problem ? { problem } : {}) } }
    const w = await privy<{ address: string; additional_signers: { signer_id: string; override_policy_ids?: string[] }[] }>('GET', `/v1/wallets/${purse.walletId}`)
    const ours = w.additional_signers.find(s => s.signer_id === env('PRIVY_SIGNER_ID'))
    if (!ours) return await no()
    if (w.address !== purse.address || ours.override_policy_ids?.length !== 1 || ours.override_policy_ids[0] !== purse.policy) return await no('The wallet’s safety rules aren’t in place. Set it up again.')
    const never = base58(new Uint8Array(32).fill(7)), stranger = Keypair.generate().publicKey, [wrapped] = await tokenAccounts(purse.address, SOL_MINT)
    const pay = (to: PublicKey, lamports: number) => SystemProgram.transfer({ fromPubkey: key(purse.address), toPubkey: to, lamports })
    const token = (byte: number, ...keys: [string, boolean, boolean][]) => new TransactionInstruction({ programId: key(TOKEN), data: u8(byte), keys: keys.map(([k, isSigner, isWritable]) => ({ pubkey: key(k), isSigner, isWritable })) })
    const signs = (...list: TransactionInstruction[]) => signAt(purse.walletId, purse.address, packed(purse.address, never, list)).then(() => true, e => { if (e instanceof Refused) return false; throw e })
    const budget = ComputeBudgetProgram.setComputeUnitLimit({ units: 1_000 })
    if (await signs(budget, pay(stranger, 1))) { console.error('live: Privy signed a payment to a stranger'); return await no('The wallet’s safety rules didn’t hold, so live trading stays off. Tell us about this.') }
    if (!(await signs(budget, pay(key(FEE_WALLET), 1)))) { console.error('live: the fee is refused by the rules'); return await no('The wallet’s rules are too strict to trade. Tell us about this.') }
    if (!(await signs(budget, pay(key(wrapped), 1), token(17, [wrapped, false, true]), token(9, [wrapped, false, true], [purse.address, false, true], [purse.address, true, false])))) { console.error('live: wrapping SOL is refused by the rules'); return await no('The wallet’s rules are too strict to trade. Tell us about this.') }
    await ctx.runMutation(internal.live.setReady, { owner, ready: true })
    return { ready: true }
  },
})

/** Turns an agent or a copy live, if the trading wallet really holds the money. */
export const start = action({
  args: { agent: v.id('agents'), usd: v.union(...STARTS.map(n => v.literal(n))), agreed: v.literal(true) },
  handler: async (ctx, { agent, usd }): Promise<{ problem?: string }> => {
    const { owner } = await me(ctx), { purse } = await ctx.runQuery(internal.live.purseOf, { owner })
    if (!purse) return { problem: 'Set up your trading wallet first' }
    const { value } = await solana<{ value: number }>('getBalance', [purse.address, { commitment: 'confirmed' }])
    return await ctx.runMutation(internal.live.begin, { owner, agent, usd, balance: value / 1e9 })
  },
})
