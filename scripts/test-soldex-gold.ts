// Gold by the hour: the engine, and the MT5 robot's own copy of it. The robot's gold code is read out of SOLSENSE.mq5, run here
// against a pretend broker, and has to make the engine's trades. Run: bun scripts/test-soldex-gold.ts
import { readFileSync } from 'node:fs'
import { catchUp, clockOf, HOUR, H4, longer, M5, newYork, openBook, ounces, PLAYS, plans, rangeOf, scan, SEED, SMALL, step, trust, type Cost, type Done, type Rules } from '../src/core/gold'
import { goldWhy, readHello } from '../convex/lib/robot'
import type { Bar } from '../src/core/types'
import * as gold from '../convex/gold'

let bad = 0
export const check = (ok: boolean, what: string, saw?: unknown) => { console.log(ok ? '  ok ' : 'FAIL ', what, ok || saw === undefined ? '' : JSON.stringify(saw)); if (!ok) bad++ }
/** The same made-up prices every time. */
export const dice = (seed: number) => () => { seed = (seed * 1664525 + 1013904223) >>> 0; return seed / 2 ** 32 }
export function made(days: number, seed: number, from = Date.UTC(2026, 1, 2)): Bar[] {
  const r = dice(seed), out: Bar[] = []; let p = 3000, way = 0
  for (let t = from; t < from + days * 24 * HOUR; t += M5) {
    const d = new Date(t), day = d.getUTCDay(), h = d.getUTCHours()
    if (day === 6 || day === 5 && h >= 22 || day === 0 && h < 23 || h === 22) continue
    if (r() < 0.002) way = (r() - 0.5) * 1.4
    const o = p, swing = h >= 13 && h < 18 ? 2.2 : 1.1, c = o + way + (r() + r() + r() - 1.5) * swing * 2
    out.push({ t, o, c, h: Math.max(o, c) + r() * swing, l: Math.min(o, c) - r() * swing, v: 0 }); p = c
  }
  return out
}

