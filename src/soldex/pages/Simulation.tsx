// A person's own simulation: the seven agents, trading their pretend amount in the markets they pick. The server works on it
// day and night (convex/desk.ts). LIVE (components/CoinLive.tsx) shows only to those it's open to; everyone else sees what has
// to happen first.
import { useMutation, useQuery } from 'convex/react'
import { useEffect, useMemo, useState, type FormEvent, type ReactNode } from 'react'
import { Link } from 'react-router-dom'
import { api } from '../../../convex/_generated/api'
import { asOf, DAY, proofGate, runDays, scoreOf, type DayDesk } from '../../core'
import type { MarketKind, Quote } from '../../core/types'
import { AllDay } from '../components/AllDay'
import { EquityChart, PaperBook } from '../components/PaperBook'
import { CoinLive } from '../components/CoinLive'
import { MoneySwitch } from '../components/Live'
import { signIn, useAccount } from '../lib/account'
import { loadForex, loadMajors, loadStocks } from '../lib/deskFeeds'
import { useTitle } from '../lib/hooks'

type Pick = 'major' | 'stock' | 'forex'
type Plan = { start: number; markets: Pick[] }
/** `pace`: finished trades in 2025 and 2026 together, halved. */
const CHOICES: { id: Pick; name: string; what: string; pace: number }[] = [
  { id: 'major', name: 'Crypto', what: 'Bitcoin and Ethereum', pace: 34 },
  { id: 'stock', name: 'US stocks', what: 'Eight big ones, like NVIDIA and Apple', pace: 54 },
  { id: 'forex', name: 'Forex and gold', what: 'EUR, GBP, yen and gold', pace: 9 },
]
const AMOUNTS = [100, 1_000, 10_000]
const dollars = (n: number) => '$' + n.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })
const whole = (n: number) => '$' + n.toLocaleString('en-US', { maximumFractionDigits: 2 })
const date = (t: number) => new Date(t).toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year: 'numeric' })

const Key = () => <p className="sim-key"><span><i className="k-desk" /> The agents</span><span><i className="k-luck" /> Buying at random</span><span><i className="k-from" /> What you began with</span></p>

/** When each market next opens, on this visitor's clock. Stock markets also shut on US holidays, which this doesn't know. */
function nextOpen(id: Pick, now: number): string {
  const d = new Date(now)
  for (let i = 0; i < 8; i++) {
    const day = Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate() + i), week = new Date(day).getUTCDay()
    if (id !== 'major' && (week === 0 || week === 6)) continue
    const at = id === 'stock' ? [13.5, 14.5].map(h => day + h * 3_600_000).find(t => new Intl.DateTimeFormat('en-US', { timeZone: 'America/New_York', hour: '2-digit', minute: '2-digit', hour12: false }).format(t) === '09:30')! : day
    if (at > now) return new Date(at).toLocaleString([], { weekday: 'long', hour: 'numeric', minute: '2-digit' })
  }
  return ''
}

/** All day, or once a day: two practice accounts, side by side. It opens on the one somebody has, or on all day. */
export function Simulation() {
  useTitle('My simulation | SOLSENSE')
  const { synced, restoring } = useAccount()
  const sim = useQuery(api.desk.mine, synced ? {} : 'skip'), busy = useQuery(api.practice.mine, {})
  const [picked, setPicked] = useState<Pace | null>(() => (new URLSearchParams(window.location.search).has('live') ? 'daily' : null))
  if (restoring || busy === undefined || synced && sim === undefined) return <main className="sim"><p className="note" role="status">Opening your simulation…</p></main>
  if (!busy.open && !busy.account) return <Daily />
  const pace = picked ?? (sim && !busy.account ? 'daily' : 'all')
  const choose = (
    <div className="seg pace" role="group" aria-label="How often the agents trade">
      <button type="button" aria-pressed={pace === 'all'} onClick={() => setPicked('all')}>All day</button>
      <button type="button" aria-pressed={pace === 'daily'} onClick={() => setPicked('daily')}>Once a day</button>
    </div>
  )
  if (pace === 'daily') return <Daily choose={choose} />
  return (
    <main className="sim">
      <header className="desk-head">
        <h1>{busy.account ? 'My practice account' : 'Watch the agents trade with pretend money'}</h1>
        <p>{busy.account ? 'You’re in every trade the agents make in your markets, day and night, even with this page closed.' : 'Pick a pretend amount and your markets. You join the trades the agents hold now, and every one they make after that, at real prices.'}</p>
        {choose}
      </header>
      <AllDay mine={busy} />
    </main>
  )
}
type Pace = 'all' | 'daily'

