// Gold by the hour, on the terminal: what the agents see on each timeframe, where they'd buy or sell next, and the small
// pretend account that trades it (src/core/gold.ts, convex/gold.ts).
import type { FunctionReturnType } from 'convex/server'
import { Link } from 'react-router-dom'
import type { api } from '../../../convex/_generated/api'
import { PLAY_NAME, plans, scan, type Plan } from '../../core/gold'
import type { Bar } from '../../core/types'

export type GoldNow = FunctionReturnType<typeof api.gold.now>
const cash = (n: number) => (n < 0 ? '-' : '') + '$' + Math.abs(n).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })
const won = (n: number) => <b className={n < 0 ? 'down' : 'up'}>{n > 0 ? '+' : ''}{cash(n)}</b>
const time = (t: number) => new Date(t).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })
const when = (t: number) => new Date(t).toLocaleString([], { weekday: 'short', day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' })
/** What each rule is, and which candles it reads. */
const RULE = {
  open: { reads: '5-minute candles', what: 'Marks the highest and lowest price from 9:00 to 9:30 in New York, then follows gold out of that range.' },
  night: { reads: '5-minute and 1-hour candles', what: 'Marks the range while London sleeps, then follows gold out of it, but only the way the 1-hour chart is going.' },
  trend: { reads: '4-hour candles', what: 'Follows gold past its highest or lowest price of about three days, with a stop that trails behind.' },
}
const says = (p: Plan): string => {
  if (p.state === 'soon') return `Its range starts at ${time(p.from)}, your time.`
  if (p.state === 'forming') return `Marking its range until ${time(p.to)}, your time.`
  if (p.high === null || p.low === null) return 'Not enough prices to say.'
  if (p.state === 'over') return 'Done for today.'
  const buy = `Buys above ${cash(p.high)}`, sell = `Sells below ${cash(p.low)}`
  return p.play === 'trend' ? `${buy}. ${sell}. Looks every 4 hours.` : `${p.only > 0 ? buy : p.only < 0 ? sell : `${buy}. ${sell}`}, until ${time(p.until)}, your time.`
}

export function Gold({ now, five, hours, at, open }: { now: GoldNow | undefined; five?: Bar[]; hours?: Bar[]; at: number; open: boolean }) {
  const ways = five && hours ? scan(five, hours) : null, list = five && hours && open ? plans(five, hours, at) : null
  return (
    <section className="term-signals gold" aria-labelledby="gold-h">
      <div className="gold-top">
        <h2 id="gold-h">Gold by the hour</h2>
        <p>The agents read gold on four timeframes and trade three rules together, both ways, with a small pretend account.</p>
        {ways && <ul className="gold-ways" aria-label="Which way gold is going">{ways.map(w => <li key={w.name}><span>{w.name}</span><b className={w.way > 0 ? 'up' : w.way < 0 ? 'down' : ''}>{w.way > 0 ? 'Up' : w.way < 0 ? 'Down' : 'Unclear'}</b></li>)}</ul>}
      </div>
      <div className="term-rules">
        {(['open', 'night', 'trend'] as const).map(play => {
          const r = now?.rules.find(x => x.play === play), p = list?.find(x => x.play === play), held = now?.open.find(o => o.play === play)
          return (
            <article key={play}>
              <h3>{PLAY_NAME[play]}<span className={held ? 'up' : ''}>{held ? 'In a trade' : r && r.trust < 1 ? 'Quarter size' : 'Full size'}</span></h3>
              <p className="gold-now">{held ? `${held.side > 0 ? 'Bought' : 'Sold'} at ${cash(held.price)}. Stop at ${cash(held.stop)}${held.target ? `, target ${cash(held.target)}` : ''}.` : !open ? 'Gold is closed. It starts again when the market opens.' : p ? says(p) : 'Reading prices…'}</p>
              <p>{RULE[play].what} Reads {RULE[play].reads}.</p>
              {r && r.n > 0 && <p>Its last {r.n} trades {r.sum > 0 ? 'made money, so the Allocator backs it fully' : 'lost money, so the Allocator gives it a quarter of the usual size until it recovers'}.</p>}
            </article>
          )
        })}
      </div>
      {now && <Money now={now} />}
      <details>
        <summary>Does this make money?</summary>
        <p>Nobody can promise that. We tried nine gold strategies that traders share on X and GitHub, on five years of prices with the broker’s spread counted. Most lost, and these three lost least or made a little. On 2026, which they had never seen, $50 became about $60, and fell 18% at its worst. All of the gain came from January to March. From April to December it lost about $9.</p>
        <p>$50 only works on a cent account. On an ordinary account your broker’s smallest gold trade risks about $27, so one or two bad trades would end it. The agents refuse those trades.</p>
        <p>A trade risks about 1% of the account and may hold up to five times it in gold, which means borrowing from the broker.</p>
      </details>
    </section>
  )
}

function Money({ now }: { now: NonNullable<GoldNow> }) {
  const { n, won: wins } = now.count
  return (
    <div className="gold-money">
      <dl className="sim-stats">
        <div><dt>Started with</dt><dd>{cash(now.start)}</dd></div>
        <div><dt>Now</dt><dd>{cash(now.equity)}</dd></div>
        <div><dt>Trades won</dt><dd>{n ? `${wins} of ${n}` : 'None yet'}</dd></div>
      </dl>
      {now.done.length > 0
        ? <ul className="easy-list">{now.done.slice(0, 8).map(d => (
          <li key={`${d.play}${d.at}`}><div><b>{d.side > 0 ? 'Bought' : 'Sold'} at {cash(d.price)}, out at {cash(d.exit)}</b><span>{PLAY_NAME[d.play]}. {d.why === 'stop' ? 'Its stop was hit' : d.why === 'target' ? 'Reached its target' : 'Closed for the day'}.</span></div><div>{won(d.usd)}<span>{when(d.out)}</span></div></li>
        ))}</ul>
        : <p className="note">It began {when(now.since)} and hasn’t finished a trade yet. It expects one or two on most weekdays.</p>}
      <p className="fine">Pretend money, at prices ten minutes late, with a ${now.gap.toFixed(2)} spread taken off each ounce. To see it at your own broker’s prices, turn it on for your MT5 demo account on the <Link className="link" to="/brokers">MT5 robot</Link> page.</p>
    </div>
  )
}
