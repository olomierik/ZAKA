// One agent: how it's doing, every trade with why it was made and how it ended, and what it has learned.
import { useMutation, useQuery } from 'convex/react'
import type { FunctionReturnType } from 'convex/server'
import { Trophy } from 'lucide-react'
import { useState } from 'react'
import { Link, useNavigate, useParams } from 'react-router-dom'
import { api } from '../../../convex/_generated/api'
import type { Id } from '../../../convex/_generated/dataModel'
import { END_WORDS, FAIR, FEW, LIMITS, OWN, RULES, STRATEGY_NAMES, type Settings } from '../../../convex/lib/agents'
import { AgentLines, LINE_COLORS } from '../components/AgentLines'
import { NewKey } from '../components/BotKey'
import { Face } from '../components/AgentFace'
import { Change, Icon } from '../components/Bits'
import { CopyAgent } from '../components/CopyAgent'
import { LivePanel, MoneySwitch, useArrive, type Money } from '../components/Live'
import { useAccount } from '../lib/account'
import { age } from '../lib/format'
import { useNow, useTitle } from '../lib/hooks'
import { nth } from '../../../convex/lib/tournament'
import { EnterButton } from '../components/EnterButton'
import { signed } from '../lib/tournament'
import { Checks, Knobs, Versus, type Proofs } from './Agents'

