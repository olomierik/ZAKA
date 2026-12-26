/** One desk step. The same path is used for replay and paper. */
import { PASSING, quoteOf } from './adapters'
import { freshArm, judge, keyOf, observe, walkForward, weigh } from './allocator'
import { MessageBus } from './bus'
import { route } from './execution'
import { quoteFromBars, scenarioQuote } from './feeds'
import { guard } from './guard'
import { expectancy } from './math'
import { detect } from './regime'
import { exitOf, planOf, protections, sizeOf } from './risk'
import { FIT, propose } from './strategies'
import type { Arm, Bar, Book, CoordinationEvent, DeskFill, FeedStatus, MarketKind, Position, Quote, Role, Scenario, Shadow, StrategyId } from './types'
import { MARKETS, ROLES, STRATEGIES, thinMarket } from './types'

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
  equity: number[]
  luckEquity: number[]
  regimes: { at: number; regime: string; symbol: string }[]
  feeds: Record<MarketKind, FeedStatus>
  counts: Record<Role, { pass: number; block: number }>
  startCash: number
  marks: Record<string, number>
  fills: DeskFill[]
  fillN: number
}

const blank = (cash: number): Book => ({
  cash, equity: cash, peak: cash, dayStart: cash, day: '', positions: [], closed: [], recent: [], losses: 0, lastLossAt: 0, halted: null,
})

const emptyCounts = (): Record<Role, { pass: number; block: number }> =>
  Object.fromEntries(ROLES.map(r => [r, { pass: 0, block: 0 }])) as Record<Role, { pass: number; block: number }>

export function openDesk(cash = 10_000): DeskState {
  return {
    bus: new MessageBus(), book: blank(cash), luck: blank(cash), arms: {}, shadows: [], weights: {}, regime: 'RANGING', last: [], events: [],
    equity: [cash], luckEquity: [cash], regimes: [],
    feeds: {
      launchpad: { mode: 'replay', source: 'replay', at: 0 },
      stock: { mode: 'replay', source: 'replay', at: 0 },
      forex: { mode: 'replay', source: 'replay', at: 0 },
      major: { mode: 'replay', source: 'replay', at: 0 },
    },
    counts: emptyCounts(),
    startCash: cash,
    marks: {},
    fills: [],
    fillN: 0,
  }
}

function pushFill(desk: DeskState | null, fill: Omit<DeskFill, 'id'>) {
  if (!desk) return
  desk.fills.push({ ...fill, id: `f${++desk.fillN}` })
  if (desk.fills.length > 400) desk.fills.splice(0, desk.fills.length - 400)
}

function mark(book: Book, prices: Record<string, number>) {
  let eq = book.cash
  for (const p of book.positions) eq += p.qty * (prices[p.symbol] ?? p.entry)
  book.equity = eq
  book.peak = Math.max(book.peak, eq)
}

function note(desk: DeskState, q: Quote, role: CoordinationEvent['role'], action: string, status: CoordinationEvent['status'], reason: string, handoff: CoordinationEvent['handoff'], metrics: CoordinationEvent['metrics'] = {}) {
  desk.bus.emit({ at: q.bars[q.bars.length - 1]?.t ?? Date.now(), market: q.market, symbol: q.symbol, role, action, status, metrics, reason, handoff })
  if (status === 'blocked') desk.counts[role].block++
  else if (status === 'approved' || status === 'active') desk.counts[role].pass++
}

const EXIT_WORDS: Record<string, string> = {
  stop: 'stop-loss', target: 'take-profit', partial: 'take-profit', partial2: 'take-profit',
  trail: 'trailing stop', time: 'time stop', 'pool drain': 'pool drain',
}

function recordClose(book: Book, p: Position, q: Quote, proceeds: number, cost: number, fee: number, slipBps: number, exit: number, reason: string, at: number) {
  const pnl = proceeds - cost
  book.closed.push({
    symbol: p.symbol, market: p.market, strategy: p.strategy, side: 'buy',
    pnl, pct: cost ? (pnl / cost) * 100 : 0, at,
    entry: p.entry, exit, size: cost, fee, slipBps, reason: EXIT_WORDS[reason] ?? reason,
  })
}