function Daily({ choose }: { choose?: ReactNode }) {
  const { signedIn, synced, restoring } = useAccount()
  const sim = useQuery(api.desk.mine, synced ? {} : 'skip')
  const begin = useMutation(api.desk.begin)
  const [plan, setPlan] = useState<Plan>({ start: 1_000, markets: ['major', 'stock', 'forex'] })
  const [again, setAgain] = useState(false)
  // Pressed Start before signing in: it starts by itself once they have.
  const [wanted, setWanted] = useState(false)
  const [busy, setBusy] = useState(false), [problem, setProblem] = useState('')

  const start = async () => {
    setProblem('')
    if (!signedIn) { setWanted(true); signIn(); return }
    if (!synced) { setWanted(true); return }
    setWanted(false); setBusy(true)
    try { const r = await begin(plan); if (r.problem) setProblem(r.problem); else { setAgain(false); window.scrollTo({ top: 0 }) } } catch { setProblem('That didn’t go through. Check your connection and try again.') }
    setBusy(false)
  }
  useEffect(() => { if (wanted && synced && sim !== undefined) { if (sim) setWanted(false); else void start() } }, [wanted, synced, sim])

  if (restoring || (synced && sim === undefined)) return <main className="sim"><p className="note" role="status">Opening your simulation…</p></main>
  if (sim && !again) return <Running sim={sim} choose={choose} onAgain={() => { setPlan({ start: sim.start, markets: sim.markets }); setAgain(true) }} />
  return (
    <main className="sim">
      <header className="desk-head">
        <h1>{again ? 'Start over' : 'See the agents trade before you risk a cent'}</h1>
        <p>{again ? 'This closes your simulation and its record, and opens a new one.' : 'Choose a pretend amount and your markets. The seven agents trade it at real prices, day and night, even with this page closed.'}</p>
        {choose}
      </header>
      <div className="sim-set">
        <SetUp plan={plan} onChange={setPlan} onStart={start} busy={busy || wanted && signedIn} problem={problem} signedIn={signedIn} again={again} onBack={() => setAgain(false)} />
        <LastYear plan={plan} />
      </div>
    </main>
  )
}

function SetUp({ plan, onChange, onStart, busy, problem, signedIn, again, onBack }: {
  plan: Plan; onChange: (p: Plan) => void; onStart: () => void; busy: boolean; problem: string; signedIn: boolean; again: boolean; onBack: () => void
}) {
  const flip = (id: Pick) => onChange({ ...plan, markets: plan.markets.includes(id) ? plan.markets.filter(m => m !== id) : [...plan.markets, id] })
  const pace = CHOICES.filter(c => plan.markets.includes(c.id)).reduce((s, c) => s + c.pace, 0)
  return (
    <form className="sim-form" onSubmit={(e: FormEvent) => { e.preventDefault(); onStart() }}>
      <fieldset>
        <legend>Pretend money</legend>
        <div className="seg" role="group" aria-label="Amount">{AMOUNTS.map(a => <button type="button" key={a} aria-pressed={plan.start === a} onClick={() => onChange({ ...plan, start: a })}>{whole(a)}</button>)}</div>
        <label>Or another amount<input type="number" inputMode="decimal" min={100} max={100_000} step="any" value={plan.start || ''} onChange={e => onChange({ ...plan, start: Number(e.target.value) })} /></label>
      </fieldset>
      <fieldset>
        <legend>Markets</legend>
        {CHOICES.map(c => <label key={c.id} className="tick"><input type="checkbox" checked={plan.markets.includes(c.id)} onChange={() => flip(c.id)} /><span><b>{c.name}:</b> {c.what}. About {c.pace} trades a year.</span></label>)}
      </fieldset>
      {pace > 0 && pace < 20 && <p className="note">That’s a very quiet choice: a month or more can pass with no trade. Add another market to see more.</p>}
      {problem && <p className="problem" role="alert">{problem}</p>}
      <div className="row">
        <button className="btn primary" disabled={busy || !plan.markets.length || !(plan.start >= 100 && plan.start <= 100_000)}>{busy ? 'Starting…' : again ? 'Start over' : 'Start my simulation'}</button>
        {again && <button type="button" className="btn" onClick={onBack}>Keep the one I have</button>}
      </div>
      {!signedIn && <p className="fine">Free. You sign in with an email, and we make you a wallet you own. Nothing is taken from it.</p>}
    </form>
  )
}

