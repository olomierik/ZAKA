/** Gold by the hour: three rules on three timeframes, traded together by one small account that compounds. Pretend money and MT5
 *  demo accounts only. The rules came from what traders share on X and GitHub; most of it lost money once the broker's gap was
 *  counted (docs/SOLDEX.md, "Gold"), and these are the ones that didn't. They aren't proven: what they really do is counted.
 *
 *  Everything is worked out from finished candles, one five-minute candle at a time, so the server, the tests on past prices
 *  and the page can't disagree. The MT5 robot follows the same rules on its broker's own candles (public/robot/SOLSENSE.mq5). */
import type { Bar } from './types'

export type Play = 'open' | 'night' | 'trend'
export const PLAYS: Play[] = ['open', 'night', 'trend']
export const PLAY_NAME: Record<Play, string> = { open: 'New York open', night: 'Asian range', trend: 'Four-hour trend' }
export const M5 = 300_000, HOUR = 3_600_000, H4 = 4 * HOUR, DAY = 24 * HOUR
/** In dollars an ounce: the gap between a broker's two prices, and what a stop slips. */
export type Cost = { gap: number; slip: number }
export const COST: Cost = { gap: 0.25, slip: 0.05 }
export type Rules = { /** Of the account, lost if a trade's stop is hit. */ risk: number; /** Never more than this, even when the broker's smallest trade needs it. */ most: number; /** No new trade after losing this much of the day's money. */ day: number; /** The smallest trade, in ounces. */ least: number; /** The most gold held in one trade, in times the account: what’s over 1 is borrowed. */ times: number }
/** A cent account's smallest gold trade is a hundredth of an ounce. On an ordinary one it's a whole ounce, too big for $50. */
export const SMALL: Rules = { risk: 0.01, most: 0.04, day: 0.04, least: 0.01, times: 5 }
export const START = 50

export type Trade = { play: Play; side: 1 | -1; at: number; price: number; stop: number; target: number | null; /** Dollars an ounce between the price and its first stop. */ risk: number; ounces: number; best: number; trail: number; /** Out by then, whatever happens. */ until: number }
export type Done = { play: Play; side: 1 | -1; at: number; price: number; ounces: number; out: number; exit: number; why: 'stop' | 'target' | 'time'; /** In units of what was at risk. */ r: number; usd: number }
export type Book = { start: number; since: number; equity: number; peak: number; fall: number; seen: number; open: Trade[]; done: Done[]; count: { n: number; won: number }; /** Each rule's newest results, which decide how much it's trusted. */ past: Record<Play, number[]>; tried: Record<Play, number>; day: { t: number; equity: number }; /** Trades the account was too small for. */ small: number }
export const openBook = (since: number, start = START, past?: Book['past']): Book => ({ start, since, equity: start, peak: start, fall: 0, seen: since - 1, open: [], done: [], count: { n: 0, won: 0 }, past: past ?? { open: [], night: [], trend: [] }, tried: { open: 0, night: 0, trend: 0 }, day: { t: 0, equity: start }, small: 0 })

/** Hours New York is behind UTC, from the American summer-time rule: second Sunday of March to first Sunday of November. */
export function newYork(t: number): 4 | 5 {
  const y = new Date(t).getUTCFullYear(), sunday = (m: number, n: number) => Date.UTC(y, m, 1 + ((7 - new Date(Date.UTC(y, m, 1)).getUTCDay()) % 7) + (n - 1) * 7)
  return t >= sunday(2, 2) + 7 * HOUR && t < sunday(10, 1) + 6 * HOUR ? 4 : 5
}
/** The UTC day, and the times on it that matter. */
export function clockOf(t: number) {
  const day = Math.floor(t / DAY) * DAY, ny = newYork(day + 12 * HOUR) * HOUR
  return { day, open: { from: day + ny + 9 * HOUR, to: day + ny + 9.5 * HOUR, until: day + ny + 13.5 * HOUR }, night: { from: day, to: day + 7 * HOUR, until: day + 16 * HOUR }, flat: day + ny + 16.75 * HOUR }
}

