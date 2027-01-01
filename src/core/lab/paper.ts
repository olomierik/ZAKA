// Page 07: the paper account. It only ever sees strategies the owner approved. Every signal is either taken on paper, if
// the risk wall allows it, or skipped with its reason and followed to its exit as an imaginary trade with the same costs.
// Nothing here can reach an exchange.
import { FEE, HOUR, SCOPES, slipOf, type Bar, type Series } from './data'
import { familyById } from './families'
import { parseKey } from './pipeline'
import { dayKey, idOf, WALL, weekKey, type PaperState, type Position, type Proposal, type WallAnswer } from './risk/wall'

export * from './risk/wall'

export type Closed = Position & { exit: number; closeAt: number; why: 'stop' | 'target' | 'time'; pnl: number; pct: number }

export const freshPaper = (now = Date.now()): PaperState => ({ equity: WALL.start, peak: WALL.start, day: dayKey(now), dayStart: WALL.start, week: weekKey(now), weekStart: WALL.start, stop: null, open: [], shadows: [], lastBar: 0, spreads: {} })

/** Remembers a spread reading, and forgets those older than 7 days. */
export function noteSpread(s: PaperState, coin: string, spread: number, now: number) {
  const list = (s.spreads[coin] ?? []).filter(([h]) => h * HOUR > now - WALL.spreadDays * 24 * HOUR)
  s.spreads[coin] = [...list, [Math.floor(now / HOUR), Math.round(spread * 1e6)]]
}

/** Opens a proposal on paper (taken) or as an imaginary trade (skipped), at the live price made worse by slippage. */
export function open(s: PaperState, p: Proposal, price: number, now: number, answer: WallAnswer): Position | null {
  const id = idOf(p)
  if (!(price > 0) || [...s.open, ...s.shadows].some(o => o.id === id)) return null
  const ex = familyById(p.family)!.exits(parseKey(p.key)!.params)
  const entry = price * (1 + p.side * slipOf(p.coin))
  const stopPct = (ex.stopAtr * p.atr) / price + 2 * (FEE + slipOf(p.coin))
  const notional = answer.ok ? answer.notional : Math.min((WALL.riskPerTrade * s.equity) / stopPct, s.equity)
  const pos: Position = {
    id, key: p.key, family: p.family, coin: p.coin, side: p.side, entry,
    stop: entry - p.side * ex.stopAtr * p.atr, target: entry + p.side * ex.targetAtr * p.atr, exitBy: p.barClose + ex.hold * HOUR,
    notional, riskUsd: notional * stopPct, openAt: now, taken: answer.ok, ...(answer.ok ? {} : { skip: answer.why }),
  }
  if (answer.ok) { s.open.push(pos); s.equity -= pos.notional * FEE } else s.shadows.push(pos)
  return pos
}

function close(p: Position, exit: number, at: number, why: Closed['why']): Closed {
  const fill = exit * (1 - p.side * slipOf(p.coin)), pct = p.side * (fill / p.entry - 1)
  return { ...p, exit: fill, closeAt: at, why, pnl: (pct - 2 * FEE) * p.notional, pct: pct * 100 } // both fees are in pnl
}

/**
 * Walks every open and imaginary trade through the candles since it opened (5-minute ones are fine), then closes what
 * is past its time at `mids`. Exits work whether or not the STOP flag is up. A candle touching both is the stop.
 */
export function manage(s: PaperState, candles: Record<string, Bar[]>, mids: Record<string, number>, now: number): Closed[] {
  const done: Closed[] = []
  const walk = (list: Position[]) => list.filter(p => {
    for (const b of candles[p.coin] ?? []) {
      if (b.t < p.openAt) continue // the candle it opened in also holds prices from before it opened
      if (b.t >= p.exitBy) break
      if (p.side > 0 ? b.l <= p.stop : b.h >= p.stop) { done.push(close(p, p.side > 0 ? Math.min(p.stop, b.o) : Math.max(p.stop, b.o), b.t, 'stop')); return false }
      if (p.side > 0 ? b.h >= p.target : b.l <= p.target) { done.push(close(p, p.side > 0 ? Math.max(p.target, b.o) : Math.min(p.target, b.o), b.t, 'target')); return false }
    }
    const m = mids[p.coin]
    if (!m) return true
    if (p.side > 0 ? m <= p.stop : m >= p.stop) { done.push(close(p, m, now, 'stop')); return false }
    if (now >= p.exitBy) { done.push(close(p, m, now, 'time')); return false }
    return true
  })
  s.open = walk(s.open)
  s.shadows = walk(s.shadows)
  for (const c of done) if (c.taken) s.equity += c.pnl + c.notional * FEE // the entry fee left when it opened
  return done
}

/** The signals approved strategies give on the newest finished hour of each market. */
export function proposals(keys: string[], data: Series[], since: number): Proposal[] {
  const out: Proposal[] = []
  for (const key of keys) {
    const c = parseKey(key), f = c && familyById(c.family)
    if (!c || !f) continue
    for (const s of data) {
      const i = s.bars.length - 1
      if (!SCOPES[c.scope].includes(s.coin) || i < 200 || s.bars[i].t + HOUR <= since) continue
      const side = f.signal(s, i, c.params)
      if (side && Number.isFinite(s.atr[i])) out.push({ key, family: f.id, coin: s.coin, side, atr: s.atr[i], barClose: s.bars[i].t + HOUR })
    }
  }
  return out
}
