// Demo accounts at brokers (convex/brokers.ts and brokerHands.ts), run for real against a pretend MetaApi, a pretend cTrader
// and a database in memory: real-money accounts, lost answers, refusals, strangers, crashes. Nothing is sent anywhere.
//   bun scripts/test-soldex-brokers.ts
import { getFunctionName } from 'convex/server'
import * as brokers from '../convex/brokers'
import * as hands from '../convex/brokerHands'
import { accountProblem, MAGIC, near, pickSymbol, serverOk, unitsFor } from '../convex/lib/broker'
import { TRADED } from '../src/core/daily'

let fails = 0
const check = (ok: boolean, msg: string, more?: unknown) => { if (!ok) fails++; console.log(ok ? '  ✓' : '  ✗', msg, ok || more === undefined ? '' : JSON.stringify(more).slice(0, 400)) }
type Row = Record<string, any>
const MIN = 60_000
Object.assign(process.env, { METAAPI_TOKEN: 'token-of-ours', CTRADER_CLIENT_ID: 'app', CTRADER_CLIENT_SECRET: 'app-secret', BROKER_KEY: 'ab'.repeat(32) })

class Db {
  rows = new Map<string, Row>(); n = 0
  constructor(public clock: () => number) {}
  all(table: string) { return [...this.rows.values()].filter(r => r._id.startsWith(table + ':')) }
  async get(id: string) { const r = this.rows.get(id); return r ? structuredClone(r) : null }
  async insert(table: string, doc: Row) { const _id = `${table}:${++this.n}`; this.rows.set(_id, { ...structuredClone(doc), _id, _creationTime: this.clock() }); return _id }
  async patch(id: string, change: Row) { const r = this.rows.get(id)!; for (const [k, x] of Object.entries(change)) if (x === undefined) delete r[k]; else r[k] = structuredClone(x) }
  async replace(id: string, doc: Row) { this.rows.set(id, { ...Object.fromEntries(Object.entries(structuredClone(doc)).filter(([, x]) => x !== undefined)), _id: id, _creationTime: this.rows.get(id)!._creationTime }) }
  query(table: string) {
    const tests: ((r: Row) => boolean)[] = []; let down = false
    const q: any = { eq: (k: string, x: unknown) => { tests.push(r => r[k] === x); return q } }
    const list = () => { const l = this.all(table).filter(r => tests.every(t => t(r))).map(r => structuredClone(r)); return down ? l.reverse() : l }
    const out: any = { withIndex: (_: string, f?: (x: any) => unknown) => { f?.(q); return out }, order: (o: string) => { down = o === 'desc'; return out }, take: async (n: number) => list().slice(0, n), collect: async () => list(), first: async () => list()[0] ?? null, unique: async () => { const l = list(); if (l.length > 1) throw new Error('not unique'); return l[0] ?? null } }
    return out
  }
}

// ── A pretend broker, reached both ways ──
type Position = { id: string; symbol: string; units: number; price: number; tag: string; magic: number; label: string; at: number }
const LOT: Record<string, number> = { EURUSDm: 100_000, USDJPYm: 100_000, XAUUSDm: 100, BTCUSDm: 1, AAPLm: 100 }
const PRICE: Record<string, number> = { EURUSDm: 1.07, USDJPYm: 161.8, XAUUSDm: 3646, BTCUSDm: 49_400, AAPLm: 345.7, EURGBPm: 0.84 }
class Broker {
  now = Date.UTC(2027, 0, 5, 0, 5); positions: Position[] = []; n = 100; orders: string[] = []; deleted: string[] = []
  type = 'ACCOUNT_TRADE_MODE_DEMO'; currency = 'USD'; balance = 100_000; trades = true; state = 'DRAFT'; login = ''; link = 'CONNECTED'
  /** What goes wrong: `lost` does the order but never answers; `void` doesn't do it and never answers. */
  mood: '' | 'lost' | 'void' | 'closed' | 'broke' | 'partial' | 'down' = ''; server = true; isLive = false; shared = [{ ctidTraderAccountId: 77, traderLogin: 5550077, brokerTitleShort: 'Pepper' }] as Row[]; refreshed = 0; access = 'A0'; offline = false; hide = false; asked = 0
  open(symbol: string, units: number, tag: string, label: string) { const p = { id: String(++this.n), symbol, units, price: PRICE[symbol], tag, magic: MAGIC, label, at: this.now }; this.positions.push(p); return p }
}
let b = new Broker()

