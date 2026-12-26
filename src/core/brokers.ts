/** Non-custodial broker connections. Secrets never enter saved state. Live routing stays behind the proof gate. */
import { proofGate } from './proof'

export const BROKER_STORE = 'solsense:brokers:v1'

export const BROKER_KINDS = [
  'exness', 'icmarkets', 'pepperstone', 'xm', 'deriv', 'fxcm',
  'oanda', 'ibkr', 'mt4', 'mt5',
  'robinhood', 'coinbase', 'kraken', 'binance',
] as const
export type BrokerKind = (typeof BROKER_KINDS)[number]
export type BrokerEnv = 'demo' | 'live'
export type BrokerPlatform = 'mt4' | 'mt5' | 'ctrader' | 'rest' | 'api' | 'wallet' | 'portal'

export type BrokerDef = {
  kind: BrokerKind
  name: string
  group: 'forex' | 'crypto' | 'robinhood'
  demoLabel: string
  liveLabel: string
  platforms: BrokerPlatform[]
  needs: string
  featured?: boolean
}

export const BROKER_DEFS: BrokerDef[] = [
  { kind: 'robinhood', name: 'Robinhood Chain EVM Wallet', group: 'robinhood', demoLabel: 'Paper', liveLabel: 'Live', platforms: ['wallet'], needs: 'A connected EVM wallet on chain 4663. Uniswap v4, 0x, KyberSwap and PONS. No API secret.', featured: true },
  { kind: 'exness', name: 'Exness', group: 'forex', demoLabel: 'Practice', liveLabel: 'Live', platforms: ['mt5', 'mt4'], needs: 'MetaApi token, MT login and server', featured: true },
  { kind: 'icmarkets', name: 'IC Markets', group: 'forex', demoLabel: 'Demo', liveLabel: 'Live', platforms: ['mt5', 'mt4', 'ctrader'], needs: 'MetaApi or cTrader credentials', featured: true },
  { kind: 'pepperstone', name: 'Pepperstone', group: 'forex', demoLabel: 'Demo', liveLabel: 'Live', platforms: ['mt5', 'mt4', 'ctrader'], needs: 'MetaApi or cTrader credentials', featured: true },
  { kind: 'xm', name: 'XM', group: 'forex', demoLabel: 'Demo', liveLabel: 'Live', platforms: ['mt5', 'mt4'], needs: 'MetaApi token, MT login and server' },
  { kind: 'deriv', name: 'Deriv', group: 'forex', demoLabel: 'Demo', liveLabel: 'Live', platforms: ['api', 'mt5'], needs: 'Deriv API token, or MT5 login' },
  { kind: 'fxcm', name: 'FXCM', group: 'forex', demoLabel: 'Demo', liveLabel: 'Live', platforms: ['rest', 'mt4'], needs: 'FXCM REST token, or MT4 login' },
  { kind: 'oanda', name: 'OANDA', group: 'forex', demoLabel: 'Practice', liveLabel: 'Live', platforms: ['rest'], needs: 'v20 API token and account id' },
  { kind: 'ibkr', name: 'Interactive Brokers', group: 'forex', demoLabel: 'Paper', liveLabel: 'Live', platforms: ['portal'], needs: 'Client Portal gateway session' },
  { kind: 'mt4', name: 'Generic MT4 broker', group: 'forex', demoLabel: 'Demo', liveLabel: 'Live', platforms: ['mt4'], needs: 'Custom server name, MetaApi token and login' },
  { kind: 'mt5', name: 'Generic MT5 broker', group: 'forex', demoLabel: 'Demo', liveLabel: 'Live', platforms: ['mt5'], needs: 'Custom server name, MetaApi token and login' },
  { kind: 'coinbase', name: 'Coinbase Advanced', group: 'crypto', demoLabel: 'Sandbox', liveLabel: 'Live', platforms: ['api'], needs: 'API key name' },
  { kind: 'kraken', name: 'Kraken', group: 'crypto', demoLabel: 'Demo', liveLabel: 'Live', platforms: ['api'], needs: 'API key' },
  { kind: 'binance', name: 'Binance', group: 'crypto', demoLabel: 'Testnet', liveLabel: 'Live', platforms: ['api'], needs: 'API key' },
]

