/** Local indicators used by the strategy desk. Deterministic, no network. */
import { mean, stdev } from './math'
import type { Bar } from './types'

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
