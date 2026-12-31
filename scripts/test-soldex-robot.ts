// The MT5 robot's server (convex/robot.ts) run for real, against a pretend MetaTrader and a database in memory: lost
// answers, crashes, two computers, real-money accounts, strangers. The pretend robot does what SOLSENSE.mq5 does, step by
// step; the last part checks the two still agree on their words. Nothing is sent anywhere.
//   bun scripts/test-soldex-robot.ts
import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { getFunctionName } from 'convex/server'
import * as fast from '../convex/fast'
import * as robot from '../convex/robot'
import * as wide from '../convex/wide'
import { accountProblem, kindProblem, lotsFor, pastLimit, workingMoney, near, pickSymbol, readHello, refusal } from '../convex/lib/robot'
import { fingerprint } from '../convex/lib/connector'
import { openDays, pack, TRADED, unpack } from '../src/core/daily'
import { openBook } from '../src/core/gold'

let fails = 0
const check = (ok: boolean, msg: string, more?: unknown) => { if (!ok) fails++; console.log(ok ? '  ✓' : '  ✗', msg, ok || more === undefined ? '' : JSON.stringify(more).slice(0, 500)) }
type Row = Record<string, any>
const MIN = 60_000, HOUR = 60 * MIN

let now = Date.UTC(2027, 0, 5, 0, 5)
const realNow = Date.now
Date.now = () => now

class Db {
  rows = new Map<string, Row>(); n = 0
  all(table: string) { return [...this.rows.values()].filter(r => r._id.startsWith(table + ':')) }
  async get(id: string) { const r = this.rows.get(id); return r ? structuredClone(r) : null }
  async insert(table: string, doc: Row) { const _id = `${table}:${++this.n}`; this.rows.set(_id, { ...structuredClone(doc), _id, _creationTime: now }); return _id }
  async patch(id: string, change: Row) { const r = this.rows.get(id)!; for (const [k, x] of Object.entries(change)) if (x === undefined) delete r[k]; else r[k] = structuredClone(x) }
  async replace(id: string, doc: Row) { this.rows.set(id, { ...Object.fromEntries(Object.entries(structuredClone(doc)).filter(([, x]) => x !== undefined)), _id: id, _creationTime: this.rows.get(id)!._creationTime }) }
  async delete(id: string) { this.rows.delete(id) }
  query(table: string) {
    const tests: ((r: Row) => boolean)[] = []; let down = false
    const q: any = { eq: (k: string, x: unknown) => { tests.push(r => r[k] === x); return q } }
    const list = () => { const l = this.all(table).filter(r => tests.every(t => t(r))).map(r => structuredClone(r)); return down ? l.reverse() : l }
    const out: any = {
      withIndex: (_: string, f?: (x: any) => unknown) => { f?.(q); return out }, order: (o: string) => { down = o === 'desc'; return out }, take: async (n: number) => list().slice(0, n), collect: async () => list(), first: async () => list()[0] ?? null,
      unique: async () => { const l = list(); if (l.length > 1) throw new Error('not unique'); return l[0] ?? null },
      paginate: async ({ cursor, numItems }: Row) => { const from = Number(cursor ?? 0), l = list(); return { page: l.slice(from, from + numItems), isDone: from + numItems >= l.length, continueCursor: String(from + numItems) } },
    }
    return out
  }
}

const OURS = { 'EUR/USD': 1.07, 'GBP/USD': 1.28, 'USD/JPY': 161.8, 'XAU/USD': 3646, 'BTC/USD': 49_400, AAPL: 345.7 } as Record<string, number>
class Server {
  db = new Db(); jobs: Row[] = []
  async open(to = 'on') { await this.db.insert('settings', { key: 'robot', value: to }); await this.db.insert('deskNow', { prices: OURS }); await this.holds([]); return this }
  /** What the agents' own book holds. */
  async holds(symbols: string[]) {
    const d = openDays(); d.book.positions = symbols.map(symbol => ({ id: symbol, symbol, market: 'forex', strategy: 'trend', qty: 1, entry: 1, cost: 1, opened: 0, high: 1, poolThen: 1, taken: 0 }) as any)
    const old = this.db.all('deskRecord')[0]; if (old) await this.db.patch(old._id, { state: pack(d) }); else await this.db.insert('deskRecord', { state: pack(d), at: 0 })
  }
  ctx(user?: string): any {
    const run = async (ref: any, args: Row) => { const [file, fn] = getFunctionName(ref).split(':'); return structuredClone(await ((file === 'fast' ? fast : file === 'wide' ? wide : robot) as any)[fn]._handler(this.ctx(), args)) }
    return { db: this.db, auth: { getUserIdentity: async () => (user ? { tokenIdentifier: user } : null) }, runMutation: run, scheduler: { runAfter: async (_: number, ref: any, args: Row) => { this.jobs.push({ ref, args }) } } }
  }
  as(user: string | undefined, fn: keyof typeof robot, args: Row = {}): Promise<any> { return (robot as any)[fn]._handler(this.ctx(user), args) }
  async trade(side: 'buy' | 'sell', symbol: string, share = 0.2, at = now, id = `${symbol}-${at}-${side}`) {
    await this.as(undefined, 'follow', { trades: [{ id, symbol, market: TRADED.find(t => t.symbol === symbol)!.market, side, at, share }] })
    while (this.jobs.length) { const j = this.jobs.shift()!; await this.ctx().runMutation(j.ref, j.args) }
  }
  row(user = 'ann') { return this.db.all('robots').find(r => r.owner === user)! }
  orders(symbol?: string) { return this.db.all('robotOrders').filter(o => !symbol || o.symbol === symbol) }
  async call(key: string, body: string, more: Record<string, string> = {}) {
    const r: Response = await (robot.door as any)._handler(this.ctx(), new Request('https://x/ea', { method: 'POST', body, headers: { Authorization: 'Bearer ' + key, ...more } }))
    return { status: r.status, text: await r.text() }
  }
}

