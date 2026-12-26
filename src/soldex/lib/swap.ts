// Trading inside ArcSense, through Jupiter's Swap API V2, straight from the visitor's browser.
//
// ArcSense never holds coins or keys: Jupiter builds the transaction, the visitor's wallet signs it, Jupiter lands it.
// What ArcSense adds is checking. Before the wallet is asked to sign, the order must be the trade on screen, the
// transaction must not hand the wallet's coins to anyone, and a trial run on Solana must take no more than the amount
// and deliver at least the minimum. A lost answer is asked for again with the same signed transaction, which Jupiter
// runs once; it is never signed twice.
import type { VersionedTransaction } from '@solana/web3.js'
import { fromBase64 } from '../../../api/_solCore'
import { SOL_MINT } from '../../../convex/lib/market'
import { accounts, simulate, tokenAmount, TOKEN, TOKEN_2022, watched, type Account } from './chain'

const API = 'https://api.jup.ag/swap/v2'
/** The most SOL a trade may cost beyond the SOL it puts in: network fees and the rent of a new token account. */
export const MAX_FEES = 10_000_000n
/** A trade may fill at most this far under its quote. */
const MAX_SLIPPAGE_BPS = 1500
/** Jupiter's own fee is up to 0.5% (coins under a day old). Anything past this is refused. */
const MAX_FEE_BPS = 100

const ADDRESS = /^[1-9A-HJ-NP-Za-km-z]{32,44}$/
const env = (import.meta as unknown as { env?: Record<string, string | undefined> }).env ?? {}
/** ArcSense's referral account at Jupiter. With one, trades pay ArcSense 0.5%; without one, ArcSense takes nothing. */
export const REFERRAL = ADDRESS.test(env.VITE_JUP_REFERRAL_ACCOUNT ?? '') ? env.VITE_JUP_REFERRAL_ACCOUNT! : null
export const REFERRAL_BPS = 50

/** An error whose message is written for the person trading. */
export class SwapError extends Error {}

export type Ask = { inputMint: string; outputMint: string; amount: bigint; taker: string | null; slippageBps: number | null }
export type Order = {
  requestId: string
  inputMint: string
  outputMint: string
  amount: bigint
  out: bigint
  minOut: bigint
  slippageBps: number
  /** How much worse the price is than the market, as a fraction. */
  impact: number
  inUsd: number
  outUsd: number
  feeBps: number
  route: string
  feePayer: string | null
  transaction: string | null
}

const whole = (v: unknown): bigint | null => (/^[0-9]{1,30}$/.test(String(v)) ? BigInt(String(v)) : null)

export function orderUrl(a: Ask, referral = REFERRAL): string {
  const q = new URLSearchParams({ inputMint: a.inputMint, outputMint: a.outputMint, amount: a.amount.toString(), swapMode: 'ExactIn' })
  if (a.taker) q.set('taker', a.taker)
  if (a.slippageBps !== null) q.set('slippageBps', String(a.slippageBps))
  if (referral) { q.set('referralAccount', referral); q.set('referralFee', String(REFERRAL_BPS)) }
  return `${API}/order?${q}`
}

/** Jupiter's reason for building no transaction, in words. */
function whyNot(router: string, code: number, message: string): string {
  if (code === 1) return 'Your balance is too low for this trade.'
  if (code === 2 && router !== 'jupiterz') return 'You need a little more SOL in your wallet for network fees.'
  if (code === 3 && router !== 'jupiterz') return 'This amount is too small to trade.'
  return message ? message.slice(0, 160) : 'Jupiter couldn’t build this trade. Try again.'
}

/** Jupiter's answer, checked against what was asked. */
export function checkOrder(raw: unknown, a: Ask, referral = REFERRAL): Order {
  const refuse = (why: string): never => { throw new SwapError(`ArcSense stopped this trade: ${why}.`) }
  const o = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>
  if (!o.requestId || (!o.inputMint && typeof o.error === 'string')) throw new SwapError(typeof o.error === 'string' ? noRoute(o.error) : 'Jupiter sent an empty answer. Try again.')
  if (o.inputMint !== a.inputMint || o.outputMint !== a.outputMint) refuse('the quote is for different coins')
  if (whole(o.inAmount) !== a.amount || (o.swapMode ?? 'ExactIn') !== 'ExactIn') refuse('the quote is for a different amount')
  const out = whole(o.outAmount) ?? 0n, minOut = whole(o.otherAmountThreshold) ?? 0n
  if (out <= 0n || minOut <= 0n || minOut > out) refuse('the quote doesn’t say what you would receive')
  // Jupiter rounds the minimum down, so exactly 15% can come out one unit past it.
  if ((out - minOut - 1n) * 10_000n > out * BigInt(MAX_SLIPPAGE_BPS)) refuse('it could fill more than 15% under its price')
  if (typeof o.referralAccount === 'string' && o.referralAccount && o.referralAccount !== referral) refuse('it pays someone else a fee')
  const feeBps = Number(o.feeBps ?? 0)
  if (!(feeBps >= 0 && feeBps <= MAX_FEE_BPS)) refuse('its fee is over 1%')
  const transaction = typeof o.transaction === 'string' && o.transaction ? o.transaction : null
  if (a.taker) {
    if (o.taker !== a.taker) refuse('it’s for another wallet')
    if (!transaction) throw new SwapError(whyNot(String(o.router ?? ''), Number(o.errorCode ?? 0), String(o.errorMessage ?? '')))
  }
  const impact = Number(o.priceImpact)
  return {
    requestId: String(o.requestId), inputMint: a.inputMint, outputMint: a.outputMint, amount: a.amount, out, minOut,
    slippageBps: Number(o.slippageBps ?? 0),
    // In percentage points, negative for a loss.
    impact: Number.isFinite(impact) ? Math.max(0, -impact / 100) : 0,
    inUsd: Number(o.inUsdValue) || 0, outUsd: Number(o.outUsdValue) || 0, feeBps,
    route: [...new Set((Array.isArray(o.routePlan) ? o.routePlan : []).map(s => String((s as { swapInfo?: { label?: string } }).swapInfo?.label ?? '')).filter(Boolean))].join(' + ') || 'Jupiter',
    feePayer: typeof o.signatureFeePayer === 'string' ? o.signatureFeePayer : null,
    transaction,
  }
}
const noRoute = (error: string) => (/route|not tradable|no liquidity|failed to get quotes/i.test(error) ? 'Nobody is trading this coin at this size right now.' : error.slice(0, 160))