const ema = (b: Bar[], n: number) => { const k = 2 / (n + 1); let e = b[0]?.c ?? 0; for (const x of b) e += k * (x.c - e); return e }
const usual = (b: Bar[], n = 14) => { let a = 0; for (let i = 0; i < b.length; i++) { const p = b[i - 1]?.c ?? b[i].o, r = Math.max(b[i].h - b[i].l, Math.abs(b[i].h - p), Math.abs(b[i].l - p)); a = i < n ? (a * i + r) / (i + 1) : (a * (n - 1) + r) / n } return a }
export function longer(b: Bar[], ms: number): Bar[] { const out: Bar[] = []; for (const x of b) { const t = Math.floor(x.t / ms) * ms, l = out[out.length - 1]; if (l?.t === t) { l.h = Math.max(l.h, x.h); l.l = Math.min(l.l, x.l); l.c = x.c } else out.push({ ...x, t }) } return out }
const LOOK = 800
/** The hours finished by `t`, newest last. `at` is where to start looking, so a long test doesn't search from the front each time. */
function before(hours: Bar[], t: number, at = { i: 0 }): Bar[] {
  if (at.i > hours.length || at.i > 0 && hours[at.i - 1].t + HOUR > t) at.i = 0
  while (at.i < hours.length && hours[at.i].t + HOUR <= t) at.i++
  return hours.slice(Math.max(0, at.i - LOOK), at.i)
}
/** Up or down over the long run: this hour's close against its 200-hour average. */
export const longRun = (hours: Bar[]): 1 | -1 | 0 => (hours.length < 200 ? 0 : hours[hours.length - 1].c > ema(hours, 200) ? 1 : -1)
export type Range = { high: number; low: number }
/** The highest and lowest price between two times, or null when too many candles are missing to say. `i`: where to start looking back from. */
export function rangeOf(five: Bar[], from: number, to: number, i = five.length - 1): Range | null {
  let high = -Infinity, low = Infinity, n = 0
  while (i >= 0 && five[i].t >= to) i--
  for (; i >= 0 && five[i].t >= from; i--) { high = Math.max(high, five[i].h); low = Math.min(low, five[i].l); n++ }
  return n * M5 >= (to - from) * 0.9 && high > low ? { high, low } : null
}
/** The four-hour rule's lines: past the highest or lowest of the last 20, followed by a stop four usual candles behind. */
export function channel(hours: Bar[]): (Range & { stop: number; last: Bar }) | null {
  const b = longer(hours, H4)
  if (b.length < 60) return null
  const past = b.slice(-21, -1)
  return { high: Math.max(...past.map(x => x.h)), low: Math.min(...past.map(x => x.l)), stop: usual(b) * 4, last: b[b.length - 1] }
}

/** How much a rule is trusted, from its own last 30 trades: full size while they made money, a quarter while they didn't. It never stops entirely, or it could never earn its way back. */
export const TRUST = { over: 30, low: 0.25 }
export function trust(past: number[]): number {
  const p = past.slice(-TRUST.over)
  return p.length < TRUST.over || p.reduce((s, r) => s + r, 0) > 0 ? 1 : TRUST.low
}
/** Ounces, so that the stop costs `risk` of the money. Zero when even the smallest trade would risk too much. */
export function ounces(equity: number, stop: number, share: number, r: Rules, price = 0): number {
  const room = price > 0 ? (equity * r.times) / price : Infinity, n = Math.floor(Math.min((equity * r.risk * share) / stop, room) / r.least + 1e-9) * r.least
  return n > 0 ? Number(n.toFixed(2)) : r.least * stop <= equity * r.most && r.least <= room ? r.least : 0
}

