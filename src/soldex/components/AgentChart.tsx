// TradingView lightweight-charts view of the seven-agent desk: candles, the desk indicators, and each fill.
import { CandlestickSeries, ColorType, createChart, createSeriesMarkers, LineSeries, type IChartApi, type IPriceLine, type ISeriesApi, type ISeriesMarkersPluginApi, type Time, type UTCTimestamp } from 'lightweight-charts'
import { useEffect, useMemo, useRef, useState } from 'react'
import {
  CRYPTO_PAIRS, FOREX_PAIRS, LAUNCH_PAIRS, STOCK_PAIRS, deskChart, marketOf, REPLAY_BARS, runAgentReplay,
  type ReplayResult, type ReplayTrade, type TradeStep,
} from '../../core'
import type { CoordinationEvent, DeskFill, Position, Quote } from '../../core/types'

const UP = '#2fd08a', DOWN = '#ff5a6a'
const PILLS = [
  ['ema', 'EMA 9 / 21'],
  ['vwap', 'VWAP'],
  ['bb', 'Bollinger'],
  ['session', 'Session high / low'],
] as const
type Pill = (typeof PILLS)[number][0]

const sec = (t: number) => Math.floor(t / 1000) as UTCTimestamp

export function AgentChart({
  quotes, fills, positions, events, weights, proofLocked, inspect, symbol: given, onSymbol, testNonce,
}: {
  quotes: Quote[]
  fills: DeskFill[]
  positions: Position[]
  events: CoordinationEvent[]
  weights: Record<string, number>
  proofLocked: boolean
  inspect?: string
  symbol?: string
  onSymbol?: (symbol: string) => void
  testNonce?: number
}) {
  const launches = useMemo(() => {
    const live = quotes.filter(q => q.market === 'launchpad').map(q => q.symbol)
    return [...new Set([...live, ...LAUNCH_PAIRS])]
  }, [quotes])
  const stocks = useMemo(() => {
    const live = quotes.filter(q => q.market === 'stock').map(q => q.symbol)
    return [...new Set([...live, ...STOCK_PAIRS])]
  }, [quotes])
  const [inner, setInner] = useState(inspect || 'BTC/USD')
  const symbol = given ?? inner
  const setSymbol = (next: string) => { setInner(next); onSymbol?.(next) }
  const [on, setOn] = useState<Record<Pill, boolean>>({ ema: true, vwap: true, bb: true, session: true })
  const [replay, setReplay] = useState<ReplayResult | null>(null)
  const [picked, setPicked] = useState<string | null>(null)
  const quote = quotes.find(q => q.symbol === symbol)
  const live = useMemo(() => {
    if (!quote) return null
    return deskChart(quote, fills, positions.find(p => p.symbol === symbol), events, proofLocked, weights)
  }, [quote, fills, positions, symbol, events, proofLocked, weights])
  const model = replay && replay.symbol === symbol ? replay : live
  const trade = model?.trades.find((t: ReplayTrade) => t.id === picked) ?? model?.trades[model.trades.length - 1] ?? null

  const [short, setShort] = useState(false)
  const test = () => {
    // With fewer than 200 real minutes the engine would make up the rest.
    const few = (quote?.bars.length ?? 0) < REPLAY_BARS
    setShort(few)
    if (few) return
    const market = marketOf(symbol)
    const seeded = quote?.bars ?? []
    const result = runAgentReplay(market, symbol, seeded, proofLocked)
    setReplay(result)
    setPicked(result.trades[result.trades.length - 1]?.id ?? null)
  }
  useEffect(() => { if (testNonce) test() }, [testNonce])

  return (
    <section className="agent-chart" aria-label="Agent execution chart">
      <div className="agent-chart-head">
        <div>
          <p className="mission-kicker">Plot1 · TradingView execution chart</p>
          <h2>How the agents took the trade</h2>
          <p>Candles, the desk indicators, and a marker where it bought or sold. Test 200 Bars runs the agents over this market’s last 200 real minutes.</p>
        </div>
        <button type="button" className="btn primary" onClick={test}>Test 200 Bars</button>
      </div>

      <div className="agent-chart-bar">
        <label>Pair
          <select aria-label="Chart pair" value={symbol} onChange={e => { setSymbol(e.target.value); setShort(false); setReplay(null); setPicked(null) }}>
            <optgroup label="Forex and gold">{FOREX_PAIRS.map(p => <option key={p}>{p}</option>)}</optgroup>
            <optgroup label="Crypto">{CRYPTO_PAIRS.map(p => <option key={p}>{p}</option>)}</optgroup>
            <optgroup label="Stock coins">{stocks.map(p => <option key={p}>{p}</option>)}</optgroup>
            <optgroup label="PONS and launchpads">{launches.map(p => <option key={p}>{p}</option>)}</optgroup>
          </select>
        </label>
        <div className="agent-pills" role="group" aria-label="Indicator overlays">
          {PILLS.map(([id, label]) => (
            <button key={id} type="button" aria-pressed={on[id]} onClick={() => setOn(s => ({ ...s, [id]: !s[id] }))}>{label}</button>
          ))}
        </div>
      </div>

      {short && <p className="note" role="status">There aren’t 200 real minutes for {symbol} yet, so there’s nothing honest to test on.</p>}
      <div className="agent-chart-grid">
        <ChartCanvas model={model} on={on} onPick={setPicked} />
        <Explainer trade={trade} replay={replay && replay.symbol === symbol ? replay : null} modelTrades={model?.trades ?? []} open={model?.open ?? null} levels={model?.levels ?? null} onPick={setPicked} />
      </div>
    </section>
  )
}

