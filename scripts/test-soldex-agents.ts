// The trading agents' rules, offline: what's refused, what's scored, how trades fill and end, the limits, and the learning.
//   bun scripts/test-soldex-agents.ts
import {
  funnel, longestLoss, RULES, STRATEGIES, streakIn, SAFE,
  buyPrice, copySizes, costOf, CROWD, hold, learn, LIMITS, marks, neighbours, NETWORK_FEE, PASS, passes, poolFee, proof, refuse, replay, safeSettings, score, sellPrice, settle, shouldEnd, sizeOf, SMALLEST, STARTS, upOf, type Lesson, type Purse, type Settings, type Snap,
} from '../convex/lib/agents'
import { cleanName, pathOf, seenPath, short, snapsOf, solPriceOf, together } from '../convex/lib/agentsFeed'
import { DEFAULTS, RECORD } from '../convex/lib/agentsSettings'
import { SOL_MINT } from '../convex/lib/market'
import { signalsOf, trades, type Bar } from './backtest-agents'
import { dayLines, decision, moodOf, tally, wentWrong, type Done } from '../convex/lib/agentsReport'

let fails = 0
const check = (ok: boolean, msg: string) => { if (!ok) fails++; console.log(ok ? '  ✓' : '  ✗', msg) }
const near = (a: number, b: number, by = 1e-9) => Math.abs(a - b) <= by

const snap = (over: Partial<Snap> = {}): Snap => ({ mint: 'm', symbol: 'M', price: 1, m5: 0, h1: 0, vol5: 5_000, vol60: 60_000, liquidity: 200_000, marketCap: 5_000_000, age: 5_000, safety: SAFE, buys5: 12, sells5: 8, ...over })
const set = (over: Partial<Settings> = {}): Settings => ({ ...DEFAULTS.rebound, ...over })

console.log('guard')
check(refuse(snap()) === null, 'a healthy coin passes')
for (const [name, bad] of Object.entries({ 'no price': { price: 0 }, 'a small pool': { liquidity: 9_000 }, 'a tiny cap': { marketCap: 15_000 }, 'a quiet hour': { vol60: 4_000 }, 'a pool minutes old': { age: 2 }, 'a crash': { m5: -40 }, 'a pool thin for its cap': { liquidity: 50_000, marketCap: 5_000_000 }, 'faked trading': { vol60: 20_000_000 } })) check(!!refuse(snap(bad)), `${name} is refused`)

console.log('analyst')
check(!!score('momentum', snap({ m5: 12, h1: 40, vol5: 15_000 })) && !score('momentum', snap({ m5: 2, h1: 40 })), 'momentum wants a coin that’s moving now')
check(!!score('rebound', snap({ h1: -10, m5: 0.5 })) && !score('rebound', snap({ h1: -10, m5: -6 })) && !score('rebound', snap({ h1: -60, m5: 1 })), 'a dip counts once it stops falling, and a collapse isn’t a dip')
check(!score('rebound', snap({ h1: -10, m5: 0.5, marketCap: 900_000 })), 'a dip in a coin under a million dollars is left alone')
check(!!score('trend', snap({ h1: 6, m5: 0.5 })) && !score('trend', snap({ h1: 6, m5: 9 })), 'a steady climb counts, a spike doesn’t')
{
  const dip = { h1: -6, m5: -1, marketCap: 4_000_000 }
  check(!!score('scalp', snap(dip)) && !!score('scalp', snap({ ...dip, m5: -5 })), 'a scalp buys a busy big coin’s dip, still slipping or not')
  for (const [name, off] of Object.entries({ 'a coin under a million': { marketCap: 900_000 }, 'a collapse': { h1: -16 }, 'no dip': { h1: -2 }, 'a quiet coin': { vol60: 15_000 }, 'one that already bounced': { m5: 5 }, 'a coin under an hour old': { age: 50 } })) check(!score('scalp', snap({ ...dip, ...off })), `a scalp leaves ${name} alone`)
  let split = true
  for (let i = 0; i < 2000; i++) { const cap = 10 ** (6 + Math.random() * 2), got = score('scalp', snap({ h1: -3 - Math.random() * 12, m5: -2, liquidity: cap / 20, vol60: (cap / 20) * (0.1 + Math.random()), marketCap: cap })); if (!got || got.score >= 60 !== cap >= 3_000_000 || got.score < 40) split = false }
  check(split && DEFAULTS.scalp.minScore === 60, 'only coins of 3 million or more reach the score it trades from by itself')
  check(DEFAULTS.scalp.take >= 10 && DEFAULTS.scalp.take <= 20 && JSON.stringify(safeSettings(DEFAULTS.scalp)) === JSON.stringify(DEFAULTS.scalp), 'a scalp aims for 10 to 20%, inside the limits')
}
for (let i = 0; i < 4000; i++) {
  const r = (a: number, b: number) => a + Math.random() * (b - a), s = snap({ m5: r(-50, 300), h1: r(-90, 900), vol5: r(0, 1e6), vol60: r(0, 1e7), liquidity: r(1, 1e7), marketCap: r(1, 1e9), age: r(0, 1e5) })
  const bad = STRATEGIES.map(k => score(k, s)).find(x => x && !(x.score >= 0 && x.score <= 100))
  if (bad) { check(false, `a score outside 0 to 100: ${bad.score}`); break }
  if (i === 3999) check(true, 'scores stay between 0 and 100 for 4,000 random coins')
}