export async function getOrder(a: Ask, f: typeof fetch = fetch): Promise<Order> {
  let res: Response
  try { res = await f(orderUrl(a), { signal: AbortSignal.timeout(10_000) }) } catch { throw new SwapError('Jupiter didn’t answer. Check your connection and try again.') }
  if (res.status === 429) throw new SwapError('Too many quotes at once. The next one comes in a few seconds.')
  const body: unknown = await res.json().catch(() => null)
  if (!body) throw new SwapError(`Jupiter isn’t available right now (${res.status}).`)
  // On a fast-moving coin Jupiter's automatic slippage can pass ArcSense's limit: ask again, held to the limit.
  if (a.slippageBps === null && Number((body as { slippageBps?: unknown }).slippageBps) > MAX_SLIPPAGE_BPS) return await getOrder({ ...a, slippageBps: MAX_SLIPPAGE_BPS }, f)
  return checkOrder(body, a)
}

// ── The transaction ──────────────────────────────────────────────────

export type Shape = { feePayer: string; signers: string[]; instructions: { program: string; accounts: string[]; data: Uint8Array }[] }

/** What a transaction would do, with its address tables read from Solana. */
export async function shapeOf(tx: VersionedTransaction): Promise<Shape> {
  const { AddressLookupTableAccount } = await import('@solana/web3.js')
  const msg = tx.message
  const statics = msg.staticAccountKeys.map(k => k.toBase58())
  const tables = msg.addressTableLookups
  const writable: string[] = [], readonly: string[] = []
  if (tables.length) {
    const read = await accounts(tables.map(t => t.accountKey.toBase58()))
    tables.forEach((t, i) => {
      const account = read[i]
      if (!account) throw new SwapError('Solana doesn’t have part of this trade yet. Try again.')
      const { addresses } = AddressLookupTableAccount.deserialize(fromBase64(account.data[0]))
      for (const n of t.writableIndexes) writable.push(addresses[n].toBase58())
      for (const n of t.readonlyIndexes) readonly.push(addresses[n].toBase58())
    })
  }
  const keys = [...statics, ...writable, ...readonly]
  return {
    feePayer: statics[0],
    signers: statics.slice(0, msg.header.numRequiredSignatures),
    instructions: msg.compiledInstructions.map(ix => ({ program: keys[ix.programIdIndex], accounts: ix.accountKeyIndexes.map(i => keys[i]), data: ix.data })),
  }
}

/** Why a transaction must not be signed, or null. */
export function txProblem(s: Shape, o: Order, taker: string): string | null {
  if (!s.signers.includes(taker)) return 'your wallet isn’t the one asked to sign it'
  if (s.feePayer !== taker && s.feePayer !== o.feePayer) return 'an unknown wallet is in charge of it'
  for (const ix of s.instructions) {
    if (ix.program !== TOKEN && ix.program !== TOKEN_2022) continue
    // Approve [source, delegate, owner], SetAuthority [account, owner], ApproveChecked [source, mint, delegate, owner].
    const owner = { 4: 2, 6: 1, 13: 3 }[ix.data[0]]
    if (owner !== undefined && ix.accounts[owner] === taker) return 'it would let someone else move your coins'
  }
  return null
}

export type Trial = { before: (Pick<Account, 'lamports' | 'data'> | null)[]; after: (Pick<Account, 'lamports' | 'data'> | null)[]; err: unknown; logs: string[] }

