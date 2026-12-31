// The gold scalper's server (convex/scalper.ts) run for real against a database in memory, plus a check that the robot
// (mt5/SOLSENSE-gold-scalper.mq5) still speaks the same words. Nothing is sent anywhere.
//   bun scripts/test-soldex-scalper.ts
import { readFileSync } from 'node:fs'
import { getFunctionName } from 'convex/server'
import * as scalper from '../convex/scalper'
import { DEFAULTS, LIMITS, read, settingsLine, STRATEGIES, tidy } from '../convex/lib/scalper'
import { fingerprint } from '../convex/lib/connector'

let fails = 0
const check = (ok: boolean, msg: string, more?: unknown) => { if (!ok) fails++; console.log(ok ? '  ✓' : '  ✗', msg, ok || more === undefined ? '' : JSON.stringify(more).slice(0, 500)) }
type Row = Record<string, any>
let now = Date.UTC(2027, 0, 5, 9)
Date.now = () => now

const rows = new Map<string, Row>(); let n = 0
const all = (t: string) => [...rows.values()].filter(r => r._id.startsWith(t + ':'))
const db = {
  insert: async (t: string, doc: Row) => { const _id = `${t}:${++n}`; rows.set(_id, { ...structuredClone(doc), _id }); return _id },
  patch: async (id: string, change: Row) => { Object.assign(rows.get(id)!, structuredClone(change)) },
  query: (t: string) => {
    const tests: ((r: Row) => boolean)[] = []; let down = false
    const q: any = { eq: (k: string, x: unknown) => { tests.push(r => r[k] === x); return q } }
    const list = () => { const l = all(t).filter(r => tests.every(f => f(r))).map(r => structuredClone(r)).sort((a, b) => (a.at ?? 0) - (b.at ?? 0)); return down ? l.reverse() : l }
    const out: any = { withIndex: (_: string, f?: (x: any) => unknown) => { f?.(q); return out }, order: (o: string) => { down = o === 'desc'; return out }, take: async (k: number) => list().slice(0, k), first: async () => list()[0] ?? null, unique: async () => list()[0] ?? null }
    return out
  },
}
const ctx = (user?: string): any => ({ db, auth: { getUserIdentity: async () => (user ? { tokenIdentifier: user } : null) }, runMutation: async (ref: any, args: Row) => (scalper as any)[getFunctionName(ref).split(':')[1]]._handler(ctx(), args) })
const as = (user: string | undefined, fn: keyof typeof scalper, args: Row = {}): Promise<any> => (scalper as any)[fn]._handler(ctx(user), args)
const call = async (key: string | null, body: string, more: Record<string, string> = {}) => { const r: Response = await (scalper.door as any)._handler(ctx(), new Request('https://x/scalper', { method: 'POST', body, headers: { ...(key ? { Authorization: 'Bearer ' + key } : {}), ...more } })); return { status: r.status, text: await r.text() } }
const hello = (trades: string[] = [], kind = 'demo') => ['HELLO|1', `ACCOUNT|${kind}|USC|5000.00|5012.50|123456|Exness`, 'NOW|2|12.50|0.20|Dip: bought 4 x 0.01 lots', ...trades].join('\n')
const deal = (id: number, strategy = 0, pnl = 3.5) => `TRADE|${id}|${strategy}|1|0.01|4200.10|4203.60|${pnl}|${Math.floor(now / 1000) - 60}|${Math.floor(now / 1000)}`

console.log('messages')
const got = read(hello([deal(7), deal(8, 1, -2), 'TRADE|9|9|1|0.01|1|1|1|1|1', 'TRADE|x|0|1|1|1|1|1|1|1']))!
check(got.demo && got.currency === 'USC' && got.open === 2 && got.trades.length === 2 && got.trades[1].strategy === 'burst', 'reads the account and only the good trades', got)
check(read('HELLO|1\nNOW|1') === null && read('x'.repeat(30_000)) === null, 'refuses a message that isn’t the robot’s')
check(settingsLine(DEFAULTS) === 'SET|1|2|15|10|4|0|0|0|0|1|1', 'the settings line', settingsLine(DEFAULTS))
const wild = tidy({ ...DEFAULTS, risk: 90, most: -1, dayLoss: NaN, trades: 9 })
check(wild.risk === LIMITS.risk[1] && wild.most === LIMITS.most[0] && wild.dayLoss === DEFAULTS.dayLoss && wild.trades === 4, 'settings are held to their limits', wild)

