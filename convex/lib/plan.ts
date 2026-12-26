// What the MT5 robot costs, and how a payment is recognised on Solana. Nothing here talks to anyone.
import { FEE_WALLET } from './claim'

/** Dollars, paid in USDC, for each stretch of days. Nothing renews by itself. */
export const PRICE = 29
export const DAYS = 30
/** Free from the robot's first call, once a person. */
export const TRIAL_DAYS = 14
/** Nobody can pay further ahead than this. */
export const AHEAD_DAYS = 100
/** The robot says so in MT5 when there are only this many days left. */
export const SOON_DAYS = 3
export const DAY = 86_400_000
export const USDC = 'EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v'
/** USDC in its smallest units. */
export const micro = (dollars: number) => Math.round(dollars * 1e6)

type Balance = { mint: string; owner?: string; uiTokenAmount: { amount: string } }
export type PaidTx = {
  blockTime?: number | null
  meta: { err: unknown; preTokenBalances?: Balance[] | null; postTokenBalances?: Balance[] | null } | null
  transaction: { message: { accountKeys: { pubkey: string; signer?: boolean }[] } }
}
/**
 * Whether a transaction pays one order: it carries that order's own marker, and it left our fee wallet holding at least the
 * price more in USDC than before. What the transaction says it does isn't looked at, only what it did.
 */
export function readPayment(tx: PaidTx | null, marker: string, amount: number): { from: string; got: number } | null {
  if (!tx?.meta || tx.meta.err !== null || !tx.transaction.message.accountKeys.some(k => k.pubkey === marker)) return null
  const held = (l: Balance[] | null | undefined) => (l ?? []).filter(b => b.owner === FEE_WALLET && b.mint === USDC).reduce((s, b) => s + Number(b.uiTokenAmount.amount), 0)
  const got = held(tx.meta.postTokenBalances) - held(tx.meta.preTokenBalances), from = tx.transaction.message.accountKeys.find(k => k.signer)?.pubkey
  return got >= amount && from ? { from, got } : null
}

/** Paid time is added to whatever is left, the free days included. */
export const extended = (until: number | undefined, now: number) => Math.max(until ?? 0, now) + DAYS * DAY
export const daysLeft = (until: number, now: number) => Math.max(0, Math.ceil((until - now) / DAY))