console.log('waiting and luck')
{
  const coins = Array.from({ length: 3000 }, (_, i) => { const r = (a: number, b: number) => a + Math.random() * (b - a); return snap({ mint: String(i), m5: r(-6, 10), h1: r(-20, 20), vol5: r(0, 2e4), vol60: r(0, 1e5), liquidity: r(2e4, 4e5), marketCap: r(5e5, 6e6), age: r(5, 5e3) }) })
  check(STRATEGIES.every(k => { const n = funnel(k, coins); return n.length === RULES[k].length && n.every((x, i) => x <= (n[i - 1] ?? coins.length)) }), 'each rule leaves the same coins or fewer')
  check(STRATEGIES.every(k => funnel(k, coins).slice(-1)[0] === coins.filter(c => score(k, c)).length && funnel(k, coins).slice(-1)[0] > 0), 'the coins left at the end are exactly the ones that get a score')
  check(STRATEGIES.every(k => funnel(k, []).every(n => n === 0)), 'no coins, nothing left')
  check(!(STRATEGIES as readonly string[]).includes('random') && safeSettings(DEFAULTS.random).strategy === 'random', 'pure luck isn’t a strategy people can pick')
  check((['size', 'maxOpen'] as const).every(k => STRATEGIES.filter(s => DEFAULTS[s][k] === DEFAULTS.random[k]).length >= 3), 'pure luck trades the same size and as many coins as the others')
}

console.log('losing streaks')
{
  // Against 4,000 made-up runs of 100 trades at each share of wins.
  for (const won of [25, 40, 59, 75]) {
    let sum = 0
    for (let i = 0; i < 4000; i++) sum += longestLoss(Array.from({ length: 100 }, () => (Math.random() * 100 < won ? 1 : -1)))
    check(Math.abs(sum / 4000 - streakIn(100, won)) < 1, `winning ${won}% of 100 trades: expect ${streakIn(100, won)} losses in a row, and ${(sum / 4000).toFixed(1)} came up`)
  }
  check(streakIn(100, 0) === 100 && streakIn(100, 100) >= 1 && streakIn(3, 10) <= 3, 'always winning or always losing doesn’t break it')
  check(longestLoss([1, -1, -2, 0, 3, -1]) === 3 && longestLoss([]) === 0, 'a trade that only broke even counts as a loss')
}

console.log('costs')
check(poolFee(100) === 1.25 && poolFee(5_000) === 1 && poolFee(200_000) === 0.3, 'small coins cost more to trade than big ones')
check(near(costOf(1, 100, 20_000, 1e9), 0.3 + 1), 'a 100 dollar trade pushes a 20,000 dollar pool 1%')
check(sellPrice(buyPrice(1, 1), 1) < 1, 'buying and selling at one price loses the costs')

