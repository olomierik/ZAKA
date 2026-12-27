// The SOLSENSE robot: a small Expert Advisor in someone's own MetaTrader 5 (public/robot/SOLSENSE.mq5). It says how the
// account stands and does what it's told; everything worth deciding is decided here, so the agents can change without
// anyone downloading it again. This file has the sums and the words both sides use. Nothing here talks to anyone.
import type { MarketKind } from '../../src/core/types'
import { PLAYS, type Play } from '../../src/core/gold'
import { dollarsIn, quoteOfExtra } from '../../src/core/wide'

/** What the robot's first line says it speaks. Older than OLDEST: it's asked to be downloaded again. */
export const OLDEST = 1
/** Real money needs a robot at least this new: older ones have no RealMoney setting. */
export const REAL_SINCE = 2
/** Markets that aren't priced in dollars need a robot at least this new: older ones can't size them, and watch 40 at most. */
export const ANY_MONEY_SINCE = 3
/** Gold by the hour is inside the robot from this version on. */
export const GOLD_SINCE = 4
/** Loss limits somebody can pick, in % of the money they let the agents use. */
export const STOPS = [10, 20, 30] as const
/** Only dollar accounts for now: every size is worked out in dollars. */
export const CURRENCY = 'USD'
/** A buy later than this after the agents' own is left alone: the price they chose has gone. */
export const LATE = 3 * 3_600_000
/** How far a broker's price may be from ours before we doubt it's the same thing. */
export const APART = 0.03
/** The longest message a robot may send. Its first one lists every symbol its broker has. */
export const LONGEST = 400_000

export type Account = { kind: string; currency: string; balance: number; equity: number; login: string; broker: string; server: string; hedge: boolean; trades: boolean; algo: boolean; /** RealMoney in the robot’s settings: the most, in dollars, the agents may hold on a real account. */ limit: number }
export type Price = { bid: number; ask: number; lot: number; min: number; step: number; max: number; open: boolean; /** The broker lists it but lets nobody buy it. */ dead?: boolean; /** What the robot says one lot is worth in dollars (from version 3). */ usd?: number }
export type Held = { ticket: string; name: string; lots: number; price: number; profit: number; tag: string }
export type Hello = { version: number; run: string; account: Account; names: string[] | null; prices: Record<string, Price>; held: Held[]; done: { tag: string; price: number; pnl: number }[]; no: { tag: string; code: number }[]; gold: { held: GoldHeld[]; done: GoldDone[]; why?: string } }
/** Gold by the hour, as the robot tells it: what it holds, and what finished in the last ten days. */
export type GoldHeld = { id: string; play: Play; side: 1 | -1; lots: number; price: number; profit: number }
export type GoldDone = { id: string; play: Play; side: 1 | -1; lots: number; price: number; exit: number; pnl: number; at: number }

