// TradingView lightweight-charts view of the seven-agent desk: candles, the desk indicators, and each fill.
import { CandlestickSeries, ColorType, createChart, createSeriesMarkers, LineSeries, type IChartApi, type IPriceLine, type ISeriesApi, type ISeriesMarkersPluginApi, type Time, type UTCTimestamp } from 'lightweight-charts'
import { useEffect, useMemo, useRef, useState } from 'react'
import {
  CRYPTO_PAIRS, FOREX_PAIRS, MEME_PAIRS, deskChart, marketOf, runAgentReplay,
  type ReplayResult, type ReplayTrade, type TradeStep,
} from '../../core'
import type { CoordinationEvent, DeskFill, Position, Quote } from '../../core/types'

const UP = '#3dd68c', DOWN = '#ff6b78'
const PILLS = [
  ['ema', 'EMA 9 / 21'],
  ['vwap', 'VWAP'],
  ['bb', 'Bollinger'],
  ['session', 'Session high / low'],
] as const
type Pill = (typeof PILLS)[number][0]

const sec = (t: number) => Math.floor(t / 1000) as UTCTimestamp

export function AgentChart({
  quotes, fills, positions, events, weights, proofLocked, inspect,
}: {
  quotes: Quote[]
  fills: DeskFill[]
  positions: Position[]
  events: CoordinationEvent[]
  weights: Record<string, number>
  proofLocked: boolean
  inspect?: string
}) {
  const memes = useMemo(() => {
    const live = quotes.filter(q => q.market === 'meme').map(q => q.symbol)
    return [...new Set([...live, ...MEME_PAIRS])]
  }, [quotes])
  const [symbol, setSymbol] = useState(inspect || 'EUR/USD')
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

  const test = () => {
    const market = marketOf(symbol)
    const seeded = quote?.bars ?? []
    const result = runAgentReplay(market, symbol, seeded, proofLocked)
    setReplay(result)
    setPicked(result.trades[result.trades.length - 1]?.id ?? null)
  }

  return (
    <section className="agent-chart" aria-label="Agent execution chart">
      <div className="agent-chart-head">
        <div>
          <p className="mission-kicker">TradingView chart · desk fills</p>
          <h2>How the agents took the trade</h2>
          <p>Candles, the same indicators the desk reads, and a marker on the candle where it bought or sold. You do not need to open a session or start a paper account to look. Press Test Agent to replay 200 bars now. Paper copy is optional. Live broker orders stay locked until the proof gate passes.</p>
        </div>
        <button type="button" className="btn primary" onClick={test}>Test Agent (200-Bar Replay)</button>
      </div>

      <div className="agent-chart-bar">
        <label>Pair
          <select aria-label="Chart pair" value={symbol} onChange={e => { setSymbol(e.target.value); setReplay(null); setPicked(null) }}>
            <optgroup label="Forex and gold">{FOREX_PAIRS.map(p => <option key={p}>{p}</option>)}</optgroup>
            <optgroup label="Crypto">{CRYPTO_PAIRS.map(p => <option key={p}>{p}</option>)}</optgroup>
            <optgroup label="Solana memecoins">{memes.map(p => <option key={p}>{p}</option>)}</optgroup>
          </select>
        </label>
        <div className="agent-pills" role="group" aria-label="Indicator overlays">
          {PILLS.map(([id, label]) => (
            <button key={id} type="button" aria-pressed={on[id]} onClick={() => setOn(s => ({ ...s, [id]: !s[id] }))}>{label}</button>
          ))}
        </div>
      </div>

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
      layout: { background: { type: ColorType.Solid, color: '#0c1018' }, textColor: '#8b93a7', fontFamily: 'Archivo, system-ui, sans-serif', fontSize: 11 },
      grid: { vertLines: { color: '#171b26' }, horzLines: { color: '#171b26' } },
      rightPriceScale: { borderColor: '#222838' },
      timeScale: { borderColor: '#222838', timeVisible: true, secondsVisible: false },
      crosshair: { vertLine: { color: '#59627a', labelBackgroundColor: '#2a3144' }, horzLine: { color: '#59627a', labelBackgroundColor: '#2a3144' } },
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
    if (on.ema) { add(model.indicators.emaFast, '#f0b429'); add(model.indicators.emaSlow, '#7aa2ff') }
    if (on.vwap) add(model.indicators.vwap, '#c084fc')
    if (on.bb) { add(model.indicators.bbUpper, '#5eead4'); add(model.indicators.bbLower, '#5eead4') }
    if (on.session) { add(model.indicators.sessionHigh, '#fb923c'); add(model.indicators.sessionLow, '#fb923c') }
    marks.current?.setMarkers(model.trades.map(t => ({
      time: sec(t.at),
      position: t.side === 'buy' ? 'belowBar' : 'aboveBar',
      color: t.side === 'buy' ? UP : t.action === 'partial' ? '#f0b429' : DOWN,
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
        mk(linesAt.entry, `${tag}Entry`, '#f0b429'),
        mk(linesAt.stop, `${tag}Stop`, DOWN),
        mk(linesAt.takeProfit, `${tag}Take profit`, UP),
        mk(linesAt.trail, `${tag}Trail`, '#7aa2ff'),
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
