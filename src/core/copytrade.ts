/** Copy-trade vaults and the high-water-mark performance fee. Paper only until the proof gate passes. */
import { route } from './execution'
import { expectancy, maxDrawdown, sharpe } from './math'
import { proofGate } from './proof'
import type { DeskFill, MarketKind, Quote, StrategyId } from './types'

export const COPY_STORE = 'solsense:copytrade:v1'
export const ALLOC = { min: 500, max: 100_000, default: 5_000 } as const
export const DESK_CASH = 10_000

export const VAULT_IDS = ['conservative', 'balanced', 'pons'] as const
export type VaultId = (typeof VAULT_IDS)[number]

export type VaultDef = {
  id: VaultId
  name: string
  markets: MarketKind[]
  marketLabel: string
  strategies: string
  risk: number
  feeRate: number
  maxDrawdown: number
  blurb: string
}

export const VAULTS: VaultDef[] = [
  {
    id: 'conservative',
    name: 'Majors + Forex + Stock Coins Conservative',
    markets: ['forex', 'major', 'stock'],
    marketLabel: 'Forex, crypto majors and stock coins',
    strategies: 'Session, reversion and trend, sized down',
    risk: 0.6,
    feeRate: 0.10,
    maxDrawdown: 8,
    blurb: 'Lower risk on EUR, GBP, yen, gold, BTC, ETH and tokenized stock coins. No PONS launchpad coins.',
  },
  {
    id: 'balanced',
    name: 'Multi-Market + Stock Coins Balanced',
    markets: ['launchpad', 'stock', 'forex', 'major'],
    marketLabel: 'All desk markets',
    strategies: 'The full seven-agent mix at 1.0× risk',
    risk: 1,
    feeRate: 0.15,
    maxDrawdown: 12,
    blurb: 'Copies every paper fill the desk takes, across PONS coins, stock coins, forex and majors.',
  },
  {
    id: 'pons',
    name: 'Robinhood Chain & PONS High-Beta',
    markets: ['launchpad'],
    marketLabel: 'Robinhood Chain and PONS coins',
    strategies: 'Order-flow and momentum, higher volatility',
    risk: 1.4,
    feeRate: 0.20,
    maxDrawdown: 15,
    blurb: 'Only Robinhood Chain launchpad fills. Wider swings, and a higher performance fee.',
  },
]

export type CopyPosition = {
  symbol: string
  market: MarketKind
  strategy: StrategyId
  qty: number
  entry: number
  cost: number
}

export type CopyFill = {
  id: string
  at: number
  step: number
  vault: VaultId
  symbol: string
  market: MarketKind
  side: 'buy' | 'sell'
  price: number
  qty: number
  notional: number
  fee: number
  slipBps: number
  action: DeskFill['action']
  pnl: number
}

export type FeeEvent = {
  at: number
  step: number
  vault: VaultId
  grossGain: number
  previousHWM: number
  newHWM: number
  feeRate: number
  platformFee: number
  userNetGain: number
}

export type CopyAccount = {
  vault: VaultId
  allocation: number
  cash: number
  maxDrawdown: number
  status: 'following' | 'paused' | 'stopped'
  pauseReason: string | null
  highWaterMark: number
  peak: number
  grossEquity: number
  grossPnl: number
  newHighProfit: number
  accruedPerformanceFee: number
  totalFeesPaid: number
  netEquity: number
  feeRate: number
  positions: CopyPosition[]
  fills: CopyFill[]
  seen: string[]
  equity: number[]
  realizedThisStep: boolean
}

export type CopyState = {
  v: 1
  accounts: CopyAccount[]
  ledger: FeeEvent[]
  mirrored: CopyFill[]
}

export type VaultStats = {
  trades: number
  expectancy: number
  sharpe: number
  apr: number
  luckDelta: number
  drawdown: number
}

const vaultOf = (id: VaultId) => VAULTS.find(v => v.id === id)!

export function clampAlloc(n: number) {
  if (!Number.isFinite(n)) return ALLOC.default
  return Math.min(ALLOC.max, Math.max(ALLOC.min, Math.round(n)))
}

export function clampDrawdown(n: number, fallback: number) {
  if (!Number.isFinite(n)) return fallback
  return Math.min(40, Math.max(3, Math.round(n * 10) / 10))
}

export function emptyCopy(): CopyState {
  return { v: 1, accounts: [], ledger: [], mirrored: [] }
}