const KEEP = 60
/** One more five-minute candle. `hours` may run past it: only what had finished is read. */
export function step(b: Book, five: Bar[], i: number, hours: Bar[], r: Rules = SMALL, k: Cost = COST, at = { i: 0 }) {
  const x = five[i], t = clockOf(x.t)
  if (t.day !== b.day.t) b.day = { t: t.day, equity: b.equity }
  const finish = (o: Trade, exit: number, why: Done['why']) => {
    const usd = (o.side * (exit - o.price) - k.gap - (why === 'stop' ? k.slip : 0)) * o.ounces, one = usd / (o.risk * o.ounces)
    b.open = b.open.filter(y => y !== o); b.equity = Math.max(0, b.equity + usd); b.peak = Math.max(b.peak, b.equity); b.fall = Math.max(b.fall, 1 - b.equity / b.peak)
    b.count.n++; if (usd > 0) b.count.won++
    b.past[o.play] = [...b.past[o.play], Math.round(one * 1000) / 1000].slice(-TRUST.over)
    b.done = [...b.done.slice(1 - KEEP), { play: o.play, side: o.side, at: o.at, price: o.price, ounces: o.ounces, out: x.t, exit, why, r: one, usd }]
  }
  for (const o of [...b.open]) {
    const up = o.side > 0
    if (x.t >= o.until) finish(o, x.o, 'time')
    else if (up ? x.o <= o.stop : x.o >= o.stop) finish(o, x.o, 'stop')
    // A candle that touched both is counted as the stop.
    else if (up ? x.l <= o.stop : x.h >= o.stop) finish(o, o.stop, 'stop')
    else if (o.target !== null && (up ? x.h >= o.target : x.l <= o.target)) finish(o, o.target, 'target')
    else if (o.trail) { o.best = up ? Math.max(o.best, x.h) : Math.min(o.best, x.l); o.stop = up ? Math.max(o.stop, o.best - o.trail) : Math.min(o.stop, o.best + o.trail) }
  }
  const enter = (play: Play, side: 1 | -1, price: number, stop: number, target: number | null, until: number, trail = 0) => {
    const risk = Math.abs(price - stop)
    // The gap may not eat more than a tenth of what's at risk, and a day that has lost enough is over.
    if (!(risk > 0) || k.gap > risk * 0.1 || b.equity <= b.day.equity * (1 - r.day) || b.open.some(o => o.play === play)) return
    const n = ounces(b.equity, risk, trust(b.past[play]), r, price)
    if (!n) { b.small++; return }
    b.open.push({ play, side, at: x.t, price, stop, target, risk, ounces: n, best: price, trail, until })
  }
  for (const play of ['open', 'night'] as const) {
    const w = t[play]
    if (b.tried[play] === t.day || x.t < w.to || x.t >= w.until) continue
    const g = rangeOf(five, w.from, w.to, i)
    if (!g) { b.tried[play] = t.day; continue }
    const up = x.h > g.high, down = x.l < g.low
    if (!up && !down) continue
    b.tried[play] = t.day
    if (up && down) continue
    const side = up ? 1 : -1, price = up ? Math.max(g.high, x.o) : Math.min(g.low, x.o), stop = up ? g.low : g.high
    if (play === 'night' && longRun(before(hours, x.t, at)) !== side) continue
    enter(play, side, price, stop, play === 'open' ? price + side * 2 * Math.abs(price - stop) : null, t.flat)
  }
  if (Math.floor(x.t / H4) * H4 !== b.tried.trend) {
    const first = !b.tried.trend; b.tried.trend = Math.floor(x.t / H4) * H4
    const c = first ? null : channel(before(hours, x.t, at)), side = c && (c.last.c > c.high ? 1 : c.last.c < c.low ? -1 : 0)
    if (c && side) enter('trend', side, x.o, x.o - side * c.stop, null, x.t + 40 * DAY, c.stop)
  }
  b.seen = x.t
}
/** Every candle that had finished by `now` and hasn't been dealt with yet. Returns how many there were. */
export function catchUp(b: Book, five: Bar[], hours: Bar[], now: number, r: Rules = SMALL, k: Cost = COST): number {
  let n = 0; const at = { i: 0 }
  for (let i = 0; i < five.length; i++) if (five[i].t > b.seen && five[i].t + M5 <= now) { step(b, five, i, hours, r, k, at); n++ }
  return n
}