const realNow = Date.now
Date.now = () => b.now
const json = (status: number, body: unknown) => new Response(status === 204 ? null : JSON.stringify(body), { status })
globalThis.fetch = (async (url: string, init: any = {}) => {
  const u = new URL(url), method = init.method ?? 'GET', body = init.body ? JSON.parse(init.body) : null
  if (u.host === 'openapi.ctrader.com') {
    const q = u.searchParams
    if (q.get('client_secret') !== 'app-secret' || q.get('grant_type') === 'authorization_code' && q.get('code') !== 'good-code' || q.get('grant_type') === 'refresh_token' && q.get('refresh_token') !== 'R' + b.refreshed) return json(200, { errorCode: 'ACCESS_DENIED', description: 'no' })
    if (q.get('grant_type') === 'refresh_token') { b.refreshed++; b.access = 'A' + b.refreshed }
    return json(200, { accessToken: b.access, refreshToken: 'R' + b.refreshed, expiresIn: 2_628_000 })
  }
  if (init.headers['auth-token'] !== 'token-of-ours') return json(401, {})
  if (b.offline) throw new Error('no line')
  b.asked++
  const path = u.pathname.replace('/users/current/accounts', '')
  if (u.host.startsWith('mt-provisioning')) {
    if (method === 'POST' && path === '') { b.orders.push('make ' + JSON.stringify(body)); return b.server ? json(201, { id: 'acc-12345678', state: 'DRAFT' }) : json(400, { details: { code: 'E_SRV_NOT_FOUND' } }) }
    if (method === 'PUT') return json(200, { configurationLink: 'https://app.metaapi.cloud/configure-trading-account-credentials/acc-12345678/xyz' })
    if (method === 'DELETE') { b.deleted.push(path); return json(204, null) }
    if (method === 'POST') return json(204, null)
    return json(200, { state: b.state, connectionStatus: b.link, region: 'london', login: b.login })
  }
  if (u.host !== 'mt-client-api-v1.london.agiliumtrade.ai') throw new Error('a host nobody knows: ' + u.host)
  const rest = path.replace('/acc-12345678', '')
  if (rest === '/account-information') return json(200, { type: b.type, currency: b.currency, balance: b.balance, equity: b.balance, login: 12345678, broker: 'Exness', tradeAllowed: b.trades, name: 'A Person' })
  if (rest === '/symbols') return json(200, Object.keys(PRICE))
  if (rest.endsWith('/specification')) { const s = rest.split('/')[2]; return json(200, { contractSize: LOT[s], minVolume: 0.01, volumeStep: 0.01, maxVolume: 100, tradeMode: 'SYMBOL_TRADE_MODE_FULL' }) }
  if (rest.endsWith('/current-price')) { const s = rest.split('/')[2]; return json(200, { bid: PRICE[s] * 0.9999, ask: PRICE[s], time: new Date(b.now - (b.mood === 'closed' ? 3 : 0) * 3_600_000).toISOString() }) }
  if (rest === '/positions') return json(200, b.hide ? [] : b.positions.map(p => ({ id: p.id, symbol: p.symbol, volume: p.units / LOT[p.symbol], type: 'POSITION_TYPE_BUY', openPrice: p.price, profit: 12.5, magic: p.magic, clientId: p.tag && `SS_${p.tag}_1`, time: new Date(p.at).toISOString() })))
  if (rest === '/trade') {
    b.orders.push(`${body.actionType} ${body.symbol ?? body.positionId} ${body.volume ?? ''}`.trim())
    if (b.mood === 'broke') return json(200, { numericCode: 10019, stringCode: 'TRADE_RETCODE_NO_MONEY' })
    if (b.mood === 'down') return json(200, { numericCode: 10018, stringCode: 'TRADE_RETCODE_MARKET_CLOSED' })
    if (b.mood === 'void') throw new Error('timed out')
    if (body.actionType === 'ORDER_TYPE_BUY') b.open(body.symbol, body.volume * LOT[body.symbol], String(body.clientId).split('_')[1], '')
    else if (body.actionType === 'POSITION_CLOSE_ID') b.positions = b.positions.filter(p => p.id !== body.positionId)
    else { const p = b.positions.find(x => x.id === body.positionId)!; p.units -= body.volume * LOT[p.symbol] }
    if (b.mood === 'lost') throw new Error('timed out')
    return json(200, { numericCode: 10009, stringCode: 'TRADE_RETCODE_DONE' })
  }
  return json(404, {})
}) as any

