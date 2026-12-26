// Multi-market desk: adapters, fail-closed guard, regime, risk, allocator, learner, live-feed parsers.
//   bun scripts/test-core.ts
import { PASSING, quoteOf, ADAPTERS } from '../src/core/adapters'
import { guard } from '../src/core/guard'
import { detect } from '../src/core/regime'
import { exitOf, protections, sizeOf, RISK, planOf } from '../src/core/risk'
import { freshArm, judge, observe, weigh } from '../src/core/allocator'
import { proofGate } from '../src/core/proof'
import { expectancy, kelly, profitFactor, sharpe, sortino } from '../src/core/math'
import { nextReplay, openDesk, quotesFor, step, tape } from '../src/core/engine'
import { coinbaseBars, coinbaseFx, coinbaseTicker, dexPairs, factsSafety, frankfurterFx, geckoPairs, goldSpot, jupiterSafety, krakenTicker, launchpadOf, pairSafety, scenarioQuote } from '../src/core/feeds'
import { TOKEN } from '../src/core/tokenConfig'
import { propose } from '../src/core/strategies'
import { atr, bollinger, donchian, ema } from '../src/core/indicators'
import { runAgentReplay } from '../src/core/replay'
import {
  BROKER_DEFS, emptyBrokers, leaksSecret, loadBrokers, proofPassed, routeDecision, saveBrokers, saveConnection,
  serverChoices, setRouting, testBroker, validateBroker,
} from '../src/core/brokers'
import { runWalkForward } from '../src/core/walkforward'
import {
  ALLOC, VAULTS, emptyCopy, liveCopyReady, loadCopy, mirrorDesk, pauseFollow, portfolioOf,
  resetCopy, resumeFollow, saveCopy, seedOpen, settleHwm, startFollow, stopFollow,
} from '../src/core/copytrade'
import type { Book, DeskFill, Quote } from '../src/core/types'

let fails = 0
const check = (ok: boolean, msg: string) => { if (!ok) fails++; console.log(ok ? '  ✓' : '  ✗', msg) }

const bars = tape('major', 'BTC/USD', 80, 7)
const q = quoteOf('major', 'BTC/USD', bars)
check(ADAPTERS.forex.symbols.includes('EUR/USD') && ADAPTERS.major.symbols.includes('ETH/USD') && ADAPTERS.launchpad.kind === 'launchpad' && ADAPTERS.stock.symbols.includes('NVDA'), 'each market has a normalized adapter')
check(TOKEN.chainId === 4663 && TOKEN.officialCa === null && TOKEN.launchpad === 'PONS' && TOKEN.symbol === 'SENSE' && TOKEN.name === 'SOLSENSE' && TOKEN.badge.includes('SOLSENSE ($SENSE)'), 'the official coin is SOLSENSE ($SENSE), waits for a PONS launch, and carries no Solana CA')
check(q.ask > q.bid && q.spreadBps > 0, 'a quote carries a bid, an ask and a spread')
check(Number.isFinite(quoteOf('forex', 'EUR/USD', tape('forex', 'EUR/USD', 80, 2), { change60: undefined }).change60), 'an undefined extra does not wipe the computed 24h change')

console.log('guard')
const meme = quoteOf('launchpad', 'PONS/ETH', tape('launchpad', 'PONS/ETH', 40, 3), { safety: PASSING, liquidity: 180_000, ageMin: 400 })
check(guard(meme) === null, 'a checked launchpad coin passes')
check(guard({ ...meme, safety: undefined }) === 'safety not known', 'missing safety fails closed')
check(!!guard({ ...meme, safety: { ...PASSING, taxSell: 25 } }), 'a high hook or creator tax is refused')
check(guard(quoteOf('stock', 'NVDA', tape('stock', 'NVDA', 40, 4), { liquidity: 4_000_000, spreadBps: 6, session: 'newyork' })) === null, 'a liquid stock coin passes')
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
check(exitOf({ id: '1', symbol: 'PONS', market: 'launchpad', strategy: 'breakout', qty: 1, entry: 1, cost: 1, opened: 0, high: 1, poolThen: 100, taken: 0 }, 1, 60, 1) === 'pool drain', 'a 35% pool drain exits')
check(exitOf({ id: '2', symbol: 'EUR/USD', market: 'forex', strategy: 'reversion', qty: 1, entry: 1, cost: 1, opened: 0, high: 1, poolThen: 1e7, taken: 0, stopPct: 1, tp1: 1, tp2: 2, trailPct: 0.5, holdMs: 10 }, 1, 1e7, 20) === 'time', 'reversion uses its tight time stop')
check(planOf('breakout', q).tp2! > planOf('reversion', q).tp2!, 'trend following stages a wider second target than reversion')