console.log('server')
const key = 'k'.repeat(43), hash = await fingerprint(key)
check((await call(null, hello())).status === 401, 'no key: refused')
check((await call(key, hello())).status === 401, 'unknown key: refused')
check((await call(key, hello(), { Origin: 'https://evil.example' })).status === 403, 'a web page is refused')
check(await as('ann', 'mine') === null, 'nothing before a key is made')
check((await as('ann', 'start', { hash })).problem === null, 'ann makes a key')
let r = await call(key, hello())
check(r.status === 200 && r.text.split('\n')[1] === settingsLine(DEFAULTS) && r.text.includes('GOT|0'), 'the robot gets its settings', r)
r = await call(key, hello([deal(7), deal(8, 1, -2)]))
check(r.text.includes('GOT|8') && all('scalperTrades').length === 2, 'finished trades are kept', r.text)
r = await call(key, hello([deal(7), deal(8, 1, -2), deal(11)]))
check(r.text.includes('GOT|11') && all('scalperTrades').length === 3, 'each trade is kept once')
const mine = await as('ann', 'mine')
check(mine.trades.length === 3 && mine.state.equity === 5012.5 && mine.seen === now && !('hash' in mine), 'the page sees the log, not the key', mine)
check(await as('bob', 'mine') === null, 'nobody else sees it')
await as('ann', 'change', { settings: { ...DEFAULTS, on: false, burst: false, breakout: true, risk: 99 } })
r = await call(key, hello())
check(r.text.split('\n')[1] === 'SET|0|5|15|10|4|0|0|1|0|1|1', 'a change on the page reaches the robot, held to the limits', r.text)
check((await call(key, 'rubbish')).status === 400, 'rubbish is refused')
for (let i = 0; i < 25; i++) r = await call(key, hello())
check(r.status === 429, 'too many calls in a minute are turned away')
now += 61_000
const key2 = 'z'.repeat(43)
await as('ann', 'start', { hash: await fingerprint(key2) })
check((await call(key, hello())).status === 401 && (await call(key2, hello())).status === 200, 'a new key stops the old one')
check(all('scalperTrades').length === 3 && (await as('ann', 'mine')).settings.breakout === true, 'trades and settings stay with a new key')

console.log('the robot and the server agree')
const code = readFileSync('mt5/SOLSENSE-gold-scalper.mq5', 'utf8')
check(!/[^\x00-\x7f]/.test(code), 'plain letters only')
check(code.includes('"HELLO|1\\n"') && code.includes('"ACCOUNT|"') && code.includes('"NOW|"') && code.includes('"TRADE|"'), 'it sends the lines the server reads')
check(code.includes('p[0] == "SET" && parts > 10') && code.includes('p[0] == "GOT"') && code.includes('p[0] == "STOP"'), 'it reads the lines the server sends')
check(code.includes('HOME + "/scalper-ea"') && readFileSync('netlify.toml', 'utf8').includes('from = "/scalper-ea"'), 'its address is passed on by the site')
check(STRATEGIES.every((s, i) => code.includes(`#define ${s.id.toUpperCase()} ${i}`)), 'the strategies have the same numbers on both sides')
check(code.includes('if(!IsDemo())'), 'demo accounts only')
check(code.includes('lockOn = p[11] == "1"') && code.includes('LockStops();'), 'the stop is moved, and the page can turn that off')

const built = (f: string) => readFileSync(`mt5/${f}`).equals(readFileSync(`public/robot/${f}`))
check(built('SOLSENSE-gold-scalper.mq5') && built('SOLSENSE-gold-scalper.ex5'), 'the site serves the source and the build made from it')

console.log(fails ? `\n${fails} failed` : '\nAll passed')
process.exit(fails ? 1 : 0)