export function vaultStats(vault: VaultDef, closed: { market: MarketKind; pnl: number }[], luck: { market: MarketKind; pnl: number }[], equity: number[], steps: number): VaultStats {
  const pnls = closed.filter(t => vault.markets.includes(t.market)).map(t => t.pnl)
  const luckPnls = luck.filter(t => vault.markets.includes(t.market)).map(t => t.pnl)
  const start = equity[0] ?? DESK_CASH
  const end = equity[equity.length - 1] ?? start
  const ret = start > 0 ? (end / start - 1) * 100 : 0
  const apr = steps > 0 ? ret * (525_600 / steps) : 0
  return {
    trades: pnls.length,
    expectancy: expectancy(pnls),
    sharpe: sharpe(pnls.map(x => x / 100)),
    apr,
    luckDelta: expectancy(pnls) - expectancy(luckPnls),
    drawdown: maxDrawdown(equity.length ? equity : [start]),
  }
}

/** Live copy stays locked until the desk proof gate passes. */
export function liveCopyReady(pnls: number[], luck: number[], equity: number[]) {
  return proofGate(pnls, luck, equity).passed
}

export function drawdownOf(acct: CopyAccount) {
  return acct.peak > 0 ? ((acct.peak - acct.grossEquity) / acct.peak) * 100 : 0
}

function blankAccount(vault: VaultDef, allocation: number, maxDrawdown: number): CopyAccount {
  return {
    vault: vault.id,
    allocation,
    cash: allocation,
    maxDrawdown,
    status: 'following',
    pauseReason: null,
    highWaterMark: allocation,
    peak: allocation,
    grossEquity: allocation,
    grossPnl: 0,
    newHighProfit: 0,
    accruedPerformanceFee: 0,
    totalFeesPaid: 0,
    netEquity: allocation,
    feeRate: vault.feeRate,
    positions: [],
    fills: [],
    seen: [],
    equity: [allocation],
    realizedThisStep: false,
  }
}

function refresh(acct: CopyAccount, marks: Record<string, number>) {
  let eq = acct.cash
  for (const p of acct.positions) eq += p.qty * (marks[p.symbol] ?? p.entry)
  acct.grossEquity = eq
  acct.grossPnl = eq - acct.allocation
  acct.peak = Math.max(acct.peak, eq)
  acct.newHighProfit = Math.max(0, eq - acct.highWaterMark)
  const pending = acct.feeRate * acct.newHighProfit
  acct.accruedPerformanceFee = acct.totalFeesPaid + pending
  acct.netEquity = acct.grossEquity - acct.accruedPerformanceFee
  acct.equity.push(eq)
  if (acct.equity.length > 240) acct.equity.splice(0, acct.equity.length - 240)
}

/** Charge the performance fee only when realized equity makes a new high. Recoveries to the old high pay nothing. */
export function settleHwm(acct: CopyAccount, at: number, step: number): FeeEvent | null {
  const previousHWM = acct.highWaterMark
  const grossGain = Math.max(0, acct.grossEquity - previousHWM)
  acct.newHighProfit = grossGain
  if (!(grossGain > 0) || !acct.realizedThisStep) {
    const pending = acct.feeRate * grossGain
    acct.accruedPerformanceFee = acct.totalFeesPaid + pending
    acct.netEquity = acct.grossEquity - acct.accruedPerformanceFee
    return null
  }
  const platformFee = acct.feeRate * grossGain
  acct.totalFeesPaid += platformFee
  acct.highWaterMark = acct.grossEquity
  acct.newHighProfit = 0
  acct.accruedPerformanceFee = acct.totalFeesPaid
  acct.netEquity = acct.grossEquity - acct.totalFeesPaid
  return {
    at, step, vault: acct.vault, grossGain, previousHWM, newHWM: acct.highWaterMark,
    feeRate: acct.feeRate, platformFee, userNetGain: grossGain - platformFee,
  }
}

export function startFollow(state: CopyState, vaultId: VaultId, allocation: number = ALLOC.default, maxDrawdown?: number, already: string[] = []): CopyState {
  const vault = vaultOf(vaultId)
  const alloc = clampAlloc(allocation)
  const cap = clampDrawdown(maxDrawdown ?? vault.maxDrawdown, vault.maxDrawdown)
  const next = state.accounts.filter(a => a.vault !== vaultId)
  const acct = blankAccount(vault, alloc, cap)
  acct.seen = [...already]
  next.push(acct)
  return { ...state, accounts: next }
}