const TAG = /^[a-z2-9]{8}$/, clean = (s: string, n: number) => s.replace(/[\u0000-\u001f\u007f]/g, '').trim().slice(0, n)
/** Reads what a robot said: one thing a line, its parts split by “|”. Null when it isn't from a robot of ours. */
export function readHello(text: string): Hello | null {
  if (text.length > LONGEST) return null
  const lines = text.split(/\r?\n/).filter(Boolean).map(l => l.split('|'))
  if (lines[0]?.[0] !== 'HELLO' || lines[1]?.[0] !== 'ACCOUNT' || lines[1].length < 11) return null
  const version = Number(lines[0][1]), run = lines[0][2] ?? '', a = lines[1], out: Hello = {
    version, run, names: null, prices: {}, held: [], done: [], no: [], gold: { held: [], done: [] },
    account: { kind: a[1], currency: clean(a[2], 8), balance: Number(a[3]), equity: Number(a[4]), login: clean(a[5], 20), broker: clean(a[6], 60), server: clean(a[7], 60), hedge: a[8] === 'hedge', trades: a[9] === '1', algo: a[10] === '1', limit: Number(a[11]) > 0 && Number(a[11]) < 1e9 ? Number(a[11]) : 0 },
  }
  if (!Number.isInteger(version) || !/^\d{1,12}$/.test(run) || !/^\d{1,20}$/.test(out.account.login) || !Number.isFinite(out.account.balance) || !Number.isFinite(out.account.equity)) return null
  for (const [what, ...f] of lines.slice(2)) {
    const n = (i: number) => (f[i] === undefined || f[i] === '' ? NaN : Number(f[i])), fine = (...x: number[]) => x.every(Number.isFinite)
    if (what === 'SYMBOLS') out.names = [...(out.names ?? []), ...f.filter(Boolean)].slice(0, 20_000)
    else if (what === 'PRICE' && fine(n(1), n(2), n(3), n(4), n(5), n(6)) && n(3) > 0 && n(5) > 0) out.prices[f[0]] = { bid: n(1), ask: n(2), lot: n(3), min: n(4), step: n(5), max: n(6), open: f[7] === '1', ...(f[7] === '2' ? { dead: true } : {}), ...(n(8) > 0 ? { usd: n(8) } : {}) }
    else if (what === 'HELD' && /^\d{1,20}$/.test(f[0]) && fine(n(2), n(3), n(4)) && TAG.test(f[5] ?? '') && out.held.length < 200) out.held.push({ ticket: f[0], name: f[1], lots: n(2), price: n(3), profit: n(4), tag: f[5] })
    else if (what === 'DONE' && TAG.test(f[0]) && fine(n(1), n(2)) && out.done.length < 200) out.done.push({ tag: f[0], price: n(1), pnl: n(2) })
    else if (what === 'NO' && TAG.test(f[0]) && fine(n(1)) && out.no.length < 200) out.no.push({ tag: f[0], code: n(1) })
    // GHELD|position|rule|side|lots|price|profit and GDONE|position|rule|side|lots|price|exit|result|when, and why gold isn't trading.
    else if ((what === 'GHELD' || what === 'GDONE') && /^\d{1,20}$/.test(f[0]) && PLAYS[n(1)] && Math.abs(n(2)) === 1 && fine(n(3), n(4), n(5))) {
      const base = { id: f[0], play: PLAYS[n(1)], side: n(2) as 1 | -1, lots: n(3), price: n(4) }
      if (what === 'GHELD') { if (out.gold.held.length < 10) out.gold.held.push({ ...base, profit: n(5) }) }
      else if (fine(n(6), n(7)) && out.gold.done.length < 20) out.gold.done.push({ ...base, exit: n(5), pnl: n(6), at: n(7) * 1000 })
    } else if (what === 'GWHY') out.gold.why = goldWhy(Number(f[0]), n(1), n(2)) ?? undefined
  }
  return out
}
/** Why the robot let a gold trade go, for its owner. */
export function goldWhy(code: number, a: number, b: number): string | null {
  const usd = (n: number) => '$' + Math.round(n).toLocaleString('en-US')
  if (code === 1 && a > 0 && b > 0) return `This account is too small for gold by the hour. Your broker’s smallest gold trade would have risked ${usd(a)}. It needs about ${usd(b)} in the account.`
  return ({ 2: 'Your broker’s gold spread was too wide, so a trade was skipped.', 3: 'Gold trades have lost 4% today, so there are no new ones until tomorrow.', 4: 'Algo Trading was off in MT5, so a gold trade was missed.', 5: 'Your broker refused a gold trade.', 6: 'This account keeps one position per market, so gold by the hour can’t run beside your other gold trades.' } as Record<number, string>)[code] ?? null
}
export const tagOf = () => Array.from({ length: 8 }, () => 'abcdefghjkmnpqrstuvwxyz23456789'[Math.floor(Math.random() * 31)]).join('')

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