// ── A pretend MetaTrader with the robot in it ──
type Position = { ticket: number; symbol: string; lots: number; price: number; tag: string; ours: boolean }
const LOT: Record<string, number> = { EURUSDm: 100_000, USDJPYm: 100_000, XAUUSDm: 100, BTCUSDm: 1, AAPLm: 100, EURGBPm: 100_000, AAVEUSDm: 1, US500m: 1, USOILm: 1000, DE30m: 1, EURJPYm: 100_000, JP225m: 1 }
/** Dollars in one of what a market is priced in, as this broker has it. */
const FX: Record<string, number> = { DE30m: 1.07, EURJPYm: 1 / 161.8, JP225m: 1 / 161.8 }
class Terminal {
  kind = 'demo'; currency = 'USD'; balance = 100_000; login = '12345678'; where = 'Exness-MT5Trial7'; hedge = true; trades = true; algo = true
  price: Record<string, number> = { EURUSDm: 1.07, USDJPYm: 161.8, XAUUSDm: 3646, BTCUSDm: 49_400, AAPLm: 345.7, EURGBPm: 0.84 }
  positions: Position[] = []; deals: { tag: string; ticket: number; price: number; pnl: number }[] = []; kept = new Set<string>(); n = 100; log: string[] = []; shut = new Set<string>()
  dead = new Set<string>(); tick: Record<string, number> = {}
  watched: string[] = []; names = false; refused: string[] = []; next = 0; said = ''; stopped = false; calls = 0; version = 2; limit = 0; profit = 12.5; stops: number[] = []
  /** Which way things go wrong: `deaf` the call is lost, `mute` its answer is; `lost` the broker does it but never says so; `void` it never does it nor says. */
  mood: '' | 'deaf' | 'mute' | 'lost' | 'void' | 'closed' | 'broke' | 'off' = ''; blind = false
  constructor(public server: Server, public key: string, public run = '111111') {}
  get mute() { return this.kind !== 'demo' && !(this.kind === 'real' && this.version > 1 && (this.limit > 0 || this.positions.some(p => p.ours))) }
  worth(p: { symbol: string; lots: number }) { return p.lots * LOT[p.symbol] * (p.symbol.startsWith('USD') ? 1 : this.price[p.symbol] * (this.tick[p.symbol] ?? FX[p.symbol] ?? 1)) }
  report() {
    const l = [`HELLO|${this.version}|${this.run}`, `ACCOUNT|${this.kind}|${this.currency}|${this.balance.toFixed(2)}|${this.balance.toFixed(2)}|${this.login}|Exness|${this.where}|${this.hedge ? 'hedge' : 'net'}|${this.trades ? 1 : 0}|${this.algo ? 1 : 0}${this.version > 1 ? `|${(this.kind === 'real' ? this.limit : 0).toFixed(2)}` : ''}`]
    if (this.mute) return l.join('\n') + '\n'
    if (this.names) l.push('SYMBOLS|' + Object.keys(this.price).join('|'))
    for (const s of this.watched) l.push(`PRICE|${s}|${this.price[s] * 0.9999}|${this.price[s]}|${LOT[s]}|0.01|0.01|100|${this.dead.has(s) ? (this.version > 2 ? 2 : 0) : this.shut.has(s) ? 0 : 1}${this.version > 2 ? `|${(FX[s] || s.startsWith('USD') || /USD|AAPL|US500|USOIL/.test(s) ? this.worth({ symbol: s, lots: 1 }) : 0).toFixed(4)}` : ''}`)
    if (!this.blind) for (const p of this.positions) if (p.ours) l.push(`HELD|${p.ticket}|${p.symbol}|${p.lots}|${p.price}|${this.profit.toFixed(2)}|${p.tag}`)
    for (const d of this.deals) l.push(`DONE|${d.tag}|${d.price}|${d.pnl}`)
    for (const r of this.refused) l.push('NO|' + r)
    return l.join('\n') + '\n'
  }
  async call() {
    this.calls++; this.next = now + MIN
    if (this.mood === 'deaf') return
    const told = this.refused.length, r = await this.server.call(this.key, this.report())
    if (this.mood === 'mute') return
    if (r.status === 200) { this.refused.splice(0, told); this.names = false }
    for (const line of r.text.split('\n')) {
      const p = line.split('|')
      if (p[0] === 'OK') this.next = now + 1000 * Number(p[1])
      else if (p[0] === 'SAY') this.said = p[1]
      else if (p[0] === 'STOP') { this.said = p[1]; this.next = now + 10 * MIN; return }
      else if (r.status !== 200) continue
      else if (p[0] === 'NAMES') this.names = true
      else if (p[0] === 'WATCH') this.watched = p.slice(1)
      else if (p[0] === 'BUY') this.buy(p[1], p[2], Number(p[3]), Number(p[4]))
      else if (p[0] === 'SELL') this.sell(p[1], Number(p[2]))
    }
  }
  buy(tag: string, symbol: string, lots: number, most: number) {
    if (this.kept.has(tag)) return
    if (!this.algo || this.mood === 'off') { this.refused.push(tag + '|4'); return }
    if (this.price[symbol] > most) { this.refused.push(tag + '|2'); return }
    let money = this.balance
    if (this.kind !== 'demo') { money = Math.min(money, this.limit); if (this.mute || money <= 0 || this.positions.filter(p => p.ours).reduce((s, p) => s + this.worth(p), 0) + this.worth({ symbol, lots }) > money) { this.refused.push(tag + '|5'); return } this.stops.push(this.price[symbol] * 0.75) }
    if (this.worth({ symbol, lots }) > 0.31 * money) { this.refused.push(tag + '|1'); return }
    if (!this.hedge && this.positions.some(p => p.symbol === symbol)) { this.refused.push(tag + '|3'); return }
    this.kept.add(tag); this.log.push(`buy ${symbol} ${lots}`)
    if (this.mood === 'closed' || this.mood === 'broke') { this.kept.delete(tag); this.refused.push(`${tag}|${this.mood === 'closed' ? 10018 : 10019}`); return }
    if (this.mood !== 'void') this.positions.push({ ticket: ++this.n, symbol, lots, price: this.price[symbol], tag, ours: true })
  }
  sell(tag: string, ticket: number) {
    const p = this.positions.find(x => x.ticket === ticket)
    if (!p?.ours || p.tag !== tag) return
    if (!this.algo) { this.refused.push(tag + '|4'); return }
    this.log.push(`sell ${p.symbol} ${p.lots}`)
    if (this.mood === 'closed') { this.refused.push(tag + '|10018'); return }
    if (this.mood === 'void') return
    this.positions = this.positions.filter(x => x !== p); this.deals.push({ tag, ticket, price: this.price[p.symbol], pnl: this.kind === 'real' ? this.profit : 37 })
  }
}
/** Lets the clock run, with every terminal calling when it should. */
async function pass(ms: number, ...t: Terminal[]) {
  const end = now + ms
  for (;;) { const due = t.filter(x => x.next <= end).sort((a, b) => a.next - b.next)[0]; if (!due) break; now = Math.max(now, due.next); await due.call() }
  now = end
}
const KEYS = [...'ABCDEFGH'].map(c => c.repeat(43)), ALL = ['major', 'stock', 'forex']
async function working(more: Partial<Terminal> = {}, to = 'on') {
  const s = await new Server().open(to); await s.as('ann', 'start', { hash: await fingerprint(KEYS[0]), markets: ALL, agreed: true })
  const t = Object.assign(new Terminal(s, KEYS[0]), more); t.next = now; await pass(2 * MIN, t)
  return { s, t }
}

console.log('The sums')
check(pickSymbol('EUR/USD', ['EURUSD.a', 'EURUSDm', 'EURUSD']) === 'EURUSD' && pickSymbol('EUR/USD', ['EURUSDT', 'EURUSDm']) === 'EURUSDm' && pickSymbol('BTC/USD', ['BTCUSDT']) === null, 'it finds a broker’s own name, and never a coin that only looks like it')
check(pickSymbol('XAU/USD', ['XAUUSD-F', 'GOLD.Z6', 'GOLD']) === 'GOLD' && pickSymbol('AAPL', ['AAPL.US', '#AAPL']) === '#AAPL' && pickSymbol('META', ['METAL', 'METAm']) === 'METAm', 'gold, shares, and no futures or lookalikes')
const p = { bid: 1.0699, ask: 1.07, lot: 100_000, min: 0.01, step: 0.01, max: 100, open: true }
check(lotsFor(10_000, 'EUR/USD', p) === 0.09 && lotsFor(1000, 'EUR/USD', p) === 0 && lotsFor(10_000, 'USD/JPY', { ...p, ask: 161.8 }) === 0.1 && lotsFor(1e12, 'EUR/USD', p) === 100, 'sizes are whole steps, rounded down, and yen counts in dollars')
check(near(100, 102) && !near(100, 104) && !near(0, 1), 'a price more than 3% from ours is doubted')
check(refusal(10018).again && !refusal(10019).again && !refusal(99_999).again && /99999/.test(refusal(99_999).why), 'a closed market is worth another try; no money isn’t')
check(readHello('hi') === null && readHello('HELLO|1|1\nACCOUNT|demo|USD|x|1|1|a|b|hedge|1|1') === null && readHello('HELLO|1|1\nACCOUNT|demo|USD|1|1|1|a|b|hedge|1|1\nHELD|1|X|NaN|1|1|abcdefgh\nHELD|1|X|1|1|1|../../..\nPRICE|X|1||1|1|1|1|1')!.held.length === 0, 'nonsense is left out')
check(!!kindProblem({ kind: 'contest' }, false, 2) && !!kindProblem({ kind: 'real' }, false, 2) && kindProblem({ kind: 'demo' }, false, 1) === null, 'only “demo” counts as a demo')
check(!!kindProblem({ kind: 'demo' }, true, 2) && !!kindProblem({ kind: 'contest' }, true, 2) && !!kindProblem({ kind: 'real' }, true, 1) && kindProblem({ kind: 'real' }, true, 2) === null, 'only “real”, with a new enough robot, counts as real')
check(!!accountProblem({ currency: 'EUR', trades: true, algo: true } as any) && accountProblem({ currency: 'USD', trades: true, algo: true } as any) === null, 'dollar accounts only')
check(workingMoney(1000, 50_000, 0) === 1000 && workingMoney(1000, 400, 0) === 400 && workingMoney(1000, 50_000, 300) === 1000 && workingMoney(1000, 50_000, -150) === 850, 'they work with what they were given: losses come off, winnings aren’t added')
check(pastLimit(1000, 10, -100) && !pastLimit(1000, 10, -99.99) && !pastLimit(0, 10, -5), 'the loss limit is reached at the limit')