console.log('allocator and learner')
let arm = freshArm()
for (let i = 0; i < 10; i++) arm = observe(arm, -1)
check(arm.paperOnly, 'a negative arm is demoted to paper only')
const w = weigh({ 'breakout|TRENDING': observe(freshArm(), 2) }, 'TRENDING', ['breakout', 'reversion', 'luck'], 3)
check(Math.abs(Object.values(w).reduce((a, b) => a + b, 0) - 1) < 1e-9, 'weights sum to one')
const w2 = weigh({ 'breakout|TRENDING': observe(freshArm(), 2) }, 'TRENDING', ['breakout', 'reversion', 'luck'], 3, w)
check(Math.abs(Object.values(w2).reduce((a, b) => a + b, 0) - 1) < 1e-9, 'smoothed weights still sum to one')
check(judge({ id: 'a', strategy: 'breakout', param: 'x', from: 1, to: 2, incumbent: 1, candidate: 2, luck: 0.2 }).verdict === 'promote', 'a candidate that beats both is promoted')
check(judge({ id: 'b', strategy: 'breakout', param: 'x', from: 1, to: 2, incumbent: 2, candidate: 1, luck: 0 }).verdict === 'reject', 'a weaker candidate is rejected')

console.log('proof and math')
check(!proofGate([1, 1], [0], [100, 101]).passed, 'a short record does not open live')
check(profitFactor([2, -1]) === 2 && expectancy([2, -1]) === 0.5 && sharpe([0.01, 0.02, -0.005]) !== 0 && kelly(0.55, 1.5) > 0 && sortino([0.01, -0.02, 0.03, -0.01]) !== 0, 'Sharpe, Sortino, profit factor, expectancy and Kelly are defined')

console.log('feeds')
check(coinbaseTicker({ price: '100', bid: '99.9', ask: '100.1', volume: '12' })?.price === 100, 'a Coinbase ticker parses')
check(coinbaseTicker({ price: '0' }) === null, 'a ticker without a price is refused')
check(coinbaseBars([[2, 1, 3, 2, 2.5, 9], [1, 1, 2, 1.5, 1.8, 4]]).map(b => b.t).join() === '1000,2000', 'Coinbase candles come out oldest first')
check(krakenTicker({ result: { XXBTZUSD: { a: ['101'], b: ['99'], c: ['100'], v: ['1', '8'] } } }, 'XXBTZUSD')?.ask === 101, 'a Kraken ticker parses')
check(Math.abs((coinbaseFx({ data: { rates: { EUR: '0.5', GBP: '0.8', JPY: '150' } } })['EUR/USD'] ?? 0) - 2) < 1e-9, 'Coinbase FX inverts USD rates into EUR/USD')
check(frankfurterFx({ rates: { EUR: 0.8, GBP: 0.75, JPY: 160 } })['USD/JPY'] === 160, 'Frankfurter JPY is already USD/JPY')
check(goldSpot({ price: 2300 }) === 2300, 'gold spot parses')
const pairs = dexPairs({ pairs: [{ chainId: 'robinhood', dexId: 'pons', labels: ['v2'], priceUsd: '0.02', pairCreatedAt: Date.now() - 3_600_000, baseToken: { address: '0xabc', symbol: 'PONS' }, liquidity: { usd: 200_000 }, volume: { h1: 50_000 }, txns: { m5: { buys: 12, sells: 4 }, h1: { buys: 40, sells: 20 } }, priceChange: { m5: 1.2, h1: 4 } }] }, 'robinhood')
check(pairs[0]?.buys5 === 12 && pairs[0].symbol === 'PONS' && pairs[0].launchpad === 'PONS', 'DexScreener Robinhood PONS pairs parse')
check(launchpadOf('flap') === 'Flap' && launchpadOf('uniswap', ['v3'], 'PONS', 'Pons') === 'PONS' && geckoPairs({ data: [{ attributes: { name: 'FLAP / WETH', base_token_price_usd: '0.01', reserve_in_usd: '90000', pool_created_at: '2026-12-01T00:00:00Z', volume_usd: { h24: '1000' }, transactions: { h1: { buys: 3, sells: 1 } }, price_change_percentage: { h24: '2' } }, relationships: { base_token: { data: { id: 'robinhood_0xdef' } }, dex: { data: { id: 'flap' } } } }] })[0]?.symbol === 'FLAP', 'GeckoTerminal Robinhood pools parse')
check(pairSafety(pairs[0]).taxSell === 0 && pairSafety({ ...pairs[0], buys: 0, sells: 0 }).taxSell === null, 'pair safety fails closed when nothing has traded')
check(jupiterSafety([{ audit: { mintAuthorityDisabled: true, freezeAuthorityDisabled: true, topHoldersPercentage: 12, devBalancePercentage: 1 } }])?.mint === 'nobody', 'Jupiter audit maps mint authority')
check(jupiterSafety([{ audit: {} }])?.mint === 'unknown', 'a missing mint flag fails closed as unknown')
check(factsSafety({ powers: { more: 'nobody', block: 'nobody' }, sale: { tried: 3, worked: 3 }, holders: { top1: 4, creator: 1 }, lp: { fixed: 100, how: 'launchpad' }, tax: { sell: 0 } })?.sellTried === 3, 'checkSol facts map onto desk safety')
const spiked = scenarioQuote(q, 'spread')
check(guard({ ...spiked, market: 'forex', session: 'london', liquidity: 8_000_000 }) === 'spread spike' || spiked.spreadBps >= 40, 'a spread-spike scenario widens the quote')
check((scenarioQuote({ ...meme, safety: PASSING }, 'rug').safety?.taxSell ?? 0) > 15, 'a rug scenario marks a drain tax')

