// The trading agents' rules, offline: what's refused, what's scored, how trades fill and end, the limits, and the learning.
//   bun scripts/test-soldex-agents.ts
import {
  buyPrice, costOf, hold, learn, LIMITS, marks, neighbours, passes, poolFee, refuse, replay, safeSettings, score, sellPrice, shouldEnd, sizeOf, type Lesson, type Purse, type Settings, type Snap,
} from '../convex/lib/agents'
import { cleanName, pathOf, snapsOf, solPriceOf } from '../convex/lib/agentsFeed'
import { DEFAULTS, RECORD } from '../convex/lib/agentsSettings'
import { SOL_MINT } from '../convex/lib/market'
import { signalsOf, trades, type Bar } from './backtest-agents'

let fails = 0
const check = (ok: boolean, msg: string) => { if (!ok) fails++; console.log(ok ? '  ✓' : '  ✗', msg) }
const near = (a: number, b: number, by = 1e-9) => Math.abs(a - b) <= by

const snap = (over: Partial<Snap> = {}): Snap => ({ mint: 'm', symbol: 'M', price: 1, m5: 0, h1: 0, vol5: 5_000, vol60: 60_000, liquidity: 200_000, marketCap: 5_000_000, age: 5_000, ...over })
const set = (over: Partial<Settings> = {}): Settings => ({ ...DEFAULTS.rebound, ...over })

console.log('guard')
check(refuse(snap()) === null, 'a healthy coin passes')
for (const [name, bad] of Object.entries({ 'no price': { price: 0 }, 'a small pool': { liquidity: 9_000 }, 'a tiny cap': { marketCap: 15_000 }, 'a quiet hour': { vol60: 4_000 }, 'a pool minutes old': { age: 2 }, 'a crash': { m5: -40 }, 'a pool thin for its cap': { liquidity: 50_000, marketCap: 5_000_000 }, 'faked trading': { vol60: 20_000_000 } })) check(!!refuse(snap(bad)), `${name} is refused`)

console.log('analyst')
check(!!score('momentum', snap({ m5: 12, h1: 40, vol5: 15_000 })) && !score('momentum', snap({ m5: 2, h1: 40 })), 'momentum wants a coin that’s moving now')
check(!!score('rebound', snap({ h1: -10, m5: 0.5 })) && !score('rebound', snap({ h1: -10, m5: -6 })) && !score('rebound', snap({ h1: -60, m5: 1 })), 'a dip counts once it stops falling, and a collapse isn’t a dip')
check(!!score('trend', snap({ h1: 6, m5: 0.5 })) && !score('trend', snap({ h1: 6, m5: 9 })), 'a steady climb counts, a spike doesn’t')
for (let i = 0; i < 4000; i++) {
  const r = (a: number, b: number) => a + Math.random() * (b - a), s = snap({ m5: r(-50, 300), h1: r(-90, 900), vol5: r(0, 1e6), vol60: r(0, 1e7), liquidity: r(1, 1e7), marketCap: r(1, 1e9), age: r(0, 1e5) })
  const bad = (['momentum', 'rebound', 'trend'] as const).map(k => score(k, s)).find(x => x && !(x.score >= 0 && x.score <= 100))
  if (bad) { check(false, `a score outside 0 to 100: ${bad.score}`); break }
  if (i === 3999) check(true, 'scores stay between 0 and 100 for 4,000 random coins')
}

console.log('costs')
check(poolFee(100) === 1.25 && poolFee(5_000) === 1 && poolFee(200_000) === 0.3, 'small coins cost more to trade than big ones')
check(near(costOf(1, 100, 20_000, 1e9), 0.3 + 1), 'a 100 dollar trade pushes a 20,000 dollar pool 1%')
check(sellPrice(buyPrice(1, 1), 1) < 1, 'buying and selling at one price loses the costs')

console.log('trades end')
const e = { take: 20, stop: 10, trail: 0, hold: 60 }
check(shouldEnd(e, 1, 1.2, 1.2, 5) === 'take' && shouldEnd(e, 1, 1, 0.9, 5) === 'stop' && shouldEnd(e, 1, 1, 1, 60) === 'time' && shouldEnd(e, 1, 1.1, 1.05, 5) === null, 'at the target, at the stop, at the time, and not before')
check(shouldEnd({ ...e, take: 100, trail: 15 }, 1, 1.4, 1.18, 5) === 'trail' && shouldEnd({ ...e, trail: 15 }, 1, 1.1, 1.0, 5) === null, 'a fall from the high counts only after a rise that big')
check(shouldEnd(e, 1, 1, 1, 5, { then: 100, now: 40 }) === 'pool', 'money leaving the pool ends it')

