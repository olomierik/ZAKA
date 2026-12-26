/** One desk step. The same path is used for replay and paper. */
import { PASSING, quoteOf } from './adapters'
import { freshArm, judge, keyOf, observe, walkForward, weigh } from './allocator'
import { MessageBus } from './bus'
import { route } from './execution'
import { guard } from './guard'
import { expectancy } from './math'
import { detect } from './regime'
import { exitOf, protections, sizeOf } from './risk'
import { FIT, propose } from './strategies'
import type { Arm, Bar, Book, CoordinationEvent, MarketKind, Position, Quote, Shadow, StrategyId } from './types'
import { STRATEGIES } from './types'

export type DeskState = {
  bus: MessageBus
  book: Book
  luck: Book
  arms: Record<string, Arm>
  shadows: Shadow[]
  weights: Record<string, number>
  regime: string
  last: Quote[]
  events: CoordinationEvent[]
}

const blank = (cash: number): Book => ({
  cash, equity: cash, peak: cash, dayStart: cash, day: '', positions: [], closed: [], recent: [], losses: 0, lastLossAt: 0, halted: null,
})

export function openDesk(cash = 10_000): DeskState {
  return { bus: new MessageBus(), book: blank(cash), luck: blank(cash), arms: {}, shadows: [], weights: {}, regime: 'RANGING', last: [], events: [] }
}

function mark(book: Book, prices: Record<string, number>) {
  let eq = book.cash
  for (const p of book.positions) eq += p.qty * (prices[p.symbol] ?? p.entry)
  book.equity = eq
  book.peak = Math.max(book.peak, eq)
}

function note(desk: DeskState, q: Quote, role: CoordinationEvent['role'], action: string, status: CoordinationEvent['status'], reason: string, handoff: CoordinationEvent['handoff'], metrics: CoordinationEvent['metrics'] = {}) {
  desk.bus.emit({ at: q.bars[q.bars.length - 1]?.t ?? Date.now(), market: q.market, symbol: q.symbol, role, action, status, metrics, reason, handoff })
}

function manage(book: Book, q: Quote, now: number) {
  const keep: Position[] = []
  for (const p of book.positions.filter(x => x.symbol === q.symbol)) {
    p.high = Math.max(p.high, q.price)
    const why = exitOf(p, q.price, q.liquidity, now)
    if (!why) { keep.push(p); continue }
    if (why === 'partial') {
      const sold = p.qty / 2
      const fill = route(q, sold * q.price, 'sell')
      book.cash += fill.ok ? sold * fill.price - fill.fee : 0
      p.qty -= sold
      p.taken = 1
      keep.push(p)
      continue
    }
    const fill = route(q, p.qty * q.price, 'sell')
    const proceeds = fill.ok ? p.qty * fill.price - fill.fee : 0
    const pnl = proceeds - p.cost
    book.cash += proceeds
    book.closed.push({ symbol: p.symbol, strategy: p.strategy, pnl, pct: p.cost ? (pnl / p.cost) * 100 : 0, at: now })
    book.recent.push({ symbol: p.symbol, at: now })
    if (pnl < 0) { book.losses++; book.lastLossAt = now } else book.losses = 0
  }
  book.positions = [...book.positions.filter(x => x.symbol !== q.symbol), ...keep]
}