console.log('strategies')
const rangeBars = Array.from({ length: 40 }, (_, i) => ({ t: Date.UTC(2026, 11, 1, 3) + i * 60_000, o: 1.08, h: 1.081, l: 1.079, c: 1.08 + Math.sin(i / 3) * 0.0004, v: 10 }))
check(propose('session', quoteOf('forex', 'EUR/USD', tape('forex', 'EUR/USD', 40, 4), { session: 'asia', liquidity: 8_000_000 }), 'RANGING', 1) === null, 'session breakout sits out Asia')
check(propose('reversion', quoteOf('major', 'BTC/USD', trendBars, { liquidity: 9_000_000 }), 'TRENDING', 1) === null, 'mean reversion sits out a trend')
check(propose('orderflow', { ...meme, change5: 18, change60: 8, buys5: 20, sells5: 4, buyers5: 12, volume: 80_000 }, 'TRENDING', 1) === null, 'orderflow never chases a vertical 5-minute spike')
check(propose('breakout', quoteOf('launchpad', 'PONS/ETH', trendBars, { safety: PASSING, liquidity: 180_000 }), 'TRENDING', 1) === null, 'trend following stays off launchpad coins')
check(propose('orderflow', { ...meme, change5: 18, change60: 8, buys5: 20, sells5: 4, buyers5: 12, volume: 80_000 }, 'TRENDING', 1) === null, 'orderflow never chases a vertical 5-minute spike on a launchpad coin')
check(propose('luck', q, 'RANGING', 1) === null || propose('luck', q, 'RANGING', 99)?.strategy === 'luck', 'Sense Luck stays a random control')
check(atr(trendBars) > 0 && bollinger(trendBars.map(b => b.c)).mid > 0 && donchian(trendBars).high >= donchian(trendBars).low, 'ATR, Bollinger and Donchian are defined')

console.log('walk-forward')
const wf = runWalkForward('all', 36, 0.6, 5)
check(wf.cut === 21 && Number.isFinite(wf.test.sharpe) && Number.isFinite(wf.test.sortino) && Number.isFinite(wf.test.luckDelta), 'walk-forward reports train and out-of-sample metrics')