function ChartCanvas({ model, on, onPick }: { model: ReplayResult | null; on: Record<Pill, boolean>; onPick: (id: string) => void }) {
  const box = useRef<HTMLDivElement>(null)
  const chart = useRef<IChartApi | null>(null)
  const candles = useRef<ISeriesApi<'Candlestick'> | null>(null)
  const lines = useRef<ISeriesApi<'Line'>[]>([])
  const marks = useRef<ISeriesMarkersPluginApi<Time> | null>(null)
  const priceLines = useRef<IPriceLine[]>([])
  const trades = useRef<ReplayTrade[]>([])
  const pick = useRef(onPick)
  trades.current = model?.trades ?? []
  pick.current = onPick

  useEffect(() => {
    const c = createChart(box.current!, {
      autoSize: true,
      layout: { background: { type: ColorType.Solid, color: '#0b0d14' }, textColor: '#b3bacb', fontFamily: 'ui-monospace, SFMono-Regular, Menlo, monospace', fontSize: 11 },
      grid: { vertLines: { color: '#222838' }, horzLines: { color: '#222838' } },
      rightPriceScale: { borderColor: '#343c52' },
      timeScale: { borderColor: '#343c52', timeVisible: true, secondsVisible: false },
      crosshair: { vertLine: { color: '#8b93a7', labelBackgroundColor: '#191d29' }, horzLine: { color: '#8b93a7', labelBackgroundColor: '#191d29' } },
    })
    const series = c.addSeries(CandlestickSeries, { upColor: UP, downColor: DOWN, borderVisible: false, wickUpColor: UP, wickDownColor: DOWN })
    chart.current = c
    candles.current = series
    marks.current = createSeriesMarkers(series, [])
    const click = (ev: { time?: unknown }) => {
      if (ev.time == null) return
      const t = Number(ev.time) * 1000
      const hit = [...trades.current].reverse().find(x => Math.abs(x.at - t) < 90_000)
      if (hit) pick.current(hit.id)
    }
    c.subscribeClick(click)
    return () => { c.unsubscribeClick(click); c.remove(); chart.current = null; candles.current = null; marks.current = null; lines.current = [] }
  }, [])

  useEffect(() => {
    const c = chart.current, series = candles.current
    if (!c || !series || !model) return
    series.setData(model.bars.map(b => ({ time: sec(b.t), open: b.o, high: b.h, low: b.l, close: b.c })))
    for (const line of lines.current) c.removeSeries(line)
    lines.current = []
    const add = (pts: { t: number; value: number }[], color: string) => {
      if (!pts.length) return
      const s = c.addSeries(LineSeries, { color, lineWidth: 1, priceLineVisible: false, lastValueVisible: false })
      s.setData(pts.map(p => ({ time: sec(p.t), value: p.value })))
      lines.current.push(s)
    }
    if (on.ema) { add(model.indicators.emaFast, '#ffc53d'); add(model.indicators.emaSlow, '#2fd08a') }
    if (on.vwap) add(model.indicators.vwap, '#edf0f7')
    if (on.bb) { add(model.indicators.bbUpper, '#2fd08a'); add(model.indicators.bbLower, '#2fd08a') }
    if (on.session) { add(model.indicators.sessionHigh, '#ffc53d'); add(model.indicators.sessionLow, '#ffc53d') }
    marks.current?.setMarkers(model.trades.map(t => ({
      time: sec(t.at),
      position: t.side === 'buy' ? 'belowBar' : 'aboveBar',
      color: t.side === 'buy' ? UP : t.action === 'partial' ? '#ffc53d' : DOWN,
      shape: t.side === 'buy' ? 'arrowUp' : 'arrowDown',
      text: t.side === 'buy' ? 'BUY' : 'SELL',
    })))
    for (const line of priceLines.current) series.removePriceLine(line)
    priceLines.current = []
    const linesAt = model.open ?? model.levels
    if (linesAt) {
      const tag = model.open ? '' : 'Last '
      const mk = (price: number, title: string, color: string) => series.createPriceLine({ price, title, color, lineWidth: 1, lineStyle: 2, axisLabelVisible: true })
      priceLines.current = [
        mk(linesAt.entry, `${tag}Entry`, '#ffc53d'),
        mk(linesAt.stop, `${tag}Stop`, DOWN),
        mk(linesAt.takeProfit, `${tag}Take profit`, UP),
        mk(linesAt.trail, `${tag}Trail`, '#2fd08a'),
      ]
    }
    c.timeScale().fitContent()
  }, [model, on])

  return (
    <div className="agent-chart-box">
      <div ref={box} className="agent-chart-canvas" role="img" aria-label={model ? `${model.symbol} candles` : 'Chart waiting for bars'} />
      {!model?.bars.length && <p className="chart-note">Waiting for bars on this pair.</p>}
    </div>
  )
}

