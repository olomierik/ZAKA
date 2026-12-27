/** The terminal: the pairs on it, and what each of the seven agents has to say about one of them right now. The rules are the
 *  desk's own (daily.ts); nothing here decides a trade. */
import { average, leave, lineOf, putIn, read, RULE_NAME, rulesFor, strategyOf, TRADED, usual, WARMUP, type Reading, type Rule } from './daily'
import type { Bar, MarketKind, StrategyId } from './types'
import { EXTRA, groupOf, WIDE_PART } from './wide'

export type PairGroup = 'forex' | 'metal' | 'crypto'
export type Pair = { symbol: string; group: PairGroup; market: Extract<MarketKind, 'forex' | 'major'>; rules: Rule[]; /** Of the usual size. */ part: number; /** Dealt with every 15 minutes, not once a day. */ quick: boolean }

const own = TRADED.filter(t => t.market !== 'stock').map((t): Pair => ({ symbol: t.symbol, group: t.market === 'major' ? 'crypto' : t.symbol.startsWith('XAU') ? 'metal' : 'forex', market: t.market as Pair['market'], rules: rulesFor(t.market), part: 1, quick: t.market === 'major' }))
const more = EXTRA.filter(e => e.group === 'currency' || e.group === 'silver' || e.group === 'coin').map((e): Pair => ({ symbol: e.symbol, group: e.group === 'coin' ? 'crypto' : e.group === 'silver' ? 'metal' : 'forex', market: e.market as Pair['market'], rules: e.rules, part: WIDE_PART, quick: false }))
/** Forex first: it's what the terminal is for. */
export const PAIRS: Pair[] = (['forex', 'metal', 'crypto'] as const).flatMap(g => [...own, ...more].filter(p => p.group === g))
export const pairOf = (symbol: string) => PAIRS.find(p => p.symbol === symbol)
/** Which practice group a pair's trades belong to, or null for a market the terminal doesn't show. */
export const practiceGroupOf = (symbol: string) => groupOf(symbol) ?? (symbol === 'XAU/USD' ? 'silver' : TRADED.find(t => t.symbol === symbol)?.market === 'forex' ? 'currency' : null)

/** Digits a trader expects: two for yen and coins over $100, five for most currency pairs. */
export function digitsOf(symbol: string, price: number) {
  const p = pairOf(symbol)
  if (p?.group === 'forex') return symbol.includes('JPY') ? 3 : price >= 10 ? 4 : 5
  return price >= 100 ? 2 : price >= 1 ? 3 : 5
}

/** Forex and metals trade from Sunday 17:00 to Friday 17:00 in New York. */
export function forexOpen(now: number): { open: boolean; next: number } {
  const at = (t: number) => { const p = Object.fromEntries(new Intl.DateTimeFormat('en-US', { timeZone: 'America/New_York', weekday: 'short', hour: 'numeric', hourCycle: 'h23' }).formatToParts(t).map(x => [x.type, x.value])); return { day: p.weekday, hour: Number(p.hour) } }
  const isOpen = (t: number) => { const { day, hour } = at(t); return day === 'Sat' ? false : day === 'Sun' ? hour >= 17 : day === 'Fri' ? hour < 17 : true }
  if (isOpen(now)) return { open: true, next: now }
  let t = Math.ceil(now / 3_600_000) * 3_600_000
  for (let i = 0; i < 80 && !isOpen(t); i++) t += 3_600_000
  return { open: false, next: t }
}

export type Said = { text: string; /** 'yes' let it through, 'no' stopped it here, 'idle' had nothing to do. */ state: 'yes' | 'no' | 'idle' }
export type Brief = { said: Said[]; /** The agent that settled it, 0 to 6. */ by: number; verdict: string; tone: 'hold' | 'buy' | 'wait' }
type HeldNow = { why: string; made: number; strategy?: StrategyId }

/** The 15-minute agents use the same rules on quarters of an hour, so 30 of them is 7½ hours. */
const quarters = (s: string) => s.replace(/30 days ago/g, '7½ hours ago').replace(/30-day average/g, '7½-hour average').replace(/200-day average/g, '50-hour average').replace(/10-day high/g, '2½-hour high').replace(/ordinary days’ worth/g, 'ordinary quarter-hours’ worth')

