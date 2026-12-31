// The SOLSENSE gold scalper: download it, give it a key, choose how it trades, and read what it did (convex/scalper.ts,
// mt5/SOLSENSE-gold-scalper.mq5). It runs in the visitor's own MT5 demo account and makes its own trades there.
import { useMutation, useQuery } from 'convex/react'
import type { FunctionReturnType } from 'convex/server'
import { useEffect, useState } from 'react'
import { api } from '../../../convex/_generated/api'
import { STRATEGIES, type Settings, type StrategyId } from '../../../convex/lib/scalper'
import { signIn, useAccount } from '../lib/account'
import { newLink } from '../lib/connect'
import { useCopy, useTitle } from '../lib/hooks'

const FILE = '/robot/SOLSENSE-gold-scalper.ex5', SOURCE = '/robot/SOLSENSE-gold-scalper.mq5', ADDRESS = 'https://arcsense.site'
type Mine = NonNullable<FunctionReturnType<typeof api.scalper.mine>>
type Trade = Mine['trades'][number]
const QUIET = 3 * 60_000
const when = (t: number) => new Date(t).toLocaleString([], { day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' })
const amount = (n: number, currency: string, sign = false) => `${sign && n > 0 ? '+' : ''}${n.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} ${currency}`
const Result = ({ n, currency }: { n: number; currency: string }) => <span className={n >= 0 ? 'up' : 'down'}>{amount(n, currency, true)}</span>
const name = (id: StrategyId) => STRATEGIES.find(s => s.id === id)!.name

export function Scalper() {
  useTitle('Gold scalper | SOLSENSE')
  const { signedIn, synced, restoring } = useAccount(), mine = useQuery(api.scalper.mine, {}), start = useMutation(api.scalper.start)
  const [key, setKey] = useState(''), [busy, setBusy] = useState(false), [problem, setProblem] = useState(''), [now, setNow] = useState(() => Date.now())
  const { copied, copy } = useCopy()
  useEffect(() => { const t = setInterval(() => setNow(Date.now()), 10_000); return () => clearInterval(t) }, [])
  if (mine === undefined || restoring || signedIn && !synced) return <main className="sim"><p className="note" role="status">Opening the scalper’s page…</p></main>

  const makeKey = async () => {
    if (!signedIn) { signIn(); return }
    setBusy(true); setProblem('')
    try { const { key, hash } = await newLink(), r = await start({ hash }); if (r.problem) setProblem(r.problem); else setKey(key) }
    catch { setProblem('That didn’t go through. Check your connection and try again.') }
    setBusy(false)
  }
  const seen = mine?.seen, quiet = !seen || now - seen > QUIET

  return (
    <main className="sim">
      <header className="desk-head">
        <h1>Gold scalper for your MT5 demo</h1>
        <p>A robot that trades gold by itself in your own MetaTrader 5. When a strategy sees its chance it opens up to four trades, each with its own take profit. Trade sizes grow and shrink with the account.</p>
      </header>
      <p className="problem"><b>Demo accounts only, and it can lose.</b> The strategies were chosen on gold prices from December 2025 to November 2026. Some of that result is luck of that year, so expect less than it showed.</p>

      {mine && <Now r={mine} quiet={quiet} />}

      <ol className="robot-steps">
        <li>
          <h2>Get your key</h2>
          <p>It links your robot to this page. It can’t be used to trade or to reach your account.</p>
          <div className="robot-key">
            {key ? <><code>{key}</code><div className="row"><button type="button" className="btn small" onClick={() => void copy(key)}>{copied ? 'Copied' : 'Copy key'}</button></div><p className="fine">Copy it now: we can’t show it again.</p></>
              : <div className="row"><button type="button" className="btn primary" disabled={busy} onClick={() => void makeKey()}>{busy ? 'One moment…' : !signedIn ? 'Sign in to start' : mine ? 'Make a new key' : 'Get my key'}</button></div>}
            {mine && !key && <p className="fine">Your key was made {when(mine.made)}. A new one stops the old one.</p>}
            {problem && <p className="problem" role="alert">{problem}</p>}
          </div>
        </li>
        <li><h2>Download the scalper</h2><p><a className="btn primary" href={FILE} download>Download the scalper (.ex5)</a></p><p className="fine">Want to see what it does? <a className="link" href={SOURCE} download>Read its code</a>.</p></li>
        <li><h2>Put it in MT5</h2><p>In MT5, choose <b>File</b>, then <b>Open Data Folder</b>. Open <b>MQL5</b>, then <b>Experts</b>, and move the file there. Back in MT5, right-click <b>Expert Advisors</b> in the Navigator and choose <b>Refresh</b>.</p></li>
        <li><h2>Let it call SOLSENSE</h2><p>Choose <b>Tools</b>, <b>Options</b>, <b>Expert Advisors</b>. Tick <b>Allow WebRequest for listed URL</b> and add <code>{ADDRESS}</code>.</p></li>
        <li><h2>Start it</h2><p>Turn <b>Algo Trading</b> on. Drag the scalper onto a <b>gold chart</b> (XAUUSD or GOLD), paste your key under <b>Inputs</b>, and press OK. Keep MT5 running.</p></li>
      </ol>

      <section className="broker-fits" aria-labelledby="small-h">
        <h2 id="small-h">Starting with $50</h2>
        <p>Open a <b>cent account</b> on demo, if your broker has one. There $50 shows as 5,000 cents and trades are a hundred times smaller, so the robot can risk a small, steady part of the money and let it compound.</p>
        <p className="fine">On a normal dollar account, gold’s smallest trade can risk $5 to $25 of a $50 account. In the test such an account lost more than half of its value at times, and in many months it ended lower.</p>
      </section>

      {mine && <Choose s={mine.settings} />}
      {mine && <Log trades={mine.trades} currency={mine.state?.currency ?? 'USD'} />}
    </main>
  )
}

function Now({ r, quiet }: { r: Mine; quiet: boolean }) {
  const s = r.state
  if (!s) return <p className="note" role="status">Waiting for your robot’s first call…</p>
  return (
    <>
      <p className={quiet || !s.demo ? 'problem' : 'note'} role="status">{quiet ? `Your robot last called ${when(r.seen!)}. MT5 may be closed, or the computer asleep.` : !s.demo ? 'This is a real account, so the scalper does nothing on it.' : s.note || 'Running.'}</p>
      <dl className="sim-stats">
        <div><dt>Worth now</dt><dd>{amount(s.equity, s.currency)}</dd></div>
        <div><dt>Today</dt><dd><Result n={s.today} currency={s.currency} /></dd></div>
        <div><dt>Open trades</dt><dd>{s.open}</dd></div>
        <div><dt>Account</dt><dd>{s.broker} {s.login}</dd></div>
      </dl>
    </>
  )
}

function Pick<T extends number>({ label, value, options, unit, onPick }: { label: string; value: number; options: T[]; unit: string; onPick: (n: T) => void }) {
  return <div className="row"><span>{label}</span><div className="seg" role="group" aria-label={label}>{options.map(o => <button type="button" key={o} aria-pressed={value === o} onClick={() => onPick(o)}>{o}{unit}</button>)}</div></div>
}

function Choose({ s }: { s: Settings }) {
  const change = useMutation(api.scalper.change), [problem, setProblem] = useState('')
  const set = (more: Partial<Settings>) => { setProblem(''); void change({ settings: { ...s, ...more } }).catch(() => setProblem('That didn’t save. Please try again.')) }
  return (
    <section className="sim-set" aria-labelledby="tune-h">
      <div className="sim-form">
        <h2 id="tune-h">How it trades</h2>
        <p className="fine">Changes reach your robot within half a minute.</p>
        <label className="tick"><input type="checkbox" checked={s.on} onChange={e => set({ on: e.target.checked })} /><span><b>Open new trades.</b> Off, open trades are still looked after.</span></label>
        <label className="tick"><input type="checkbox" checked={s.lock} onChange={e => set({ lock: e.target.checked })} /><span><b>Move the stop to lock in profit.</b> Once a trade is most of the way to its first target, its stop moves to the entry price, then follows in steps. In the test of the two main strategies, winners rose from about 5 in 10 to 6 in 10, with almost the same total.</span></label>
        <fieldset>
          <legend>Strategies</legend>
          {STRATEGIES.map(x => <label key={x.id} className="tick"><input type="checkbox" checked={s[x.id]} onChange={e => set({ [x.id]: e.target.checked })} /><span><b>{x.name}</b> ({x.when}, East Africa time). {x.what}</span></label>)}
          <p className="fine">The robot switches between the ticked ones by the clock and by what the chart is doing. Only one set of trades is open at a time.</p>
        </fieldset>
        <Pick label="Trades per signal, up to" value={s.trades} options={[1, 2, 3, 4]} unit="" onPick={trades => set({ trades })} />
        <Pick label="Risk per signal" value={s.risk} options={[0.5, 1, 2, 3, 5]} unit="%" onPick={risk => set({ risk })} />
        <Pick label="Most the smallest trade may risk" value={s.most} options={[5, 10, 15, 30]} unit="%" onPick={most => set({ most })} />
        <Pick label="Stop for the day after losing" value={s.dayLoss} options={[5, 10, 20, 50]} unit="%" onPick={dayLoss => set({ dayLoss })} />
        {problem && <p className="problem" role="alert">{problem}</p>}
      </div>
    </section>
  )
}

function Log({ trades, currency }: { trades: Trade[]; currency: string }) {
  const by = STRATEGIES.map(s => { const l = trades.filter(t => t.strategy === s.id); return { ...s, n: l.length, won: l.filter(t => t.pnl > 0).length, sum: l.reduce((a, t) => a + t.pnl, 0) } }).filter(s => s.n)
  return (
    <section className="broker-orders" aria-label="Trade log">
      <h2>Trade log</h2>
      {!trades.length ? <p className="note">No finished trades yet. The strategies wait for their moment, usually a few times a day.</p> : <>
        <div className="mission-table-wrap"><table className="mission-table">
          <thead><tr><th>Strategy</th><th>Trades</th><th>Won</th><th>Result</th></tr></thead>
          <tbody>{by.map(s => <tr key={s.id}><td>{s.name}</td><td>{s.n}</td><td>{Math.round(100 * s.won / s.n)}%</td><td><Result n={s.sum} currency={currency} /></td></tr>)}</tbody>
        </table></div>
        <div className="mission-table-wrap"><table className="mission-table">
          <thead><tr><th>Closed</th><th>Strategy</th><th>What</th><th>In</th><th>Out</th><th>Result</th></tr></thead>
          <tbody>{trades.map(t => <tr key={t.deal}><td>{when(t.at)}</td><td>{name(t.strategy)}</td><td>{t.side > 0 ? 'Bought' : 'Sold'} {t.lots} lots</td><td>{t.price.toFixed(2)}</td><td>{t.exit.toFixed(2)}</td><td><Result n={t.pnl} currency={currency} /></td></tr>)}</tbody>
        </table></div>
        <p className="fine">The latest {trades.length} finished trades.</p>
      </>}
    </section>
  )
}
