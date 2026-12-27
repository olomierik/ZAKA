/** The desk's tested strategies. They look at finished days only, and trade at the next day's opening price.
 *  Chosen on prices up to 2025, then run once on 2026: docs/SOLDEX.md, "The seven agents' strategies". */
import { route } from './execution'
import { MessageBus } from './bus'
import { openDesk, type DeskState } from './engine'
import { quoteFromBars } from './feeds'
import { guard } from './guard'
import { maxDrawdown, profitFactor } from './math'
import type { Bar, Book, CoordinationEvent, DeskFill, MarketKind, Position, Quote, StrategyId } from './types'

export const DAY = 86_400_000
/** The public record starts here. The server keeps it (convex/desk.ts), from the same prices for everyone. */
export const SINCE = Date.UTC(2026, 11, 27)
/** Days of prices a rule needs before it can say anything. */
export const WARMUP = 201
/** Shares of the book: the most in one trade, how far an ordinary day should move it, and the least worth buying. */
export const SIZE = { most: 0.25, dayMove: 0.005, least: 0.01 } as const

export type History = { market: MarketKind; symbol: string; bars: Bar[]; /** Its own rules, instead of its market’s. */ rules?: Rule[] }
export type Rule = 'trend' | 'dip' | 'drop'
export type Reading = { rule: Rule; buy: boolean; up: boolean; why: string }
export type Step = { n: number; role: string; title: string; detail: string }
export type Line = { price: number; what: string }

const DEPTH: Record<MarketKind, Partial<Quote>> = {
  major: { liquidity: 12_000_000, buys: 20, sells: 18, spreadBps: 2 }, stock: { liquidity: 6_000_000, buys: 18, sells: 16, spreadBps: 6 }, forex: { liquidity: 8_000_000 }, launchpad: {},
}
export const strategyOf = (r: Rule): StrategyId => (r === 'trend' ? 'breakout' : 'reversion')
export const ruleOf = (p: Pick<Position, 'strategy' | 'market'>): Rule => (p.strategy === 'breakout' ? 'trend' : p.market === 'stock' ? 'dip' : 'drop')
export const rulesFor = (m: MarketKind): Rule[] => (m === 'major' ? ['trend', 'drop'] : m === 'stock' ? ['dip'] : m === 'forex' ? ['drop'] : [])
export const RULE_NAME: Record<Rule, string> = { trend: '30-day trend', dip: 'Short dip', drop: 'Sharp drop' }

export const average = (b: Bar[], n: number) => { let s = 0; for (let i = b.length - n; i < b.length; i++) s += b[i].c; return s / n }
/** How one-sided the last two days were, 0 to 100. Under 10 is a sharp little dip. */
function rsi2(b: Bar[]) {
  let up = 0, down = 0
  for (let i = 1; i < b.length; i++) { const x = b[i].c - b[i - 1].c; up = (up + Math.max(0, x)) / 2; down = (down + Math.max(0, -x)) / 2 }
  return down === 0 ? 100 : 100 - 100 / (1 + up / down)
}
/** An ordinary day's movement, in price. */
export function usual(b: Bar[], n = 14) {
  let a = 0
  b.forEach((q, i) => { const p = b[i - 1]?.c ?? q.o, r = Math.max(q.h - q.l, Math.abs(q.h - p), Math.abs(q.l - p)); a = i < n ? (a * i + r) / (i + 1) : (a * (n - 1) + r) / n })
  return a
}
const bounce = (r: Rule, m: MarketKind) => (r === 'dip' ? 5 : m === 'forex' ? 20 : 10)
const longest = (r: Rule) => (r === 'dip' ? 20 : 30)

