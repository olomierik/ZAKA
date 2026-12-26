// cTrader accounts through Spotware's Open API (help.ctrader.com/open-api and its published message definitions, read 2026-12-26).
// Only the demo address is in here. Spotware keeps real accounts on another one, so this file can't trade real money.
import { Broken, type Account, type Hands, type Held, type Result, type Spec } from './broker'

const DEMO = 'wss://demo.ctraderapi.com:5036'
export const LABEL = 'SOLSENSE'
const T = {
  app: 2100, account: 2102, order: 2106, closing: 2111, assets: 2112, assetsBack: 2113, symbols: 2114, symbolsBack: 2115, byId: 2116, byIdBack: 2117, trader: 2121, traderBack: 2122,
  held: 2124, heldBack: 2125, done: 2126, watch: 2127, spot: 2131, orderError: 2132, error: 2142, accounts: 2149, accountsBack: 2150, profit: 2187, profitBack: 2188,
} as const
const BEAT = 51, COMMON_ERROR = 50
type Message = { payloadType: number; clientMsgId?: string; payload: any }

export type App = { id: string; secret: string }
export type Tokens = { access: string; refresh: string; until: number }

/** Where a person says yes, on cTrader's own site. */
export const grantUrl = (id: string, back: string) => `https://id.ctrader.com/my/settings/openapi/grantingaccess/?client_id=${encodeURIComponent(id)}&redirect_uri=${encodeURIComponent(back)}&scope=trading&product=web`
export async function tokens(app: App, by: { code: string; back: string } | { refresh: string }): Promise<Tokens> {
  const q = new URLSearchParams({ ...('code' in by ? { grant_type: 'authorization_code', code: by.code, redirect_uri: by.back } : { grant_type: 'refresh_token', refresh_token: by.refresh }), client_id: app.id, client_secret: app.secret })
  const j = await fetch(`https://openapi.ctrader.com/apps/token?${q}`, { headers: { accept: 'application/json' }, signal: AbortSignal.timeout(20_000) }).then(r => r.json(), () => null) as any
  if (!j?.accessToken || !j.refreshToken) throw new Broken(j && j.errorCode ? 'cTrader didn’t accept that sign-in. It only lasts a minute, so please connect again.' : 'cTrader didn’t answer. Please try again.', !!j?.errorCode)
  return { access: j.accessToken, refresh: j.refreshToken, until: Date.now() + (Number(j.expiresIn) || 2_628_000) * 1000 }
}

/** One conversation with cTrader: ask, and wait for the answer that carries the same id. */
class Wire {
  private n = 0; private waits = new Set<{ take: (m: Message) => boolean; fail: (e: Error) => void }>(); private beat?: ReturnType<typeof setInterval>; private ws!: WebSocket
  async open() {
    await new Promise<void>((ok, no) => {
      const ws = this.ws = new WebSocket(DEMO), late = setTimeout(() => { ws.close(); no(new Broken('cTrader didn’t answer.')) }, 15_000)
      ws.onopen = () => { clearTimeout(late); ok() }
      ws.onerror = () => { clearTimeout(late); no(new Broken('cTrader didn’t answer.')) }
      ws.onclose = () => { for (const w of [...this.waits]) w.fail(new Broken('cTrader closed the line.')) }
      ws.onmessage = e => { let m: Message; try { m = JSON.parse(String(e.data)) } catch { return } for (const w of [...this.waits]) if (w.take(m)) break }
    })
    this.beat = setInterval(() => { try { this.ws.send(JSON.stringify({ payloadType: BEAT, payload: {} })) } catch { /* closing */ } }, 9_000)
    return this
  }
  close() { clearInterval(this.beat); try { this.ws.close() } catch { /* closed */ } }
  /** Sends one message and hears every answer to it until `end` says that's the one. */
  talk(payloadType: number, payload: object, end: (m: Message) => boolean, ms = 20_000, any = false): Promise<Message> {
    const clientMsgId = `s${++this.n}`
    return new Promise((ok, no) => {
      const stop = () => { clearTimeout(late); this.waits.delete(w) }
      const w = { take: (m: Message) => { if (!any && m.clientMsgId !== clientMsgId || !end(m)) return false; stop(); ok(m); return true }, fail: (e: Error) => { stop(); no(e) } }
      const late = setTimeout(() => w.fail(new Broken('cTrader took too long.')), ms)
      this.waits.add(w)
      try { this.ws.send(JSON.stringify({ clientMsgId, payloadType, payload })) } catch { w.fail(new Broken('cTrader closed the line.')) }
    })
  }
  async ask(payloadType: number, payload: object): Promise<any> {
    const m = await this.talk(payloadType, payload, () => true)
    if (m.payloadType === T.error || m.payloadType === COMMON_ERROR) throw new Broken(...say(String(m.payload?.errorCode ?? '')))
    return m.payload
  }
}
const say = (code: string): [string, boolean] =>
  /TOKEN|NOT_AUTHORIZED|ACCOUNT_NOT_FOUND/.test(code) ? ['cTrader says we’re no longer allowed on this account. Connect it again.', true]
    : /CLIENT/.test(code) ? ['SOLSENSE’s own cTrader app isn’t working right now. It isn’t anything you did.', false]
      : /MAINTENANCE/.test(code) ? ['cTrader is being worked on. We’ll try again in a few minutes.', false] : [`cTrader couldn’t do that just now (${code.slice(0, 50)}).`, false]