/** Demo / Practice and Live server hints. Users can still type another server their broker gave them. */
export const SERVER_PRESETS: Record<string, { demo: string[]; live: string[] }> = {
  'exness:mt5': { demo: ['Exness-MT5Trial', 'Exness-MT5Trial2'], live: ['Exness-MT5Real', 'Exness-MT5Real2'] },
  'exness:mt4': { demo: ['Exness-Trial', 'Exness-Trial2'], live: ['Exness-Real', 'Exness-Real2'] },
  'icmarkets:mt5': { demo: ['ICMarketsSC-Demo'], live: ['ICMarketsSC-MT5', 'ICMarketsSC-Live'] },
  'icmarkets:mt4': { demo: ['ICMarketsSC-Demo'], live: ['ICMarketsSC-Live'] },
  'icmarkets:ctrader': { demo: ['demo.ctraderapi.com'], live: ['live.ctraderapi.com'] },
  'pepperstone:mt5': { demo: ['Pepperstone-Demo'], live: ['Pepperstone-MT5-Live01'] },
  'pepperstone:mt4': { demo: ['Pepperstone-Demo'], live: ['Pepperstone-Live'] },
  'pepperstone:ctrader': { demo: ['demo.ctraderapi.com'], live: ['live.ctraderapi.com'] },
  'xm:mt5': { demo: ['XMGlobal-MT5 Demo', 'XMGlobal-Demo'], live: ['XMGlobal-MT5', 'XMGlobal-Real'] },
  'xm:mt4': { demo: ['XMGlobal-Demo'], live: ['XMGlobal-Real'] },
  'deriv:mt5': { demo: ['Deriv-Demo'], live: ['Deriv-Server'] },
  'fxcm:mt4': { demo: ['FXCM-USDDemo01'], live: ['FXCM-USDReal01'] },
  'mt4:mt4': { demo: [], live: [] },
  'mt5:mt5': { demo: [], live: [] },
}

export type BrokerRisk = {
  maxLot: number
  maxDailyLossPct: number
  pairs: string[]
  pauseOnDrawdown: boolean
}

export type BrokerConnection = {
  id: string
  kind: BrokerKind
  env: BrokerEnv
  platform: BrokerPlatform
  server: string
  label: string
  accountHint: string
  risk: BrokerRisk
  demoRouting: boolean
  liveRouting: boolean
  lastTest: { at: number; mode: 'simulated' | 'live'; ok: boolean; why: string } | null
}

export type BrokerState = { v: 1; connections: BrokerConnection[] }

export type BrokerDraft = {
  kind: BrokerKind
  env: BrokerEnv
  platform?: BrokerPlatform
  server?: string
  accountId: string
  secret: string
  risk?: Partial<BrokerRisk>
}

const SECRET_KEYS = ['secret', 'token', 'apiKey', 'api_key', 'privateKey', 'private_key', 'password', 'passphrase']

export const DEFAULT_RISK: BrokerRisk = { maxLot: 0.1, maxDailyLossPct: 3, pairs: ['EUR/USD', 'BTC/USD'], pauseOnDrawdown: true }

export function emptyBrokers(): BrokerState {
  return { v: 1, connections: [] }
}

export function brokerDef(kind: BrokerKind) {
  return BROKER_DEFS.find(b => b.kind === kind)!
}

export function defaultPlatform(kind: BrokerKind): BrokerPlatform {
  return brokerDef(kind).platforms[0]
}

export function serverChoices(kind: BrokerKind, platform: BrokerPlatform, env: BrokerEnv): string[] {
  const row = SERVER_PRESETS[`${kind}:${platform}`]
  if (!row) return []
  return env === 'live' ? row.live : row.demo
}

export function maskAccount(accountId: string) {
  const s = accountId.trim()
  if (!s) return 'no account'
  if (s.length <= 4) return '••••'
  return `${s.slice(0, 2)}••••${s.slice(-2)}`
}

export function maskSecret(secret: string) {
  const s = secret.trim()
  if (!s) return ''
  return `••••${s.slice(-2)}`
}

function needsServer(platform: BrokerPlatform) {
  return platform === 'mt4' || platform === 'mt5' || platform === 'ctrader'
}