/** Dollars in one unit (a euro, an ounce, a share, a coin): a dollar for USD/JPY, else the price. */
export const unitUsd = (symbol: string, price: number) => (symbol.startsWith('USD/') ? 1 : price)
/** The same for a market priced in something else, from what the robot says a lot is worth. Zero when nobody can say. */
export const unitAt = (symbol: string, p: Price) => (quoteOfExtra(symbol) === 'USD' ? unitUsd(symbol, p.ask) : (p.usd ?? 0) / p.lot)
/** Whether what the robot says agrees with our own exchange rate. Some brokers get it wrong, and a trade could be a hundred times too big. */
export function believable(symbol: string, p: Price, ours: Record<string, number>): boolean {
  const quote = quoteOfExtra(symbol)
  if (quote === 'USD') return true
  const says = unitAt(symbol, p) / p.ask, rate = dollarsIn(quote, ours)
  return says > 0 && (Math.abs(says - 1) < 0.001 || rate !== null && Math.abs(says / rate - 1) < 0.05) // Some brokers price foreign indexes in dollars.
}
export const least = (symbol: string, p: Price) => p.min * p.lot * unitAt(symbol, p)
/** Whole steps only, always rounded down, so a trade is never bigger than the agents chose. Zero: it doesn't fit. */
export function lotsFor(usd: number, symbol: string, p: Price): number {
  const unit = unitAt(symbol, p)
  if (!(unit > 0)) return 0
  const lots = Math.min(usd / unit / p.lot, p.max), n = Number((Math.floor(lots / p.step + 1e-9) * p.step).toFixed(8))
  return n > 0 && n >= p.min - 1e-9 ? n : 0
}
export const near = (ours: number, theirs: number, apart = APART) => ours > 0 && theirs > 0 && Math.abs(theirs / ours - 1) <= apart

/** Whether the account is the kind its owner set the robot up for. Real money is never touched by a robot set up for a demo. */
export function kindProblem(a: Pick<Account, 'kind'>, real: boolean, version: number): string | null {
  if (!real) return a.kind === 'demo' ? null : 'This isn’t a demo account, and you set the robot up for one. It’s doing nothing here.'
  if (a.kind !== 'real') return 'You set the robot up for a real-money account, and this isn’t one. It’s doing nothing here.'
  return version < REAL_SINCE ? 'This robot is too old for real money. Download the new one from arcsense.site/brokers' : null
}
/** Why nothing can be placed on an account, in words for its owner. Null: it's fine. */
export function accountProblem(a: Account): string | null {
  if (a.currency !== CURRENCY) return `This account is in ${a.currency || 'another currency'}. Only US dollar accounts work for now. Open a USD account and put the robot there.`
  if (!a.trades) return 'MT5 is signed in with a password that can only look. Sign in again with the main trading password.'
  if (!a.algo) return 'Algo Trading is off in MT5. Press the Algo Trading button at the top, and allow it in the robot’s own settings too.'
  return null
}
/**
 * What the agents may work with on a real account: never more than its owner typed into MT5, nor than the account holds.
 * What they've lost comes off it; what they've made isn't put at risk.
 */
export const workingMoney = (limit: number, equity: number, made: number) => Math.max(0, Math.min(limit + Math.min(0, made), equity))
export const pastLimit = (limit: number, stop: number, result: number) => limit > 0 && result <= -(limit * stop) / 100
/** Enough of an account number for its owner to know it. */
export const masked = (login: string) => (login.length > 3 ? '•••' + login.slice(-3) : '•••')

/** Why MT5 or the robot itself said no. `again`: the reason may pass, so it can be tried again for an hour. */
export function refusal(code: number): { why: string; again: boolean } {
  const again: Record<number, string> = { 4: 'Algo Trading was off in MT5', 10004: 'the price moved', 10018: 'the market was closed at your broker', 10020: 'the price moved', 10021: 'your broker had no price', 10024: 'your broker asked us to slow down', 10026: 'your broker has automatic trading switched off', 10027: 'Algo Trading was off in MT5' }
  const never: Record<number, string> = { 1: 'the robot found it too big for this account', 2: 'the price had moved too far', 3: 'you already hold this yourself, and this account can’t keep the two apart', 10014: 'your broker doesn’t take that size', 10016: 'your broker refused the safety stop', 5: 'it would have passed the most you let the agents hold', 10017: 'your broker doesn’t allow trading it', 10019: 'there wasn’t enough free money', 10030: 'your broker doesn’t take this kind of order', 10033: 'your broker’s limit on orders was reached', 10034: 'your broker’s limit on size was reached', 10040: 'your broker’s limit on open trades was reached', 10042: 'your broker only allows selling here', 10044: 'your broker only allows closing trades in it' }
  return again[code] ? { why: again[code], again: true } : { why: never[code] ?? `your broker refused it (code ${code})`, again: false }
}

export type Follow = { id: string; symbol: string; market: Exclude<MarketKind, 'launchpad'>; side: 'buy' | 'sell'; at: number; share: number }