/** What a rule makes of the days so far. `b` is finished days, oldest first. */
export function read(rule: Rule, b: Bar[]): Reading {
  const c = b[b.length - 1].c
  if (rule === 'trend') {
    const a = average(b, 30), then = b[b.length - 31].c, up = c > a && c > then
    return { rule, up, buy: up, why: up ? 'Higher than 30 days ago and above its 30-day average, so there’s a trend to follow.' : c <= a ? 'Below its 30-day average, so there’s no trend to follow.' : 'Not higher than 30 days ago, so there’s no trend to follow.' }
  }
  const long = rule === 'dip' ? 100 : 200, up = c > average(b, long)
  if (!up) return { rule, up, buy: false, why: `Below its ${long}-day average. Dips are only bought in markets that are going up.` }
  if (rule === 'dip') {
    const r = rsi2(b), buy = r < 10
    return { rule, up, buy, why: buy ? 'A sharp two-day dip in a market that’s going up.' : 'Going up, but there’s no sharp dip to buy.' }
  }
  const high = Math.max(...b.slice(-11, -1).map(q => q.h)), fall = (high - c) / usual(b), buy = fall > 3
  return { rule, up, buy, why: buy ? `Fell ${fall.toFixed(1)} ordinary days’ worth from its 10-day high, in a market that’s going up.` : `Going up, and ${fall > 0 ? `${fall.toFixed(1)} ordinary days’ worth` : 'not at all'} under its 10-day high. It buys at 3.` }
}

/** Why a position should be sold at the next open, or null to keep it. `held` is how many days it has had. */
export function leave(p: Pick<Position, 'strategy' | 'market'>, b: Bar[], held: number): string | null {
  const rule = ruleOf(p)
  if (rule === 'trend') return read('trend', b).up ? null : 'the trend ended'
  if (b[b.length - 1].c > average(b, bounce(rule, p.market))) return 'back over its average'
  return held >= longest(rule) ? 'time ran out' : null
}
/** The price a held position is waiting for. */
export function lineOf(p: Pick<Position, 'strategy' | 'market'>, b: Bar[]): Line {
  const rule = ruleOf(p)
  return rule === 'trend' ? { price: Math.max(average(b, 30), b[b.length - 31].c), what: 'Sells if a day closes under' } : { price: average(b, bounce(rule, p.market)), what: 'Sells once a day closes over' }
}
/** A quarter of the book at most, and less in wilder markets, so an ordinary day moves the book by about half a percent. */
export function putIn(equity: number, cash: number, b: Bar[], part = 1) {
  let a = 0
  for (const q of b.slice(-14)) a += (q.h - q.l) / q.c / 14
  const n = Math.min(equity * Math.min(SIZE.most, a > 0 ? SIZE.dayMove / a : 0) * part, cash)
  return n >= equity * SIZE.least ? n : 0
}

export type DayDesk = DeskState & {
  trail: Record<string, Step[]>; heldDays: Record<string, number>; days: number[]
  /** The last day each market was dealt with, and the day being dealt with now. */
  done: Record<string, number>; day: number
  /** Its owner has paused it: what it holds is still sold when it's due, and nothing new is bought. */
  resting: boolean
  /** Each trade as a part of the usual size. Not set: all of it. */
  part?: number
}

/** The same draw for everyone, from the date and the market. */
function luckyNumber(symbol: string, t: number) {
  let h = Math.floor(t / DAY) ^ 0x9e3779b9
  for (const ch of symbol) h = Math.imul(h ^ ch.charCodeAt(0), 2654435761)
  h ^= h >>> 15; h = Math.imul(h, 2246822519); h ^= h >>> 13
  return (h >>> 0) / 2 ** 32
}
const worth = (k: Book, marks: Record<string, number>) => k.cash + k.positions.reduce((s, p) => s + p.qty * (marks[p.symbol] ?? p.entry), 0)
export const quoteDay = (h: Pick<History, 'market' | 'symbol'>, bars: Bar[], extra: Partial<Quote> = {}): Quote => {
  const last = bars[bars.length - 1], prev = bars[bars.length - 2] ?? last
  return quoteFromBars(h.market, h.symbol, bars, { ...DEPTH[h.market], change5: (last.c / (bars[bars.length - 6] ?? last).c - 1) * 100, change60: (last.c / prev.c - 1) * 100, feed: 'live', ...extra })
}

