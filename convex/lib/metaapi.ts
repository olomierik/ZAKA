// MetaTrader 4 and 5 accounts through MetaApi (metaapi.cloud/docs, read 2026-12-26). A person types their login on MetaApi's
// own page, so SOLSENSE never has it. Our token stays on the server.
import { Broken, MAGIC, type Account, type Hands, type Held, type Result, type Spec } from './broker'

const MAKE = 'https://mt-provisioning-api-v1.agiliumtrade.agiliumtrade.ai/users/current/accounts'
const trade = (region: string) => { if (!/^[a-z0-9-]{2,30}$/.test(region)) throw new Error('MetaApi gave a strange region'); return `https://mt-client-api-v1.${region}.agiliumtrade.ai/users/current/accounts` }
const pause = (ms: number) => new Promise(r => setTimeout(r, ms))
const hex = (n: number) => [...crypto.getRandomValues(new Uint8Array(n))].map(b => b.toString(16).padStart(2, '0')).join('')
const idOk = (id: string) => { if (!/^[A-Za-z0-9-]{8,64}$/.test(id)) throw new Error('MetaApi gave a strange account id'); return id }

type Answer = { status: number; body: any; retry: number }
async function ask(token: string, method: string, url: string, body?: unknown, extra: Record<string, string> = {}): Promise<Answer> {
  const r = await fetch(url, { method, headers: { 'auth-token': token, accept: 'application/json', ...(body ? { 'content-type': 'application/json' } : {}), ...extra }, signal: AbortSignal.timeout(45_000), ...(body ? { body: JSON.stringify(body) } : {}) })
  return { status: r.status, body: await r.json().catch(() => null), retry: Number(r.headers.get('retry-after')) || 0 }
}
/** MetaApi's reason, without anything secret: its messages can repeat a login or a token. */
const reason = (a: Answer) => {
  const code = String(a.body?.details?.code ?? a.body?.details ?? '')
  if (/E_SRV_NOT_FOUND/.test(code)) return 'MetaApi doesn’t know that server name. Copy it exactly from your broker’s email or app.'
  if (/E_AUTH|E_PASSWORD_CHANGE/.test(code)) return 'Your broker didn’t accept that login. Check the number, the password and the server.'
  if (/E_TRADING_ACCOUNT_DISABLED/.test(code)) return 'Your broker says this account is switched off. Demo accounts often expire: make a new one.'
  if (a.status === 401 || a.status === 403) return 'SOLSENSE’s own MetaApi account isn’t working right now. It isn’t anything you did.'
  if (a.status === 429) return 'MetaApi is busy. We’ll try again in a few minutes.'
  return `MetaApi couldn’t do that just now (${a.status}).`
}

/** Does MetaApi accept our token? */
export async function tokenWorks(token: string): Promise<string> { try { const r = await ask(token, 'GET', MAKE); return r.status === 200 ? 'works' : reason(r) } catch { return 'MetaApi didn’t answer.' } }
/** Makes an empty account at MetaApi for one server, and the page where its owner types the login. */
export async function makeAccount(token: string, o: { platform: 'mt4' | 'mt5'; server: string; name: string }): Promise<{ id: string; link: string }> {
  const once = hex(16)
  let made: Answer
  for (let i = 0; ; i++) {
    made = await ask(token, 'POST', MAKE, { name: o.name, server: o.server, platform: o.platform, magic: MAGIC }, { 'transaction-id': once })
    if (made.status !== 202 || i >= 4) break
    await pause(Math.min(60, Math.max(3, made.retry)) * 1000) // Still finding the server. The same transaction id never makes two.
  }
  if (made.status !== 201 && made.status !== 200 || !made.body?.id) throw new Broken(made.status === 202 ? 'MetaApi is still looking for that server. Try again in a few minutes.' : reason(made), true)
  const id = idOk(String(made.body.id))
  return { id, link: await loginLink(token, id) }
}
export async function loginLink(token: string, id: string): Promise<string> {
  const r = await ask(token, 'PUT', `${MAKE}/${idOk(id)}/configuration-link?ttlInDays=2`), link = String(r.body?.configurationLink ?? '')
  // The page people are sent to must be MetaApi's own.
  if (r.status !== 200 || !link.startsWith('https://app.metaapi.cloud/')) throw new Broken(reason(r))
  return link
}
/** How far the login has got. It starts the account when the login is in. */
export async function lookAt(token: string, id: string): Promise<{ step: 'login' | 'starting' | 'refused' | 'ready' | 'gone'; region: string }> {
  const r = await ask(token, 'GET', `${MAKE}/${idOk(id)}`)
  if (r.status === 404) return { step: 'gone', region: '' }
  if (r.status !== 200 || !r.body) throw new Broken(reason(r))
  const { state, connectionStatus, region = 'new-york', login } = r.body
  if (state === 'DRAFT' || !login) return { step: 'login', region }
  if (state === 'UNDEPLOYED' || state === 'CREATED' || state === 'DEPLOY_FAILED') { await ask(token, 'POST', `${MAKE}/${id}/deploy`); return { step: 'starting', region } }
  if (state !== 'DEPLOYED') return { step: 'starting', region }
  return { step: connectionStatus === 'CONNECTED' ? 'ready' : connectionStatus === 'DISCONNECTED_FROM_BROKER' ? 'refused' : 'starting', region }
}
/** Removes the account from MetaApi, and the login with it. Nothing happens at the broker. */
export async function forget(token: string, id: string): Promise<boolean> {
  const r = await ask(token, 'DELETE', `${MAKE}/${idOk(id)}?executeForAllReplicas=true`)
  return r.status === 204 || r.status === 200 || r.status === 404
}

