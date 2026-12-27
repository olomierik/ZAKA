// All-day practice accounts: the sums (src/core/follow.ts), and the real server code (convex/practice.ts, fast.ts, wide.ts)
// against a database in memory. Nothing is sent anywhere.
//   bun scripts/test-soldex-practice.ts
import * as fast from '../convex/fast'
import * as practice from '../convex/practice'
import * as wide from '../convex/wide'
import { openDays, pack, unpack } from '../src/core/daily'
import { practiceOf, type Joined, type PracticeFill } from '../src/core/follow'

let fails = 0
const check = (ok: boolean, msg: string, more?: unknown) => { if (!ok) fails++; console.log(ok ? '  ✓' : '  ✗', msg, ok || more === undefined ? '' : JSON.stringify(more).slice(0, 600)) }
const near = (a: number, b: number, by = 0.01) => Math.abs(a - b) <= by
type Row = Record<string, any>
const MIN = 60_000, HOUR = 60 * MIN, DAY = 24 * HOUR
let now = Date.UTC(2027, 0, 5, 12, 1)
const realNow = Date.now
Date.now = () => now

console.log('The sums')
{
  const T = now, fill = (side: 'buy' | 'sell', symbol: string, price: number, at: number, share = 0.25, more: Partial<PracticeFill> = {}): PracticeFill => ({ id: `${symbol}${at}${side}`, symbol, group: 'coin', side, price, share: side === 'buy' ? share : 0, night: 0, at, why: 'x', ...more })
  const a = { start: 1000, began: T, groups: ['coin', 'index'], joined: [] as Joined[] }
  const one = practiceOf(a, [fill('buy', 'A', 100, T + 1), fill('sell', 'A', 110, T + 2)], {}, T + 9)
  check(near(one.worth, 1025) && near(one.done[0].made, 25) && one.line.join() === '1000,1025,1025', 'a quarter in, up 10%: up 2.5%', one)
  const open = practiceOf(a, [fill('buy', 'A', 100, T + 1)], { A: 90 }, T + 9)
  check(near(open.worth, 975) && near(open.cash, 750) && near(open.held[0].made, -25), 'what’s held counts at today’s price', open)
  check(near(practiceOf(a, [fill('buy', 'A', 100, T + 1)], {}, T + 9).worth, 1000), 'with no price it counts at what it cost')
  check(practiceOf(a, [fill('buy', 'A', 100, T - 1), fill('sell', 'A', 200, T + 1)], {}, T + 9).worth === 1000, 'trades from before it began don’t count, nor does selling what it never had')
  const joined: Joined[] = [{ symbol: 'A', group: 'coin', price: 100, share: 0.25, night: 0, why: 'x' }], j = practiceOf({ ...a, joined }, [fill('sell', 'A', 120, T + 1)], {}, T + 9)
  check(near(j.worth, 1050) && j.done[0].joined, 'it joins what the agents held, at the price of that moment', j)
  check(practiceOf({ ...a, groups: ['index'], joined }, [fill('buy', 'B', 100, T + 1)], {}, T + 9).held.length === 0, 'only in the markets it picked')
  const many = practiceOf(a, Array.from({ length: 12 }, (_, i) => fill('buy', 'S' + i, 100, T + i, 0.3)), {}, T + 99)
  check(many.cash >= 0 && near(many.worth, 1000) && many.held.length === 4, 'it never borrows', [many.cash, many.held.length])
  const night = practiceOf(a, [fill('buy', 'A', 100, T, 0.25, { night: 0.2 })], { A: 100 }, T + 36 * DAY)
  check(near(night.worth, 1000 - 250 * 0.2 / 10), 'holding for 36 days at 20% a year costs 2%', night.worth)
  const swapped = practiceOf(a, [fill('buy', 'A', 50, T + 5), fill('sell', 'A', 100, T + 5), fill('buy', 'A', 100, T + 1)], { A: 50 }, T + 9)
  check(swapped.done.length === 1 && swapped.held.length === 1 && near(swapped.done[0].made, 0), 'sold and bought again in the same moment, in any order they arrive', swapped)
  check(practiceOf(a, [fill('buy', 'A', 0, T + 1), fill('buy', 'B', NaN, T + 2), fill('buy', 'C', 100, T + 3, 5)], {}, T + 9).held.every(h => h.put <= 300), 'nonsense prices are left out, and no trade is over 30%')
  // Any order of trades: the money always adds up.
  let bad = 0
  for (let r = 0; r < 300; r++) {
    const fills = Array.from({ length: 60 }, (_, i) => fill(Math.random() < 0.55 ? 'buy' : 'sell', 'ABCDEFGH'[Math.floor(Math.random() * 8)], 50 + Math.random() * 100, T + i, Math.random() * 0.3))
    const p = practiceOf(a, fills, { A: 80, B: 120 }, T + 99), sum = 1000 + p.done.reduce((s, d) => s + d.made, 0) + p.held.reduce((s, h) => s + h.made, 0)
    if (!near(p.worth, sum, 1e-6) || p.cash < -1e-9 || p.line.length !== p.done.length + 2) bad++
  }
  check(!bad, 'over 300 made-up histories, what it’s worth is its start plus every result', bad)
}