/** One day in one market: sell what's due at the open, then maybe buy. */
function trade(desk: DayDesk, h: History, i: number) {
  const { market, symbol } = h, t = h.bars[i].t, open = h.bars[i].o, past = h.bars.slice(Math.max(0, i - 400), i), key = Math.floor(t / DAY)
  const q = quoteDay(h, [...past.slice(-30), { t, o: open, h: open, l: open, c: open, v: 0 }])
  const say = (role: CoordinationEvent['role'], action: string, status: CoordinationEvent['status'], reason: string, handoff: CoordinationEvent['handoff']) => {
    desk.bus.emit({ at: t, market, symbol, role, action, status, metrics: { price: open }, reason, handoff })
    if (status === 'blocked') desk.counts[role].block++; else if (status !== 'evaluating') desk.counts[role].pass++
    lines.push([role, reason])
  }
  const lines: [string, string][] = []
  const book = (k: Book, p: Position, why: string, lucky: boolean) => {
    const f = route(q, p.qty * open, 'sell'), got = p.qty * f.price - f.fee, pnl = got - p.cost
    k.cash += got
    k.positions = k.positions.filter(x => x !== p)
    k.closed.push({ symbol, market, strategy: p.strategy, side: 'buy', pnl, pct: (pnl / p.cost) * 100, at: t, entry: p.entry, exit: f.price, size: p.cost, fee: f.fee, slipBps: f.slipBps, reason: why })
    if (!lucky) fill({ at: t, market, symbol, strategy: p.strategy, side: 'sell', price: f.price, qty: p.qty, notional: p.qty * open, fee: f.fee, slipBps: f.slipBps, action: 'close', share: 1, pnl })
    return pnl
  }
  const fill = (f: Omit<DeskFill, 'id'>) => { desk.fills.push({ ...f, id: `${symbol}-${key}-${f.side}` }) }
  const buy = (k: Book, strategy: StrategyId, put: number, lucky: boolean) => {
    const f = route(q, put, 'buy')
    k.cash -= put
    k.positions.push({ id: `${symbol}-${key}`, symbol, market, strategy, qty: f.qty, entry: f.price, cost: put, opened: t, high: open, poolThen: q.liquidity, taken: 0 })
    if (!lucky) fill({ at: t, market, symbol, strategy, side: 'buy', price: f.price, qty: f.qty, notional: put, fee: f.fee, slipBps: f.slipBps, action: 'open', share: 1, pnl: 0 })
  }
  desk.marks[symbol] = open

  // Sense Luck: buys the same markets on random days, with the same sizes, and holds eight days.
  const mine = desk.luck.positions.find(p => p.symbol === symbol)
  if (mine) { const id = 'luck ' + mine.id; desk.heldDays[id] = (desk.heldDays[id] ?? 0) + 1; if (desk.heldDays[id] >= 8) book(desk.luck, mine, 'time ran out', true) }
  else if (luckyNumber(symbol, t) < 1 / 25) { const put = putIn(worth(desk.luck, desk.marks), desk.luck.cash, past, desk.part); if (put) buy(desk.luck, 'luck', put, true) }

  say('ingest', 'snapshot', 'active', `${symbol} opened at ${show(open)}, and ${past.length} finished days are in.`, 'guard')
  const last = past[past.length - 1]
  const bad = past.length < WARMUP ? 'It hasn’t enough past days to judge.' : !(open > 0) ? 'There’s no price.' : Math.abs(open / last.c - 1) > 0.6 ? 'The price jumped too far to be believed.' : null
  if (bad) { say('guard', 'refuse', 'blocked', bad, 'done'); return }
  say('guard', 'pass', 'approved', 'The price is real and there’s enough history.', 'regime')
  const readings = (h.rules ?? rulesFor(market)).map(r => read(r, past)), up = readings.some(r => r.up)
  desk.regimes = [...desk.regimes.filter(r => r.symbol !== symbol), { at: t, regime: up ? 'TRENDING' : 'RANGING', symbol }]
  say('regime', up ? 'TRENDING' : 'RANGING', 'active', up ? 'It’s going up over the long run.' : 'It isn’t going up over the long run.', 'strategy')
  const done = (id: string) => { desk.trail[id] = lines.map(([role, detail], n) => ({ n: n + 1, role, title: TITLES[role] ?? role, detail })) }

  const held = desk.book.positions.find(p => p.symbol === symbol)
  if (held) {
    const n = desk.heldDays[held.id] = (desk.heldDays[held.id] ?? 0) + 1, why = leave(held, past, n)
    if (!why) { say('strategy', 'hold', 'evaluating', `Holding. ${lineOf(held, past).what} ${show(lineOf(held, past).price)}.`, 'done'); return }
    say('strategy', held.strategy, 'approved', `Sell: ${why}.`, 'risk')
    say('risk', 'exit', 'approved', 'Sell all of it.', 'execution')
    const pnl = book(desk.book, held, why, false)
    say('execution', 'fill', 'approved', `Sold at ${show(open)}, costs included in the result.`, 'allocator')
    say('allocator', 'score', 'adapting', `${pnl > 0 ? 'A win' : 'A loss'} of $${Math.abs(pnl).toFixed(2)} for the ${RULE_NAME[ruleOf(held)].toLowerCase()} rule.`, 'done')
    done(`${symbol}-${key}-sell`)
    return
  }
  const pick = readings.find(r => r.buy)
  if (!pick) { say('strategy', 'wait', 'evaluating', readings[0].why, 'done'); return }
  say('strategy', strategyOf(pick.rule), 'approved', pick.why, 'risk')
  desk.book.equity = worth(desk.book, desk.marks); desk.book.peak = Math.max(desk.book.peak, desk.book.equity)
  if (desk.book.equity <= desk.book.peak * 0.8) desk.book.halted = 'The book is down 20% from its best, so buying has stopped.'
  if (desk.resting) { say('risk', 'Paused', 'blocked', 'You’ve paused buying.', 'done'); return }
  if (desk.book.halted) { say('risk', 'MaxDrawdown', 'blocked', desk.book.halted, 'done'); return }
  const put = putIn(desk.book.equity, desk.book.cash, past, desk.part)
  if (!put) { say('risk', 'NoCash', 'blocked', 'There’s no money left to put in.', 'done'); return }
  say('risk', 'size', 'approved', `Put in $${put.toFixed(0)}, ${((put / desk.book.equity) * 100).toFixed(0)}% of the book, because of how much it moves in a day.`, 'execution')
  buy(desk.book, strategyOf(pick.rule), put, false)
  say('execution', 'fill', 'approved', `Bought at ${show(open)} with pretend money, costs included.`, 'allocator')
  say('allocator', 'note', 'adapting', 'Will score the rule once it’s sold.', 'done')
  done(`${symbol}-${key}-buy`)
}
const TITLES: Record<string, string> = { ingest: 'Ingest', guard: 'Safety Guard', regime: 'Regime', strategy: 'Strategy', risk: 'Risk', execution: 'Execution', allocator: 'Allocator' }
const show = (n: number) => (n >= 100 ? n.toLocaleString('en-US', { maximumFractionDigits: 2 }) : n.toFixed(4))