function closePart(book: Book, p: Position, q: Quote, share: number, reason: string, desk: DeskState | null) {
  const sold = p.qty * share
  const fill = route(q, sold * q.price, 'sell')
  const proceeds = fill.ok ? sold * fill.price - fill.fee : 0
  const cost = p.cost * share
  const at = q.bars[q.bars.length - 1]?.t ?? Date.now()
  book.cash += proceeds
  recordClose(book, p, q, proceeds, cost, fill.fee, fill.slipBps, fill.price || q.price, reason, at)
  pushFill(desk, { at, market: p.market, symbol: p.symbol, strategy: p.strategy, side: 'sell', price: fill.price || q.price, qty: sold, notional: sold * q.price, fee: fill.fee, slipBps: fill.slipBps, action: 'partial', share, pnl: proceeds - cost })
  p.qty -= sold
  p.cost -= cost
}

function manage(book: Book, q: Quote, now: number, desk: DeskState | null) {
  const keep: Position[] = []
  for (const p of book.positions.filter(x => x.symbol === q.symbol)) {
    p.high = Math.max(p.high, q.price)
    const why = exitOf(p, q.price, q.liquidity, Date.now())
    if (!why) { keep.push(p); continue }
    if (why === 'partial') { closePart(book, p, q, 0.4, why, desk); p.taken = 1; keep.push(p); continue }
    if (why === 'partial2') { closePart(book, p, q, 0.5, why, desk); p.taken = 2; keep.push(p); continue }
    const fill = route(q, p.qty * q.price, 'sell')
    const proceeds = fill.ok ? p.qty * fill.price - fill.fee : 0
    const pnl = proceeds - p.cost
    book.cash += proceeds
    recordClose(book, p, q, proceeds, p.cost, fill.fee, fill.slipBps, fill.price || q.price, why, now)
    pushFill(desk, { at: now, market: p.market, symbol: p.symbol, strategy: p.strategy, side: 'sell', price: fill.price || q.price, qty: p.qty, notional: p.qty * q.price, fee: fill.fee, slipBps: fill.slipBps, action: 'close', share: 1, pnl })
    book.recent.push({ symbol: p.symbol, at: now })
    if (pnl < 0) { book.losses++; book.lastLossAt = now } else book.losses = 0
  }
  book.positions = [...book.positions.filter(x => x.symbol !== q.symbol), ...keep]
}

