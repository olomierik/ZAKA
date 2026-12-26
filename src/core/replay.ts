/** Instant 200-bar replay of the seven-agent desk. Same indicators, guard, regime and fills as the live paper desk. */
import { PASSING } from './adapters'
import { openDesk, step, tape } from './engine'
import { quoteFromBars } from './feeds'
import { bollinger, ema, sessionRange, vwap } from './indicators'
import { expectancy, maxDrawdown, profitFactor } from './math'
import { detect } from './regime'
import { planOf } from './risk'
import { thinMarket, type Bar, type CoordinationEvent, type DeskFill, type MarketKind, type Position, type Quote } from './types'

export const REPLAY_BARS = 200

export const FOREX_PAIRS = ['EUR/USD', 'GBP/USD', 'USD/JPY', 'XAU/USD'] as const
export const CRYPTO_PAIRS = ['BTC/USD', 'ETH/USD'] as const
export const STOCK_PAIRS = ['NVDA', 'TSLA', 'AAPL', 'SPY'] as const
export const LAUNCH_PAIRS = ['PONS/ETH', 'FLAP/ETH'] as const
/** @deprecated Use LAUNCH_PAIRS. Kept so older imports still compile during the pivot. */
export const MEME_PAIRS = LAUNCH_PAIRS

export type OverlayPoint = { t: number; value: number }

export type IndicatorSeries = {
  emaFast: OverlayPoint[]
  emaSlow: OverlayPoint[]
  vwap: OverlayPoint[]
  bbUpper: OverlayPoint[]
  bbLower: OverlayPoint[]
  sessionHigh: OverlayPoint[]
  sessionLow: OverlayPoint[]
}

export type TradeStep = { n: number; role: string; title: string; detail: string }

export type ReplayTrade = {
  id: string
  at: number
  symbol: string
  market: MarketKind
  side: 'buy' | 'sell'
  action: DeskFill['action']
  price: number
  strategy: DeskFill['strategy']
  steps: TradeStep[]
}

export type ReplayOpen = {
  symbol: string
  entry: number
  stop: number
  takeProfit: number
  trail: number
  high: number
}

export type ReplaySummary = {
  trades: number
  wins: number
  winRate: number
  factor: number
  drawdown: number
  netPnl: number
  luckPnl: number
  vsLuck: number
}

export type ReplayResult = {
  market: MarketKind
  symbol: string
  bars: Bar[]
  indicators: IndicatorSeries
  trades: ReplayTrade[]
  open: ReplayOpen | null
  /** Last entry, stop, take-profit and trail the desk used on this symbol, even after the trade closed. */
  levels: ReplayOpen | null
  summary: ReplaySummary
  seeded: 'live' | 'replay'
}

export function marketOf(symbol: string): MarketKind {
  if ((FOREX_PAIRS as readonly string[]).includes(symbol)) return 'forex'
  if ((CRYPTO_PAIRS as readonly string[]).includes(symbol)) return 'major'
  if ((STOCK_PAIRS as readonly string[]).includes(symbol) || /^(NVDA|TSLA|AAPL|SPY|MSFT|AMZN|META|QQQ)$/.test(symbol)) return 'stock'
  return 'launchpad'
}

export function regimeWord(regime: string): string {
  if (regime === 'TRENDING') return 'TREND'
  if (regime === 'RANGING') return 'RANGE'
  if (regime === 'HIGH_VOL_SHOCK') return 'SHOCK'
  return regime
}

/** 200 one-minute bars. Live bars seed the path when the desk already has them. */
export function replayBars(market: MarketKind, symbol: string, live: Bar[] = [], n = REPLAY_BARS): { bars: Bar[]; seeded: 'live' | 'replay' } {
  const seed = 1700 + symbol.length * 13 + (market === 'forex' ? 3 : market === 'major' ? 7 : market === 'stock' ? 5 : 11)
  if (live.length >= n) return { bars: live.slice(-n), seeded: 'live' }
  const made = tape(market, symbol, n, seed)
  if (!live.length) return { bars: made, seeded: 'replay' }
  const scale = live[live.length - 1].c / Math.max(1e-12, made[made.length - 1].c)
  const shifted = made.map(b => ({ ...b, o: b.o * scale, h: b.h * scale, l: b.l * scale, c: b.c * scale }))
  const head = n - live.length
  return { bars: [...shifted.slice(0, head), ...live], seeded: 'live' }
}