const keyOf = (t: number) => Math.floor(t / DAY)
export const openDays = (cash = 10_000): DayDesk => ({ ...openDesk(cash), bus: new MessageBus(), trail: {}, heldDays: {}, days: [], done: {}, day: 0, resting: false })
type Watch = (h: History, i: number, events: CoordinationEvent[], fills: DeskFill[]) => void

/** What holding something overnight costs, as a share of its value for a whole year. Zero: nothing. */
export type Nightly = (symbol: string, market: MarketKind, t: number) => number
/** What brokers charged a year in December 2026, on the whole trade. Shares: the US interest rate (4.14%) plus 2.5%, Pepperstone's own formula.
 *  Forex and gold: IC Markets' nightly figures, as a yearly rate. Brokers pay a little for holding dollars against yen; that's left out.
 *  Crypto is free to hold in your own wallet, which is how it's counted here. At a broker it's 16% (IG) to 22.5% (Pepperstone). */
export const NIGHTS: Record<string, number> = { stock: 0.066, 'XAU/USD': 0.052, 'EUR/USD': 0.026, 'GBP/USD': 0.014 }
export const usualNights: Nightly = (symbol, market) => NIGHTS[symbol] ?? NIGHTS[market] ?? 0
/** Charges for the nights until the market day that comes next. It's part of what each trade cost. */
function sleep(desk: DayDesk, nights: number, nightly: Nightly) {
  for (const b of [desk.book, desk.luck]) for (const p of b.positions) {
    const fee = p.qty * (desk.marks[p.symbol] ?? p.entry) * nightly(p.symbol, p.market, desk.day * DAY) * nights / 360
    b.cash -= fee; p.cost += fee
  }
}
/** Ends a day: what everything closed at, and what the books are worth. */
function settle(desk: DayDesk, all: History[]) {
  for (const h of all) for (let i = h.bars.length - 1; i >= 0 && keyOf(h.bars[i].t) >= desk.day; i--) if (keyOf(h.bars[i].t) === desk.day) desk.marks[h.symbol] = h.bars[i].c
  for (const b of [desk.book, desk.luck]) { b.equity = worth(b, desk.marks); b.peak = Math.max(b.peak, b.equity) }
  desk.equity.push(desk.book.equity); desk.luckEquity.push(desk.luck.equity); desk.days.push(desk.day * DAY)
}
/** Takes a desk through every market day it hasn't dealt with, in the order they opened. Answers how many there were. */
export function advance(desk: DayDesk, all: History[], since: number, watch?: Watch, nightly: Nightly = usualNights): number {
  const from = keyOf(since), jobs: { h: History; i: number; k: number; n: number }[] = []
  all.forEach((h, n) => { for (let i = h.bars.length - 1; i >= 0; i--) { const k = keyOf(h.bars[i].t); if (k < from || k <= (desk.done[h.symbol] ?? 0)) break; jobs.push({ h, i, k, n }) } })
  jobs.sort((x, y) => x.k - y.k || x.h.bars[x.i].t - y.h.bars[y.i].t || x.n - y.n)
  for (const { h, i, k } of jobs) {
    if (k > desk.day) { if (desk.day) { settle(desk, all); sleep(desk, k - desk.day, nightly) } desk.day = k }
    const n = desk.fills.length
    trade(desk, h, i)
    desk.done[h.symbol] = k
    watch?.(h, i, desk.bus.recent().filter(e => e.at === h.bars[i].t && e.symbol === h.symbol), desk.fills.slice(n))
  }
  return jobs.length
}
/** Runs the seven agents over every day from `since`, one book for all markets. `watch` hears each market's day. */
export function runDays(all: History[], since: number, watch?: Watch, cash = 10_000, nightly?: Nightly): DayDesk {
  const desk = openDays(cash)
  if (advance(desk, all, since, watch, nightly)) settle(desk, all)
  desk.weights = shares(desk.book, desk.marks)
  desk.events = desk.bus.recent()
  return desk
}

