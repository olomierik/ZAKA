// How many people have visited, and how much SOL they've claimed. Open to everyone.
import { useQuery } from 'convex/react'
import { ArrowRight } from 'lucide-react'
import { Link } from 'react-router-dom'
import { api } from '../../../convex/_generated/api'
import { age } from '../lib/format'
import { useNow, useTitle } from '../lib/hooks'
import { paid } from '../lib/sharer'

const count = (n: number) => n.toLocaleString('en-US')
const sol = (lamports: number) => `${(lamports / 1e9).toFixed(lamports >= 1e10 ? 2 : 4)} SOL`
const date = (day: string | number, year = false) => new Date(day).toLocaleDateString('en-GB', { day: 'numeric', month: 'long', timeZone: 'UTC', ...(year ? { year: 'numeric' } : {}) })
const plural = (n: number, one: string, many: string) => `${count(n)} ${n === 1 ? one : many}`

export function Analytics() {
  useTitle('Analytics | SOLSENSE')
  const r = useQuery(api.stats.report, {})
  const now = useNow()
  const today = r?.days.find(d => d.day === new Date(now).toISOString().slice(0, 10))

  return (
    <main className="stats">
      <header>
        <h1>Analytics</h1>
        <p>Who’s using SOLSENSE, and how much SOL they’ve claimed back.</p>
      </header>
      {r === undefined && <p className="note" role="status">Loading the numbers…</p>}
      {r === null && <p className="note">Nothing has been counted yet. Check back soon.</p>}
      {r && (
        <>
          <dl className="stats-main">
            <div><dt>People who visited</dt><dd>{count(r.visitors)}</dd><dd className="stats-sub">{count(today?.visitors ?? 0)} today</dd></div>
            <div><dt>Wallets that claimed SOL</dt><dd>{count(r.wallets)}</dd><dd className="stats-sub">{plural(r.claims, 'claim', 'claims')}</dd></div>
            <div><dt>SOL claimed back</dt><dd>{sol(r.lamports)}</dd><dd className="stats-sub">after our fee</dd></div>
          </dl>

          <section>
            <h2>From visit to claim</h2>
            <ol className="stats-steps">
              <li><span>Visited SOLSENSE</span><b>{count(r.visitors)}</b></li>
              <li><span>Checked a wallet in SOL Finder</span><b>{count(r.checked)}</b></li>
              <li><span>Pressed Claim</span><b>{count(r.pressed)}</b></li>
              <li><span>Claimed SOL</span><b>{plural(r.wallets, 'wallet', 'wallets')}</b></li>
            </ol>
          </section>

          <section>
            <h2>Day by day</h2>
            <table>
              <thead><tr><th scope="col">Day</th><th scope="col">Visitors</th><th scope="col">Claims</th><th scope="col">SOL claimed</th></tr></thead>
              <tbody>{r.days.map(d => <tr key={d.day}><th scope="row">{date(d.day)}</th><td>{count(d.visitors)}</td><td>{count(d.claims)}</td><td>{sol(d.lamports)}</td></tr>)}</tbody>
            </table>
          </section>

          <section>
            <h2>Latest claims</h2>
            {r.latest.length ? (
              <ul className="stats-claims">
                {r.latest.map(c => <li key={c.signature}><b>{sol(c.lamports)}</b><span>from {plural(c.accounts, 'coin account', 'coin accounts')}</span><a className="link" href={`https://solscan.io/tx/${c.signature}`} target="_blank" rel="noopener noreferrer">{age(c.at, now)} ago</a></li>)}
              </ul>
            ) : <p className="note">No visitor has claimed yet. <Link className="link" to="/claim">Be the first <ArrowRight size={14} /></Link></p>}
          </section>

          <section className="stats-how">
            <h2>How we count</h2>
            <p><b>Visitors:</b> each browser counts once, by a random number, since {date(r.since, true)}. One person using two devices counts twice. Browsers that ask not to be tracked aren’t counted.</p>
            <p><b>Claims:</b> read from Solana{r.readAt ? `, last checked ${age(r.readAt, now)} ago` : ''}. {r.ownClaims > 0 && `Our own wallet has claimed ${sol(r.ownLamports)} in ${plural(r.ownClaims, 'claim', 'claims')}, which isn’t counted above.`}</p>
            {(r.sharedClaims ?? 0) > 0 && <p><b>Share links:</b> {plural(r.sharedClaims ?? 0, 'claim', 'claims')} came through someone’s link, which paid the people who shared them {paid(r.shared ?? 0)}.</p>}
            <p>Days start at midnight UTC.</p>
          </section>
        </>
      )}
    </main>
  )
}