export function pauseFollow(state: CopyState, vaultId: VaultId, reason: string): CopyState {
  return {
    ...state,
    accounts: state.accounts.map(a => a.vault === vaultId && a.status === 'following' ? { ...a, status: 'paused', pauseReason: reason } : a),
  }
}

export function resumeFollow(state: CopyState, vaultId: VaultId): CopyState {
  return {
    ...state,
    accounts: state.accounts.map(a => {
      if (a.vault !== vaultId || a.status === 'stopped') return a
      return { ...a, status: 'following', pauseReason: null, peak: a.grossEquity }
    }),
  }
}

export function stopFollow(state: CopyState, vaultId: VaultId): CopyState {
  return {
    ...state,
    accounts: state.accounts.map(a => a.vault === vaultId ? { ...a, status: 'stopped', pauseReason: 'Stopped. Open paper copies stay marked, and no new fills are taken.' } : a),
  }
}

export function resetCopy(): CopyState {
  return emptyCopy()
}

function quoteOfSymbol(quotes: Quote[], symbol: string) {
  return quotes.find(q => q.symbol === symbol)
}

function mirrorBuy(acct: CopyAccount, fill: DeskFill, q: Quote, deskCash: number, vault: VaultDef, step: number): CopyFill | null {
  if (acct.positions.some(p => p.symbol === fill.symbol)) return null
  const scale = (acct.allocation / Math.max(1, deskCash)) * vault.risk
  const want = Math.min(acct.cash * 0.95, fill.notional * scale)
  if (!(want > 1)) return null
  const got = route(q, want, 'buy')
  if (!got.ok) return null
  acct.cash -= want
  acct.positions.push({ symbol: fill.symbol, market: fill.market, strategy: fill.strategy, qty: got.qty, entry: got.price, cost: want })
  const row: CopyFill = {
    id: `${acct.vault}-${fill.id}`, at: fill.at, step, vault: acct.vault, symbol: fill.symbol, market: fill.market,
    side: 'buy', price: got.price, qty: got.qty, notional: want, fee: got.fee, slipBps: got.slipBps, action: 'open', pnl: 0,
  }
  acct.fills.push(row)
  return row
}

function mirrorSell(acct: CopyAccount, fill: DeskFill, q: Quote, step: number): CopyFill | null {
  const pos = acct.positions.find(p => p.symbol === fill.symbol)
  if (!pos) return null
  const share = fill.action === 'close' ? 1 : Math.min(1, Math.max(0, fill.share))
  const sold = pos.qty * share
  if (!(sold > 0)) return null
  const got = route(q, sold * q.price, 'sell')
  const proceeds = got.ok ? sold * got.price - got.fee : 0
  const cost = fill.action === 'close' ? pos.cost : pos.cost * (sold / pos.qty)
  const pnl = proceeds - cost
  acct.cash += proceeds
  pos.qty -= sold
  pos.cost -= cost
  if (pos.qty <= 1e-12 || fill.action === 'close') acct.positions = acct.positions.filter(p => p.symbol !== fill.symbol)
  if (pnl > 0) acct.realizedThisStep = true
  const row: CopyFill = {
    id: `${acct.vault}-${fill.id}`, at: fill.at, step, vault: acct.vault, symbol: fill.symbol, market: fill.market,
    side: 'sell', price: got.price || q.price, qty: sold, notional: sold * q.price, fee: got.fee, slipBps: got.slipBps,
    action: fill.action, pnl,
  }
  acct.fills.push(row)
  return row
}

/** Copy the desk positions a vault would already be holding, so a new follower starts in the same book. */
export function seedOpen(state: CopyState, vaultId: VaultId, positions: { symbol: string; market: MarketKind; strategy: StrategyId; cost: number }[], quotes: Quote[], step: number, deskCash = DESK_CASH): CopyState {
  const fills: DeskFill[] = positions.map((p, i) => ({
    id: `seed-${vaultId}-${p.symbol}-${i}`,
    at: quotes.find(q => q.symbol === p.symbol)?.bars[quotes.find(q => q.symbol === p.symbol)!.bars.length - 1]?.t ?? Date.now(),
    market: p.market, symbol: p.symbol, strategy: p.strategy, side: 'buy', price: quotes.find(q => q.symbol === p.symbol)?.price ?? 0,
    qty: 0, notional: p.cost, fee: 0, slipBps: 0, action: 'open', share: 1, pnl: 0,
  }))
  return mirrorDesk(state, fills, quotes, step, deskCash)
}

