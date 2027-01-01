// Page 06: the risk wall. Plain code that every paper trade has to get past. Claude is not allowed to change this folder
// or to clear the STOP flag: .claude/settings.json denies both and .claude/hooks/guard.mjs blocks them.
import { FEE, HOUR, slipOf } from '../data'
import { familyById } from '../families'
import { parseKey } from '../pipeline'
import { RISK } from '../sim'

export const WALL = {
  /** Paper money the account starts with. */
  start: 10_000,
  riskPerTrade: RISK,
  /** All open trades of the same behavior share this. */
  sameBehavior: 0.005,
  /** All open trades together share this. */
  allOpen: 0.015,
  maxOpen: 4,
  /** A UTC day down 1%, or a week (from Monday) down 2.5%, locks new entries until it ends. */
  dailyLoss: 0.01,
  weeklyLoss: 0.025,
  /** 5% under the account's peak raises the STOP flag. Only the owner clears it. */
  drawdown: 0.05,
  /** Prices older than this pause entries. */
  staleMs: 60_000,
  /** A signal is good for this long after its candle closes. */
  windowMs: 10 * 60_000,
  /** No entry when the spread is over 3 times its 7-day median. */
  spreadX: 3,
  spreadDays: 7,
  /** The spread is read every 4 hours; this many readings, a day of them, before its median means anything. */
  minSpreads: 6,
} as const

export type Position = {
  /** Strategy, coin and candle: the same signal can never be taken twice. */
  id: string
  key: string
  family: string
  coin: string
  side: 1 | -1
  entry: number
  stop: number
  target: number
  exitBy: number
  /** Dollars in the market. */
  notional: number
  /** Dollars lost if the stop is hit, costs included. */
  riskUsd: number
  openAt: number
  taken: boolean
  /** Why it was skipped, for imaginary trades. */
  skip?: string
}

export type PaperState = {
  equity: number
  peak: number
  day: string
  dayStart: number
  week: string
  weekStart: number
  stop: { at: number; why: string } | null
  open: Position[]
  /** Skipped signals, followed to their exit as imaginary trades. */
  shadows: Position[]
  /** The newest hourly candle the account has dealt with. */
  lastBar: number
  /** Spread readings a market, oldest first, in millionths of the price: [time in hours, spread]. */
  spreads: Record<string, [number, number][]>
}

/** A proposed trade: one strategy's signal on one market, at the candle it fired. */
export type Proposal = { key: string; family: string; coin: string; side: 1 | -1; atr: number; barClose: number }
export type WallAnswer = { ok: true; notional: number; riskUsd: number } | { ok: false; why: string }

export const markPnl = (p: Position, price: number) => p.side * (price / p.entry - 1) * p.notional
export const markEquity = (s: PaperState, mids: Record<string, number>) => s.equity + s.open.reduce((a, p) => a + (mids[p.coin] ? markPnl(p, mids[p.coin]) : 0), 0)
export const idOf = (p: Proposal) => `${p.key}|${p.coin}|${p.barClose}`
const pct = (x: number) => `${+(x * 100).toFixed(2)}%`

/** The median spread of the last 7 days, or null while there are too few readings. */
export function usualSpread(s: PaperState, coin: string, now: number): number | null {
  const xs = (s.spreads[coin] ?? []).filter(([h]) => h * HOUR > now - WALL.spreadDays * 24 * HOUR).map(([, x]) => x / 1e6).sort((a, b) => a - b)
  return xs.length < WALL.minSpreads ? null : xs[xs.length >> 1]
}

/** Takes or refuses a proposal. Sizes it from the distance to the stop plus the estimated costs, with no leverage. */
export function wall(s: PaperState, p: Proposal, price: number, priceAt: number, spread: number | null, now: number, mids: Record<string, number>): WallAnswer {
  const f = familyById(p.family), c = parseKey(p.key), no = (why: string): WallAnswer => ({ ok: false, why })
  if (!f || !c) return no('unknown strategy')
  if (s.stop) return no(`STOP flag: ${s.stop.why}`)
  if ([...s.open, ...s.shadows].some(o => o.id === idOf(p))) return no('duplicate signal')
  if (now - p.barClose > WALL.windowMs) return no('expired: it came after its 10-minute window')
  if (!(price > 0) || now - priceAt > WALL.staleMs) return no('price older than 60 seconds')
  const usual = usualSpread(s, p.coin, now)
  if (spread === null || usual === null) return no('spread not known well enough yet')
  if (spread > WALL.spreadX * usual) return no(`spread ${pct(spread)} is over ${WALL.spreadX} times its usual ${pct(usual)}`)
  const eq = markEquity(s, mids)
  if (eq <= s.dayStart * (1 - WALL.dailyLoss)) return no(`down ${pct(WALL.dailyLoss)} today`)
  if (eq <= s.weekStart * (1 - WALL.weeklyLoss)) return no(`down ${pct(WALL.weeklyLoss)} this week`)
  if (s.open.length >= WALL.maxOpen) return no(`${WALL.maxOpen} trades already open`)
  if (s.open.some(o => o.coin === p.coin)) return no(`already in ${p.coin}`)

  const ex = f.exits(c.params), base = Math.min(s.equity, eq)
  const stopPct = (ex.stopAtr * p.atr) / price + 2 * (FEE + slipOf(p.coin))
  if (!(stopPct > 0)) return no('no stop distance')
  const notional = Math.min((WALL.riskPerTrade * base) / stopPct, base), riskUsd = notional * stopPct
  const used = (list: Position[]) => list.reduce((a, o) => a + o.riskUsd, 0), room = 1.0001
  if (used(s.open.filter(o => o.family === p.family)) + riskUsd > WALL.sameBehavior * base * room) return no(`this behavior already has its ${pct(WALL.sameBehavior)} at risk`)
  if (used(s.open) + riskUsd > WALL.allOpen * base * room) return no(`open trades already have their ${pct(WALL.allOpen)} at risk`)
  if (s.open.reduce((a, o) => a + o.notional, 0) + notional > base * room) return no('no leverage: the account is fully in the market')
  return { ok: true, notional, riskUsd }
}

export const dayKey = (t: number) => new Date(t).toISOString().slice(0, 10)
/** The Monday of its UTC week. */
export const weekKey = (t: number) => dayKey(t - ((new Date(t).getUTCDay() + 6) % 7) * 24 * HOUR)

/** Starts a new day or week, moves the peak up, and raises the STOP flag. Returns why, when it was raised just now. */
export function settle(s: PaperState, mids: Record<string, number>, now: number): string | null {
  const eq = markEquity(s, mids)
  if (dayKey(now) !== s.day) { s.day = dayKey(now); s.dayStart = eq }
  if (weekKey(now) !== s.week) { s.week = weekKey(now); s.weekStart = eq }
  s.peak = Math.max(s.peak, eq)
  if (s.stop || eq > s.peak * (1 - WALL.drawdown)) return null
  s.stop = { at: now, why: `down ${((1 - eq / s.peak) * 100).toFixed(1)}% from the peak of $${s.peak.toFixed(0)}` }
  return s.stop.why
}
