// The terminal: its pairs, what the seven say about one, when forex is open, and the price address. Run: bun scripts/test-soldex-terminal.ts
import answer from '../netlify/soldex-edge/desk-fx'
import { lineOf, read, runDays, TRADED, WARMUP } from '../src/core/daily'
import { brief, digitsOf, forexOpen, gaugesOf, joined, PAIRS, pairOf, practiceGroupOf, signalsOf, type Pair } from '../src/core/terminal'
import type { Bar } from '../src/core/types'
import { EXTRA } from '../src/core/wide'
import { yahooBars } from '../src/core/feeds'
import { loadBars, loadBoard } from '../src/soldex/lib/terminal'

let bad = 0
const check = (ok: boolean, what: string, saw?: unknown) => { console.log(ok ? '  ok ' : 'FAIL ', what, ok || saw === undefined ? '' : JSON.stringify(saw)); if (!ok) bad++ }
const DAY = 86_400_000, T = Date.UTC(2026, 0, 1)
const bars = (f: (i: number) => number, n = 260): Bar[] => Array.from({ length: n }, (_, i) => { const c = f(i), o = f(Math.max(0, i - 1)); return { t: T + i * DAY, o, h: Math.max(o, c) * 1.001, l: Math.min(o, c) * 0.999, c, v: 0 } })
const x = { price: '1.1', open: true, trades: { finished: 0, won: 0 }, next: 'soon' }

console.log('Pairs')
const count = (g: string) => PAIRS.filter(p => p.group === g).length
check(count('forex') === 16 && count('metal') === 2 && count('crypto') === 12 && PAIRS[0].symbol === 'EUR/USD' && new Set(PAIRS.map(p => p.symbol)).size === 30, '16 forex, 2 metals and 12 crypto pairs, forex first', PAIRS.map(p => p.symbol))
check(PAIRS.every(p => TRADED.some(t => t.symbol === p.symbol && t.market === p.market) || EXTRA.some(e => e.symbol === p.symbol && e.rules === p.rules)), 'only pairs the agents really trade, by the rules they really use')
check(!PAIRS.some(p => ['NVDA', 'US500', 'USOIL'].includes(p.symbol)), 'no stocks, indexes or oil')
check(practiceGroupOf('EUR/USD') === 'currency' && practiceGroupOf('XAU/USD') === 'silver' && practiceGroupOf('AUD/USD') === 'currency' && practiceGroupOf('SOL/USD') === 'coin' && practiceGroupOf('BTC/USD') === null && practiceGroupOf('NVDA') === null, 'each pair’s trades go to the right practice group')
check(digitsOf('EUR/USD', 1.08) === 5 && digitsOf('USD/JPY', 157) === 3 && digitsOf('USD/MXN', 17.9) === 4 && digitsOf('XAU/USD', 3646) === 2 && digitsOf('DOGE/USD', 0.1) === 5, 'prices have a trader’s digits')

console.log('What the seven say')
const gold = pairOf('XAU/USD')!, eur = pairOf('EUR/USD')!, btc = pairOf('BTC/USD')!
const all: [string, Pair, Bar[]][] = [['up', gold, bars(i => 100 + i * 0.2)], ['down', gold, bars(i => 200 - i * 0.2)], ['eur flat', eur, bars(i => 1.1 + i * 0.0002)], ['eur drop', eur, bars(i => 1.1 + i * 0.001 - Math.max(0, i - 255) * 0.02)], ['btc', btc, bars(i => 40_000 + i * 20)]]
for (const [name, p, b] of all) {
  const r = brief(p, b, x), buys = p.rules.some(rule => read(rule, b).buy)
  check(r.said.length === 7 && r.said.every(s => s.text.length > 3) && (r.tone === 'buy') === buys && (buys || r.by === 3 && r.said[3].state === 'no'), `${name}: seven answers, and they agree with the rule (${buys ? 'buy' : 'no trade'})`, r)
}
check(all.some(([, p, b]) => brief(p, b, x).tone === 'buy') && all.some(([, p, b]) => brief(p, b, x).tone === 'wait'), 'both answers were tried')
const short = brief(gold, bars(i => 100 + i, WARMUP - 1), x)
check(short.by === 1 && short.said[1].state === 'no' && short.said.slice(2, 6).every(s => s.text === 'Not asked.'), 'without enough history, the guard stops it')
const held = brief(gold, all[0][2], { ...x, held: { why: 'x', made: -0.4, strategy: 'breakout' }, trades: { finished: 3, won: 1 } }), line = lineOf({ strategy: 'breakout', market: 'forex' }, all[0][2])
check(held.tone === 'hold' && held.said[3].text.includes(line.price.toFixed(2)) && /down 0\.40%/.test(held.verdict) && held.said[6].text === '1 of the last 3 trades here won.', 'a trade it holds: what it waits for, and how it’s doing', held)
check(/closed at/.test(brief(eur, all[2][2], { ...x, open: false, opens: 'It opens again Monday.' }).said[0].text), 'a shut market is said to be shut')
check(!/\bdays?\b|day average/.test(brief(btc, bars(i => 40_000 - i * 20), x).said[3].text), 'the 15-minute agents don’t talk in days', brief(btc, bars(i => 40_000 - i * 20), x).said[3].text)