class Db {
  rows = new Map<string, Row>(); n = 0
  all(table: string) { return [...this.rows.values()].filter(r => r._id.startsWith(table + ':')) }
  async insert(table: string, doc: Row) { const _id = `${table}:${++this.n}`; this.rows.set(_id, { ...structuredClone(doc), _id, _creationTime: now }); return _id }
  async patch(id: string, c: Row) { const r = this.rows.get(id)!; for (const [k, x] of Object.entries(c)) if (x === undefined) delete r[k]; else r[k] = structuredClone(x) }
  async replace(id: string, doc: Row) { this.rows.set(id, { ...structuredClone(doc), _id: id, _creationTime: this.rows.get(id)!._creationTime }) }
  async delete(id: string) { this.rows.delete(id) }
  query(table: string) {
    const tests: ((r: Row) => boolean)[] = []; let down = false
    const q: any = { eq: (k: string, x: unknown) => { tests.push(r => r[k] === x); return q }, gte: (k: string, x: number) => { tests.push(r => r[k] >= x); return q } }
    const list = () => { const l = this.all(table).filter(r => tests.every(t => t(r))).map(r => structuredClone(r)); return down ? l.reverse() : l }
    const out: any = { withIndex: (_: string, f?: (x: any) => unknown) => { f?.(q); return out }, order: (o: string) => { down = o === 'desc'; return out }, take: async (n: number) => list().slice(0, n), collect: async () => list(), first: async () => list()[0] ?? null, unique: async () => list()[0] ?? null }
    return out
  }
}
class Server {
  db = new Db(); robots: Row[] = []
  ctx(user?: string): any { return { db: this.db, auth: { getUserIdentity: async () => (user ? { tokenIdentifier: user } : null) }, scheduler: { runAfter: async (_: number, _f: any, a: Row) => { this.robots.push(a) } } } }
  as(user: string | undefined, fn: keyof typeof practice, args: Row = {}): Promise<any> { return (practice as any)[fn]._handler(this.ctx(user), args) }
  run(f: any, args: Row = {}): Promise<any> { return f._handler(this.ctx(), args) }
}
const Q = fast.STEP, quarter = () => Math.floor(now / Q) * Q
const quarters = (fall = 0) => ['BTC/USD', 'ETH/USD'].map(symbol => ({ symbol, bars: JSON.stringify(Array.from({ length: 299 }, (_, i) => { const p = 49_000 + i - Math.max(0, i - 298 + fall) * 60; return [quarter() - (298 - i) * Q, p, p + 5, p - 5, p] })) }))
const today = (n = 0) => (Math.floor(now / DAY) + n) * DAY
const days = (symbol: string, price: number, from: number, step: number) => ({ symbol, price, bars: JSON.stringify(Array.from({ length: 300 }, (_, i) => { const c = from + i * step; return [today(i - 299), c, c + 0.2, c - 0.2, c] })) })
const ALL = ['coin', 'index', 'oil', 'silver', 'currency']

