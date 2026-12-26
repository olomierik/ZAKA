/** Shared types for the multi-market desk. No network and no AI APIs. */

export const MARKETS = ['launchpad', 'stock', 'forex', 'major'] as const
export type MarketKind = (typeof MARKETS)[number]

/** Launchpad coins are the thin, high-beta book. Stocks, majors and forex are the deeper books. */
export const thinMarket = (market: MarketKind) => market === 'launchpad'

export const REGIMES = ['TRENDING', 'RANGING', 'HIGH_VOL_SHOCK', 'ILLIQUID'] as const
export type Regime = (typeof REGIMES)[number]

export const ROLES = ['ingest', 'guard', 'regime', 'strategy', 'risk', 'execution', 'allocator'] as const
export type Role = (typeof ROLES)[number]

export const STRATEGIES = ['breakout', 'reversion', 'orderflow', 'session', 'luck'] as const
export type StrategyId = (typeof STRATEGIES)[number]

export type FeedMode = 'live' | 'replay'
export type Scenario = 'none' | 'rug' | 'spread' | 'shock'

export type Bar = { t: number; o: number; h: number; l: number; c: number; v: number }

export type Safety = {
  mint: 'nobody' | 'contract' | 'person' | 'unknown'
  freeze: 'nobody' | 'contract' | 'person' | 'unknown'
  sellTried: number
  sellWorked: number
  top1: number | null
  creator: number | null
  lpFixed: number | null
  lpHow: 'launchpad' | 'burned' | 'locked' | 'contract' | 'open' | null
  taxSell: number | null
}

/** One normalized snapshot. Same shape for every market (CCXT-style). */
export type Quote = {
  market: MarketKind
  symbol: string
  price: number
  bid: number
  ask: number
  spreadBps: number
  liquidity: number
  volume: number
  buys: number
  sells: number
  change5: number
  change60: number
  ageMin: number
  session: 'asia' | 'london' | 'newyork' | 'overlap' | 'closed'
  bars: Bar[]
  safety?: Safety
  feed?: FeedMode
  /** When it last traded, if the service says. */
  at?: number
  source?: string
  mint?: string
  buys5?: number
  sells5?: number
  buyers5?: number
  launchpad?: string
  explorer?: string
  stage?: 'bonding' | 'graduated' | 'pool'
}

export type Signal = {
  strategy: StrategyId
  symbol: string
  side: 'buy' | 'sell'
  score: number
  why: string
  invalid: string
}

export type Fill = {
  ok: boolean
  price: number
  qty: number
  fee: number
  slipBps: number
  latencyMs: number
  why: string
}

export type Position = {
  id: string
  symbol: string
  market: MarketKind
  strategy: StrategyId
  qty: number
  entry: number
  cost: number
  opened: number
  high: number
  poolThen: number
  taken: number
  stopPct?: number
  tp1?: number
  tp2?: number
  trailPct?: number
  holdMs?: number
}

export type CoordinationEvent = {
  id: string
  at: number
  market: MarketKind
  symbol: string
  role: Role
  action: string
  status: 'active' | 'evaluating' | 'approved' | 'blocked' | 'adapting'
  metrics: Record<string, number | string>
  reason: string
  handoff: Role | 'done'
}

export type Arm = { alpha: number; beta: number; n: number; pnl: number; paperOnly: boolean }

export type Shadow = {
  id: string
  strategy: StrategyId
  param: string
  from: number
  to: number
  incumbent: number
  candidate: number
  luck: number
  verdict: 'promote' | 'reject' | 'pending'
  why: string
}

/** One paper fill on the desk book. Copy vaults mirror these, not Sense Luck. */
export type DeskFill = {
  id: string
  at: number
  market: MarketKind
  symbol: string
  strategy: StrategyId
  side: 'buy' | 'sell'
  price: number
  qty: number
  notional: number
  fee: number
  slipBps: number
  action: 'open' | 'partial' | 'close'
  share: number
  pnl: number
}

export type ClosedTrade = {
  symbol: string
  market: MarketKind
  strategy: StrategyId
  side: 'buy'
  pnl: number
  pct: number
  at: number
  entry: number
  exit: number
  size: number
  fee: number
  slipBps: number
  reason: string
}

export type Book = {
  cash: number
  equity: number
  peak: number
  dayStart: number
  day: string
  positions: Position[]
  closed: ClosedTrade[]
  recent: { symbol: string; at: number }[]
  losses: number
  lastLossAt: number
  halted: string | null
}

export type FeedStatus = { mode: FeedMode; source: string; at: number; why?: string }

export type Metrics = {
  trades: number
  sharpe: number
  sortino: number
  factor: number
  expectancy: number
  drawdown: number
  luckDelta: number
}
