// The lab's backtest: enters at the next bar's open (later when asked), exits at the stop, the target or after the hold,
// whichever comes first. A bar that touches both stop and target counts as the stop. Costs are the taker fee and a
// slippage guess on each side, with slippage made larger in tests (the plan's "3 times normal slippage"), plus the funding
// paid or earned for every hour held.
import { FEE, HOUR, slipOf, type Series } from './data'
import type { Exits, Side } from './families'

/** Risk per trade: the paper account loses 0.5% if the stop is hit. */
export const RISK = 0.005

export type Trade = {
  coin: string
  side: 1 | -1
  /** Index of the bar the rule fired on. */
  i: number
  at: number
  entry: number
  exit: number
  exitAt: number
  why: 'stop' | 'target' | 'time'
  /** Price move in the trade's favour, as a fraction, before costs. */
  gross: number
  /** The same after fees and slippage both ways, and funding. */
  net: number
  /** Stop distance as a fraction of the entry. */
  stopPct: number
}

export type SimOpts = { from: number; to: number; delay?: number; slipX?: number; shift?: number; clean?: boolean }

/**
 * Trades of one rule on one market, one at a time, with rules firing between bars `from` and `to` (not including `to`).
 * With `clean`, a shifted (fake) entry whose window overlaps a real event's is thrown away.
 */
export function simulate(s: Series, sig: Int8Array, ex: Exits, o: SimOpts): Trade[] {
  const out: Trade[] = [], delay = o.delay ?? 0, slipX = o.slipX ?? 3, shift = o.shift ?? 0
  const cost = 2 * (FEE + slipOf(s.coin) * slipX)
  let free = o.from
  for (let i = Math.max(o.from, 15); i < o.to; i++) {
    const src = i - shift
    if (src < 0 || src >= sig.length) continue
    const side = sig[src] as Side
    if (!side || i < free) continue
    if (o.clean && nearReal(sig, i, ex.hold)) continue
    const e = i + 1 + delay
    const a = s.atr[i]
    if (e >= s.bars.length || !Number.isFinite(a) || a <= 0) continue
    const entry = s.bars[e].o
    const stop = entry - side * ex.stopAtr * a, target = entry + side * ex.targetAtr * a
    let exit = NaN, exitI = e, why: Trade['why'] = 'time'
    const last = Math.min(s.bars.length - 1, e + ex.hold - 1)
    for (let j = e; j <= last; j++) {
      const b = s.bars[j]
      const hitStop = side > 0 ? b.l <= stop : b.h >= stop
      const hitTarget = side > 0 ? b.h >= target : b.l <= target
      if (hitStop) { exit = side > 0 ? Math.min(stop, b.o) : Math.max(stop, b.o); exitI = j; why = 'stop'; break }
      if (hitTarget) { exit = side > 0 ? Math.max(target, b.o) : Math.min(target, b.o); exitI = j; why = 'target'; break }
    }
    if (!Number.isFinite(exit)) {
      if (e + ex.hold - 1 > s.bars.length - 1) break // not finished yet
      exit = s.bars[last].c; exitI = last
    }
    const gross = side * (exit / entry - 1)
    let paid = 0
    for (let j = e; j <= exitI; j++) if (Number.isFinite(s.funding[j])) paid += side * s.funding[j]
    out.push({ coin: s.coin, side: side as 1 | -1, i, at: s.bars[e].t, entry, exit, exitAt: s.bars[exitI].t + HOUR, why, gross, net: gross - cost - paid, stopPct: (ex.stopAtr * a) / entry })
    free = exitI + 1 - delay
  }
  return out
}

function nearReal(sig: Int8Array, i: number, hold: number): boolean {
  for (let j = Math.max(0, i - hold + 1); j < Math.min(sig.length, i + hold); j++) if (sig[j]) return true
  return false
}

/** What the paper account could really take: the risk wall lets one behavior hold one full-size trade at a time (page 06). */
export function oneAtATime(trades: Trade[]): Trade[] {
  const out: Trade[] = []
  let busy = 0
  for (const t of [...trades].sort((a, b) => a.at - b.at)) if (t.at >= busy) { out.push(t); busy = t.exitAt }
  return out
}

/** What a trade does to the paper account: 0.5% of it at risk, never more than the whole account in the market. */
export const sizeOf = (stopPct: number) => Math.min(RISK / Math.max(stopPct, 1e-6), 1)
export const accountMove = (t: Trade) => sizeOf(t.stopPct) * t.net

export type Perf = { n: number; total: number; avg: number; pf: number; dd: number; win: number; avgNet: number }

/** Trades in time order, compounded on the account. `total` and `dd` are percentages of the account. */
export function perf(trades: Trade[]): Perf {
  const ts = [...trades].sort((a, b) => a.at - b.at)
  let eq = 1, peak = 1, dd = 0, gain = 0, loss = 0, wins = 0
  for (const t of ts) {
    const m = accountMove(t)
    eq *= 1 + m
    peak = Math.max(peak, eq)
    dd = Math.max(dd, 1 - eq / peak)
    if (m > 0) { gain += m; wins++ } else loss -= m
  }
  const n = ts.length
  return { n, total: (eq - 1) * 100, avg: n ? ts.reduce((a, t) => a + accountMove(t), 0) / n * 100 : 0, pf: loss > 0 ? gain / loss : gain > 0 ? 99 : 0, dd: dd * 100, win: n ? wins / n : 0, avgNet: n ? ts.reduce((a, t) => a + t.net, 0) / n * 100 : 0 }
}
