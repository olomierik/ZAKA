// Agent floor layout, labels, and handoff phases.
//   bun scripts/test-agent-floor.ts
import { coinLabel, hitAgent, jobFromTrace, phaseAt, stationX } from '../src/soldex/lib/agentFloor'
import type { CoordinationEvent, DeskFill } from '../src/core/types'

let fails = 0
const check = (ok: boolean, msg: string) => { if (!ok) fails++; console.log(ok ? '  ✓' : '  ✗', msg) }

check(coinLabel('EUR/USD') === 'EUR', 'EUR pair labels as EUR')
check(coinLabel('BTC/USD') === 'BTC', 'BTC pair labels as BTC')
check(coinLabel('XAU/USD') === 'XAU', 'gold labels as XAU')
check(coinLabel('PONS/ETH') === 'PONS', 'launchpad labels as PONS')
check(coinLabel('NVDA') === 'NVDA', 'stock coins keep their ticker')
check(stationX(0, 700) < stationX(6, 700), 'stations run left to right')
check(hitAgent(stationX(1, 700), 280 * 0.58, 700, 280) === 'guard', 'clicking the second station hits Safety Guard')
check(phaseAt(0.2, false).phase === 'pick', 'a new coin starts at Ingest')
check(phaseAt(2.0, false).phase === 'scan', 'Guard scans before handing on')
check(phaseAt(2.6, true).phase === 'reject', 'a failed check tosses the coin to quarantine')
check(phaseAt(8.2, false).phase === 'fill', 'Execution fills a safe coin')
check(phaseAt(9.4, false).phase === 'pnl', 'a fill sends a PnL orb back to Allocator')

const events: CoordinationEvent[] = [
  { id: '1', at: 1, market: 'forex', symbol: 'EUR/USD', role: 'ingest', action: 'quote', status: 'approved', metrics: {}, reason: 'ok', handoff: 'guard' },
  { id: '2', at: 1, market: 'forex', symbol: 'EUR/USD', role: 'guard', action: 'scan', status: 'blocked', metrics: {}, reason: 'spread spike', handoff: 'done' },
]
const fills: DeskFill[] = []
const job = jobFromTrace(events, fills)
check(!!job?.blocked && job.label === 'EUR', 'a blocked Guard event marks the coin blocked')

if (fails) { console.log(`\n${fails} failed`); process.exit(1) }
console.log('\nagent floor ok')
