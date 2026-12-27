// All-day practice: pretend money in the app, following the agents' practice trades as they make them (convex/practice.ts).
import { useMutation, useQuery } from 'convex/react'
import { useEffect, useMemo, useState, type FormEvent } from 'react'
import { api } from '../../../convex/_generated/api'
import { practiceOf, type Done, type PracticeGroup } from '../../core/follow'
import { signIn, useAccount } from '../lib/account'
import { nameOf } from '../lib/marketNames'

const GROUPS: { id: PracticeGroup; name: string; what: string }[] = [
  { id: 'coin', name: 'Crypto', what: 'Bitcoin and Ether every 15 minutes, ten more coins once a day' },
  { id: 'index', name: 'Stock indexes', what: 'US, Europe, Japan, Australia and Hong Kong' },
  { id: 'oil', name: 'Oil', what: 'US and UK' },
  { id: 'silver', name: 'Silver', what: '' },
  { id: 'currency', name: 'Currencies', what: 'Thirteen pairs, like AUD/USD and EUR/JPY' },
]
const NAME = Object.fromEntries(GROUPS.map(g => [g.id, g.name])) as Record<PracticeGroup, string>
const AMOUNTS = [100, 1_000, 10_000]
const QUARTER = 900_000
/** With no look for this long, something's wrong, and the page says so. */
const LATE = 40 * 60_000
const dollars = (n: number) => '$' + n.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })
const whole = (n: number) => '$' + n.toLocaleString('en-US', { maximumFractionDigits: 2 })
const signed = (n: number) => `${n < 0 ? '-' : '+'}${dollars(Math.abs(n))}`
const percent = (n: number) => `${n > 0 ? '+' : ''}${n.toFixed(2)}%`
const tone = (n: number) => (n < 0 ? 'down' : n > 0 ? 'up' : '')
const clock = (t: number) => new Date(t).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })
const when = (t: number) => (new Date(t).toDateString() === new Date().toDateString() ? clock(t) : new Date(t).toLocaleString([], { day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' }))
const useNow = () => { const [now, set] = useState(() => Date.now()); useEffect(() => { const t = setInterval(() => set(Date.now()), 15_000); return () => clearInterval(t) }, []); return now }

export type AllDayData = NonNullable<ReturnType<typeof useQuery<typeof api.practice.mine>>>
type Plan = { start: number; groups: PracticeGroup[] }
type Now = ReturnType<typeof useQuery<typeof api.practice.latest>>

export function AllDay({ mine }: { mine: AllDayData }) {
  const { signedIn } = useAccount(), { synced } = useAccount(), begin = useMutation(api.practice.begin), latest = useQuery(api.practice.latest, {})
  const [again, setAgain] = useState(false), [wanted, setWanted] = useState(false), [busy, setBusy] = useState(false), [problem, setProblem] = useState('')
  const [plan, setPlan] = useState<Plan>({ start: 1_000, groups: GROUPS.map(g => g.id) })
  const start = async () => {
    setProblem('')
    if (!signedIn) { setWanted(true); signIn(); return }
    if (!synced) { setWanted(true); return }
    setWanted(false); setBusy(true)
    // `first`: never starts over an account this page didn't know about yet.
    try { const r = await begin({ ...plan, first: !again }); if (r.problem) setProblem(r.problem); else { setAgain(false); window.scrollTo({ top: 0 }) } } catch { setProblem('That didn’t go through. Check your connection and try again.') }
    setBusy(false)
  }
  // Pressed Start before signing in: it starts by itself once they have, unless they have one already.
  useEffect(() => { if (wanted && synced) { if (mine.account) setWanted(false); else void start() } }, [wanted, synced, mine])
  if (mine.account && !again) return <AllDayRunning mine={mine} latest={latest} onAgain={() => { setPlan({ start: mine.account!.start, groups: mine.account!.groups }); setAgain(true) }} />
  return <AllDayStart plan={plan} open={mine.open} latest={latest} onChange={setPlan} onStart={() => void start()} busy={busy || wanted && signedIn} problem={problem} again={again} onBack={() => setAgain(false)} />
}

export function AllDayStart({ plan, open, latest, onChange, onStart, busy, problem, again, onBack }: {
  plan: Plan; open: boolean; latest: Now; onChange: (p: Plan) => void; onStart: () => void; busy: boolean; problem: string; again: boolean; onBack: () => void
}) {
  const flip = (id: PracticeGroup) => onChange({ ...plan, groups: plan.groups.includes(id) ? plan.groups.filter(g => g !== id) : [...plan.groups, id] })
  const right = plan.start >= 100 && plan.start <= 100_000
  return (
    <>
      <header className="desk-head">
        <h1>{again ? 'Start over' : 'Watch seven agents trade'}</h1>
        <p>{again ? 'This closes the account you have and opens a new one.' : 'They buy and sell by themselves, day and night, at real prices. Follow them with pretend money and see how you’d do.'}</p>
      </header>
      {open ? (
        <form className="easy-start sim-form" onSubmit={(e: FormEvent) => { e.preventDefault(); onStart() }}>
          <div className="row">
            <button className="btn primary big" disabled={busy || !plan.groups.length || !right}>{busy ? 'Starting…' : `Start with ${right ? whole(plan.start) : ''} of pretend money`}</button>
            {again && <button type="button" className="btn big" onClick={onBack}>Keep the one I have</button>}
          </div>
          {problem && <p className="problem" role="alert">{problem}</p>}
          <details open={again || undefined}>
            <summary>Change the amount or markets</summary>
            <fieldset>
              <legend>Pretend money</legend>
              <div className="seg" role="group" aria-label="Amount">{AMOUNTS.map(a => <button type="button" key={a} aria-pressed={plan.start === a} onClick={() => onChange({ ...plan, start: a })}>{whole(a)}</button>)}</div>
              <label>Or another amount, from $100 to $100,000<input type="number" inputMode="decimal" min={100} max={100_000} step="any" value={plan.start || ''} onChange={e => onChange({ ...plan, start: Number(e.target.value) })} /></label>
            </fieldset>
            <fieldset>
              <legend>Markets</legend>
              {GROUPS.map(g => <label key={g.id} className="tick"><input type="checkbox" checked={plan.groups.includes(g.id)} onChange={() => flip(g.id)} /><span><b>{g.name}</b>{g.what && `: ${g.what}`}</span></label>)}
            </fieldset>
          </details>
          <p className="fine">Free, and no real money is used. In our tests these trades lost money, so this is for watching, not for profit.</p>
        </form>
      ) : <p className="note">New practice accounts are closed right now.</p>}
      <Latest latest={latest} />
    </>
  )
}

/** Whether the agents are at work, from when they really last looked. */
function Working({ at }: { at: number }) {
  const now = useNow(), late = now - at > LATE
  return <p className={`easy-on${late ? ' late' : ''}`} role="status"><i aria-hidden /> {late ? `The agents are late. They last looked ${when(at)}.` : `Working. Last look ${clock(at)}, next look ${clock((Math.floor(now / QUARTER) + 1) * QUARTER)}.`}</p>
}

/** What the agents are doing, for somebody without an account. */
function Latest({ latest }: { latest: Now }) {
  if (!latest) return null
  return (
    <section className="easy-part" aria-labelledby="now-h">
      <h2 id="now-h">What they’re doing now</h2>
      <Working at={latest.at} />
      {!latest.held.length && <p>No good trade right now, so they hold nothing.</p>}
      <ul className="easy-list">
        {latest.held.map(h => <li key={h.symbol}><div><b>Holding {nameOf(h.symbol)}</b><span>{h.why}</span></div><div><b className={tone(h.made)}>{percent(h.made)}</b><span>so far</span></div></li>)}
        {latest.trades.slice(0, 5).map(t => <li key={t.id}><div><b>{t.side === 'buy' ? 'Bought' : 'Sold'} {nameOf(t.symbol)}</b><span>{t.why}</span></div><div>{t.made !== null && <b className={tone(t.made)}>{percent(t.made)}</b>}<span>{when(t.at)}</span></div></li>)}
      </ul>
    </section>
  )
}

export function AllDayRunning({ mine, latest, onAgain }: { mine: AllDayData; latest: Now; onAgain: () => void }) {
  const a = mine.account!, now = useNow(), stop = useMutation(api.practice.stop), [sure, setSure] = useState(false)
  const p = useMemo(() => practiceOf(a, mine.fills, mine.prices, Math.max(now, a.began)), [a, mine.fills, mine.prices, now])
  const won = p.done.filter(d => d.made > 0).length, coin = a.groups.includes('coin')
  return (
    <>
      <header className="desk-head">
        <h1 className="easy-worth"><span>Your pretend money</span>{dollars(p.worth)}</h1>
        <p className={`easy-made ${tone(p.made)}`}>{signed(p.made)} ({percent((p.worth / a.start - 1) * 100)}) since you started</p>
      </header>
      {latest && coin && <Working at={latest.at} />}
      {p.held.length + p.done.length > 0 && <Line values={p.line} />}
      <section className="easy-part" aria-labelledby="held-h">
        <h2 id="held-h">In a trade now</h2>
        {p.held.length ? <ul className="easy-list">{p.held.map(h => <li key={h.id}><div><b>{nameOf(h.symbol)}</b><span>{h.why}. {dollars(h.put)} put in {h.joined ? 'when you started' : when(h.at)}</span></div><div><b className={tone(h.made)}>{signed(h.made)}</b><span>so far</span></div></li>)}</ul>
          : <p>No good trade right now. {coin ? `They look again at ${clock((Math.floor(now / QUARTER) + 1) * QUARTER)}.` : 'They look at your markets each time one opens, and none open at weekends.'}</p>}
      </section>
      <section className="easy-part" aria-labelledby="done-h">
        <h2 id="done-h">Finished trades{p.done.length > 0 && <small>{won} of {p.done.length} won</small>}</h2>
        {p.done.length ? <Finished done={p.done} /> : <p>None yet. You’ll see each one here when the agents sell.</p>}
      </section>
      <section className="sim-end">
        <p>You started {when(a.began)} with {whole(a.start)}{a.restarts > 0 && `, after starting over ${a.restarts === 1 ? 'once' : `${a.restarts} times`}`}. {a.groups.length === GROUPS.length ? 'All markets' : a.groups.map(g => NAME[g]).join(', ')}. Real prices, with trading costs and overnight fees taken off. In our tests these trades lost money, so this is for watching, not for profit.</p>
        <div className="row">
          {sure ? <><button className="btn small danger" onClick={() => void stop()}>Yes, close it</button><button className="btn small" onClick={() => setSure(false)}>Keep it</button></>
            : <><button className="btn small" onClick={onAgain}>Change it or start over</button><button className="btn small" onClick={() => setSure(true)}>Close this account</button></>}
        </div>
      </section>
    </>
  )
}

/** Finished trades, newest first. */
export function Finished({ done }: { done: Done[] }) {
  const [shown, setShown] = useState(8), rows = [...done].reverse()
  return (
    <>
      <ul className="easy-list">{rows.slice(0, shown).map(d => <li key={d.id}><div><b>{nameOf(d.symbol)}</b><span>{d.why}. {dollars(d.put)} put in</span></div><div><b className={tone(d.made)}>{signed(d.made)}</b><span>{when(d.at)}</span></div></li>)}</ul>
      {rows.length > shown && <button className="btn small" onClick={() => setShown(n => n + 40)}>Show more</button>}
    </>
  )
}

/** What it was worth after each finished trade, and now. Never drawn closer than 1% of the start, so a few cents don't look like a crash. */
export function Line({ values }: { values: number[] }) {
  const w = 560, h = 140, low = Math.min(...values), high = Math.max(...values), span = Math.max(high - low, values[0] * 0.01), base = (low + high) / 2 - span / 2
  const y = (n: number) => h - ((n - base) / span) * (h - 16) - 8, last = values[values.length - 1]
  return (
    <figure className="easy-line">
      <svg className={`mission-eq ${tone(last - values[0])}`} viewBox={`0 0 ${w} ${h}`} preserveAspectRatio="none" role="img" aria-label={`Started with ${dollars(values[0])}, now ${dollars(last)}.`}>
        <line x1={0} x2={w} y1={y(values[0])} y2={y(values[0])} className="from" />
        <path className="desk" d={values.map((n, i) => `${i ? 'L' : 'M'}${(i / (values.length - 1)) * w},${y(n)}`).join(' ')} />
      </svg>
      <figcaption>After each finished trade, and now. The grey line is the {whole(values[0])} at the start.</figcaption>
    </figure>
  )
}
