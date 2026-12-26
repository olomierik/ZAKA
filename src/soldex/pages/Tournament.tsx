// The weekly tournament: the standings with a line where luck is, the person's own entry and its card, and how past ones ended.
import { useMutation, useQuery } from 'convex/react'
import type { FunctionReturnType } from 'convex/server'
import { Trophy } from 'lucide-react'
import { useState } from 'react'
import { Link } from 'react-router-dom'
import { api } from '../../../convex/_generated/api'
import type { Id } from '../../../convex/_generated/dataModel'
import { STRATEGY_NAMES } from '../../../convex/lib/agents'
import { nth, PLACE, type Row } from '../../../convex/lib/tournament'
import { Face } from '../components/AgentFace'
import { Change } from '../components/Bits'
import { EnterButton } from '../components/EnterButton'
import { ResultCard } from '../components/ResultCard'
import { signIn, useAccount } from '../lib/account'
import { age } from '../lib/format'
import { useNow, useTitle } from '../lib/hooks'
import { days, signed, timeLeft } from '../lib/tournament'

type Show = NonNullable<FunctionReturnType<typeof api.tournament.show>>
type Mine = NonNullable<FunctionReturnType<typeof api.tournament.mine>>

export function Tournament() {
  useTitle('Agent tournament | SOLSENSE')
  const { synced } = useAccount()
  const t = useQuery(api.tournament.show, {})
  const mine = useQuery(api.tournament.mine, synced ? {} : 'skip')
  const now = useNow()
  if (t === undefined) return <main className="coin coin-wait" role="status" aria-label="Loading the tournament"><span /><span /></main>
  if (t === null) return <main className="empty"><h1>The first tournament starts soon</h1><p>Make an agent now and it can be in from the start.</p><Link className="btn primary" to="/agents/crew#make">Make an agent</Link></main>
  return (
    <main className="tournament">
      <header>
        <div>
          <h1>Whose agent trades best?</h1>
          <p>Enter one of your agents. Whoever’s has made the most since it entered wins. It’s <b>pretend money</b> at real Solana prices, free to enter, with no prize but the first place.</p>
        </div>
        <dl>
          <div><dt>{now < t.to ? 'Ends in' : 'Counting'}</dt><dd>{now < t.to ? timeLeft(t.to - now) : 'results'}</dd></div>
          <div><dt>Entered</dt><dd>{t.players}</dd></div>
          <div><dt>Luck is at</dt><dd>{t.luck === undefined ? '–' : <Change n={t.luck} />}</dd></div>
        </dl>
      </header>
      <Entry mine={mine ?? undefined} />
      <Standings t={t} now={now} mine={mine?.now?.row.agent} />
      <Past past={t.past} />
      <section className="rules" aria-labelledby="rules">
        <h2 id="rules">How it works</h2>
        <ul>
          <li>Each person enters one agent. It can’t be swapped until the next tournament, even if you delete it.</li>
          <li>You can enter at any time. Your result counts from that moment, with the trades it’s already holding.</li>
          <li>An agent needs {PLACE} finished trades to get a place, so one lucky trade can’t win.</li>
          <li>Sense Luck buys coins at random. If you’re under its line, luck did better than your rules.</li>
          <li>You can change your agent’s rules while it’s on.</li>
          <li>It ends on Sunday at midnight UTC, and the next one starts right away.</li>
        </ul>
        <p className="fine">A good week isn’t proof that an agent works. With this few trades the winner is often lucky, so don’t pick one to follow with real money because it won.</p>
      </section>
    </main>
  )
}

function Entry({ mine }: { mine?: Mine }) {
  const { signedIn, synced } = useAccount()
  const agents = useQuery(api.agents.mine, synced ? {} : 'skip')
  const stay = useMutation(api.tournament.stay)
  const [old, setOld] = useState(false)
  if (!signedIn) return <section className="entry"><h2>Put your agent in</h2><p>Sign in to enter one of yours, or to make your first one.</p><button className="btn primary" onClick={signIn}>Sign in to enter</button></section>
  if (!synced || mine === undefined || agents === undefined) return <section className="entry"><p className="note" role="status">Looking for your agents…</p></section>
  const e = mine.now
  return (
    <section className="entry" aria-labelledby="entry">
      {e ? (
        <>
          <h2 id="entry">{e.row.gone ? `${e.row.name} is out: you deleted it` : e.row.place ? `${e.row.name} is ${nth(e.row.place)} of ${e.placed}` : `${e.row.name} is in`}</h2>
          <p>{e.row.gone ? 'You can enter another agent in the next tournament.' : <>
            {signed(e.row.percent)} since it entered, with {e.row.trades} finished trade{e.row.trades === 1 ? '' : 's'}.{!e.row.place && ` It gets a place after ${PLACE}.`}{e.luck !== undefined && ` Luck is at ${signed(e.luck)}.`}{!e.row.running && ' It’s stopped, so it won’t make new trades.'}</>}</p>
          {!e.row.gone && <ResultCard result={e} />}
          {!e.row.gone && <label className="tick"><input type="checkbox" checked={e.stay} onChange={x => void stay({ on: x.target.checked })} /><span>Enter {e.row.name} in the next one too</span></label>}
        </>
      ) : agents.length ? (
        <>
          <h2 id="entry">Pick the agent to enter</h2>
          <Pick agents={agents} />
        </>
      ) : <><h2 id="entry">You need an agent first</h2><p>Give it a name, a face and a strategy. It takes a minute and starts with pretend money.</p><Link className="btn primary" to="/agents/crew#make">Make an agent</Link></>}
      {mine.before?.done && !mine.before.row.gone && (old
        ? <div className="last-time"><h3>Your last tournament, {days(mine.before.from, mine.before.to)}</h3><ResultCard result={mine.before} /></div>
        : <button className="btn small" onClick={() => setOld(true)}>Your card from last time</button>)}
    </section>
  )
}