console.log('replay')
{
  const r = replay([1, 1, 1.3, 1.1, 1.1], e, 0)
  check(r?.end === 'take' && near(r.percent, 10, 1e-6), 'a sale fills a minute after it’s triggered, not at the price that triggered it')
  check(near(replay([1, 1.04, 1.04, 1.5, 1.5], { ...e, take: 30 }, 0)!.percent, (1.5 / 1.04 - 1) * 100, 1e-6), 'a buy pays the next minute’s price')
  check(replay([1, 1.2, 1.5, 1.6], e, 0) === null, 'a price that ran away first is left alone')
  check(replay([1, 1, 1.05], e, 0) === null, 'a path that stops too soon says nothing')
  const path = Array.from({ length: 80 }, (_, i) => 1 + Math.sin(i / 7) * 0.15), got = replay(path, e, 1)!
  const changed = path.map((p, i) => (i > got.minutes + 1 ? p * 50 : p))
  check(replay(changed, e, 1)!.percent === got.percent, 'nothing that happens after the sale changes it')
}

console.log('backtest')
{
  // A coin that dips 10% and recovers; then the same coin with a different future.
  const bars = (after: (i: number) => number): Bar[] => Array.from({ length: 600 }, (_, i) => [i, i < 120 ? 1 : i < 170 ? 1 - (i - 120) * 0.002 : i < 180 ? 0.9 : after(i), 1_500, 300_000, 5_000_000])
  const a = signalsOf({ mint: 'a', born: -9_999, bars: bars(i => 0.9 + (i - 180) * 0.002) }, 'rebound', 100, 599), b = signalsOf({ mint: 'a', born: -9_999, bars: bars(() => 0.2) }, 'rebound', 100, 599)
  const early = (x: typeof a) => x.filter(s => s.at < 180).map(s => `${s.at}:${s.score}`).join()
  check(a.length > 0 && early(a) === early(b), 'a signal never depends on what came after it')
  check(trades(a, set({ minScore: 40 })).every((t, i, all) => !i || t.at - all[i - 1].at >= 240), 'a coin isn’t bought again for four hours')
}

console.log('risk manager')
const purse = (over: Partial<Purse> = {}): Purse => ({ cash: 10, worth: 10, peak: 10, dayStart: 10, day: '', open: [], losses: 0, lastLossAt: 0, recent: [], ...over })
const NOW = 1e12
check(hold(purse(), set(), 'x', NOW) === null, 'a fresh wallet may trade')
check(!!hold(purse({ open: [{ mint: 'x' }] }), set(), 'x', NOW) && !!hold(purse({ open: [{ mint: 'a' }, { mint: 'b' }, { mint: 'c' }] }), set(), 'x', NOW), 'not the same coin twice, not more than its number of coins')
check(!!hold(purse({ worth: 8.9 }), set(), 'x', NOW) && !!hold(purse({ worth: 6.9, dayStart: 6.9 }), set(), 'x', NOW), 'done for the day after losing 10%, done altogether 30% under its best')
check(!!hold(purse({ losses: 4, lastLossAt: NOW - 1000 }), set(), 'x', NOW) && hold(purse({ losses: 4, lastLossAt: NOW - 2 * 3_600_000 }), set(), 'x', NOW) === null, 'four losses in a row earn an hour’s rest')
check(sizeOf(purse(), set({ size: 5 }), 1e6, 100) === 0.5 && sizeOf(purse(), set({ size: 5 }), 4_000, 100) === 0.2 && sizeOf(purse({ cash: 0.1 }), set({ size: 20 }), 1e6, 100) < 0.1, 'its share of the wallet, less in a small pool, never more than it has')
{
  const wild = safeSettings({ strategy: 'nope' as never, take: 9e9, stop: -5, trail: NaN, hold: Infinity, minScore: 0, size: 100, maxOpen: 50 })
  check(wild.take === LIMITS.take[1] && wild.stop === LIMITS.stop[0] && wild.trail === 0 && wild.minScore === LIMITS.minScore[0] && wild.size === LIMITS.size[1] && wild.maxOpen === LIMITS.maxOpen[1] && wild.hold === LIMITS.hold[0] && wild.strategy === 'momentum', 'no settings get past the limits')
  check(neighbours(set({ take: 200, stop: 40, hold: 240, minScore: 95 })).every(n => JSON.stringify(safeSettings(n)) === JSON.stringify(n) && n.size === DEFAULTS.rebound.size), 'nor does learning, which never touches the size')
}

