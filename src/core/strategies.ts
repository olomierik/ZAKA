/** Strategy desk. Each agent fires only in a compatible regime, with an invalidation. */
import { atr, bollinger, donchian, sessionRange, vwap } from './indicators'
import { efficiency, rng } from './math'
import { thinMarket, type Quote, type Regime, type Signal, type StrategyId } from './types'

export const FIT: Record<StrategyId, Regime[]> = {
  breakout: ['TRENDING'],
  reversion: ['RANGING'],
  orderflow: ['TRENDING', 'RANGING'],
  session: ['TRENDING', 'RANGING'],
  luck: ['TRENDING', 'RANGING', 'HIGH_VOL_SHOCK', 'ILLIQUID'],
}

export const STRATEGY_LABEL: Record<StrategyId, string> = {
  breakout: 'Cross-market trend',
  reversion: 'VWAP / Bollinger reversion',
  orderflow: 'Orderflow pullback',
  session: 'Session breakout',
  luck: 'Sense Luck',
}

export function propose(id: StrategyId, q: Quote, regime: Regime, seed: number): Signal | null {
  if (!FIT[id].includes(regime)) return null
  if (id === 'breakout') return trendFollow(q)
  if (id === 'reversion') return meanRevert(q)
  if (id === 'orderflow') return microPullback(q)
  if (id === 'session') return sessionBreak(q)
  const rand = rng(seed + q.symbol.length)
  if (rand() < 0.72) return null
  return { strategy: 'luck', symbol: q.symbol, side: 'buy', score: 1, why: 'Sense Luck picked this name at random.', invalid: 'Luck has no thesis.' }
}

function sessionBreak(q: Quote): Signal | null {
  if (thinMarket(q.market)) return null
  if (q.session !== 'london' && q.session !== 'overlap' && q.session !== 'newyork') return null
  if (q.spreadBps > (q.market === 'forex' ? 8 : 12)) return null
  const range = sessionRange(q.bars, 24)
  const a = atr(q.bars)
  if (!(a > 0) || !(range.high > range.low)) return null
  const width = range.high - range.low
  if (width < a * 0.6) return null
  const up = q.price > range.high && q.change5 > 0
  if (!up) return null
  const sweep = (q.price - range.high) / a
  if (sweep < 0.15 || sweep > 2.4) return null
  return {
    strategy: 'session', symbol: q.symbol, side: 'buy',
    score: Math.min(100, 58 + sweep * 12),
    why: `Session ${q.session}: liquidity sweep of ${sweep.toFixed(2)} ATR through the high.`,
    invalid: 'Leave if price falls back inside the session range, or the spread spikes.',
  }
}

function meanRevert(q: Quote): Signal | null {
  if (thinMarket(q.market)) return null
  if (q.market === 'forex' && q.session !== 'asia' && q.session !== 'london') return null
  const closes = q.bars.map(b => b.c)
  if (closes.length < 20) return null
  const bb = bollinger(closes)
  const vw = vwap(q.bars.slice(-40))
  if (!(bb.mid > 0) || !(vw > 0)) return null
  const z = bb.z
  const below = q.price < bb.lower && q.price < vw && z <= -1.6
  if (!below) return null
  if (q.change5 < -1.8) return null
  return {
    strategy: 'reversion', symbol: q.symbol, side: 'buy',
    score: Math.min(100, 52 + Math.abs(z) * 10),
    why: `Mean reversion: z-score ${z.toFixed(2)} vs VWAP ${vw.toPrecision(6)} in a ranging tape.`,
    invalid: 'Leave if the z-score extends past 3, or the ranging regime breaks.',
  }
}

function microPullback(q: Quote): Signal | null {
  if (!thinMarket(q.market)) return null
  const buys = q.buys5 ?? q.buys, sells = q.sells5 ?? q.sells
  const n = buys + sells
  if (n < 8 || buys < sells * 1.25) return null
  if (q.change5 > 12) return null
  if (q.change5 < -8) return null
  const health = q.liquidity > 0 ? q.volume / q.liquidity : 99
  if (health < 0.04 || health > 8) return null
  const buyers = q.buyers5 ?? buys
  if (buyers < 4) return null
  if (q.change60 < 1.5) return null
  if (q.change5 > 0.4) return null
  return {
    strategy: 'orderflow', symbol: q.symbol, side: 'buy',
    score: Math.min(100, 50 + (buys / n) * 40 + Math.min(10, buyers / 4)),
    why: `Micro-pullback: ${buys} buys vs ${sells} sells, ${buyers} buyers, volume/liquidity ${health.toFixed(2)}.`,
    invalid: 'Leave if sells overtake buys, or the 5-minute spike resumes without a pullback.',
  }
}

function trendFollow(q: Quote): Signal | null {
  if (thinMarket(q.market)) return null
  const closes = q.bars.map(b => b.c)
  const er = efficiency(closes.slice(-30))
  if (er < 0.35) return null
  const ch = donchian(q.bars.slice(0, -1), 20)
  if (!(ch.high > ch.low)) return null
  const up = q.price > ch.high && q.change60 > 0.4
  if (!up) return null
  return {
    strategy: 'breakout', symbol: q.symbol, side: 'buy',
    score: Math.min(100, 55 + er * 40),
    why: `Trend follow: efficiency ${er.toFixed(2)} and a Donchian high break.`,
    invalid: 'Leave if efficiency falls under 0.25 or price re-enters the Donchian channel.',
  }
}