console.log('Opening and starting')
{
  const s = new Server(), go = { start: 1000, groups: ALL }
  check(/isn’t open/.test((await s.as('ann', 'begin', go)).problem) && (await s.as('ann', 'mine')).open === false && await s.as(undefined, 'latest') === null && await s.as(undefined, 'story') === null, 'shut until it’s opened')
  check((await s.run(fast.known)).on === false && await s.run(wide.waiting) === null, 'and then the practice books don’t run')
  await s.as(undefined, 'open', { to: 'on' })
  check((await s.run(fast.known)).on && (await s.run(wide.waiting)).length === 36, 'opened, they run with nobody’s MT5 needed')
  check(await s.as(undefined, 'begin', go).then(() => '', (e: Error) => e.message) === 'Sign in first', 'only for somebody signed in')
  for (const [bad, why] of [[{ ...go, start: 50 }, 'too little'], [{ ...go, start: 1e9 }, 'too much'], [{ ...go, start: NaN }, 'not a number'], [{ ...go, groups: [] }, 'no market']] as const) check(!!(await s.as('ann', 'begin', bad)).problem && !s.db.all('practices').length, `refused: ${why}`)
  check((await s.as('ann', 'begin', go)).problem === null && s.db.all('practices')[0].joined.length === 0, 'with no trades yet it starts with cash')
}

console.log('Following the agents')
{
  const s = new Server(); await s.as(undefined, 'open', { to: 'on' }); await s.db.insert('deskNow', { prices: { 'BTC/USD': 49_300, 'ETH/USD': 49_300 }, at: now })
  await s.as('ann', 'begin', { start: 1000, groups: ALL })
  const first = await s.run(fast.take, { feeds: quarters() }), of = async (who: string, at = now) => { const m = await s.as(who, 'mine'); return practiceOf(m.account, m.fills, m.prices, at) }
  // Ann began at 12:01; the trade is the 12:00 one.
  check(/buy BTC/.test(first) && s.db.all('practiceFills').length === 2, 'the agents buy, and it’s kept', first); check((await of('ann')).held.length === 0, 'a trade from a minute before an account began isn’t its own')
  await s.as('bob', 'begin', { start: 1000, groups: ALL }); const bob = await of('bob')
  check(bob.held.length === 2 && bob.held.every(h => h.joined && near(h.put, 250, 1)) && near(bob.worth, 1000, 1), 'somebody who starts now joins both, at today’s price', bob)
  const open = JSON.parse(quarters()[0].bars).at(-1)[1], f = s.db.all('practiceFills')[0]
  check(near(f.price / open, 1.0003, 1e-9) && f.why === 'It’s been climbing for hours', 'the price has a broker’s spread in it, and says why', f)
  now += Q; await s.as('ann', 'begin', { start: 500, groups: ['index'] }); const sold = await s.run(fast.take, { feeds: quarters(8) }); await s.db.patch(s.db.all('deskNow')[0]._id, { at: now })
  const b2 = await of('bob'); check(/sell BTC/.test(sold) && b2.held.length === 0 && b2.done.length === 2 && b2.done.every(d => d.made < 0) && b2.done[0].why === 'It stopped climbing', 'the agents sell, and so does Bob', b2)
  check((await of('ann')).worth === 500 && s.db.all('practices').find(r => r.owner === 'ann')!.restarts === 1, 'Ann started over with indexes only, so none of it is hers')
  check(await s.run(fast.take, { feeds: quarters(8) }) === 'nothing new' && s.db.all('practiceFills').length === 4, 'nothing is kept twice')

  // The once-a-day markets.
  const w = await s.run(wide.take, { feeds: [days('SOL/USD', 95, 50, 0.15), days('US500', 100, 100, 0)] }); check(/buy SOL/.test(w), 'a once-a-day coin is bought', w)
  const b3 = await of('bob'); check(b3.held.length === 1 && b3.held[0].symbol === 'SOL/USD' && b3.held[0].put < 110 && b3.held[0].night === 0.2 && b3.held[0].why === 'It’s been climbing for a month', 'Bob has it too, small, and pays for the nights', b3)
  check((await s.run(wide.holding)).join() === 'SOL/USD', 'its price is read again while it’s held')
  await s.run(wide.take, { feeds: [days('SOL/USD', 120, 50, 0.15)] }); const b4 = await of('bob'); check(b4.held[0].price === 120 && b4.made > b3.made, 'and what it’s worth follows', b4.held)
  const was = now; now = Date.UTC(2027, 0, 9, 12); check((await s.run(wide.holding)).join() === 'SOL/USD', 'coins at weekends too'); now = was

  const seen = JSON.stringify(await s.as('bob', 'mine')) + JSON.stringify(await s.as(undefined, 'latest'))
  check(!/"owner"|ann|_id/.test(seen) && (await s.as('eve', 'mine')).account === null && (await s.as('eve', 'mine')).fills.length === 0, 'nobody sees anybody else’s, or an account’s name')
  check((await s.as(undefined, 'latest')).trades.length === 5, 'anybody can see the agents’ newest trades')
  const seenNow = await s.as(undefined, 'latest'), sale = seenNow.trades.find((t: Row) => t.side === 'sell' && t.symbol === 'BTC/USD'), rows = s.db.all('practiceFills').filter(r => r.symbol === 'BTC/USD')
  check(near(sale.made, (rows[1].price / rows[0].price - 1) * 100, 1e-9) && seenNow.trades.find((t: Row) => t.side === 'buy').made === null, 'each sale shows what it made, costs taken off', sale)
  check(seenNow.held.length === 1 && seenNow.held[0].symbol === 'SOL/USD' && seenNow.held[0].made > 20 && seenNow.held[0].why === 'It’s been climbing for a month' && seenNow.holds[0] === 'SOL/USD', 'what they hold shows how it’s doing', seenNow.held)
  check(seenNow.at === s.db.all('fastDesk')[0].at, 'and it says when they really last looked')
  const story = await s.as(undefined, 'story'), all = practiceOf({ start: 10_000, began: story.since, groups: ALL, joined: [] }, story.fills, story.prices, now)
  check(story.fills.length === 5 && story.since === Math.min(...story.fills.map((x: Row) => x.at)) && all.done.length === 2 && all.held.length === 1 && !/"owner"|_id/.test(JSON.stringify(story)), 'the record page has every trade since the first', all)
  const kept = JSON.stringify(s.db.all('practices').find(r => r.owner === 'bob'))
  check((await s.as('bob', 'begin', { start: 100, groups: ['oil'], first: true })).problem === null && JSON.stringify(s.db.all('practices').find(r => r.owner === 'bob')) === kept, 'a page that didn’t know about an account can’t start it over')
  check(!s.db.all('deskRecord').length, 'the public record hears nothing of it')

  // Old prices are never joined.
  now += 2 * HOUR; await s.as('cat', 'begin', { start: 1000, groups: ALL }); check((await of('cat')).held.length === 0, 'nobody joins at a price two hours old')
  await s.as('bob', 'stop'); check((await s.as('bob', 'mine')).account === null, 'closed means gone')
}

