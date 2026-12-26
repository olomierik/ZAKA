// The agents at work on the home page: a real chart drawing itself, and the coin passing from one agent to the next.
import { CandlestickSeries, ColorType, createChart, createSeriesMarkers, type IChartApi, type ISeriesApi, type ISeriesMarkersPluginApi, type SeriesMarker, type Time, type UTCTimestamp } from 'lightweight-charts'
import { Pause, Play } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import { cash, loadTape, MINUTES, quote, SHOWS, START_CASH, type Show, type Tape } from '../lib/atWork'
import { Bot, CREW } from './AgentFace'

const QUICK = 260, TALK = 1_000, REST = 6_000
const at = (t: number) => Math.floor(t / 1000) as UTCTimestamp
/** A few minutes before the first trade, so there's soon something to see. The engine needs 40 minutes before it can decide. */
const startOf = (t: Tape | null) => { const first = t?.frames.findIndex(f => f?.fills.length) ?? -1; return first < 0 ? 60 : Math.max(40, Math.min(60, first - 6)) }
const clock = (t: number) => new Date(t).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })
/** The date, when the newest prices aren't today's: a stock market's last day before a holiday, say. */
const day = (t: number) => (new Date(t).toDateString() === new Date().toDateString() ? '' : new Date(t).toLocaleDateString([], { day: 'numeric', month: 'short' }) + ', ')
const still = () => matchMedia('(prefers-reduced-motion: reduce)').matches

export function AtWork() {
  const [show, setShow] = useState<Show>(SHOWS[0])
  const [tape, setTape] = useState<Tape | null>(null)
  const [state, setState] = useState<'loading' | 'ready' | 'none'>('loading')
  const [run, setRun] = useState(() => !still())
  const [seen, setSeen] = useState(false)
  const [spot, setSpot] = useState({ i: 0, stage: 0 })
  const box = useRef<HTMLElement>(null)

  useEffect(() => {
    let gone = false
    setState('loading'); setTape(null)
    loadTape(show).catch(() => null).then(t => {
      if (gone) return
      setTape(t); setState(t ? 'ready' : 'none')
      // Without motion it opens on the newest trade, or the newest minute.
      const last = t ? t.frames.reduce((n, f, i) => (f?.fills.length ? i : n), MINUTES - 1) : 0
      setSpot(still() ? { i: last, stage: t?.frames[last]?.reached ?? 0 } : { i: startOf(t), stage: 0 })
    })
    return () => { gone = true }
  }, [show])

  useEffect(() => {
    const o = new IntersectionObserver(([e]) => setSeen(e.isIntersecting), { threshold: 0.15 })
    o.observe(box.current!)
    return () => o.disconnect()
  }, [])

  // A quiet minute goes by quickly. One where the agents had something to decide is told a step at a time.
  const frame = tape?.frames[spot.i] ?? null
  const slow = !!frame && (frame.fills.length > 0 || frame.stopped)
  useEffect(() => {
    if (!tape || !run || !seen) return
    const end = spot.i >= MINUTES - 1 && (!slow || spot.stage >= frame!.reached)
    const timer = setTimeout(() => {
      if (end) return setSpot({ i: startOf(tape), stage: 0 })
      if (slow && spot.stage < frame!.reached) return setSpot(s => ({ ...s, stage: s.stage + 1 }))
      const i = spot.i + 1, next = tape.frames[i]
      setSpot({ i, stage: next && !next.fills.length && !next.stopped ? next.reached : 0 })
    }, end ? REST : slow ? TALK : QUICK)
    return () => clearTimeout(timer)
  }, [tape, run, seen, spot, slow, frame])

  const over = spot.i >= MINUTES - 1
  return (
    <section className="at-work" ref={box} aria-labelledby="at-work-title">
      <div className="at-work-head">
        <div>
          <h2 id="at-work-title">Watch them work together</h2>
          <p>Five jobs, and no agent does them all. One finds the trade, and any of the next three can stop it. This is our own engine going through the last {MINUTES} minutes of real trading, on paper.</p>
        </div>
        <div className="at-work-pick">
          <div className="seg" role="group" aria-label="Market">{SHOWS.map(s => <button key={s.symbol} aria-pressed={s === show} onClick={() => setShow(s)}>{s.name}</button>)}</div>
          <button className="btn small" onClick={() => setRun(r => !r)} disabled={!tape}>{run ? <Pause size={14} /> : <Play size={14} />}{run ? 'Pause' : 'Play'}</button>
        </div>
      </div>
      <div className="at-work-chart">
        {state === 'ready' && tape ? <Candles tape={tape} i={spot.i} stage={spot.stage} /> : <p role="status">{state === 'loading' ? 'Reading the last 200 minutes…' : `${show.name} is closed or hardly moving right now. Pick another market.`}</p>}
        {tape && state === 'ready' && <p className="at-work-sum">{over ? <>Over these {MINUTES} minutes: <b>{tape.summary.trades}</b> finished {tape.summary.trades === 1 ? 'trade' : 'trades'}, <b className={tape.summary.netPnl < 0 ? 'down' : 'up'}>{cash(tape.summary.netPnl)}</b> on ${START_CASH.toLocaleString('en-US')} of pretend money</> : <><b>{show.name}</b> {quote(show, tape.bars[spot.i].c)}<span>{day(tape.bars[spot.i].t)}{clock(tape.bars[spot.i].t)}</span></>}</p>}
      </div>
      <ol className="relay" style={{ '--stage': spot.stage } as React.CSSProperties}>
        {CREW.map((c, k) => {
          const heard = !!frame && k <= spot.stage, on = !!frame && k === spot.stage
          return (
            <li key={c.who} className={`s-${c.who}${on ? ' on' : ''}${heard ? ' heard' : ''}${on && frame!.stopped && k === frame!.reached ? ' stop' : ''}`}>
              <Bot who={c.who} size={84} busy={on && run} />
              <b>{c.role}</b><span>{c.who === 'scout' ? 'Finds what’s moving' : c.job}</span>
              <p>{heard ? frame!.said[c.who] : '…'}</p>
            </li>
          )
        })}
        {frame && <li className="relay-coin" aria-hidden>{show.short}</li>}
      </ol>
    </section>
  )
}