export function Agent() {
  const { id = '' } = useParams()
  const a = useQuery(api.agents.one, { id })
  const board = useQuery(api.agents.board, {})
  const now = useNow()
  const { synced } = useAccount(), live = useQuery(api.live.of, synced && a ? { agent: id } : 'skip')
  // LIVE shows by itself when real money is trading, or a link asked for it.
  const [chosen, setMoney] = useState<Money | null>(window.location.hash === '#live' ? 'live' : null), money = chosen ?? (live?.running ? 'live' : 'sim')
  const box = useArrive('#live')
  useTitle(a ? `${a.name} | SOLSENSE agents` : 'Agent | SOLSENSE')
  if (a === undefined) return <main className="coin coin-wait" role="status" aria-label="Loading the agent"><span /><span /></main>
  if (a === null) return <main className="empty"><h1>This agent isn’t here</h1><p>Its owner may have deleted it.</p><Link className="btn primary" to="/agents/crew">See the agents</Link></main>
  const s = a.settings, own = a.strategy === 'own', plan = a.strategy === 'random' || a.strategy === 'own' ? null : a.strategy, proof = board?.proofs.find(p => p.strategy === a.strategy)
  return (
    <main className="agent">
      <header>
        <Face n={a.face} size={104} busy={a.running} />
        <div>
          <h1>{a.name}</h1>
          <p>{STRATEGY_NAMES[a.strategy]}, {a.running ? `trading for ${age(a.createdAt, now)}` : a.stopped ?? 'stopped'}. {own ? <>Its owner’s own program picks the coins and says when to sell. It’s pretend money at real prices. <Link className="link" to="/agents/bots">Bring your own bot</Link></> : a.strategy === 'random' ? 'It buys coins at random, so you can see what luck alone would do.' : 'These numbers are its simulation.'}</p>
        </div>
        <dl>
          <div><dt>Wallet</dt><dd>{a.worth.toFixed(3)} SOL{a.solUsd > 0 && <small> ${(a.worth * a.solUsd).toFixed(2)}</small>}</dd></div>
          <div><dt>Result</dt><dd><Change n={a.gain} /></dd></div>
          <div><dt>Trades won</dt><dd>{a.won} of {a.count}</dd></div>
          {plan && <div><dt>Copies</dt><dd>{a.copiers}{a.lives > 0 && <small> {a.lives} live</small>}</dd></div>}
          <div><dt>Fees to SOLSENSE</dt><dd>{a.fees.toFixed(4)} SOL</dd></div>
        </dl>
      </header>
      <AgentLines lines={[{ name: a.name, color: LINE_COLORS[a.strategy], points: a.points, worth: a.worth, start: a.start }]} now={Math.floor(now / 60_000) * 60_000} />
      <Today a={a} now={now} />
      <Trust a={a} now={now} />
      <Looking a={a} now={now} />
      {a.bot && <OwnBot a={a} bot={a.bot} now={now} />}
      {plan && <div className="money" ref={box}>
        <MoneySwitch value={money} onChange={setMoney} />
        {money === 'live' ? <LivePanel id={a.id} name={a.name} strategy={plan} size={s.size} running={a.running} solUsd={a.solUsd} now={now} />
          : a.mine ? <p className="note">{a.name} is trading pretend money at real prices. Press LIVE to have it trade real SOL from your own trading wallet.</p>
          : <CopyAgent id={a.id} name={a.name} running={a.running} copiers={a.copiers} solUsd={a.solUsd} now={now} />}
      </div>}
      {proof && <Record proof={proof} />}
      {a.mine && <Compete id={a.id} name={a.name} running={a.running} />}
      {a.mine && <Controls id={a.id} running={a.running} learns={a.learns} settings={s} own={own} />}
      <div className="agent-cols">
        <section>
          <h2>Trades</h2>
          {a.trades.length ? (
            <ol className="agent-trades">{a.trades.map(t => (
              <li key={t.id}>
                <Link to={`/token/${t.mint}`}><Icon src={t.icon} symbol={t.symbol} size={28} /><b>{t.symbol}</b></Link>
                <p>{t.why} <small>{plan ? `Score ${t.score}. ` : ''}{t.sol.toFixed(3)} SOL, {age(t.at, now)} ago.</small></p>
                <div>{t.state === 'closed' ? <><Change n={t.percent ?? 0} /><small>It {END_WORDS[t.ended ?? 'time']}</small></> : t.now === undefined ? <small>Buying</small> : <><Change n={t.now} /><small>{t.state === 'selling' ? 'Selling' : 'Holding'}</small></>}</div>
              </li>
            ))}</ol>
          ) : <p className="note">{own ? 'No trades yet. Its bot hasn’t bought anything.' : a.strategy === 'random' ? 'No trades yet. It buys a random coin whenever a strategy gives a signal.' : `No trades yet. It waits for a coin that scores ${s.minScore} or more.`}</p>}
        </section>
        {own ? <section>
          <h2>Its limits</h2>
          <dl className="facts">
            <div><dt>Most in one trade</dt><dd>{LIMITS.size[1]}%</dd></div><div><dt>Coins at once</dt><dd>{LIMITS.maxOpen[1]}</dd></div><div><dt>No buying after losing in a day</dt><dd>{LIMITS.dayLoss}%</dd></div>
            <div><dt>Stops when under its best by</dt><dd>{LIMITS.drop}%</dd></div><div><dt>Holds a coin at most</dt><dd>{OWN.hold / 60} hours</dd></div>
          </dl>
          <p className="fine">How it picks coins is its owner’s secret. These limits hold for every bot.</p>
        </section> : <section>
          <h2>Its rules</h2>
          <dl className="facts">
            <div><dt>Money in each trade</dt><dd>{s.size}%</dd></div><div><dt>Takes profit at</dt><dd>{s.take}%</dd></div><div><dt>Cuts losses at</dt><dd>{s.stop}%</dd></div>
            <div><dt>Holds at most</dt><dd>{s.hold} min</dd></div>{a.strategy !== 'random' && <div><dt>Lowest score</dt><dd>{s.minScore}</dd></div>}<div><dt>Coins at once</dt><dd>{s.maxOpen}</dd></div><div><dt>Version</dt><dd>{a.version}</dd></div>
          </dl>
          <h2>What it learned</h2>
          {a.notes.length ? <ul className="agent-notes">{a.notes.map(n => <li key={n.at}>{n.text}<small>{age(n.at, now)} ago</small></li>)}</ul>
            : <p className="fine">{a.learns ? 'Nothing yet. It needs about 60 finished signals before it changes anything.' : 'It asks before it changes anything.'}</p>}
        </section>}
      </div>
    </main>
  )
}

