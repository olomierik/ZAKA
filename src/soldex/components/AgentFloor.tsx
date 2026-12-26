// 60fps canvas of the seven desk agents picking coins, scanning them, and handing work along the floor.
import { useEffect, useRef, useState } from 'react'
import type { CoordinationEvent, DeskFill, Role } from '../../core/types'
import {
  FLOOR_NAMES, FLOOR_ROLES, coinLabel, hitAgent, jobFromTrace, phaseAt, stationX, type FloorJob,
} from '../lib/agentFloor'

type LiveJob = FloorJob & { born: number }

const TEAL = '#2cd4a7', AMBER = '#e8a645', CORAL = '#ef4444', INK = '#f4efe4', MUTED = '#9a9184'

export function AgentFloor({
  events, fills, counts, lastStatus, highlight, shock, paused, speed, selected, onSelect,
}: {
  events: CoordinationEvent[]
  fills: DeskFill[]
  counts: Record<Role, { pass: number; block: number }>
  lastStatus: Map<string, CoordinationEvent>
  highlight: string
  shock: 'none' | 'rug' | 'spread' | 'shock'
  paused: boolean
  speed: number
  selected: Role | null
  onSelect: (role: Role) => void
}) {
  const canvas = useRef<HTMLCanvasElement>(null)
  const jobs = useRef<LiveJob[]>([])
  const seen = useRef('')
  const shockSeen = useRef(shock)
  const pausedRef = useRef(paused)
  const speedRef = useRef(speed)
  const highlightRef = useRef(highlight)
  const selectedRef = useRef(selected)
  const statusRef = useRef(lastStatus)
  pausedRef.current = paused
  speedRef.current = speed
  highlightRef.current = highlight
  selectedRef.current = selected
  statusRef.current = lastStatus
  const [tip, setTip] = useState('')

  useEffect(() => {
    const job = jobFromTrace(events, fills)
    if (job && job.id !== seen.current) {
      seen.current = job.id
      jobs.current.push({ ...job, born: performance.now() })
      if (jobs.current.length > 6) jobs.current.shift()
    }
  }, [events, fills])

  useEffect(() => {
    if (shock === 'none' || shock === shockSeen.current) { shockSeen.current = shock; return }
    shockSeen.current = shock
    const symbol = shock === 'rug' ? 'PONS/ETH' : shock === 'spread' ? 'EUR/USD' : 'BTC/USD'
    jobs.current.push({
      id: `shock-${shock}-${performance.now()}`,
      symbol, label: coinLabel(symbol), blocked: true, regime: 'HIGH_VOL_SHOCK',
      side: '', pnl: 0, fill: 'BLOCKED', born: performance.now(),
    })
  }, [shock])

  useEffect(() => {
    const el = canvas.current
    if (!el) return
    const ctx = el.getContext('2d')
    if (!ctx) return
    let raf = 0
    let last = performance.now()
    let clock = 0
    const reduce = window.matchMedia('(prefers-reduced-motion: reduce)').matches

    const draw = (now: number) => {
      const dt = Math.min(0.05, (now - last) / 1000)
      last = now
      if (!pausedRef.current) clock += dt * speedRef.current
      const dpr = Math.min(2, window.devicePixelRatio || 1)
      const w = el.clientWidth, h = el.clientHeight
      if (el.width !== Math.floor(w * dpr) || el.height !== Math.floor(h * dpr)) {
        el.width = Math.floor(w * dpr); el.height = Math.floor(h * dpr)
      }
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0)
      paint(ctx, w, h, clock, jobs.current, now, speedRef.current, pausedRef.current || reduce, highlightRef.current, selectedRef.current, statusRef.current)
      raf = requestAnimationFrame(draw)
    }
    raf = requestAnimationFrame(draw)
    return () => cancelAnimationFrame(raf)
  }, [])

  return (
    <div className="floor-wrap">
      <canvas
        ref={canvas}
        className="floor-canvas"
        role="img"
        aria-label="Live 7-agent trading floor"
        onClick={e => {
          const box = e.currentTarget.getBoundingClientRect()
          const role = hitAgent(e.clientX - box.left, e.clientY - box.top, box.width, box.height)
          if (role) { onSelect(role); setTip(`${FLOOR_NAMES[role]} · ${counts[role].pass} pass · ${counts[role].block} block`) }
        }}
      />
      <p className="floor-hud num">{tip || `${highlight} on the floor · click an agent to inspect handoffs`}</p>
    </div>
  )
}

