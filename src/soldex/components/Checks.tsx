// What the agents' public record has to pass before real money opens: src/core/proof.ts, in the same order, in plain words.
import { proofGate } from '../../core'
import type { DayDesk } from '../../core'

const CHECKS = ['300 finished trades', 'The average trade makes money after costs', 'Wins add up to at least 1.2 times the losses', 'Does better than buying at random', 'Never falls 20% from its best']
export function Checks({ desk }: { desk: DayDesk }) {
  const { checks } = proofGate(desk.book.closed.map(t => t.pnl), desk.luck.closed.map(t => t.pnl), desk.equity)
  return <ul className="checks">{checks.map((c, i) => <li key={c.what} className={c.ok ? 'ok' : ''}><b>{c.ok ? 'Passed' : 'Not yet'}</b> <span>{CHECKS[i]}{i === 0 && <small> {c.now} so far</small>}</span></li>)}</ul>
}