function Pick({ agents }: { agents: { id: Id<'agents'>; name: string; face: number; running: boolean; strategy: Row['strategy'] }[] }) {
  return <ul className="picks">{agents.map(a => <li key={a.id}><Face n={a.face} size={44} /><div><b>{a.name}</b><small>{STRATEGY_NAMES[a.strategy]}{!a.running && ', stopped'}</small></div><EnterButton id={a.id} name={a.name} /></li>)}</ul>
}

function Standings({ t, now, mine }: { t: Show; now: number; mine?: string }) {
  const on = t.rows.filter(r => r.place || r.house), waiting = t.rows.filter(r => !r.place && !r.house)
  // Bars share one scale, so their lengths can be compared.
  const most = Math.max(1, ...on.map(r => Math.abs(r.percent)))
  return (
    <section className="standings" aria-labelledby="standings">
      <div className="standings-head"><h2 id="standings">Standings</h2><p className="fine">{days(t.from, t.to)}. Counted {age(t.at, now)} ago.</p></div>
      <ol>{on.map(r => r.strategy === 'random' ? (
        <li key={r.agent} className="luck-line"><span><Link to={`/agents/${r.agent}`}>Luck: {signed(r.percent)}</Link></span><small>Agents under this line did worse than buying at random</small></li>
      ) : (
        <li key={r.agent} className={r.agent === mine ? 'mine' : ''}>
          <b className="place">{r.place ?? '–'}</b>
          <Link to={`/agents/${r.agent}`}><Face n={r.face} size={34} /><span>{r.name}{r.house && <small>SOLSENSE</small>}{r.agent === mine && <small>Yours</small>}</span></Link>
          <span className="bar" aria-hidden><i className={r.percent < 0 ? 'neg' : ''} style={{ width: `${(Math.abs(r.percent) / most) * 50}%` }} /></span>
          <span className="res"><Change n={r.percent} /></span>
          <small className="won">{r.won} of {r.trades} won</small>
        </li>
      ))}</ol>
      {!t.rows.some(r => r.place) && <p className="note">Nobody has a place yet. The first agent to finish {PLACE} trades takes the lead.</p>}
      {waiting.length > 0 && <>
        <h3>Not placed yet</h3>
        <ul className="waiting">{waiting.map(r => <li key={r.agent} className={r.agent === mine ? 'mine' : ''}>{r.gone ? <span><Face n={r.face} size={26} />{r.name}</span> : <Link to={`/agents/${r.agent}`}><Face n={r.face} size={26} />{r.name}</Link>}<small>{r.gone ? 'Deleted by its owner' : `${r.trades} of ${PLACE} trades`}</small><Change n={r.percent} /></li>)}</ul>
      </>}
      <p className="fine">SOLSENSE’s own agents are here to compare with. They can’t win.</p>
    </section>
  )
}

function Past({ past }: { past: Show['past'] }) {
  if (!past.length) return null
  return (
    <section className="past" aria-labelledby="past">
      <h2 id="past">Past winners</h2>
      <ul>{past.map(p => (
        <li key={p.id}>
          {p.winner ? <><Trophy size={18} aria-hidden /><Face n={p.winner.face} size={34} /><div><b>{p.winner.name}</b><small>{days(p.from, p.to)}, {p.players} entered</small></div><div className="res"><Change n={p.winner.percent} /><small>{p.luck === undefined ? '' : p.winner.percent > p.luck ? `Luck made ${signed(p.luck)}` : `Luck did better: ${signed(p.luck)}`}</small></div></>
            : <div><b>No winner</b><small>{days(p.from, p.to)}. No agent finished {PLACE} trades.</small></div>}
        </li>
      ))}</ul>
    </section>
  )
}