/** Two years of real days for every market, once per visit. */
let asked: Promise<Quote[]> | null = null
function useDays() {
  const [days, setDays] = useState<Quote[] | null>(null)
  useEffect(() => {
    let gone = false
    asked ??= Promise.all([loadMajors(new Map()), loadStocks(new Map()), loadForex(new Map())]).then(r => r.flatMap(x => x.quotes))
    asked.then(q => { if (!gone) setDays(q); if (q.length < 14) asked = null }, () => { asked = null; if (!gone) setDays([]) })
    return () => { gone = true }
  }, [])
  return days
}

/** What the same agents would have done with this plan over the year just gone. */
function LastYear({ plan }: { plan: Plan }) {
  const days = useDays()
  const ok = plan.markets.length > 0 && plan.start >= 100 && plan.start <= 100_000
  const mine = useMemo(() => days?.filter(q => (plan.markets as MarketKind[]).includes(q.market)) ?? [], [days, plan.markets])
  const desk = useMemo(() => (ok && mine.length ? runDays(mine.map(q => ({ market: q.market, symbol: q.symbol, bars: q.bars })), Date.now() - 365 * DAY, undefined, plan.start) : null), [mine, ok, plan.start])
  const expected = (plan.markets.includes('major') ? 2 : 0) + (plan.markets.includes('stock') ? 8 : 0) + (plan.markets.includes('forex') ? 4 : 0)
  const s = desk && scoreOf(desk)
  return (
    <section className="sim-year" aria-labelledby="year-h">
      <h2 id="year-h">What they’d have done this past year</h2>
      {!days ? <p className="note" role="status">Reading two years of real prices…</p>
        : !ok ? <p className="note">Pick an amount and a market to see it.</p>
        : !desk || mine.length < expected ? <p className="note">Some prices aren’t answering right now. Try again in a minute. You can still start your simulation.</p>
        : <>
          <dl className="sim-stats">
            <div><dt>{whole(plan.start)} became</dt><dd>{dollars(desk.book.equity)}</dd></div>
            <div><dt>Buying at random</dt><dd>{dollars(desk.luck.equity)}</dd></div>
            <div><dt>Finished trades</dt><dd>{s!.trades}, {s!.wins} won</dd></div>
            <div><dt>Deepest fall</dt><dd>{s!.drawdown.toFixed(1)}%</dd></div>
          </dl>
          <EquityChart desk={desk.equity} luck={desk.luckEquity} />
          <Key />
          <p className="fine">Worked out from past prices, after trading costs and what brokers charge to hold shares, forex and gold overnight. It isn’t what will happen next, and the agents haven’t proven they make a profit.</p>
        </>}
    </section>
  )
}