console.log('learning')
{
  // Coins that always rise 40% and then fall back: a higher target is better, on old and new signals alike.
  const rise = (top: number): Lesson => ({ score: 70, cost: 1, path: Array.from({ length: 243 }, (_, i) => (i < 40 ? 1 + (top * i) / 40 : 1 + top - ((top + 0.3) * (i - 40)) / 200)) })
  const s = set({ take: 15, stop: 25, hold: 240, trail: 0, minScore: 40 })
  const got = learn(Array.from({ length: 100 }, () => rise(0.4)), s)
  check(!!got && got.settings.take > s.take && got.note.includes('target from 15% to'), `a better target is found and said: ${got?.note}`)
  check(learn(Array.from({ length: 59 }, () => rise(0.4)), s) === null, 'too few lessons teach nothing')
  // Good on the older signals, bad on the newer ones.
  check(learn([...Array.from({ length: 60 }, () => rise(0.4)), ...Array.from({ length: 40 }, () => rise(0.17))], s) === null, 'what only worked in the past isn’t kept')
  check(learn(Array.from({ length: 100 }, () => rise(0.17)), { ...s, take: 20 }, s)?.settings.take === 15, 'a step that turned out badly is taken back')
}

console.log('marks')
{
  const m = marks([10, -5, 10, -5])
  check(m.trades === 4 && m.won === 50 && near(m.percent, 2.5) && near(m.factor, 2), 'won, average and profit factor')
  check(!passes(marks([...Array(299).fill(-0.1), 500])), 'one lucky trade can’t carry a strategy past the bar')
  check(passes(marks(Array.from({ length: 400 }, (_, i) => (i % 2 ? 6 : -3)))) && !passes(marks(Array.from({ length: 100 }, (_, i) => (i % 2 ? 6 : -3)))), 'a steady profit passes, with enough trades')
  check(Object.values(RECORD).every(r => r.percent < 0), 'the page says no strategy has passed, and none has')
}

console.log('feed')
{
  const pair = (over: Record<string, unknown> = {}) => ({ chainId: 'solana', dexId: 'pumpswap', pairAddress: 'EpqFnqfWKbn2d3knHJAHSCi5do8t2pcYHXTHtjRXWGfw', priceUsd: '0.005', priceNative: '0.0001', baseToken: { address: '9pxxZhzPLxn8ANm5oYd5zeMMBnW6K6uLWqHTTwGCpump', name: 'Instar', symbol: 'INSTAR' }, quoteToken: { address: SOL_MINT, symbol: 'SOL' }, priceChange: { m5: 1, h1: 6 }, volume: { m5: 10, h1: 100 }, txns: {}, liquidity: { usd: 90_000 }, marketCap: 5e6, pairCreatedAt: 1_000_000, ...over })
  check(solPriceOf([pair(), pair(), pair({ priceNative: '0.001' })]) === 50, 'SOL’s price is the middle one, so one strange pool can’t set it')
  const s = snapsOf([pair(), pair({ dexId: 'raydium', liquidity: { usd: 9e9 } })], 1_000_000 + 60_000 * 30)
  check(s.size === 1 && [...s.values()][0].liquidity === 90_000 && [...s.values()][0].age === 30 && [...s.values()][0].h1 === 6, 'only PumpSwap pools are read, the kind that was tested')
  const raw = { data: { attributes: { ohlcv_list: [[600, 1, 1, 1, 3, 1], [480, 1, 1, 1, 2, 1], [360, 1, 1, 1, 1, 1]] } } }
  check(JSON.stringify(pathOf(raw, 7, 5)) === '[1,2,2,3,3]' && pathOf(raw, 2, 5) === null, 'a coin’s path keeps the last price through quiet minutes, and is never made up')
  check(cleanName('  Night   Owl ') === 'Night Owl' && !cleanName('x') && !cleanName('<b>hi</b>') && !cleanName('a\u202Eb') && !cleanName('https://x.com') && !cleanName('a'.repeat(21)), 'names are plain words: no markup, links or hidden characters')
}

console.log(fails ? `\n${fails} failed` : '\nAll passed')
process.exit(fails ? 1 : 0)