/** What the server keeps of a desk. The newest trades keep what each agent said. */
const KEEP = { fills: 400, trail: 60, closed: 1_000 } as const
export function pack(desk: DayDesk): string {
  const { book, luck, startCash, marks, heldDays, days, done, day, resting, part, equity, luckEquity, regimes } = desk
  const fills = desk.fills.slice(-KEEP.fills), told = new Set(fills.slice(-KEEP.trail).map(f => f.id)), open = new Set([...book.positions.map(p => p.id), ...luck.positions.map(p => 'luck ' + p.id)])
  return JSON.stringify({
    startCash, marks, days, done, day, resting, part, equity, luckEquity, regimes, fills,
    book: { ...book, closed: book.closed.slice(-KEEP.closed) }, luck: { ...luck, closed: luck.closed.slice(-KEEP.closed) },
    heldDays: Object.fromEntries(Object.entries(heldDays).filter(([id]) => open.has(id))), trail: Object.fromEntries(Object.entries(desk.trail).filter(([id]) => told.has(id))),
  })
}
export function unpack(kept: string): DayDesk {
  const k = JSON.parse(kept)
  return { ...openDays(k.startCash), ...k }
}
/** A kept desk at the prices of this moment, for showing. */
export function asOf(kept: string, prices: Record<string, number>): DayDesk {
  const desk = unpack(kept)
  Object.assign(desk.marks, prices)
  if (desk.day) {
    for (const b of [desk.book, desk.luck]) { b.equity = worth(b, desk.marks); b.peak = Math.max(b.peak, b.equity) }
    desk.equity.push(desk.book.equity); desk.luckEquity.push(desk.luck.equity); desk.days.push(desk.day * DAY)
  }
  desk.weights = shares(desk.book, desk.marks)
  return desk
}
/** How much of the book each kind of trade holds right now. */
export function shares(book: Book, marks: Record<string, number>): Record<string, number> {
  const all = worth(book, marks), out: Record<string, number> = { breakout: 0, reversion: 0, cash: all > 0 ? book.cash / all : 1 }
  for (const p of book.positions) out[p.strategy] = (out[p.strategy] ?? 0) + (p.qty * (marks[p.symbol] ?? p.entry)) / all
  return out
}
export const scoreOf = (desk: DayDesk) => {
  const pnls = desk.book.closed.map(t => t.pnl), wins = pnls.filter(p => p > 0).length
  return { trades: pnls.length, wins, winRate: pnls.length ? (wins / pnls.length) * 100 : 0, factor: profitFactor(pnls), drawdown: maxDrawdown(desk.equity), netPnl: desk.book.equity - desk.startCash, luckPnl: desk.luck.equity - desk.startCash }
}
/** Joins bars that fall on the same day, which price services send for a day still in progress. */
export function oneADay(bars: Bar[]): Bar[] {
  const out: Bar[] = []
  for (const b of bars) {
    if (!(b.c > 0 && b.o > 0)) continue
    const p = out[out.length - 1]
    if (p && keyOf(p.t) === keyOf(b.t)) { p.h = Math.max(p.h, b.h); p.l = Math.min(p.l, b.l); p.c = b.c; p.v = Math.max(p.v, b.v) } else out.push({ ...b })
  }
  return out
}
const london = new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/London', year: 'numeric', month: '2-digit', day: '2-digit' })
/** Currency days start at midnight in London, which is the evening before in UTC for half the year. There are none at weekends. */
export function currencyDays(bars: Bar[]): Bar[] {
  return oneADay(bars.map(b => ({ ...b, t: Date.parse(london.format(b.t) + 'T00:00:00Z') })).filter(b => { const w = new Date(b.t).getUTCDay(); return w > 0 && w < 6 }))
}
export const daysOf = (market: MarketKind, symbol: string, bars: Bar[]) => (market === 'forex' && symbol !== 'XAU/USD' ? currencyDays(bars) : oneADay(bars))
/** Adds what a price service says now to the days already kept. A day that's over never changes again, and nor does an open: only the newest day's high, low and close do, until the next one begins. */
export function addDays(kept: Bar[], fresh: Bar[]): Bar[] {
  const last = kept[kept.length - 1]
  if (!last) return fresh
  const end = fresh.find(b => keyOf(b.t) === keyOf(last.t))
  return [...kept.slice(0, -1), end ? { ...last, h: Math.max(last.h, end.h), l: Math.min(last.l, end.l), c: end.c, v: end.v } : last, ...fresh.filter(b => keyOf(b.t) > keyOf(last.t))]
}

