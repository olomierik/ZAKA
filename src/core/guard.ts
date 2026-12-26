/** Safety Guard: fail closed. Missing safety is a refusal. */
import type { Quote } from './types'

export function guard(q: Quote): string | null {
  if (!(q.price > 0)) return 'no price'
  if (q.market === 'meme') {
    if (q.liquidity < 10_000) return 'too little money in its pool'
    if (q.ageMin < 5) return 'its pool just opened'
    if (q.change5 < -35) return 'crashing'
    if (q.buys + q.sells >= 20 && q.sells > q.buys * 3) return 'sellers are rushing out'
    const s = q.safety
    if (!s) return 'safety not known'
    if (s.mint !== 'nobody') return s.mint === 'unknown' ? 'mint authority not known' : 'someone can still make more coins'
    if (s.freeze !== 'nobody') return s.freeze === 'unknown' ? 'freeze authority not known' : 'someone can still freeze coins'
    if (!(s.sellTried > 0)) return 'a sale was never tried'
    if (s.sellWorked * 2 <= s.sellTried) return 'holders could not sell'
    if (s.top1 == null) return 'holders not known'
    if (s.top1 > 30) return 'one wallet holds too much'
    if (s.creator == null) return 'creator holdings not known'
    if (s.creator > 20) return 'the creator still holds too much'
    if (s.lpHow == null || s.lpFixed == null) return 'pool lock not known'
    if (s.lpHow !== 'launchpad' && s.lpFixed < 80) return 'pool money is not locked'
    if (s.taxSell == null) return 'sell tax not known'
    if (s.taxSell > 15) return 'selling costs too much in tax'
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
