import { useLayoutEffect, useMemo, useRef, useState } from 'react'
import { Link } from 'react-router-dom'
import type { Row } from '../../../convex/lib/market'
import { percent, price, usd } from '../lib/format'
import type { Frame } from '../lib/screen'
import { treemap } from '../lib/treemap'

/** Green for up, red for down, stronger with the size of the move. A 40% move is already full strength. */
function shade(change: number) {
  const s = Math.min(1, Math.sqrt(Math.abs(change) / 40))
  const mix = Math.round(14 + s * 56)
  return `color-mix(in oklab, var(${change >= 0 ? '--up' : '--down'}) ${mix}%, var(--panel))`
}

/** The market as a map: tile size is volume, colour is the price move. Every tile opens its coin. */
export function HeatMap({ rows, frame }: { rows: Row[]; frame: Frame }) {
  const box = useRef<HTMLDivElement>(null)
  const [size, setSize] = useState({ w: 0, h: 0 })
  useLayoutEffect(() => {
    const el = box.current!
    const watch = new ResizeObserver(() => setSize({ w: el.clientWidth, h: el.clientHeight }))
    watch.observe(el)
    return () => watch.disconnect()
  }, [])
  const tiles = useMemo(() => {
    const top = [...rows].sort((a, b) => b.volume[frame] - a.volume[frame]).slice(0, size.w < 600 ? 18 : 42)
    // Square root, so the largest coins don't leave the rest as slivers.
    return treemap(top, r => Math.sqrt(r.volume[frame]), size.w, size.h)
  }, [rows, frame, size])
  return (
    <div className="heat" ref={box}>
      {tiles.map(({ item: r, x, y, w, h }) => (
        <Link
          key={r.mint} to={`/token/${r.mint}`} className="tile"
          style={{ transform: `translate(${x}px, ${y}px)`, width: w, height: h, background: shade(r.change[frame]) }}
          title={`${r.name}: ${price(r.price)}, ${percent(r.change[frame])}, ${usd(r.volume[frame])} volume`}
          aria-label={`${r.name}, ${percent(r.change[frame])}`}
        >
          {w > 46 && h > 30 && <b style={{ fontSize: Math.max(11, Math.min(26, w / 6, h / 3)) }}>{r.symbol}</b>}
          {w > 54 && h > 50 && <span>{percent(r.change[frame])}</span>}
        </Link>
      ))}
    </div>
  )
}
