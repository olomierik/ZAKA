// One pair's candles on the terminal, with the averages the agents go by and what they bought and sold.
import { CandlestickSeries, ColorType, createChart, createSeriesMarkers, LineSeries, type IChartApi, type IPriceLine, type ISeriesApi, type ISeriesMarkersPluginApi, type SeriesMarker, type Time, type UTCTimestamp } from 'lightweight-charts'
import { useEffect, useRef } from 'react'
import type { Bar } from '../../core/types'

/** `real`: the agents did it. Otherwise it's only where their rules would have. */
export type Mark = { at: number; side: 'buy' | 'sell'; real?: boolean }
/** A price the agents are waiting for. */
export type Level = { price: number; title: string; side: 'buy' | 'sell' }
export const AVERAGE = { 30: '#ffc53d', 200: '#5bb8ff' } as const
const UP = '#2fd08a', DOWN = '#ff5a6a', sec = (t: number) => Math.floor(t / 1000) as UTCTimestamp
const averages = (bars: Bar[], n: number) => { let s = 0; return bars.flatMap((b, i) => { s += b.c; if (i >= n) s -= bars[i - n].c; return i >= n - 1 ? [{ time: sec(b.t), value: s / n }] : [] }) }

const NONE: Level[] = []
export function PairChart({ id, bars, days, digits, lines, marks, levels = NONE, bought, label }: { /** A new one starts from the newest candles again. */ id: string; bars: Bar[]; days: boolean; digits: number; lines: (keyof typeof AVERAGE)[]; marks: Mark[]; levels?: Level[]; bought?: number; label: string }) {
  const box = useRef<HTMLDivElement>(null), kit = useRef<{ chart: IChartApi; bars: ISeriesApi<'Candlestick'>; marks: ISeriesMarkersPluginApi<Time>; lines: ISeriesApi<'Line'>[]; bought: IPriceLine | null; levels: IPriceLine[]; id: string } | null>(null)
  const daily = useRef(days); daily.current = days
  useEffect(() => {
    const day = (t: number) => new Date(t * 1000).toLocaleDateString([], { day: 'numeric', month: 'short', ...(daily.current ? { timeZone: 'UTC' } : {}) }), hour = (t: number) => new Date(t * 1000).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })
    const chart = createChart(box.current!, {
      autoSize: true,
      layout: { background: { type: ColorType.Solid, color: 'transparent' }, textColor: '#8b93a7', fontFamily: 'Archivo, system-ui, sans-serif', fontSize: 12 },
      grid: { vertLines: { color: '#161b27' }, horzLines: { color: '#1a1f2c' } }, rightPriceScale: { borderVisible: false }, crosshair: { mode: 0 },
      timeScale: { borderVisible: false, rightOffset: 4, timeVisible: true, tickMarkFormatter: (t: Time, kind: number) => (kind >= 3 ? hour(Number(t)) : day(Number(t))) },
      localization: { timeFormatter: (t: Time) => (daily.current ? day(Number(t)) : `${day(Number(t))} ${hour(Number(t))}`) },
      handleScroll: { vertTouchDrag: false },
    })
    const series = chart.addSeries(CandlestickSeries, { upColor: UP, downColor: DOWN, wickUpColor: UP, wickDownColor: DOWN, borderVisible: false })
    kit.current = { chart, bars: series, marks: createSeriesMarkers(series, []), lines: [], bought: null, levels: [], id: '' }
    return () => { chart.remove(); kit.current = null }
  }, [])
  useEffect(() => {
    const k = kit.current
    if (!k || !bars.length) return
    k.bars.applyOptions({ priceFormat: { type: 'price', precision: digits, minMove: 10 ** -digits } })
    k.bars.setData(bars.map(b => ({ time: sec(b.t), open: b.o, high: b.h, low: b.l, close: b.c })))
    for (const l of k.lines) k.chart.removeSeries(l)
    k.lines = lines.map(n => { const s = k.chart.addSeries(LineSeries, { color: AVERAGE[n], lineWidth: 1, priceLineVisible: false, lastValueVisible: false, crosshairMarkerVisible: false }); s.setData(averages(bars, n)); return s })
    // Each trade sits on the candle it happened in.
    const on = (at: number) => { let i = bars.length - 1; while (i >= 0 && bars[i].t > at) i--; return i }
    k.marks.setMarkers(marks.flatMap((m): SeriesMarker<Time>[] => {
      const i = on(m.at)
      return i < 0 ? [] : [{ time: sec(bars[i].t), position: m.side === 'buy' ? 'belowBar' : 'aboveBar', shape: m.side === 'buy' ? 'arrowUp' : 'arrowDown', color: m.real ? '#edf0f7' : m.side === 'buy' ? UP : DOWN, text: m.real ? (m.side === 'buy' ? 'Bought' : 'Sold') : m.side === 'buy' ? 'Buy' : 'Sell' }]
    }).sort((a, b) => Number(a.time) - Number(b.time)))
    if (k.bought) k.bars.removePriceLine(k.bought)
    k.bought = bought ? k.bars.createPriceLine({ price: bought, title: 'Bought', color: UP, lineWidth: 1, lineStyle: 2, axisLabelVisible: true }) : null
    for (const l of k.levels) k.bars.removePriceLine(l)
    k.levels = levels.map(l => k.bars.createPriceLine({ price: l.price, title: l.title, color: l.side === 'buy' ? UP : DOWN, lineWidth: 1, lineStyle: 1, axisLabelVisible: true }))
    if (k.id !== id) { k.id = id; k.chart.timeScale().setVisibleLogicalRange({ from: bars.length - (box.current!.clientWidth < 500 ? 60 : 130), to: bars.length + 4 }) }
  }, [id, bars, digits, lines, marks, levels, bought])
  return <div ref={box} className="term-canvas" role="img" aria-label={label} />
}
