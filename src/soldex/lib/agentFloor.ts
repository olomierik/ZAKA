/** Layout and labels for the 7-agent trading floor. Drawing lives in AgentFloor.tsx. */
import type { CoordinationEvent, DeskFill, Role } from '../../core/types'

export const FLOOR_ROLES: Role[] = ['ingest', 'guard', 'regime', 'strategy', 'risk', 'execution', 'allocator']

export const FLOOR_NAMES: Record<Role, string> = {
  ingest: 'Ingest',
  guard: 'Safety Guard',
  regime: 'Regime',
  strategy: 'Strategy',
  risk: 'Risk',
  execution: 'Execution',
  allocator: 'Allocator',
}

export type FloorJob = {
  id: string
  symbol: string
  label: string
  blocked: boolean
  regime: string
  side: 'buy' | 'sell' | ''
  pnl: number
  fill: string
}

export function coinLabel(symbol: string) {
  const head = symbol.split('/')[0] ?? symbol
  if (head === 'XAU' || symbol.includes('XAU')) return 'XAU'
  return head.slice(0, 4).toUpperCase()
}

export function stationX(i: number, width: number) {
  const pad = Math.max(36, width * 0.06)
  return pad + (i * (width - pad * 2)) / 6
}

export function hitAgent(x: number, y: number, width: number, height: number): Role | null {
  const floorY = height * 0.58
  for (let i = 0; i < FLOOR_ROLES.length; i++) {
    const sx = stationX(i, width)
    if (Math.hypot(x - sx, y - floorY) < 28) return FLOOR_ROLES[i]
  }
  return null
}

export function jobFromTrace(events: CoordinationEvent[], fills: DeskFill[], symbol?: string): FloorJob | null {
  const last = [...events].reverse().find(e => e.role === 'ingest' && (!symbol || e.symbol === symbol))
    ?? [...events].reverse().find(e => !symbol || e.symbol === symbol)
  if (!last) return null
  const mine = events.filter(e => e.symbol === last.symbol && Math.abs(e.at - last.at) < 120_000)
  const blocked = mine.some(e => e.role === 'guard' && e.status === 'blocked')
  const regime = String(mine.find(e => e.role === 'regime')?.action ?? '')
  const mineFills = fills.filter(f => f.symbol === last.symbol)
  const fill = mineFills[mineFills.length - 1]
  return {
    id: `${last.symbol}-${last.at}`,
    symbol: last.symbol,
    label: coinLabel(last.symbol),
    blocked,
    regime,
    side: fill?.side ?? '',
    pnl: fill?.pnl ?? 0,
    fill: fill ? (fill.action === 'open' ? `OPEN ${fill.side === 'buy' ? 'LONG' : 'SHORT'}` : `FILLED ${fill.pnl >= 0 ? '+' : ''}$${fill.pnl.toFixed(0)}`) : '',
  }
}

export function phaseAt(elapsed: number, blocked: boolean) {
  const t = elapsed
  if (t < 0.7) return { phase: 'pick', agent: 0 }
  if (t < 1.5) return { phase: 'to-guard', agent: 0 }
  if (t < 2.4) return { phase: 'scan', agent: 1 }
  if (blocked) return t < 3.3 ? { phase: 'reject', agent: 1 } : { phase: 'done', agent: 1 }
  if (t < 3.2) return { phase: 'to-regime', agent: 1 }
  if (t < 4.0) return { phase: 'tag', agent: 2 }
  if (t < 4.8) return { phase: 'to-strategy', agent: 2 }
  if (t < 5.6) return { phase: 'ticket', agent: 3 }
  if (t < 6.4) return { phase: 'to-risk', agent: 3 }
  if (t < 7.2) return { phase: 'shield', agent: 4 }
  if (t < 8.0) return { phase: 'to-exec', agent: 4 }
  if (t < 8.9) return { phase: 'fill', agent: 5 }
  if (t < 10.2) return { phase: 'pnl', agent: 6 }
  return { phase: 'done', agent: 6 }
}
