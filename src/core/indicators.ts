/** Local indicators used by the strategy desk. Deterministic, no network. */
import { mean, stdev } from './math'
import type { Bar } from './types'

/** Exponential moving average of the last values. Empty input is 0. */
export function ema(values: number[], n: number): number {
  if (!values.length || n < 1) return 0
  const k = 2 / (n + 1)
  let e = values[0]
  for (let i = 1; i < values.length; i++) e = values[i] * k + e * (1 - k)
  return e
}

/** EMA at each index. The first `n - 1` points are null so a chart can skip the warm-up. */
export function emaSeries(values: number[], n: number): (number | null)[] {
  const out: (number | null)[] = []
  if (!values.length || n < 1) return values.map(() => null)
  const k = 2 / (n + 1)
  let e = values[0]
  for (let i = 0; i < values.length; i++) {
    e = i === 0 ? values[0] : values[i] * k + e * (1 - k)
    out.push(i + 1 < n ? null : e)
  }
  return out
}

export function atr(bars: Bar[], n = 14): number {
  if (bars.length < 2) return 0
  const tr: number[] = []
  for (let i = 1; i < bars.length; i++) {
    const b = bars[i], p = bars[i - 1]
    tr.push(Math.max(b.h - b.l, Math.abs(b.h - p.c), Math.abs(b.l - p.c)))
  }
  const slice = tr.slice(-n)
  return slice.length ? mean(slice) : 0
}

export function vwap(bars: Bar[]): number {
  let pv = 0, v = 0
  for (const b of bars) {
    const vol = b.v > 0 ? b.v : 1
    pv += ((b.h + b.l + b.c) / 3) * vol
    v += vol
  }
  return v > 0 ? pv / v : bars[bars.length - 1]?.c ?? 0
}

export function bollinger(closes: number[], n = 20, k = 2): { mid: number; upper: number; lower: number; z: number } {
  const slice = closes.slice(-n)
  const mid = mean(slice)
  const sd = stdev(slice)
  const last = closes[closes.length - 1] ?? mid
  return { mid, upper: mid + k * sd, lower: mid - k * sd, z: sd > 0 ? (last - mid) / sd : 0 }
}

export function donchian(bars: Bar[], n = 20): { high: number; low: number } {
  const slice = bars.slice(-n)
  if (!slice.length) return { high: 0, low: 0 }
  return { high: Math.max(...slice.map(b => b.h)), low: Math.min(...slice.map(b => b.l)) }
}

export function sessionRange(bars: Bar[], look = 30): { high: number; low: number } {
  return donchian(bars.slice(0, -1), look)
}
