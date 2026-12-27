// The home page's replay: the desk's own agents, taken one day at a time through the last 200 real days of a market.
import { openDesk, runDays, scoreOf, WARMUP } from '../../core'
import type { Bar, CoordinationEvent, DeskFill, MarketKind, Quote } from '../../core/types'
import { loadForex, loadMajors, loadStocks } from './deskFeeds'
import { digitsOf } from '../../core/terminal'

export const SHOWS = [
  { symbol: 'XAU/USD', name: 'Gold', short: 'GOLD', market: 'forex' }, { symbol: 'EUR/USD', name: 'EUR/USD', short: 'EUR', market: 'forex' }, { symbol: 'GBP/USD', name: 'GBP/USD', short: 'GBP', market: 'forex' },
  { symbol: 'BTC/USD', name: 'Bitcoin', short: 'BTC', market: 'major' }, { symbol: 'ETH/USD', name: 'Ether', short: 'ETH', market: 'major' },
] as const satisfies readonly { symbol: string; name: string; short: string; market: MarketKind }[]
export type Show = (typeof SHOWS)[number]

export const DAYS = 200
/** One day: what each agent said, how far the coin got, and what was bought or sold. */
export type Frame = { said: string[]; reached: number; fills: DeskFill[]; stopped: boolean }
export type Tape = { show: Show; bars: Bar[]; frames: (Frame | null)[]; summary: ReturnType<typeof scoreOf> }

export const START_CASH = openDesk().startCash
export const cash = (n: number) => `${n < 0 ? '−' : '+'}$${Math.abs(n).toFixed(2)}`
export const quote = (show: Show, n: number) => (show.name === show.symbol ? n.toFixed(digitsOf(show.symbol, n)) : '$' + n.toLocaleString('en-US', { maximumFractionDigits: n > 10_000 ? 0 : 2 }))

const REGIMES: Record<string, string> = { TRENDING: 'It’s going up', RANGING: 'It isn’t going up' }
/** The engine's strategies, in words anyone knows. */
const SETUPS: Record<string, string> = { breakout: 'a trend to follow', reversion: 'a dip worth buying' }

export function frameOf(show: Show, bar: Bar, events: CoordinationEvent[], fills: DeskFill[]): Frame {
  const by = (role: string, status?: string) => events.filter(e => e.role === role && (!status || e.status === status))
  const refused = by('guard', 'blocked')[0], setup = by('strategy', 'approved')[0], veto = by('risk', 'blocked')[0]
  const bought = fills.find(f => f.side === 'buy'), sold = fills.filter(f => f.side === 'sell')
  const regime = REGIMES[by('regime')[0]?.action ?? ''] ?? 'Reading the chart'
  const won = sold.reduce((s, f) => s + f.pnl, 0)
  // In the desk's own order: Ingest, Safety Guard, Regime, Strategy, Risk, Execution, Allocator.
  const said = [
    `${show.name} at ${quote(show, bar.o)}`,
    refused ? refused.reason : 'Safe to look at',
    refused ? 'Not asked' : regime,
    refused ? 'Not asked' : sold.length ? 'Time to sell' : setup ? `There’s ${SETUPS[setup.action] ?? 'a trade'}` : by('strategy')[0]?.action === 'hold' ? 'Keep holding' : 'No trade here',
    veto ? `No. ${veto.reason}` : sold.length ? 'Yes, sell all of it' : bought ? `Yes, with $${bought.notional.toFixed(0)}` : 'Nothing to decide',
    sold.length ? `Sold at ${quote(show, sold[0].price)}, ${cash(won)}` : bought ? `Bought at ${quote(show, bought.price)}` : 'Waiting',
    sold.length ? `Noted as a ${won > 0 ? 'win' : 'loss'}` : bought ? 'Will score it once it’s sold' : 'Nothing to score',
  ]
  return { said, fills, stopped: !!refused || !!veto, reached: fills.length ? 6 : refused ? 1 : veto ? 4 : 3 }
}

/** The replay of one market, or null when there aren't enough real days for the rules to stand on. */
export function play(show: Show, bars: Bar[]): Tape | null {
  if (bars.length < DAYS + WARMUP) return null
  const real = bars.slice(-DAYS), from = bars.length - DAYS, frames: (Frame | null)[] = real.map(() => null)
  const desk = runDays([{ market: show.market, symbol: show.symbol, bars }], real[0].t, (_, i, events, fills) => { frames[i - from] = frameOf(show, bars[i], events, fills) })
  return { show, bars: real, frames, summary: scoreOf(desk) }
}

const asked = new Map<MarketKind, Promise<Quote[]>>()
export async function loadTape(show: Show): Promise<Tape | null> {
  const load = { major: loadMajors, forex: loadForex, stock: loadStocks }[show.market]
  const got = asked.get(show.market) ?? load(new Map()).then(r => r.quotes)
  asked.set(show.market, got)
  const q = (await got).find(x => x.symbol === show.symbol)
  if (!q) asked.delete(show.market)
  return q ? play(show, q.bars) : null
}
