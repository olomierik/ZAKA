/** More markets for practice accounts (convex/wide.ts): indexes, oil, silver, more currencies and more coins, once a day.
 *  Each group's rule was the best of six on prices up to the end of 2021, then checked once on 2022 to 2026: docs/SOLDEX.md,
 *  "More markets". Only coins and indexes made money on both. The others are here because the owner asked to see them trade. */
import type { Nightly, Rule } from './daily'
import type { MarketKind } from './types'

export type Extra = { market: Exclude<MarketKind, 'launchpad'>; group: Group; symbol: string; asks: string; rules: Rule[]; /** What it's priced in, when that isn't dollars. Only robots from version 3 can size those. */ quote?: string }
export type Group = 'index' | 'oil' | 'silver' | 'currency' | 'coin'
const of = (group: Group, market: Extra['market'], rule: Rule, list: Record<string, string>): Extra[] => Object.entries(list).map(([symbol, asks]) => ({ market, group, symbol, asks, rules: [rule] }))
const priced = (quote: string, list: Extra[]) => list.map(e => ({ ...e, quote }))
export const EXTRA: Extra[] = [
  ...of('coin', 'major', 'trend', { 'SOL/USD': 'SOL-USD', 'BNB/USD': 'BNB-USD', 'XRP/USD': 'XRP-USD', 'DOGE/USD': 'DOGE-USD', 'ADA/USD': 'ADA-USD', 'LTC/USD': 'LTC-USD', 'BCH/USD': 'BCH-USD', 'LINK/USD': 'LINK-USD', 'DOT/USD': 'DOT-USD', 'AAVE/USD': 'AAVE-USD' }),
  ...of('index', 'stock', 'dip', { US500: '^GSPC', USTEC: '^NDX', US30: '^DJI' }),
  ...of('oil', 'stock', 'dip', { USOIL: 'CL=F', UKOIL: 'BZ=F' }),
  ...of('silver', 'forex', 'trend', { 'XAG/USD': 'SI=F' }),
  ...of('currency', 'forex', 'drop', { 'AUD/USD': 'AUDUSD=X', 'NZD/USD': 'NZDUSD=X', 'USD/CAD': 'CAD=X', 'USD/CHF': 'CHF=X', 'USD/MXN': 'MXN=X', 'USD/ZAR': 'ZAR=X' }),
  ...priced('EUR', of('index', 'stock', 'dip', { DE30: '^GDAXI', FR40: '^FCHI', STOXX50: '^STOXX50E' })),
  ...priced('GBP', of('index', 'stock', 'dip', { UK100: '^FTSE' })), ...priced('JPY', of('index', 'stock', 'dip', { JP225: '^N225' })),
  ...priced('AUD', of('index', 'stock', 'dip', { AUS200: '^AXJO' })), ...priced('HKD', of('index', 'stock', 'dip', { HK50: '^HSI' })),
  ...priced('JPY', of('currency', 'forex', 'drop', { 'EUR/JPY': 'EURJPY=X', 'GBP/JPY': 'GBPJPY=X', 'AUD/JPY': 'AUDJPY=X', 'CAD/JPY': 'CADJPY=X' })),
  ...priced('GBP', of('currency', 'forex', 'drop', { 'EUR/GBP': 'EURGBP=X' })), ...priced('CHF', of('currency', 'forex', 'drop', { 'EUR/CHF': 'EURCHF=X' })), ...priced('AUD', of('currency', 'forex', 'drop', { 'EUR/AUD': 'EURAUD=X' })),
]
const quotes = new Map(EXTRA.flatMap(e => (e.quote ? [[e.symbol, e.quote] as const] : [])))
export const quoteOfExtra = (symbol: string) => quotes.get(symbol) ?? 'USD'
/** Dollars in one of another currency, from our own prices. Null when we can't tell. */
export function dollarsIn(currency: string, p: Record<string, number>): number | null {
  if (currency === 'USD') return 1
  if (currency === 'HKD') return 1 / 7.8 // Held there by Hong Kong since 1983.
  const up = p[currency + '/USD'], down = p['USD/' + currency]
  return up > 0 ? up : down > 0 ? 1 / down : null
}
/** Each trade is this much of the usual size, a tenth of the account at most, so there's room for many. */
export const WIDE_PART = 0.4
/** What holding costs a year at a broker, on the cautious side. */
const NIGHT: Record<Group, number> = { coin: 0.2, index: 0.066, oil: 0.06, silver: 0.055, currency: 0.02 }
const groups = new Map(EXTRA.map(e => [e.symbol, e.group]))
export const groupOf = (symbol: string) => groups.get(symbol) ?? null
export const wideNights: Nightly = symbol => NIGHT[groups.get(symbol) ?? 'coin']