export function step(desk: DeskState, quotes: Quote[], seed: number): DeskState {
  const prices = Object.fromEntries(quotes.map(q => [q.symbol, q.price]))
  const now = quotes[0]?.bars[quotes[0].bars.length - 1]?.t ?? Date.now()
  for (const q of quotes) {
    note(desk, q, 'ingest', 'snapshot', 'active', `Normalized ${q.symbol}: spread ${q.spreadBps.toFixed(1)} bp, depth ${Math.round(q.liquidity)}.`, 'guard', { price: q.price, spreadBps: q.spreadBps })
    const blocked = guard(q)
    if (blocked) { note(desk, q, 'guard', 'refuse', 'blocked', blocked, 'done', { buys: q.buys, sells: q.sells }); continue }
    note(desk, q, 'guard', 'pass', 'approved', 'Safety checks passed.', 'regime')
    const reg = detect(q)
    desk.regime = reg.regime
    note(desk, q, 'regime', reg.regime, 'evaluating', reg.why, 'strategy', reg.metrics)
    manage(desk.book, q, now)
    manage(desk.luck, q, now)
    const weights = weigh(desk.arms, reg.regime, [...STRATEGIES], seed)
    desk.weights = weights
    let best: { id: StrategyId; score: number; why: string; invalid: string } | null = null
    for (const id of STRATEGIES) {
      if (id === 'luck') continue
      const sig = propose(id, q, reg.regime, seed)
      if (!sig) { note(desk, q, 'strategy', id, 'evaluating', FIT[id].includes(reg.regime) ? `${id} sees no setup on ${q.symbol}.` : `${id} sits out ${reg.regime}.`, 'strategy'); continue }
      note(desk, q, 'strategy', id, 'approved', sig.why, 'risk', { score: sig.score, weight: weights[id] ?? 0 })
      if (!best || sig.score * (weights[id] ?? 0) > best.score * (weights[best.id] ?? 0)) best = { id, score: sig.score, why: sig.why, invalid: sig.invalid }
    }
    const luckSig = propose('luck', q, reg.regime, seed + 9)
    if (luckSig) tryOpen(desk.luck, q, 'luck', now, 1)
    if (!best) continue
    const veto = protections(desk.book, q.symbol, now)
    if (veto) { note(desk, q, 'risk', veto.id, 'blocked', veto.why, 'done'); continue }
    const arm = desk.arms[keyOf(best.id, reg.regime)]
    if (arm?.paperOnly) { note(desk, q, 'allocator', 'paper-only', 'adapting', `${best.id} is paper-only in ${reg.regime}: its cost-adjusted result is negative.`, 'done'); continue }
    const notional = sizeOf(desk.book, q, 8) * (0.6 + 0.4 * (weights[best.id] ?? 0.2))
    note(desk, q, 'risk', 'size', 'approved', `Risk budget sizes ${notional.toFixed(2)} on ${q.symbol}. ${best.invalid}`, 'execution', { notional })
    tryOpen(desk.book, q, best.id, now, notional)
    note(desk, q, 'execution', 'fill', 'approved', `Paper fill routed for ${best.id}.`, 'allocator')
  }
  mark(desk.book, prices)
  mark(desk.luck, prices)
  for (const t of desk.book.closed.slice(-3)) {
    const k = keyOf(t.strategy, (desk.regime as 'TRENDING') || 'RANGING')
    desk.arms[k] = observe(desk.arms[k] ?? freshArm(), t.pnl)
  }
  if (desk.book.closed.length >= 12 && desk.shadows.length < 6) {
    const pnls = desk.book.closed.map(t => t.pnl)
    const wf = walkForward(pnls)
    const luck = expectancy(desk.luck.closed.map(t => t.pnl))
    const judged = judge({ id: `s${desk.shadows.length}`, strategy: 'breakout', param: 'scoreFloor', from: 55, to: 60, incumbent: wf.test, candidate: wf.test + (wf.factor > 1.2 ? 0.4 : -0.4), luck })
    desk.shadows.push(judged)
    note(desk, quotes[0], 'allocator', judged.verdict, 'adapting', judged.why, 'done', { test: wf.test })
  }
  desk.last = quotes
  desk.events = desk.bus.recent()
  return desk
}

function tryOpen(book: Book, q: Quote, strategy: StrategyId, now: number, notional: number) {
  if (!(notional > 1) || book.positions.some(p => p.symbol === q.symbol)) return
  const fill = route(q, notional, 'buy')
  if (!fill.ok) return
  book.cash -= notional
  book.positions.push({ id: `${q.symbol}-${now}`, symbol: q.symbol, market: q.market, strategy, qty: fill.qty, entry: fill.price, cost: notional, opened: now, high: fill.price, poolThen: q.liquidity, taken: 0 })
}

/** Synthetic bars for the desk replay. Deterministic from the seed. */
export function tape(kind: MarketKind, symbol: string, n: number, seed: number, shock = false): Bar[] {
  let px = kind === 'forex' ? (symbol === 'USD/JPY' ? 150 : symbol === 'XAU/USD' ? 2300 : 1.08) : kind === 'major' ? (symbol.startsWith('BTC') ? 64000 : symbol.startsWith('ETH') ? 3200 : 140) : 0.02
  const bars: Bar[] = []
  let s = seed
  const rand = () => { s = (s * 1664525 + 1013904223) >>> 0; return s / 2 ** 32 }
  const t0 = Date.UTC(2026, 11, 1)
  for (let i = 0; i < n; i++) {
    const drift = Math.sin(i / 18) * 0.004 + (rand() - 0.48) * (kind === 'meme' ? 0.03 : 0.004)
    const o = px
    px = Math.max(px * 0.2, px * (1 + drift))
    if (shock && i === n - 3) px *= kind === 'meme' ? 0.55 : 0.97
    bars.push({ t: t0 + i * 60_000, o, h: Math.max(o, px) * 1.002, l: Math.min(o, px) * 0.998, c: px, v: 1000 + rand() * 5000 })
  }
  return bars
}

export function quotesFor(kind: MarketKind | 'all', stepN: number, shock: boolean): Quote[] {
  const kinds: MarketKind[] = kind === 'all' ? ['meme', 'forex', 'major'] : [kind]
  const out: Quote[] = []
  for (const k of kinds) {
    const symbols = k === 'meme' ? ['BONK/SOL', 'WIF/SOL'] : k === 'forex' ? ['EUR/USD', 'XAU/USD'] : ['BTC/USD', 'SOL/USD']
    for (const [i, symbol] of symbols.entries()) {
      const bars = tape(k, symbol, 80 + (stepN % 20), 1000 + i * 17 + stepN, shock && i === 0)
      const safety = k === 'meme' ? (shock && i === 0 ? { ...PASSING, freeze: 'person' as const } : PASSING) : undefined
      out.push(quoteOf(k, symbol, bars, { safety, buys: 10 + (stepN % 7), sells: 8, liquidity: shock && k === 'meme' && i === 0 ? 40_000 : undefined }))
    }
  }
  return out
}