function Explainer({ trade, replay, modelTrades, open, levels, onPick }: { trade: ReplayTrade | null; replay: ReplayResult | null; modelTrades: ReplayTrade[]; open: ReplayResult['open']; levels: ReplayResult['levels']; onPick: (id: string) => void }) {
  return (
    <aside className="agent-explain" aria-label="How the agents took this trade">
      <h3>How the agents took this trade</h3>
      {(open ?? levels) && <p className="agent-open">{open ? 'Open position lines' : 'Last trade lines'}: Entry {(open ?? levels)!.entry.toPrecision(6)}, Stop {(open ?? levels)!.stop.toPrecision(6)}, Take profit {(open ?? levels)!.takeProfit.toPrecision(6)}, Trail {(open ?? levels)!.trail.toPrecision(6)}.</p>}
      {replay && (
        <dl className="agent-summary">
          <div><dt>Trades</dt><dd>{replay.summary.trades}</dd></div>
          <div><dt>Win rate</dt><dd>{replay.summary.trades ? `${replay.summary.winRate.toFixed(0)}%` : '—'}</dd></div>
          <div><dt>Profit factor</dt><dd>{replay.summary.factor.toFixed(2)}</dd></div>
          <div><dt>Max drawdown</dt><dd>{replay.summary.drawdown.toFixed(1)}%</dd></div>
          <div><dt>Net PnL</dt><dd>{replay.summary.netPnl.toFixed(2)}</dd></div>
          <div><dt>Vs Sense Luck</dt><dd>{replay.summary.vsLuck.toFixed(2)}</dd></div>
        </dl>
      )}
      {!trade && <p>No fill on this pair yet. Run the 200-bar test, or wait for the desk to take a paper trade. Click a marker to read its seven steps.</p>}
      {!!modelTrades.length && (
        <div className="agent-fills" role="listbox" aria-label="Desk fills on this chart">
          {modelTrades.map(t => (
            <button key={t.id} type="button" role="option" aria-selected={trade?.id === t.id} onClick={() => onPick(t.id)}>
              {t.side === 'buy' ? 'BUY' : 'SELL'} {t.action}
            </button>
          ))}
        </div>
      )}
      {trade && (
        <>
          <p className="agent-explain-fill"><b>{trade.side === 'buy' ? 'BUY / LONG' : 'SELL / EXIT'}</b> {trade.symbol} · {trade.strategy} · {trade.price.toPrecision(6)}</p>
          <ol>{trade.steps.map(s => <Step key={s.n} step={s} />)}</ol>
        </>
      )}
    </aside>
  )
}

function Step({ step }: { step: TradeStep }) {
  return <li><b>{step.n}. {step.title}</b><span>{step.detail}</span></li>
}