type Sim = NonNullable<ReturnType<typeof useQuery<typeof api.desk.mine>>>
export function Running({ sim, onAgain, choose }: { sim: Sim; onAgain: () => void; choose?: ReactNode }) {
  const rest = useMutation(api.desk.rest), days = useDays(), now = useQuery(api.desk.prices, {})
  const [money, setMoney] = useState<'sim' | 'live'>(() => (new URLSearchParams(window.location.search).has('live') ? 'live' : 'sim'))
  const coins = useQuery(api.coins.mine, {}), live = !!coins && (coins.open || !!coins.live || !!coins.purse?.ready)
  const desk: DayDesk = useMemo(() => asOf(sim.state, now?.prices ?? {}), [sim.state, now])
  const s = scoreOf(desk), gain = (desk.book.equity / sim.start - 1) * 100
  const traded = desk.fills.length > 0
  return (
    <main className="sim">
      <header className="desk-head sim-top">
        <div>
          <h1>{money === 'live' ? 'LIVE' : 'My simulation'}</h1>
          <p>{money === 'live' ? 'Real money, in your own wallet. Your simulation carries on beside it.' : sim.resting ? 'You’ve paused buying. What it holds is still sold when it’s due.' : 'The seven agents are looking after this. They keep going with the page closed.'}</p>
          {money === 'sim' && choose}
        </div>
        <MoneySwitch value={money} onChange={setMoney} />
      </header>
      {money === 'live' ? (coins === undefined ? <p className="note" role="status">Opening LIVE…</p> : live ? <CoinLive /> : <NotYet onBack={() => setMoney('sim')} />) : (
        <div className="sim-body">
          <dl className="sim-stats">
            <div><dt>Worth now</dt><dd>{dollars(desk.book.equity)}</dd></div>
            <div><dt>Result</dt><dd className={gain < 0 ? 'down' : gain > 0 ? 'up' : ''}>{gain > 0 ? '+' : ''}{gain.toFixed(2)}%</dd></div>
            <div><dt>Buying at random</dt><dd>{dollars(desk.luck.equity)}</dd></div>
            <div><dt>Finished trades</dt><dd>{s.trades}{s.trades > 0 && `, ${s.wins} won`}</dd></div>
            <div><dt>Not in a trade</dt><dd>{dollars(desk.book.cash)}</dd></div>
          </dl>
          {desk.days.length > 1 && <><EquityChart desk={desk.equity} luck={desk.luckEquity} /><Key /></>}
          <section className="sim-next" aria-labelledby="next-h">
            <h2 id="next-h">{traded ? 'When they look next' : 'Nothing bought yet'}</h2>
            {!traded && <p>They only buy when a market gives them a reason, so quiet days are normal. They look each time a market opens:</p>}
            <ul>{CHOICES.filter(c => sim.markets.includes(c.id)).map(c => <li key={c.id}><b>{c.name}</b> {nextOpen(c.id, Date.now())}</li>)}</ul>
          </section>
          <PaperBook book={desk.book} quotes={days ?? []} marks={desk.marks} start={sim.start} />
          <section className="sim-end">
            <p>Began {date(sim.began)} with {whole(sim.start)}{sim.restarts > 0 && `, started over ${sim.restarts === 1 ? 'once' : `${sim.restarts} times`} before`}. {CHOICES.filter(c => sim.markets.includes(c.id)).map(c => c.name).join(', ')}.</p>
            <div className="row">
              <button className="btn small" onClick={() => void rest({ on: !sim.resting })}>{sim.resting ? 'Let them buy again' : 'Pause buying'}</button>
              <button className="btn small" onClick={onAgain}>Change it or start over</button>
            </div>
          </section>
        </div>
      )}
    </main>
  )
}

/** The Proof Gate's checks (src/core/proof.ts), in the same order, in plain words. */
const CHECKS = ['300 finished trades', 'The average trade makes money after costs', 'Wins add up to at least 1.2 times the losses', 'Does better than buying at random', 'Never falls 20% from its best']
/** LIVE, as it is: shut, and what has to happen first. */
function NotYet({ onBack }: { onBack: () => void }) {
  const record = useQuery(api.desk.record, {}), now = useQuery(api.desk.prices, {})
  const checks = useMemo(() => {
    if (!record) return null
    const d = asOf(record, now?.prices ?? {})
    return proofGate(d.book.closed.map(t => t.pnl), d.luck.closed.map(t => t.pnl), d.equity).checks
  }, [record, now])
  return (
    <section className="sim-live" aria-labelledby="live-h">
      <h2 id="live-h">LIVE isn’t open yet</h2>
      <p>These agents didn’t make money in the one past year they hadn’t seen, so nobody’s real money goes behind them until their <Link className="link" to="/agents">public record</Link> passes every check:</p>
      {checks ? <ul>{checks.map((c, i) => <li key={c.what} className={c.ok ? 'ok' : ''}><b>{c.ok ? 'Passed' : 'Not yet'}</b> <span>{CHECKS[i]}{i === 0 && <small> {c.now} so far</small>}</span></li>)}</ul> : <p className="note" role="status">Reading the record…</p>}
      <p>When it opens, you’ll use your own wallet or your own broker account, and choose the amount yourself.</p>
      <button className="btn" onClick={onBack}>Back to my simulation</button>
    </section>
  )
}
