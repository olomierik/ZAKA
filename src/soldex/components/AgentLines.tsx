// How far agents' wallets are from their start, in percent: one line each, with a crosshair that reads every line at once.
import { useMemo, useRef, useState, type PointerEvent } from 'react'

export type Line = { name: string; color: string; points: { at: number; worth: number }[]; worth: number; start: number }
const said = (n: number, digits = 1) => `${n >= 0.05 ? '+' : ''}${n.toFixed(digits).replace(/^-(0\.?0*)$/, '$1')}%`
/** Checked against the panel for colour-blind readers. A strategy keeps its colour everywhere. */
export const LINE_COLORS = { momentum: '#d55181', rebound: '#3987e5', trend: '#c98500', scalp: '#199e70', own: '#9085e9', random: '#8d95a8' } as const

const W = 720, H = 240, L = 54, R = 12, T = 14, B = 26
const time = (at: number, long: boolean) => new Date(at).toLocaleString('en-GB', long ? { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' } : { hour: '2-digit', minute: '2-digit' })

export function AgentLines({ lines: wallets, now }: { lines: Line[]; now: number }) {
  const box = useRef<SVGSVGElement>(null)
  const [at, setAt] = useState<number | null>(null)
  const { lines, full, x, y, ticks, from } = useMemo(() => {
    const lines = wallets.map(l => { const of = (worth: number) => (worth / l.start - 1) * 100; return { name: l.name, color: l.color, worth: of(l.worth), points: l.points.map(p => ({ at: p.at, worth: of(p.worth) })) } })
    const full = lines.map(l => ({ ...l, points: [...l.points, { at: now, worth: l.worth }] }))
    const from = Math.min(now - 3_600_000, ...full.flatMap(l => l.points.map(p => p.at)))
    const all = [0, ...full.flatMap(l => l.points.map(p => p.worth))]
    const gap = Math.max(0.5, (Math.max(...all) - Math.min(...all)) * 0.12), low = Math.min(...all) - gap, high = Math.max(...all) + gap
    const x = (t: number) => L + ((t - from) / (now - from)) * (W - L - R), y = (w: number) => T + ((high - w) / (high - low)) * (H - T - B)
    return { lines, full, x, y, from, ticks: [low + gap, (low + high) / 2, high - gap] }
  }, [wallets, now])
  const long = now - from > 86_400_000
  const worthAt = (l: (typeof full)[number], t: number) => l.points.reduce((w, p) => (p.at <= t ? p.worth : w), 0)
  const move = (e: PointerEvent) => {
    const r = box.current!.getBoundingClientRect(), px = ((e.clientX - r.left) / r.width) * W
    setAt(Math.min(now, Math.max(from, from + ((px - L) / (W - L - R)) * (now - from))))
  }
  return (
    <figure className="lines">
      <svg ref={box} viewBox={`0 0 ${W} ${H}`} role="img" aria-label={`Wallets since their start. ${lines.map(l => `${l.name}: ${said(l.worth, 2)}`).join('. ')}`} onPointerMove={move} onPointerLeave={() => setAt(null)}>
        {ticks.filter((t, i) => !i || said(t) !== said(ticks[i - 1])).map(t => <g key={t}><line x1={L} x2={W - R} y1={y(t)} y2={y(t)} stroke="var(--line)" /><text x={L - 7} y={y(t) + 4} textAnchor="end">{said(t)}</text></g>)}
        <line x1={L} x2={W - R} y1={y(0)} y2={y(0)} stroke="var(--mute)" strokeDasharray="2 5" />
        <text x={L} y={H - 6}>{time(from, long)}</text><text x={W - R} y={H - 6} textAnchor="end">now</text>
        {full.map(l => (
          <path key={l.name} fill="none" stroke={l.color} strokeWidth="2" strokeLinejoin="round" d={l.points.map((p, i) => `${i ? 'L' : 'M'}${x(p.at).toFixed(1)} ${y(p.worth).toFixed(1)}`).join('')} />
        ))}
        {full.map(l => <circle key={l.name} cx={x(at ?? now)} cy={y(at ? worthAt(l, at) : l.worth)} r="4.500" fill={l.color} stroke="var(--panel)" strokeWidth="2" />)}
        {at && <line x1={x(at)} x2={x(at)} y1={T} y2={H - B} stroke="var(--mute)" />}
      </svg>
      <figcaption>
        {full.map(l => <span key={l.name}><i style={{ background: l.color }} />{l.name} <b>{said(at ? worthAt(l, at) : l.worth, 2)}</b></span>)}
        <small>{at ? time(at, true) : 'since each one started'}</small>
      </figcaption>
    </figure>
  )
}
