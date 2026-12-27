// The seven agents on the server (convex/desk.ts), run against a database in memory and broken on purpose: late, missing,
// repeated and changed prices, broken books, other people's simulations. Nothing is sent anywhere.
//   bun scripts/test-soldex-desk.ts
import * as desk from '../convex/desk'
import { advance, asOf, DAY, openDays, pack, runDays, SINCE, TRADED, unpack, addDays, currencyDays, type History } from '../src/core/daily'
import type { Bar } from '../src/core/types'

let fails = 0
const check = (ok: boolean, msg: string, more?: unknown) => { if (!ok) fails++; console.log(ok ? '  ✓' : '  ✗', msg, ok || more === undefined ? '' : JSON.stringify(more).slice(0, 300)) }
type Row = Record<string, any>

/** As much of Convex's database as the desk uses. */
class Db {
  rows = new Map<string, Row>(); n = 0; reads: Record<string, number> = {}
  constructor(public clock: () => number) {}
  all(table: string) { return [...this.rows.values()].filter(r => r._id.startsWith(table + ':')) }
  async insert(table: string, doc: Row) { const _id = `${table}:${++this.n}`; this.rows.set(_id, { ...structuredClone(doc), _id, _creationTime: this.clock() }); return _id }
  async patch(id: string, change: Row) { Object.assign(this.rows.get(id)!, structuredClone(change)) }
  async replace(id: string, doc: Row) { this.rows.set(id, { ...structuredClone(doc), _id: id, _creationTime: this.rows.get(id)!._creationTime }) }
  async delete(id: string) { this.rows.delete(id) }
  query(table: string) {
    const tests: ((r: Row) => boolean)[] = []
    const q: any = { eq: (k: string, x: unknown) => { tests.push(r => r[k] === x); return q } }
    const list = () => { const l = this.all(table).filter(r => tests.every(t => t(r))); this.reads[table] = (this.reads[table] ?? 0) + l.length; return l.map(r => structuredClone(r)) }
    const out: any = {
      withIndex: (_: string, f?: (x: any) => unknown) => { f?.(q); return out }, take: async (n: number) => list().slice(0, n), first: async () => list()[0] ?? null, unique: async () => list()[0] ?? null,
      paginate: async ({ cursor, numItems }: { cursor: string | null; numItems: number }) => { const l = list(), from = Number(cursor ?? 0); return { page: l.slice(from, from + numItems), isDone: from + numItems >= l.length, continueCursor: String(from + numItems) } },
    }
    return out
  }
}

/** Made-up days for all 14 markets, the same every time: 300 before the record starts and 260 after. */
const BEFORE = 300, AFTER = 260
function made(seed: number, week: boolean, open: number): Bar[] {
  let s = seed * 7919, c = 100
  const r = () => (s = (s * 1664525 + 1013904223) >>> 0) / 2 ** 32, out: Bar[] = []
  for (let i = -BEFORE; i < AFTER; i++) {
    const t = SINCE + i * DAY, o = c * (1 + (r() - 0.5) * 0.004)
    c = o * (1 + 0.0008 + Math.sin(i / 23 + seed) * 0.006 + (r() - 0.5) * 0.03 - (r() < 0.02 ? 0.06 : 0))
    const w = new Date(t).getUTCDay()
    if (!week || w > 0 && w < 6) out.push({ t: t + open, o, h: Math.max(o, c) * 1.006, l: Math.min(o, c) * 0.994, c, v: 0 })
  }
  return out
}
const ALL: History[] = TRADED.map((m, i) => ({ market: m.market, symbol: m.symbol, bars: made(i + 3, m.market !== 'major', m.market === 'stock' ? 14.5 * 3_600_000 : 0) }))
const small = (b: Bar[]) => JSON.stringify(b.map(x => [x.t, x.o, x.h, x.l, x.c]))

