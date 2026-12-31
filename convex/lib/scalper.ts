// The SOLSENSE gold scalper (mt5/SOLSENSE-gold-scalper.mq5): what it may be set to, and how its messages are read.
// The robot decides and places its own trades on its owner's demo account; SOLSENSE only keeps its settings and its log.

export const STRATEGIES = [
  { id: 'dip', name: 'Sharp dip scalp', when: '10:00 to 23:00', what: 'On 1-minute candles: buys a really sharp dip while the hourly trend is up, and sells a sharp jump while it is down. The targets are many times the spread.' },
  { id: 'burst', name: 'Night burst', when: '02:00 to 10:00', what: 'On 5-minute candles: follows an unusually large candle that goes the hourly trend’s way.' },
  { id: 'breakout', name: 'Night breakout', when: '02:00 to 10:00', what: 'On 5-minute candles: follows the price out of its last 20 candles. More trades, weaker in the test.' },
  { id: 'pullback', name: 'Slow pullback', when: '02:00 to 10:00', what: 'On 15-minute candles: joins the trend after a small step back. Few trades, held for hours.' },
  { id: 'quick', name: 'Snipe', when: 'all day', what: 'Trades as soon as it starts, then on every small step back, and banks small profits. In the test it won 6 trades in 10 and still lost money, because the spread costs more than the small wins earn.' },
] as const
export type StrategyId = (typeof STRATEGIES)[number]['id']

export type Settings = { on: boolean; risk: number; most: number; dayLoss: number; trades: number; /** Move each trade's stop up as it gains. */ lock: boolean } & Record<StrategyId, boolean>
export const DEFAULTS: Settings = { on: true, risk: 2, most: 15, dayLoss: 10, trades: 4, lock: true, dip: true, burst: true, breakout: false, pullback: false, quick: false }
/** The smallest and largest each number may be set to. The robot holds itself to these too. */
export const LIMITS = { risk: [0.5, 5], most: [5, 30], dayLoss: [3, 50], trades: [1, 4] } as const

const within = (n: number, [low, high]: readonly [number, number], or: number) => (Number.isFinite(n) ? Math.min(high, Math.max(low, n)) : or)
export const tidy = (s: Settings): Settings => ({ ...s, risk: within(s.risk, LIMITS.risk, DEFAULTS.risk), most: within(s.most, LIMITS.most, DEFAULTS.most), dayLoss: within(s.dayLoss, LIMITS.dayLoss, DEFAULTS.dayLoss), trades: Math.round(within(s.trades, LIMITS.trades, DEFAULTS.trades)) })
/** SET|on|risk|most|dayLoss|trades|dip|burst|breakout|pullback|quick|lock */
export const settingsLine = (s: Settings) => ['SET', +s.on, s.risk, s.most, s.dayLoss, s.trades, ...STRATEGIES.map(x => +s[x.id]), +s.lock].join('|')

export type Trade = { deal: number; strategy: StrategyId; side: 1 | -1; lots: number; price: number; exit: number; pnl: number; opened: number; at: number }
export type Said = { demo: boolean; currency: string; balance: number; equity: number; login: string; broker: string; open: number; today: number; spread: number; note: string; trades: Trade[] }
/** A robot's message: HELLO, ACCOUNT, NOW, then a TRADE line for each finished trade SOLSENSE hasn't got yet. */
export const LONGEST = 20_000, MOST_TRADES = 50
const clean = (s: string | undefined, n: number) => (s ?? '').replace(/[\u0000-\u001f\u007f]/g, '').trim().slice(0, n)
export function read(text: string): Said | null {
  if (text.length > LONGEST) return null
  const lines = text.split(/\r?\n/).filter(Boolean).map(l => l.split('|'))
  const [hello, a, now] = lines
  if (hello?.[0] !== 'HELLO' || a?.[0] !== 'ACCOUNT' || a.length < 7 || now?.[0] !== 'NOW') return null
  const num = (s: string | undefined) => (s === undefined || s === '' ? NaN : Number(s))
  const balance = num(a[3]), equity = num(a[4]), open = num(now[1]), today = num(now[2]), spread = num(now[3])
  if (![balance, equity, open, today, spread].every(Number.isFinite)) return null
  const trades: Trade[] = []
  for (const [what, ...f] of lines.slice(3)) {
    if (what !== 'TRADE' || trades.length >= MOST_TRADES) continue
    const [deal, strategy, side, lots, price, exit, pnl, opened, at] = f.map(num)
    const id = STRATEGIES[strategy]?.id
    if (!Number.isSafeInteger(deal) || deal <= 0 || !id || Math.abs(side) !== 1 || ![lots, price, exit, pnl, opened, at].every(Number.isFinite)) continue
    trades.push({ deal, strategy: id, side: side as 1 | -1, lots, price, exit, pnl, opened: opened * 1000, at: at * 1000 })
  }
  return { demo: a[1] === 'demo', currency: clean(a[2], 8), balance, equity, login: clean(a[5], 20), broker: clean(a[6], 60), open, today, spread, note: clean(now[4], 200), trades }
}
