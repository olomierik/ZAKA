/** Hard proof gate for the desk. Live stays locked until every line passes. */
import { expectancy, maxDrawdown, profitFactor } from './math'

export const GATE = { trades: 300, factor: 1.2, drop: 20 } as const

export function proofGate(pnls: number[], luck: number[], equity: number[]) {
  const checks = [
    { what: `${GATE.trades} finished trades`, ok: pnls.length >= GATE.trades, now: String(pnls.length) },
    { what: 'Expectancy after costs is positive', ok: pnls.length >= GATE.trades && expectancy(pnls) > 0, now: expectancy(pnls).toFixed(2) },
    { what: `Profit factor at least ${GATE.factor}`, ok: pnls.length >= GATE.trades && profitFactor(pnls) >= GATE.factor, now: profitFactor(pnls).toFixed(2) },
    { what: 'Beats Sense Luck', ok: pnls.length >= GATE.trades && luck.length >= GATE.trades && expectancy(pnls) > expectancy(luck), now: luck.length ? expectancy(luck).toFixed(2) : 'none' },
    { what: `Drawdown under ${GATE.drop}%`, ok: pnls.length >= GATE.trades && maxDrawdown(equity) < GATE.drop, now: maxDrawdown(equity).toFixed(1) },
  ]
  return { checks, passed: checks.every(c => c.ok) }
}