class Room {
  now = SINCE - 2 * DAY; db = new Db(() => this.now); jobs: { cursor: string | null }[] = []
  ctx(user?: string) { return { db: this.db, auth: { getUserIdentity: async () => (user ? { tokenIdentifier: user } : null) }, scheduler: { runAfter: async (_: number, __: unknown, args: any) => { this.jobs.push(args) } } } as any }
  call(f: any, args: Row, user?: string) { const real = Date.now; Date.now = () => this.now; return f._handler(this.ctx(user), args).finally(() => { Date.now = real }) }
  /** What the price services say at this moment. A day still going shows its open, and its latest price as its close. */
  feeds(days = 12, skip: string[] = []) {
    return ALL.filter(h => !skip.includes(h.symbol)).map(h => {
      const bars = h.bars.filter(b => b.t <= this.now).slice(-days).map((b, i, l) => {
        if (i < l.length - 1 || this.now >= b.t + 6 * 3_600_000) return b
        const c = (b.o + b.c) / 2; return { ...b, c, h: Math.max(b.o, c), l: Math.min(b.o, c) }
      })
      return { market: h.market, symbol: h.symbol, bars: small(bars), price: bars[bars.length - 1].c, at: this.now }
    })
  }
  async tick(days?: number, skip?: string[]) {
    const r = await this.call(desk.take, { feeds: this.feeds(days, skip) })
    while (this.jobs.length) await this.call(desk.people, this.jobs.shift()!)
    return r
  }
  sims() { return this.db.all('sims') }
  book(user: string) { return unpack(this.sims().find(s => s.owner === user)!.state) }
}
const key = (d: { fills: { at: number; symbol: string; side: string; price: number; qty: number }[] }) => d.fills.map(f => [f.at, f.symbol, f.side, f.price.toFixed(8), f.qty.toFixed(8)].join(' ')).join('\n')
const hour = 3_600_000

// ── The engine, put away and picked up again ──
{
  const whole = runDays(ALL, SINCE), bit = { state: pack(openDays()) }
  for (let i = 0; i < AFTER; i++) for (const at of [0, 15]) {
    const now = SINCE + i * DAY + at * hour, d = unpack(bit.state)
    advance(d, ALL.map(h => ({ ...h, bars: h.bars.filter(b => b.t <= now) })), SINCE)
    bit.state = pack(d)
  }
  const kept = unpack(bit.state)
  check(whole.fills.length > 20 && key(kept) === key({ fills: whole.fills.slice(-400) }), 'taken a day at a time and put away each time, it makes the same trades as in one go', [whole.fills.length, kept.fills.length])
  check(Math.abs(kept.book.cash - whole.book.cash) < 1e-6 && Math.abs(kept.luck.cash - whole.luck.cash) < 1e-6, 'and has the same money, luck included')
  const shown = asOf(bit.state, {})
  check(Math.abs(shown.book.equity - whole.book.equity) < 0.01, 'and is worth the same', [shown.book.equity, whole.book.equity])
  check(advance(unpack(bit.state), ALL, SINCE) === 0, 'a day already dealt with is never dealt with again')
  check(bit.state.length < 400_000, `a year of it fits easily in one record (${Math.round(bit.state.length / 1000)} KB of 1,000)`)
}

// ── The server's minute ──
const room = new Room()
await room.tick(400, ['SPY'])
check(room.db.all('deskRecord').length === 0 && room.db.all('deskBars').length === 13, 'with a market missing at the very start, the record waits')
check(/still reading/.test((await room.call(desk.begin, { start: 1000, markets: ['major'] }, 'ann')).problem ?? ''), 'and nobody can start a simulation yet')
await room.tick(400)
check(room.db.all('deskRecord').length === 1 && room.db.all('deskBars').length === 14, 'it starts once all 14 are in')

check((await room.call(desk.begin, { start: 1000, markets: ['major'] }).then(() => '', (e: Error) => e.message)) === 'Sign in first', 'nobody starts one without signing in')
for (const start of [99, 100_001, NaN, Infinity, -5]) check(!!(await room.call(desk.begin, { start, markets: ['major'] }, 'ann')).problem, `an amount of ${start} is refused`)
check(!!(await room.call(desk.begin, { start: 1000, markets: [] }, 'ann')).problem, 'so is no market at all')
await room.call(desk.begin, { start: 100, markets: ['major', 'stock', 'forex'] }, 'ann')
await room.call(desk.begin, { start: 10_000, markets: ['stock'] }, 'bob')
for (let i = 0; i < 45; i++) await room.call(desk.begin, { start: 1000, markets: ['major'] }, 'p' + i)
check(room.sims().length === 47, 'people have one each')
const broken = room.sims().find(s => s.owner === 'p3')!; await room.db.patch(broken._id, { state: '{not a book' })

