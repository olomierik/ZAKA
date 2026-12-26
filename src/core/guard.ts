/** Safety Guard: fail closed. Missing safety is a refusal. */
import type { Quote } from './types'

export function guard(q: Quote): string | null {
  if (!(q.price > 0)) return 'no price'
  if (q.market === 'launchpad') {
    if (q.liquidity < 10_000) return 'too little money in its pool'
    if (q.ageMin < 5) return 'its pool just opened'
    if (q.spreadBps > 90) return 'spread too wide'
    if (q.change5 < -35) return 'anti-rug drain: the price crashed'
    if (q.buys + q.sells >= 20 && q.sells > q.buys * 3) return 'sellers are rushing out'
    const s = q.safety
    if (!s) return 'safety not known'
    if (s.taxSell == null) return 'hook or creator tax not known'
    if (s.taxSell > 15) return 'selling costs too much in tax'
    if (s.creator != null && s.creator > 20) return 'the creator still holds too much'
    if (s.lpHow === 'open' && (s.lpFixed ?? 0) < 50) return 'pool money can be pulled'
    if (s.sellTried > 0 && s.sellWorked * 2 <= s.sellTried) return 'holders could not sell'
    return null
  }
  if (q.market === 'stock') {
    if (q.spreadBps > 40) return 'spread spike'
    if (q.liquidity < 100_000) return 'too little depth'
    if (q.session === 'closed') return 'stock session is closed'
    const closes = q.bars.map(b => b.c)
    if (closes.length > 5) {
      const last = Math.abs(closes[closes.length - 1] / closes[closes.length - 2] - 1)
      if (last > 0.06) return 'volatility shock'
    }
    return null
  }
  if (q.spreadBps > (q.market === 'forex' ? 25 : 40)) return 'spread spike'
  if (q.market === 'forex' && q.session === 'closed') return 'illiquid session'
  if (q.liquidity < 100_000) return 'too little depth'
  const closes = q.bars.map(b => b.c)
  if (closes.length > 5) {
    const last = Math.abs(closes[closes.length - 1] / closes[closes.length - 2] - 1)
    if (last > 0.04) return 'volatility shock'
  }
  return null
}
