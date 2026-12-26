/** Strategy desk. Each agent fires only in a compatible regime, with an invalidation. */
import type { Quote, Regime, Signal, StrategyId } from './types'
import { rng } from './math'

export const FIT: Record<StrategyId, Regime[]> = {
  breakout: ['TRENDING'],
  reversion: ['RANGING'],
  orderflow: ['TRENDING', 'RANGING'],
  session: ['TRENDING', 'RANGING'],
  luck: ['TRENDING', 'RANGING', 'HIGH_VOL_SHOCK', 'ILLIQUID'],
}

export function propose(id: StrategyId, q: Quote, regime: Regime, seed: number): Signal | null {
  if (!FIT[id].includes(regime)) return null
  if (id === 'breakout') {
    if (q.change60 < 1.2 || q.change5 < 0.2) return null
    return { strategy: id, symbol: q.symbol, side: 'buy', score: Math.min(100, 55 + q.change60 * 4), why: `Breakout: up ${q.change60.toFixed(2)}% over the window.`, invalid: 'Leave if the hour turns negative.' }
  }
  if (id === 'reversion') {
    if (q.change60 > -1.2 || q.change5 < -0.4) return null
    return { strategy: id, symbol: q.symbol, side: 'buy', score: Math.min(100, 50 + -q.change60 * 5), why: `Dip: down ${(-q.change60).toFixed(2)}% and no longer falling hard.`, invalid: 'Leave if the dip extends past 4%.' }
  }
  if (id === 'orderflow') {
    const n = q.buys + q.sells
    if (n < 8 || q.buys < q.sells * 1.3) return null
    return { strategy: id, symbol: q.symbol, side: 'buy', score: Math.min(100, 48 + (q.buys / n) * 50), why: `Order flow: ${q.buys} buys against ${q.sells} sells.`, invalid: 'Leave if sells overtake buys.' }
  }
  if (id === 'session') {
    if (q.market === 'forex' && q.session !== 'london' && q.session !== 'overlap' && q.session !== 'newyork') return null
    if (Math.abs(q.change60) < 0.4) return null
    return { strategy: id, symbol: q.symbol, side: q.change60 > 0 ? 'buy' : 'sell', score: 58, why: `Session ${q.session}: the move is ${q.change60.toFixed(2)}%.`, invalid: 'Leave when the session closes.' }
  }
  const rand = rng(seed + q.symbol.length)
  if (rand() < 0.72) return null
  return { strategy: 'luck', symbol: q.symbol, side: 'buy', score: 1, why: 'Sense Luck picked this name at random.', invalid: 'Luck has no thesis.' }
}