/** Format checks only. A secret is inspected here and then dropped. */
export function validateBroker(draft: BrokerDraft): { ok: boolean; why: string } {
  if (!BROKER_KINDS.includes(draft.kind)) return { ok: false, why: 'Unknown broker.' }
  if (draft.env !== 'demo' && draft.env !== 'live') return { ok: false, why: 'Choose Demo / Practice or Live.' }
  const def = brokerDef(draft.kind)
  const platform = draft.platform ?? defaultPlatform(draft.kind)
  if (!def.platforms.includes(platform)) return { ok: false, why: `${def.name} does not use that platform.` }
  const account = draft.accountId.trim()
  const secret = draft.secret.trim()
  const server = (draft.server ?? '').trim()
  if (draft.kind === 'robinhood') {
    if (account && !/^0x[a-fA-F0-9]{40}$/.test(account)) return { ok: false, why: 'That is not a Robinhood Chain wallet address.' }
    if (secret) return { ok: false, why: 'A Robinhood Chain wallet connection does not take a private key.' }
    return { ok: true, why: 'Robinhood Chain wallet format is fine. The wallet itself signs; ArcSense never holds the key.' }
  }
  if (needsServer(platform) && server.length < 3) return { ok: false, why: 'Enter the broker server name. Presets are listed for this broker.' }
  if ((draft.kind === 'mt4' || draft.kind === 'mt5') && server.length < 3) return { ok: false, why: 'A generic MT4/MT5 broker needs its own server name.' }
  if (account.length < 3) return { ok: false, why: 'Enter the account id or MT login.' }
  if (secret.length < 8) return { ok: false, why: 'Enter the API token or password for this check. It will not be saved.' }
  if (draft.kind === 'oanda' && !/^[A-Za-z0-9-]{3,64}$/.test(account)) return { ok: false, why: 'OANDA account ids are letters, digits and dashes.' }
  if (draft.kind === 'exness' && draft.env === 'demo' && platform === 'mt5' && server && !server.startsWith('Exness-')) {
    return { ok: false, why: 'An Exness MT5 practice server name starts with Exness-, for example Exness-MT5Trial.' }
  }
  return { ok: true, why: 'Format checks passed.' }
}

/**
 * Test a connection. No broker key vault is configured in this build, so a passing check is a
 * simulated handshake and says so. Nothing here places an order or claims a live broker answered.
 */
export function testBroker(draft: BrokerDraft, now = Date.now()): { ok: boolean; mode: 'simulated' | 'live'; why: string; at: number } {
  const v = validateBroker(draft)
  if (!v.ok) return { ok: false, mode: 'simulated', why: v.why, at: now }
  const def = brokerDef(draft.kind)
  const platform = draft.platform ?? defaultPlatform(draft.kind)
  const env = draft.env === 'live' ? def.liveLabel : def.demoLabel
  const server = (draft.server ?? '').trim()
  const where = server ? ` on ${server}` : ''
  return {
    ok: true,
    mode: 'simulated',
    why: `Simulated handshake for ${def.name} ${platform.toUpperCase()} ${env}${where}. No broker key vault is configured, so this did not contact ${def.name} and did not place an order.`,
    at: now,
  }
}

export function clampRisk(risk: Partial<BrokerRisk> | undefined, fallback: BrokerRisk = DEFAULT_RISK): BrokerRisk {
  const maxLot = Number(risk?.maxLot)
  const loss = Number(risk?.maxDailyLossPct)
  const pairs = Array.isArray(risk?.pairs) ? risk!.pairs.map(p => String(p).trim()).filter(Boolean).slice(0, 12) : fallback.pairs
  return {
    maxLot: Number.isFinite(maxLot) ? Math.min(50, Math.max(0.01, Math.round(maxLot * 100) / 100)) : fallback.maxLot,
    maxDailyLossPct: Number.isFinite(loss) ? Math.min(20, Math.max(0.5, Math.round(loss * 10) / 10)) : fallback.maxDailyLossPct,
    pairs: pairs.length ? pairs : fallback.pairs,
    pauseOnDrawdown: risk?.pauseOnDrawdown ?? fallback.pauseOnDrawdown,
  }
}

export function proofPassed(pnls: number[], luck: number[], equity: number[]) {
  return proofGate(pnls, luck, equity).passed
}

/** Live orders stay locked until proof passes. Demo / Practice routing can be turned on for testing. */
export function routeDecision(conn: BrokerConnection, want: BrokerEnv, proofOk: boolean): { ok: boolean; why: string } {
  if (want === 'demo') {
    if (conn.env !== 'demo') return { ok: false, why: 'This connection is set to Live. Switch it to Demo / Practice to test routing.' }
    if (!conn.demoRouting) return { ok: false, why: 'Demo / Practice routing is off for this connection.' }
    return { ok: true, why: 'Demo / Practice routing is on. No live order is sent.' }
  }
  if (!proofOk) return { ok: false, why: 'Live order routing is locked until the proof gate passes.' }
  if (conn.env !== 'live') return { ok: false, why: 'This connection is still on Demo / Practice.' }
  if (!conn.liveRouting) return { ok: false, why: 'Live routing is off for this connection.' }
  return { ok: true, why: 'Proof passed. Live routing is enabled for this connection. ArcSense still does not hold the keys.' }
}

