// SOLSENSE's own logic, offline: reading market data, choosing and ordering coins, the heat map and number formats.
//   bun scripts/test-soldex.ts
import { bestPairs, heat, httpsUrl, isAddress, listable, SOL_MINT, toCandles, toDetail, toRow, toTrades, type Row } from '../convex/lib/market'
import { age, compact, percent, price, usd } from '../src/soldex/lib/format'
import { agrees, liveCandles, mergeTrades, poolOf, toDollars, type Swap } from '../src/soldex/lib/live'
import { NO_FILTERS, screen, viewSort } from '../src/soldex/lib/screen'
import { treemap } from '../src/soldex/lib/treemap'

let fails = 0
const check = (ok: boolean, msg: string) => { if (!ok) fails++; console.log(ok ? '  ✓' : '  ✗', msg) }
const same = (got: unknown, want: unknown, msg: string) => {
  const ok = JSON.stringify(got) === JSON.stringify(want)
  check(ok, ok ? msg : `${msg} (got ${JSON.stringify(got)}, want ${JSON.stringify(want)})`)
}

const MINT = 'F1GWmp725bKSEuMkc2sqiMyrzR3WqdbsGsmYoR1mpump'
const POOL = '9wvufh1ZEwi4ejtKUTuoFkBuWCnJd75Qv1XZenv8sHmj'
// As DexScreener answered on 2026-12-24, shortened.
const pair = (over: Record<string, unknown> = {}) => ({
  chainId: 'solana', dexId: 'pumpswap', pairAddress: POOL,
  baseToken: { address: MINT, name: 'Qavvi', symbol: 'Qavvi' }, quoteToken: { address: SOL_MINT, symbol: 'SOL' },
  priceUsd: '0.0004311', txns: { m5: { buys: 8, sells: 10 }, h1: { buys: 211, sells: 183 }, h24: { buys: 16866, sells: 14465 } },
  volume: { h24: 1650136.92, h1: 12808.57, m5: 334.76 }, priceChange: { m5: 1.15, h24: 297 },
  liquidity: { usd: 49319.84 }, fdv: 430613, pairCreatedAt: 1797961801000,
  info: {
    imageUrl: 'https://cdn.dexscreener.com/cms/images/x?width=800&height=800',
    websites: [{ url: 'javascript:alert(1)', label: 'Website' }, { url: 'https://qavvi.xyz/', label: 'Website' }],
    socials: [{ url: 'https://x.com/Qavvixyz', type: 'twitter' }],
  },
  ...over,
})

console.log('market data')
const d = toDetail(pair())!
check(d.mint === MINT && d.price === 0.0004311 && d.marketCap === 430613, 'a pair is read; market cap falls back to FDV')
same(d.volume, { m5: 334.76, h1: 12808.57, h6: 0, h24: 1650136.92 }, 'a missing period is 0, not an error')
same(d.links, [{ label: 'Website', url: 'https://qavvi.xyz/' }, { label: 'X', url: 'https://x.com/Qavvixyz' }], 'a javascript: link is dropped')
check(!!d.icon?.includes('width=64'), 'icons are asked for at 64px')
check(toDetail(pair({ chainId: 'base' })) === null && toDetail(pair({ priceUsd: null })) === null && toDetail(null) === null, 'other chains, no price and junk are refused')
check(httpsUrl('http://a.com') === undefined && httpsUrl('nope') === undefined, 'only https links')
check(isAddress(MINT) && !isAddress('0xabc') && !isAddress(MINT.slice(0, 30) + '/x?y=1'), 'addresses are checked')
check(bestPairs([pair({ liquidity: { usd: 5 } }), pair({ dexId: 'raydium' })])[0].dex === 'raydium', 'a coin’s deepest pool is the one shown')
check(bestPairs([pair()], new Map([[MINT, 500]]))[0].boosts === 500, 'boosts are carried as a label')
const row = toRow(d)
check(!('links' in row) && !('header' in row), 'the board carries no page-only fields')
check(heat(row) === heat({ ...row, boosts: 9999 }), 'paid boosts don’t change the ranking')
check(listable(row) && !listable({ ...row, liquidity: 10 }) && !listable({ ...row, mint: SOL_MINT }), 'thin pools and SOL itself aren’t listed')
const candles = { data: { attributes: { ohlcv_list: [[200, 1, 2, 1, 2, 5], [100, 1, 1, 1, 1, 5], [200, 1, 2, 1, 2, 5]] } } }
same(toCandles(candles).map(c => c.time), [100, 200], 'candles: oldest first, no repeats')
const trade = (from: string, to: string) => ({
  id: from,
  attributes: {
    block_timestamp: '2026-12-24T04:44:36Z', tx_hash: 'abc', tx_from_address: 'w', from_token_address: from, to_token_address: to,
    from_token_amount: '39', to_token_amount: '7', price_from_in_usd: '3', price_to_in_usd: '4', volume_in_usd: '12',
  },
})
same(toTrades({ data: [trade(MINT, SOL_MINT), trade(SOL_MINT, MINT), trade('x', 'y')] }, MINT).map(t => [t.side, t.amount, t.price]), [['sell', 39, 3], ['buy', 7, 4]], 'buys and sells are read from the coin’s side')