/** Mirror new desk fills into every active follower, then mark, settle HWM fees and enforce the drawdown cap. */
export function mirrorDesk(state: CopyState, fills: DeskFill[], quotes: Quote[], step: number, deskCash = DESK_CASH): CopyState {
  const marks = Object.fromEntries(quotes.map(q => [q.symbol, q.price]))
  const ledger = [...state.ledger]
  const mirrored = [...state.mirrored]
  const accounts = state.accounts.map(src => {
    const acct: CopyAccount = { ...src, positions: src.positions.map(p => ({ ...p })), fills: [...src.fills], seen: [...src.seen], equity: [...src.equity], realizedThisStep: false }
    if (acct.status === 'stopped') {
      refresh(acct, marks)
      return acct
    }
    const vault = vaultOf(acct.vault)
    for (const fill of fills) {
      if (acct.seen.includes(fill.id)) continue
      if (!vault.markets.includes(fill.market)) continue
      const q = quoteOfSymbol(quotes, fill.symbol)
      if (!q) continue
      if (fill.side === 'buy') {
        if (acct.status !== 'following') continue
        const row = mirrorBuy(acct, fill, q, deskCash, vault, step)
        acct.seen.push(fill.id)
        if (row) mirrored.push(row)
      } else {
        const row = mirrorSell(acct, fill, q, step)
        acct.seen.push(fill.id)
        if (row) mirrored.push(row)
      }
    }
    if (acct.seen.length > 400) acct.seen.splice(0, acct.seen.length - 400)
    if (acct.fills.length > 200) acct.fills.splice(0, acct.fills.length - 200)
    refresh(acct, marks)
    const fee = settleHwm(acct, quotes[0]?.bars[quotes[0].bars.length - 1]?.t ?? Date.now(), step)
    if (fee) ledger.push(fee)
    const dd = drawdownOf(acct)
    if (acct.status === 'following' && dd >= acct.maxDrawdown) {
      acct.status = 'paused'
      acct.pauseReason = `Drawdown ${dd.toFixed(1)}% reached your ${acct.maxDrawdown}% cap. Copying is paused.`
    }
    return acct
  })
  if (ledger.length > 300) ledger.splice(0, ledger.length - 300)
  if (mirrored.length > 300) mirrored.splice(0, mirrored.length - 300)
  return { v: 1, accounts, ledger, mirrored }
}

export function portfolioOf(state: CopyState) {
  const live = state.accounts.filter(a => a.status !== 'stopped')
  const capital = live.reduce((s, a) => s + a.allocation, 0)
  const gross = live.reduce((s, a) => s + a.grossEquity, 0)
  const fees = live.reduce((s, a) => s + a.accruedPerformanceFee, 0)
  const net = live.reduce((s, a) => s + a.netEquity, 0)
  return { capital, gross, grossPnl: gross - capital, fees, net, netPnl: net - capital }
}

type Store = { getItem(k: string): string | null; setItem(k: string, v: string): void; removeItem(k: string): void }

function store(): Store | null {
  try { return typeof localStorage === 'undefined' ? null : localStorage } catch { return null }
}

export function loadCopy(mem: Store | null = store()): CopyState {
  if (!mem) return emptyCopy()
  try {
    const raw = mem.getItem(COPY_STORE)
    if (!raw) return emptyCopy()
    const parsed = JSON.parse(raw) as CopyState
    if (parsed?.v !== 1 || !Array.isArray(parsed.accounts)) return emptyCopy()
    return {
      ...parsed,
      accounts: parsed.accounts.map(a => ({ ...a, vault: (a.vault as string) === 'solana' ? 'pons' : a.vault })),
      ledger: (parsed.ledger ?? []).map(e => ({ ...e, vault: (e.vault as string) === 'solana' ? 'pons' : e.vault })),
    }
  } catch { return emptyCopy() }
}

export function saveCopy(state: CopyState, mem: Store | null = store()) {
  if (!mem) return
  try { mem.setItem(COPY_STORE, JSON.stringify(state)) } catch { /* full or private */ }
}

export function clearCopy(mem: Store | null = store()) {
  if (!mem) return
  try { mem.removeItem(COPY_STORE) } catch { /* ignore */ }
}