export function saveConnection(state: BrokerState, draft: BrokerDraft, test: BrokerConnection['lastTest'] = null): { state: BrokerState; connection: BrokerConnection | null; why: string } {
  const v = validateBroker(draft)
  if (!v.ok) return { state, connection: null, why: v.why }
  const def = brokerDef(draft.kind)
  const platform = draft.platform ?? defaultPlatform(draft.kind)
  const server = (draft.server ?? '').trim()
  const connection: BrokerConnection = {
    id: `${draft.kind}-${platform}-${draft.env}-${maskAccount(draft.accountId || draft.kind)}`,
    kind: draft.kind,
    env: draft.env === 'live' ? 'live' : 'demo',
    platform,
    server,
    label: `${def.name} · ${platform.toUpperCase()} · ${draft.env === 'live' ? def.liveLabel : def.demoLabel}`,
    accountHint: maskAccount(draft.accountId || def.name),
    risk: clampRisk(draft.risk),
    demoRouting: draft.env !== 'live',
    liveRouting: false,
    lastTest: test,
  }
  const connections = [...state.connections.filter(c => c.id !== connection.id), connection]
  return { state: { v: 1, connections }, connection, why: 'Saved without the API secret or password.' }
}

export function setRouting(state: BrokerState, id: string, patch: { demoRouting?: boolean; liveRouting?: boolean }, proofOk: boolean): BrokerState {
  return {
    v: 1,
    connections: state.connections.map(c => {
      if (c.id !== id) return c
      const liveRouting = patch.liveRouting == null ? c.liveRouting : patch.liveRouting && proofOk && c.env === 'live'
      return { ...c, demoRouting: patch.demoRouting ?? c.demoRouting, liveRouting }
    }),
  }
}

export function setRisk(state: BrokerState, id: string, risk: Partial<BrokerRisk>): BrokerState {
  return { v: 1, connections: state.connections.map(c => c.id === id ? { ...c, risk: clampRisk(risk, c.risk) } : c) }
}

export function removeConnection(state: BrokerState, id: string): BrokerState {
  return { v: 1, connections: state.connections.filter(c => c.id !== id) }
}

/** True when a saved blob contains a raw secret field or the secret text itself. */
export function leaksSecret(saved: unknown, secret: string) {
  const raw = JSON.stringify(saved)
  if (secret.trim() && raw.includes(secret.trim())) return true
  const walk = (v: unknown): boolean => {
    if (!v || typeof v !== 'object') return false
    if (Array.isArray(v)) return v.some(walk)
    return Object.entries(v as Record<string, unknown>).some(([k, val]) => SECRET_KEYS.includes(k) || walk(val))
  }
  return walk(saved)
}

type Store = { getItem(k: string): string | null; setItem(k: string, v: string): void; removeItem(k: string): void }

function store(): Store | null {
  try { return typeof localStorage === 'undefined' ? null : localStorage } catch { return null }
}

export function loadBrokers(mem: Store | null = store()): BrokerState {
  if (!mem) return emptyBrokers()
  try {
    const raw = mem.getItem(BROKER_STORE)
    if (!raw) return emptyBrokers()
    const parsed = JSON.parse(raw) as BrokerState
    if (parsed?.v !== 1 || !Array.isArray(parsed.connections)) return emptyBrokers()
    if (leaksSecret(parsed, '')) return emptyBrokers()
    return {
      v: 1,
      connections: parsed.connections.filter(c => BROKER_KINDS.includes(c.kind)).map(c => ({
        ...c,
        env: c.env === 'live' ? 'live' : 'demo',
        platform: c.platform ?? defaultPlatform(c.kind),
        server: typeof c.server === 'string' ? c.server : '',
        liveRouting: false,
        risk: clampRisk(c.risk),
      })),
    }
  } catch { return emptyBrokers() }
}

export function saveBrokers(state: BrokerState, mem: Store | null = store()) {
  if (!mem) return
  if (leaksSecret(state, '')) return
  try { mem.setItem(BROKER_STORE, JSON.stringify(state)) } catch { /* full or private */ }
}