const CT = Object.keys(LOT)
globalThis.WebSocket = class {
  onopen?: () => void; onmessage?: (e: { data: string }) => void; onerror?: () => void; onclose?: () => void; known = false; mine = false
  constructor(url: string) { if (url !== 'wss://demo.ctraderapi.com:5036') throw new Error('not the demo address: ' + url); setTimeout(() => (b.offline ? this.onerror?.() : this.onopen?.()), 0) }
  close() { setTimeout(() => this.onclose?.(), 0) }
  send(text: string) {
    const { payloadType: t, clientMsgId, payload: p } = JSON.parse(text), say = (payloadType: number, payload: Row, id = clientMsgId) => setTimeout(() => this.onmessage?.({ data: JSON.stringify({ payloadType, clientMsgId: id, payload }) }), 0)
    if (t === 51) return
    if (t === 2100) { this.known = p.clientSecret === 'app-secret'; return say(this.known ? 2101 : 2142, { errorCode: 'CH_CLIENT_AUTH_FAILURE' }) }
    if (!this.known) return say(2142, { errorCode: 'CH_CLIENT_NOT_AUTHENTICATED' })
    if (t === 2149) return p.accessToken === b.access ? say(2150, { ctidTraderAccount: b.shared.map(a => ({ ...a, ...(b.isLive ? { isLive: true } : {}) })) }) : say(2142, { errorCode: 'CH_ACCESS_TOKEN_INVALID' })
    if (t === 2102) { this.mine = true; return say(2103, {}) }
    if (!this.mine) return say(2142, { errorCode: 'ACCOUNT_NOT_AUTHORIZED' })
    if (t === 2121) return say(2122, { trader: { balance: b.balance * 100, moneyDigits: 2, depositAssetId: 4, traderLogin: 5550077, brokerName: 'Pepper' } })
    if (t === 2112) return say(2113, { asset: [{ assetId: 4, name: b.currency }] })
    if (t === 2187) return say(2188, { moneyDigits: 2, positionUnrealizedPnL: b.positions.map(x => ({ positionId: Number(x.id), netUnrealizedPnL: 1250 })) })
    if (t === 2114) return say(2115, { symbol: CT.map((s, i) => ({ symbolId: i + 1, symbolName: s.replace('m', '').replace('EURUSD', 'EUR/USD'), enabled: true })) })
    if (t === 2116) return say(2117, { symbol: [{ symbolId: p.symbolId[0], minVolume: LOT[CT[p.symbolId[0] - 1]], stepVolume: LOT[CT[p.symbolId[0] - 1]], maxVolume: 1e12 }] })
    if (t === 2127) { say(2128, {}); if (b.mood !== 'closed') { const s = CT[p.symbolId[0] - 1]; say(2131, { symbolId: p.symbolId[0], bid: Math.round(PRICE[s] * 0.9999e5) }, undefined); say(2131, { symbolId: p.symbolId[0], ask: Math.round(PRICE[s] * 1e5) }, undefined) } return }
    if (t === 2124) return say(2125, { position: b.positions.map(x => ({ positionId: Number(x.id), price: x.price, tradeData: { symbolId: CT.indexOf(x.symbol) + 1, volume: x.units * 100, tradeSide: 1, label: x.label, comment: x.tag, openTimestamp: x.at } })) })
    if (t === 2106) {
      b.orders.push(`buy ${CT[p.symbolId - 1]} ${p.volume}`)
      if (b.mood === 'broke') return say(2132, { errorCode: 'NOT_ENOUGH_MONEY' })
      say(2126, { executionType: 2 })
      const x = b.open(CT[p.symbolId - 1], p.volume / 100, p.comment, p.label)
      if (b.mood === 'lost') return void setTimeout(() => this.onclose?.(), 0)
      if (b.mood === 'partial') { x.units /= 2; say(2126, { executionType: 11, position: { positionId: Number(x.id) } }); return say(2126, { executionType: 5 }) }
      return say(2126, { executionType: 3, position: { positionId: Number(x.id) }, deal: { executionPrice: x.price } })
    }
    if (t === 2111) {
      b.orders.push(`close ${p.positionId} ${p.volume}`)
      const x = b.positions.find(y => y.id === String(p.positionId))!
      if (b.mood === 'partial') { x.units /= 2; say(2126, { executionType: 11, deal: {} }); return say(2126, { executionType: 5 }) }
      b.positions = b.positions.filter(y => y !== x)
      return say(2126, { executionType: 3, deal: { executionPrice: 1.1, closePositionDetail: { grossProfit: 4000, swap: -100, commission: -200, moneyDigits: 2 } } })
    }
  }
} as any