function paint(
  ctx: CanvasRenderingContext2D, w: number, h: number, clock: number, jobs: LiveJob[], now: number, speed: number,
  still: boolean, highlight: string, selected: Role | null, status: Map<string, CoordinationEvent>,
) {
  ctx.fillStyle = '#14120f'
  ctx.fillRect(0, 0, w, h)
  ctx.strokeStyle = '#2a261f'
  ctx.lineWidth = 1
  for (let x = 0; x < w; x += 28) { ctx.beginPath(); ctx.moveTo(x, 0); ctx.lineTo(x, h); ctx.stroke() }
  for (let y = 0; y < h; y += 28) { ctx.beginPath(); ctx.moveTo(0, y); ctx.lineTo(w, y); ctx.stroke() }

  const y = h * 0.58
  ctx.strokeStyle = '#3a3428'
  ctx.lineWidth = 3
  ctx.beginPath()
  ctx.moveTo(stationX(0, w), y)
  ctx.lineTo(stationX(6, w), y)
  ctx.stroke()
  ctx.strokeStyle = TEAL
  ctx.globalAlpha = 0.35
  ctx.beginPath()
  ctx.moveTo(stationX(5, w), y + 36)
  ctx.quadraticCurveTo(w * 0.5, h - 18, stationX(6, w), y + 36)
  ctx.stroke()
  ctx.globalAlpha = 1

  chute(ctx, 16, y - 8, 'FEED', TEAL)
  chute(ctx, w - 78, y + 28, 'BLOCKED', CORAL)
  slot(ctx, stationX(5, w) + 34, y - 46)

  for (let i = 0; i < FLOOR_ROLES.length; i++) {
    const role = FLOOR_ROLES[i]
    const x = stationX(i, w)
    const bob = still ? 0 : Math.sin(clock * 2.2 + i) * 3
    const ev = status.get(role)
    const active = !!ev
    drawBot(ctx, x, y + bob, role, active, selected === role, clock, i)
    bubble(ctx, x, y - 46 + bob, ev?.status ?? 'idle', ev?.symbol === highlight)
  }

  for (const job of jobs) {
    const elapsed = ((now - job.born) / 1000) * speed
    const step = phaseAt(elapsed, job.blocked)
    if (step.phase === 'done') continue
    const pos = coinPos(step.phase, elapsed, job.blocked, w, h, y)
    drawCoin(ctx, pos.x, pos.y, job, step.phase, clock)
    if (step.phase === 'scan') laser(ctx, stationX(1, w), y - 18, pos.x, pos.y, clock)
    if (step.phase === 'ticket') waves(ctx, stationX(3, w), y - 28, clock)
    if (step.phase === 'fill') burst(ctx, stationX(5, w) + 34, y - 46, clock)
  }

  ctx.fillStyle = MUTED
  ctx.font = '10px ui-monospace, SFMono-Regular, Menlo, monospace'
  ctx.fillText('Desk1 · live handoff  ·  teal pass  ·  red quarantine', 10, 14)
}