function Candles({ tape, i, stage }: { tape: Tape; i: number; stage: number }) {
  const box = useRef<HTMLDivElement>(null)
  const kit = useRef<{ chart: IChartApi; bars: ISeriesApi<'Candlestick'>; marks: ISeriesMarkersPluginApi<Time> } | null>(null)
  useEffect(() => {
    const chart = createChart(box.current!, {
      autoSize: true, handleScroll: false, handleScale: false,
      layout: { background: { type: ColorType.Solid, color: 'transparent' }, textColor: '#8b93a7', fontFamily: 'Archivo, system-ui, sans-serif', fontSize: 12 },
      grid: { vertLines: { visible: false }, horzLines: { color: '#1a1f2c' } },
      rightPriceScale: { borderVisible: false, scaleMargins: { top: 0.16, bottom: 0.14 } }, timeScale: { borderVisible: false, timeVisible: true, secondsVisible: false, tickMarkFormatter: (t: Time) => clock(Number(t) * 1000) },
      crosshair: { vertLine: { visible: false, labelVisible: false }, horzLine: { visible: false, labelVisible: false } },
    })
    const fine = tape.show.market === 'forex'
    const bars = chart.addSeries(CandlestickSeries, { upColor: '#2fd08a', downColor: '#ff5a6a', wickUpColor: '#2fd08a', wickDownColor: '#ff5a6a', borderVisible: false, priceLineColor: '#ffc53d', ...(fine ? { priceFormat: { type: 'price' as const, precision: 4, minMove: 0.0001 } } : {}) })
    kit.current = { chart, bars, marks: createSeriesMarkers(bars, []) }
    return () => { chart.remove(); kit.current = null }
  }, [tape])
  useEffect(() => {
    const k = kit.current
    if (!k) return
    // The minutes still to come hold their place, so the chart fills from the left and never jumps.
    k.bars.setData(tape.bars.map((b, n) => (n <= i ? { time: at(b.t), open: b.o, high: b.h, low: b.l, close: b.c } : { time: at(b.t) })))
    k.chart.timeScale().setVisibleLogicalRange({ from: -1, to: MINUTES + 2 })
    const marks: SeriesMarker<Time>[] = tape.frames.flatMap((f, n) => (!f || n > i || (n === i && stage < 4) ? [] : f.fills.map(x => ({
      time: at(tape.bars[n].t), position: x.side === 'buy' ? 'belowBar' as const : 'aboveBar' as const, shape: x.side === 'buy' ? 'arrowUp' as const : 'arrowDown' as const,
      color: x.side === 'buy' ? '#2fd08a' : '#ff5a6a', text: x.side === 'buy' ? 'Buy' : 'Sell',
    }))))
    k.marks.setMarkers(marks)
  }, [tape, i, stage])
  return <div ref={box} className="at-work-canvas" role="img" aria-label={`${tape.show.name}, the last ${MINUTES} minutes, with the agents’ buys and sells`} />
}