async function hello(app: App) { const w = await new Wire().open(); try { await w.ask(T.app, { clientId: app.id, clientSecret: app.secret }) } catch (e) { w.close(); throw e } return w }

/** Does cTrader accept our app? */
export async function appWorks(app: App): Promise<string> { try { (await hello(app)).close(); return 'works' } catch (e) { return (e as Error).message } }
/** The demo accounts a person shared. Real ones are counted, never kept. */
export async function demoAccounts(app: App, access: string): Promise<{ demos: { id: string; login: string; broker: string }[]; real: number }> {
  const w = await hello(app)
  try {
    const list = ((await w.ask(T.accounts, { accessToken: access })).ctidTraderAccount ?? []) as any[]
    return { demos: list.filter(a => a.isLive !== true).map(a => ({ id: String(a.ctidTraderAccountId), login: String(a.traderLogin ?? ''), broker: String(a.brokerTitleShort ?? 'cTrader').slice(0, 60) })), real: list.filter(a => a.isLive === true).length }
  } finally { w.close() }
}

export async function ctrader(app: App, access: string, id: string): Promise<Hands> {
  const w = await hello(app), me = { ctidTraderAccountId: Number(id) }
  try {
    // Asked every time: an account only counts as a demo if cTrader still says so.
    const mine = ((await w.ask(T.accounts, { accessToken: access })).ctidTraderAccount ?? []).find((a: any) => String(a.ctidTraderAccountId) === id)
    if (!mine) throw new Broken('cTrader says we’re no longer allowed on this account. Connect it again.', true)
    if (mine.isLive === true) return { account: async () => ({ demo: false, currency: '', balance: 0, equity: 0, login: '', broker: '', trades: false }), close: () => w.close() } as Hands
    await w.ask(T.account, { ...me, accessToken: access })
  } catch (e) { w.close(); throw e }

  let names: Map<string, number> | null = null
  const load = async () => (names ??= new Map((((await w.ask(T.symbols, me)).symbol ?? []) as any[]).filter(s => s.enabled !== false && s.symbolName).map(s => [String(s.symbolName), Number(s.symbolId)])))
  const idOf = async (symbol: string) => { const n = (await load()).get(symbol); if (n === undefined) throw new Broken(`Your broker no longer offers ${symbol}.`); return n }
  const positions = async () => ((await w.ask(T.held, me)).position ?? []) as any[]
  const profits = async () => { const r = await w.ask(T.profit, me), by = 10 ** Number(r.moneyDigits ?? 2); return new Map(((r.positionUnrealizedPnL ?? []) as any[]).map(p => [String(p.positionId), Number(p.netUnrealizedPnL) / by])) }

  /** Sends an order and waits for what became of it. Silence isn't a no: the order may have gone through. */
  const order = async (type: number, body: object): Promise<Result> => {
    let m: Message, part: any = null
    // 2 and 4: it's in. 11: some of it is done, and the rest is on its way.
    const last = (x: Message) => { const k = Number(x.payload?.executionType); if (x.payloadType === T.done && k === 11) part = x.payload; return x.payloadType !== T.done || ![2, 4, 11].includes(k) }
    try { m = await w.talk(type, { ...me, ...body }, last, 25_000) } catch { return { ok: false, sure: false, again: false, why: 'the answer never came back' } }
    const p = m.payload ?? {}, kind = Number(p.executionType)
    if (m.payloadType === T.done && kind === 3) {
      const c = p.deal?.closePositionDetail, by = 10 ** Number(c?.moneyDigits ?? p.deal?.moneyDigits ?? 2)
      return { ok: true, ...(p.position?.positionId ? { id: String(p.position.positionId) } : {}), ...(p.deal?.executionPrice ? { price: Number(p.deal.executionPrice) } : {}), ...(c ? { pnl: (Number(c.grossProfit) + Number(c.swap) + Number(c.commission)) / by } : {}) }
    }
    if (part) return type === T.order ? { ok: true, ...(part.position?.positionId ? { id: String(part.position.positionId) } : {}) } : { ok: false, sure: true, again: true, why: 'only part of it sold' }
    const code = String(p.errorCode ?? p.order?.errorCode ?? 'REFUSED')
    return { ok: false, sure: true, again: /CLOSED|MAINTENANCE|FREQUENCY|BLOCKED/.test(code), why: /CLOSED/.test(code) ? 'the market was closed' : /NOT_ENOUGH/.test(code) ? 'there wasn’t enough free money' : /VOLUME/.test(code) ? 'the broker didn’t take that size' : `the broker refused it (${code.slice(0, 60)})` }
  }
  return {
    close: () => w.close(),
    async account(): Promise<Account> {
      const [{ trader: t }, assets, open] = await Promise.all([w.ask(T.trader, me), w.ask(T.assets, me), profits()])
      const balance = Number(t.balance) / 10 ** Number(t.moneyDigits ?? 2), sum = [...open.values()].reduce((s, x) => s + x, 0)
      return { demo: true, currency: String((assets.asset ?? []).find((a: any) => String(a.assetId) === String(t.depositAssetId))?.name ?? '?'), balance, equity: balance + sum, login: String(t.traderLogin ?? ''), broker: String(t.brokerName ?? 'cTrader').slice(0, 60), trades: Number(t.accessRights ?? 0) === 0 }
    },
    async symbols() { return [...(await load()).keys()] },
    async spec(symbol): Promise<Spec> {
      const s = ((await w.ask(T.byId, { ...me, symbolId: [await idOf(symbol)] })).symbol ?? [])[0]
      return s && Number(s.minVolume) > 0 ? { min: Number(s.minVolume) / 100, step: Number(s.stepVolume || s.minVolume) / 100, max: Number(s.maxVolume || 1e13) / 100, open: Number(s.tradingMode ?? 0) === 0 } : { min: Infinity, step: 1, max: 0, open: false }
    },
    async price(symbol) {
      const symbolId = await idOf(symbol), now = { bid: 0, ask: 0 }
      try {
        await w.talk(T.watch, { ...me, symbolId: [symbolId] }, m => {
          if (m.payloadType !== T.spot || Number(m.payload?.symbolId) !== symbolId) return false
          if (m.payload.bid) now.bid = Number(m.payload.bid) / 1e5
          if (m.payload.ask) now.ask = Number(m.payload.ask) / 1e5
          return now.bid > 0 && now.ask > 0
        }, 8_000, true)
      } catch { return null }
      return now
    },
    async held() {
      const list = await positions(), open = list.length ? await profits() : new Map<string, number>(), back = new Map([...(await load())].map(([name, n]) => [n, name]))
      return list.map((p): Held => ({ id: String(p.positionId), symbol: back.get(Number(p.tradeData.symbolId)) ?? '', units: Number(p.tradeData.volume) / 100, buy: Number(p.tradeData.tradeSide) === 1, price: Number(p.price ?? 0), profit: open.get(String(p.positionId)) ?? 0, tag: String(p.tradeData.comment ?? ''), ours: p.tradeData.label === LABEL, at: Number(p.tradeData.openTimestamp ?? 0) }))
    },
    async buy(symbol, units, tag) { return order(T.order, { symbolId: await idOf(symbol), orderType: 1, tradeSide: 1, volume: Math.round(units * 100), label: LABEL, comment: tag, clientOrderId: tag }) },
    async sell(p, units) { return order(T.closing, { positionId: Number(p.id), volume: Math.round(Math.min(units, p.units) * 100) }) },
  }
}
