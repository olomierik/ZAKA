// The seven agents' daily rules: no peeking ahead, one record for everyone, honest costs. Run: bun scripts/test-daily.ts
import { advance, DAY, dayChart, openDays, usualNights, leave, look, oneADay, putIn, quoteDay, readRule, runDays, scoreOf, SHOWN, SIZE, testDays, WARMUP, openDesk, type History } from '../src/core'
import { MessageBus } from '../src/core/bus'
import type { Bar } from '../src/core/types'

let bad = 0
const check = (ok: boolean, what: string) => { console.log(ok ? '  ok ' : 'FAIL ', what); if (!ok) bad++ }
const T = Date.UTC(2024, 0, 1)
/** Made-up days with waves and drops in them, the same every time. */
function made(seed: number, n = 900, drift = 0.0008): Bar[] {
  let s = seed, c = 100
  const r = () => (s = (s * 1664525 + 1013904223) >>> 0) / 2 ** 32
  return Array.from({ length: n }, (_, i) => { const o = c * (1 + (r() - 0.5) * 0.004); c = o * (1 + drift + Math.sin(i / 23 + seed) * 0.006 + (r() - 0.5) * 0.03 - (r() < 0.02 ? 0.06 : 0)); return { t: T + i * DAY, o, h: Math.max(o, c) * 1.004, l: Math.min(o, c) * 0.996, c, v: 1 } })
}
const all: History[] = [['major', 'BTC/USD', 3], ['major', 'ETH/USD', 4], ['stock', 'NVDA', 5], ['stock', 'SPY', 6], ['forex', 'EUR/USD', 7]].map(([market, symbol, s]) => ({ market: market as History['market'], symbol: symbol as string, bars: made(s as number) }))
const since = T + 300 * DAY, desk = runDays(all, since)

check(desk.book.closed.length > 20 && desk.luck.closed.length > 20, 'the agents and luck both trade')
check(JSON.stringify(runDays(all, since).fills) === JSON.stringify(desk.fills), 'the same prices give the same record, for everyone')
const cut = T + 600 * DAY, early = runDays(all.map(h => ({ ...h, bars: h.bars.filter(b => b.t < cut) })), since)
check(early.fills.length > 10 && JSON.stringify(early.fills) === JSON.stringify(desk.fills.filter(f => f.at < cut)), 'days still to come never change a trade already made')
const wild = all.map(h => ({ ...h, bars: h.bars.map(b => (b.t === cut ? { ...b, h: b.h * 3, l: b.l / 3, c: b.c * 1.4 } : b)) }))
check(JSON.stringify(runDays(wild, since).fills.filter(f => f.at <= cut)) === JSON.stringify(desk.fills.filter(f => f.at <= cut)), 'a day’s trades don’t use how that day ended')
const bar = (s: string, t: number) => all.find(h => h.symbol === s)!.bars.find(b => b.t === t)!
check(desk.fills.every(f => { const o = bar(f.symbol, f.at).o; return f.side === 'buy' ? f.price > o && f.price < o * 1.01 : f.price < o && f.price > o * 0.99 }), 'every trade is at that day’s opening price, made worse by its costs')
check(desk.fills.filter(f => f.side === 'buy').every((f, _, l) => l.filter(x => x.id === f.id).length === 1), 'each trade has its own name')
check(desk.fills.every(f => desk.trail[f.id]?.length === 7), 'all seven agents have their say on each one')
check(Math.abs(desk.book.cash + desk.book.positions.reduce((s, p) => s + p.cost, 0) - 10_000 - desk.book.closed.reduce((s, t) => s + t.pnl, 0)) < 0.01, 'the money adds up')
check(desk.book.cash >= 0 && desk.equity.every(e => e > 0), 'it never spends money it hasn’t got')

// Overnight fees
const free = runDays(all, since, undefined, 10_000, () => 0), dear = runDays(all, since, undefined, 10_000, () => 0.2)
check(dear.book.equity < desk.book.equity && desk.book.equity < free.book.equity && dear.luck.equity < free.luck.equity, 'holding overnight costs money, for the agents and for luck')
check(Math.abs(dear.book.cash + dear.book.positions.reduce((s, p) => s + p.cost, 0) - 10_000 - dear.book.closed.reduce((s, t) => s + t.pnl, 0)) < 0.01, 'and the money still adds up')
check(usualNights('BTC/USD', 'major', 0) === 0 && usualNights('NVDA', 'stock', 0) > 0.05 && usualNights('XAU/USD', 'forex', 0) > 0.04 && usualNights('USD/JPY', 'forex', 0) === 0, 'crypto is free to hold, and shares and gold aren’t')
{
  // One share held from a Friday to the Monday, at a price that doesn't move: three nights, not one.
  const one = openDays(), px = 100, bars = [T + 4 * DAY, T + 7 * DAY].map(t => ({ t, o: px, h: px, l: px, c: px, v: 1 }))
  one.day = Math.floor(bars[0].t / DAY); one.done.NVDA = one.day; one.marks.NVDA = px; one.book.cash = 9_000
  one.book.positions.push({ id: 'x', symbol: 'NVDA', market: 'stock', strategy: 'reversion', qty: 10, entry: px, cost: 1_000, opened: bars[0].t, high: px, poolThen: 1e9, taken: 0 })
  advance(one, [{ market: 'stock', symbol: 'NVDA', bars }], 0, undefined, () => 0.36)
  check(Math.abs(9_000 - one.book.cash - 3) < 1e-9, 'a weekend is charged as three nights')
}

