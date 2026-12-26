/** Walk-forward evaluator: train, then an untouched out-of-sample check. */
import { quotesFor, openDesk, step } from './engine'
import { expectancy, maxDrawdown, profitFactor, sharpe, sortino } from './math'
import type { MarketKind, Metrics } from './types'

export function metricsOf(pnls: number[], luck: number[], equity: number[]): Metrics {
  const rets = pnls.map(x => x / 100)
  return {
    trades: pnls.length,
    sharpe: sharpe(rets),
    sortino: sortino(rets),
    factor: profitFactor(pnls),
    expectancy: expectancy(pnls),
    drawdown: maxDrawdown(equity),
    luckDelta: expectancy(pnls) - expectancy(luck),
  }
}

export function curveOf(pnls: number[], start: number): number[] {
  const out = [start]
  let x = start
  for (const p of pnls) { x += p; out.push(x) }
  return out
}

/** Replay a deterministic tape. Train is the first `split` of steps; test is the rest. */
export function runWalkForward(kind: MarketKind | 'all' = 'all', steps = 80, split = 0.6, seed = 11) {
  const cut = Math.max(8, Math.floor(steps * split))
  const train = replay(kind, 0, cut, seed)
  const test = replay(kind, cut, steps, seed)
  return {
    split, steps, cut,
    train: metricsOf(train.pnls, train.luck, train.equity),
    test: metricsOf(test.pnls, test.luck, test.equity),
    trainDesk: train, testDesk: test,
  }
}

function replay(kind: MarketKind | 'all', from: number, to: number, seed: number) {
  const desk = openDesk()
  for (let i = from; i < to; i++) step(desk, quotesFor(kind, i, false), seed + i)
  const pnls = desk.book.closed.map(t => t.pnl)
  const luck = desk.luck.closed.map(t => t.pnl)
  return { pnls, luck, equity: curveOf(pnls, 10_000), luckEquity: curveOf(luck, 10_000), desk }
}
