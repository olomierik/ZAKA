/** Regime Detector: local statistics only. */
import { autocorr, efficiency, returns, stdev } from './math'
import { thinMarket, type Quote, type Regime } from './types'

export function detect(q: Quote): { regime: Regime; why: string; metrics: Record<string, number> } {
  const closes = q.bars.map(b => b.c)
  const rets = returns(closes)
  const vol = stdev(rets) * 100
  const er = efficiency(closes.slice(-30))
  const ac = autocorr(rets.slice(-30))
  const metrics = { vol: round(vol), efficiency: round(er), autocorr: round(ac), liquidity: q.liquidity }
  if (q.liquidity < (thinMarket(q.market) ? 15_000 : q.market === 'stock' ? 80_000 : 200_000) || ((q.market === 'forex' || q.market === 'stock') && q.session === 'closed')) {
    return { regime: 'ILLIQUID', why: 'Depth or the session cannot absorb a trade.', metrics }
  }
  if (vol > (thinMarket(q.market) ? 8 : q.market === 'stock' ? 2.4 : 1.8)) return { regime: 'HIGH_VOL_SHOCK', why: `Realized volatility ${vol.toFixed(2)}% is a shock.`, metrics }
  if (er >= 0.35 && ac > -0.05) return { regime: 'TRENDING', why: `Efficiency ${er.toFixed(2)} with autocorrelation ${ac.toFixed(2)}.`, metrics }
  return { regime: 'RANGING', why: `Efficiency ${er.toFixed(2)}: price is rotating, not trending.`, metrics }
}

const round = (n: number) => Math.round(n * 1000) / 1000