console.log('trades end')
const e = { take: 20, stop: 10, trail: 0, hold: 60 }
check(shouldEnd(e, 20, 20, 5) === 'take' && shouldEnd(e, -10, 0, 5) === 'stop' && shouldEnd(e, 0, 0, 60) === 'time' && shouldEnd(e, 5, 10, 5) === null, 'at the target, at the stop, at the time, and not before')
check(shouldEnd({ ...e, take: 100, trail: 15 }, 18, 40, 5) === 'trail' && shouldEnd({ ...e, trail: 15 }, 0, 10, 5) === null, 'a fall from the high counts only after a rise that big')
check(shouldEnd(e, 0, 0, 5, { then: 100, now: 40 }) === 'pool' && shouldEnd(e, 0, 0, 5, { then: 100, now: 64 }) === 'pool' && shouldEnd(e, 0, 0, 5, { then: 100, now: 70 }) === null, 'a 35% pool drain ends it, a smaller dip does not')
check(refuse(snap({ safety: undefined })) === 'safety not known' && !!refuse(snap({ safety: { ...SAFE, freeze: 'person' } })) && !!refuse(snap({ safety: { ...SAFE, sellTried: 0 } })), 'missing or failed safety is refused')
check(!!refuse(snap({ buys5: 4, sells5: 30 })), 'a rush of sellers is refused')
{
  // A 2 dollar trade: 10% means 10% more SOL back than went in, with every cost paid.
  const sol = 0.032, cost = 1, units = sol / buyPrice(1, cost), price = ((sol + NETWORK_FEE) * 1.1 + NETWORK_FEE) / units / (1 - cost / 100)
  check(near(upOf(sol, units, price, cost), 10, 1e-9) && shouldEnd({ ...e, take: 10 }, upOf(sol, units, price, cost), 10, 5) === 'take' && shouldEnd({ ...e, take: 10 }, upOf(sol, units, 1.1, cost), 10, 5) === null, '10% is counted after costs: a price up 10% isn’t there yet')
  check(upOf(sol, units, 1, cost) < -2, 'a trade starts out down by what it cost')
}