// ── The robot's gold code, turned into something that runs here ──
const NAMES = ['Sunday', 'NewYork', 'GoldTried', 'GoldSay', 'GoldHolds', 'GoldNow', 'GoldRange', 'LongRun', 'GoldTrend', 'GoldOpen', 'GoldLook']
export function robotCode(source: string): string {
  const from = source.indexOf('//--- Gold by the hour ---'), to = source.indexOf('//--- What gold holds,')
  let c = source.slice(from, to).replace(/\/\/[^\n]*/g, '')
  c = c.replace(/^int Ahead\(\)[^\n]*$/m, '').replace(/^double Worth[\s\S]*?^ {2}\}$/m, '').replace(/^bool GoldKept[\s\S]*?^ {2}\}$/m, '').replace(/static ulong again = 0;/, '')
  c = c.replace(/^(?:void|int|double|bool|string|datetime) (\w+)\(([^)]*)\)/gm, (_, n: string, a: string) => `function ${n}(${a.replace(/\b(?:int|double|bool|string|datetime|long|ulong) &?/g, '')})`)
  c = c.replace(/\((?:int|double|datetime|long|ulong)\)/g, '').replace(/MqlRates (\w+)\[\];/g, 'let $1 = [];').replace(/double (\w+)\[\];/g, 'let $1 = [];').replace(/Mql(?:Tick|DateTime) (\w+);/g, 'let $1 = {};')
  c = c.replace(/GoldKept\((\w+\(\w+\)|\w+), (\w+), (\w+)\)/g, '(([$2, $3] = Kept($1)), $2 >= 0)').replace(/\b(?:int|double|bool|string|datetime|long|ulong|uint) (?=\w+( =|;|,))/g, 'let ')
  return c
}
type Pos = { id: number; play: number; side: 1 | -1; lots: number; price: number; sl: number; tp: number; at: number; /** The account when it was opened. */ money: number }
/** Runs the robot over candles the way a broker would show them: many small moves inside each. */
export function runRobot(source: string, five: Bar[], hours: Bar[], opt: { gap?: number; equity?: number; ahead?: number; trustOf?: number[]; demo?: boolean; risk?: number; from?: number; lots?: number; heard?: boolean } = {}) {
  const o = { gap: 0.2, equity: 1_000_000, ahead: 0, trustOf: [1, 1, 1], demo: true, risk: 0.01, from: five[0].t, lots: 0.01, heard: true, ...opt }
  const g = new Map<string, number>(), done: { play: number; side: number; at: number; price: number; exit: number; out: number; lots: number; risk: number; money: number }[] = [], says: string[] = [], pos: Pos[] = [], risks = new Map<number, number>()
  const fours = longer(hours, H4); let now = 0, bid = 0, tick = 0, id = 0, i5 = 0, live: Bar = five[0], sel: Pos | undefined, equity = o.equity, magic = 0
  const sec = (ms: number) => ms / 1000, bar = (b: Bar) => ({ time: sec(b.t) + o.ahead, open: b.o, high: b.h, low: b.l, close: b.c })
  const close = (p: Pos, px: number) => { pos.splice(pos.indexOf(p), 1); equity += p.side * (px - p.price) * p.lots * 100; done.push({ play: p.play, side: p.side, at: p.at, price: p.price, exit: px, out: now, lots: p.lots, risk: risks.get(p.id)!, money: p.money }) }
  const upto = (b: Bar[], ms: number) => { let a = 0, z = b.length; while (a < z) { const m = (a + z) >> 1; if (b[m].t + ms <= now) a = m + 1; else z = m } return a }
  const env: Record<string, unknown> = {
    MARK: 'S.', GOLD: 2, MAGIC: 1, GOLD_MOST: 0.04, GOLD_DAY: 0.04, GOLD_TIMES: 5, DBL_MAX: Number.MAX_VALUE, PERIOD_M5: 5, PERIOD_H1: 60, PERIOD_H4: 240, SYMBOL_DIGITS: 'd', SYMBOL_VOLUME_STEP: 'step', SYMBOL_VOLUME_MIN: 'step', SYMBOL_VOLUME_MAX: 'max', ORDER_TYPE_BUY: 0, ORDER_TYPE_SELL: 1,
    POSITION_MAGIC: 'magic', POSITION_IDENTIFIER: 'id', POSITION_SYMBOL: 's', POSITION_TIME: 'at', POSITION_SL: 'sl', POSITION_TP: 'tp', POSITION_TYPE: 'type', POSITION_TYPE_BUY: 1, POSITION_PRICE_CURRENT: 'cur', POSITION_PRICE_OPEN: 'price', POSITION_COMMENT: 'c', ACCOUNT_EQUITY: 'e', ACCOUNT_MARGIN_MODE: 'm', ACCOUNT_MARGIN_MODE_RETAIL_HEDGING: 2, ACCOUNT_MARGIN_FREE: 'free', DEAL_POSITION_ID: 'p',
    MathMin: Math.min, MathMax: Math.max, MathAbs: Math.abs, MathFloor: Math.floor, MathRound: Math.round, NormalizeDouble: (x: number, d: number) => Number(x.toFixed(d)), IntegerToString: String, Num: (x: number, d: number) => x.toFixed(d), DoubleToString: (x: number, d: number) => x.toFixed(d), StringSubstr: (s: string, a: number, n: number) => s.slice(a, a + n), StringToInteger: Number, Print: () => {},
    StringFormat: (_: string, y: number, m: number) => `${y}-${String(m).padStart(2, '0')}-01T00:00Z`, StringToTime: (s: string) => sec(Date.parse(s)), TimeToStruct: (t: number, d: Record<string, number>) => { const x = new Date(t * 1000); d.year = x.getUTCFullYear(); d.day_of_week = x.getUTCDay() },
    GlobalVariableGet: (k: string) => g.get(k) ?? 0, GlobalVariableSet: (k: string, v: number) => { g.set(k, v); return 1 }, GlobalVariablesFlush: () => {}, GetTickCount64: () => tick, TimeTradeServer: () => sec(now) + o.ahead, Ahead: () => o.ahead, IsDemo: () => o.demo, MarketOpen: () => true, Allowed: () => true,
    SymbolInfoTick: (_: string, t: Record<string, number>) => { t.bid = bid; t.ask = bid + o.gap; return true }, SymbolInfoDouble: (_: string, k: string) => (k === 'max' ? 1000 : o.lots), SymbolInfoInteger: () => 3, Worth: () => 100, OrderCalcMargin: () => true,
    AccountInfoDouble: () => equity, AccountInfoInteger: () => 2, PositionSelect: () => false, HistoryDealSelect: () => true, HistoryDealGetInteger: () => id, Went: () => true, Kept: (n: number) => { const p = [...pos].find(x => x.id === n); return p ? [p.play, risks.get(n)] : [-1, 0] },
    iTime: () => Math.floor(sec(now) / 14400) * 14400 + o.ahead,
    CopyRates: (_: string, per: number, a: number, z: number, out: unknown[]) => {
      if (per === 240) { const n = upto(fours, H4); out.push(...fours.slice(Math.max(0, n - z), n).map(bar)); return out.length }
      const lo = (a - o.ahead) * 1000, hi = (z - o.ahead) * 1000; let i = i5; while (i > 0 && five[i - 1].t >= lo) i--
      for (; i < i5 && five[i].t <= hi; i++) if (five[i].t >= lo) out.push(bar(five[i]))
      if (live.t >= lo && live.t <= hi) out.push(bar(live))
      return out.length
    },
    CopyClose: (_: string, __: number, ___: number, n: number, out: number[]) => { const k = upto(hours, HOUR); out.push(...hours.slice(Math.max(0, k - n), k).map(b => b.c)); return out.length },
    PositionsTotal: () => pos.length, PositionGetTicket: (i: number) => { sel = pos[i]; return sel?.id ?? 0 }, PositionGetString: (k: string) => (k === 'c' ? `SG ${sel!.play}` : 'XAUUSDm'),
    PositionGetInteger: (k: string) => (k === 'magic' ? 2 : k === 'id' ? sel!.id : k === 'at' ? sec(sel!.at) + o.ahead : sel!.side), PositionGetDouble: (k: string) => (k === 'sl' ? sel!.sl : k === 'tp' ? sel!.tp : k === 'price' ? sel!.price : sel!.side > 0 ? bid : bid + o.gap),
    trade: {
      SetExpertMagicNumber: (m: number) => { magic = m }, SetTypeFillingBySymbol: () => {}, ResultRetcode: () => 10009, ResultDeal: () => 1, ResultRetcodeDescription: () => '',
      ...Object.fromEntries((['Buy', 'Sell'] as const).map(w => [w, (lots: number, _: string, __: number, sl: number, tp: number, note: string) => { if (magic !== 2) throw new Error('a gold trade without its own number'); const side = w === 'Buy' ? 1 : -1, price = side > 0 ? bid + o.gap : bid; pos.push({ id: ++id, play: Number(note.slice(3)), side, lots, price, sl, tp, at: now, money: equity }); risks.set(id, side * (price - sl)); return true }])),
      PositionClose: (n: number) => { const p = pos.find(x => x.id === n)!; close(p, p.side > 0 ? bid : bid + o.gap); return true }, PositionModify: (n: number, sl: number) => { pos.find(x => x.id === n)!.sl = sl; return true },
    },
  }
  const run = new Function(...Object.keys(env), `let again = 0, goldWhy = '', goldOut = false; const goldName = 'XAUUSDm', goldRisk = ${o.risk}, goldTrust = ${JSON.stringify(o.trustOf)}, goldHeard = ${o.heard ? 'Infinity' : '-1e9'};\n${robotCode(source)}\nreturn { go: GoldNow, why: () => { const w = goldWhy; goldWhy = ''; return w }, out: () => { goldOut = true } }`)(...Object.values(env)) as { go: () => void; why: () => string; out: () => void }
  for (i5 = 0; i5 < five.length; i5++) {
    const b = five[i5]; if (b.t < o.from) continue
    // Through the nearer end first, then the other, then to the close.
    const path = Math.abs(b.o - b.l) < Math.abs(b.h - b.o) ? [b.o, b.l, b.h, b.c] : [b.o, b.h, b.l, b.c], steps = 12
    live = { t: b.t, o: b.o, h: b.o, l: b.o, c: b.o, v: 0 }
    for (let k = 0; k <= 3 * steps; k++) {
      const leg = Math.min(2, Math.floor(k / steps)), f = k / steps - leg
      bid = path[leg] + (path[leg + 1] - path[leg]) * f; now = b.t + Math.floor((k / (3 * steps + 1)) * M5); tick += 8000
      live.h = Math.max(live.h, bid); live.l = Math.min(live.l, bid); live.c = bid
      for (const p of [...pos]) { const px = p.side > 0 ? bid : bid + o.gap; if (p.side * (px - p.sl) <= 0) close(p, px); else if (p.tp > 0 && p.side * (px - p.tp) >= 0) close(p, p.tp) }
      run.go(); const w = run.why(); if (w) says.push(w)
    }
  }
  return { done, pos, says, equity }
}
export function runEngine(five: Bar[], hours: Bar[], rules: Rules = { ...SMALL, least: 1 }, k: Cost = { gap: 0.2, slip: 0 }, start = 1_000_000, from = five[0].t) {
  const b = openBook(from, start), all: Done[] = [], at = { i: 0 }
  // Trust is left out of the comparison: the robot is told its own by the server.
  for (let i = 0; i < five.length; i++) { if (five[i].t < from) continue; const n = b.count.n; step(b, five, i, hours, rules, k, at); if (b.count.n > n) all.push(...b.done.slice(n - b.count.n)); b.past = { open: [], night: [], trend: [] } }
  return { b, all }
}
/** How many of the engine's trades the robot made too: the same rule and side, started within minutes of each other. */
export const agree = (e: Done[], r: { play: number; side: number; at: number }[]) => e.filter(d => r.some(x => PLAYS[x.play] === d.play && x.side === d.side && Math.abs(x.at - d.at) <= M5)).length