console.log('Keys')
{
  const s = await new Server().open('off'), hash = await fingerprint(KEYS[0]), go = { hash, markets: ALL, agreed: true }
  check(/isn’t open/.test((await s.as('ann', 'start', go)).problem) && (await s.as('ann', 'mine')).open === false, 'shut means shut')
  const one = await new Server().open('ann')
  check(/isn’t open/.test((await one.as('bob', 'start', go)).problem) && (await one.as('bob', 'mine')).open === false && (await one.as(undefined, 'mine')).open === false && (await one.as('ann', 'start', go)).problem === null, 'opened for one person means that person')
  check((await one.as(undefined, 'start', go).then(() => '', e => e.message)) === 'Sign in first', 'nobody gets a key without signing in')
  const r = await new Server().open()
  check(!!(await r.as('ann', 'start', { ...go, agreed: false })).problem && !!(await r.as('ann', 'start', { ...go, markets: [] })).problem && !!(await r.as('ann', 'start', { ...go, hash: 'x' })).problem, 'it needs a yes, a market and a proper key')
  await r.as('ann', 'start', go)
  check(/already/.test((await r.as('ann', 'start', { ...go, hash: await fingerprint(KEYS[1]) })).problem) && /used before/.test((await r.as('bob', 'start', go)).problem), 'one robot each, and no two keys alike')
  const t = new Terminal(r, KEYS[0]); t.next = now; await pass(MIN, t)
  check((await r.call(KEYS[5], t.report())).status === 401 && (await r.call('short', t.report())).status === 401 && (await r.call(KEYS[0], t.report(), { origin: 'https://evil.example' })).status === 403 && (await r.call(KEYS[0], 'x'.repeat(400_001))).status === 413, 'a wrong key, no key, a web page and a flood are turned away')
  check(!JSON.stringify([...r.db.rows.values()]).includes(KEYS[0]) && !JSON.stringify([...r.db.rows.values()]).includes('12345678'), 'neither the key nor the account number is kept')
  const seen = await r.as('ann', 'mine')
  check(!/hash|owner|"run"|account"/.test(JSON.stringify(seen)) && (await r.as('bob', 'mine')).robot === null, 'the page isn’t told more than it needs, and nobody else sees it', seen)
  await r.as('ann', 'newKey', { hash: await fingerprint(KEYS[1]) })
  check((await r.call(KEYS[0], t.report())).status === 401, 'a new key stops the old one at once'); t.key = KEYS[1]; await t.call(); check(/Working/.test(t.said), 'and carries on with the same account', t.said)
  for (let i = 0; i < 12; i++) await r.as('ann', 'newKey', { hash: await fingerprint('k' + i) })
  check(/enough new keys/.test((await r.as('ann', 'newKey', { hash: await fingerprint('z') })).problem), 'ten keys a day is plenty')
  const { s: b, t: x } = await working(); let last = 0; for (let i = 0; i < 40; i++) last = (await b.call(KEYS[0], x.report())).status
  check(last === 429, 'one that calls without a break is told to wait')
}

console.log('Following the agents')
{
  const { s, t } = await working(), row = s.row()
  check(row.on && row.offered.length === 5 && row.offered.find((o: Row) => o.symbol === 'EUR/USD').name === 'EURUSDm' && row.offered.find((o: Row) => o.symbol === 'XAU/USD').least === 3646 && row.login === '•••678', 'it finds this broker’s names and its smallest trades', row)
  const before = t.calls; await pass(HOUR, t); check(t.calls - before <= 61, 'a quiet hour is about sixty calls', t.calls - before)
  await s.trade('buy', 'EUR/USD'); await s.trade('buy', 'EUR/USD'); await pass(5 * MIN, t)
  check(t.log.join() === 'buy EURUSDm 0.18' && s.orders().length === 1 && s.orders()[0].state === 'open' && s.orders()[0].units === 18_000 && s.orders()[0].profit === 12.5, 'a buy is placed once, at the agents’ share of the account', [t.log, s.orders()])
  t.positions.push({ ticket: 9, symbol: 'EURUSDm', lots: 1, price: 1, tag: '', ours: false })
  await s.trade('sell', 'EUR/USD'); await pass(5 * MIN, t)
  check(t.positions.length === 1 && t.positions[0].ticket === 9 && s.orders()[0].state === 'closed' && s.orders()[0].pnl === 37, 'the sale closes the agents’ trade, and leaves the person’s own alone', [t.log, s.orders()])
  await s.trade('buy', 'EUR/USD', 0.2, now, 'next'); await pass(3 * MIN, t); check(s.orders().length === 2 && s.orders()[1].state === 'open', 'and the next buy is a new trade')
}
{
  const { s, t } = await working()
  t.mood = 'mute'; await s.trade('buy', 'EUR/USD'); await pass(2 * MIN, t); t.mood = ''; await pass(20 * MIN, t)
  check(!t.log.length && s.orders()[0].state === 'missed' && /never reached/.test(s.orders()[0].why), 'if our answer is lost the trade is missed, not sent again', [t.log, s.orders()])
  t.mood = 'deaf'; await s.trade('buy', 'EUR/USD', 0.2, now, 'b'); await pass(2 * MIN, t); t.mood = ''; await pass(5 * MIN, t)
  check(t.log.length === 1 && s.orders()[1].state === 'open', 'if its call is lost, the next one gets the trade')
  t.mood = 'void'; await s.trade('buy', 'AAPL'); await pass(MIN, t); t.mood = ''; await pass(20 * MIN, t)
  check(t.log.length === 2 && s.orders('AAPL')[0].state === 'missed', 'a broker that never answers and never buys: let go, not sent again', [t.log, s.orders('AAPL')])
  t.mood = 'broke'; await s.trade('buy', 'BTC/USD'); await pass(30 * MIN, t)
  check(t.log.length === 3 && /free money/.test(s.orders('BTC/USD')[0].why), 'a clear no is written down and left')
}
{
  const { s, t } = await working()
  t.mood = 'closed'; await s.trade('buy', 'EUR/USD'); await pass(12 * MIN, t); const tries = t.log.length; t.mood = ''; await pass(5 * MIN, t)
  check(tries >= 4 && tries <= 8 && t.positions.length === 1 && s.orders()[0].state === 'open', 'a closed market is tried again, calmly, until it opens', [tries, s.orders()])
  t.mood = 'closed'; await s.trade('sell', 'EUR/USD'); await pass(3 * HOUR, t); check(s.orders()[0].state === 'selling' && /market was closed/.test(s.orders()[0].why), 'a sale is tried for as long as it takes'); t.mood = ''; await pass(5 * MIN, t)
  check(!t.positions.length && s.orders()[0].state === 'closed', 'and goes through when it can')
  t.shut.add('AAPLm'); t.log = []; await s.trade('buy', 'AAPL'); await pass(70 * MIN, t); check(!t.log.length && s.orders('AAPL')[0].state === 'missed', 'a market that stays shut an hour is let go')
}
{
  // The robot restarts right after buying, before it could tell anyone, and loses sight of its trades for a moment.
  const { s, t } = await working(); await s.trade('buy', 'EUR/USD'); await pass(MIN, t); await s.holds(['EUR/USD'])
  t.blind = true; await pass(3 * MIN, t); const meanwhile = s.orders()[0].state; t.blind = false; await pass(2 * MIN, t)
  check(meanwhile === 'open' && s.orders()[0].state === 'open' && t.log.length === 1, 'one empty answer isn’t believed')
  t.blind = true; await pass(12 * MIN, t); check(s.orders()[0].state === 'gone', 'a trade closed by hand is noticed'); t.blind = false; await pass(3 * MIN, t)
  check(s.orders()[0].state === 'open' && s.orders()[0].closed === undefined, 'and one that turns up again is looked after again')
  t.blind = true; await pass(12 * MIN, t); await s.trade('sell', 'EUR/USD'); await s.holds([]); t.blind = false; await pass(5 * MIN, t)
  check(!t.positions.length && s.orders()[0].state === 'closed', 'and sold, if the agents had sold it meanwhile', s.orders())
}
{
  const { s, t } = await working()
  await s.trade('buy', 'EUR/USD'); await pass(2 * MIN, t); t.next = now + 26 * HOUR; await s.trade('sell', 'EUR/USD'); await s.trade('buy', 'AAPL'); await pass(27 * HOUR, t)
  check(!t.positions.length && s.orders('EUR/USD')[0].state === 'closed' && /was off/.test(s.orders('AAPL')[0].why), 'after a day switched off, it sells what’s due and doesn’t chase an old buy', s.orders())
  await s.trade('buy', 'AAPL', 0.2, now, 'x'); await s.trade('sell', 'AAPL'); await pass(3 * MIN, t); check(t.log.filter(l => l.includes('AAPL')).length === 0, 'bought and sold before it called: it does neither')
}

console.log('Staying inside the lines')
{
  for (const [more, why] of [[{ kind: 'real' }, /isn’t a demo/], [{ kind: 'contest' }, /isn’t a demo/], [{ currency: 'TZS' }, /TZS/], [{ trades: false }, /only look/], [{ algo: false }, /Algo Trading/]] as [Partial<Terminal>, RegExp][]) {
    const { s, t } = await working(more); await s.trade('buy', 'EUR/USD'); await pass(5 * MIN, t)
    check(!t.log.length && why.test(s.row().problem) && why.test(t.said), `nothing is placed: ${JSON.stringify(more)}`, [t.said, s.row()])
  }
  const { s, t } = await working(); await s.trade('buy', 'EUR/USD'); await pass(2 * MIN, t); t.kind = 'real'; await s.trade('buy', 'AAPL'); await s.trade('sell', 'EUR/USD'); await pass(5 * MIN, t)
  check(t.log.length === 1 && /isn’t a demo/.test(t.said), 'nor on one that turns out to be real later')
  const o = await working(); o.t.login = '999'; await o.s.trade('buy', 'EUR/USD'); await pass(3 * MIN, o.t); check(!o.t.log.length && /another MT5 account/.test(o.t.said), 'one key, one account')
  await o.s.as('ann', 'leave'); await o.s.as('ann', 'start', { hash: await fingerprint(KEYS[2]), markets: ALL, agreed: true }); o.t.key = KEYS[2]; o.t.next = now; await pass(3 * MIN, o.t); check(/Working/.test(o.t.said), 'until it’s set up again', o.t.said)
}
{
  const { s, t } = await working(), two = new Terminal(s, KEYS[0], '222222'); two.next = now
  await s.trade('buy', 'EUR/USD'); await pass(5 * MIN, t, two); check(t.log.length === 1 && !two.log.length && /another computer/.test(two.said), 'two computers with one key: only the first trades')
  two.positions = t.positions; t.next = Infinity; await s.trade('buy', 'AAPL'); await pass(8 * MIN, two); check(two.log.length === 1 && /Working/.test(two.said), 'and the second takes over when the first goes quiet', [two.log, two.said])
}
{
  const { s, t } = await working({ balance: 1000 }); await s.trade('buy', 'EUR/USD'); await pass(2 * MIN, t)
  check(!t.log.length && /smallest trade/.test(s.orders()[0].why), 'a small account is told what it’s too small for', s.orders())
  t.balance = 1e5; t.price.EURUSDm = 1.2; await s.trade('buy', 'EUR/USD', 0.2, now, 'x2'); await pass(2 * MIN, t); check(!t.log.length && /too far/.test(s.orders()[1].why), 'a price that isn’t ours is left alone'); t.price.EURUSDm = 1.07
  await s.trade('buy', 'EUR/USD', 0.2, now - 4 * HOUR, 'late'); await s.trade('buy', 'EUR/USD', 3, now, 'huge'); await s.trade('buy', 'GBP/USD', 0.2, now, 'none'); check(s.orders().length === 2, 'late buys, silly sizes and markets the broker hasn’t got are never written down')
  for (const x of ['EUR/USD', 'USD/JPY', 'XAU/USD', 'BTC/USD', 'AAPL']) await s.trade('buy', x, 0.24, now, 'f' + x)
  await pass(5 * MIN, t); check(t.positions.length < 5 && s.orders().some(o => /never borrow/.test(o.why ?? '')) && t.positions.reduce((n, q) => n + q.lots * LOT[q.symbol] * (q.symbol.startsWith('USD') ? 1 : q.price), 0) <= 1e5, 'and it never borrows', s.orders().map(o => [o.symbol, o.state, o.why]))
}
{
  const { s, t } = await working(); await s.as('ann', 'rest', { on: true }); await s.trade('buy', 'EUR/USD'); await pass(3 * MIN, t); check(!t.log.length, 'paused, it buys nothing')
  await s.as('ann', 'rest', { on: false }); await s.trade('buy', 'EUR/USD', 0.2, now, 'y'); await pass(2 * MIN, t); await s.as('ann', 'rest', { on: true }); await s.trade('sell', 'EUR/USD'); await pass(3 * MIN, t); check(t.log.length === 2 && !t.positions.length, 'and still sells')
  await s.as('ann', 'rest', { on: false }); await s.trade('buy', 'AAPL'); await s.as(undefined, 'open', { to: 'off' }); await pass(6 * MIN, t); check(t.log.length === 2 && s.orders('AAPL')[0].state === 'ready', 'the off switch stops buys already on their way'); check(/isn’t taking new trades/.test(t.said), 'and the robot says so, not that it’s working', t.said)
  await s.as(undefined, 'open', { to: 'on' }); await pass(3 * MIN, t); check(t.positions.length === 1, 'and lets them go when it’s back on')
  await s.as('ann', 'leave'); t.next = now; await pass(3 * MIN, t); await s.trade('sell', 'AAPL'); await pass(12 * MIN, t)
  check(t.positions.length === 1 && s.orders('AAPL')[0].state === 'left' && (await s.as('ann', 'mine')).robot === null && !/hash|equity|"login"|broker"/.test(JSON.stringify(s.row())), 'removing it forgets the account and touches nothing in MT5', s.row())
}
{
  const { s, t } = await working({ hedge: false }); t.positions.push({ ticket: 5, symbol: 'EURUSDm', lots: 1, price: 1, tag: '', ours: false }); await s.trade('buy', 'EUR/USD'); await pass(3 * MIN, t)
  check(!t.log.length && /hold this yourself/.test(s.orders()[0].why), 'where MT5 can’t keep two trades apart, it leaves yours alone')
}
{
  // Opened to one other account only, after this robot was set up: it says so, and the missed buy says why.
  const { s, t } = await working(); await s.db.patch(s.db.all('settings').find(x => x.key === 'robot')!._id, { value: 'bob' }); await s.trade('buy', 'EUR/USD'); await pass(3 * MIN, t)
  check(!t.log.length && /isn’t taking new trades/.test(t.said), 'opened to somebody else, this robot says it takes no new trades', t.said)
  const back = now; now += 4 * HOUR; t.next = now; await pass(2 * MIN, t); check(/had stopped new trades/.test(s.orders()[0].why), 'and the missed buy doesn’t blame MT5', s.orders()); now = back // The later checks count on the time of day.
}
{
  // Two hundred and fifty people at once.
  const s = await new Server().open(); for (let i = 0; i < 250; i++) await s.db.insert('robots', { owner: 'p' + i, on: true, resting: false, markets: ALL, began: 0, offered: [{ symbol: 'EUR/USD', name: 'E' }], agreed: 0, keys: [], made: 0, minute: 0, calls: 0 })
  await s.trade('buy', 'EUR/USD'); check(s.orders().length === 250 && new Set(s.orders().map(o => o.tag)).size === 250, 'everyone gets the trade, however many there are', s.orders().length)
}

console.log('The practice pace')
{
  const Q = fast.STEP, open = () => Math.floor(now / Q) * Q
  /** Moves to a moment after the next quarter opens. */
  const next = async (t: Terminal, after = MIN) => { await pass(open() + Q + after - now, t) }
  /** 299 quarters that climb, or that climbed until the last few. The last one has just opened. */
  const feeds = (falls = 0, end = open()) => ['BTC/USD', 'ETH/USD'].map(symbol => ({ symbol, bars: JSON.stringify(Array.from({ length: 299 }, (_, i) => { const p = 49_000 + i - Math.max(0, i - 298 + falls) * 60; return [end - (298 - i) * Q, p, p + 5, p - 5, p] })) }))
  const take = async (s: Server, f = feeds()) => { const r = await (fast.take as any)._handler(s.ctx(), { feeds: f }); while (s.jobs.length) { const j = s.jobs.shift()!; await s.ctx().runMutation(j.ref, j.args) } return r }
  const put = async (s: Server, on: boolean, owner = 'ann') => { const r = await s.as(undefined, 'pace', { owner, fast: on }).catch((e: Error) => e.message); s.jobs = []; return r }
  const known = (s: Server) => (fast.known as any)._handler(s.ctx(), {})

  const { s, t } = await working()
  check(!(await known(s)).on, 'nobody is put on it by themselves')
  check(await put(s, true) === 'every 15 minutes' && (await known(s)).on, 'a demo account can be')
  await next(t, 9 * MIN); check(/next quarter/.test(await take(s)) && !s.db.all('fastDesk').length, 'it doesn’t begin halfway through a quarter')
  await next(t); check(/aren’t in yet/.test(await take(s, feeds(0, open() - Q))) && /aren’t in yet/.test(await take(s, feeds().slice(1))) && !s.db.all('fastDesk').length, 'nor on old prices, nor with one of the two missing')
  const r = await take(s); await pass(3 * MIN, t)
  check(r === 'buy BTC/USD, buy ETH/USD' && t.positions.length === 1 && t.positions[0].symbol === 'BTCUSDm' && t.worth(t.positions[0]) <= 25_000 && t.worth(t.positions[0]) > 20_000, 'going up: the agents buy, and it’s in MT5 within three minutes, at a quarter of the account', [r, t.positions, t.said])
  check(/every 15 minutes/.test(t.said), 'the robot says which pace it’s on', t.said)
  check(await take(s) === 'nothing new', 'the same quarter is never dealt with twice')
  await next(t); check(await take(s) === 'no trade this quarter' && t.log.length === 1, 'still going up: it holds')
  // The daily agents trade the same coin the other way.
  await s.trade('sell', 'BTC/USD'); await pass(3 * MIN, t); check(t.positions.length === 1, 'the daily agents’ Bitcoin trades don’t touch it')
  await s.trade('buy', 'AAPL', 0.1); await s.holds(['AAPL']); await pass(3 * MIN, t); check(t.positions.some(p => p.symbol === 'AAPLm'), 'their shares still arrive')
  // A trade MT5 lost sight of comes back: it's the practice book that says whether it's still held.
  t.blind = true; await pass(7 * MIN, t); t.blind = false; await pass(2 * MIN, t); check(t.positions.some(p => p.symbol === 'BTCUSDm'), 'a trade that vanished and came back is kept, as the practice book still holds it', s.orders('BTC/USD'))
  await next(t); const out = await take(s, feeds(8)); await pass(3 * MIN, t)
  check(/sell BTC\/USD/.test(out) && !t.positions.some(p => p.symbol === 'BTCUSDm') && t.positions.length === 1, 'the trend ends: it’s sold in MT5, and the shares stay', [out, t.log])
  check(s.db.all('deskRecord').length === 1 && !JSON.stringify(s.db.all('deskRecord')).includes('BTC'), 'the public record hears nothing of it')

  // As a quarter opens, the robot is already asking: the trade is there within seconds, and it isn't asking all day.
  const quick = await working(); await put(quick.s, true); await next(quick.t, -20_000); await pass(28_000, quick.t); await take(quick.s); const decided = now; while (!quick.t.log.length && now - decided < MIN) await pass(1000, quick.t)
  check(quick.t.log.length === 1 && now - decided <= 6_000, 'decided, and in MT5 within six seconds', (now - decided) / 1000)
  const had = quick.t.calls; await pass(Q, quick.t); check(quick.t.calls - had < 45, 'without calling every few seconds all day', quick.t.calls - had)
  const secs = Array.from({ length: 900 }, (_, i) => fast.callIn(open() + i * 1000)); check(secs.every((n, i) => n >= 3 && n <= 60 && (i < 60 || i + n <= 905)), 'it never sleeps through an opening')

  // Someone else on the agents' own pace.
  const two = await working(); await put(two.s, false); await next(two.t); await take(two.s); await pass(3 * MIN, two.t)
  check(!two.t.log.length, 'a robot on the daily pace gets none of these trades'); await two.s.trade('buy', 'BTC/USD'); await pass(3 * MIN, two.t); check(two.t.log.length === 1, 'and still gets the daily ones')
  check(await put(two.s, true) === 'every 15 minutes', 'moved over'); await pass(3 * MIN, two.t); check(!two.t.positions.length, 'what it held from the other pace is sold')
  await next(two.t); await take(two.s); await pass(3 * MIN, two.t); check(two.t.positions.length === 1, 'then it follows the new one'); await put(two.s, false); await pass(3 * MIN, two.t); check(!two.t.positions.length && !(await known(two.s)).on, 'and back again the same way')

  // MT5 was shut when they bought.
  const late = await working(); await put(late.s, true); late.t.mood = 'deaf'; await next(late.t); await take(late.s); await pass(13 * MIN, late.t); late.t.mood = ''; await pass(3 * MIN, late.t)
  check(!late.t.log.length && late.s.orders('BTC/USD')[0].state === 'missed', 'a trade from twelve minutes ago is left alone', late.s.orders('BTC/USD'))
  // Never real money, whoever asks.
  await late.s.db.patch(late.s.row()._id, { fast: undefined, real: { stop: 20, limit: 1000, made: 0 } })
  check(/Only for demo/.test(await put(late.s, true)), 'a real account can’t be put on it'); await late.s.db.patch(late.s.row()._id, { fast: true }); await next(late.t); const n = late.s.orders().length
  await late.s.as(undefined, 'follow', { fast: true, trades: [{ id: 'fast x', symbol: 'BTC/USD', market: 'major', side: 'buy', at: now, share: 0.2 }] })
  check(late.s.orders().length === n && !(await known(late.s)).on, 'and even one marked so by mistake gets nothing')
}

console.log('More markets, for practice accounts')
{
  const day = (n = 0) => (Math.floor(now / 86_400_000) + n) * 86_400_000
  /** 300 days up to today. `last`: the closes of the newest days, today's included. */
  const feed = (symbol: string, last: number[], price: number, start = 100, step = 0.5) => {
    const c = Array.from({ length: 300 - last.length }, (_, i) => start + i * step).concat(last)
    return { symbol, price, bars: JSON.stringify(c.map((x, i) => { const o = i ? c[i - 1] : x; return [day(i - 299), o, Math.max(o, x) + 0.2, Math.min(o, x) - 0.2, x] })) }
  }
  const take = async (s: Server, feeds: Row[]) => { const r = await (wide.take as any)._handler(s.ctx(), { feeds }); while (s.jobs.length) { const j = s.jobs.shift()!; await s.ctx().runMutation(j.ref, j.args) } return r }
  const waiting = (s: Server) => (wide.waiting as any)._handler(s.ctx(), {})
  const on = async (owner = 'ann', more: Partial<Terminal> = {}) => {
    const w = await working(more); Object.assign(w.t.price, { AAVEUSDm: 95, US500m: 240, USOILm: 80, DE30m: 26_000 })
    w.s.jobs = []; await w.s.as(undefined, 'pace', { owner, fast: true }); const asked = w.s.jobs.map(j => getFunctionName(j.ref)); w.s.jobs = []; await pass(3 * MIN, w.t)
    return { ...w, asked }
  }
  const { s, t, asked } = await on(), offered = () => s.row().offered.map((o: Row) => o.symbol)
  check(asked.includes('wide:tick') && ['AAVE/USD', 'US500', 'USOIL', 'BTC/USD', 'AAPL'].every(x => offered().includes(x)) && !offered().some((x: string) => /DE30/.test(x)), 'put on the practice pace, its broker is asked again, and the new markets are found', offered())
  check((await waiting(s)).length === 36, 'on a weekday all 36 wait their turn')
  const was = now; now = Date.UTC(2027, 0, 9, 12); check((await waiting(s)).length === 10, 'at the weekend only the coins do'); now = was

  // Aave has been climbing; the S&P is climbing and has just dipped for two days; oil is doing nothing.
  const flat = feed('USOIL', [], 80, 80, 0), r = await take(s, [feed('AAVE/USD', [], 97, 50, 0.15), feed('US500', [241, 236, 236], 236), flat]); t.price.US500m = 236; await pass(3 * MIN, t)
  check(/buy AAVE\/USD, buy US500/.test(r) && t.positions.length === 2 && t.positions.every(p => t.worth(p) <= 10_000 && t.worth(p) > 1_000), 'the trend and the dip are bought, oil isn’t, and each is a tenth of the account at most', [r, t.positions.map(p => [p.symbol, t.worth(p)])])
  const book = () => unpack(s.db.all('wideDesk')[0].state), first = book().fills.find(x => x.symbol === 'AAVE/USD')!
  check(Math.abs(first.price / 97 - 1) < 0.01, 'a day already open is joined at today’s price, not at its opening one', first.price)
  check((await waiting(s)).length === 33 && /^0 markets/.test(await take(s, [feed('US500', [241, 236, 236], 236)])), 'no market is dealt with twice in a day')
  check(!/AAVE|US500/.test(JSON.stringify(s.db.all('deskRecord'))), 'the public record hears nothing of it')
  t.blind = true; await pass(7 * MIN, t); t.blind = false; await pass(3 * MIN, t); check(t.positions.length === 2, 'a trade that vanished and came back is kept')
  await s.trade('sell', 'BTC/USD'); await s.trade('buy', 'AAPL', 0.1); await pass(3 * MIN, t); check(t.positions.length === 3, 'the daily agents’ shares still arrive beside them')

  // The next day: the S&P is back over its average, Aave goes on climbing.
  now += 24 * HOUR; t.next = now; t.price.US500m = 246; const next = await take(s, [feed('AAVE/USD', [], 95, 50, 0.15), feed('US500', [241, 236, 236, 245, 246], 246)]); await pass(3 * MIN, t)
  check(/sell US500/.test(next) && !/AAVE/.test(next) && !t.positions.some(p => p.symbol === 'US500m') && t.positions.some(p => p.symbol === 'AAVEUSDm'), 'the next day it sells what’s due and keeps the rest', [next, t.log])

  // Prices that don't match the broker's.
  const odd = await on(); odd.t.price.US500m = 246; odd.t.price.USOILm = 85; await take(odd.s, [feed('US500', [241, 236, 236], 236), feed('USOIL', [82, 80, 80], 80, 36, 0.16)]); await pass(4 * MIN, odd.t)
  check(!odd.t.positions.some(p => p.symbol === 'US500m') && odd.t.positions.some(p => p.symbol === 'USOILm'), 'an index 4% from ours isn’t bought; oil 6% away is, as brokers mean different months', odd.s.orders().map((o: Row) => [o.symbol, o.state, o.why]))

  // The broker's smallest trade is bigger than the agents' size: taken up to 15% of the account, and no further.
  for (const [balance, bought] of [[20_000, true], [12_000, false]] as const) {
    const big = await on('ann', { balance }); LOT.US500m = 1000; big.t.price.US500m = 236; await pass(2 * MIN, big.t); await take(big.s, [feed('US500', [241, 236, 236], 236)]); await pass(4 * MIN, big.t); LOT.US500m = 1
    check(big.t.log.some(l => l === 'buy US500m 0.01') === bought && (bought || /smallest trade/.test(big.s.orders('US500')[0].why)), bought ? 'a smallest trade of 12% of the account is taken' : 'one of 20% isn’t', [big.t.log, big.s.orders('US500')])
  }

  // Shut for the weekend.
  const shut = await on(); shut.t.shut.add('AAVEUSDm'); await take(shut.s, [feed('AAVE/USD', [], 95, 50, 0.15)]); await pass(30 * HOUR, shut.t)
  check(!shut.t.log.length && /waiting for your broker/.test(shut.s.orders('AAVE/USD')[0].why), 'a coin the broker has shut for the weekend waits'); shut.t.shut.clear(); await pass(3 * MIN, shut.t); check(shut.t.positions.length === 1 && !shut.s.orders('AAVE/USD')[0].why, 'and is bought when it opens', shut.s.orders('AAVE/USD'))
  const never = await on(); never.t.shut.add('AAVEUSDm'); await take(never.s, [feed('AAVE/USD', [], 95, 50, 0.15)]); await pass(55 * HOUR, never.t); never.t.shut.clear(); await pass(5 * MIN, never.t); check(!never.t.log.length && never.s.orders('AAVE/USD')[0].state === 'missed', 'but not for ever')

  const old = await on(); old.t.shut.add('AAVEUSDm'); old.t.price.AAVEUSDm = 150; await pass(2 * MIN, old.t); await take(old.s, [feed('AAVE/USD', [], 95, 50, 0.15)]); await pass(3 * MIN, old.t)
  check(!old.t.log.length && /stopped trading/.test(old.s.orders('AAVE/USD')[0].why) && old.s.orders('AAVE/USD')[0].state === 'missed', 'a coin the broker has abandoned, at an old price, is dropped at once', old.s.orders('AAVE/USD'))

  // Priced in euros and yen: only the new robot can put those in dollars.
  const dax = (last = 26_000) => feed('DE30', [last * 1.002, last * 0.982, last * 0.982], last * 0.982, last * 0.8, last * 0.00068), nik = () => { const l = 60_000; return feed('JP225', [l * 1.002, l * 0.982, l * 0.982], l * 0.982, l * 0.8, l * 0.00068) }
  const foreign = async (version: number, change: (x: Terminal) => void = () => {}) => {
    const w = await on('ann', { version }); Object.assign(w.t.price, { DE30m: 25_532, JP225m: 58_920, EURJPYm: 173 }); change(w.t); await w.s.db.patch(w.s.row()._id, { asked: undefined }); await pass(3 * MIN, w.t)
    await take(w.s, [dax(), nik()]); await pass(4 * MIN, w.t); return w
  }
  const older = await foreign(2); check(!older.s.row().offered.some((o: Row) => ['DE30', 'JP225', 'EUR/JPY'].includes(o.symbol)) && !older.t.log.length, 'an older robot is never offered what it can’t size')
  const newer = await foreign(3), worth = newer.t.positions.map(p => [p.symbol, Math.round(newer.t.worth(p))] as const)
  check(newer.s.row().offered.filter((o: Row) => ['DE30', 'JP225', 'EUR/JPY'].includes(o.symbol)).length === 3 && worth.length === 2 && worth.every(([, usd]) => usd > 1_000 && usd <= 10_000), 'the new one is, and German and Japanese indexes are bought at a tenth of the account at most, in dollars', [worth, newer.s.orders().map((o: Row) => [o.symbol, o.why])])
  await newer.s.db.patch(newer.s.row()._id, { asked: 2 }); await pass(3 * MIN, newer.t); check(newer.s.row().asked === 3, 'a robot that has been updated is asked for its broker’s list again')
  const wrong = await foreign(3, x => { x.tick.JP225m = 1 / 16_180 }); check(!wrong.t.log.some(l => /JP225/.test(l)) && wrong.t.log.some(l => /DE30/.test(l)) && /can’t be told in dollars/.test(wrong.s.orders('JP225')[0].why), 'a broker that says a yen is worth a hundredth of what it is isn’t believed', wrong.s.orders().map((o: Row) => [o.symbol, o.why]))
  const given = await foreign(3, x => { x.tick.JP225m = 1 }); check(given.t.log.some(l => /JP225/.test(l)) && given.t.positions.every(p => given.t.worth(p) <= 10_000), 'one that prices the Nikkei in dollars is')
  const gone = await foreign(3, x => { x.dead.add('DE30m') }); check(gone.s.orders('DE30')[0].state === 'ready', 'a market the broker won’t sell just now is waited for'); await pass(55 * HOUR, gone.t)
  check(!gone.t.log.some(l => /DE30/.test(l)) && /doesn’t let anyone buy/.test(gone.s.orders('DE30')[0].why), 'and dropped after a weekend of that')
  const slow = await foreign(3, x => { x.tick.JP225m = 0 }), early = slow.s.orders('JP225')[0].state; slow.t.tick = {}; await pass(3 * MIN, slow.t)
  check(early === 'ready' && slow.t.log.some(l => /JP225/.test(l)), 'a market whose dollar value isn’t known yet is bought once it is', slow.s.orders('JP225'))

  // Everybody else.
  const plain = await working(); Object.assign(plain.t.price, { AAVEUSDm: 95 }); await take(plain.s, [feed('AAVE/USD', [], 95, 50, 0.15)]); await pass(3 * MIN, plain.t)
  check(!plain.t.log.length && await waiting(plain.s) === null && !plain.s.row().offered.some((o: Row) => o.symbol === 'AAVE/USD'), 'a robot that isn’t on the practice pace gets none of it')
  const real = await on(); await real.s.db.patch(real.s.row()._id, { real: { stop: 20, limit: 1000, made: 0 } }); await take(real.s, [feed('AAVE/USD', [], 95, 50, 0.15)])
  check(!real.s.orders('AAVE/USD').length && await waiting(real.s) === null, 'nor does a real account, even one marked so by mistake')
  await s.as(undefined, 'pace', { owner: 'ann', fast: false }); s.jobs = []; await pass(4 * MIN, t); check(t.positions.length === 1 && t.positions[0].symbol === 'AAPLm', 'taken off the pace, what it held from it is sold, and the shares stay', t.positions)
}

console.log('Paying for it')
{
  const { s, t } = await working(); await s.trade('buy', 'EUR/USD'); await pass(2 * MIN, t)
  check(t.positions.length === 1 && !s.db.all('plans').length, 'while it’s free, nobody has a plan and it buys')
  await s.db.insert('settings', { key: 'plan', value: 'on' }); await pass(2 * MIN, t)
  check(s.db.all('plans')[0]?.until > now + 13 * 24 * HOUR && /Working/.test(t.said) && !/free days/.test(t.said), 'once it isn’t, 14 free days start at the next call', t.said)
  await s.trade('buy', 'BTC/USD'); await pass(2 * MIN, t); check(t.positions.length === 2, 'and it still buys')
  now += 12 * 24 * HOUR; t.next = now; await pass(2 * MIN, t); check(/Your free days end in 2 days/.test(t.said), 'near the end MT5 says so', t.said)
  now += 2 * 24 * HOUR; t.next = now; await pass(2 * MIN, t); await s.trade('buy', 'AAPL'); await pass(3 * MIN, t)
  check(t.positions.length === 2 && /free days have ended/.test(t.said) && s.orders('AAPL')[0].why === 'your free days had ended', 'after that it buys nothing new, and says why', [t.said, s.orders('AAPL')[0]])
  await s.holds([]); await s.trade('sell', 'EUR/USD'); await pass(3 * MIN, t)
  check(t.positions.length === 1 && s.orders('EUR/USD')[0].state === 'closed', 'but what it holds is still sold')
  const p = s.db.all('plans')[0]; await s.db.patch(p._id, { until: now + 30 * 24 * HOUR, paid: 1 }); await s.trade('buy', 'XAU/USD', 0.25); await pass(3 * MIN, t)
  check(/^Working/.test(t.said) && s.orders('AAPL')[0].state === 'missed', 'paid again, it works again, without the trades it missed', t.said)
  await s.as('ann', 'leave'); await s.as('ann', 'start', { hash: await fingerprint(KEYS[3]), markets: ALL, agreed: true }); check(s.db.all('plans').length === 1, 'removing the robot and starting over gives no new free days')
}

console.log('Real money')
{
  const good = async (more: Partial<Terminal> = {}, stop = 10) => {
    const s = await new Server().open('on'); await s.db.insert('settings', { key: 'realMt5', value: 'ann' })
    const r = await s.as('ann', 'start', { hash: await fingerprint(KEYS[0]), markets: ALL, agreed: true, stop }), t = Object.assign(new Terminal(s, KEYS[0]), { kind: 'real', limit: 20_000 }, more); t.next = now; await pass(2 * MIN, t)
    return { s, t, r }
  }
  const shut = await new Server().open('on'), go = { hash: await fingerprint(KEYS[0]), markets: ALL, agreed: true, stop: 10 }
  check(/aren’t open/.test((await shut.as('ann', 'start', go)).problem) && (await shut.as('ann', 'mine')).real === false, 'shut unless it’s opened, even with the demo open to everyone')
  await shut.db.insert('settings', { key: 'realMt5', value: 'on' }); check(/aren’t open/.test((await shut.as('ann', 'start', go)).problem), '“on” in the database isn’t enough: the agents’ record has to pass as well')
  await shut.db.patch(shut.db.all('settings').find(x => x.key === 'realMt5')!._id, { value: 'ann' })
  check(!!(await shut.as('ann', 'start', { ...go, stop: 95 })).problem && !!(await shut.as('ann', 'start', { ...go, agreed: false })).problem && /aren’t open/.test((await shut.as('bob', 'start', { ...go, hash: await fingerprint(KEYS[1]) })).problem), 'it needs a real loss limit and a yes, from the one person it’s open to')

  const { s: ds, t: dt } = await working({ kind: 'real', limit: 5000 }); await ds.trade('buy', 'EUR/USD'); await pass(5 * MIN, dt)
  check(!dt.log.length && /set the robot up for one/.test(dt.said) && !ds.row().on, 'a robot set up for a demo never trades real money, whatever MT5 allows', dt.said)
  const wrong = await good({ kind: 'demo' }); await wrong.s.trade('buy', 'EUR/USD'); await pass(5 * MIN, wrong.t); check(!wrong.t.log.length && /isn’t one/.test(wrong.t.said), 'nor the other way round')
  const old = await good({ version: 1 }); check(/too old for real money/.test(old.t.said) && !old.s.row().on, 'last month’s robot is told to update')

  const no = await good({ limit: 0 }); await no.s.trade('buy', 'EUR/USD'); await pass(5 * MIN, no.t)
  check(!no.t.log.length && /RealMoney/.test(no.t.said) && !no.s.row().offered && !JSON.stringify(no.t.report()).includes('SYMBOLS'), 'without an amount in MT5 it does nothing, and tells us nothing', no.t.said)

  const { s, t } = await good(); await s.trade('buy', 'EUR/USD', 0.2); await pass(3 * MIN, t)
  check(t.log.join() === 'buy EURUSDm 0.03' && s.orders()[0].units === 3000 && Math.abs(t.stops[0] - 1.07 * 0.75) < 1e-9, 'with both yeses it buys, sized from the $20,000 allowed and not the $100,000 there, with a far stop at the broker', [t.log, t.stops])
  check((await s.as('ann', 'mine')).robot.real.limit === 20_000 && !/account"|hash/.test(JSON.stringify(await s.as('ann', 'mine'))), 'the page knows the amount')
  t.profit = -1999; await pass(3 * MIN, t); check(t.positions.length === 1 && !s.row().halted, 'just inside the limit it carries on')
  await s.trade('buy', 'BTC/USD', 0.25); t.profit = -1000; await pass(3 * MIN, t)
  check(!t.positions.length && s.row().halted === 'loss' && /lost 10%/.test(t.said) && /have stopped|are selling/.test(t.said), 'at 10% down, open trades together, everything is sold', [t.said, t.log, s.orders()])
  check(s.row().real.made === -2000, 'and the loss is written down once', s.row().real)
  const n = t.log.length; await s.trade('buy', 'AAPL'); await pass(10 * MIN, t); await s.db.insert('robotOrders', { robot: s.row()._id, fill: 'stray', symbol: 'AAPL', market: 'stock', share: 0.2, at: now, tag: 'strayaaa', sell: false, state: 'ready' }); await pass(5 * MIN, t); check(t.log.length === n, 'nothing is bought after that, not even a stray order'); await s.db.patch(s.orders('AAPL')[0]._id, { state: 'missed' })
  t.profit = 0; await s.as('ann', 'resume'); await s.trade('buy', 'XAU/USD', 0.25, now, 'g'); await s.trade('buy', 'EUR/USD', 0.2, now, 'e2'); await pass(5 * MIN, t)
  check(!s.row().halted && s.row().real.made === 0 && s.orders('EUR/USD').length === 2 && s.orders('EUR/USD')[1].state === 'open', 'until its owner starts it again, and the limit counts from there', s.orders('EUR/USD'))
  await s.as('ann', 'quit'); check(/still being sold/.test((await s.as('ann', 'resume')).problem), '“sell everything” can’t be undone halfway'); await pass(4 * MIN, t)
  check(!t.positions.length && s.row().halted === 'you' && /You stopped it/.test(t.said), 'and it sells everything within minutes', [t.said, s.orders()])
}
{
  // Winning, losing, and closed by hand: only what's lost comes off what they work with.
  const s = await new Server().open('on'); await s.db.insert('settings', { key: 'realMt5', value: 'ann' }); await s.as('ann', 'start', { hash: await fingerprint(KEYS[0]), markets: ALL, agreed: true, stop: 30 })
  const t = Object.assign(new Terminal(s, KEYS[0]), { kind: 'real', limit: 20_000 }); t.next = now; await pass(2 * MIN, t)
  t.profit = -2000; await s.trade('buy', 'BTC/USD', 0.25); await pass(3 * MIN, t); await s.trade('sell', 'BTC/USD'); await pass(4 * MIN, t)
  t.profit = 5; await s.trade('buy', 'BTC/USD', 0.25, now, 'b2'); await pass(3 * MIN, t)
  check(t.log[2] === 'buy BTCUSDm 0.09', 'after losing $2,000 they work with $18,000', t.log)
  await s.holds(['BTC/USD']); t.blind = true; await pass(12 * MIN, t); const gone = s.row().real.made; t.blind = false; await pass(3 * MIN, t)
  check(gone === -1995 && s.row().real.made === -2000 && s.orders('BTC/USD')[1].state === 'open', 'a trade that vanishes is counted, and uncounted if it comes back', [gone, s.row().real])
  // Real money is switched off for everyone while they hold something.
  const flag = s.db.all('settings').find(x => x.key === 'realMt5')!; await s.db.patch(flag._id, { value: 'off' }); await s.trade('buy', 'EUR/USD'); await pass(4 * MIN, t)
  check(t.positions.length === 1 && /stopped buying with real money/.test(t.said), 'switched off by us, nothing new is bought', t.said); await s.trade('sell', 'BTC/USD'); await pass(4 * MIN, t); check(!t.positions.length, 'and what’s held is still sold')
  await s.db.patch(flag._id, { value: 'ann' }); await s.trade('buy', 'EUR/USD', 0.2, now, 'z'); await pass(3 * MIN, t); t.limit = 0; await pass(2 * MIN, t); const kept = t.positions.length; await s.trade('buy', 'AAPL'); await s.trade('sell', 'EUR/USD'); await pass(5 * MIN, t)
  check(kept === 1 && !t.positions.length && !t.log.some(l => /AAPL/.test(l)), 'take the amount away in MT5: nothing new is bought, and what’s open is still looked after', [t.log, t.said])
}
{
  // Our server is hacked and orders far too much. The robot's own ceiling holds.
  const s = await new Server().open('on'), t = Object.assign(new Terminal(s, KEYS[0]), { kind: 'real', limit: 1000 }); for (let i = 0; i < 9; i++) t.buy('aaaaaaa' + 'bcdefghjk'[i], 'AAPLm', 0.01, 1e9)
  t.buy('zzzzzzzz', 'BTCUSDm', 1, 1e9); check(t.positions.reduce((a, p) => a + t.worth(p), 0) <= 1000 && t.refused.every(r => /\|(5|1)$/.test(r)), 'even told to, it never holds more than the amount typed in MT5')
}

console.log('Gold by the hour')
{
  const { s, t } = await working({ version: 4 }), body = () => t.report(), ask = async () => { now += MIN; const r = await s.call(KEYS[0], body()); return r.text.split('\n').filter(l => l.startsWith('GOLD')).join() }
  check(await ask() === '' && (await s.as('ann', 'mine')).robot.canGold === true, 'off until somebody turns it on')
  await s.as('ann', 'gold', { on: true }); check(await ask() === 'GOLD|XAUUSDm|0.01|0.25|1|0.25', 'on: gold’s name at this broker, 1% a trade, and how far each rule is trusted')
  await s.db.insert('goldDesk', { state: JSON.stringify({ ...openBook(0), past: { open: Array(30).fill(1), night: Array(30).fill(-1), trend: [] } }), at: 0 }); check(await ask() === 'GOLD|XAUUSDm|0.01|1|0.25|1', 'trust follows the results as they change')
  now += MIN; const r = await s.call(KEYS[0], body() + 'GHELD|7|0|1|0.07|3650|12.5\nGDONE|6|2|-1|0.02|3700|3650|100|1798000000\n'), g = (await s.as('ann', 'mine')).robot.gold
  check(r.status === 200 && g.held[0].play === 'open' && g.done[0].pnl === 100 && !s.orders().length, 'its trades reach the page, and never the agents’ own list', g)
  now += MIN; await s.call(KEYS[0], body() + 'GWHY|1|27|2700\n'); now += 5 * MIN; await ask(); const why = (await s.as('ann', 'mine')).robot.gold.why; now += 25 * 60 * MIN; await ask(); check(/too small/.test(why) && !(await s.as('ann', 'mine')).robot.gold.why, 'why a trade was refused stays up for a day', why)
  await s.as('ann', 'rest', { on: true }); check(/^GOLD\|XAUUSDm\|0\|/.test(await ask()), 'paused: it risks nothing, and still looks after what’s open'); await s.as('ann', 'rest', { on: false })
  await s.as('ann', 'gold', { on: false }); check(await ask() === 'GOLDOUT', 'off: it’s told to close them'); await s.as('ann', 'gold', { on: true })
  await s.as('ann', 'quit'); check(await ask() === 'GOLDOUT', '“sell everything” closes gold as well'); await s.as('ann', 'resume')
  t.version = 3; check(await ask() === '' && (await s.as('ann', 'mine')).robot.version === 3, 'an older robot is never told, and the page can say so'); t.version = 4
  await s.db.patch(s.row()._id, { real: { stop: 20, limit: 1000, made: 0 } }); t.kind = 'real'; t.limit = 1000
  check(await ask() === '' && /demo accounts only/.test((await s.as('ann', 'gold', { on: true })).problem), 'a real account is never told, even one marked so by mistake')
  check(await s.as(undefined, 'gold', { on: true }).then(() => false, () => true) && /Set up/.test((await s.as('bob', 'gold', { on: true })).problem), 'only its owner can turn it on')
}

console.log('The robot’s own file')
{
  const code = readFileSync(new URL('../public/robot/SOLSENSE.mq5', import.meta.url), 'utf8'), source = readFileSync(new URL('../convex/robot.ts', import.meta.url), 'utf8')
  check(!/[^\x00-\x7f]/.test(code), 'plain letters only, so MetaEditor reads it the same everywhere')
  check(['OK', 'SAY', 'STOP', 'NAMES', 'WATCH', 'BUY', 'SELL', 'GOLD', 'GOLDOUT'].every(w => (code.includes(`"${w}"`) || code.includes(`"${w}|"`)) && source.includes(w)), 'it knows every word the server says')
  check(['HELLO|', 'ACCOUNT|', 'SYMBOLS', 'PRICE|', 'HELD|', 'DONE|', 'NO|', 'GHELD|', 'GDONE|', 'GWHY|'].every(w => code.includes(`"${w}`)), 'and says every word the server listens for')
  check((code.match(/WebRequest\(/g) ?? []).length === 1 && code.includes('#define HOME     "https://arcsense.site"') && !/#import|ShellExecute|FileOpen|SendMail|SendFTP/.test(code), 'it calls arcsense.site and nothing else, and loads no outside code')
  const file = (f: string) => readFileSync(new URL('../public/robot/' + f, import.meta.url)), sha = (x: string | Buffer) => createHash('sha256').update(x).digest('hex'), built = file('built.txt').toString()
  check(built.includes('mq5 ' + sha(code.replace(/\r/g, ''))) && built.includes('ex5 ' + sha(file('SOLSENSE.ex5'))), 'the file people download was built from this very code')
  check(/if\(Private\(\)\)\s+return r;/.test(code) && /return !Private\(\) &&/.test(code) && (code.match(/^input /gm) ?? []).length === 2 && /input double RealMoney = 0;/.test(code), 'on a real account it’s silent and still until an amount is typed')
  check(code.indexOf('SYMBOL_CURRENCY_PROFIT) == "USD"') < code.indexOf('SYMBOL_CURRENCY_BASE) == "USD"') && /BASE\) == "USD" && \(mode == SYMBOL_CALC_MODE_FOREX/.test(code), 'a share or an index is worth its price in the robot’s own check, even at a broker that calls its base currency USD')
  check(/worth \/ step \* price/.test(code) && /held \+ lots \* each > money/.test(code) && /money = MathMin\(money, RealMoney\)/.test(code) && /trade\.Buy\(lots, symbol, 0, stop, 0,/.test(code), 'the ceiling and the far stop are in the robot itself')
}

Date.now = realNow
console.log(fails ? `\n${fails} failed` : '\nAll passed')
process.exit(fails ? 1 : 0)
