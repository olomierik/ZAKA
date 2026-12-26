/** Risk Manager and Freqtrade-style protections. */
import { atr } from './indicators'
import { kelly } from './math'
import type { Book, Position, Quote, StrategyId } from './types'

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

export function planOf(strategy: StrategyId, q: Quote): Pick<Position, 'stopPct' | 'tp1' | 'tp2' | 'trailPct' | 'holdMs'> {
  const a = atr(q.bars)
  const atrPct = q.price > 0 && a > 0 ? (a / q.price) * 100 : 1
  if (strategy === 'reversion') return { stopPct: Math.max(0.6, atrPct * 1.1), tp1: Math.max(0.8, atrPct * 1.4), tp2: Math.max(1.4, atrPct * 2.2), trailPct: 0.6, holdMs: 45 * 60_000 }
  if (strategy === 'session') return { stopPct: Math.max(0.8, atrPct * 1.4), tp1: Math.max(1.2, atrPct * 2), tp2: Math.max(2.2, atrPct * 3.2), trailPct: 1.1, holdMs: 3 * 60 * 60_000 }
  if (strategy === 'breakout') return { stopPct: Math.max(1.2, atrPct * 1.8), tp1: Math.max(1.8, atrPct * 2.4), tp2: Math.max(3.2, atrPct * 4), trailPct: 1.6, holdMs: 6 * 60 * 60_000 }
  if (strategy === 'orderflow') return { stopPct: 8, tp1: 6, tp2: 12, trailPct: 3, holdMs: 90 * 60_000 }
  return { stopPct: 8, tp1: 6, tp2: 14, trailPct: 3, holdMs: 3 * 60 * 60_000 }
}

export function exitOf(p: Position, price: number, poolNow: number, now: number): string | null {
  const up = p.entry > 0 ? (price / p.entry - 1) * 100 : 0
  const stop = p.stopPct ?? 8
  const tp1 = p.tp1 ?? 6
  const tp2 = p.tp2 ?? 14
  const trail = p.trailPct ?? 3
  const hold = p.holdMs ?? 3 * 60 * 60_000
  if (poolNow < p.poolThen * RISK.poolKeep) return 'pool drain'
  if (up <= -stop) return 'stop'
  if (p.taken < 1 && up >= tp1) return 'partial'
  if (p.taken >= 1 && p.taken < 2 && up >= tp2) return 'partial2'
  if (p.taken >= 1 && price < p.high * (1 - trail / 100)) return 'trail'
  if (up >= tp2 && p.taken >= 2) return 'target'
  if (now - p.opened > hold) return 'time'
  return null
}