export function step(desk: DeskState, quotes: Quote[], seed: number): DeskState {
  const prices = { ...desk.marks, ...Object.fromEntries(quotes.map(q => [q.symbol, q.price])) }
  desk.marks = prices
  const now = quotes[0]?.bars[quotes[0].bars.length - 1]?.t ?? Date.now()
  for (const q of quotes) {
    const feed = q.feed ?? 'replay'
    desk.feeds[q.market] = { mode: feed, source: q.source ?? feed, at: now }
    note(desk, q, 'ingest', 'snapshot', 'active', `Normalized ${q.symbol}: spread ${q.spreadBps.toFixed(1)} bp, depth ${Math.round(q.liquidity)}. ${feed} via ${q.source ?? 'replay'}.`, 'guard', { price: q.price, spreadBps: q.spreadBps, feed })
    const blocked = guard(q)
    if (blocked) { note(desk, q, 'guard', 'refuse', 'blocked', blocked, 'done', { buys: q.buys, sells: q.sells }); continue }
    note(desk, q, 'guard', 'pass', 'approved', 'Safety checks passed.', 'regime')
    const reg = detect(q)
    desk.regime = reg.regime
    desk.regimes.push({ at: now, regime: reg.regime, symbol: q.symbol })
    if (desk.regimes.length > 80) desk.regimes.splice(0, desk.regimes.length - 80)
    note(desk, q, 'regime', reg.regime, 'evaluating', reg.why, 'strategy', reg.metrics)
    manage(desk.book, q, now, desk)
    manage(desk.luck, q, now, null)
    const weights = weigh(desk.arms, reg.regime, [...STRATEGIES], seed, desk.weights)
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
    const plan = planOf(best.id, q)
    const notional = sizeOf(desk.book, q, plan.stopPct ?? 8) * (0.6 + 0.4 * (weights[best.id] ?? 0.2))
    note(desk, q, 'risk', 'size', 'approved', `Risk budget sizes ${notional.toFixed(2)} on ${q.symbol}. ${best.invalid}`, 'execution', { notional })
    tryOpen(desk.book, q, best.id, now, notional, plan, desk)
    note(desk, q, 'execution', 'fill', 'approved', `Paper fill routed for ${best.id}.`, 'allocator')
  }
  mark(desk.book, prices)
  mark(desk.luck, prices)
  desk.equity.push(desk.book.equity)
  desk.luckEquity.push(desk.luck.equity)
  if (desk.equity.length > 240) { desk.equity.splice(0, desk.equity.length - 240); desk.luckEquity.splice(0, desk.luckEquity.length - 240) }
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
    if (quotes[0]) note(desk, quotes[0], 'allocator', judged.verdict, 'adapting', judged.why, 'done', { test: wf.test })
  }
  desk.last = quotes
  desk.events = desk.bus.recent()
  return desk
}

function tryOpen(book: Book, q: Quote, strategy: StrategyId, now: number, notional: number, plan: ReturnType<typeof planOf> = planOf(strategy, q), desk: DeskState | null = null) {
  if (!(notional > 1) || book.positions.some(p => p.symbol === q.symbol)) return
  const fill = route(q, notional, 'buy')
  if (!fill.ok) return
  book.cash -= notional
  book.positions.push({ id: `${q.symbol}-${now}`, symbol: q.symbol, market: q.market, strategy, qty: fill.qty, entry: fill.price, cost: notional, opened: Date.now(), high: fill.price, poolThen: q.liquidity, taken: 0, ...plan })
  pushFill(desk, { at: now, market: q.market, symbol: q.symbol, strategy, side: 'buy', price: fill.price, qty: fill.qty, notional, fee: fill.fee, slipBps: fill.slipBps, action: 'open', share: 1, pnl: 0 })
}

const STOCK_PX: Record<string, number> = { NVDA: 140, TSLA: 250, AAPL: 220, SPY: 580, MSFT: 420, AMZN: 190, META: 520, QQQ: 500 }

export function symbolsOf(kind: MarketKind): string[] {
  if (kind === 'launchpad') return ['PONS/ETH', 'FLAP/ETH']
  if (kind === 'stock') return ['NVDA', 'TSLA', 'AAPL', 'SPY']
  if (kind === 'forex') return ['EUR/USD', 'GBP/USD', 'USD/JPY', 'XAU/USD']
  return ['BTC/USD', 'ETH/USD']
}

/** Synthetic bars for the desk replay. Deterministic from the seed. */
export function tape(kind: MarketKind, symbol: string, n: number, seed: number, shock = false): Bar[] {
  let px = kind === 'forex' ? (symbol === 'USD/JPY' ? 150 : symbol === 'XAU/USD' ? 2300 : 1.08)
    : kind === 'major' ? (symbol.startsWith('BTC') ? 64000 : 3200)
    : kind === 'stock' ? (STOCK_PX[symbol] ?? 100)
    : 0.02
  const bars: Bar[] = []
  let s = seed
  const rand = () => { s = (s * 1664525 + 1013904223) >>> 0; return s / 2 ** 32 }
  const t0 = Date.UTC(2026, 11, 1, 13)
  for (let i = 0; i < n; i++) {
    const wave = Math.sin(i / 18) * 0.004 + (rand() - 0.48) * (thinMarket(kind) ? 0.03 : kind === 'stock' ? 0.006 : 0.004)
    const lift = i > n - 8 ? (thinMarket(kind) ? 0.004 : 0.0035) : 0
    const o = px
    px = Math.max(px * 0.2, px * (1 + wave + lift))
    if (shock && i === n - 3) px *= thinMarket(kind) ? 0.55 : 0.97
    bars.push({ t: t0 + i * 60_000, o, h: Math.max(o, px) * 1.002, l: Math.min(o, px) * 0.998, c: px, v: 1000 + rand() * 5000 })
  }
  return bars
}