/** What the seven say about a pair. `bars`: days, oldest first, or quarters of an hour for a quick one. The one still going counts as if it ended now, which is what they'd go by if they looked this minute. */
export function brief(p: Pair, bars: Bar[], x: { price: string; open: boolean; opens?: string; held?: HeldNow; trades: { finished: number; won: number }; next: string }): Brief {
  const idle = (text: string): Said => ({ text, state: 'idle' }), yes = (text: string): Said => ({ text, state: 'yes' }), no = (text: string): Said => ({ text, state: 'no' })
  const seen = yes(x.open ? `${p.symbol} is at ${x.price}.` : `${p.symbol} closed at ${x.price}. ${x.opens ?? ''}`.trim())
  const score = x.trades.finished ? idle(`${x.trades.won} of the last ${x.trades.finished} trades here won.`) : idle('No finished trade here yet.')
  if (bars.length < WARMUP) return { said: [seen, no('There isn’t enough price history to judge it.'), idle('Not asked.'), idle('Not asked.'), idle('Not asked.'), idle('Not asked.'), score], by: 1, verdict: 'No trade. There isn’t enough history.', tone: 'wait' }
  const safe = yes('The price is real, and there’s enough history.')
  const readings: Reading[] = p.rules.map(r => read(r, bars)), up = readings.some(r => r.up), mood = up ? yes('It’s going up over the long run.') : no('It isn’t going up over the long run.')
  const words = (s: string) => (p.quick ? quarters(s) : s)
  if (x.held) {
    const line = lineOf({ strategy: x.held.strategy ?? (p.rules[0] === 'trend' ? 'breakout' : 'reversion'), market: p.market }, bars), at = line.price.toFixed(digitsOf(p.symbol, line.price))
    return { said: [seen, safe, mood, yes(`Keep holding. ${words(line.what).replace('a day closes', p.quick ? 'a quarter-hour closes' : 'a day closes')} ${at}.`), yes('The size was agreed when it was bought.'), yes(`Holding it, ${x.held.made > 0 ? 'up' : 'down'} ${Math.abs(x.held.made).toFixed(2)}%.`), score], by: 5, verdict: `Holding ${p.symbol}, ${x.held.made > 0 ? 'up' : 'down'} ${Math.abs(x.held.made).toFixed(2)}%.`, tone: 'hold' }
  }
  const buy = readings.find(r => r.buy)
  if (!buy) return { said: [seen, safe, mood, no(words(readings[0].why)), idle('Nothing to size.'), idle(`Waiting. Next look ${x.next}.`), score], by: 3, verdict: `No trade in ${p.symbol} right now.`, tone: 'wait' }
  const share = putIn(1, 1, bars, p.part)
  if (!share) return { said: [seen, safe, mood, yes(words(buy.why)), no('It moves too much for a sensible size.'), idle('Told not to buy.'), score], by: 4, verdict: 'No trade. It moves too much.', tone: 'wait' }
  return { said: [seen, safe, mood, yes(words(buy.why)), yes(`Use ${(share * 100).toFixed(0)}% of the account.`), yes(`Buys at the next look, ${x.next}, if it still looks right and there’s room.`), score], by: 5, verdict: `A buy is lining up in ${p.symbol}.`, tone: 'buy' }
}

export type Signal = { at: number; side: 'buy' | 'sell'; price: number; why: string; /** Percent, before costs. Only a sale has it. */ made: number | null }
/** Where the rules would have bought and sold this pair on these candles, by themselves: no money, no costs, no other pairs. A
 *  decision is made from the finished candles, and happens at the next one's open, exactly as the agents do it. */
export function signalsOf(p: Pair, bars: Bar[]): Signal[] {
  const out: Signal[] = []
  let held: { strategy: StrategyId; entry: number; n: number } | null = null
  for (let i = WARMUP; i < bars.length; i++) {
    const past = bars.slice(Math.max(0, i - 400), i), { t: at, o: price } = bars[i]
    if (held) {
      const why = leave({ strategy: held.strategy, market: p.market }, past, ++held.n)
      if (why) { out.push({ at, side: 'sell', price, why: why[0].toUpperCase() + why.slice(1) + '.', made: (price / held.entry - 1) * 100 }); held = null }
      continue
    }
    const r = p.rules.map(x => read(x, past)).find(x => x.buy)
    if (r) { out.push({ at, side: 'buy', price, why: p.quick ? quarters(r.why) : r.why, made: null }); held = { strategy: strategyOf(r.rule), entry: price, n: 0 } }
  }
  return out
}

export type Gauge = { name: string; checks: { text: string; ok: boolean }[]; buy: boolean; /** What ends a trade it started. */ sells: string }
/** What each rule is measuring on these candles, and what it still needs before it says buy. */
export function gaugesOf(p: Pair, b: Bar[]): Gauge[] {
  if (b.length < WARMUP) return []
  const c = b[b.length - 1].c, n = (x: number) => x.toLocaleString('en-US', { minimumFractionDigits: digitsOf(p.symbol, x), maximumFractionDigits: digitsOf(p.symbol, x) }), words = (s: string) => (p.quick ? quarters(s) : s)
  return p.rules.map(rule => {
    const line = lineOf({ strategy: strategyOf(rule), market: p.market }, b)
    const base = { name: p.quick ? RULE_NAME[rule].replace('30-day', '7½-hour') : RULE_NAME[rule], buy: read(rule, b).buy, sells: words(`${line.what} ${n(line.price)}, or after 30 days.`).replace('a day closes', p.quick ? 'a quarter-hour closes' : 'a day closes').replace('30 days.', p.quick ? '7½ hours.' : '30 trading days.') }
    if (rule === 'trend') {
      const a = average(b, 30), then = b[b.length - 31].c
      return { ...base, sells: base.sells.replace(/, or after.*/, '.'), checks: [{ text: words(`Above its 30-day average, ${n(a)}`), ok: c > a }, { text: words(`Higher than 30 days ago, ${n(then)}`), ok: c > then }] }
    }
    const a = average(b, 200), fall = (Math.max(...b.slice(-11, -1).map(q => q.h)) - c) / usual(b)
    return { ...base, checks: [{ text: words(`Above its 200-day average, ${n(a)}`), ok: c > a }, { text: words(`Fallen more than 3 ordinary days’ worth from its 10-day high. Now ${Math.max(0, fall).toFixed(1)}`), ok: fall > 3 }] }
  })
}

/** Candles joined into longer ones, from midnight UTC. Also joins the two that Yahoo sends for the one still going. */
export function joined(bars: Bar[], F: number): Bar[] {
  const out: Bar[] = []
  for (const b of bars) { const t = Math.floor(b.t / F) * F, l = out[out.length - 1]; if (l?.t === t) { l.h = Math.max(l.h, b.h); l.l = Math.min(l.l, b.l); l.c = b.c; l.v += b.v } else out.push({ ...b, t }) }
  return out
}
