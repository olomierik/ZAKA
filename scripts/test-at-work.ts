// The home page's replay: only real days, nothing said that the engine didn't decide. Run: bun scripts/test-at-work.ts
import { WARMUP } from '../src/core'
import { frameOf, DAYS, play, SHOWS } from '../src/soldex/lib/atWork'
import type { Bar, CoordinationEvent } from '../src/core/types'

let bad = 0
const check = (ok: boolean, what: string) => { console.log(ok ? '  ok ' : 'FAIL ', what); if (!ok) bad++ }
const btc = SHOWS.find(s => s.symbol === 'BTC/USD')!, T = 1_798_000_000_000
const bars = (n: number, move = 1): Bar[] => Array.from({ length: n }, (_, i) => {
  const c = 50_000 + move * (Math.sin(i / 9) * 300 + i * 4 + Math.sin(i * 1.7) * 25), o = 50_000 + move * (Math.sin((i - 1) / 9) * 300 + (i - 1) * 4 + Math.sin((i - 1) * 1.7) * 25)
  return { t: T + i * 86_400_000, o, h: Math.max(o, c) + move * 5, l: Math.min(o, c) - move * 5, c, v: 10 }
})

check(play(btc, bars(DAYS + WARMUP - 1)) === null && play(btc, []) === null, 'one day short is refused, not filled in')
const given = bars(460), tape = play(btc, given)!
check(tape.bars.length === DAYS && tape.bars.every((b, i) => b === given[260 + i]), 'the chart is exactly the newest real days')
check(tape.frames.every(Boolean), 'the agents look at every one of them')
const bought = tape.frames.flatMap((f, i) => (f?.fills ?? []).map(x => ({ f: f!, i, x })))
check(bought.length > 0, 'the engine trades on it')
check(bought.every(({ i, x }) => x.at === tape.bars[i].t && x.price > tape.bars[i].l * 0.99 && x.price < tape.bars[i].h * 1.01), 'each buy and sale is on its own day, near that day’s price')
check(bought.every(({ f, x }) => f.reached === 6 && f.said[5].startsWith(x.side === 'buy' ? 'Bought at' : 'Sold at')), 'Execution says what was done')
check(tape.frames.every(f => !f || f.fills.length > 0 || f.said[5] === 'Waiting'), 'and nothing when nothing was')
const e = (role: string, status: string, reason = '', action = ''): CoordinationEvent => ({ id: '1', at: T, market: 'major', symbol: 'BTC/USD', role: role as never, action, status: status as never, metrics: {}, reason, handoff: 'done' })
const no = frameOf(btc, given[0], [e('guard', 'blocked', 'Pool money is not locked.')], [])
check(no.stopped && no.reached === 1 && no.said[1] === 'Pool money is not locked.' && no.said[3] === 'Not asked', 'a refusal stops at the guard')
const veto = frameOf(btc, given[0], [e('guard', 'approved'), e('strategy', 'approved', '', 'breakout'), e('risk', 'blocked', 'Already holding it.')], [])
check(veto.stopped && veto.reached === 4 && veto.said[4] === 'No. Already holding it.', 'a veto stops at Risk')
console.log(bad ? bad + ' failed' : 'All passed')
process.exit(bad ? 1 : 0)