console.log('desk')
const desk = openDesk()
step(desk, quotesFor('all', 1, false), 5)
check(desk.events.some(e => e.role === 'ingest') && desk.events.some(e => e.role === 'guard'), 'a step emits ingest and guard events')
step(desk, quotesFor('launchpad', 2, true), 6)
check(desk.events.some(e => e.role === 'guard' && e.status === 'blocked'), 'a shock is refused by the guard, not traded')
check(desk.equity.length >= 2 && desk.counts.ingest.pass > 0, 'the desk keeps an equity curve and pass counters')
check(desk.startCash === 10_000, 'the paper book records its starting capital')
const held = openDesk()
const replayHist = new Map()
for (let i = 0; i < 6; i++) step(held, nextReplay(replayHist, 'all', i, false), 40 + i)
check(held.book.positions.length > 0, 'a continuous replay keeps paper positions open')
const dropped = nextReplay(replayHist, 'launchpad', 7, false).map(q => {
  const bars = q.bars.map((b, i) => i === q.bars.length - 1 ? { ...b, c: b.c * 0.88, l: b.c * 0.88 } : b)
  return { ...q, bars, price: bars[bars.length - 1].c, bid: bars[bars.length - 1].c * 0.999, ask: bars[bars.length - 1].c * 1.001, change5: -12 }
})
step(held, dropped, 48)
check(held.book.closed.length > 0 && !!held.book.closed[0].reason && held.book.closed[0].entry > 0 && held.book.closed[0].exit > 0, 'a closed paper trade keeps entry, exit and the exit reason')
check(quotesFor('forex', 1, false).length === 4 && quotesFor('major', 1, false).some(x => x.symbol === 'ETH/USD') && quotesFor('stock', 1, false).some(x => x.symbol === 'NVDA') && quotesFor('launchpad', 1, false).some(x => x.symbol === 'PONS/ETH'), 'replay covers forex, majors, stock coins and PONS launchpads')
check(held.fills.some(f => f.side === 'buy') && held.fills.some(f => f.side === 'sell' && f.share > 0), 'the desk records the paper fills copy vaults mirror')

console.log('copy vaults')
check(VAULTS.length === 3 && VAULTS[0].feeRate === 0.10 && VAULTS[1].risk === 1 && VAULTS[2].markets.join() === 'launchpad' && VAULTS[0].markets.includes('stock'), 'three vaults carry their markets, risk and fee')
check(ALLOC.default === 5_000 && ALLOC.min === 500 && ALLOC.max === 100_000, 'paper allocation stays inside $500 to $100,000')

const fill = (over: Partial<DeskFill> & Pick<DeskFill, 'id' | 'market' | 'symbol' | 'side'>): DeskFill => ({
  at: 1, strategy: 'breakout', price: 100, qty: 1, notional: 200, fee: 0.2, slipBps: 2, action: over.side === 'buy' ? 'open' : 'close', share: 1, pnl: 0, ...over,
})
const quote = (market: DeskFill['market'], symbol: string, price: number): Quote => ({
  ...quoteOf(market, symbol, tape(market, symbol, 40, 9)), price, bid: price * 0.999, ask: price * 1.001,
})

let copy = emptyCopy()
copy = startFollow(copy, 'conservative', 5_000, 8)
copy = startFollow(copy, 'balanced', 10_000, 12)
copy = startFollow(copy, 'pons', 5_000, 15)
const qFx = quote('forex', 'EUR/USD', 1.08)
const qMaj = quote('major', 'BTC/USD', 64_000)
const qMeme = quote('launchpad', 'PONS/ETH', 0.02)
const opened = [
  fill({ id: 'f1', market: 'forex', symbol: 'EUR/USD', side: 'buy', notional: 400, price: 1.08 }),
  fill({ id: 'f2', market: 'major', symbol: 'BTC/USD', side: 'buy', notional: 400, price: 64_000 }),
  fill({ id: 'f3', market: 'launchpad', symbol: 'PONS/ETH', side: 'buy', notional: 400, price: 0.02 }),
]
copy = mirrorDesk(copy, opened, [qFx, qMaj, qMeme], 1)
const cons = copy.accounts.find(a => a.vault === 'conservative')!
const bal = copy.accounts.find(a => a.vault === 'balanced')!
const sol = copy.accounts.find(a => a.vault === 'pons')!
check(cons.positions.map(p => p.symbol).sort().join() === 'BTC/USD,EUR/USD', 'conservative copies forex and majors only')
check(bal.positions.length === 3, 'balanced copies every market')
check(sol.positions.map(p => p.symbol).join() === 'PONS/ETH', 'PONS high-beta copies launchpad coins only')
check(cons.fills[0].notional < bal.fills.find(f => f.symbol === 'EUR/USD')!.notional, 'conservative size is scaled below the balanced vault')
check(sol.fills[0].fee > 0 && sol.fills[0].slipBps > 0, 'a mirrored fill keeps fee and slippage')
const seeded = seedOpen(startFollow(emptyCopy(), 'pons', 5_000, 15, ['old']), 'pons', [{ symbol: 'PONS/ETH', market: 'launchpad', strategy: 'orderflow', cost: 400 }], [qMeme], 2)
check(seeded.accounts[0].positions.some(p => p.symbol === 'PONS/ETH') && seeded.mirrored.length === 1, 'starting a vault copies the desk positions already open')