let reads = 0, quiet = 0
const err = console.error; let told = 0; console.error = () => { told++ }
for (let i = 0; i < AFTER - 1; i++) for (const h of [0.1, 9, 14.6, 20]) {
  room.now = SINCE + i * DAY + h * hour
  // One market drops out for four days, and one afternoon nothing answers.
  const skip = i >= 40 && i < 44 ? ['NVDA'] : i === 70 && h > 14 ? ALL.map(x => x.symbol) : []
  const before = room.db.reads.deskBars ?? 0
  const r = await room.tick(12, skip)
  if (!r.opened) { quiet++; reads += (room.db.reads.deskBars ?? 0) - before }
}
console.error = err
check(quiet > 300 && reads === 0, 'between openings it reads none of the long histories', [quiet, reads])
const full = runDays(ALL.map(h => ({ ...h, bars: h.bars.filter(b => b.t <= room.now) })), SINCE), mine = unpack((await room.call(desk.record, {}))!)
const without = (d: { fills: any[] }) => d.fills.filter(f => f.at < SINCE + 40 * DAY)
check(without(full).length > 2 && key({ fills: without(mine) }) === key({ fills: without(full) }), 'the public record matches the same sum done in one go', [without(full).length, without(mine).length])
check(mine.fills.some(f => f.symbol === 'NVDA' && f.at > SINCE + 44 * DAY) || !full.fills.some(f => f.symbol === 'NVDA' && f.at > SINCE + 44 * DAY), 'a market that comes back after four days is caught up')
check(mine.fills.every(f => { const b = ALL.find(h => h.symbol === f.symbol)!.bars.find(x => x.t === f.at)!; return Math.abs(f.price / b.o - 1) < 0.01 }), 'every trade is at a real opening price')
check(told > 0 && room.sims().filter(s => s.owner !== 'p3').every(s => unpack(s.state).day > 0), 'one broken book is left alone, and holds nobody else up')

const ann = room.book('ann'), bob = room.book('bob')
check(ann.fills.length > 20 && ann.book.cash >= 0, 'a $100 simulation trades too, with money it has', ann.fills.length)
check(bob.fills.length > 0 && bob.fills.every(f => f.market === 'stock'), 'a simulation only touches the markets its owner picked')
check([ann, bob].every(d => Math.abs(d.book.cash + d.book.positions.reduce((s, p) => s + p.cost, 0) - d.startCash - d.book.closed.reduce((s, t) => s + t.pnl, 0)) < 0.01), 'their money adds up')
const seen = await room.call(desk.mine, {}, 'ann')
check(seen.start === 100 && !JSON.stringify(seen).includes('bob') && !('owner' in seen) && (await room.call(desk.mine, {})) === null && (await room.call(desk.mine, {}, 'eve')) === null, 'people see their own, and nobody else’s')