function coinPos(phase: string, elapsed: number, blocked: boolean, w: number, h: number, y: number) {
  const at = (i: number) => stationX(i, w)
  const lerp = (a: number, b: number, t: number) => a + (b - a) * Math.max(0, Math.min(1, t))
  if (phase === 'pick') return { x: lerp(18, at(0), elapsed / 0.7), y: y - 22 }
  if (phase === 'to-guard') return { x: lerp(at(0), at(1), (elapsed - 0.7) / 0.8), y: y - 22 }
  if (phase === 'scan') return { x: at(1), y: y - 26 }
  if (phase === 'reject') return { x: lerp(at(1), w - 52, (elapsed - 2.4) / 0.9), y: lerp(y - 26, y + 40, (elapsed - 2.4) / 0.9) }
  if (phase === 'to-regime') return { x: lerp(at(1), at(2), (elapsed - 2.4) / 0.8), y: y - 22 }
  if (phase === 'tag') return { x: at(2), y: y - 26 }
  if (phase === 'to-strategy') return { x: lerp(at(2), at(3), (elapsed - 4.0) / 0.8), y: y - 22 }
  if (phase === 'ticket') return { x: at(3), y: y - 26 }
  if (phase === 'to-risk') return { x: lerp(at(3), at(4), (elapsed - 5.6) / 0.8), y: y - 22 }
  if (phase === 'shield') return { x: at(4), y: y - 26 }
  if (phase === 'to-exec') return { x: lerp(at(4), at(5), (elapsed - 7.2) / 0.8), y: y - 22 }
  if (phase === 'fill') return { x: at(5) + 34, y: y - 46 }
  if (phase === 'pnl') {
    const t = (elapsed - 8.9) / 1.3
    return { x: lerp(at(5), at(6), t), y: y + 36 + Math.sin(t * Math.PI) * 28 }
  }
  return { x: at(blocked ? 1 : 6), y }
}

function drawBot(ctx: CanvasRenderingContext2D, x: number, y: number, role: Role, active: boolean, on: boolean, clock: number, i: number) {
  ctx.save()
  ctx.translate(x, y)
  if (active || on) {
    ctx.strokeStyle = on ? AMBER : TEAL
    ctx.lineWidth = 2
    ctx.beginPath(); ctx.arc(0, 0, 22, 0, Math.PI * 2); ctx.stroke()
  }
  ctx.fillStyle = '#221e18'
  ctx.fillRect(-16, -8, 32, 22)
  ctx.fillStyle = role === 'guard' ? CORAL : role === 'execution' ? TEAL : AMBER
  ctx.beginPath(); ctx.arc(0, -16, 9, 0, Math.PI * 2); ctx.fill()
  ctx.fillStyle = INK
  ctx.fillRect(-5, -18, 3, 3); ctx.fillRect(2, -18, 3, 3)
  ctx.strokeStyle = TEAL
  ctx.lineWidth = 1.5
  const arm = Math.sin(clock * 3 + i) * 4
  ctx.beginPath(); ctx.moveTo(-16, 2); ctx.lineTo(-24, 8 + arm); ctx.moveTo(16, 2); ctx.lineTo(24, 8 - arm); ctx.stroke()
  ctx.fillStyle = MUTED
  ctx.font = '9px ui-monospace, SFMono-Regular, Menlo, monospace'
  ctx.textAlign = 'center'
  ctx.fillText(FLOOR_NAMES[role], 0, 28)
  ctx.restore()
}

function bubble(ctx: CanvasRenderingContext2D, x: number, y: number, status: string, hot: boolean) {
  ctx.fillStyle = hot ? '#2a2418' : '#1c1914'
  ctx.strokeStyle = status === 'blocked' ? CORAL : status === 'approved' ? TEAL : '#3a3428'
  ctx.lineWidth = 1
  const label = status.toUpperCase()
  ctx.font = '9px ui-monospace, SFMono-Regular, Menlo, monospace'
  const tw = ctx.measureText(label).width + 10
  ctx.beginPath()
  ctx.roundRect(x - tw / 2, y - 10, tw, 14, 2)
  ctx.fill(); ctx.stroke()
  ctx.fillStyle = status === 'blocked' ? CORAL : TEAL
  ctx.textAlign = 'center'
  ctx.fillText(label, x, y)
}