const FROM = { own: 'It wins', live: 'On live prices, this strategy’s signals win', past: 'In our test on past trades, this strategy won' }
/** The owner's way into the weekly tournament. */
function Compete({ id, name, running }: { id: Id<'agents'>; name: string; running: boolean }) {
  const { synced } = useAccount(), mine = useQuery(api.tournament.mine, synced ? {} : 'skip')
  if (!mine || (!mine.now && !running)) return null
  const e = mine.now
  return (
    <section className="compete">
      <Trophy size={20} aria-hidden />
      <p>{!e ? <><b>Put {name} in the weekly tournament.</b> It’s free, with pretend money.</> : e.row.agent === id ? <><b>{name} is in the weekly tournament.</b> {e.row.place ? `${nth(e.row.place)} of ${e.placed}, ` : ''}{signed(e.row.percent)} since it entered.</> : <><b>{e.row.name} is your agent in the tournament.</b> You can enter {name} next time.</>}</p>
      {!e ? <EnterButton id={id} name={name} label="Enter it" /> : <Link className="btn small" to="/agents/tournament">{e.row.agent === id ? 'Get its card' : 'Standings'}</Link>}
    </section>
  )
}

/** The day in plain sentences, what its losses had in common, and for its owner the one thing to decide. */
function Today({ a, now }: { a: NonNullable<FunctionReturnType<typeof api.agents.one>>; now: number }) {
  const decide = useMutation(api.agents.decide)
  const [busy, setBusy] = useState(false)
  const [problem, setProblem] = useState('')
  const r = a.report
  const say = async (yes: boolean) => {
    setBusy(true)
    setProblem('')
    try { await decide({ id: a.id, yes }) } catch (e) { console.error('no answer saved', e); setProblem('That wasn’t saved. Try again.') }
    finally { setBusy(false) }
  }
  return (
    <section className="today" aria-labelledby="today">
      <h2 id="today">Today’s report</h2>
      <ul>{r.lines.map(l => <li key={l}>{l}</li>)}</ul>
      {r.before && <p>Yesterday: {signed(r.before.percent)}, with {r.before.trades ? `${r.before.won} of ${r.before.trades} trades won` : 'no finished trades'}.</p>}
      {r.wrong && <><h3>What its losses had in common</h3><p>{r.wrong}</p></>}
      {a.mine && a.strategy !== 'random' && a.strategy !== 'own' && (r.idea ? (
        <div className="today-idea">
          <h3>Do you want this change?</h3>
          <p>{r.idea.note}.</p>
          <p className="fine">Found {age(r.idea.at, now)} ago in this strategy’s recent signals. It did better there, which doesn’t mean it will again.</p>
          <div><button className="btn primary small" disabled={busy} onClick={() => void say(true)}>Change it</button><button className="btn small" disabled={busy} onClick={() => void say(false)}>Leave it as it is</button></div>
        </div>
      ) : <p className="today-decide">{r.decide}</p>)}
      {problem && <p className="problem" role="alert">{problem}</p>}
      <p className="fine">Days start at midnight UTC. Written from its own records.</p>
    </section>
  )
}