const feeAcct = startFollow(emptyCopy(), 'balanced', 5_000, 12).accounts[0]
feeAcct.grossEquity = 5_500
feeAcct.realizedThisStep = true
const first = settleHwm(feeAcct, 1, 1)!
check(first.platformFee === 75 && first.previousHWM === 5_000 && first.newHWM === 5_500 && first.userNetGain === 425, 'a new high charges 15% of the gain above the high-water mark')
feeAcct.grossEquity = 5_200
feeAcct.realizedThisStep = true
check(settleHwm(feeAcct, 2, 2) === null && feeAcct.highWaterMark === 5_500 && feeAcct.totalFeesPaid === 75, 'a drawdown charges nothing and leaves the high-water mark')
feeAcct.grossEquity = 5_500
feeAcct.realizedThisStep = true
check(settleHwm(feeAcct, 3, 3) === null && feeAcct.totalFeesPaid === 75, 'recovering to the prior high-water mark is not charged again')
feeAcct.grossEquity = 5_800
feeAcct.realizedThisStep = true
const second = settleHwm(feeAcct, 4, 4)!
check(second.platformFee === 45 && second.grossGain === 300 && feeAcct.totalFeesPaid === 120, 'only the profit above the old high-water mark is charged')
feeAcct.grossEquity = 6_000
feeAcct.realizedThisStep = false
check(settleHwm(feeAcct, 5, 5) === null && feeAcct.newHighProfit === 200, 'an unrealized high is shown and not crystallized')

let capped = startFollow(emptyCopy(), 'conservative', 5_000, 8)
capped = mirrorDesk(capped, [fill({ id: 'b1', market: 'major', symbol: 'BTC/USD', side: 'buy', notional: 20_000, price: 64_000 })], [quote('major', 'BTC/USD', 64_000)], 1)
const crashed = quote('major', 'BTC/USD', 64_000 * 0.7)
capped = mirrorDesk(capped, [], [crashed], 2)
const capAcct = capped.accounts[0]
check(capAcct.status === 'paused' && !!capAcct.pauseReason?.includes('cap'), 'a follower pauses when drawdown breaches their cap')
capped = resumeFollow(capped, 'conservative')
check(capped.accounts[0].status === 'following' && capped.accounts[0].pauseReason === null, 'resume clears the pause and resets the peak')
capped = pauseFollow(capped, 'conservative', 'Paused by hand.')
check(capped.accounts[0].status === 'paused', 'pause stops new copies')
capped = stopFollow(capped, 'conservative')
check(capped.accounts[0].status === 'stopped', 'stop ends the follow')

const mem = new Map<string, string>()
const bag = { getItem: (k: string) => mem.get(k) ?? null, setItem: (k: string, v: string) => { mem.set(k, v) }, removeItem: (k: string) => { mem.delete(k) } }
saveCopy(copy, bag)
check(loadCopy(bag).accounts.length === 3 && loadCopy(bag).mirrored.length > 0, 'followed vaults and mirrored fills survive a reload')
check(resetCopy().accounts.length === 0 && portfolioOf(copy).capital === 20_000, 'reset clears the paper copy account')

check(!liveCopyReady([1, 1], [0], [100, 101]), 'live copy stays locked until the proof gate passes')
check(!proofGate(Array(300).fill(1), Array(300).fill(2), Array(301).fill(10_000)).passed, 'a record that loses to Sense Luck still keeps live locked')

console.log('200-bar replay')
check(ema([1, 2, 3, 4, 5], 3) > 0, 'EMA is defined')
for (const [market, symbol] of [['forex', 'EUR/USD'], ['major', 'BTC/USD']] as const) {
  const replay = runAgentReplay(market, symbol)
  check(replay.bars.length === 200, `${symbol} replay has 200 candles`)
  check(replay.indicators.emaFast.length > 0 && replay.indicators.vwap.length === 200 && replay.indicators.bbUpper.length > 0 && replay.indicators.sessionHigh.length > 0, `${symbol} replay computes EMA, VWAP, Bollinger and session levels`)
  check(replay.trades.length > 0 && replay.trades.every(t => t.steps.length === 7), `${symbol} replay marks fills and keeps seven steps`)
  check(!!replay.levels && replay.levels.entry > 0 && replay.levels.stop < replay.levels.entry && replay.levels.takeProfit > replay.levels.entry, `${symbol} replay keeps entry, stop and take-profit levels`)
  check(replay.trades[0].steps.map(s => s.title).join('|') === 'Ingest|Safety Guard|Regime|Strategy & Indicators|Risk|Execution|Allocator', `${symbol} steps follow the seven agents`)
  check(Number.isFinite(replay.summary.factor) && Number.isFinite(replay.summary.vsLuck) && Number.isFinite(replay.summary.drawdown), `${symbol} summary reports factor, drawdown and Sense Luck`)
}

