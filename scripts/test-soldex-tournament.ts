// The weekly tournament's rules, offline: when it runs, who gets a place, and what the page says about time.
//   bun scripts/test-soldex-tournament.ts
import { endOf, nth, PLACE, standings, type Row } from '../convex/lib/tournament'
import { days, signed, timeLeft } from '../src/soldex/lib/tournament'

let fails = 0
const check = (ok: boolean, msg: string) => { if (!ok) fails++; console.log(ok ? '  ✓' : '  ✗', msg) }
const DAY = 86_400_000, iso = (n: number) => new Date(n).toISOString()

console.log('when it runs')
check(iso(endOf(Date.UTC(2026, 11, 28))) === '2027-01-04T00:00:00.000Z', 'one that starts on Monday ends as the next Monday begins, over New Year too')
check(iso(endOf(Date.UTC(2026, 11, 25, 15))) === '2027-01-04T00:00:00.000Z' && iso(endOf(Date.UTC(2026, 11, 23, 9))) === '2026-12-28T00:00:00.000Z', 'one that starts late in a week runs through the next, an early one doesn’t')
{
  let ok = true
  for (let i = 0; i < 5000; i++) { const now = Date.UTC(2026, 0, 1) + Math.floor(Math.random() * 900 * DAY), to = endOf(now); if (new Date(to).getUTCDay() !== 1 || to % DAY || to - now < 4 * DAY || to - now > 11 * DAY) ok = false }
  check(ok, 'always to a Monday at midnight UTC, 4 to 11 days away')
}
check(days(Date.UTC(2026, 11, 28), Date.UTC(2027, 0, 4)) === '28 Dec to 3 Jan', 'its last day is the Sunday')

console.log('places')
{
  const row = (name: string, percent: number, trades = PLACE, more: Partial<Row> = {}): Row => ({ agent: name, name, face: 1, strategy: 'trend', percent, trades, won: 1, running: true, ...more })
  const got = standings([row('low', -3), row('few', 90, PLACE - 1), row('ours', 50, 40, { house: true }), row('luck', 2, 0, { house: true, strategy: 'random' }), row('top', 9), row('left', 30, 9, { gone: true }), row('even', 9, PLACE + 3)])
  check(got.filter(r => r.place).map(r => `${r.place}${r.name}`).join() === '1even,2top,3low', 'best first, and a tie goes to the one that traded more')
  check(!got.some(r => r.place && (r.house || r.gone || r.trades < PLACE)), 'no place for SOLSENSE’s own, deleted agents, or ones with too few trades')
  check(got.map(r => r.name).join() === 'few,ours,left,even,top,luck,low', 'the list itself is in order of result, so luck’s line falls where it belongs')
  check(standings(got).filter(r => r.place).length === 3 && standings([]).length === 0, 'counting again changes nothing')
}
check(standings([{ agent: 'l', name: 'a', face: 1, strategy: 'random', percent: 0, trades: 9, won: 1, running: true, house: true }, { agent: 'x', name: 'b', face: 1, strategy: 'trend', percent: 0, trades: 0, won: 0, running: true }])[1].agent === 'l', 'an agent level with luck isn’t put under it')
check([1, 2, 3, 4, 11, 12, 13, 21, 22, 101, 111].map(nth).join() === '1st,2nd,3rd,4th,11th,12th,13th,21st,22nd,101st,111th', 'places are said right')
check(timeLeft(2 * DAY + 3_600_000 * 5) === '2d 5h' && timeLeft(90 * 60_000) === '1h 30m' && timeLeft(30_000) === '1m' && timeLeft(-5) === '0m' && signed(-2.04) === '−2.0%' && signed(0) === '0.0%', 'time left and results read right')

console.log(fails ? `\n${fails} failed` : '\nAll passed')
process.exit(fails ? 1 : 0)