console.log('Signals')
// Each pair's signals against the agents' own engine, day for day, on made-up wandering prices.
let seed = 7; const chance = () => (seed = (seed * 16807) % 2147483647) / 2147483647
let same = 0, total = 0, wrong = ''
for (const p of [eur, btc, pairOf('SOL/USD')!, pairOf('GBP/JPY')!, pairOf('XAG/USD')!]) for (let k = 0; k < 6; k++) {
  let v = 100; const walk = Array.from({ length: 700 }, () => (v *= 1 + (chance() - 0.485) * 0.03)), b = bars(i => walk[i], 700)
  const mine = signalsOf(p, b).map(s => s.side + s.at).join(), theirs = runDays([{ market: p.market, symbol: p.symbol, bars: b, rules: p.rules }], b[0].t).fills.map(f => f.side + f.at).join()
  total++; if (mine === theirs && mine) same++; else wrong ||= p.symbol + ' ' + mine.slice(0, 80) + ' / ' + theirs.slice(0, 80)
}
check(same === total, `${total} histories: the same buys and sales, on the same days, as the agents’ engine`, wrong)
for (const [name, p, b] of all) { const g = gaugesOf(p, b); check(g.length === p.rules.length && g.every((x, i) => x.buy === read(p.rules[i], b).buy && x.buy === x.checks.every(c => c.ok)), `${name}: the ticks add up to the signal`, g) }
check(gaugesOf(eur, []).length === 0 && signalsOf(eur, []).length === 0 && !/\bdays?\b/.test(JSON.stringify(gaugesOf(btc, all[4][2])).replace(/"a30|ordinary/g, '')), 'nothing without history, and no days for the 15-minute agents', gaugesOf(btc, all[4][2]))

console.log('Opening times')
const ny = (iso: string) => forexOpen(Date.parse(iso))
check(!ny('2026-12-26T15:00:00Z').open && !ny('2026-12-27T21:59:00Z').open && ny('2026-12-27T22:00:00Z').open && ny('2026-12-30T04:00:00Z').open && ny('2027-01-01T21:59:00Z').open && !ny('2027-01-01T22:00:00Z').open, 'winter: Sunday 22:00 to Friday 22:00 UTC')
check(ny('2026-07-05T21:00:00Z').open && !ny('2026-07-05T20:59:00Z').open && !ny('2026-07-03T21:00:00Z').open, 'summer: an hour earlier')
check(ny('2026-12-26T15:00:00Z').next === Date.parse('2026-12-27T22:00:00Z') && ny('2026-12-25T22:30:00Z').next === Date.parse('2026-12-27T22:00:00Z'), 'and when it opens again')

console.log('Candles')
const j = joined([[0, 1, 5, 1, 2], [3_600_000, 2, 9, 2, 3], [4 * 3_600_000, 3, 4, 3, 4], [4 * 3_600_000 + 7_000, 4, 4, 1, 1]].map(([t, o, h, l, c]) => ({ t, o, h, l, c, v: 1 })), 4 * 3_600_000)
check(j.length === 2 && j[0].h === 9 && j[0].c === 3 && j[1].l === 1 && j[1].c === 1 && j[1].t === 4 * 3_600_000, 'hours join into fours, and the two Yahoo sends for the newest become one', j)

console.log('The price address')
const real = globalThis.fetch, asked: string[] = []
let down = false
globalThis.fetch = (async (u: string) => {
  asked.push(String(u))
  if (down) return new Response('busy', { status: 429 })
  const names = decodeURIComponent(new URL(u).searchParams.get('symbols') ?? '').split(',').filter(Boolean)
  return new Response(JSON.stringify(names.length ? Object.fromEntries(names.filter(n => n !== 'NZDUSD=X').map(n => [n, { timestamp: [1, 1_798_000_000], close: [1, null, 1.02], ...(n === 'GC=F' ? { fulldayPrice: 3646.7, fulldayChangePercent: 0.7 } : {}) }])) : { chart: {} }))
}) as unknown as typeof fetch
const at = (q: string) => answer(new Request('https://x.test/desk/fx?' + q))
const board = await (await at('board=1')).json() as Record<string, number[]>
check(Object.keys(board).length === 29 && !('NZDUSD' in board) && board.XAUUSD[0] === 3646.7 && Math.abs(board.EURUSD[1] - 2) < 1e-9 && board.EURUSD[2] === 1_798_000_000_000, 'every pair that answered, and none made up for the one that didn’t', board)
check(PAIRS.every(p => p.symbol === 'NZD/USD' || board[p.symbol.replace('/', '')]), 'every pair on the terminal has a price')
check((await at('pair=EURUSD;x')).status === 400 && (await at('pair=TSLAX')).status === 400 && (await at('pair=EURUSD&frame=toString')).status === 400 && asked.length === 2, 'anything else is refused before Yahoo is asked')
await at('pair=XAUUSD&frame=15m'); await at('pair=btcusd&days=1'); await at('pair=XAUUSD&frame=5m')
check(/GC%3DF\?interval=15m/.test(asked[2]) && /BTC-USD\?interval=1d&range=2y/.test(asked[3]) && /GC%3DF\?interval=5m&range=5d/.test(asked[4]), 'the right market and candle', asked.slice(2))
globalThis.fetch = (async () => new Response(JSON.stringify({ EURUSD: [1.1, 0, 5], GBPUSD: [0, 0, 5], FAKE: [1, 1, 1], USDJPY: 'x', XAUUSD: [1, null, 2] }), { headers: { 'x-desk': 'board' } })) as unknown as typeof fetch
check(Object.keys(await loadBoard()).join() === 'EUR/USD', 'the page takes only whole, known prices')
// What went wrong on the first evening: a shared cache answered every question with the first one's answer.
globalThis.fetch = (async () => new Response(JSON.stringify({ EURUSD: [1.1, 0, 5] }), { headers: { 'x-desk': 'EURUSD days' } })) as unknown as typeof fetch
check(await loadBoard().then(() => false, () => true) && await loadBars('GBP/USD', '1d').then(() => false, () => true) && await loadBars('EUR/USD', '1h').then(() => false, () => true), 'an answer to another question is refused')
const chart = (symbol: string) => ({ chart: { result: [{ meta: { symbol, regularMarketPrice: 1.1 }, timestamp: [1], indicators: { quote: [{ close: [1.1], open: [1.1], high: [1.1], low: [1.1] }] } }] } })
check(yahooBars(chart('GBPUSD=X'), 'EURUSD=X') === null && yahooBars({ EURUSD: [1, 2, 3] }, 'EURUSD=X') === null && yahooBars(chart('EURUSD=X'), 'EURUSD=X')?.price === 1.1, 'and the agents refuse prices of another market')
const kept = await (async () => { globalThis.fetch = (async () => new Response(JSON.stringify(chart('EURUSD=X')))) as unknown as typeof fetch; return at('pair=EURUSD&days=1') })()
check(!kept.headers.get('netlify-cdn-cache-control') && /private/.test(kept.headers.get('cache-control')!) && kept.headers.get('x-desk') === 'EURUSD days' && !('cache' in (await import('../netlify/soldex-edge/desk-fx')).config), 'nothing shared keeps the answers')
globalThis.fetch = (async () => new Response('busy', { status: 429 })) as unknown as typeof fetch
const no = await at('board=1'); check(no.status === 502 && no.headers.get('cache-control') === 'no-store', 'and says so when Yahoo doesn’t answer')
globalThis.fetch = real
console.log(bad ? bad + ' failed' : 'All passed')
process.exit(bad ? 1 : 0)