const DONE = [0, 10008, 10009, 10010, 10025]
/** The broker may have done it: we look before doing anything else. */
const UNSURE = [1, 128, -7, -11, 10012]
const LATER = [10004, 10018, 10020, 10021, 10024, 10031, -10, 132, 136, 138, 146]
const NO: Record<number, string> = { 10014: 'the broker didn’t take that size', 10017: 'trading is switched off on this account', 10018: 'the market was closed', 132: 'the market was closed', 10019: 'there wasn’t enough free money', 134: 'there wasn’t enough free money' }

export function metaapi(token: string, id: string, region: string): Hands {
  const at = `${trade(region)}/${idOk(id)}`, sizes = new Map<string, number>()
  const get = async (path: string) => { const r = await ask(token, 'GET', at + path); if (r.status !== 200) throw new Broken(reason(r)); return r.body }
  const spec = async (symbol: string): Promise<Spec> => {
    const s = await get(`/symbols/${encodeURIComponent(symbol)}/specification`), lot = Number(s.contractSize)
    if (!(lot > 0 && s.minVolume > 0 && s.volumeStep > 0)) return { min: Infinity, step: 1, max: 0, open: false }
    sizes.set(symbol, lot)
    return { min: s.minVolume * lot, step: s.volumeStep * lot, max: (s.maxVolume || 100) * lot, open: !s.tradeMode || s.tradeMode === 'SYMBOL_TRADE_MODE_FULL' || s.tradeMode === 'SYMBOL_TRADE_MODE_LONGONLY' }
  }
  const lots = async (symbol: string, units: number) => { if (!sizes.has(symbol)) await spec(symbol); const lot = sizes.get(symbol); if (!lot) throw new Broken('Your broker didn’t say how big a trade is.'); return Number((units / lot).toFixed(8)) }
  const order = async (body: object): Promise<Result & { code?: number }> => {
    let r: Answer
    try { r = await ask(token, 'POST', `${at}/trade`, body) } catch { return { ok: false, sure: false, again: false, why: 'the answer never came back' } }
    const code = Number(r.body?.numericCode)
    if (r.status === 200 && DONE.includes(code)) return { ok: true, code, ...(r.body.positionId ? { id: String(r.body.positionId) } : {}) }
    if (r.status >= 500 || r.status === 200 && (UNSURE.includes(code) || !Number.isFinite(code))) return { ok: false, sure: false, again: false, why: 'the answer never came back' }
    return { ok: false, sure: true, again: LATER.includes(code) || r.status === 429, why: NO[code] ?? (r.status === 200 ? `the broker refused it (${String(r.body?.stringCode ?? code).slice(0, 60)})` : 'the broker couldn’t be reached') }
  }
  return {
    spec, close() {},
    async account(): Promise<Account> {
      const a = await get('/account-information?refreshTerminalState=true')
      return { demo: a.type === 'ACCOUNT_TRADE_MODE_DEMO', currency: String(a.currency), balance: Number(a.balance), equity: Number(a.equity), login: String(a.login), broker: String(a.broker).slice(0, 60), trades: a.tradeAllowed !== false && a.investorMode !== true }
    },
    async symbols() { const r = await get('/symbols'); return Array.isArray(r) ? r.filter(s => typeof s === 'string') : [] },
    async price(symbol) {
      const p = await get(`/symbols/${encodeURIComponent(symbol)}/current-price`)
      // A closed market keeps showing its last price, so an old one doesn't count.
      return p?.bid > 0 && p?.ask > 0 && !(Date.now() - Date.parse(p.time) > 600_000) ? { bid: Number(p.bid), ask: Number(p.ask) } : null
    },
    async held() {
      const out: Held[] = []
      for (const p of (await get('/positions?refreshTerminalState=true')) as any[]) {
        const ours = p.magic === MAGIC
        if (ours && !sizes.has(p.symbol)) await spec(p.symbol)
        out.push({ id: String(p.id), symbol: String(p.symbol), units: Number(p.volume) * (sizes.get(p.symbol) ?? 0), buy: p.type === 'POSITION_TYPE_BUY', price: Number(p.openPrice), profit: Number(p.profit), tag: String(p.clientId ?? '').split('_')[1] ?? '', ours, at: Date.parse(p.time) || 0 })
      }
      return out
    },
    async buy(symbol, units, tag) { return order({ actionType: 'ORDER_TYPE_BUY', symbol, volume: await lots(symbol, units), clientId: `SS_${tag}_1`, magic: MAGIC }) },
    async sell(p, units) {
      const r = await order(units < p.units - 1e-9 ? { actionType: 'POSITION_PARTIAL', positionId: p.id, volume: await lots(p.symbol, units) } : { actionType: 'POSITION_CLOSE_ID', positionId: p.id })
      // 10008: the broker has it but hasn't done it yet. 10010: only some of it. Either way, we look again.
      if (r.ok && (r.code === 10008 || r.code === 10010)) return { ok: false, sure: r.code === 10010, again: true, why: r.code === 10010 ? 'only part of it sold' : 'your broker is still working on it' }
      return r.ok ? { ok: true, pnl: p.profit * Math.min(1, units / p.units) } : r
    },
  }
}