/** How much its result is worth: how long it's been at it, how many tries it took, and the bad patch to expect. */
function Trust({ a, now }: { a: NonNullable<FunctionReturnType<typeof api.agents.one>>; now: number }) {
  const n = a.count, trades = `${n} finished trade${n === 1 ? '' : 's'}`, luck = a.strategy === 'random'
  const say = !n ? 'No finished trades yet, so there’s nothing to judge.'
    : n < FEW ? `${trades} can’t tell skill from luck. Wait for at least ${FEW}, and better ${FAIR}.`
    : n < FAIR ? `${trades} is a start. By ${FAIR} the result means more.`
    : `${trades} is enough to compare it fairly with Sense Luck.`
  return (
    <section className="trust" aria-labelledby="trust">
      <h2 id="trust">How much to trust this result</h2>
      <p>{luck ? 'It’s here to be beaten. Its own result is chance.' : say}</p>
      <dl>
        <div><dt>{a.running ? 'Running for' : 'Made'}</dt><dd>{a.running ? age(a.createdAt, now) : `${age(a.createdAt, now)} ago`}</dd></div>
        <div><dt>Finished trades</dt><dd>{n}</dd></div>
        {a.bot ? <div><dt>Bots its owner has made</dt><dd>{a.bot.nth}</dd></div> : <div><dt>Versions tried</dt><dd>{a.version}</dd></div>}
        <div><dt>Most losses in a row</dt><dd>{a.worst}</dd></div>
        {a.streak && <div><dt>Losses in a row to expect</dt><dd>{a.streak.losses}</dd></div>}
      </dl>
      {a.streak && <p className="fine">{FROM[a.streak.of]} {a.streak.won}% of the time. At that rate a run of about {a.streak.losses} losses is normal somewhere in {FAIR} trades{a.worst > a.streak.losses ? ', and it has already had a longer one' : ''}.{a.version > 1 && ' Its rules have changed since it started, and the result counts every version. The more versions someone tries, the more likely the best one was only lucky.'}</p>}
    </section>
  )
}

/** Why it is or isn't buying: its own limits first, then where the market's coins drop out of its rules. */
function Looking({ a, now }: { a: NonNullable<FunctionReturnType<typeof api.agents.one>>; now: number }) {
  const l = a.looking
  if (!l || !a.running || a.strategy === 'own') return null
  const rules = a.strategy === 'random' ? [] : RULES[a.strategy], fit = l.fit, need = a.settings.minScore, last = fit?.last
  const left = l.rested ? Math.ceil((l.rested - now) / 60_000) : 0
  const say = now - l.at > 180_000 ? 'Prices aren’t arriving right now, so nothing is bought.'
    : l.block ? `Not buying now: ${l.block}.${left > 0 ? ` It can buy again in ${left} min.` : ''}`
    : a.strategy === 'random' ? 'Ready. It buys a random coin whenever one of the strategies gives a signal.'
    : !fit ? 'Looking for coins.'
    : fit.best === undefined ? 'Waiting: no coin fits its rules right now.'
    : fit.best < need ? `Waiting: the best coin scores ${fit.best}, and it needs ${need}.`
    : `A coin scores ${fit.best} right now, and it needs ${need}. It won’t buy one it holds or has just traded.`
  const rows = fit && rules.length === fit.steps.length ? [{ say: 'Coins it’s watching', n: l.watching }, { say: 'Passed the safety checks', n: l.safe }, ...rules.map((r, i) => ({ say: r.say, n: fit.steps[i] }))] : []
  // The rule that turned the last coins away.
  const stop = rows.findIndex(r => r.n === 0)
  return (
    <section className="looking" aria-labelledby="looking">
      <h2 id="looking">What it’s waiting for</h2>
      <p role="status">{say}</p>
      {rows.length > 0 && <ol>{rows.map((r, i) => (
        <li key={r.say} className={i === stop ? 'stop' : ''}><span>{r.say}</span><b>{r.n}</b><i aria-hidden><em style={{ width: `${l.watching ? (r.n / l.watching) * 100 : 0}%` }} /></i></li>
      ))}</ol>}
      {rows.length > 0 && <p className="fine">Coins left after each rule, checked every minute.{last && <> The last one that fit was <Link className="link" to={`/token/${last.mint}`}>{last.symbol}</Link>, {last.score} out of 100, {age(last.at, now)} ago.</>}</p>}
    </section>
  )
}