export function indicatorSeries(bars: Bar[]): IndicatorSeries {
  const closes = bars.map(b => b.c)
  const fast = emaPoints(bars, closes, 9)
  const slow = emaPoints(bars, closes, 21)
  const vw: OverlayPoint[] = []
  const up: OverlayPoint[] = []
  const lo: OverlayPoint[] = []
  const hi: OverlayPoint[] = []
  const low: OverlayPoint[] = []
  for (let i = 0; i < bars.length; i++) {
    const slice = bars.slice(0, i + 1)
    vw.push({ t: bars[i].t, value: vwap(slice) })
    if (i >= 19) {
      const bb = bollinger(closes.slice(0, i + 1))
      up.push({ t: bars[i].t, value: bb.upper })
      lo.push({ t: bars[i].t, value: bb.lower })
    }
    if (i >= 24) {
      const range = sessionRange(slice, 24)
      hi.push({ t: bars[i].t, value: range.high })
      low.push({ t: bars[i].t, value: range.low })
    }
  }
  return { emaFast: fast, emaSlow: slow, vwap: vw, bbUpper: up, bbLower: lo, sessionHigh: hi, sessionLow: low }
}

function emaPoints(bars: Bar[], closes: number[], n: number): OverlayPoint[] {
  const series = closes.map((_, i) => (i + 1 < n ? null : ema(closes.slice(0, i + 1), n)))
  return series.flatMap((value, i) => value == null ? [] : [{ t: bars[i].t, value }])
}

function quoteAt(market: MarketKind, symbol: string, bars: Bar[]): Quote {
  const thin = thinMarket(market)
  return quoteFromBars(market, symbol, bars, {
    feed: 'replay',
    source: 'replay',
    safety: thin ? PASSING : undefined,
    buys: 18, sells: 8, buys5: 16, sells5: 6, buyers5: 10,
    ...(thin ? { change5: -0.6, change60: 3.4, volume: 48_000, launchpad: symbol.startsWith('FLAP') ? 'Flap' : 'PONS' } : {}),
    ageMin: 600,
  })
}

function reading(q: Quote) {
  const closes = q.bars.map(b => b.c)
  const bb = bollinger(closes)
  const range = sessionRange(q.bars, 24)
  return {
    ema9: ema(closes, 9),
    ema21: ema(closes, 21),
    vwap: vwap(q.bars.slice(-40)),
    bb,
    range,
  }
}

function stepsOf(q: Quote, fill: DeskFill, events: CoordinationEvent[], proofLocked: boolean, weight: number): TradeStep[] {
  const mine = events.filter(e => e.symbol === q.symbol)
  const last = (role: CoordinationEvent['role']) => [...mine].reverse().find(e => e.role === role)
  const ingest = last('ingest')
  const guard = last('guard')
  const regime = last('regime')
  const strategy = [...mine].reverse().find(e => e.role === 'strategy' && e.status === 'approved') ?? last('strategy')
  const risk = last('risk')
  const execution = last('execution')
  const allocator = last('allocator')
  const ind = reading(q)
  const reg = detect(q)
  const plan = planOf(fill.strategy, q)
  const trend = ind.ema9 > ind.ema21 ? 'EMA9 > EMA21' : 'EMA9 ≤ EMA21'
  const band = q.price < ind.bb.lower ? 'below the lower Bollinger band' : q.price > ind.bb.upper ? 'above the upper Bollinger band' : 'inside the Bollinger bands'
  const channel = q.price > ind.range.high ? 'close broke above the session high' : q.price < ind.range.low ? 'close broke below the session low' : 'inside the session high/low channel'
  const flow = (q.buys5 ?? q.buys) >= (q.sells5 ?? q.sells) ? 'positive orderflow' : 'sells leading'
  const strategyLine = fill.side === 'buy'
    ? `${strategy?.reason ?? 'No strategy reason was recorded.'} Readings: ${channel}; ${trend}; VWAP ${ind.vwap.toPrecision(6)}; ${band}; ${flow}.`
    : `Exit ${fill.action}: ${fill.pnl >= 0 ? 'the desk took profit or trailed' : 'the desk cut the position'}. Readings: ${channel}; ${trend}; ${band}.`
  return [
    { n: 1, role: 'ingest', title: 'Ingest', detail: ingest?.reason ?? `Price ${q.price}, spread ${q.spreadBps.toFixed(1)} bp, volume ${Math.round(q.volume)}, liquidity ${Math.round(q.liquidity)}.` },
    { n: 2, role: 'guard', title: 'Safety Guard', detail: guard?.status === 'blocked' ? guard.reason : (guard?.reason ?? 'Safety checks passed.') },
    { n: 3, role: 'regime', title: 'Regime', detail: `${regimeWord(reg.regime)}. ${regime?.reason ?? reg.why}` },
    { n: 4, role: 'strategy', title: 'Strategy & Indicators', detail: strategyLine },
    { n: 5, role: 'risk', title: 'Risk', detail: risk?.reason ?? `Size about ${fill.notional.toFixed(2)}. Stop ${plan.stopPct?.toFixed(2)}%. Take-profit ${plan.tp1?.toFixed(2)}% then ${plan.tp2?.toFixed(2)}%. Trail ${plan.trailPct?.toFixed(2)}%.` },
    { n: 6, role: 'execution', title: 'Execution', detail: `Fill ${fill.price.toPrecision(6)}. Fee ${fill.fee.toFixed(4)}. Slip ${fill.slipBps.toFixed(1)} bp. ${execution?.reason ?? 'Paper fill.'}` },
    { n: 7, role: 'allocator', title: 'Allocator', detail: `Strategy weight ${(weight * 100).toFixed(0)}%. Live capital is ${proofLocked ? 'locked' : 'unlocked'} by the proof gate. ${allocator?.reason ?? ''}`.trim() },
  ]
}