if (import.meta.main) {
  console.log('The clock')
  check(newYork(Date.UTC(2026, 6, 1)) === 4 && newYork(Date.UTC(2026, 11, 1)) === 5 && newYork(Date.UTC(2026, 2, 8, 6, 59)) === 5 && newYork(Date.UTC(2026, 2, 8, 7)) === 4 && newYork(Date.UTC(2026, 10, 1, 5, 59)) === 4 && newYork(Date.UTC(2026, 10, 1, 6)) === 5, 'New York’s summer time starts and ends on the right hour')
  check(Array.from({ length: 900 }, (_, i) => Date.UTC(2025, 0, 1, 12) + i * 86_400_000).every(t => newYork(t) === (new Date(t).toLocaleString('en-US', { timeZone: 'America/New_York', timeZoneName: 'short' }).includes('EDT') ? 4 : 5)), 'and agrees with the real calendar every day for two and a half years')
  check(clockOf(Date.UTC(2026, 11, 28, 20)).open.from === Date.UTC(2026, 11, 28, 14) && clockOf(Date.UTC(2026, 6, 6, 3)).flat === Date.UTC(2026, 6, 6, 20, 45), 'the range is 9:00 in New York, and everything is out by 16:45 there')

  console.log('Size')
  check(ounces(50, 20, 1, SMALL, 3650) === 0.02 && ounces(50, 20, 0.25, SMALL, 3650) === 0.01 && ounces(5000, 20, 1, SMALL, 3650) === 2.5, '1% at the stop, and it grows with the account')
  check(ounces(50, 27, 1, { ...SMALL, least: 1 }, 3650) === 0 && ounces(2700, 27, 1, { ...SMALL, least: 1 }, 3650) === 1, 'an ordinary $50 account can’t take the smallest trade, and $2,700 can')
  check(ounces(1000, 2, 1, SMALL, 3650) * 3650 <= 5000 && ounces(1e9, 1e-9, 1, SMALL, 3650) * 3650 <= 5e9, 'never more than five times the account, however close the stop')
  check(trust([]) === 1 && trust(Array(30).fill(-1)) === 0.25 && trust([...Array(30).fill(-1), ...Array(30).fill(1)]) === 1 && trust(Array(29).fill(-1)) === 1, 'a rule that lost over its last 30 trades drops to a quarter, and earns its way back')
  check(trust(SEED.night) === 1 && trust(SEED.open) === 0.25 && trust(SEED.trend) === 0.25 && PLAYS.every(p => SEED[p].length === 30), 'it starts with what 2026 taught it')

  console.log('Trades')
  const five = made(120, 7), hours = longer(five, HOUR), { b, all } = runEngine(five, hours)
  check(all.length > 100 && PLAYS.every(p => all.some(d => d.play === p)) && all.some(d => d.side < 0) && all.some(d => d.side > 0), `all three rules trade, both ways (${all.length} trades)`)
  check(all.every(d => d.r >= -1.6) && all.filter(d => d.why === 'target').every(d => d.play === 'open' && d.r > 1.9), 'a loss is about what was at risk, and a target twice that')
  check(all.filter(d => d.play !== 'trend').every(d => d.out <= clockOf(d.at).flat + 3 * HOUR && Math.floor(d.at / 864e5) === Math.floor(d.out / 864e5)), 'day trades never stay overnight')
  check(Math.abs(b.equity - 1_000_000 - all.reduce((s, d) => s + d.usd, 0)) < 0.01, 'the money is the sum of its trades')
  const whole = openBook(five[0].t), bits = openBook(five[0].t); catchUp(whole, five, hours, Infinity)
  for (let i = 200; i < five.length + 200; i += 137) { const have = five.slice(Math.max(0, i - 1200), i); if (have.length) catchUp(bits, have, longer(five.slice(0, i), HOUR), have[have.length - 1].t + M5) }
  check(JSON.stringify(whole) === JSON.stringify(bits), 'looking every so often gives exactly what one long look does', [whole.equity, bits.equity])
  const cut = Math.floor(five.length / 2), a = openBook(five[0].t), z = openBook(five[0].t), wild = five.map((x, i) => (i < cut ? x : { ...x, h: x.h * 2, c: x.c * 2, l: x.l / 2 }))
  catchUp(a, five, hours, five[cut].t); catchUp(z, wild, longer(wild, HOUR), five[cut].t); check(JSON.stringify(a) === JSON.stringify(z), 'what comes later never changes what it did before')
  check(runEngine(five, hours, { ...SMALL, least: 1 }, { gap: 8, slip: 0 }).all.every(d => Math.abs(d.usd / d.ounces / d.r) >= 80 - 1e-6), 'a wide spread is refused when it’s over a tenth of what’s at risk')
  const crash = openBook(five[0].t, 50); crash.day = { t: clockOf(five[0].t).day, equity: 60 }; crash.seen = five[0].t - 1; for (let i = 0; five[i].t < clockOf(five[0].t).day + 864e5; i++) step(crash, five, i, hours, SMALL); check(crash.count.n + crash.open.length === 0, 'after losing 4% in a day it opens nothing more until the next')

  console.log('What the page says')
  const day = five.findIndex(x => x.t >= Date.UTC(2026, 3, 8)), at = (h: number) => { const now = Date.UTC(2026, 3, 8, h, 1); return plans(five.filter(x => x.t < now && x.t > five[day].t - 5 * 864e5), hours.filter(x => x.t < now), now) }
  check(at(3)[1].state === 'forming' && at(3)[0].state === 'soon' && at(13)[0].state === 'forming' && at(20)[0].state === 'over' && ['watching', 'over'].includes(at(8)[1].state), 'a range is soon, forming, watched, then over')
  const w = at(14)[0], g = rangeOf(five, w.from, w.to)!; check(w.high === g.high && w.low === g.low && at(8)[1].only !== 0, 'its levels are the engine’s, and the Asian rule has one way only')
  const part = five.filter(x => x.t < w.from || x.t >= w.to || x.t < w.from + 5 * M5); check(rangeOf(part, w.from, w.to) === null && rangeOf(five, w.from, w.to) !== null, 'a range with a gap in its prices isn’t believed')
  check(scan(five, hours).length === 4 && scan([], []).every(x => x.way === 0), 'four timeframes, and no answer without prices')

  console.log('The robot’s own copy')
  const code = readFileSync(new URL('../public/robot/SOLSENSE.mq5', import.meta.url), 'utf8').replace(/\r/g, ''), js = robotCode(code)
  check(NAMES.every(n => js.includes(`function ${n}(`)), 'every part of it runs here')
  for (const [seed, ahead] of [[7, 0], [21, 0], [33, 7200]] as const) {
    const x = made(100, seed), h = longer(x, HOUR), e = runEngine(x, h, { ...SMALL, least: 1 }).all, r = runRobot(code, x, h, { ahead }), all = [...r.done, ...r.pos], both = agree(e, all)
    // Inside one candle the two can see its high and low in a different order, so a few differ.
    check(e.length > 70 && both / e.length > 0.93 && all.length <= e.length * 1.08, `prices ${seed}${ahead ? ', a broker two hours ahead' : ''}: it made ${both} of the engine’s ${e.length} trades`, [both, e.length, all.length])
    check(all.every(d => d.lots > 0 && ('sl' in d ? d.sl > 0 : true)) && r.done.every(d => d.lots * 100 * d.risk <= d.money * 0.0101 && d.lots * 100 * d.price <= d.money * 5.001), '  each with a stop, and no bigger than allowed')
  }
  const x = five.slice(-6000), h = hours
  check(runRobot(code, x, h, { demo: false }).done.length === 0, 'on a real account it opens nothing')
  check(runRobot(code, x, h, { heard: false }).done.length === 0, 'if SOLSENSE stops saying so, it opens nothing')
  check(runRobot(code, x, h, { risk: 0 }).done.length === 0, 'paused, it opens nothing')
  const poor = runRobot(code, x, h, { equity: 50 }); check(!poor.done.length && poor.says.some(s => s.startsWith('1|')), 'a $50 ordinary account: it refuses, and says why', poor.says.slice(0, 2))
  check(runRobot(code, x, h, { gap: 9 }).says.some(s => s.startsWith('2|')), 'a wide spread is refused too')
  check(!/GOLD_|goldRisk/.test(code.slice(code.indexOf('void Buy('), code.indexOf('//--- Gold by the hour ---'))) && /POSITION_MAGIC\) != MAGIC/.test(code), 'the agents’ other trades and the gold ones never touch each other')

  console.log('The pretend account on the server')
  const rows: any[] = [], ctx = { db: { query: () => ({ first: async () => rows[0] ?? null }), patch: async (_: string, d: object) => { rows[0] = { ...rows[0], ...d } }, insert: async (_: string, d: object) => { rows.push({ _id: 'g', ...d }) } } }, real = Date.now, slim = (q: Bar[]) => JSON.stringify(q.map(y => [y.t, y.o, y.h, y.l, y.c]))
  const seen: string[] = [], T0 = five[3000].t, look = async (now: number) => { Date.now = () => now; seen.push(await (gold.take as any)._handler(ctx, { five: slim(five.filter(y => y.t < now - 6e5 && y.t > now - 5 * 864e5)), hours: slim(hours.filter(y => y.t < now)) })) }
  for (let t = T0; t < T0 + 10 * 864e5; t += 9e5) await look(t)
  const kept = JSON.parse(rows[0].state), mine = openBook(T0, 50, SEED); catchUp(mine, five.filter(y => y.t > T0 - 5 * 864e5), hours, Date.now() - 9e5); Date.now = real
  check(rows.length === 1 && kept.count.n > 3 && JSON.stringify(kept) === JSON.stringify(mine), `looked at every 15 minutes for ten days, it’s the same as the engine by itself (${kept.count.n} trades)`, [kept.count, mine.count])
  const page = await (gold.now as any)._handler(ctx, {}); check(page.start === 50 && page.rules.length === 3 && page.done.length <= 20 && rows[0].state.length < 40_000, 'the page gets a short answer, and the row stays small', rows[0].state.length)

  console.log('What it tells the server')
  const hello = readHello('HELLO|4|123\nACCOUNT|demo|USD|20000|20000|123|Exness|Trial|hedge|1|1|0\nGHELD|55|1|-1|0.07|3650.5|-12.5\nGDONE|54|0|1|0.02|3600|3620|40|1798000000\nGDONE|x|0|1|1|1|1|1|1\nGHELD|9|7|1|1|1|1\nGWHY|1|27.4|2740')!
  check(hello.gold.held.length === 1 && hello.gold.held[0].play === 'night' && hello.gold.held[0].side === -1 && hello.gold.done.length === 1 && hello.gold.done[0].at === 1_798_000_000_000 && /\$27\b.*\$2,740/.test(hello.gold.why!), 'its gold trades are read, and nonsense isn’t', hello.gold)
  check(goldWhy(99, 0, 0) === null && goldWhy(1, NaN, NaN) === null && [2, 3, 4, 5, 6].every(n => goldWhy(n, 0, 0)), 'every reason has words')
  console.log(bad ? `\n${bad} failed` : '\nAll passed')
  process.exit(bad ? 1 : 0)
}