/** Every market the agents trade, and what the price services call it. */
export const TRADED: { market: MarketKind; symbol: string; asks: string }[] = [
  { market: 'major', symbol: 'BTC/USD', asks: 'BTC-USD' }, { market: 'major', symbol: 'ETH/USD', asks: 'ETH-USD' },
  ...['NVDA', 'TSLA', 'AAPL', 'SPY', 'MSFT', 'AMZN', 'META', 'QQQ'].map(s => ({ market: 'stock' as const, symbol: s, asks: s })),
  { market: 'forex', symbol: 'EUR/USD', asks: 'EURUSD=X' }, { market: 'forex', symbol: 'GBP/USD', asks: 'GBPUSD=X' }, { market: 'forex', symbol: 'USD/JPY', asks: 'USDJPY=X' }, { market: 'forex', symbol: 'XAU/USD', asks: 'GC=F' },
]

// ── What the pages show ──────────────────────────────────────────────

/** Walks one market past the agents as things stand now, for the floor. It never trades. */
export function look(bus: MessageBus, counts: DeskState['counts'], q: Quote, now: number, closed: boolean, desk: DayDesk | null) {
  const say = (role: CoordinationEvent['role'], action: string, status: CoordinationEvent['status'], reason: string, handoff: CoordinationEvent['handoff']) => {
    bus.emit({ at: now, market: q.market, symbol: q.symbol, role, action, status, metrics: { price: q.price }, reason, handoff })
    if (status === 'blocked') counts[role].block++; else counts[role].pass++
  }
  say('ingest', 'snapshot', 'active', `${q.symbol} is at ${show(q.price)}.${closed ? ' Its market is shut.' : ''}`, 'guard')
  if (q.market === 'launchpad') {
    const no = guard(q)
    if (no) return say('guard', 'refuse', 'blocked', no, 'done')
    say('guard', 'pass', 'approved', 'Passed the safety checks.', 'regime')
    return say('strategy', 'watch', 'evaluating', 'Watching only. There are no past prices to test a strategy on yet.', 'done')
  }
  const t = Math.floor(now / DAY), last = q.bars[q.bars.length - 1], past = Math.floor(last.t / DAY) >= t ? q.bars.slice(0, -1) : q.bars
  if (past.length < WARMUP) return say('guard', 'refuse', 'blocked', 'It hasn’t enough past days to judge.', 'done')
  say('guard', 'pass', 'approved', 'The price is real and there’s enough history.', 'regime')
  const all = rulesFor(q.market).map(r => read(r, past)), up = all.some(r => r.up), held = desk?.book.positions.find(p => p.symbol === q.symbol)
  say('regime', up ? 'TRENDING' : 'RANGING', 'active', up ? 'It’s going up over the long run.' : 'It isn’t going up over the long run.', 'strategy')
  if (held) { const l = lineOf(held, past); return say('strategy', 'hold', 'evaluating', `Holding. ${l.what} ${show(l.price)}.`, 'done') }
  say('strategy', 'wait', 'evaluating', (all.find(r => r.buy) ?? all[0]).why, 'done')
}

