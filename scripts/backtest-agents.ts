// Replays recorded Solana trades through the agents' own rules (convex/lib/agents.ts) and says what they'd have made.
//
//   bun scripts/backtest-agents.ts <folder>            the settings in convex/lib/agentsSettings.ts, on every period
//   bun scripts/backtest-agents.ts <folder> --search   chooses settings on the first period
//
// The folder holds `minutes-<period>.json`, made from recorded trades: { solUsd, coins: [{ mint, born, bars }] }, where a
// bar is [minute, close, dollars traded, dollars in the pool, market cap]. Coins that died are in there with the rest.
// Periods: `choose` (settings may be picked on it), `check` (other coins, same day) and `later` (another month).
import { existsSync, readFileSync } from 'node:fs'
import { costOf, marks, passes, refuse, replay, safeSettings, score, STRATEGIES, type Lesson, type Marks, type Settings, type Snap, type Strategy } from '../convex/lib/agents'
import { DEFAULTS } from '../convex/lib/agentsSettings'

export type Bar = [minute: number, close: number, volume: number, liquidity: number, marketCap: number]
export type Coin = { mint: string; born: number; bars: Bar[] }
export type Period = { solUsd: number; from: number; to: number; coins: Coin[] }
export type Signal = Lesson & { mint: string; at: number; strategy: Strategy }

/** Minutes after a signal that a trade is followed for. */
const FOLLOW = 243

/** Every signal of one strategy in a coin's life, each with the prices that came after it. Nothing here looks ahead. */
export function signalsOf(c: Coin, strategy: Strategy, solUsd: number, to: number, lowest = 40, again = 30): Signal[] {
  const first = c.bars[0]?.[0]
  if (first === undefined) return []
  const end = Math.min(to, c.bars[c.bars.length - 1][0] + FOLLOW)
  // A minute nobody traded in keeps the last price and pool, as DexScreener shows it.
  const n = end - first + 1
  const price = new Float64Array(n), vol = new Float64Array(n), liq = new Float64Array(n), cap = new Float64Array(n)
  let k = 0
  for (let i = 0; i < n; i++) {
    if (k < c.bars.length && c.bars[k][0] === first + i) { const b = c.bars[k++]; price[i] = b[1]; vol[i] = b[2]; liq[i] = b[3]; cap[i] = b[4] }
    else { price[i] = price[i - 1]; liq[i] = liq[i - 1]; cap[i] = cap[i - 1] }
  }
  const sum = new Float64Array(n + 1)
  for (let i = 0; i < n; i++) sum[i + 1] = sum[i] + vol[i]
  const out: Signal[] = []
  let quiet = -1
  for (let i = 5; i < n - 3; i++) {
    if (i < quiet) continue
    const past = (m: number) => price[Math.max(0, i - m)]
    const s: Snap = {
      mint: c.mint, symbol: '', price: price[i], m5: (price[i] / past(5) - 1) * 100, h1: (price[i] / past(60) - 1) * 100,
      vol5: sum[i + 1] - sum[Math.max(0, i - 4)], vol60: sum[i + 1] - sum[Math.max(0, i - 59)], liquidity: liq[i], marketCap: cap[i], age: first + i - c.born,
    }
    if (refuse(s)) continue
    const r = score(strategy, s)
    if (!r || r.score < lowest) continue
    out.push({ mint: c.mint, at: first + i, strategy, score: r.score, cost: costOf(0.5, solUsd, liq[i], cap[i]), path: Array.from(price.subarray(i, Math.min(n, i + FOLLOW))) })
    quiet = i + again
  }
  return out
}

/** One coin can't be bought again for four hours, as live. */
export function trades(signals: Signal[], s: Settings): { at: number; percent: number; end: string; minutes: number }[] {
  const last = new Map<string, number>()
  const out = []
  for (const x of [...signals].sort((a, b) => a.at - b.at)) {
    if (x.score < s.minScore || x.at - (last.get(x.mint) ?? -1e9) < 240) continue
    const r = replay(x.path, s, x.cost)
    if (!r) continue
    last.set(x.mint, x.at)
    out.push({ at: x.at, percent: r.percent, end: r.end, minutes: r.minutes })
  }
  return out
}

export const line = (m: Marks) => `${String(m.trades).padStart(5)} trades  won ${m.won.toFixed(0).padStart(3)}%  a trade ${(m.percent >= 0 ? '+' : '') + m.percent.toFixed(2)}%  factor ${m.factor.toFixed(2)}  without best 5% ${m.withoutBest.toFixed(2)}%  worst drop ${m.worstDrop.toFixed(1)}%`

if (import.meta.main) {
  const [dir, ...flags] = process.argv.slice(2)
  if (!dir) { console.log('Which folder holds the recorded minutes?'); process.exit(1) }
  const load = (name: string): Period | null => (existsSync(`${dir}/minutes-${name}.json`) ? JSON.parse(readFileSync(`${dir}/minutes-${name}.json`, 'utf8')) : null)
  const all = ['choose', 'check', 'later'].map(n => [n, load(n)] as const).filter((x): x is readonly [string, Period] => !!x[1])
  for (const strategy of STRATEGIES) {
    const sig = new Map(all.map(([n, p]) => [n, p.coins.flatMap(c => signalsOf(c, strategy, p.solUsd, p.to))]))
    let s = DEFAULTS[strategy]
    if (flags.includes('--search')) {
      let best = { m: marks([]), s }
      for (const take of [15, 30, 60, 120]) for (const stop of [8, 15, 25]) for (const trail of [0, 12, 25]) for (const hold of [15, 45, 120, 240]) for (const minScore of [40, 50, 60, 70]) {
        const t = safeSettings({ ...s, take, stop, trail, hold, minScore })
        const m = marks(trades(sig.get('choose')!, t).map(x => x.percent))
        if (m.trades >= 100 && m.withoutBest > (best.m.trades ? best.m.withoutBest : -Infinity)) best = { m, s: t }
      }
      s = best.s
    }
    console.log(`\n${strategy}  target ${s.take}%  stop ${s.stop}%  trail ${s.trail}%  hold ${s.hold} min  score ${s.minScore}+`)
    for (const [n, x] of sig) { const m = marks(trades(x, s).map(t => t.percent)); console.log(`  ${n.padEnd(6)}${line(m)}${passes(m) ? '  PASSES' : ''}`) }
  }
}