function replayQuote(k: MarketKind, symbol: string, bars: Bar[], shock: boolean, i: number, buys: number): Quote {
  const thin = thinMarket(k)
  const safety = thin ? (shock && i === 0 ? { ...PASSING, lpHow: 'open' as const, lpFixed: 10, taxSell: 25 } : PASSING) : undefined
  return quoteFromBars(k, symbol, bars, {
    safety, buys, sells: 7, buys5: 14, sells5: 6, buyers5: 9,
    change5: thin ? -0.4 : undefined, change60: thin ? 3.2 : undefined, volume: thin ? 40_000 : undefined,
    liquidity: shock && thin && i === 0 ? 40_000 : undefined,
    launchpad: thin ? (symbol.startsWith('FLAP') ? 'Flap' : 'PONS') : undefined,
    feed: 'replay', source: 'replay',
  })
}

/** One continuous replay tape per symbol, so paper positions are not re-priced by a new random path each step. */
export function nextReplay(hist: Map<string, Bar[]>, kind: MarketKind | 'all', stepN: number, shock: boolean, scenario: Scenario = shock ? 'shock' : 'none'): Quote[] {
  const kinds: MarketKind[] = kind === 'all' ? [...MARKETS] : [kind]
  const out: Quote[] = []
  for (const k of kinds) {
    for (const [i, symbol] of symbolsOf(k).entries()) {
      const key = `${k}:${symbol}`
      let bars = hist.get(key)
      if (!bars?.length) bars = tape(k, symbol, 80, 1000 + i * 17, false)
      else {
        const prev = bars[bars.length - 1]
        const seed = 1000 + i * 17 + stepN * 13
        const wobble = Math.sin(stepN / 9 + i) * (thinMarket(k) ? 0.006 : 0.0012)
        const shockMove = shock && i === 0 ? (thinMarket(k) ? -0.4 : -0.05) : 0
        const c = Math.max(prev.c * 0.2, prev.c * (1 + wobble + shockMove + ((seed % 7) - 3) * (thinMarket(k) ? 0.0015 : 0.00025)))
        bars = [...bars.slice(-119), { t: prev.t + 60_000, o: prev.c, h: Math.max(prev.c, c) * 1.001, l: Math.min(prev.c, c) * 0.999, c, v: 1200 + (seed % 4000) }]
      }
      hist.set(key, bars)
      const q = replayQuote(k, symbol, bars, shock, i, 16)
      out.push(scenario === 'none' ? q : scenarioQuote(q, i === 0 ? scenario : 'none'))
    }
  }
  return out
}

export function quotesFor(kind: MarketKind | 'all', stepN: number, shock: boolean, scenario: Scenario = shock ? 'shock' : 'none'): Quote[] {
  const kinds: MarketKind[] = kind === 'all' ? [...MARKETS] : [kind]
  const out: Quote[] = []
  for (const k of kinds) {
    for (const [i, symbol] of symbolsOf(k).entries()) {
      const bars = tape(k, symbol, 80 + (stepN % 20), 1000 + i * 17 + stepN, shock && i === 0)
      const q = replayQuote(k, symbol, bars, shock, i, 10 + (stepN % 7))
      out.push(scenario === 'none' ? q : scenarioQuote(q, i === 0 ? scenario : 'none'))
    }
  }
  return out
}

export { quoteOf }