/** Why a trial run isn't the trade on screen, or null. Accounts are in `watched`'s order. */
export function trialProblem(t: Trial, o: Order): string | null {
  if (t.err) {
    const text = JSON.stringify(t.err) + t.logs.join(' ')
    if (/insufficient lamports|InsufficientFundsForRent|insufficient funds/i.test(text)) return 'Your balance is too low for this trade and its network fees.'
    if (/slippage|0x1771|exceeds desired/i.test(text)) return 'The price moved past your slippage limit. Try again, or allow more slippage.'
    return 'This trade would fail on Solana, so it wasn’t sent. Try again in a moment.'
  }
  const sol = (list: Trial['before']) => BigInt(list[0]?.lamports ?? 0)
  const coin = (list: Trial['before'], at: number) => tokenAmount(list[at]?.data[0]) + tokenAmount(list[at + 1]?.data[0])
  const solSpent = sol(t.before) - sol(t.after)
  const paid = o.inputMint === SOL_MINT ? o.amount + MAX_FEES : MAX_FEES
  if (solSpent > paid) return 'This trade would cost more SOL than it should, so it wasn’t sent.'
  if (o.inputMint !== SOL_MINT && coin(t.before, 1) - coin(t.after, 1) > o.amount) return 'This trade would take more coins than you entered, so it wasn’t sent.'
  // SOL coming back arrives net of the trade's own fees.
  const got = o.outputMint === SOL_MINT ? MAX_FEES - solSpent : coin(t.after, 3) - coin(t.before, 3)
  return got < o.minOut ? 'This trade would deliver less than its minimum, so it wasn’t sent.' : null
}

// ── Sending ──────────────────────────────────────────────────────────

/** Jupiter's result codes, in words. */
export function resultText(code: number): string {
  if ([-1, -1004, -1005, -2003].includes(code)) return 'The quote ran out before the trade landed. Nothing was spent; try again.'
  if ([-1000, -2000].includes(code)) return 'The trade didn’t land on Solana. Try again.'
  if (code === -2004) return 'The market maker turned the trade down. Try again.'
  return 'The trade didn’t go through. Try again.'
}

export async function execute(signed: string, requestId: string, f: typeof fetch = fetch, wait = (ms: number) => new Promise(r => setTimeout(r, ms))): Promise<string> {
  for (let i = 0; i < 4; i++) {
    if (i) await wait(1_500 * i)
    let res: Response
    try {
      res = await f(`${API}/execute`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ signedTransaction: signed, requestId }), signal: AbortSignal.timeout(60_000) })
    } catch { continue }
    const j = (await res.json().catch(() => null)) as { status?: string; signature?: string; code?: number } | null
    if (j?.status === 'Success' && j.signature) return j.signature
    if (res.status === 429 || (res.status >= 500 && !j?.code)) continue
    throw new SwapError(resultText(Number(j?.code ?? 0)))
  }
  throw new SwapError('Jupiter stopped answering after you signed. The trade may still have gone through: check your wallet before trying again.')
}

export type Step = 'checking' | 'signing' | 'sending'
export type Signer = { address: string; sign: (tx: Uint8Array) => Promise<Uint8Array>; /** Several at once. Only for wallets that sign without asking their owner. */ signAll?: (txs: Uint8Array[]) => Promise<Uint8Array[]> }

/** Checks, signs and sends one trade. `shown` is the quote on screen: a much worse fresh one stops the trade. */
export async function swap(wallet: Signer, ask: Omit<Ask, 'taker'>, shown: Order, onStep: (s: Step) => void): Promise<{ signature: string; order: Order }> {
  onStep('checking')
  const o = await getOrder({ ...ask, taker: wallet.address })
  if (o.out * 100n < shown.out * 97n) throw new SwapError('The price moved since your quote. Check the new one and try again.')
  const { VersionedTransaction } = await import('@solana/web3.js')
  const tx = VersionedTransaction.deserialize(fromBase64(o.transaction!))
  const problem = txProblem(await shapeOf(tx), o, wallet.address)
  if (problem) throw new SwapError(`ArcSense stopped this trade: ${problem}.`)
  const addresses = await watched(wallet.address, o.inputMint, o.outputMint)
  const before = await accounts(addresses)
  const run = await simulate(tx, addresses)
  const failed = trialProblem({ before, after: run.accounts ?? [], err: run.err, logs: run.logs ?? [] }, o)
  if (failed) throw new SwapError(failed)
  onStep('signing')
  const signed = await wallet.sign(tx.serialize())
  onStep('sending')
  const { Buffer } = await import('buffer')
  return { signature: await execute(Buffer.from(signed).toString('base64'), o.requestId), order: o }
}

// ── Amounts ──────────────────────────────────────────────────────────

/** "1.5" in a coin's smallest units, or null when it isn't an amount. Digits past the coin's decimals are dropped. */
export function toUnits(text: string, decimals: number): bigint | null {
  const m = /^(\d{0,15})(?:\.(\d*))?$/.exec(text.trim())
  if (!m || (!m[1] && !m[2])) return null
  return BigInt((m[1] || '0') + (m[2] ?? '').slice(0, decimals).padEnd(decimals, '0'))
}
export function fromUnits(units: bigint, decimals: number): string {
  const s = units.toString().padStart(decimals + 1, '0')
  const fraction = s.slice(s.length - decimals).replace(/0+$/, '')
  return s.slice(0, s.length - decimals) + (decimals && fraction ? '.' + fraction : '')
}