// ── The server, with a clock that only moves when told ──
class Room {
  db = new Db(() => b.now); jobs: { at: number; name: string; args: Row }[] = []; crash = ''
  async open(to = 'on') { await this.db.insert('settings', { key: 'brokers', value: to }); await this.db.insert('deskNow', { prices: { 'EUR/USD': 1.07, 'USD/JPY': 161.8, 'XAU/USD': 3646, 'BTC/USD': 49_400, AAPL: 345.7, 'GBP/USD': 1.28 }, traded: {}, last: {}, at: 0 }); return this }
  ctx(user?: string): any {
    const run = (ref: any, args: Row) => this.run(getFunctionName(ref), args)
    return { db: this.db, auth: { getUserIdentity: async () => (user ? { tokenIdentifier: user } : null) }, runMutation: run, runQuery: run, runAction: run, scheduler: { runAfter: async (ms: number, ref: any, args: Row) => { this.jobs.push({ at: b.now + ms, name: getFunctionName(ref), args: structuredClone(args) }) } } }
  }
  async run(name: string, args: Row) {
    if (this.crash && name === this.crash) { this.crash = ''; throw new Error('the server stopped') }
    const [file, fn] = name.split(':'); return structuredClone(await ((file === 'brokers' ? brokers : hands) as any)[fn]._handler(this.ctx(), args))
  }
  as(user: string | undefined, fn: keyof typeof brokers, args: Row = {}): Promise<any> { return (brokers as any)[fn]._handler(this.ctx(user), args) }
  /** Lets the clock run, doing what falls due. */
  async pass(ms: number, watch = true) {
    const end = b.now + ms; let next = b.now + 5 * MIN
    for (;;) {
      const due = this.jobs.sort((x, y) => x.at - y.at)[0]
      if (watch && next <= end && (!due || due.at > next)) { b.now = Math.max(b.now, next); next += 5 * MIN; await this.run('brokers:watch', {}); continue }
      if (!due || due.at > end) break
      this.jobs.shift(); b.now = Math.max(b.now, due.at); await this.run(due.name, due.args).catch(e => { if (!/server stopped/.test(e.message)) throw e })
    }
    b.now = end
  }
  row(user = 'ann') { return this.db.all('brokers').find(r => r.owner === user)! }
  orders(symbol?: string) { return this.db.all('brokerOrders').filter(o => !symbol || o.symbol === symbol) }
  trade(side: 'buy' | 'sell', symbol: string, share = 0.2, at = b.now, id = `${symbol}-${Math.floor(at / 86_400_000)}-${side}`) { return this.run('brokers:follow', { trades: [{ id, symbol, market: TRADED.find(t => t.symbol === symbol)!.market, side, at, share: side === 'buy' ? share : 0 }] }) }
}
const ALL = ['major', 'stock', 'forex']
async function connected(kind: 'mt' | 'ct' = 'mt', more: Partial<Broker> = {}) {
  b = Object.assign(new Broker(), more); const r = await new Room().open()
  if (kind === 'mt') { await r.as('ann', 'startMt', { platform: 'mt5', server: 'Exness-MT5Trial7', markets: ALL, agreed: true }); await r.pass(MIN); Object.assign(b, { state: 'DEPLOYED', login: '12345678' }); await r.pass(2 * MIN) }
  else { await r.as('ann', 'startCt', { markets: ALL, agreed: true }); await r.as('ann', 'finishCt', { code: 'good-code' }); await r.pass(MIN) }
  return r
}
const quiet = async <T>(f: () => Promise<T>) => { const e = console.error; console.error = () => {}; try { return await f() } finally { console.error = e } }

