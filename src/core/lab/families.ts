// Behavior families: the kinds of repeated market behavior the lab tests. Each one says why it might happen (the cause)
// and when (the timing), and has at most three settings. A rule decides at the close of bar i from bars 0..i only.
// The backtest enters at the next bar's open.
import { HOUR, type Series } from './data'

export type Side = 1 | -1 | 0
export type Exits = { stopAtr: number; targetAtr: number; hold: number }

export type Family = {
  id: string
  name: string
  /** The repeated behavior, in one line. */
  behavior: string
  /** Why people would keep doing it. */
  cause: string
  /** The napkin test's cause score, 0–3: how well the reason is documented (see docs/LAB-RESEARCH-2027-01.md). */
  causeScore: number
  /** When its time is known in advance (a session, a settlement, a weekend): the next time the rule can fire after `now`. */
  next?: (p: number[], now: number) => number
  /** Hours between the real event and its fake twins: 24, unless the event happens every day at the same hour. */
  twin?: number
  /** What would prove it wrong, for the card. */
  wrong: string
  /** At most three. `is` marks a setting that says what the idea is (which hour, follow or fade), not how it's tuned. */
  params: { name: string; values: number[]; is?: true }[]
  signal: (s: Series, i: number, p: number[]) => Side
  exits: (p: number[]) => Exits
}

const hourOf = (t: number) => new Date(t).getUTCHours()
const dayOf = (t: number) => new Date(t).getUTCDay()
/** The bar's close time: a rule deciding at bar i acts at t + 1h. */
const closeHour = (s: Series, i: number) => hourOf(s.bars[i].t + HOUR)
/** The next time it is one of these UTC hours, strictly after `now`, on a day `day` accepts. */
function nextHour(now: number, hours: number[], day: (d: number) => boolean = () => true): number {
  for (let t = Math.floor(now / HOUR) * HOUR + HOUR; ; t += HOUR) if (hours.includes(hourOf(t)) && day(dayOf(t))) return t
}
const weekday = (d: number) => d !== 0 && d !== 6
const ok = (...xs: number[]) => xs.every(Number.isFinite)
/** Hourly funding rate as a yearly percentage. */
export const apr = (hourly: number) => hourly * 24 * 365 * 100

function avgFunding(s: Series, i: number, n: number): number {
  let sum = 0, k = 0
  for (let j = Math.max(0, i - n + 1); j <= i; j++) if (Number.isFinite(s.funding[j])) { sum += s.funding[j]; k++ }
  return k >= n * 0.75 ? sum / k : NaN
}