// ── Pausing, starting over, starting late ──
await room.call(desk.rest, { on: true }, 'ann')
check(room.sims().filter(s => s.resting).length === 1 && room.sims().find(s => s.resting)!.owner === 'ann', 'pausing pauses your own only')
{
  const rested = new Room(); await rested.tick(400)
  await rested.call(desk.begin, { start: 1000, markets: ['major', 'stock'] }, 'ann')
  const run = async (from: number, to: number) => { for (let i = from; i < to; i++) for (const h of [0.1, 14.6]) { rested.now = SINCE + i * DAY + h * hour; await rested.tick() } }
  await run(0, 60)
  while (!rested.book('ann').book.positions.length) { const i = Math.round((rested.now - SINCE) / DAY); await run(i + 1, i + 2) }
  const at = rested.now, i = Math.floor((at - SINCE) / DAY)
  await rested.call(desk.rest, { on: true }, 'ann'); await run(i + 1, i + 70)
  const after = rested.book('ann').fills.filter(f => f.at > at)
  check(after.length > 0 && after.every(f => f.side === 'sell') && !rested.book('ann').book.positions.length, 'paused, it buys nothing and still sells what it held')
  await rested.call(desk.rest, { on: false }, 'ann'); await run(i + 70, i + 130)
  check(rested.book('ann').fills.some(f => f.at > at && f.side === 'buy'), 'and buys again when let')
  await rested.call(desk.begin, { start: 5000, markets: ['major'] }, 'ann')
  const s = rested.sims()
  check(s.length === 1 && s[0].restarts === 1 && rested.book('ann').fills.length === 0 && rested.book('ann').startCash === 5000, 'starting over leaves one simulation, fresh, and says it was started over')
}
{
  // Begins at ten past midnight, before the server has seen the new day.
  let peeked = 0, traded = 0
  for (let k = 0; k < 16; k++) {
    const late = new Room(); late.now = SINCE + (20 + k) * DAY - hour; await late.tick(400)
    late.now = SINCE + (20 + k) * DAY + hour / 6
    const began = late.now
    await late.call(desk.begin, { start: 1000, markets: ['major'] }, 'ann')
    late.now += hour / 6; await late.tick()
    peeked += late.book('ann').fills.length
    for (let i = 1; i < 12; i++) { late.now = SINCE + (20 + k + i) * DAY + hour; await late.tick() }
    traded += late.book('ann').fills.filter(f => f.at > began).length
  }
  check(peeked === 0 && traded > 2, 'one that begins just after a market opened waits for the next opening', [peeked, traded])
}

// ── The currencies and gold go to the all-day practice accounts too ──
{
  const r = new Room(); await r.tick(400)
  check(!r.db.all('practiceFills').length, 'what the record began with isn’t sent as new trades')
  while (r.now < SINCE + 330 * DAY) { r.now += 6 * hour; await r.tick() }
  const d = unpack(r.db.all('deskRecord')[0].state), pairs = ['EUR/USD', 'GBP/USD', 'USD/JPY', 'XAU/USD'], sent = r.db.all('practiceFills'), had = d.fills.filter(f => pairs.includes(f.symbol))
  check(sent.length > 3 && sent.length === had.length && sent.every((s, i) => s.fill === 'daily ' + had[i].id && s.side === had[i].side && s.price > 0 && (s.side === 'sell' || s.share > 0 && s.share <= 0.25)), 'every one of them, once, and nothing else', [sent.length, had.length])
  check(sent.every(s => s.group === (s.symbol === 'XAU/USD' ? 'silver' : 'currency') && s.at >= SINCE && !/Bitcoin|coin/.test(s.why)), 'in the right group, with the time it was dealt with')
  const now = r.db.all('deskNow')[0], held = d.book.positions.filter(p => pairs.includes(p.symbol))
  check(now.holding.length === held.length && now.holding.every((h: Row, i: number) => h.symbol === held[i].symbol && h.entry === held[i].entry && h.share > 0 && h.share < 0.3), 'what it holds of them is kept beside the prices', now.holding)
}

// ── Prices that change their mind ──
const days = ALL[0].bars.slice(0, 5)
check(JSON.stringify(addDays(days, days)) === JSON.stringify(days), 'the same days again change nothing')
const changed = [...days.slice(0, 4).map(b => ({ ...b, o: b.o * 2, c: b.c * 2 })), { ...days[4], o: days[4].o * 3, c: 77 }, ALL[0].bars[5]], next = addDays(days, changed)
check(next.length === 6 && next.slice(0, 4).every((b, i) => b.c === days[i].c) && next[4].o === days[4].o && next[4].c === 77, 'a finished day never changes, an open never changes, and a day that ends gets its real close')
const summer = Date.UTC(2026, 6, 5, 23), fx = currencyDays([0, 1, 2, 3, 4, 5].map(i => ({ t: summer + i * DAY, o: 1, h: 1, l: 1, c: 1, v: 0 })))
check(fx.length === 5 && fx[0].t === Date.UTC(2026, 6, 6), 'a summer currency day counts as its London date, and weekends are left out', fx.map(b => new Date(b.t).toISOString()))

console.log(fails ? `\n${fails} failed` : '\nAll passed')
process.exit(fails ? 1 : 0)