console.log('replay')
{
  const r = replay([1, 1, 1.3, 1.1, 1.1], e, 0)
  check(r?.end === 'take' && r.percent < 10 && r.percent > 9, 'a sale fills a minute after it’s triggered, not at the price that triggered it')
  check(near(replay([1, 1.04, 1.04, 1.5, 1.5], { ...e, take: 30 }, 0)!.percent, (1.5 / 1.04 - 1) * 100, 1.1), 'a buy pays the next minute’s price')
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
check(!!hold(purse({ open: [{ mint: 'x' }] }), set(), 'x', NOW) && !!hold(purse({ open: [{ mint: 'a' }, { mint: 'b' }, { mint: 'c' }, { mint: 'd' }] }), set(), 'x', NOW), 'not the same coin twice, not more than its number of coins')
check(hold(purse({ worth: 8.6 }), set(), 'x', NOW) === null && !!hold(purse({ worth: 8.4 }), set(), 'x', NOW) && !!hold(purse({ worth: 6.9, dayStart: 6.9 }), set(), 'x', NOW), 'done for the day after losing 15%, done altogether 30% under its best')
check(!!hold(purse({ losses: 4, lastLossAt: NOW - 1000 }), set(), 'x', NOW) && hold(purse({ losses: 4, lastLossAt: NOW - 2 * 3_600_000 }), set(), 'x', NOW) === null, 'four losses in a row earn an hour’s rest')
  check(sizeOf(purse(), set({ size: 5 }), 1e6, 100) === 0.5 && sizeOf(purse(), set({ size: 5 }), 4_000, 100) === 0.2 && sizeOf(purse({ cash: 0.1 }), set({ size: 5 }), 1e6, 100) < 0.1, 'its share of the wallet, less in a small pool, never more than it has')
for (const usd of STARTS) {
  const start = usd / 62.5, sol = sizeOf(purse({ cash: start, worth: start, peak: start, dayStart: start }), DEFAULTS.rebound, 200_000, 62.5)
  check(sol >= 0.004 && sol * 62.5 <= usd * 0.06 && sol * DEFAULTS.rebound.maxOpen < start, `a ${usd} dollar wallet can trade: ${(sol * 62.5).toFixed(2)} dollars at a time`)
}
{
  const wild = safeSettings({ strategy: 'nope' as never, take: 9e9, stop: -5, trail: NaN, hold: Infinity, minScore: 0, size: 100, maxOpen: 50 })
  check(wild.take === LIMITS.take[1] && wild.stop === LIMITS.stop[0] && wild.trail === 0 && wild.minScore === LIMITS.minScore[0] && wild.size === LIMITS.size[1] && wild.maxOpen === LIMITS.maxOpen[1] && wild.hold === LIMITS.hold[0] && wild.strategy === 'momentum', 'no settings get past the limits')
  check(neighbours(set({ take: 200, stop: 40, hold: 180, minScore: 95 })).every(n => JSON.stringify(safeSettings(n)) === JSON.stringify(n) && n.size === DEFAULTS.rebound.size && n.take === 200), 'nor does learning, which never touches the size or the target')
}

console.log('copies')
{
  const s = set({ size: 5 }), two = copySizes([{ cash: 0.4, worth: 0.4 }, { cash: 4, worth: 4 }], s, 400_000, 62.5)
  check(near(two.sizes[0], 0.02) && near(two.sizes[1], 0.2) && near(two.total, 0.22), 'each copy puts in the same share of its own money')
  const crowd = copySizes(Array.from({ length: 300 }, () => ({ cash: 4, worth: 4 })), s, 400_000, 62.5)
  check(crowd.total <= (400_000 * CROWD) / 62.5 + 1e-9 && crowd.sizes.every(x => x === crowd.sizes[0] && x >= SMALLEST), 'a crowd shrinks alike, to what the pool can take')
  check(copySizes(Array.from({ length: 300 }, () => ({ cash: 0.4, worth: 0.4 })), s, 2_000, 62.5).total === 0, 'too small to be worth it: nobody trades')
  check(copySizes([{ cash: 0.005, worth: 0.16 }, { cash: 0.02, worth: 0.16 }], s, 400_000, 62.5).sizes.every((x, i) => x <= [0.005, 0.02][i]), 'never more than the copy has')
  const win = settle(1, 1000, 0.0012, 0), lose = settle(1, 1000, 0.0009, 0)
  check(win.won && near(win.fee, (0.2 - 2 * NETWORK_FEE) * 0.05) && near(win.kept + win.fee, 0.2 - 2 * NETWORK_FEE), 'SOLSENSE keeps 5% of a profit')
  check(!lose.won && lose.fee === 0 && lose.kept < 0 && settle(1, 1000, 0, 5).got === 0, 'nothing of a loss, and a dead coin brings nothing')
}

console.log('learning')
{
  // Coins that dip 15% before they rise 20%: a tight stop always loses, a wider one always wins.
  const dips = (deep: number): Lesson => ({ score: 70, cost: 1, path: Array.from({ length: 183 }, (_, i) => (i < 20 ? 1 - (deep * i) / 20 : 1 - deep + ((deep + 0.2) * Math.min(i - 20, 40)) / 40)) })
  // And ones that just keep falling, where a wide stop only loses more.
  const falls: Lesson = { score: 70, cost: 1, path: Array.from({ length: 183 }, (_, i) => 1 - 0.4 * Math.min(1, i / 60)) }
  const s = set({ take: 10, stop: 8, hold: 180, trail: 0, minScore: 40 })
  const got = learn(Array.from({ length: 100 }, () => dips(0.14)), s)
  check(!!got && got.settings.stop > 14 && got.settings.take === 10 && got.note.includes('stop from 8% to'), `a better stop is found and said: ${got?.note}`)
  check(learn(Array.from({ length: 59 }, () => dips(0.14)), s) === null, 'too few lessons teach nothing')
  check(learn([...Array.from({ length: 60 }, () => dips(0.14)), ...Array.from({ length: 40 }, () => falls)], s) === null, 'what only worked in the past isn’t kept')
  const odd = { ...s, stop: 9 }
  check(learn(Array.from({ length: 100 }, () => falls), { ...s, stop: 40, minScore: 40 }, odd) !== null, 'a step that turned out badly is taken back')
}

console.log('marks')
{
  const m = marks([10, -5, 10, -5])
  check(m.trades === 4 && m.won === 50 && near(m.percent, 2.5) && near(m.factor, 2), 'won, average and profit factor')
  check(!passes(marks([...Array(299).fill(-0.1), 500])), 'one lucky trade can’t carry a strategy past the bar')
  check(passes(marks(Array.from({ length: 400 }, (_, i) => (i % 2 ? 6 : -3)))) && !passes(marks(Array.from({ length: 100 }, (_, i) => (i % 2 ? 6 : -3)))), 'a steady profit passes, with enough trades')
  const day = 86_400_000, good = Array.from({ length: 400 }, (_, i) => (i % 2 ? 6 : -3))
  const luck = Array.from({ length: 400 }, () => -1)
  check(proof(good, 0, 29 * day, luck).passed && !proof(good, 0, 20 * day, luck).passed && !proof(good.slice(0, 250), 0, 40 * day, luck).passed && !proof(good, 0, 29 * day, good).passed, 'real money needs the trades, the days, and a win over Sense Luck')
  check(!proof(good.map(x => -x), 0, 40 * day).passed && !proof([], 0, 400 * day).passed && proof([], 0, 0).checks.filter(c => c.ok).length === 0, 'a losing strategy never opens it, and an empty record passes nothing')
  check(!proof(good.map(x => -x), 0, 40 * day).checks[2].ok && proof(good, 0, 0).checks[2].ok, 'the profit check reads a loss as a loss')
  check(proof([10, 10, 10], 0, 40 * day).checks.filter(c => c.ok).length === 1, 'three lucky trades pass nothing but the days')
  check(proof(good, 0, 29 * day, luck).checks.length === 7 && PASS.days === 28, 'seven checks, four weeks')
  check(!proof([...Array(299).fill(-0.1), 900], 0, 40 * day).passed, 'nor does one lucky trade')
  check(Object.values(RECORD).every(r => r.percent < 0 || r.trades < PASS.trades), 'the page says no strategy has passed, and none has')
}

console.log('reading results')
{
  const m = 60_000, calls = [{ pair: 'a', at: 100 * m, n: 1 }, { pair: 'b', at: 90 * m, n: 2 }, { pair: 'a', at: 130 * m + 5, n: 3 }, { pair: 'a', at: 5_000 * m, n: 4 }, { pair: 'c', at: 200 * m, n: 5 }]
  const got = together(calls, 183, 2)
  check(got.map(g => g.pair).join() === 'b,a' && got[1].calls.map(c => c.n).join() === '1,3', 'one question for each coin, the longest waiting first, and one too far off waits its turn')
  check(got[1].from === 100 && got[1].minutes === 213, 'the question covers every signal it answers')
  // One answer must give each signal the path it would have got by itself.
  const list = Array.from({ length: 240 }, (_, i) => { const p = 1 + i / 100; return [(95 + i) * 60, p, p, p, p, 10] }).reverse(), raw = { data: { attributes: { ohlcv_list: list } } }
  const alone = (from: number) => pathOf({ data: { attributes: { ohlcv_list: list.filter(k => k[0] >= (from - 5) * 60 && k[0] < (from + 183) * 60) } } }, from, 183)
  check(got[1].calls.every(c => { const from = Math.floor(c.at / m), p = pathOf(raw, from, 183); return p?.length === 183 && JSON.stringify(p) === JSON.stringify(alone(from)) }), 'a shared answer reads the same as one of its own')
}

console.log('the crew’s own prices')
{
  const mint = 'Coin'.padEnd(44, 'x'), at = 1_000_000, call = { mint, at, price: 2 }, k = short(mint)
  const looks = (n: number, price: (i: number) => number | undefined, skip = (_: number) => false) => Array.from({ length: n }, (_, i) => i + 1).filter(i => !skip(i)).map(i => { const p = price(i); return { at: at + i * 60_000 + (i % 7) * 900, prices: (p === undefined ? {} : { [k]: p }) as Record<string, number> } })
  const p = seenPath(call, looks(190, i => 2 + i / 100), 183)
  check(p?.length === 183 && p[0] === 2 && p[1] === 2.01 && near(p[182], 3.82), 'starts at the signal’s own price, then one price for each minute')
  check(seenPath(call, looks(100, () => 2), 183) === null && seenPath(call, looks(190, () => 2, i => i > 50 && i < 63), 183) === null, 'not over yet, or the crew was away for long: it says nothing')
  const gap = seenPath(call, looks(190, i => i, i => i === 40 || i === 41), 183)
  check(gap?.[41] === 39 && gap[42] === 42 && gap.length === 183, 'a missed minute keeps the last price')
  const rug = seenPath(call, looks(190, i => (i < 60 ? 2 : undefined)), 183)
  check(rug?.[80] === 2 && rug[90] === 0 && replay(rug, { take: 50, stop: 25, trail: 0, hold: 180 }, 1)!.percent < -99, 'a coin nobody can price for half an hour is a full loss')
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

console.log('the day’s report')
{
  const coin = (h1: number, age = 600): Snap => ({ mint: 'm', symbol: 'S', price: 1, m5: 0, h1, vol5: 1, vol60: 1, liquidity: 1, marketCap: 1, age })
  const market = (l: number[]) => moodOf(l.map(h => coin(h)))
  check(market([1, -2, 3, 1, -1, 2, 0, 1, -3, 2])?.mood === 'calm' && market([6, -7, 8, 5, -9, 6, 7, 5, -6, 8])?.mood === 'lively' && market([20, -15, 30, 12, -2, 14, 25, -18, 40, 11])?.mood === 'nervous' && market([-9, -12, -30, -8, -10, -20, -9, 4, -15, -11])?.mood === 'falling', 'four moods, told apart by how far the middle coin moved')
  check(market([1, 2, 3]) === null && moodOf(Array.from({ length: 20 }, () => coin(50, 10))) === null && market([5, 5, 5, 5, 5, -5, -5, -5, -5, 0])?.up === 50, 'too few coins, or only brand-new ones, say nothing')
  const done = (percent: number, ended: Done['ended'], symbol = 'COIN'): Done => ({ symbol, percent, ended, closedAt: 1 })
  const lines = dayLines({ today: -3.21, ever: 4, done: [done(12, 'take', 'UP'), done(-25.4, 'stop', 'DOWN')], open: [{ symbol: 'A', now: 3 }, { symbol: 'B' }], no: [{ why: 'already holding 4 coins', n: 9 }, { why: 'resting after 4 losses in a row', n: 1 }] })
  check(lines.join(' ') === 'Its wallet moved −3.2% today, and +4.0% since it began. Just holding SOL would be 0%. It finished 2 trades and won 1. Best: UP +12.0%. Worst: DOWN −25.4%, it hit its stop. It’s holding A +3.0%, B (buying). Risk Manager said no 10 times, most often because it was already holding 4 coins.', 'reads like a person wrote it: ' + lines.join(' '))
  check(dayLines({ today: -0.001, ever: 0, done: [], open: [], no: [] }).join(' ') === 'Its wallet moved 0.0% today, and 0.0% since it began. Just holding SOL would be 0%. It finished no trades today.', 'a quiet day is said to be one')
  const purse = { cash: 1, worth: 1, peak: 1, dayStart: 1, day: '', open: [] as { mint: string }[], losses: 0, lastLossAt: 0, recent: [] as { mint: string; at: number }[] }, s = DEFAULTS.rebound
  const whys = [hold({ ...purse, open: [{ mint: 'a' }] }, s, 'a', 0), hold({ ...purse, open: ['b', 'c', 'd', 'e'].map(mint => ({ mint })) }, s, 'a', 0), hold({ ...purse, recent: [{ mint: 'a', at: 0 }] }, s, 'a', 1), hold({ ...purse, worth: 0.6 }, s, 'a', 0), hold({ ...purse, worth: 0.8, dayStart: 1 }, s, 'a', 0), hold({ ...purse, losses: 4, lastLossAt: 0 }, s, 'a', 1), 'too little SOL to spend']
  const said = whys.map(why => dayLines({ today: 0, ever: 0, done: [], open: [], no: [{ why: why!, n: 1 }] }).pop()!)
  check(whys.every(Boolean) && said.every(x => /^Risk Manager said no 1 time: it (was|had) .+[a-z%n]\.$/.test(x)) && new Set(said).size === 7, 'every reason to say no reads as a sentence: ' + said.map(x => x.slice(29)).join(' '))
  check(JSON.stringify(tally(tally(tally([], 'a'), 'b'), 'a')) === '[{"why":"a","n":2},{"why":"b","n":1}]', 'the no’s are counted by reason')
  const wrong = wentWrong([done(-25, 'stop'), done(-24, 'stop'), done(-3, 'time'), done(11, 'take')])
  check(wrong === 'Of its last 4 trades, 3 lost. 2 of those hit the stop, which is 94% of what was lost, −24.5% each on average. With so few trades that can still be chance.', 'what the losses had in common: ' + wrong)
  check(wentWrong([done(-5, 'stop'), done(-5, 'stop')]) === null && wentWrong([done(0, 'time'), done(0, 'time'), done(0, 'time')]) === null, 'not said of two losses, or of three that lost nothing')
  const d = (o: object) => decision({ running: true, trades: 50, idea: false, ...o })
  check(/yes or no/.test(d({ idea: true })) && /Start it again/.test(d({ running: false, stopped: 'x', idea: true })) && /Let it reach 30/.test(d({ trades: 3 })) && d({}) === 'Nothing to decide today.', 'one thing to decide, or nothing')
}

console.log(fails ? `\n${fails} failed` : '\nAll passed')
process.exit(fails ? 1 : 0)
