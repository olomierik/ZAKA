// Trading at someone's own broker: what both kinds of connection have in common, and the sums. Nothing here talks to anyone.
import type { MarketKind } from '../../src/core/types'

/** Only dollar accounts for now: every size is worked out in dollars. */
export const CURRENCY = 'USD'
/** A buy later than this after the agents' own is left alone: the price they chose has gone. */
export const LATE = 3 * 3_600_000
/** How far a broker's price may be from ours before we doubt it's the same thing. */
export const APART = 0.03
/** Every order carries this number (MetaTrader) or this label (cTrader), so we never touch a trade a person made. */
export const MAGIC = 707_2026

export type Account = { demo: boolean; currency: string; balance: number; equity: number; login: string; broker: string; trades: boolean }
/** Sizes are in units: euros, ounces, shares, coins. */
export type Spec = { min: number; step: number; max: number; open: boolean }
export type Held = { id: string; symbol: string; units: number; buy: boolean; price: number; profit: number; tag: string; ours: boolean; at: number }
/** `sure`: the broker definitely didn't do it. `again`: worth another try. */
export type Result = { ok: true; id?: string; price?: number; pnl?: number } | { ok: false; sure: boolean; again: boolean; why: string }
export interface Hands {
  account(): Promise<Account>
  symbols(): Promise<string[]>
  spec(symbol: string): Promise<Spec>
  price(symbol: string): Promise<{ bid: number; ask: number } | null>
  held(): Promise<Held[]>
  buy(symbol: string, units: number, tag: string): Promise<Result>
  sell(position: Held, units: number): Promise<Result>
  close(): void
}
/** Something is wrong with the connection itself, said in words a person can use. `gone`: it has to be made again. */
export class Broken extends Error { constructor(message: string, public gone = false) { super(message) } }

const NAMES: Record<string, string[]> = { 'XAU/USD': ['XAUUSD', 'GOLD'] }
/** Brokers add their own endings: EURUSDm, EURUSD.a, AAPL.US, #AAPL. Futures (XAUUSD-F, GOLD.Z6) are something else. */
const ending = (rest: string) => rest === '' || /^[a-z]{1,5}$/.test(rest) || /^[+!#]$/.test(rest) || /^[._-][A-Za-z0-9]{1,6}$/.test(rest) && !/^[._-](F|FUT|[FGHJKMNQUVXZ]\d{1,2})$/i.test(rest)
/** What a broker calls one of our markets, or null if it doesn't offer it. */
export function pickSymbol(ours: string, theirs: string[]): string | null {
  const names = NAMES[ours] ?? [ours.replace('/', '')]
  for (const name of names) {
    const fits = theirs.flatMap(t => { const bare = t.replace(/^#/, '').replace(/[/\s]/g, ''); return bare.startsWith(name) && ending(bare.slice(name.length)) ? [{ t, n: t.length }] : [] })
    if (fits.length) return fits.sort((a, b) => a.n - b.n || (a.t < b.t ? -1 : 1))[0].t
  }
  return null
}

/** Dollars in one unit: a dollar for USD/JPY, else the price. */
export const unitUsd = (symbol: string, price: number) => (symbol.startsWith('USD/') ? 1 : price)
/** Whole steps only, always rounded down, so a trade is never bigger than the agents chose. */
export function unitsFor(usd: number, symbol: string, price: number, spec: Spec): number {
  const units = Math.min(usd / unitUsd(symbol, price), spec.max), steps = Math.floor(units / spec.step + 1e-9)
  const n = Number((steps * spec.step).toFixed(8))
  return n >= spec.min - 1e-9 && n > 0 ? n : 0
}
export const near = (ours: number, theirs: number) => ours > 0 && theirs > 0 && Math.abs(theirs / ours - 1) <= APART

/** Why an account can't be used, or null. A real-money one is told apart from the rest: it's forgotten straight away. */
export function accountProblem(a: Account): { why: string; real: boolean } | null {
  if (!a.demo) return { real: true, why: 'That’s a real-money account. Only demo accounts can be connected, so we’ve removed it and placed nothing on it.' }
  if (a.currency !== CURRENCY) return { real: false, why: `This demo account is in ${a.currency}. Only dollar (USD) accounts work for now. Make a USD demo account and connect that one.` }
  if (!a.trades) return { real: false, why: 'This login can only look, not trade. Connect again with the main trading password, not the investor one.' }
  return null
}
export const serverOk = (s: string) => /^[A-Za-z0-9][A-Za-z0-9 ._\-()&]{2,59}$/.test(s)
/** Enough of an account number for its owner to know it. */
export const masked = (login: string) => (login.length > 3 ? '•••' + login.slice(-3) : '•••')

export type Follow = { id: string; symbol: string; market: Exclude<MarketKind, 'launchpad'>; side: 'buy' | 'sell'; at: number; share: number }
