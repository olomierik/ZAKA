// Multi-market desk: adapters, fail-closed guard, regime, risk, allocator, learner.
//   bun scripts/test-core.ts
import { PASSING, quoteOf, ADAPTERS } from '../src/core/adapters'
import { guard } from '../src/core/guard'
import { detect } from '../src/core/regime'
import { exitOf, protections, sizeOf, RISK } from '../src/core/risk'
import { freshArm, judge, observe, weigh } from '../src/core/allocator'
import { proofGate } from '../src/core/proof'
import { expectancy, kelly, profitFactor, sharpe } from '../src/core/math'
import { openDesk, quotesFor, step, tape } from '../src/core/engine'
import type { Book } from '../src/core/types'

let fails = 0
const check = (ok: boolean, msg: string) => { if (!ok) fails++; console.log(ok ? '  ✓' : '  ✗', msg) }

const bars = tape('major', 'BTC/USD', 80, 7)
const q = quoteOf('major', 'BTC/USD', bars)
check(ADAPTERS.forex.symbols.includes('EUR/USD') && ADAPTERS.major.symbols.includes('SOL/USD') && ADAPTERS.meme.kind === 'meme', 'each market has a normalized adapter')
check(q.ask > q.bid && q.spreadBps > 0, 'a quote carries a bid, an ask and a spread')

console.log('guard')
const meme = quoteOf('meme', 'WIF/SOL', tape('meme', 'WIF/SOL', 40, 3), { safety: PASSING, liquidity: 180_000, ageMin: 400 })
check(guard(meme) === null, 'a checked meme passes')
check(guard({ ...meme, safety: undefined }) === 'safety not known', 'missing safety fails closed')
check(!!guard({ ...meme, safety: { ...PASSING, mint: 'person' } }), 'a live mint authority is refused')
check(guard(quoteOf('forex', 'EUR/USD', tape('forex', 'EUR/USD', 40, 2), { spreadBps: 40 })) === 'spread spike', 'a spread spike is refused')

console.log('regime')
const trendBars = Array.from({ length: 40 }, (_, i) => ({ t: i * 60_000, o: 100 + i, h: 101 + i, l: 99 + i, c: 100 + i, v: 10 }))
check(detect(quoteOf('major', 'ETH/USD', trendBars, { liquidity: 9_000_000 })).regime === 'TRENDING', 'a straight climb is trending')
check(detect(quoteOf('forex', 'EUR/USD', bars, { liquidity: 10 })).regime === 'ILLIQUID', 'thin depth is illiquid')

console.log('risk')
const book = (): Book => ({ cash: 10_000, equity: 10_000, peak: 10_000, dayStart: 10_000, day: '', positions: [], closed: [], recent: [], losses: 0, lastLossAt: 0, halted: null })
check(protections(book(), 'BTC/USD', 1) === null, 'a fresh book may trade')
check(protections({ ...book(), equity: 7_000 }, 'BTC/USD', 1)?.id === 'MaxDrawdown', 'a 20% drawdown stops new risk')
check(protections({ ...book(), recent: [{ symbol: 'BTC/USD', at: 1_000 }] }, 'BTC/USD', 2_000)?.id === 'CooldownPeriod', 'the cooldown blocks a rebuy')
const sized = sizeOf(book(), q, 8)
check(sized > 0 && sized <= 10_000 * (RISK.maxPct / 100) + 1e-6, 'size stays inside the 5% cap')
check(exitOf({ id: '1', symbol: 'WIF', market: 'meme', strategy: 'breakout', qty: 1, entry: 1, cost: 1, opened: 0, high: 1, poolThen: 100, taken: 0 }, 1, 60, 1) === 'pool drain', 'a 35% pool drain exits')

console.log('allocator and learner')
let arm = freshArm()
for (let i = 0; i < 10; i++) arm = observe(arm, -1)
check(arm.paperOnly, 'a negative arm is demoted to paper only')
const w = weigh({ 'breakout|TRENDING': observe(freshArm(), 2) }, 'TRENDING', ['breakout', 'reversion', 'luck'], 3)
check(Math.abs(Object.values(w).reduce((a, b) => a + b, 0) - 1) < 1e-9, 'weights sum to one')
check(judge({ id: 'a', strategy: 'breakout', param: 'x', from: 1, to: 2, incumbent: 1, candidate: 2, luck: 0.2 }).verdict === 'promote', 'a candidate that beats both is promoted')
check(judge({ id: 'b', strategy: 'breakout', param: 'x', from: 1, to: 2, incumbent: 2, candidate: 1, luck: 0 }).verdict === 'reject', 'a weaker candidate is rejected')

console.log('proof and math')
check(!proofGate([1, 1], [0], [100, 101]).passed, 'a short record does not open live')
check(profitFactor([2, -1]) === 2 && expectancy([2, -1]) === 0.5 && sharpe([0.01, 0.02, -0.005]) !== 0 && kelly(0.55, 1.5) > 0, 'Sharpe, profit factor, expectancy and Kelly are defined')

console.log('desk')
const desk = openDesk()
step(desk, quotesFor('all', 1, false), 5)
check(desk.events.some(e => e.role === 'ingest') && desk.events.some(e => e.role === 'guard'), 'a step emits ingest and guard events')
step(desk, quotesFor('meme', 2, true), 6)
check(desk.events.some(e => e.role === 'guard' && e.status === 'blocked'), 'a shock is refused by the guard, not traded')

console.log(fails ? `\n${fails} failed` : '\nAll passed')
process.exit(fails ? 1 : 0)
