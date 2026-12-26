// TradingView lightweight-charts view of the seven-agent desk: candles, the desk indicators, and each fill.
import { CandlestickSeries, ColorType, createChart, createSeriesMarkers, LineSeries, type IChartApi, type IPriceLine, type ISeriesApi, type ISeriesMarkersPluginApi, type Time, type UTCTimestamp } from 'lightweight-charts'
import { useEffect, useMemo, useRef, useState } from 'react'
import { CRYPTO_PAIRS, dayChart, FOREX_PAIRS, LAUNCH_PAIRS, RULE_NAME, ruleOf, SHOWN, STOCK_PAIRS, testDays, type ChartModel, type ChartTrade, type DayDesk, type Step as TradeStep } from '../../core'
import type { Quote } from '../../core/types'

const UP = '#2fd08a', DOWN = '#ff5a6a'
const PILLS = [['a30', '30-day average', '#ffc53d'], ['a100', '100-day average', '#5bb8ff'], ['a200', '200-day average', '#edf0f7']] as const
type Pill = (typeof PILLS)[number][0]

const sec = (t: number) => Math.floor(t / 1000) as UTCTimestamp

export function AgentChart({ quotes, desk, symbol, onSymbol }: { quotes: Quote[]; desk: DayDesk; symbol: string; onSymbol: (symbol: string) => void }) {
  const names = (kind: Quote['market'], known: readonly string[]) => [...new Set([...quotes.filter(q => q.market === kind).map(q => q.symbol), ...known])]
  const [on, setOn] = useState<Record<Pill, boolean>>({ a30: true, a100: false, a200: true })
  const [test, setTest] = useState<ChartModel | null>(null)
  const [short, setShort] = useState(false)
  const [picked, setPicked] = useState<string | null>(null)
  const quote = quotes.find(q => q.symbol === symbol)
  const live = useMemo(() => (quote ? dayChart(quote, desk) : null), [quote, desk])
  const tested = test?.symbol === symbol ? test : null, model = tested ?? live
  const trade = model?.trades.find(t => t.id === picked) ?? model?.trades[model.trades.length - 1] ?? null
  const run = () => {
    const r = quote ? testDays(quote) : null
    setShort(!r); setTest(r); setPicked(null)
  }

  return (
    <section className="agent-chart" aria-label="Agent execution chart">
      <div className="agent-chart-head">
        <div>
          <p className="mission-kicker">{tested ? 'Test on past prices, not the desk’s record' : 'The desk’s record'}</p>
          <h2>How the agents took the trade</h2>
          <p>Each candle is a day. A marker shows where they bought or sold. The test runs the same agents over this market’s last {SHOWN} real days, with $10,000 of its own.</p>
        </div>
        {tested ? <button type="button" className="btn" onClick={() => setTest(null)}>Back to the record</button> : <button type="button" className="btn primary" onClick={run}>Test the last {SHOWN} days</button>}
      </div>

      <div className="agent-chart-bar">
        <label>Pair
          <select aria-label="Chart pair" value={symbol} onChange={e => { onSymbol(e.target.value); setShort(false); setTest(null); setPicked(null) }}>
            <optgroup label="Forex and gold">{FOREX_PAIRS.map(p => <option key={p}>{p}</option>)}</optgroup>
            <optgroup label="Crypto">{CRYPTO_PAIRS.map(p => <option key={p}>{p}</option>)}</optgroup>
            <optgroup label="Stock coins">{names('stock', STOCK_PAIRS).map(p => <option key={p}>{p}</option>)}</optgroup>
            <optgroup label="PONS and launchpads">{names('launchpad', LAUNCH_PAIRS).map(p => <option key={p}>{p}</option>)}</optgroup>
          </select>
        </label>
        <div className="agent-pills" role="group" aria-label="Indicator overlays">
          {PILLS.map(([id, label]) => (
            <button key={id} type="button" aria-pressed={on[id]} onClick={() => setOn(s => ({ ...s, [id]: !s[id] }))}>{label}</button>
          ))}
        </div>
      </div>

      {short && <p className="note" role="status">There aren’t enough past days for {symbol}, so there’s nothing honest to test on.</p>}
      <div className="agent-chart-grid">
        <ChartCanvas model={model} on={on} onPick={setPicked} />
        <Explainer trade={trade} model={model} onPick={setPicked} />
      </div>
    </section>
  )
}