function drawCoin(ctx: CanvasRenderingContext2D, x: number, y: number, job: FloorJob, phase: string, clock: number) {
  const blocked = job.blocked && (phase === 'reject' || phase === 'scan')
  ctx.save()
  ctx.translate(x, y)
  ctx.shadowColor = blocked ? CORAL : TEAL
  ctx.shadowBlur = 12
  ctx.fillStyle = blocked ? '#3a1515' : '#16352c'
  ctx.beginPath(); ctx.arc(0, 0, 11, 0, Math.PI * 2); ctx.fill()
  ctx.strokeStyle = blocked ? CORAL : TEAL
  ctx.lineWidth = 2
  ctx.beginPath(); ctx.arc(0, 0, 13 + Math.sin(clock * 6) * 0.6, 0, Math.PI * 2); ctx.stroke()
  ctx.shadowBlur = 0
  ctx.fillStyle = INK
  ctx.font = '8px ui-monospace, SFMono-Regular, Menlo, monospace'
  ctx.textAlign = 'center'
  ctx.fillText(job.label, 0, 3)
  if (phase === 'tag' && job.regime) {
    ctx.fillStyle = job.regime.includes('TREND') ? TEAL : job.regime.includes('SHOCK') ? CORAL : AMBER
    ctx.fillText(job.regime.replace('HIGH_VOL_', '').slice(0, 5), 0, -16)
  }
  if (phase === 'ticket' && job.side) {
    ctx.fillStyle = job.side === 'buy' ? TEAL : CORAL
    ctx.fillText(job.side.toUpperCase(), 0, -16)
  }
  if (phase === 'shield') { ctx.fillStyle = AMBER; ctx.fillText('2–5%', 0, -16) }
  if (phase === 'fill' && job.fill) { ctx.fillStyle = TEAL; ctx.fillText(job.fill, 0, -16) }
  ctx.restore()
}

function laser(ctx: CanvasRenderingContext2D, x: number, y: number, cx: number, cy: number, clock: number) {
  ctx.strokeStyle = Math.sin(clock * 10) > 0 ? TEAL : AMBER
  ctx.globalAlpha = 0.8
  ctx.beginPath(); ctx.moveTo(x, y); ctx.lineTo(cx, cy); ctx.stroke()
  ctx.globalAlpha = 1
}

function waves(ctx: CanvasRenderingContext2D, x: number, y: number, clock: number) {
  ctx.strokeStyle = AMBER
  ctx.globalAlpha = 0.7
  for (let i = 0; i < 3; i++) {
    ctx.beginPath()
    ctx.arc(x, y, 10 + i * 6 + (clock * 20) % 6, 0, Math.PI * 2)
    ctx.stroke()
  }
  ctx.globalAlpha = 1
}

function burst(ctx: CanvasRenderingContext2D, x: number, y: number, clock: number) {
  ctx.strokeStyle = TEAL
  ctx.beginPath(); ctx.arc(x, y, 8 + (clock * 30) % 16, 0, Math.PI * 2); ctx.stroke()
}

function chute(ctx: CanvasRenderingContext2D, x: number, y: number, label: string, color: string) {
  ctx.strokeStyle = color
  ctx.strokeRect(x, y, 52, 18)
  ctx.fillStyle = color
  ctx.font = '8px ui-monospace, SFMono-Regular, Menlo, monospace'
  ctx.textAlign = 'left'
  ctx.fillText(label, x + 4, y + 12)
}

function slot(ctx: CanvasRenderingContext2D, x: number, y: number) {
  ctx.strokeStyle = TEAL
  ctx.strokeRect(x - 28, y - 10, 56, 20)
  ctx.fillStyle = TEAL
  ctx.font = '8px ui-monospace, SFMono-Regular, Menlo, monospace'
  ctx.textAlign = 'center'
  ctx.fillText('VAULT', x, y + 3)
}