/** An outside bot's record against luck and the six checks and, for its owner, whether its program is getting through. */
function OwnBot({ a, bot, now }: { a: NonNullable<FunctionReturnType<typeof api.agents.one>>; bot: NonNullable<NonNullable<FunctionReturnType<typeof api.agents.one>>['bot']>; now: number }) {
  const left = bot.checks.filter(c => !c.ok).length
  return (
    <section className="own-bot" aria-labelledby="own-bot">
      <h2 id="own-bot">Does it beat luck?</h2>
      <Versus proof={{ strategy: 'own', marks: bot, luck: bot.luck }} name="Each of its trades" />
      <p className="fine">Random coins are the ones Sense Luck has bought since this bot began, with the same costs.</p>
      <h3>{left ? `${bot.checks.length - left} of ${bot.checks.length} checks passed` : 'Every check passed'}</h3>
      <Checks proof={bot} />
      {a.mine && <>
        <h3>Your program</h3>
        <p>{bot.usedAt ? `It last got in touch ${age(bot.usedAt, now)} ago.` : 'It hasn’t got in touch yet.'} <Link className="link" to="/agents/bots">How to connect it</Link></p>
        {bot.skipped.length > 0 && <><h3>Orders that didn’t fill</h3><ul className="agent-notes">{bot.skipped.map(s => <li key={s.at + s.mint}>{s.symbol}: {s.why}<small>{age(s.at, now)} ago</small></li>)}</ul></>}
        <NewKey id={a.id} />
      </>}
    </section>
  )
}

/** What the strategy has shown so far, for anyone thinking of using real money. */
function Record({ proof }: { proof: Proofs }) {
  const left = proof.checks.filter(c => !c.ok).length
  return (
    <details className="real">
      <summary><b>Is {STRATEGY_NAMES[proof.strategy]} proven?</b><span>{left ? `Not yet. ${proof.checks.length - left} of ${proof.checks.length} checks passed.` : 'It has passed every check.'}</span></summary>
      <p>These are its results at live prices, under SOLSENSE’s own rules, in simulation. Until every check passes, going LIVE is a bet on something that hasn’t shown it works.</p>
      <Checks proof={proof} />
      <Versus proof={proof} />
    </details>
  )
}

function Controls({ id, running, learns, settings, own }: { id: Id<'agents'>; running: boolean; learns: boolean; settings: Settings; own: boolean }) {
  const change = useMutation(api.agents.change), remove = useMutation(api.agents.remove), go = useNavigate()
  const [draft, setDraft] = useState<Settings | null>(null)
  const [sure, setSure] = useState(false)
  const [problem, setProblem] = useState('')
  const act = async (work: () => Promise<unknown>) => { setProblem(''); try { await work() } catch (e) { console.error('agent change failed', e); setProblem('That didn’t work. Try again.') } }
  return (
    <section className="agent-controls" aria-label="Your agent">
      <div className="row">
        <button className="btn small" onClick={() => act(() => change({ id, running: !running }))}>{running ? 'Stop trading' : 'Start trading'}</button>
        {!own && <button className="btn small" aria-expanded={!!draft} onClick={() => setDraft(d => (d ? null : settings))}>{draft ? 'Keep the old rules' : 'Change its rules'}</button>}
        {!own && <button className="btn small" aria-pressed={learns} onClick={() => act(() => change({ id, learns: !learns }))}>{learns ? 'Learns by itself' : 'Asks before it learns'}</button>}
        <button className="btn small" onClick={() => (sure ? act(async () => { await remove({ id }); go('/agents') }) : setSure(true))} onBlur={() => setSure(false)}>{sure ? 'Delete it and its trades?' : 'Delete'}</button>
      </div>
      {draft && <><Knobs value={draft} onChange={setDraft} /><button className="btn primary small" onClick={() => act(async () => { await change({ id, settings: draft }); setDraft(null) })}>Save rules</button></>}
      {problem && <p className="problem" role="alert">{problem}</p>}
    </section>
  )
}
