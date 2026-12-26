// The home page's replay: the desk's own agents, taken one minute at a time through the last 200 real minutes of a market.
import { coinbaseBars, openDesk, runAgentReplay, type ReplayResult } from '../../core'
import { yahooBars } from '../../core/feeds'
import type { Bar, CoordinationEvent, DeskFill, MarketKind } from '../../core/types'
import { price } from './format'

export const SHOWS = [
  { symbol: 'BTC/USD', name: 'Bitcoin', short: 'BTC', market: 'major' }, { symbol: 'ETH/USD', name: 'Ethereum', short: 'ETH', market: 'major' },
  { symbol: 'EUR/USD', name: 'EUR/USD', short: 'EUR', market: 'forex' }, { symbol: 'NVDA', name: 'NVIDIA', short: 'NVDA', market: 'stock' },
] as const satisfies readonly { symbol: string; name: string; short: string; market: MarketKind }[]
export type Show = (typeof SHOWS)[number]

export const MINUTES = 200
/** One minute: what each agent said, how far the coin got, and what was bought or sold. */
export type Frame = { said: string[]; reached: number; fills: DeskFill[]; stopped: boolean }
export type Tape = { show: Show; bars: Bar[]; frames: (Frame | null)[]; summary: ReplayResult['summary'] }

export const START_CASH = openDesk().startCash
export const cash = (n: number) => `${n < 0 ? '−' : '+'}$${Math.abs(n).toFixed(2)}`
/** Currency pairs move in the fourth decimal, which the site's own prices leave out. */
export const quote = (show: Show, n: number) => (show.market === 'forex' ? n.toFixed(4) : show.market === 'major' ? '$' + n.toLocaleString('en-US', { maximumFractionDigits: n > 10_000 ? 0 : 2 }) : price(n))

const REGIMES: Record<string, string> = { TRENDING: 'It’s trending', RANGING: 'It’s moving sideways', HIGH_VOL_SHOCK: 'It’s jumping about', ILLIQUID: 'Hardly anyone is trading it' }
/** The engine's strategies, in words anyone knows. */
const SETUPS: Record<string, string> = { breakout: 'a trend to follow', reversion: 'a likely bounce back', orderflow: 'a wave of buying', session: 'a break out of its range' }

export function frameOf(show: Show, bar: Bar, events: CoordinationEvent[], fills: DeskFill[]): Frame {
  const by = (role: string, status?: string) => events.filter(e => e.role === role && (!status || e.status === status))
  const refused = by('guard', 'blocked')[0], setup = by('strategy', 'approved')[0], veto = by('risk', 'blocked')[0], sized = by('risk', 'approved')[0]
  const bought = fills.find(f => f.side === 'buy'), sold = fills.filter(f => f.side === 'sell')
  const regime = REGIMES[by('regime')[0]?.action ?? ''] ?? 'Reading the chart'
  const won = sold.reduce((s, f) => s + f.pnl, 0)
  // In the desk's own order: Ingest, Safety Guard, Regime, Strategy, Risk, Execution, Allocator.
  const said = [
    `${show.name} at ${quote(show, bar.c)}`,
    refused ? refused.reason : 'Safe to look at',
    refused ? 'Not asked' : regime,
    refused ? 'Not asked' : setup ? `There’s ${SETUPS[setup.action] ?? 'a trade'}` : 'No trade here',
    veto ? `No. ${veto.reason}` : bought ? `Yes, with $${bought.notional.toFixed(0)}` : sized ? 'Yes, but it’s already held' : 'Nothing to decide',
    sold.length ? `Sold at ${quote(show, sold[0].price)}, ${cash(won)}` : bought ? `Bought at ${quote(show, bought.price)}` : 'Waiting',
    sold.length ? `Noted as a ${won > 0 ? 'win' : 'loss'}` : bought ? 'Will score it once it’s sold' : 'Nothing to score',
  ]
  return { said, fills, stopped: !!refused || !!veto, reached: fills.length ? 6 : refused ? 1 : veto || sized ? 4 : 3 }
}

async function getJson(url: string): Promise<unknown> {
  const r = await fetch(url, { headers: { accept: 'application/json' }, signal: AbortSignal.timeout(9_000) })
  if (!r.ok) throw new Error(String(r.status))
  return r.json()
}

/** The replay of one market, or null when 200 real minutes with some movement can't be had. The engine would invent the missing ones. */
export function play(show: Show, bars: Bar[]): Tape | null {
  const real = bars.filter(b => b.c > 0 && b.h >= b.l).slice(-MINUTES)
  if (real.length < MINUTES) return null
  // A closed or sleeping market is a row of flat minutes: nothing to watch.
  if (real.filter(b => b.h === b.l).length > MINUTES * 0.3) return null
  const frames: (Frame | null)[] = real.map(() => null)
  const r = runAgentReplay(show.market, show.symbol, real, true, (i, events, fills) => { frames[i] = frameOf(show, real[i], events, fills) })
  return { show, bars: real, frames, summary: r.summary }
}

export async function loadTape(show: Show): Promise<Tape | null> {
  const bars = show.market === 'major'
    ? coinbaseBars(await getJson(`https://api.exchange.coinbase.com/products/${show.symbol.replace('/', '-')}/candles?granularity=60`))
    : yahooBars(await getJson(`/desk/fx?pair=${show.symbol.replace('/', '')}`))?.bars ?? []
  return play(show, bars)
}