const calm = made(9)
check(putIn(10_000, 10_000, calm) <= 10_000 * SIZE.most && putIn(10_000, 50, calm) === 0, 'a trade is a quarter of the book at most, and never dust')
const jumpy = calm.map(b => ({ ...b, h: b.h * 1.05, l: b.l * 0.95 }))
check(putIn(10_000, 10_000, jumpy) < putIn(10_000, 10_000, calm), 'wilder markets get less')

const flat = (n: number, f: (i: number) => number): Bar[] => Array.from({ length: n }, (_, i) => ({ t: T + i * DAY, o: f(i), h: f(i) * 1.005, l: f(i) * 0.995, c: f(i), v: 1 }))
const up = flat(260, i => 100 + i), down = flat(260, i => 400 - i)
check(readRule('trend', up).buy && !readRule('trend', down).buy, 'the trend rule follows a rise and stays out of a fall')
check(!readRule('dip', up).buy && !readRule('drop', up).buy, 'a steady rise has no dip to buy')
check(readRule('dip', [...up, ...flat(2, i => 352 - i * 6)]).buy, 'a sharp two-day dip in a rise is bought')
check(readRule('drop', [...up, ...flat(2, i => 345 - i * 8)]).buy, 'and so is a drop of more than three ordinary days')
check(!readRule('dip', [...down, ...flat(2, i => 135 - i * 6)]).buy && !readRule('drop', [...down, ...flat(2, i => 135 - i * 8)]).buy, 'neither is bought in a fall')
check(leave({ strategy: 'breakout', market: 'major' }, down, 3) === 'the trend ended' && leave({ strategy: 'breakout', market: 'major' }, up, 300) === null, 'a trend is held until it ends')
check(leave({ strategy: 'reversion', market: 'stock' }, up, 1) === 'back over its average' && leave({ strategy: 'reversion', market: 'stock' }, down, 20) === 'time ran out' && leave({ strategy: 'reversion', market: 'stock' }, down, 19) === null, 'a dip is sold when it bounces, or when its time is up')

check(runDays([{ market: 'major', symbol: 'BTC/USD', bars: calm.slice(0, WARMUP) }], T).fills.length === 0, 'without enough past days nothing is bought')
const spike = [...up, { t: T + 260 * DAY, o: 2_000, h: 2_000, l: 2_000, c: 2_000, v: 1 }]
check(runDays([{ market: 'major', symbol: 'BTC/USD', bars: spike }], T + 260 * DAY).fills.length === 0, 'a price nobody could believe is refused')
const crash = flat(330, i => (i < 230 ? 100 + i : (100 + 230) * 0.5 + (i - 230) * 4)), four: History[] = ['A', 'B', 'C', 'D'].map(symbol => ({ market: 'major', symbol, bars: crash }))
const halted = runDays(four, T + 220 * DAY)
check(!!halted.book.halted && halted.fills.every(f => f.side === 'sell' || f.at < T + 230 * DAY), 'after a 20% fall the book buys nothing more')
const two = oneADay([{ t: T, o: 1, h: 2, l: 1, c: 1.5, v: 1 }, { t: T + 3_600_000, o: 1.5, h: 3, l: 0.5, c: 2, v: 2 }])
check(two.length === 1 && two[0].o === 1 && two[0].h === 3 && two[0].l === 0.5 && two[0].c === 2, 'two prices for one day become one')

const q = quoteDay(all[0], all[0].bars), chart = dayChart(q, desk)
check(chart.bars.length === SHOWN && chart.averages.a200.length === SHOWN && chart.trades.every(t => t.symbol === 'BTC/USD'), 'the chart shows 200 days and only that market’s trades')
check(testDays({ ...q, bars: q.bars.slice(-300) }) === null && testDays(q)!.summary !== null, 'the test refuses a market without enough real days')
const bus = new MessageBus(), counts = openDesk().counts, coin = { ...q, market: 'launchpad' as const, symbol: 'PONS/ETH', bars: q.bars.slice(-20) }
look(bus, counts, q, T + 900 * DAY, false, desk); look(bus, counts, coin, T + 900 * DAY, false, desk)
check(bus.recent().some(e => e.symbol === 'BTC/USD' && e.role === 'strategy') && bus.recent().every(e => e.role !== 'execution'), 'looking at a market never trades it')
check(counts.guard.block === 1, 'a coin whose safety isn’t known is refused')
check(scoreOf(desk).trades === desk.book.closed.length, 'the score counts finished trades')
console.log(bad ? bad + ' failed' : 'All passed')
process.exit(bad ? 1 : 0)
