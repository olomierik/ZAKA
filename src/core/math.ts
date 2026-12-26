/** Local statistics. No model calls. */

export const clamp = (n: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, n))

export function mean(xs: number[]): number {
  return xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : 0
}

export function stdev(xs: number[]): number {
  if (xs.length < 2) return 0
  const m = mean(xs)
  return Math.sqrt(xs.reduce((a, x) => a + (x - m) ** 2, 0) / (xs.length - 1))
}

export function returns(closes: number[]): number[] {
  const out: number[] = []
  for (let i = 1; i < closes.length; i++) if (closes[i - 1] > 0) out.push(closes[i] / closes[i - 1] - 1)
  return out
}

/** Kaufman efficiency: |net move| / path length. 1 is a straight trend. */
export function efficiency(closes: number[]): number {
  if (closes.length < 3) return 0
  let path = 0
  for (let i = 1; i < closes.length; i++) path += Math.abs(closes[i] - closes[i - 1])
  return path > 0 ? Math.abs(closes[closes.length - 1] - closes[0]) / path : 0
}

export function autocorr(xs: number[]): number {
  if (xs.length < 4) return 0
  const a = xs.slice(0, -1), b = xs.slice(1), ma = mean(a), mb = mean(b)
  let num = 0, da = 0, db = 0
  for (let i = 0; i < a.length; i++) { num += (a[i] - ma) * (b[i] - mb); da += (a[i] - ma) ** 2; db += (b[i] - mb) ** 2 }
  const den = Math.sqrt(da * db)
  return den > 0 ? num / den : 0
}

export function sharpe(rets: number[]): number {
  const s = stdev(rets)
  return s > 0 ? (mean(rets) / s) * Math.sqrt(rets.length) : 0
}

export function sortino(rets: number[]): number {
  const down = rets.filter(r => r < 0)
  const s = stdev(down.length ? down : [0])
  return s > 0 ? (mean(rets) / s) * Math.sqrt(rets.length) : 0
}

export function profitFactor(pnls: number[]): number {
  const gain = pnls.filter(x => x > 0).reduce((a, b) => a + b, 0)
  const loss = -pnls.filter(x => x < 0).reduce((a, b) => a + b, 0)
  return loss > 0 ? gain / loss : gain > 0 ? 99 : 0
}

export function expectancy(pnls: number[]): number {
  return pnls.length ? mean(pnls) : 0
}

export function maxDrawdown(equity: number[]): number {
  let peak = equity[0] ?? 0, worst = 0
  for (const x of equity) { peak = Math.max(peak, x); if (peak > 0) worst = Math.max(worst, (peak - x) / peak) }
  return worst * 100
}

/** Fractional Kelly, capped. Negative edge returns 0. */
export function kelly(winRate: number, payoff: number, fraction = 0.25): number {
  if (!(payoff > 0) || winRate <= 0 || winRate >= 1) return 0
  const k = winRate - (1 - winRate) / payoff
  return clamp(k * fraction, 0, 0.05)
}

/** Deterministic RNG so a replay matches. */
export function rng(seed: number) {
  let s = seed >>> 0
  return () => { s = (s * 1664525 + 1013904223) >>> 0; return s / 2 ** 32 }
}

/** Beta sample via two gamma draws (Marsaglia). */
export function betaSample(alpha: number, beta: number, rand: () => number): number {
  const g = (shape: number): number => {
    if (shape < 1) return g(shape + 1) * rand() ** (1 / shape)
    const d = shape - 1 / 3, c = 1 / Math.sqrt(9 * d)
    for (;;) {
      let x: number, v: number
      do { x = gauss(rand); v = 1 + c * x } while (v <= 0)
      v = v * v * v
      const u = rand()
      if (u < 1 - 0.0331 * x ** 4) return d * v
      if (Math.log(u) < 0.5 * x * x + d * (1 - v + Math.log(v))) return d * v
    }
  }
  const x = g(Math.max(0.2, alpha)), y = g(Math.max(0.2, beta))
  return x / (x + y)
}

function gauss(rand: () => number) {
  const u = Math.max(1e-12, rand()), v = rand()
  return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * v)
}