console.log('brokers')
check(BROKER_DEFS[0]?.kind === 'robinhood' && BROKER_DEFS.some(b => b.kind === 'exness' && b.featured) && BROKER_DEFS.some(b => b.kind === 'icmarkets') && BROKER_DEFS.some(b => b.kind === 'pepperstone') && BROKER_DEFS.some(b => b.kind === 'xm') && BROKER_DEFS.some(b => b.kind === 'deriv') && BROKER_DEFS.some(b => b.kind === 'fxcm') && BROKER_DEFS.some(b => b.kind === 'binance') && BROKER_DEFS.some(b => b.kind === 'mt5') && !BROKER_DEFS.some(b => (b.kind as string) === 'solana'), 'Robinhood Chain leads the broker list, and the Solana wallet preset is gone')
check(serverChoices('exness', 'mt5', 'demo').includes('Exness-MT5Trial') && serverChoices('exness', 'mt5', 'live').includes('Exness-MT5Real'), 'Exness practice and live MT5 servers are preset')
const secret = 'practice-token-SECRET'
const bad = validateBroker({ kind: 'exness', env: 'demo', platform: 'mt5', server: 'Exness-MT5Trial', accountId: '12', secret: 'short' })
check(!bad.ok, 'a short broker secret is refused')
const draft = { kind: 'exness' as const, env: 'demo' as const, platform: 'mt5' as const, server: 'Exness-MT5Trial', accountId: '12345678', secret }
const ping = testBroker(draft)
check(ping.ok && ping.mode === 'simulated' && ping.why.includes('Simulated handshake') && ping.why.includes('did not contact'), 'a broker test is labeled simulated when no key vault is configured')
const saved = saveConnection(emptyBrokers(), draft, ping)
check(!!saved.connection && saved.connection.env === 'demo' && saved.connection.liveRouting === false && saved.connection.server === 'Exness-MT5Trial', 'a new Exness connection defaults to practice and keeps live routing off')
check(!leaksSecret(saved.state, secret) && !JSON.stringify(saved.state).includes(secret), 'the saved broker state does not contain the raw secret')
const bag2 = new Map<string, string>()
const mem2 = { getItem: (k: string) => bag2.get(k) ?? null, setItem: (k: string, v: string) => { bag2.set(k, v) }, removeItem: (k: string) => { bag2.delete(k) } }
saveBrokers(saved.state, mem2)
check(!JSON.stringify(loadBrokers(mem2)).includes(secret) && loadBrokers(mem2).connections[0]?.accountHint.includes('••••'), 'reloaded broker state keeps only a masked account label')
const liveConn = { ...saved.connection!, env: 'live' as const, liveRouting: true }
check(!routeDecision(liveConn, 'live', false).ok && routeDecision(liveConn, 'live', false).why.includes('proof gate'), 'live broker routing stays locked until the proof gate passes')
check(routeDecision(saved.connection!, 'demo', false).ok, 'demo routing can be used for testing before proof passes')
const locked = setRouting(saved.state, saved.connection!.id, { liveRouting: true }, false)
check(locked.connections[0].liveRouting === false, 'asking for live routing without proof leaves it off')
check(!proofPassed([1], [0], [100, 101]), 'a short desk record does not open live broker routing')
check(!validateBroker({ kind: 'robinhood', env: 'demo', accountId: 'not-a-wallet', secret: '' }).ok, 'a bad Robinhood Chain address is refused')
check(validateBroker({ kind: 'robinhood', env: 'demo', accountId: '', secret: 'private-key-should-not-be-here' }).ok === false, 'a Robinhood Chain connection refuses a private key')
check(validateBroker({ kind: 'robinhood', env: 'demo', accountId: '0x' + 'ab'.repeat(20), secret: '' }).ok, 'a Robinhood Chain wallet address is accepted')

console.log(fails ? `\n${fails} failed` : '\nAll passed')
process.exit(fails ? 1 : 0)