console.log('After a bad run')
{
  const s = new Server(); await s.as(undefined, 'open', { to: 'on' }); await s.run(fast.take, { feeds: quarters(8) })
  const row = s.db.all('fastDesk')[0], d = unpack(row.state); d.book.halted = 'down 20%'; d.book.cash = 7_900; d.book.equity = 7_900; await s.db.patch(row._id, { state: pack(d) })
  now += Q; const r = await s.run(fast.take, { feeds: quarters() }); check(/buy BTC/.test(r), 'the practice book starts again after its 20% stop, once it has sold everything', r)
  check(openDays().book.halted === null, 'and a new book isn’t stopped')
  // What's read every quarter stays small, and finding out what's dealt with doesn't read the book.
  const lease = s.db.all('leases').find(r => r.key === 'fast-quarter')!, done = (await s.run(fast.known)).day, kept = unpack(s.db.all('fastDesk')[0].state).done
  check(lease.count === done && done === kept['BTC/USD'] && done === kept['ETH/USD'], 'the quarter dealt with is kept on its own', [lease, done, kept])
  for (let i = 0; i < 130; i++) { now += Q; await s.run(fast.take, { feeds: quarters(i % 3 ? 0 : 8) }) }
  const state = s.db.all('fastDesk')[0].state as string, d2 = unpack(state)
  check(d2.equity.length <= 96 && d2.fills.length <= 24 && state.length < 24_000 && s.db.all('practiceFills').length > 96, 'after 130 more, the book is still small and every trade is kept elsewhere', [Object.entries(JSON.parse(state)).map(([k, x]) => k + JSON.stringify(x).length), s.db.all('practiceFills').length])
  check((await s.run(fast.known)).day === Math.floor(now / Q), 'and it’s up to date')
}

Date.now = realNow
console.log(fails ? `\n${fails} failed` : '\nAll passed')
process.exit(fails ? 1 : 0)
