// The crew's real minute of work (convex/agents.ts), run against a database in memory and broken on purpose: crashes, wrong and
// missing prices, outages, late and doubled minutes, midnight. Nothing is sent anywhere.
//   bun scripts/test-soldex-crew.ts
import { LATE, LIMITS, NETWORK_FEE, strange } from '../convex/lib/agents'
import { DEFAULTS } from '../convex/lib/agentsSettings'
import * as agents from '../convex/agents'

let fails = 0
const check = (ok: boolean, msg: string, more?: unknown) => { if (!ok) fails++; console.log(ok ? '  ✓' : '  ✗', msg, ok || more === undefined ? '' : JSON.stringify(more).slice(0, 400)) }
type Row = Record<string, any>
const MIN = 60_000

/** As much of Convex's database as the crew uses. */
class Db {
  rows = new Map<string, Row>(); n = 0
  all(table: string) { return [...this.rows.values()].filter(r => r._id.startsWith(table + ':')) }
  async get(id: string) { const r = this.rows.get(id); return r ? structuredClone(r) : null }
  async insert(table: string, doc: Row) { const _id = `${table}:${++this.n}`; this.rows.set(_id, { ...structuredClone(doc), _id, _creationTime: this.n }); return _id }
  async patch(id: string, change: Row) { const r = this.rows.get(id)!; for (const [k, v] of Object.entries(change)) if (v === undefined) delete r[k]; else r[k] = structuredClone(v) }
  async replace(id: string, doc: Row) { const r = this.rows.get(id)!; const kept = Object.fromEntries(Object.entries(doc).filter(([, v]) => v !== undefined)); this.rows.set(id, { ...structuredClone(kept), _id: id, _creationTime: r._creationTime }) }
  async delete(id: string) { this.rows.delete(id) }
  normalizeId(table: string, id: string) { return id.startsWith(table + ':') ? id : null }
  query(table: string) {
    const tests: ((r: Row) => boolean)[] = []; let back = false
    const on = (f: (a: any, b: any) => boolean) => (k: string, v: unknown) => { tests.push(r => f(r[k], v)); return q }
    const q: any = { eq: on((a, b) => a === b), lt: on((a, b) => a < b), lte: on((a, b) => a <= b), gt: on((a, b) => a > b), gte: on((a, b) => a >= b) }
    const list = () => { const l = this.all(table).filter(r => tests.every(t => t(r))).map(r => structuredClone(r)); return back ? l.reverse() : l }
    const out: any = { withIndex: (_: string, f?: (x: any) => unknown) => { f?.(q); return out }, order: (o: string) => { back = o === 'desc'; return out }, take: async (n: number) => list().slice(0, n), collect: async () => list(), first: async () => list()[0] ?? null, unique: async () => list()[0] ?? null }
    return out
  }
}

/** One coin, one agent of a person's, and a clock that only moves when told. */
class Room {
  db = new Db(); now: number; jobs: string[] = []; agent = ''
  constructor(start = Date.UTC(2026, 11, 28, 12)) { this.now = start }
  async open(settings: Row = {}, more: Row = {}) {
    this.agent = await this.db.insert('agents', { owner: 'ann', name: 'Owl', nameKey: 'owl', face: 1, settings: { ...DEFAULTS.rebound, ...settings }, learns: false, version: 1, running: true, cash: 1, worth: 1, peak: 1, start: 1, gain: 0, day: this.day, dayStart: 1, losses: 0, lastLossAt: 0, trades: 0, won: 0, profit: 0, fees: 0, recent: [], notes: [], createdAt: this.now, ...more })
    await this.minute({ price: 1 })
    return this
  }
  get day() { return new Date(this.now).toISOString().slice(0, 10) }
  ctx(user?: string) { return { db: this.db, auth: { getUserIdentity: async () => (user ? { tokenIdentifier: user } : null) }, scheduler: { runAfter: async (_: number, f: any) => { this.jobs.push(String(f?.[Symbol.for('functionName')] ?? 'job')) } } } as any }
  /** The crew's minute. `price` null: nobody could price the coin. */
  async minute({ price, pool = 100_000, signal = false, wait = 1, read = 0 }: { price: number | null; pool?: number; signal?: boolean; wait?: number; read?: number }) {
    this.now += wait * MIN
    const real = Date.now, at = this.now; Date.now = () => at
    const coin = { mint: 'Coin', symbol: 'COIN', price: price ?? 0, liquidity: pool, marketCap: 5_000_000 }
    try {
      await (agents.tick as any)._handler(this.ctx(), {
        readAt: at - read, solUsd: 100, watching: 30, refused: 5, newlyRefused: 0, coins: ['Coin'], seen: [], prices: {}, held: price === null ? [] : [{ mint: 'Coin', price, liquidity: pool, marketCap: 5_000_000 }], blocked: [],
        signals: signal ? [{ ...coin, pair: 'P', strategy: 'rebound', score: 80, why: 'down 10% this hour' }] : [], draw: [], fits: [],
      })
    } finally { Date.now = real }
    return this
  }
  me() { return this.db.rows.get(this.agent)! }
  trades() { return this.db.all('agentTrades') }
  /** Buys the coin at 1. */
  async hold() { await this.minute({ price: 1, signal: true }); await this.minute({ price: 1 }); return this }
}
const warn = console.warn; console.warn = () => {}
/** Every SOL is somewhere: cash, waiting orders, or trades at what they'd bring. */
const adds = (r: Room) => { const a = r.me(), waiting = r.trades().filter(t => t.state === 'buying').reduce((s, t) => s + t.sol + NETWORK_FEE, 0); return a.cash >= 0 && a.worth >= a.cash + waiting - 1e-6 && a.worth <= a.cash + waiting + r.trades().filter(t => t.state !== 'closed' && t.state !== 'buying').reduce((s, t) => s + t.units * t.price, 0) + 1e-6 }

