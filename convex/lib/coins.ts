// The seven agents with real money in someone's own trading wallet: Bitcoin and Ether, bought with their USDC on Solana.
// The sums and rules only; nothing here talks to anyone. Every amount is in millionths of a dollar unless a name says otherwise.
import { USDC } from './plan'

/** What the agents' two crypto markets are on Solana. cbBTC is issued by Coinbase, ETH by Wormhole's Portal bridge. */
export const COINS: Record<string, { mint: string; decimals: number; name: string; what: string }> = {
  'BTC/USD': { mint: 'cbbtcf3aa214zXHbiAZQwf4122FBYbraNdFqgw4iMij', decimals: 8, name: 'Bitcoin', what: 'cbBTC' },
  'ETH/USD': { mint: '7vfCXTUXx5WJV5JADk17DUJ4ksgau7utNKj4b963voxs', decimals: 8, name: 'Ether', what: 'ETH' },
}
export const DOLLAR = 1_000_000
/** What somebody may start with, in dollars. Small on purpose while this is new. */
export const START = { min: 50, max: 5_000 } as const
/** Loss limits, in % of what they started with. */
export const STOPS = [10, 20, 30] as const
/** The smallest trade worth making, in dollars. */
export const SMALLEST = 5
/** SOL the trading wallet needs before starting, for network costs, and before each buy. A trade uses far less. */
export const SOL_START = 0.02, SOL_KEEP = 0.01
/** The largest part of the money in one trade. The agents' own limit is a quarter. */
export const MOST = 0.3
/** People who may be live at once, so everyone's trades go out within minutes of the agents'. */
export const PLACES = 200
/** A buy that hasn't happened this long after the agents' is dropped. */
export const LATE = 3_600_000
/** Prices older than this aren't used to judge anybody's loss limit. */
export const STALE = 45 * 60_000

/** How far a trade may fill under its quote, in 1/100 of a percent, and under our own price, as a fraction. Getting out matters most, so each failed sale allows more. */
export const BUY_SLIP = 50, BUY_APART = 0.02
export const sellSlip = (tries: number) => [50, 100, 200, 300][Math.min(tries, 3)]
export const sellApart = (tries: number) => (tries < 5 ? 0.03 : 0.1)
export const wait = (tries: number) => Math.min(10 * 60_000, 8_000 * 2 ** Math.min(tries, 7))

export type Line = { state: string; symbol: string; put: number; units?: string; spent?: number; price: number }
const coinsOf = (t: Pick<Line, 'symbol' | 'units'>) => Number(t.units ?? '0') / 10 ** COINS[t.symbol].decimals
/** What an open trade would fetch at a price. A buy still on its way counts as the money set aside for it. */
export const worthOf = (t: Line, price: number | undefined) => (t.state === 'buying' ? t.put : Math.round(coinsOf(t) * (price ?? t.price) * DOLLAR))
export const total = (cash: number, open: Line[], prices: Record<string, number>) => cash + open.reduce((s, t) => s + worthOf(t, prices[t.symbol]), 0)

/** What to put into a trade: the agents' share of the money, whole cents, never more than there is or a third of it. Zero: too small. */
export function sizeOf(share: number, cash: number, worth: number): number {
  if (!(share > 0) || share > MOST) return 0
  const put = Math.floor(Math.min(share * worth, cash) / 10_000) * 10_000
  return put >= SMALLEST * DOLLAR ? put : 0
}
export const pastLimit = (start: number, stop: number, worth: number) => worth <= start * (1 - stop / 100)

/** Why a quote is too far from the agents' own price to take, or null. `usdc` and `units` are the two sides of the swap. */
export function quoteProblem(symbol: string, side: 'buy' | 'sell', usdc: bigint, units: bigint, price: number, apart: number): string | null {
  if (!(price > 0)) return 'we have no fresh price to compare with'
  const paid = Number(usdc) / DOLLAR, fair = (Number(units) / 10 ** COINS[symbol].decimals) * price, off = side === 'buy' ? 1 - fair / paid : 1 - paid / fair
  if (!Number.isFinite(off) || off > apart) return `the price was ${Number.isFinite(off) ? (off * 100).toFixed(1) + '% ' : ''}worse than the market`
  // Far better than the market means one of the two prices is wrong.
  return off < -0.03 ? 'its price didn’t match the market' : null
}

/** Why someone can't start, or null. `usdc` and `sol` are what the trading wallet holds. */
export function startProblem(usd: number, usdc: number, sol: number): string | null {
  if (!Number.isInteger(usd) || usd < START.min || usd > START.max) return `Start with $${START.min} to $${START.max.toLocaleString('en-US')}, in whole dollars.`
  if (usdc < usd * DOLLAR) return `Your trading wallet has ${(Math.floor(usdc / 10_000) / 100).toFixed(2)} USDC. Send it at least ${usd}, or start with less.`
  return sol < SOL_START ? `Your trading wallet also needs ${SOL_START} SOL for Solana’s network costs.` : null
}
export { USDC }
