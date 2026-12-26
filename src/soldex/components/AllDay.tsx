// All-day practice: pretend money in the app, following the agents' practice trades as they make them (convex/practice.ts).
import { useMutation, useQuery } from 'convex/react'
import { useEffect, useMemo, useState, type FormEvent } from 'react'
import { api } from '../../../convex/_generated/api'
import { practiceOf, type PracticeGroup } from '../../core/follow'
import { signIn, useAccount } from '../lib/account'
import { fmtPx } from './PaperBook'

const GROUPS: { id: PracticeGroup; name: string; what: string }[] = [
  { id: 'coin', name: 'Crypto', what: 'Bitcoin and Ether every 15 minutes, ten more coins once a day' },
  { id: 'index', name: 'Stock indexes', what: 'US, Europe, Japan, Australia and Hong Kong' },
  { id: 'oil', name: 'Oil', what: 'US and UK' },
  { id: 'silver', name: 'Silver', what: '' },
  { id: 'currency', name: 'Currencies', what: 'Thirteen pairs, like AUD/USD and EUR/JPY' },
]
const NAME = Object.fromEntries(GROUPS.map(g => [g.id, g.name])) as Record<PracticeGroup, string>
const AMOUNTS = [100, 1_000, 10_000]
const dollars = (n: number) => '$' + n.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })
const signed = (n: number) => `${n < 0 ? '-' : '+'}$${Math.abs(n).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`
const when = (t: number) => new Date(t).toLocaleString([], { day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' })
const list = (l: string[]) => (l.length > 1 ? `${l.slice(0, -1).join(', ')} and ${l[l.length - 1]}` : l[0] ?? '')

export type AllDayData = NonNullable<ReturnType<typeof useQuery<typeof api.practice.mine>>>

export function AllDay({ mine }: { mine: AllDayData | undefined }) {
  const { signedIn, synced } = useAccount(), begin = useMutation(api.practice.begin)
  const [again, setAgain] = useState(false), [wanted, setWanted] = useState(false), [busy, setBusy] = useState(false), [problem, setProblem] = useState('')
  const [plan, setPlan] = useState<{ start: number; groups: PracticeGroup[] }>({ start: 10_000, groups: GROUPS.map(g => g.id) })
  const start = async () => {
    setProblem('')
    if (!signedIn) { setWanted(true); signIn(); return }
    if (!synced) { setWanted(true); return }
    setWanted(false); setBusy(true)
    try { const r = await begin(plan); if (r.problem) setProblem(r.problem); else { setAgain(false); window.scrollTo({ top: 0 }) } } catch { setProblem('That didn’t go through. Check your connection and try again.') }
    setBusy(false)
  }
  // Pressed Start before signing in: it starts by itself once they have, unless they have one already.
  useEffect(() => { if (wanted && synced && mine) { if (mine.account) setWanted(false); else void start() } }, [wanted, synced, mine])
  if (synced && !mine) return <p className="note" role="status">Opening your practice account…</p>
  if (mine?.account && !again) return <AllDayRunning mine={mine} onAgain={() => { setPlan({ start: mine.account!.start, groups: mine.account!.groups }); setAgain(true) }} />
  return <AllDayStart plan={plan} onChange={setPlan} onStart={() => void start()} busy={busy || wanted && signedIn} problem={problem} signedIn={signedIn} again={again} onBack={() => setAgain(false)} />
}

export function AllDayStart({ plan, onChange, onStart, busy, problem, signedIn, again, onBack }: {
  plan: { start: number; groups: PracticeGroup[] }; onChange: (p: { start: number; groups: PracticeGroup[] }) => void; onStart: () => void; busy: boolean; problem: string; signedIn: boolean; again: boolean; onBack: () => void
}) {
  const flip = (id: PracticeGroup) => onChange({ ...plan, groups: plan.groups.includes(id) ? plan.groups.filter(g => g !== id) : [...plan.groups, id] })
  return (
    <div className="sim-set">
      <form className="sim-form" onSubmit={(e: FormEvent) => { e.preventDefault(); onStart() }}>
        <fieldset>
          <legend>Pretend money</legend>
          <div className="seg" role="group" aria-label="Amount">{AMOUNTS.map(a => <button type="button" key={a} aria-pressed={plan.start === a} onClick={() => onChange({ ...plan, start: a })}>${a.toLocaleString('en-US')}</button>)}</div>
          <label>Or another amount<input type="number" inputMode="decimal" min={100} max={100_000} step="any" value={plan.start || ''} onChange={e => onChange({ ...plan, start: Number(e.target.value) })} /></label>
        </fieldset>
        <fieldset>
          <legend>Markets</legend>
          {GROUPS.map(g => <label key={g.id} className="tick"><input type="checkbox" checked={plan.groups.includes(g.id)} onChange={() => flip(g.id)} /><span><b>{g.name}</b>{g.what && `: ${g.what}`}</span></label>)}
        </fieldset>
        {problem && <p className="problem" role="alert">{problem}</p>}
        <div className="row">
          <button className="btn primary" disabled={busy || !plan.groups.length || !(plan.start >= 100 && plan.start <= 100_000)}>{busy ? 'Starting…' : again ? 'Start over' : 'Start trading'}</button>
          {again && <button type="button" className="btn" onClick={onBack}>Keep the one I have</button>}
        </div>
        {!signedIn && <p className="fine">Free. You sign in with an email, and we make you a wallet you own. Nothing is taken from it.</p>}
      </form>
      <div className="sim-year">
        <Latest />
        <p><b>For watching, not for profit.</b> <span className="fine">In our tests, trading this often did worse than the once-a-day agents. The 15-minute trades lost about 5% in 90 days, and the others lost about 15% in 2026.</span></p>
      </div>
    </div>
  )
}

/** What the agents are doing at this pace, for anybody. */
function Latest() {
  const now = useQuery(api.practice.latest, {})
  if (!now) return <h2>What they’re doing now</h2>
  return (
    <>
      <h2>What they’re doing now</h2>
      <p>{now.holds.length ? `They hold ${list(now.holds)}. You’d join them at today’s price.` : 'They hold nothing at the moment. You’d be in their next trade.'}</p>
      {now.trades.length > 0 && <ul className="all-day-last">{now.trades.map(t => <li key={t.id}><b className={t.side === 'buy' ? 'up' : ''}>{t.side === 'buy' ? 'Bought' : 'Sold'} {t.symbol}</b> <span>{t.why}</span> <time dateTime={new Date(t.at).toISOString()}>{when(t.at)}</time></li>)}</ul>}
    </>
  )
}

export function AllDayRunning({ mine, onAgain }: { mine: AllDayData; onAgain: () => void }) {
  const a = mine.account!, [now, setNow] = useState(() => Date.now()), stop = useMutation(api.practice.stop), [sure, setSure] = useState(false)
  useEffect(() => { const t = setInterval(() => setNow(Date.now()), 30_000); return () => clearInterval(t) }, [])
  const p = useMemo(() => practiceOf(a, mine.fills, mine.prices, Math.max(now, a.began)), [a, mine.fills, mine.prices, now])
  const gain = (p.worth / a.start - 1) * 100, tone = (n: number) => (n < 0 ? 'down' : n > 0 ? 'up' : '')
  const next = new Date((Math.floor(now / 900_000) + 1) * 900_000).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' }), won = p.done.filter(d => d.made > 0).length
  return (
    <div className="sim-body">
      <dl className="sim-stats">
        <div><dt>Worth now</dt><dd>{dollars(p.worth)}</dd></div>
        <div><dt>Result</dt><dd className={tone(p.made)}>{signed(p.made)} ({gain > 0 ? '+' : ''}{gain.toFixed(2)}%)</dd></div>
        <div><dt>Held now</dt><dd>{p.held.length}</dd></div>
        <div><dt>Finished trades</dt><dd>{p.done.length}{p.done.length > 0 && `, ${won} won`}</dd></div>
        <div><dt>Not in a trade</dt><dd>{dollars(p.cash)}</dd></div>
      </dl>
      {p.line.length > 2 && <Line values={p.line} />}
      <section className="all-day-table" aria-labelledby="held-h">
        <h2 id="held-h">Held now</h2>
        {p.held.length ? (
          <div className="mission-table-wrap"><table className="mission-table">
            <thead><tr><th>What</th><th>Result so far</th><th>Put in</th><th>Bought at</th><th>Now</th><th>Why</th><th>When</th></tr></thead>
            <tbody>{p.held.map(h => <tr key={h.id}><td>{h.symbol}</td><td className={tone(h.made)}>{signed(h.made)}</td><td>{dollars(h.put)}</td><td>{fmtPx(h.entry)}</td><td>{fmtPx(h.price)}</td><td>{h.why}</td><td>{h.joined ? 'When you started' : when(h.at)}</td></tr>)}</tbody>
          </table></div>
        ) : <p className="note">Nothing right now. {a.groups.includes('coin') ? `They look at Bitcoin and Ether again at ${next}.` : 'They look at your markets each time one opens, and none open at weekends.'}</p>}
      </section>
      <section className="all-day-table" aria-labelledby="done-h">
        <h2 id="done-h">Finished</h2>
        {p.done.length ? (
          <div className="mission-table-wrap"><table className="mission-table">
            <thead><tr><th>What</th><th>Result</th><th>Put in</th><th>Bought → sold at</th><th>Why it sold</th><th>When</th></tr></thead>
            <tbody>{[...p.done].reverse().slice(0, 50).map(d => <tr key={d.id}><td>{d.symbol}</td><td className={tone(d.made)}>{signed(d.made)}</td><td>{dollars(d.put)}</td><td>{fmtPx(d.entry)} → {fmtPx(d.exit)}</td><td>{d.why}</td><td>{when(d.at)}</td></tr>)}</tbody>
          </table></div>
        ) : <p className="note">No trade has finished yet.</p>}
      </section>
      <p className="fine">{a.groups.includes('coin') && p.held.length > 0 && `They look at Bitcoin and Ether again at ${next}, and at everything else once a day. `}Pretend money at real prices, a few minutes old, with trading costs and overnight fees taken off. This pace is for watching the agents work. In our tests it lost money, and it isn’t part of their public record.</p>
      <section className="sim-end">
        <p>Began {when(a.began)} with ${a.start.toLocaleString('en-US')}{a.restarts > 0 && `, started over ${a.restarts === 1 ? 'once' : `${a.restarts} times`} before`}. {a.groups.map(g => NAME[g]).join(', ')}.</p>
        <div className="row">
          {sure ? <><button className="btn small danger" onClick={() => void stop()}>Yes, close it</button><button className="btn small" onClick={() => setSure(false)}>Keep it</button></>
            : <><button className="btn small" onClick={onAgain}>Change it or start over</button><button className="btn small" onClick={() => setSure(true)}>Close this account</button></>}
        </div>
      </section>
    </div>
  )
}

/** What it was worth after each finished trade, and now. */
function Line({ values }: { values: number[] }) {
  const w = 560, h = 120, min = Math.min(...values), span = Math.max(...values) - min || 1, y = (n: number) => h - ((n - min) / span) * (h - 8) - 4
  return (
    <svg className="mission-eq" viewBox={`0 0 ${w} ${h}`} preserveAspectRatio="none" role="img" aria-label={`Began with ${dollars(values[0])}, now ${dollars(values[values.length - 1])}.`}>
      <line x1={0} x2={w} y1={y(values[0])} y2={y(values[0])} className="from" />
      <path className="desk" d={values.map((n, i) => `${i ? 'L' : 'M'}${(i / (values.length - 1)) * w},${y(n)}`).join(' ')} />
    </svg>
  )
}
