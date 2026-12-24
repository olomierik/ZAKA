import { useAction } from 'convex/react'
import { CandlestickSeries, createChart, HistogramSeries, type IChartApi, type ISeriesApi, type UTCTimestamp } from 'lightweight-charts'
import { useEffect, useMemo, useRef, useState } from 'react'
import { api } from '../../../convex/_generated/api'
import type { Timeframe, Trade } from '../../../convex/lib/market'
import { candlesOr } from '../lib/direct'
import { price } from '../lib/format'
import { usePoll } from '../lib/hooks'
import { liveCandles } from '../lib/live'

const FRAMES: Timeframe[] = ['1m', '5m', '15m', '1h', '4h', '1d']
const UP = '#2fd08a', DOWN = '#ff5a6a'

/** History comes from GeckoTerminal, and `trades`, read from Solana, bring it up to now. Without them `live`, the page's
 *  own price, moves the last candle, so chart and header agree. */
export function Chart({ pair, mint, createdAt, live, trades }: { pair: string; mint: string; createdAt: number; live: number; trades: Trade[] }) {
  // A coin from today has too few hourly candles to read, so it opens on a finer frame.
  const [frame, setFrame] = useState<Timeframe>(() => (Date.now() - createdAt < 6 * 3_600_000 ? '1m' : Date.now() - createdAt < 4 * 86_400_000 ? '15m' : '1h'))
  const load = useAction(api.market.candles)
  const key = `${pair}:${frame}`
  const { data: history, error, retry } = usePoll(key, () => (pair ? candlesOr(load({ pair, mint, timeframe: frame }), pair, mint, frame) : Promise.resolve([])), 60_000)
  // No history: a pool too new for GeckoTerminal, or GeckoTerminal not answering. The live trades then make the chart.
  const bare = !history?.length && trades.length > 0 && (!!history || error)
  const data = useMemo(() => {
    if (!history && !bare) return undefined
    if (trades.length) return liveCandles(history ?? [], trades, frame)
    const last = history?.[history.length - 1]
    return last && live > 0 ? [...history!.slice(0, -1), { ...last, high: Math.max(last.high, live), low: Math.min(last.low, live), close: live }] : history
  }, [history, bare, trades, live, frame])
  const box = useRef<HTMLDivElement>(null)
  const chart = useRef<{ api: IChartApi; candles: ISeriesApi<'Candlestick'>; volume: ISeriesApi<'Histogram'>; key: string } | null>(null)

  useEffect(() => {
    const c = createChart(box.current!, {
      autoSize: true,
      layout: { background: { color: 'transparent' }, textColor: '#8b93a7', fontFamily: 'Archivo, system-ui, sans-serif', fontSize: 11 },
      grid: { vertLines: { color: '#171b26' }, horzLines: { color: '#171b26' } },
      rightPriceScale: { borderColor: '#222838' },
      timeScale: { borderColor: '#222838', timeVisible: true, secondsVisible: false, maxBarSpacing: 16 },
      crosshair: { vertLine: { color: '#59627a', labelBackgroundColor: '#2a3144' }, horzLine: { color: '#59627a', labelBackgroundColor: '#2a3144' } },
    })
    const candles = c.addSeries(CandlestickSeries, {
      upColor: UP, downColor: DOWN, borderVisible: false, wickUpColor: UP, wickDownColor: DOWN,
      priceFormat: { type: 'custom', formatter: (n: number) => (n > 0 ? price(n) : ''), minMove: 1e-12 },
    })
    const volume = c.addSeries(HistogramSeries, { priceScaleId: 'volume', priceFormat: { type: 'volume' }, lastValueVisible: false, priceLineVisible: false })
    c.priceScale('volume').applyOptions({ scaleMargins: { top: 0.82, bottom: 0 } })
    candles.priceScale().applyOptions({ scaleMargins: { top: 0.08, bottom: 0.24 } })
    chart.current = { api: c, candles, volume, key: '' }
    return () => { chart.current = null; c.remove() }
  }, [])

  useEffect(() => {
    const c = chart.current
    if (!c) return
    c.candles.setData((data ?? []).map(d => ({ time: d.time as UTCTimestamp, open: d.open, high: d.high, low: d.low, close: d.close })))
    c.volume.setData((data ?? []).map(d => ({ time: d.time as UTCTimestamp, value: d.volume, color: d.close >= d.open ? UP + '55' : DOWN + '55' })))
    // Fitted once for each frame, so a refresh doesn't undo the reader's own zoom.
    if (data?.length && c.key !== key) { c.api.timeScale().fitContent(); c.key = key }
  }, [data, key])

  return (
    <section className="panel chart-panel" aria-label="Price chart">
      <div className="seg" role="group" aria-label="Candle size">
        {FRAMES.map(f => <button key={f} aria-pressed={f === frame} onClick={() => setFrame(f)}>{f}</button>)}
      </div>
      <div className="chart-box">
        <div ref={box} className="chart" />
        {!data && !error && <p className="chart-note" role="status">Loading candles…</p>}
        {!data && error && <p className="chart-note">The chart data didn’t arrive. <button className="link" onClick={retry}>Try again</button></p>}
        {data && !data.length && <p className="chart-note">{pair ? `No candles for this pool at ${frame} yet.` : 'This coin just launched. Its chart starts in a minute or two.'}</p>}
      </div>
    </section>
  )
}
