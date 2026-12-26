/** Thompson Sampling allocator and gated walk-forward learner. */
import { betaSample, expectancy, profitFactor, rng } from './math'
import type { Arm, Regime, Shadow, StrategyId } from './types'

export const keyOf = (strategy: StrategyId, regime: Regime) => `${strategy}|${regime}`

export function freshArm(): Arm { return { alpha: 1, beta: 1, n: 0, pnl: 0, paperOnly: false } }

export function observe(arm: Arm, pnl: number): Arm {
  const next = { ...arm, n: arm.n + 1, pnl: arm.pnl + pnl }
  if (pnl > 0) next.alpha += 1
  else next.beta += 1
  next.paperOnly = next.n >= 8 && next.pnl < 0
  return next
}

export function weigh(arms: Record<string, Arm>, regime: Regime, strategies: StrategyId[], seed: number, prev: Record<string, number> = {}): Record<string, number> {
  const rand = rng(seed)
  const raw: Record<string, number> = {}
  let sum = 0
  for (const s of strategies) {
    const arm = arms[keyOf(s, regime)] ?? freshArm()
    const w = arm.paperOnly || s === 'luck' ? 0.02 : betaSample(arm.alpha, arm.beta, rand)
    raw[s] = w
    sum += w
  }
  const sampled: Record<string, number> = {}
  for (const s of strategies) sampled[s] = sum > 0 ? raw[s] / sum : 1 / strategies.length
  const blended: Record<string, number> = {}
  let mix = 0
  for (const s of strategies) {
    const prior = prev[s]
    blended[s] = prior == null ? sampled[s] : prior * 0.7 + sampled[s] * 0.3
    mix += blended[s]
  }
  const out: Record<string, number> = {}
  for (const s of strategies) out[s] = mix > 0 ? blended[s] / mix : 1 / strategies.length
  return out
}

/** Promote only if the candidate beats the incumbent and Sense Luck out of sample, after costs. */
export function judge(shadow: Omit<Shadow, 'verdict' | 'why'>): Shadow {
  if (shadow.candidate > shadow.incumbent && shadow.candidate > shadow.luck && shadow.candidate > 0) {
    return { ...shadow, verdict: 'promote', why: `Out of sample ${shadow.candidate.toFixed(2)} beat the incumbent ${shadow.incumbent.toFixed(2)} and luck ${shadow.luck.toFixed(2)}.` }
  }
  return { ...shadow, verdict: 'reject', why: `Kept the incumbent: candidate ${shadow.candidate.toFixed(2)}, incumbent ${shadow.incumbent.toFixed(2)}, luck ${shadow.luck.toFixed(2)}.` }
}

export function walkForward(pnls: number[], split = 0.6): { train: number; test: number; factor: number } {
  const cut = Math.floor(pnls.length * split)
  return { train: expectancy(pnls.slice(0, cut)), test: expectancy(pnls.slice(cut)), factor: profitFactor(pnls.slice(cut)) }
}
