/** More markets for practice accounts (convex/wide.ts): indexes, oil, silver, more currencies and more coins, once a day.
 *  Each group's rule was the best of six on prices up to the end of 2021, then checked once on 2022 to 2026: docs/SOLDEX.md,
 *  "More markets". Only coins and indexes made money on both. The others are here because the owner asked to see them trade. */
import type { Nightly, Rule } from './daily'
import type { MarketKind } from './types'

export type Extra = { market: Exclude<MarketKind, 'launchpad'>; group: Group; symbol: string; asks: string; rules: Rule[] }
export type Group = 'index' | 'oil' | 'silver' | 'currency' | 'coin'
const of = (group: Group, market: Extra['market'], rule: Rule, list: Record<string, string>): Extra[] => Object.entries(list).map(([symbol, asks]) => ({ market, group, symbol, asks, rules: [rule] }))
/** Only what's priced in dollars, or in something a dollar buys: the robot can't put a dollar size on the rest. */
export const EXTRA: Extra[] = [
  ...of('coin', 'major', 'trend', { 'SOL/USD': 'SOL-USD', 'BNB/USD': 'BNB-USD', 'XRP/USD': 'XRP-USD', 'DOGE/USD': 'DOGE-USD', 'ADA/USD': 'ADA-USD', 'LTC/USD': 'LTC-USD', 'BCH/USD': 'BCH-USD', 'LINK/USD': 'LINK-USD', 'DOT/USD': 'DOT-USD', 'AAVE/USD': 'AAVE-USD' }),
  ...of('index', 'stock', 'dip', { US500: '^GSPC', USTEC: '^NDX', US30: '^DJI' }),
  ...of('oil', 'stock', 'dip', { USOIL: 'CL=F', UKOIL: 'BZ=F' }),
  ...of('silver', 'forex', 'trend', { 'XAG/USD': 'SI=F' }),
  ...of('currency', 'forex', 'drop', { 'AUD/USD': 'AUDUSD=X', 'NZD/USD': 'NZDUSD=X', 'USD/CAD': 'CAD=X', 'USD/CHF': 'CHF=X', 'USD/MXN': 'MXN=X', 'USD/ZAR': 'ZAR=X' }),
]
/** Each trade is this much of the usual size, a tenth of the account at most, so there's room for many. */
export const WIDE_PART = 0.4
/** What holding costs a year at a broker, on the cautious side. */
const NIGHT: Record<Group, number> = { coin: 0.2, index: 0.066, oil: 0.06, silver: 0.055, currency: 0.02 }
const groups = new Map(EXTRA.map(e => [e.symbol, e.group]))
export const groupOf = (symbol: string) => groups.get(symbol) ?? null
export const wideNights: Nightly = symbol => NIGHT[groups.get(symbol) ?? 'coin']
