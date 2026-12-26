/** Risk Manager and Freqtrade-style protections. */
import { kelly } from './math'
import type { Book, Position, Quote } from './types'

export const RISK = { minPct: 2, maxPct: 5, dayLoss: 15, drop: 20, streak: 4, restMs: 60 * 60_000, coolMs: 4 * 60 * 60_000, poolShare: 0.005, poolKeep: 0.65 } as const

export type Protection = { id: string; why: string }

export function protections(book: Book, symbol: string, now: number): Protection | null {
  if (book.halted) return { id: 'MaxDrawdown', why: book.halted }
  if (book.equity <= book.peak * (1 - RISK.drop / 100)) return { id: 'MaxDrawdown', why: `Down ${RISK.drop}% from the peak.` }
  if (book.equity <= book.dayStart * (1 - RISK.dayLoss / 100)) return { id: 'StoplossGuard', why: `Lost ${RISK.dayLoss}% today.` }
  if (book.losses >= RISK.streak && now - book.lastLossAt < RISK.restMs) return { id: 'StoplossGuard', why: `${book.losses} losses in a row.` }
  if (book.recent.some(r => r.symbol === symbol && now - r.at < RISK.coolMs)) return { id: 'CooldownPeriod', why: 'This symbol was traded inside the cooldown.' }
  const mine = book.closed.filter(t => t.symbol === symbol).slice(-8)
  if (mine.length >= 4 && mine.reduce((a, t) => a + t.pct, 0) < 0) return { id: 'LowProfitPairs', why: 'This symbol has lost money over its last trades.' }
  if (book.positions.some(p => p.symbol === symbol)) return { id: 'AlreadyOpen', why: 'Already holding it.' }
  if (book.positions.length >= 4) return { id: 'MaxOpen', why: 'Four positions are already open.' }
  return null
}

/** 2–5% of equity, volatility-targeted, capped by depth. */
export function sizeOf(book: Book, q: Quote, stopPct: number): number {
  const riskPct = Math.min(RISK.maxPct, Math.max(RISK.minPct, kelly(0.52, 1.4) * 100 || 3))
  const byRisk = stopPct > 0 ? (book.equity * (riskPct / 100)) / (stopPct / 100) : 0
  const cap = Math.min(book.equity * (RISK.maxPct / 100), book.cash * 0.95, q.liquidity * RISK.poolShare * 20)
  const depth = q.liquidity * RISK.poolShare
  return Math.max(0, Math.min(byRisk, cap, depth, book.cash))
}

export function exitOf(p: Position, price: number, poolNow: number, now: number): string | null {
  const up = p.entry > 0 ? (price / p.entry - 1) * 100 : 0
  if (poolNow < p.poolThen * RISK.poolKeep) return 'pool drain'
  if (up <= -8) return 'stop'
  if (p.taken < 1 && up >= 6) return 'partial'
  if (p.taken >= 1 && price < p.high * 0.97) return 'trail'
  if (up >= 14) return 'target'
  if (now - p.opened > 3 * 60 * 60_000) return 'time'
  return null
}