/** Yahoo’s gold price runs ten minutes late, so a candle is only believed once it has had time to finish there. */
export const LATE = 15 * 60_000
/** Each rule’s last 30 results of 2026, in the test on past prices: what a new book starts from, so it doesn’t begin by trusting them all. */
export const SEED: Record<Play, number[]> = {open:[0.232,-1.021,1.97,1.985,1.985,-1.024,-1.014,-1.006,-1.026,-1.01,-1.028,-1.019,-0.018,-1.026,-1.014,-1.014,1.992,-1.018,-1.014,1.972,-1.011,-0.806,1.985,1.987,-1.023,-1.017,-1.027,-1.022,-0.111,-1.015],night:[1.805,-0.466,-1.011,-1.008,0.713,-1.009,-1.006,-0.011,2.79,-1.009,-1.005,0.291,-1.006,2.246,0.038,-1.006,0.706,1.034,0.928,-1.004,0.326,0.766,-1.002,-1.005,-1.003,0.79,0.308,0.331,0.578,-0.167],trend:[1.458,-0.492,-0.111,-0.385,0.75,-0.987,0.906,-0.566,0.198,-0.569,-0.521,-0.715,-0.983,1.57,-0.915,0.336,0.551,-0.986,-0.513,-0.823,-0.013,-0.817,-0.938,0.152,-1.002,-0.028,-0.135,2.783,-0.634,-0.11]}

export type Way = { name: string; way: 1 | -1 | 0 }
/** Which way gold is going on each timeframe: its price, its 20-candle average and its 50-candle average in order, or no clear way. */
export function scan(five: Bar[], hours: Bar[]): Way[] {
  const way = (b: Bar[]): Way['way'] => { if (b.length < 50) return 0; const c = b[b.length - 1].c, a = ema(b.slice(-200), 20), z = ema(b.slice(-200), 50); return c > a && a > z ? 1 : c < a && a < z ? -1 : 0 }
  return [{ name: '5 minutes', way: way(five) }, { name: '1 hour', way: way(hours) }, { name: '4 hours', way: way(longer(hours, H4)) }, { name: '1 day', way: way(longer(hours, DAY)) }]
}
/** Where a rule stands right now. 'soon': its range hasn’t started; 'forming'; 'watching': it buys above `high` or sells below `low`; 'over': broken already, or too late today. */
export type Plan = { play: Play; state: 'soon' | 'forming' | 'watching' | 'over'; high: number | null; low: number | null; from: number; to: number; until: number; /** The only way it may trade, or 0 for either. */ only: 1 | -1 | 0 }
export function plans(five: Bar[], hours: Bar[], now: number): Plan[] {
  const t = clockOf(now), done = five.filter(x => x.t + M5 <= now)
  const out = (['open', 'night'] as const).map((play): Plan => {
    const w = t[play], g = now >= w.from ? rangeOf(done, w.from, w.to) : null, only = play === 'night' ? longRun(before(hours, now)) : 0
    const broken = !!g && done.some(x => x.t >= w.to && (x.h > g.high || x.l < g.low))
    return { play, state: now < w.from ? 'soon' : now < w.to ? 'forming' : now >= w.until || !g || broken ? 'over' : 'watching', high: g?.high ?? null, low: g?.low ?? null, ...w, only }
  })
  const c = channel(before(hours, now)), from = Math.floor(now / H4) * H4
  return [...out, { play: 'trend', state: c ? 'watching' : 'over', high: c?.high ?? null, low: c?.low ?? null, from, to: from, until: from + H4, only: 0 }]
}