console.log('an ordinary day')
{
  const r = await (await new Room().open()).hold()
  check(r.trades()[0].state === 'open' && adds(r), 'a signal is bought a minute later', r.trades())
  await r.minute({ price: 1.2 }); check(r.trades()[0].state === 'selling', 'at the target it’s sold')
  await r.minute({ price: 1.18 }); const t = r.trades()[0]
  check(t.state === 'closed' && t.ended === 'take' && t.percent > 10 && t.percent < 18 && r.me().trades === 1 && adds(r), 'at the next minute’s price', t)
}
console.log('a crash')
{
  const r = await (await new Room().open()).hold()
  await r.minute({ price: 0.5, pool: 70_000 }); await r.minute({ price: 0.42, pool: 64_000 }); const t = r.trades()[0]
  check(t.ended === 'stop' && t.percent < -55 && t.percent > -62, `a coin that halves in a minute is sold where it really is, not at the stop: ${t.percent}%`, t)
  const rug = await (await new Room().open()).hold(); await rug.minute({ price: 0.05, pool: 5_000 }); check(rug.trades()[0].state === 'selling' && rug.trades()[0].ended === 'pool', 'a pool that’s emptied is believed at once')
  await rug.minute({ price: 0.04, pool: 4_000 }); check(rug.trades()[0].state === 'closed' && rug.me().cash > 0.9 && rug.me().worth < 0.98 && rug.me().worth > 0.9, 'and costs that one trade, not the wallet', rug.me())
}
{
  const r = await new Room().open()
  for (let i = 0; i < 28; i++) { await r.minute({ price: 1, signal: true, wait: 300 }); await r.minute({ price: 1 }); await r.minute({ price: 0.6, pool: 75_000 }); await r.minute({ price: 0.6, pool: 75_000 }) }
  const a = r.me(); check(!a.running && a.worth >= a.peak * (1 - LIMITS.drop / 100) * 0.88 && /30%/.test(a.stopped), `crash after crash, it stops itself ${LIMITS.drop}% under its best, with ${(a.worth * 100).toFixed(0)}% left`, a)
  const n = r.trades().length; await r.minute({ price: 1, signal: true, wait: 300 }); check(r.trades().length === n, 'and buys nothing more')
}
console.log('prices that are wrong')
{
  const r = await (await new Room().open()).hold()
  await r.minute({ price: 40 }); check(r.trades()[0].state === 'open' && r.me().worth < 1.01, 'forty times up in a minute isn’t believed on one look', r.me())
  await r.minute({ price: 1.02 }); check(r.trades()[0].state === 'open' && !r.trades()[0].odd && r.me().trades === 0, 'back to normal: nothing happened')
  await r.minute({ price: 1.2 }); await r.minute({ price: 60 }); check(r.trades()[0].state === 'selling' && r.me().worth < 1.05, 'nor is it when it’s selling: that would have been a made-up fortune')
  await r.minute({ price: 1.19 }); check(r.trades()[0].percent < 20 && r.me().worth < 1.05, 'it sells at the next real price', r.trades()[0])
  const up = await (await new Room().open()).hold(); await up.minute({ price: 5, pool: 220_000 }); await up.minute({ price: 5.1, pool: 222_000 }); await up.minute({ price: 5, pool: 220_000 })
  check(up.trades()[0].state === 'closed' && up.trades()[0].percent > 300, 'a real jump is still there a minute later, and counts', up.trades()[0])
  const down = await (await new Room().open()).hold(); await down.minute({ price: 0.01, pool: 100_000 }); check(down.trades()[0].state === 'open', 'a price down 99% with all the money still in the pool isn’t believed either')
  check(!strange({ price: 1, liquidity: 100 }, { price: 0.2, liquidity: 45 }) && !strange({ price: 1, liquidity: 100 }, { price: 2.9, liquidity: 100 }) && strange({ price: 1, liquidity: 100 }, { price: 0.2, liquidity: 99 }), 'a real crash takes the pool’s money with it, and is never doubted')
}
console.log('prices that are missing')
{
  const r = await (await new Room().open()).hold()
  for (let i = 0; i < 20; i++) await r.minute({ price: null }); check(r.trades()[0].state === 'open' && r.me().worth > 0.98, 'twenty minutes without a price: it waits, and sells nothing at an old one')
  for (let i = 0; i < 12; i++) await r.minute({ price: null }); check(r.trades()[0].state === 'closed' && r.trades()[0].ended === 'pool' && r.me().worth < 0.98, 'after half an hour of looking, the coin counts as worth nothing')
}
console.log('the crew was away')
{
  const r = await (await new Room().open()).hold()
  await r.minute({ price: null, wait: 120 }); check(r.trades()[0].state === 'open' && r.me().worth > 0.98, 'back after two hours with that coin’s price missing: it isn’t written off', r.trades()[0])
  await r.minute({ price: 1.01 }); check(r.trades()[0].state === 'open' || r.trades()[0].percent > -5, 'the next minute goes on as normal')
  for (let i = 0; i < 33; i++) await r.minute({ price: null }); check(r.trades()[0].state === 'closed', 'and a coin that’s truly gone is still written off')
  const b = await new Room().open(); await b.minute({ price: 1, signal: true }); await b.minute({ price: 1.01, wait: 180 }); check(!b.trades().length && Math.abs(b.me().cash - 1) < 1e-9, `an order from before isn’t filled more than ${LATE} minutes late, and its money comes back`, b.trades())
  const s = await (await new Room().open()).hold(); await s.minute({ price: 0.4, pool: 72_000, wait: 240 }); await s.minute({ price: 0.4, pool: 72_000 }); check(s.trades()[0].ended === 'stop' && s.trades()[0].percent < -55, 'a stop missed while away is sold at today’s price, never at the stop', s.trades()[0])
}
console.log('minutes that come late, or twice')
{
  const r = await (await new Room().open()).hold(), before = JSON.stringify([r.me(), r.trades()])
  await r.minute({ price: 0.3, pool: 50_000, wait: 0, read: 30_000 }); check(JSON.stringify([r.me(), r.trades()]) === before, 'a slow minute that finishes after a newer one changes nothing')
  await r.minute({ price: 0.3, pool: 50_000, wait: 5, read: 200_000 }); check(JSON.stringify([r.me(), r.trades()]) === before, 'nor does one whose prices are over a minute and a half old')
  const d = await new Room().open(); await d.minute({ price: 1, signal: true }); await d.minute({ price: 1, signal: true, wait: 0.2 }); await d.minute({ price: 1, signal: true }); await d.minute({ price: 1, signal: true })
  check(d.trades().length === 1 && adds(d), 'the same signal four times over is bought once', d.trades().length)
}
console.log('midnight')
{
  const r = await (await new Room(Date.UTC(2026, 11, 28, 23, 50)).open()).hold(); await r.minute({ price: 0.7, pool: 83_000 }); await r.minute({ price: 0.7, pool: 83_000 }); const lost = r.me().worth
  check(r.me().day === '2026-12-28', 'the day is UTC’s'); await r.minute({ price: 1, wait: 10 }); await r.minute({ price: 1, signal: true, wait: 240 })
  check(r.me().day === '2026-12-29' && Math.abs(r.me().dayStart - lost) < 1e-6 && r.me().before.day === '2026-12-28' && r.me().before.percent < -1, 'a new day starts from what’s left, and keeps the last day’s result', r.me())
  process.env.TZ = 'Pacific/Kiritimati'; const z = await new Room(Date.UTC(2026, 11, 28, 13)).open(); await z.minute({ price: 1 }); check(z.me().day === '2026-12-28', 'wherever the server’s clock is set')
}
console.log('the owner decides')
{
  const r = await new Room().open({}, { idea: { at: 1, settings: { ...DEFAULTS.rebound, hold: 60 }, note: 'Longest hold from 180 min to 60 min: 2% a trade instead of 1%', version: 1 } }), say = (user: string | undefined, yes: boolean) => (agents.decide as any)._handler(r.ctx(user), { id: r.agent, yes })
  const no = async (user?: string) => { try { await say(user, true); return false } catch { return true } }
  check(await no('bob') && await no() && r.me().settings.hold === 180, 'nobody else can say yes to a change')
  await say('ann', true); check(r.me().settings.hold === 60 && r.me().version === 2 && !r.me().idea && /You said yes/.test(r.me().notes[0].text), 'on the owner’s yes it changes, and the page says so')
  await r.db.patch(r.agent, { idea: { at: 1, settings: { ...DEFAULTS.rebound, hold: 10 }, note: 'x', version: 1 } }); await say('ann', true); check(r.me().settings.hold === 60 && !r.me().idea, 'a suggestion about rules that have changed since does nothing')
}
console.log('the night’s look back')
{
  // Coins that either jump early or sink for hours: a tighter way out would have done better.
  const look = async (learns: boolean) => {
    const r = await new Room().open({}, { learns })
    for (let i = 0; i < 120; i++) await r.db.insert('agentCalls', { mint: 'm' + i, strategy: 'rebound', score: 70, cost: 1, at: i, done: true, path: Array.from({ length: 183 }, (_, k) => (i % 2 ? Math.min(1.2, 1 + k * 0.03) : Math.max(0.7, 1 - k * 0.004))) })
    await (agents.teach as any)._handler(r.ctx(), { id: r.agent }); return r
  }
  const asks = await look(false), acts = await look(true)
  check(asks.me().version === 1 && asks.me().settings.stop === 25 && !!asks.me().idea && asks.me().idea.version === 1, 'an agent that asks first keeps its rules, and leaves the change for its owner', asks.me())
  check(acts.me().version === 2 && !acts.me().idea && acts.me().notes.length === 1, 'one that learns by itself makes it', acts.me())
  await (agents.decide as any)._handler(asks.ctx('ann'), { id: asks.agent, yes: true }); check(JSON.stringify(asks.me().settings) === JSON.stringify(acts.me().settings), 'and a yes makes the same change')
  const seen = await (agents.one as any)._handler(acts.ctx('ann'), { id: acts.agent }); check(seen.mine && seen.report.lines.length > 1 && !seen.report.idea && /Let it reach/.test(seen.report.decide), 'the page gets its report', seen.report)
}
console.log('a day of everything at once')
{
  let ok = true, seed = 7; const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647
  for (let g = 0; g < 12 && ok; g++) {
    const r = await new Room().open({ hold: 30, take: 10, stop: 10 }); let p = 1, pool = 100_000
    for (let i = 0; i < 300 && ok; i++) {
      const x = rnd(); p *= 1 + (rnd() - 0.5) * 0.12; if (x < 0.01) { p *= 0.3; pool *= 0.5 } pool = Math.max(20_000, pool * (1 + (rnd() - 0.5) * 0.03)); p = Math.max(p, 1e-6)
      await r.minute({ price: x > 0.97 ? null : x > 0.95 ? p * 80 : p, pool, signal: rnd() < 0.2, wait: x > 0.985 ? 90 : 1, read: x > 0.94 && x < 0.95 ? 300_000 : 0 })
      const a = r.me(); if (!adds(r) || a.worth > 6 || !(a.worth >= 0) || r.trades().filter(t => t.state !== 'closed').length > 1) { ok = false; console.log(g, i, a, r.trades().slice(-2)) }
    }
  }
  check(ok, '3,600 minutes of crashes, wrong prices, gaps and late ones: the money always adds up, and no fortune is made up')
}
console.warn = warn
console.log(fails ? `\n${fails} failed` : '\nAll passed')
process.exit(fails ? 1 : 0)