function openOf(p: Position | undefined): ReplayOpen | null {
  if (!p) return null
  const stop = p.entry * (1 - (p.stopPct ?? 8) / 100)
  const takeProfit = p.entry * (1 + (p.tp1 ?? 6) / 100)
  const trail = p.high * (1 - (p.trailPct ?? 3) / 100)
  return { symbol: p.symbol, entry: p.entry, stop, takeProfit, trail, high: p.high }
}

/** Run the desk across `bars`, one candle at a time, and keep every fill with its seven steps. `watch` hears each candle's events and fills. */
export function runAgentReplay(market: MarketKind, symbol: string, live: Bar[] = [], proofLocked = true, watch?: (bar: number, events: CoordinationEvent[], fills: DeskFill[]) => void): ReplayResult {
  const { bars, seeded } = replayBars(market, symbol, live)
  const desk = openDesk()
  const trades: ReplayTrade[] = []
  let levels: ReplayOpen | null = null
  const start = Math.min(40, Math.max(24, bars.length - 1))
  for (let i = start; i <= bars.length; i++) {
    const slice = bars.slice(0, i)
    const q = quoteAt(market, symbol, slice)
    const before = desk.fills.length
    step(desk, [q], 40 + i)
    const held = openOf(desk.book.positions.find(p => p.symbol === symbol))
    if (held) levels = held
    const fresh = desk.fills.slice(before)
    watch?.(i - 1, desk.events.filter(e => e.at === bars[i - 1].t), fresh)
    const weight = desk.weights[fresh[0]?.strategy ?? 'breakout'] ?? 0
    for (const fill of fresh) {
      trades.push({
        id: fill.id, at: fill.at, symbol: fill.symbol, market: fill.market, side: fill.side, action: fill.action,
        price: fill.price, strategy: fill.strategy,
        steps: stepsOf(q, fill, desk.events, proofLocked, desk.weights[fill.strategy] ?? weight),
      })
    }
  }
  const pnls = desk.book.closed.map(t => t.pnl)
  const luck = desk.luck.closed.map(t => t.pnl)
  const wins = pnls.filter(x => x > 0).length
  const netPnl = desk.book.equity - desk.startCash
  const luckPnl = desk.luck.equity - desk.startCash
  return {
    market, symbol, bars, indicators: indicatorSeries(bars), trades,
    open: openOf(desk.book.positions.find(p => p.symbol === symbol)),
    levels,
    summary: {
      trades: pnls.length,
      wins,
      winRate: pnls.length ? (wins / pnls.length) * 100 : 0,
      factor: profitFactor(pnls),
      drawdown: maxDrawdown(desk.equity),
      netPnl,
      luckPnl,
      vsLuck: expectancy(pnls) - expectancy(luck),
    },
    seeded,
  }
}

/** Explain a fill the live desk already took, using the quote and events on screen. */
export function explainFill(q: Quote, fill: DeskFill, events: CoordinationEvent[], proofLocked: boolean, weight: number): TradeStep[] {
  return stepsOf(q, fill, events, proofLocked, weight)
}

/** Chart model for the desk as it stands: the quote's bars, this symbol's fills, and any open position. */
export function deskChart(q: Quote, fills: DeskFill[], position: Position | undefined, events: CoordinationEvent[], proofLocked: boolean, weights: Record<string, number>): ReplayResult {
  const bars = q.bars
  const trades: ReplayTrade[] = fills.filter(f => f.symbol === q.symbol).map(fill => ({
    id: fill.id, at: fill.at, symbol: fill.symbol, market: fill.market, side: fill.side, action: fill.action,
    price: fill.price, strategy: fill.strategy,
    steps: stepsOf(q, fill, events, proofLocked, weights[fill.strategy] ?? 0),
  }))
  return {
    market: q.market, symbol: q.symbol, bars, indicators: indicatorSeries(bars), trades,
    open: openOf(position),
    levels: openOf(position),
    summary: { trades: 0, wins: 0, winRate: 0, factor: 0, drawdown: 0, netPnl: 0, luckPnl: 0, vsLuck: 0 },
    seeded: q.feed === 'live' ? 'live' : 'replay',
  }
}