export type Point = { t: number; value: number }
export type ChartTrade = { id: string; at: number; symbol: string; market: MarketKind; side: 'buy' | 'sell'; price: number; strategy: StrategyId; pnl: number; steps: Step[] }
export type ChartModel = { symbol: string; bars: Bar[]; averages: Record<'a30' | 'a100' | 'a200', Point[]>; trades: ChartTrade[]; open: { entry: number; line: Line } | null; summary: ReturnType<typeof scoreOf> | null }
export const SHOWN = 200

/** The chart: the last 200 days, the averages the rules use, and what this desk did. */
export function dayChart(q: Quote, desk: DayDesk | null, summary = false): ChartModel {
  const bars = q.bars.slice(-SHOWN), from = q.bars.length - bars.length, thin = q.market === 'launchpad'
  const line = (n: number): Point[] => (thin ? [] : bars.flatMap((b, i) => (from + i + 1 >= n ? [{ t: b.t, value: average(q.bars.slice(0, from + i + 1), n) }] : [])))
  const held = desk?.book.positions.find(p => p.symbol === q.symbol)
  return {
    symbol: q.symbol, bars, averages: { a30: line(30), a100: line(100), a200: line(200) },
    trades: (desk?.fills ?? []).filter(f => f.symbol === q.symbol).map(f => ({ id: f.id, at: f.at, symbol: f.symbol, market: f.market, side: f.side, price: f.price, strategy: f.strategy, pnl: f.pnl, steps: desk!.trail[f.id] ?? [] })),
    open: held ? { entry: held.entry, line: lineOf(held, q.bars) } : null,
    summary: summary && desk ? scoreOf(desk) : null,
  }
}
/** The same agents on one market's last 200 days, with a book of their own. Null when there aren't enough real days. */
export function testDays(q: Quote): ChartModel | null {
  if (q.market === 'launchpad' || q.bars.length < SHOWN + WARMUP) return null
  return dayChart(q, runDays([{ market: q.market, symbol: q.symbol, bars: q.bars }], q.bars[q.bars.length - SHOWN].t), true)
}

/** The test that chose these rules, start $10,000 each time. 2026 was kept unseen until the rules were fixed, and nothing was changed after. */
/** With overnight fees at each year's own interest rates: shares, forex and gold at a broker, crypto in your own wallet. */
export const TESTED = [
  { when: '2018 to 2024', note: 'Used to choose the rules', end: 46_538, luck: 14_991, fall: 14.4, trades: 605 },
  { when: '2025', note: 'Used to check them', end: 11_624, luck: 9_803, fall: 6.2, trades: 98 },
  { when: '2026 to 24 December', note: 'Never seen before the test', end: 9_879, luck: 8_982, fall: 9.7, trades: 86 },
] as const