console.log('screener')
const now = 1_800_000_000_000
const make = (mint: string, over: Partial<Row>): Row => ({ ...row, mint, createdAt: now - 3_600_000, ...over })
const rows = [make('a', { liquidity: 5_000, createdAt: 0 }), make('b', { liquidity: 90_000, createdAt: now - 60_000 }), make('c', { liquidity: 20_000 })]
same(screen(rows, { key: 'liquidity', dir: 'desc' }, 'h24', NO_FILTERS, now).map(r => r.mint), ['b', 'c', 'a'], 'sorts by a column')
same(screen(rows, { key: 'age', dir: 'asc' }, 'h24', NO_FILTERS, now).map(r => r.mint), ['b', 'c', 'a'], 'an unknown age is last in New pairs')
same(screen(rows, { key: 'age', dir: 'asc' }, 'h24', { ...NO_FILTERS, liquidity: 10_000, maxAgeHours: 0.5 }, now).map(r => r.mint), ['b'], 'filters apply together')
same(viewSort('gainers', 'h1'), { key: 'h1', dir: 'desc' }, 'Gainers follows the period')

console.log('heat map')
const tiles = treemap([6, 6, 4, 3, 2, 2, 1], n => n, 600, 400)
check(Math.abs(tiles.reduce((s, t) => s + t.w * t.h, 0) - 240_000) < 1, 'tiles fill the map')
check(tiles.every(t => t.x >= -0.01 && t.y >= -0.01 && t.x + t.w <= 600.01 && t.y + t.h <= 400.01), 'and stay inside it')
check(Math.abs(tiles[0].w * tiles[0].h - 60_000) < 1, 'area follows the weight')
same([treemap([], () => 1, 10, 10).length, treemap([1], () => 0, 10, 10).length, treemap([1], () => 1, 0, 0).length], [0, 0, 0], 'nothing to draw is no tiles')

console.log('numbers')
same([price(91234.4), price(12.34), price(0.0431), price(0.0004311), price(0.000004311), price(0)], ['$91,234', '$12.34', '$0.0431', '$0.0004311', '$0.0₅4311', '–'], 'prices')
same([price(0.00099999), price(0.001), price(0.0000100001)], ['$0.00100', '$0.00100', '$0.0₄100'], 'prices that round across a zero')
same([compact(999_960), compact(1_650_136), compact(12_808), compact(999), compact(0)], ['1.00M', '1.65M', '12.8K', '999', '0'], 'compact numbers')
same([percent(297), percent(-3.187), percent(0), percent(1_880), percent(5_160_000)], ['+297%', '−3.19%', '0.00%', '+1,880%', '>99,999%'], 'percentages')
same([usd(0), age(0), age(now - 90_000, now), age(now - 86_400_000 * 3, now)], ['–', '–', '1m', '3d'], 'unknowns and ages')

console.log('live trades from Solana')
{
  const at = Date.parse('2026-12-24T12:00:30Z')
  const s = (i: number, price: number, over: Partial<Swap> = {}): Swap => ({ id: 's' + i, txHash: 's' + i, time: at - i * 1000, kind: 'buy', tokenAmount: 10, quoteAmount: price * 10, price, maker: 'w' + i, ...over })
  const calm = Array.from({ length: 11 }, (_, i) => s(i, 0.01 + i * 0.0001))
  const usdTrades = toDollars([...calm].reverse(), 60)
  same([usdTrades.length, usdTrades[0].id, usdTrades[0].usd.toFixed(2), usdTrades[0].price.toFixed(2)], [11, 's0', '6.00', '0.60'], 'swaps in SOL become dollar trades, newest first')
  same(toDollars(calm.map((x, i) => (i === 5 ? { ...x, price: 0.06 } : x)), 60).map(t => t.id).includes('s5'), false, 'one trade at six times the price around it is left out')
  same(toDollars(calm.map((x, i) => (i < 5 ? { ...x, price: 0.03 } : x)), 60).length, 11, 'a real jump, which the next trades follow, stays')
  same(toDollars(calm, 0), [], 'without a SOL price there are no dollar trades')
  check(agrees(usdTrades, 0.62) && !agrees(usdTrades, 0.1) && !agrees([], 1), 'a pool whose price is far from the coin’s isn’t used')
  same([poolOf({ pair: POOL, mint: MINT, quote: 'SOL' })?.quoteMint, poolOf({ pair: POOL, mint: MINT, quote: 'ZEC' }), poolOf({ pair: '', mint: MINT, quote: 'SOL' })], [SOL_MINT, null, null], 'only pools priced in SOL or USDC are read')
  const older = [{ ...usdTrades[3], id: 'gecko' }, { ...usdTrades[3], id: 'old', tx: 'old', at: at - 90_000 }]
  same(mergeTrades(usdTrades, older).map(t => t.id).slice(-2), ['s10', 'old'], 'a trade both sources have shows once, with older ones underneath')

  const minute = Math.floor(at / 60_000) * 60
  const history = [{ time: minute - 60, open: 0.5, high: 0.55, low: 0.5, close: 0.55, volume: 100 }]
  const t = (sec: number, price: number) => ({ ...usdTrades[0], id: 't' + sec, tx: 't' + sec, at: (minute + sec) * 1000, price, usd: 5 })
  same(liveCandles(history, [t(20, 0.7), t(5, 0.6), t(-10, 0.58), t(-90, 9)], '1m'), [
    { time: minute - 60, open: 0.5, high: 0.58, low: 0.5, close: 0.58, volume: 100 },
    { time: minute, open: 0.58, high: 0.7, low: 0.58, close: 0.7, volume: 10 },
  ], 'the last candle moves, a new one opens where it closed, and trades from before it change nothing')
  same(liveCandles([], [t(5, 0.6), t(61, 0.4)], '1m').map(c => [c.time - minute, c.open, c.close, c.volume]), [[0, 0.6, 0.6, 5], [60, 0.6, 0.4, 5]], 'without history the trades make the chart')
  check(history[0].close === 0.55, 'and the loaded history isn’t changed')
}

console.log(fails ? `\n${fails} failed` : '\nall passed')
process.exit(fails ? 1 : 0)
