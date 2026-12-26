/** Execution Router: one fill path for paper. Live Robinhood Chain stays behind the proof gate. */
import { ADAPTERS } from './adapters'
import type { Fill, Quote } from './types'

export function route(q: Quote, notional: number, side: 'buy' | 'sell', latencyMs = 180): Fill {
  if (!(notional > 0) || !(q.price > 0)) return { ok: false, price: 0, qty: 0, fee: 0, slipBps: 0, latencyMs, why: 'nothing to fill' }
  const ad = ADAPTERS[q.market]
  const slip = ad.slipBps(q, notional)
  const feeBps = ad.feeBps(q)
  const px = side === 'buy' ? q.ask * (1 + slip / 10_000) : q.bid * (1 - slip / 10_000)
  const fee = notional * (feeBps / 10_000)
  const qty = (notional - fee) / px
  if (!(qty > 0)) return { ok: false, price: px, qty: 0, fee, slipBps: slip, latencyMs, why: 'fees ate the order' }
  return { ok: true, price: px, qty, fee, slipBps: slip, latencyMs, why: `${side} filled after ${latencyMs} ms, ${feeBps.toFixed(0)} bp fee, ${slip.toFixed(1)} bp slip` }
}