function ChartCanvas({ model, on, onPick }: { model: ChartModel | null; on: Record<Pill, boolean>; onPick: (id: string) => void }) {
  const box = useRef<HTMLDivElement>(null)
  const chart = useRef<IChartApi | null>(null)
  const candles = useRef<ISeriesApi<'Candlestick'> | null>(null)
  const lines = useRef<ISeriesApi<'Line'>[]>([])
  const marks = useRef<ISeriesMarkersPluginApi<Time> | null>(null)
  const priceLines = useRef<IPriceLine[]>([])
  const trades = useRef<ChartTrade[]>([])
  const pick = useRef(onPick)
  trades.current = model?.trades ?? []
  pick.current = onPick

  useEffect(() => {
    const c = createChart(box.current!, {
      autoSize: true,
      layout: { background: { type: ColorType.Solid, color: '#0b0d14' }, textColor: '#b3bacb', fontFamily: 'ui-monospace, SFMono-Regular, Menlo, monospace', fontSize: 11 },
      grid: { vertLines: { color: '#222838' }, horzLines: { color: '#222838' } },
      rightPriceScale: { borderColor: '#343c52' },
      timeScale: { borderColor: '#343c52', timeVisible: false },
      crosshair: { vertLine: { color: '#8b93a7', labelBackgroundColor: '#191d29' }, horzLine: { color: '#8b93a7', labelBackgroundColor: '#191d29' } },
    })
    const series = c.addSeries(CandlestickSeries, { upColor: UP, downColor: DOWN, borderVisible: false, wickUpColor: UP, wickDownColor: DOWN })
    chart.current = c
    candles.current = series
    marks.current = createSeriesMarkers(series, [])
    const click = (ev: { time?: unknown }) => {
      if (ev.time == null) return
      const t = Number(ev.time) * 1000
      const hit = [...trades.current].reverse().find(x => Math.abs(x.at - t) < 43_200_000)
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
    for (const [id, , color] of PILLS) if (on[id]) add(model.averages[id], color)
    marks.current?.setMarkers(model.trades.map(t => ({
      time: sec(t.at),
      position: t.side === 'buy' ? 'belowBar' : 'aboveBar',
      color: t.side === 'buy' ? UP : t.pnl > 0 ? '#ffc53d' : DOWN,
      shape: t.side === 'buy' ? 'arrowUp' : 'arrowDown',
      text: t.side === 'buy' ? 'BUY' : 'SELL',
    })))
    for (const line of priceLines.current) series.removePriceLine(line)
    priceLines.current = []
    if (model.open) {
      const mk = (price: number, title: string, color: string) => series.createPriceLine({ price, title, color, lineWidth: 1, lineStyle: 2, axisLabelVisible: true })
      priceLines.current = [mk(model.open.entry, 'Bought', UP), mk(model.open.line.price, model.open.line.what, '#ffc53d')]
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

function Explainer({ trade, model, onPick }: { trade: ChartTrade | null; model: ChartModel | null; onPick: (id: string) => void }) {
  const s = model?.summary
  return (
    <aside className="agent-explain" aria-label="How the agents took this trade">
      <h3>{s ? `The last ${SHOWN} days, tested` : 'How the agents took this trade'}</h3>
      {model?.open && <p className="agent-open">Holding since {model.open.entry.toPrecision(6)}. {model.open.line.what} {model.open.line.price.toPrecision(6)}.</p>}
      {s && (
        <dl className="agent-summary">
          <div><dt>Finished trades</dt><dd>{s.trades}</dd></div>
          <div><dt>Won</dt><dd>{s.trades ? `${s.winRate.toFixed(0)}%` : '—'}</dd></div>
          <div><dt>Result</dt><dd>{cash(s.netPnl)}</dd></div>
          <div><dt>Luck’s result</dt><dd>{cash(s.luckPnl)}</dd></div>
          <div><dt>Profit factor</dt><dd>{s.factor.toFixed(2)}</dd></div>
          <div><dt>Worst fall</dt><dd>{s.drawdown.toFixed(1)}%</dd></div>
        </dl>
      )}
      {!trade && <p>{s ? 'The agents found nothing to buy here in that time.' : 'The desk hasn’t traded this market yet.'}</p>}
      {!!model?.trades.length && (
        <div className="agent-fills" role="listbox" aria-label="Trades on this chart">
          {model.trades.slice(-16).map(t => <button key={t.id} type="button" role="option" aria-selected={trade?.id === t.id} onClick={() => onPick(t.id)}>{t.side === 'buy' ? 'Buy' : 'Sell'} {date(t.at)}</button>)}
        </div>
      )}
      {trade && (
        <>
          <p className="agent-explain-fill"><b>{trade.side === 'buy' ? 'Bought' : 'Sold'}</b> {trade.symbol} at {trade.price.toPrecision(6)} on {date(trade.at)}, {RULE_NAME[ruleOf({ strategy: trade.strategy, market: trade.market })].toLowerCase()} rule{trade.side === 'sell' && `, ${trade.pnl > 0 ? 'made' : 'lost'} $${Math.abs(trade.pnl).toFixed(2)}`}</p>
          <ol>{trade.steps.map(s => <Step key={s.n} step={s} />)}</ol>
        </>
      )}
    </aside>
  )
}
const date = (t: number) => new Date(t).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', timeZone: 'UTC' })

function Step({ step }: { step: TradeStep }) {
  return <li><b>{step.n}. {step.title}</b><span>{step.detail}</span></li>
}
const cash = (n: number) => `${n < 0 ? '−' : '+'}$${Math.abs(n).toFixed(2)}`