console.log('The sums')
check(pickSymbol('EUR/USD', ['EURUSD.a', 'EURUSDm', 'EURUSD']) === 'EURUSD' && pickSymbol('EUR/USD', ['EURUSDT', 'EURUSDm']) === 'EURUSDm' && pickSymbol('BTC/USD', ['BTCUSDT']) === null, 'it finds a broker’s own name, and never a coin that only looks like it')
check(pickSymbol('XAU/USD', ['XAUUSD-F', 'GOLD.Z6', 'GOLD']) === 'GOLD' && pickSymbol('AAPL', ['AAPL.US', '#AAPL']) === '#AAPL' && pickSymbol('META', ['METAL', 'METAm']) === 'METAm' && pickSymbol('EUR/USD', ['EUR/USD']) === 'EUR/USD', 'gold by either name, shares with their endings, and no futures')
const spec = { min: 1000, step: 1000, max: 1e7, open: true }
check(unitsFor(10_000, 'EUR/USD', 1.07, spec) === 9000 && unitsFor(1000, 'EUR/USD', 1.07, spec) === 0 && unitsFor(10_000, 'USD/JPY', 161.8, spec) === 10_000, 'sizes are whole steps, rounded down, and yen counts in dollars')
check(near(100, 102) && !near(100, 104) && !near(0, 1), 'a price more than 3% from ours is doubted')
check(accountProblem({ demo: false, currency: 'USD', balance: 1, equity: 1, login: '', broker: '', trades: true })?.real === true && !!accountProblem({ demo: true, currency: 'EUR', balance: 1, equity: 1, login: '', broker: '', trades: true }), 'real accounts and other currencies are turned away')
check(serverOk('Exness-MT5Trial7') && serverOk('XMGlobal-MT5 Demo') && !serverOk('http://x') && !serverOk('a"b,c') && !serverOk(''), 'only server names are taken for server names')

console.log('Who may connect')
{
  b = new Broker(); const shut = await new Room().open('off'), go = { platform: 'mt5', server: 'Exness-MT5Trial7', markets: ALL, agreed: true }
  check(/isn’t open/.test((await shut.as('ann', 'startMt', go)).problem) && (await shut.as('ann', 'mine')).open === false, 'shut means shut')
  const one = await new Room().open('ann')
  check(/isn’t open/.test((await one.as('bob', 'startMt', go)).problem) && (await one.as('bob', 'mine')).open === false && (await one.as(undefined, 'mine')).open === false && (await one.as('ann', 'startMt', go)).problem === null, 'opened for one person, it’s that person only')
  check((await one.as(undefined, 'startMt', go).then(() => '', e => e.message)) === 'Sign in first', 'nobody connects without signing in')
  const r = await new Room().open()
  check(!!(await r.as('ann', 'startMt', { ...go, agreed: false })).problem && !!(await r.as('ann', 'startMt', { ...go, markets: [] })).problem && !!(await r.as('ann', 'startMt', { ...go, server: 'x' })).problem, 'it needs a yes, a market and a server')
  await r.as('ann', 'startMt', go)
  check(/already/.test((await r.as('ann', 'startMt', go)).problem), 'one account each')
  for (const p of ['b', 'c', 'd', 'e']) await r.as(p, 'startMt', go)
  check(/place is taken/.test((await r.as('f', 'startMt', go)).problem), 'only five at once, so nobody can run up MetaApi’s bill')
  for (let i = 0; i < 6; i++) { await r.as('ann', 'leave'); await r.as('ann', 'startMt', go) }
  check(/enough tries/.test((await r.as('ann', 'startMt', go)).problem) || r.row().status === 'off', 'and five tries a day')
}