export const FAMILIES: Family[] = [
  {
    id: 'funding-fade',
    name: 'Crowded funding fade',
    behavior: 'When one side pays a lot of funding for hours, price tends to drift against it.',
    cause: 'Crowded leveraged positions pay to stay open; as they give up or get squeezed, price moves the other way.',
    causeScore: 2,
    wrong: 'Price keeps drifting with the crowded side while funding stays high.',
    params: [{ name: 'funding window (h)', values: [8, 24, 72] }, { name: 'yearly rate (%)', values: [30, 60, 120] }, { name: 'hold (h)', values: [8, 24, 48] }],
    signal(s, i, [win, rate]) {
      const f = apr(avgFunding(s, i, win))
      return !Number.isFinite(f) ? 0 : f > rate ? -1 : f < -rate ? 1 : 0
    },
    exits: ([, , hold]) => ({ stopAtr: 3, targetAtr: 4, hold }),
  },
  {
    id: 'flush-rebound',
    name: 'Forced-exit rebound',
    behavior: 'After a sharp hourly drop on heavy volume (or a spike up), price gets some of it back.',
    cause: 'Liquidations and stop runs sell at any price; once they are done, the forced selling stops and price recovers.',
    causeScore: 2,
    wrong: 'Price keeps falling after the flush as often as it bounces.',
    params: [{ name: 'move (ATRs)', values: [2, 3, 4] }, { name: 'volume (× usual)', values: [1.5, 2.5, 4] }, { name: 'hold (h)', values: [4, 12, 24] }],
    signal(s, i, [k, vol]) {
      const b = s.bars[i], a = s.atr[i - 1], va = s.volAvg[i]
      if (!ok(a, va) || va <= 0 || b.v < vol * va) return 0
      const move = b.c - b.o
      return move < -k * a ? 1 : move > k * a ? -1 : 0
    },
    exits: ([, , hold]) => ({ stopAtr: 2, targetAtr: 3, hold }),
  },
  {
    id: 'session-open',
    name: 'Session open move',
    behavior: 'The first hour of the Asian, London or New York session sets the direction for the next few hours (or reverses).',
    cause: 'Each session brings new traders and orders at once; their first hour shows which way the new money leans.',
    causeScore: 2,
    next: ([h], now) => nextHour(now, [(h + 1) % 24], weekday),
    wrong: 'The hours after the open move no more than the same hours on days without a strong first hour.',
    params: [{ name: 'session open (UTC hour)', values: [0, 7, 13], is: true }, { name: 'first-hour move (ATRs)', values: [0.3, 0.7, 1.2] }, { name: 'follow 1 / fade -1', values: [1, -1], is: true }],
    signal(s, i, [h, k, mode]) {
      if (hourOf(s.bars[i].t) !== h || dayOf(s.bars[i].t) === 0 || dayOf(s.bars[i].t) === 6) return 0
      const b = s.bars[i], a = s.atr[i - 1]
      if (!ok(a)) return 0
      const m = b.c - b.o
      const dir: Side = m > k * a ? 1 : m < -k * a ? -1 : 0
      return (dir * mode) as Side
    },
    exits: () => ({ stopAtr: 2, targetAtr: 3, hold: 6 }),
  },
  {
    id: 'weekend-fade',
    name: 'Weekend move fade',
    behavior: 'Big moves on thin weekend trading tend to fade.',
    cause: 'Fewer traders and no traditional markets at weekends; a big move needs less money and often gets given back.',
    causeScore: 1,
    next: (_, now) => nextHour(now, [...Array(24).keys()], d => !weekday(d)),
    wrong: 'Weekend moves keep going into Monday as often as they fade.',
    params: [{ name: 'move (ATRs)', values: [1.5, 2.5, 3.5] }, { name: 'over (h)', values: [6, 12] }, { name: 'hold (h)', values: [6, 12, 24] }],
    signal(s, i, [k, over]) {
      const d = dayOf(s.bars[i].t + HOUR)
      if ((d !== 0 && d !== 6) || i < over) return 0
      const a = s.atr[i - over], m = s.bars[i].c - s.bars[i - over + 1].o
      if (!ok(a)) return 0
      return m > k * a * Math.sqrt(over / 4) ? -1 : m < -k * a * Math.sqrt(over / 4) ? 1 : 0
    },
    exits: ([, , hold]) => ({ stopAtr: 2.5, targetAtr: 3, hold }),
  },
  {
    id: 'round-level',
    name: 'Round number cross',
    behavior: 'When price closes through a round number, it keeps going (or snaps back).',
    cause: 'Orders and stops cluster at round numbers; crossing one sets off the stops beyond it, or the resting orders push it back.',
    causeScore: 2,
    wrong: 'Price acts the same at a round number as anywhere else.',
    params: [{ name: 'round step (× the price’s size)', values: [0.1, 0.25, 0.5] }, { name: 'follow 1 / fade -1', values: [1, -1], is: true }, { name: 'hold (h)', values: [6, 24] }],
    signal(s, i, [step, mode]) {
      if (i < 1) return 0
      const p0 = s.bars[i - 1].c, p1 = s.bars[i].c
      const unit = 10 ** Math.floor(Math.log10(p1)) * step
      const l0 = Math.floor(p0 / unit), l1 = Math.floor(p1 / unit)
      return l1 > l0 ? (mode as Side) : l1 < l0 ? (-mode as Side) : 0
    },
    exits: ([, , hold]) => ({ stopAtr: 1.5, targetAtr: 2.5, hold }),
  },
  {
    id: 'funding-hour',
    name: 'Before the funding hour',
    behavior: 'With funding high, price drifts against the paying side in the hours before the big exchanges settle funding (00, 08, 16 UTC).',
    cause: 'Traders close positions before paying funding, and arbitrageurs lean against the paying side just before settlement.',
    causeScore: 2,
    next: ([, lead], now) => nextHour(now, [0, 8, 16].map(h => (h - lead + 24) % 24)),
    wrong: 'Price before a settlement moves the same with high funding as with low.',
    params: [{ name: 'yearly rate (%)', values: [20, 50, 100] }, { name: 'hours before', values: [1, 2] }, { name: 'hold (h)', values: [1, 2, 4] }],
    signal(s, i, [rate, lead]) {
      const h = closeHour(s, i)
      if (![0, 8, 16].includes((h + lead) % 24)) return 0
      const f = apr(avgFunding(s, i, 8))
      return !Number.isFinite(f) ? 0 : f > rate ? -1 : f < -rate ? 1 : 0
    },
    exits: ([, , hold]) => ({ stopAtr: 1.5, targetAtr: 2, hold }),
  },
  {
    id: 'breakout',
    name: 'Range breakout',
    behavior: 'A close above the highest high (or below the lowest low) of recent days keeps going.',
    cause: 'Trend followers and stop orders sit just outside recent ranges; a break sets them all off in the same direction.',
    causeScore: 2,
    wrong: 'Breaks of the range fall back inside as often as they run.',
    params: [{ name: 'range (h)', values: [24, 72, 168] }, { name: 'hold (h)', values: [12, 24, 72] }, { name: 'skip crowded funding 1 / any funding 0', values: [1, 0] }],
    signal(s, i, [n, , calm]) {
      if (i < n + 1) return 0
      let hi = -Infinity, lo = Infinity
      for (let j = i - n; j < i; j++) { hi = Math.max(hi, s.bars[j].h); lo = Math.min(lo, s.bars[j].l) }
      const c = s.bars[i].c, prev = s.bars[i - 1].c
      const side: Side = c > hi && prev <= hi ? 1 : c < lo && prev >= lo ? -1 : 0
      if (side && calm) { const f = apr(avgFunding(s, i, 24)); if (Number.isFinite(f) && side * f > 40) return 0 }
      return side
    },
    exits: ([, hold]) => ({ stopAtr: 2.5, targetAtr: 5, hold }),
  },
  {
    id: 'hour-drift',
    name: 'Time-of-day drift',
    behavior: 'Price tends to move one way at a certain hour of the day.',
    cause: 'Regular flows (Asian and US desks, fixings, ETF hours) come at the same time each day.',
    causeScore: 1,
    twin: 6,
    next: ([h], now) => nextHour(now, [h]),
    wrong: 'Six hours earlier or later does as well.',
    params: [{ name: 'UTC hour', values: [0, 3, 6, 9, 12, 15, 18, 21], is: true }, { name: 'hold (h)', values: [1, 3, 6] }, { name: 'long 1 / short -1', values: [1, -1], is: true }],
    signal(s, i, [h, , side]) {
      return closeHour(s, i) === h ? (side as Side) : 0
    },
    exits: ([, hold]) => ({ stopAtr: 2, targetAtr: 3, hold }),
  },
  {
    id: 'asia-fade',
    name: 'Asian move faded at London',
    behavior: 'A big move during the Asian hours (00–07 UTC) is partly given back once London opens.',
    cause: 'Asian hours are thinner for crypto; London traders price the move again with more money.',
    causeScore: 1,
    next: (_, now) => nextHour(now, [7]),
    wrong: 'London carries on with the Asian move.',
    params: [{ name: 'Asian move (ATRs)', values: [1, 2, 3] }, { name: 'hold (h)', values: [4, 8] }],
    signal(s, i, [k]) {
      if (closeHour(s, i) !== 7 || i < 7) return 0
      const a = s.atr[i - 7], m = s.bars[i].c - s.bars[i - 6].o
      if (!ok(a)) return 0
      return m > k * a * 1.3 ? -1 : m < -k * a * 1.3 ? 1 : 0
    },
    exits: ([, hold]) => ({ stopAtr: 2, targetAtr: 2.5, hold }),
  },
  {
    id: 'squeeze',
    name: 'Quiet range, then a move',
    behavior: 'After a day of unusually small range, the first strong hour shows the direction of the next move.',
    cause: 'Quiet markets build up resting orders on both sides; when one side breaks, it runs.',
    causeScore: 1,
    wrong: 'The first strong hour after a quiet day is reversed as often as not.',
    params: [{ name: 'quiet (day range ÷ usual)', values: [0.5, 0.7] }, { name: 'hold (h)', values: [6, 24] }],
    signal(s, i, [q]) {
      if (i < 48) return 0
      let hi = -Infinity, lo = Infinity
      for (let j = i - 24; j < i; j++) { hi = Math.max(hi, s.bars[j].h); lo = Math.min(lo, s.bars[j].l) }
      const a = s.atr[i - 1], usual = s.atr[i - 25] * Math.sqrt(24)
      if (!ok(a, usual) || hi - lo > q * usual) return 0
      const c = s.bars[i].c
      return c > hi ? 1 : c < lo ? -1 : 0
    },
    exits: ([, hold]) => ({ stopAtr: 2, targetAtr: 4, hold }),
  },
  {
    id: 'trend-pullback',
    name: 'Pullback in a trend',
    behavior: 'In a strong multi-day trend, a sharp move against it is bought (or sold) back.',
    cause: 'Traders who missed the trend wait for a cheaper entry, and trend funds add on dips.',
    causeScore: 2,
    wrong: 'The pullback is the start of the turn as often as not.',
    params: [{ name: 'trend over (h)', values: [72, 168] }, { name: 'pullback (ATRs)', values: [2, 3, 4] }, { name: 'hold (h)', values: [12, 24, 48] }],
    signal(s, i, [n, k]) {
      if (i < n + 12) return 0
      const a = s.atr[i - 6], now = s.bars[i].c, before = s.bars[i - 6].c, trend = before - s.bars[i - 6 - n].c
      if (!ok(a) || Math.abs(trend) < a * Math.sqrt(n) * 1.2) return 0
      const back = now - before
      return trend > 0 && back < -k * a ? 1 : trend < 0 && back > k * a ? -1 : 0
    },
    exits: ([, , hold]) => ({ stopAtr: 2.5, targetAtr: 4, hold }),
  },
  {
    id: 'funding-flip',
    name: 'Funding changes sides',
    behavior: 'When funding turns after days on one side, price follows the new side for a while.',
    cause: 'The crowd has just closed or switched; the traders who were late to switch still have to.',
    causeScore: 1,
    wrong: 'Price after a flip is no different from any other day.',
    params: [{ name: 'days on one side', values: [2, 4, 7] }, { name: 'hold (h)', values: [12, 24, 48] }],
    signal(s, i, [days]) {
      const n = days * 24
      if (i < n + 8) return 0
      const now = avgFunding(s, i, 8), past = avgFunding(s, i - 8, n), prev = avgFunding(s, i - 1, 8)
      if (!ok(now, past, prev) || Math.abs(apr(past)) < 5) return 0
      const turned = past > 0 ? now < 0 && prev >= 0 : now > 0 && prev <= 0
      return turned ? (now > 0 ? 1 : -1) : 0
    },
    exits: ([, hold]) => ({ stopAtr: 2.5, targetAtr: 4, hold }),
  },
  {
    id: 'streak',
    name: 'Too many hours one way',
    behavior: 'After many hours in a row closing the same way, price takes a breath the other way.',
    cause: 'Short-term traders take profit, and the late ones who chased the move get out.',
    causeScore: 1,
    wrong: 'The next hours continue the run as often as they turn.',
    params: [{ name: 'hours in a row', values: [6, 8, 10] }, { name: 'total move (ATRs)', values: [2, 4] }, { name: 'hold (h)', values: [4, 12] }],
    signal(s, i, [n, k]) {
      if (i < n + 15) return 0
      const dir = Math.sign(s.bars[i].c - s.bars[i].o), a = s.atr[i - n]
      if (!dir || !ok(a)) return 0
      for (let j = i - n + 1; j < i; j++) if (Math.sign(s.bars[j].c - s.bars[j].o) !== dir) return 0
      return dir * (s.bars[i].c - s.bars[i - n + 1].o) >= k * a ? (-dir as Side) : 0
    },
    exits: ([, , hold]) => ({ stopAtr: 2, targetAtr: 3, hold }),
  },
]

/** Calendar events the plan asks for that the lab can't see yet, so it marks them missing instead of guessing. */
export const MISSING = [
  { what: 'Token unlocks', why: 'No free, dependable unlock calendar with an API. Keyrock’s study of 16,000 unlocks found most push prices down, starting weeks before.' },
  { what: 'Index rebalances', why: 'No public schedule for the crypto indexes these coins are in.' },
  { what: 'Liquidation feed', why: 'Hyperliquid publishes no liquidation history; the forced-exit family uses price and volume instead.' },
] as const

export const familyById = (id: string) => FAMILIES.find(f => f.id === id)

/** Every bar's decision for one rule, worked out once. */
export function signals(f: Family, s: Series, p: number[]): Int8Array {
  const out = new Int8Array(s.bars.length)
  for (let i = 15; i < s.bars.length; i++) out[i] = f.signal(s, i, p)
  return out
}