console.log('MT4 and MT5')
{
  b = new Broker(); const r = await new Room().open()
  await r.as('ann', 'startMt', { platform: 'mt5', server: 'Exness-MT5Trial7', markets: ALL, agreed: true }); await r.pass(5000)
  const seen = await r.as('ann', 'mine')
  check(seen.account.status === 'login' && seen.account.link.startsWith('https://app.metaapi.cloud/') && !/password|"login"/.test(b.orders[0]), 'it gives MetaApi’s own login page, and never asks for a password')
  check(!('remote' in seen.account) && !('owner' in seen.account) && (await r.as('bob', 'mine')).account === null, 'the page isn’t told more than it needs, and nobody else sees it')
  Object.assign(b, { state: 'DEPLOYED', login: '12345678', link: 'DISCONNECTED_FROM_BROKER' }); await r.pass(MIN)
  check(/didn’t accept/.test(r.row().problem), 'a wrong password is said plainly')
  b.link = 'CONNECTED'; await r.pass(MIN)
  const on = r.row()
  check(on.status === 'on' && on.login === '•••678' && !JSON.stringify(on).includes('A Person') && !on.link, 'then it connects, keeping neither the person’s name nor the whole number')
  check(on.offered.length === 5 && on.offered.find((o: Row) => o.symbol === 'XAU/USD').least === 3646 && on.offered.find((o: Row) => o.symbol === 'EUR/USD').name === 'EURUSDm', 'and knows what this broker offers', on.offered)
}
{
  const r = await connected(); b.orders = []
  await r.trade('buy', 'EUR/USD'); await r.trade('buy', 'EUR/USD'); await r.pass(MIN)
  check(b.orders.join() === 'ORDER_TYPE_BUY EURUSDm 0.18' && r.orders()[0].state === 'open' && r.orders()[0].units === 18_000, 'a buy goes out once, at the agents’ share of the account', [b.orders, r.orders()])
  await r.pass(20 * MIN)
  check(b.orders.length === 1 && r.orders()[0].profit === 12.5, 'looking again doesn’t buy again')
  b.positions.push({ id: '9', symbol: 'EURUSDm', units: 5000, price: 1, tag: '', magic: 0, label: '', at: b.now })
  await r.trade('sell', 'EUR/USD'); await r.pass(MIN)
  check(b.orders.length === 2 && b.positions.length === 1 && b.positions[0].id === '9' && r.orders()[0].state === 'closed' && r.orders()[0].pnl === 12.5, 'the sale closes the agents’ trade, and leaves one the person made alone', [b.orders, r.orders()])
}
{
  const r = await connected(); b.orders = []; b.mood = 'lost'
  await r.trade('buy', 'EUR/USD'); await r.pass(5000); check(r.orders()[0].state === 'sent', 'an answer that never comes isn’t taken for a no'); b.mood = ''
  await r.pass(30 * MIN)
  check(b.orders.length === 1 && b.positions.length === 1 && r.orders()[0].state === 'open', 'it finds the trade there, and doesn’t buy a second')
  b.orders = []; b.mood = 'void'; await r.trade('buy', 'AAPL'); await r.pass(5000); b.mood = ''; await r.pass(40 * MIN)
  check(b.orders.length === 1 && r.orders('AAPL')[0].state === 'missed', 'if it never happened, it’s let go, not sent again')
  b.orders = []; b.mood = 'broke'; await r.trade('buy', 'BTC/USD'); await r.pass(30 * MIN)
  check(b.orders.length === 1 && /free money/.test(r.orders('BTC/USD')[0].why), 'a clear no is written down and left')
}
{
  const r = await connected(); b.orders = []; b.mood = 'down'
  await r.trade('buy', 'EUR/USD'); await r.pass(12 * MIN); b.mood = ''; await r.pass(10 * MIN)
  check(b.positions.length === 1 && r.orders()[0].state === 'open' && b.orders.length > 1, 'a closed market is tried again until it opens')
  b.mood = 'down'; await r.trade('sell', 'EUR/USD'); await r.pass(3 * 60 * MIN); check(r.orders()[0].state === 'selling', 'a sale is tried for as long as it takes'); b.mood = ''; await r.pass(10 * MIN)
  check(!b.positions.length && r.orders()[0].state === 'closed', 'and goes through when it can')
  b.mood = 'closed'; b.orders = []; await r.trade('buy', 'AAPL'); const asked = b.asked; await r.pass(90 * MIN)
  check(b.asked - asked < 200, 'waiting for a market doesn’t mean asking without a break', b.asked - asked)
  check(!b.orders.length && r.orders('AAPL')[0].state === 'missed', 'an old price means a closed market: nothing is sent, and after an hour it’s let go')
}
{
  const r = await connected(); b.orders = []
  r.crash = 'brokers:became'; await quiet(async () => { await r.trade('buy', 'EUR/USD'); await r.pass(30 * MIN) })
  check(b.orders.length === 1 && b.positions.length === 1 && r.orders()[0].state === 'open', 'the server stopping right after a buy doesn’t buy twice', [b.orders, r.orders()])
  r.crash = 'brokers:sending'; b.orders = []; await quiet(async () => { await r.trade('buy', 'AAPL'); await r.pass(30 * MIN) })
  check(b.orders.length === 1 && b.positions.length === 2, 'nor does stopping right before one', [b.orders, r.orders('AAPL')])
}
{
  const r = await connected(); b.orders = []
  await r.trade('buy', 'EUR/USD'); await r.pass(MIN); b.type = 'ACCOUNT_TRADE_MODE_REAL'; await r.trade('buy', 'AAPL'); await r.pass(5 * MIN)
  check(b.orders.length === 1 && r.row().status === 'ended' && b.deleted.length === 1 && !r.row().remote && /real-money/.test(r.row().problem), 'an account that turns out to be real is dropped before anything is placed on it', [b.orders, r.row()])
  for (const type of ['ACCOUNT_TRADE_MODE_REAL', 'ACCOUNT_TRADE_MODE_CONTEST', undefined]) { const x = await connected('mt', { type } as any); check(x.row().status === 'ended' && b.deleted.length === 1, `${type ?? 'one that doesn’t say'} never connects`) }
  check((await connected('mt', { currency: 'TZS' })).row().problem.includes('TZS') && /look, not trade/.test((await connected('mt', { trades: false })).row().problem), 'nor does another currency, or a look-only login')
}
{
  const r = await connected('mt', { balance: 1000 }); b.orders = []
  await r.trade('buy', 'EUR/USD'); await r.pass(MIN)
  check(!b.orders.length && /smallest trade/.test(r.orders()[0].why) && r.row().offered.find((o: Row) => o.symbol === 'EUR/USD').fits === false, 'a small account is told what it’s too small for, and never borrows to fit', r.orders())
  const old = PRICE.EURUSDm; b.balance = 1e5; PRICE.EURUSDm = 1.2; await r.trade('buy', 'EUR/USD', 0.2, b.now, 'x2'); await r.pass(MIN); PRICE.EURUSDm = old
  check(!b.orders.length && /too far/.test(r.orders()[1].why), 'a price that isn’t ours is left alone')
  await r.trade('buy', 'EUR/USD', 0.2, b.now - 4 * 60 * MIN, 'late'); await r.trade('buy', 'EUR/USD', 3, b.now, 'huge'); await r.trade('buy', 'GBP/USD', 0.2, b.now, 'none'); await r.pass(MIN)
  check(r.orders().length === 2, 'late buys, silly sizes and markets the broker hasn’t got are never written down', r.orders())
}
{
  const r = await connected(); b.orders = []
  await r.as('ann', 'rest', { on: true }); await r.trade('buy', 'EUR/USD'); await r.pass(6 * MIN); check(!b.orders.length, 'paused, it buys nothing')
  await r.as('ann', 'rest', { on: false }); await r.trade('buy', 'EUR/USD'); await r.pass(MIN); await r.as('ann', 'rest', { on: true }); await r.trade('sell', 'EUR/USD'); await r.pass(MIN)
  check(b.orders.length === 2 && !b.positions.length, 'and still sells')
  await r.as('ann', 'rest', { on: false }); await r.trade('buy', 'AAPL'); await r.db.patch(r.db.all('settings')[0]._id, { value: 'off' }); await r.pass(6 * MIN); check(!r.orders('AAPL')[0].sentAt, 'the off switch stops buys already on their way')
  await r.db.patch(r.db.all('settings')[0]._id, { value: 'on' }); await r.pass(6 * MIN); check(b.positions.length === 1, 'and lets them go when it’s back on')
  b.hide = true; await r.pass(5 * MIN); b.hide = false; await r.pass(5 * MIN); check(r.orders('AAPL')[0].state === 'open', 'one empty answer isn’t believed')
  b.positions = []; await r.pass(12 * MIN); check(r.orders('AAPL')[0].state === 'gone', 'a trade the person closed themselves is noticed')
  await r.trade('buy', 'EUR/USD', 0.2, b.now, 'again'); await r.pass(MIN); const n = b.orders.length; await r.as('ann', 'leave'); await r.pass(10 * MIN)
  check(b.orders.length === n && b.positions.length === 1 && b.deleted.length === 1 && r.orders('EUR/USD').pop()!.state === 'left' && (await r.as('ann', 'mine')).account === null, 'leaving deletes the login at MetaApi and touches nothing at the broker')
}
{
  const r = await connected(); b.orders = []; b.offline = true; await quiet(async () => { await r.trade('buy', 'EUR/USD'); await r.pass(11 * MIN) })
  check(!!r.row().problem && r.row().status === 'on', 'an outage is said, and the connection kept'); b.offline = false; await r.pass(10 * MIN)
  check(!r.row().problem && b.positions.length === 1, 'and it carries on afterwards')
  const w = await (async () => { b = new Broker(); b.server = false; const x = await new Room().open(); await x.as('ann', 'startMt', { platform: 'mt4', server: 'No-Such', markets: ALL, agreed: true }); await x.pass(MIN); return x })()
  check(w.row().status === 'ended' && /server name/.test(w.row().problem), 'a server MetaApi doesn’t know is said plainly')
  b = new Broker(); const u = await new Room().open(); await u.as('ann', 'startMt', { platform: 'mt5', server: 'Exness-MT5Trial7', markets: ALL, agreed: true }); await u.pass(49 * 60 * MIN)
  check(u.row().status === 'ended' && b.deleted.length === 1, 'a login nobody types is tidied up after two days')
}

console.log('cTrader')
{
  const r = await connected('ct'), row = r.row()
  check(row.status === 'on' && row.name === 'Pepper' && row.offered.length === 5, 'it connects and finds its markets', row)
  check(!JSON.stringify(row).includes('A0"') && !JSON.stringify(row).includes('"R0') && hands.unlock(row.access, row._id) === 'A0' && (() => { try { hands.unlock(row.access, 'brokers:2'); return false } catch { return true } })(), 'its keys are locked, and to this account only')
  check(!/A0|R0|access|refresh/.test(JSON.stringify(await r.as('ann', 'mine'))), 'and never reach the page')
  b.orders = []; await r.trade('buy', 'EUR/USD'); await r.pass(MIN)
  check(b.orders.join() === 'buy EURUSDm 1800000' && b.positions[0].units === 18_000 && r.orders()[0].state === 'open' && r.orders()[0].price === 1.07, 'a buy is the right size in cTrader’s own units', [b.orders, r.orders()])
  await r.trade('sell', 'EUR/USD'); await r.pass(MIN)
  check(!b.positions.length && r.orders()[0].state === 'closed' && r.orders()[0].pnl === 37, 'and the sale’s result is after its costs', r.orders())
  b.orders = []; b.mood = 'lost'; await r.trade('buy', 'EUR/USD', 0.2, b.now, 'lost'); await r.pass(5000); b.mood = ''; await r.pass(20 * MIN)
  check(b.orders.length === 1 && r.orders()[1].state === 'open', 'a line that drops mid-order doesn’t buy twice')
  b.mood = 'partial'; await r.trade('sell', 'EUR/USD'); await r.pass(5000); check(r.orders()[1].state === 'selling' && b.positions[0].units === 9000, 'half a sale isn’t called a sale'); b.mood = ''; await r.pass(6 * MIN)
  check(!b.positions.length && r.orders()[1].state === 'closed', 'and the rest is sold next')
  await r.pass(27 * 24 * 60 * MIN, false); await r.pass(10 * MIN)
  check(b.refreshed === 1 && r.row().status === 'on' && !r.row().problem, 'its keys are renewed before they run out', [b.refreshed, r.row().problem])
  b.access = 'taken away'; await r.pass(6 * MIN); check(r.row().status === 'ended' && !r.row().access, 'permission taken back at cTrader ends it here too')
}
{
  const x = await connected('ct', { isLive: true }); check(x.row().status === 'ended' && /real-money/.test(x.row().problem) && !x.row().access && !b.orders.length, 'real accounts shared by mistake are forgotten')
  const t = await connected('ct'); b.isLive = true; await t.trade('buy', 'EUR/USD'); await t.pass(MIN); check(t.row().status === 'ended' && !b.orders.length, 'and one that turns real later gets nothing placed on it')
  const two = await connected('ct', { shared: [{ ctidTraderAccountId: 77, traderLogin: 5550077 }, { ctidTraderAccountId: 78, traderLogin: 5550078 }, { ctidTraderAccountId: 79, traderLogin: 1, isLive: true }] })
  const c = (await two.as('ann', 'mine')).account.choices; check(two.row().status === 'choose' && c.length === 2, 'with several, the person picks, from the demos only', c)
  await two.as('ann', 'choose', { remote: '79' }); check(two.row().status === 'choose', 'and can’t pick a real one by hand'); await two.as('ann', 'choose', { remote: '78' }); await two.pass(MIN); check(two.row().status === 'on' && two.row().remote === '78', 'their choice is the one used')
  b = new Broker(); const r = await new Room().open()
  check(!!(await r.as('ann', 'finishCt', { code: 'good-code' })).problem, 'a code nobody set out for is refused')
  const s = await r.as('ann', 'startCt', { markets: ALL, agreed: true }); check(s.url.startsWith('https://id.ctrader.com/') && s.url.includes('scope=trading') && !s.url.includes('secret'), 'it sends people to cTrader’s own page')
  b.now += 11 * MIN; check(!!(await r.as('ann', 'finishCt', { code: 'good-code' })).problem, 'and a code that comes back too late is refused too')
}

Date.now = realNow
console.log(fails ? `\n${fails} failed` : '\nAll passed')
process.exit(fails ? 1 : 0)
