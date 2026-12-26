// The control room: five agents at work in simulation, and the way to have their trades made with real SOL. Everything that moves here is something an agent really
// did in the last minute; nothing is staged.
import { useMutation, useQuery } from 'convex/react'
import type { FunctionReturnType } from 'convex/server'
import { ArrowRight, Check, Dices, Plug, Trophy } from 'lucide-react'
import { useEffect, useMemo, useRef, useState, type CSSProperties } from 'react'
import { Link, useNavigate, useSearchParams } from 'react-router-dom'
import { api } from '../../../convex/_generated/api'
import { alone, FEW, LIMITS, PASS, PROFIT_FEE, STARTS, STRATEGIES, STRATEGY_NAMES, type Plan, type Settings, type Strategy } from '../../../convex/lib/agents'
import { MOOD_WORDS } from '../../../convex/lib/agentsReport'
import { DEFAULTS, MOOD_TEST, RECORD, SLOW, TESTED_ON } from '../../../convex/lib/agentsSettings'
import { AgentLines, LINE_COLORS } from '../components/AgentLines'
import { Bot, CREW, Face, type Who } from '../components/AgentFace'
import { Change, Icon } from '../components/Bits'
import { MyCopies, StartWith } from '../components/CopyAgent'
import { LiveRoom, MoneySwitch } from '../components/Live'
import { signIn, useAccount } from '../lib/account'
import { age, percent } from '../lib/format'
import { useNow, useTitle } from '../lib/hooks'
import { signed, timeLeft } from '../lib/tournament'

type Room = NonNullable<FunctionReturnType<typeof api.agents.room>>
type Entry = Room['log'][number]

const PLANS: Record<Plan, string> = {
  momentum: 'Buys coins that are shooting up. Exciting, and the worst in our tests.',
  rebound: 'Buys coins worth $1 million or more after a small dip, once they stop falling.',
  trend: 'Buys bigger coins that climb slowly, without a spike.',
  scalp: 'Buys busy coins worth $3 million or more while they dip, then sells at your target.',
}

export function Agents() {
  useTitle('Trading agents | SOLSENSE')
  const room = useQuery(api.agents.room, {})
  const board = useQuery(api.agents.board, {})
  const now = useNow(1_000)
  const late = room ? now - room.at > 180_000 : false
  const [params, setParams] = useSearchParams(), live = params.has('live')
  return (
    <main className="agents">
      <header className="agents-head">
        <div>
          <h1>Five agents. One control room.</h1>
          <p>{live ? <>Follow an agent with <b>real SOL</b>, from a trading wallet that’s yours. Each time it buys or sells, so do you.</> : <>They hunt Solana coins day and night, and trade them with <b>pretend SOL</b> at real prices, so you can see how they do before you risk real money.</>}</p>
          <MoneySwitch value={live ? 'live' : 'sim'} onChange={m => setParams(m === 'live' ? { live: '' } : {}, { replace: true })} />
        </div>
        <p className={'agents-pulse' + (late ? ' late' : '')} role="status">
          <i />{!room ? 'Starting up' : late ? `Paused. Last looked ${age(room.at, now)} ago` : `Working. Last looked ${age(room.at, now)} ago`}
        </p>
      </header>
      {!live && <Invite />}
      {!live && <Link className="invite" to="/agents/bots"><Plug size={20} aria-hidden /><span><b>Have your own bot?</b> Let it trade pretend money here and see if it beats luck.</span><em>Bring your bot<ArrowRight size={15} /></em></Link>}
      {live && <LiveRoom />}
      <Floor room={room ?? undefined} />
      <div className="agents-mid">
        <Wallets board={board} now={now} />
        <Feed log={room?.log} now={now} />
      </div>
      <Proof board={board} />
      <Link className="invite" to="/desk"><Plug size={20} aria-hidden /><span><b>The multi-market desk.</b> Seven local agents on paper: Robinhood Chain, stock coins, crypto majors and forex.</span><em>Open the desk<ArrowRight size={15} /></em></Link>
      <Risks />
      <Ranking board={board} live={live} now={now} />
      <Make ready={!!room && !!board} />
    </main>
  )
}

/** The tournament that's on, in one line. */
function Invite() {
  const t = useQuery(api.tournament.show, {}), now = useNow()
  if (!t || now >= t.to) return null
  const first = t.rows.find(r => r.place === 1)
  return (
    <Link className="invite" to="/agents/tournament">
      <Trophy size={20} aria-hidden />
      <span><b>Weekly tournament.</b> {first ? <>{first.name} leads with {signed(first.percent)}.</> : 'First place is still open.'} Ends in {timeLeft(t.to - now)}.</span>
      <em>See it and enter<ArrowRight size={15} /></em>
    </Link>
  )
}

// ── The floor ────────────────────────────────────────────────────────

const STEP = 1_100
/** New log lines, one at a time, in the order they happened. A minute's work arrives together; this only spaces it out. */
function usePlay(log: Entry[] | undefined) {
  const seen = useRef<Set<string> | null>(null)
  const queue = useRef<Entry[]>([])
  const [active, setActive] = useState<Entry | null>(null)
  const [last, setLast] = useState<Partial<Record<Who, Entry>>>({})
  useEffect(() => {
    if (!log) return
    if (!seen.current) {
      seen.current = new Set(log.map(l => l.id))
      const first: Partial<Record<Who, Entry>> = {}
      for (const l of log) first[l.who] ??= l
      setLast(first)
      return
    }
    const order: Who[] = ['guard', 'analyst', 'risk', 'trader']
    const fresh = log.filter(l => !seen.current!.has(l.id)).sort((a, b) => a.at - b.at || order.indexOf(a.who) - order.indexOf(b.who))
    fresh.forEach(l => seen.current!.add(l.id))
    // A tab left in the background comes back to the newest, not to an hour of them.
    queue.current = [...queue.current, ...fresh].slice(-24)
  }, [log])
  useEffect(() => {
    const timer = setInterval(() => {
      const next = queue.current.shift()
      setActive(next ?? null)
      if (next) setLast(l => ({ ...l, [next.who]: next }))
    }, STEP)
    return () => clearInterval(timer)
  }, [])
  return { active, last }
}

function Floor({ room }: { room?: Room }) {
  const { active, last } = usePlay(room?.log)
  // Scout has no line of its own in the log: it works the moment a new look at the market arrives.
  const [looking, setLooking] = useState(false)
  useEffect(() => {
    if (!room?.at) return
    setLooking(true)
    const timer = setTimeout(() => setLooking(false), 2_600)
    return () => clearTimeout(timer)
  }, [room?.at])
  const t = room?.today
  const count: Record<Who, [number, string]> = {
    scout: [t?.looks ?? 0, 'looks at the market today'], guard: [t?.refused ?? 0, 'refusals today'], analyst: [t?.signals ?? 0, 'signals today'], risk: [t?.vetoes ?? 0, 'vetoes today'], trader: [(t?.buys ?? 0) + (t?.sells ?? 0), 'orders filled today'],
  }
  const idle: Record<Who, string> = {
    scout: room ? `Watching ${room.watching} coins right now.${room.mood ? ` The market is ${MOOD_WORDS[room.mood.mood]}: ${room.mood.up}% of them are up this hour.` : ''}` : 'Looking for coins…', guard: room ? `${room.refusedNow} of ${room.watching} refused right now` : 'Waiting for coins…',
    analyst: 'No setup worth a trade yet', risk: 'Nothing to decide yet', trader: 'No orders yet',
  }
  return (
    <ol className="floor" aria-label="The five agents">
      {CREW.map(({ who, name, role, job, never }) => {
        const e = who === 'scout' ? undefined : last[who], busy = who === 'scout' ? looking : active?.who === who
        return (
          <li key={who} className={`station s-${who}` + (busy ? ' busy' : '')}>
            <div className="station-bot"><Bot who={who} busy={busy} /></div>
            <div className="station-who"><h2>{name}</h2><p>{role}</p></div>
            <p className="station-job">{job}<span>{never}</span></p>
            <div className="station-say" key={e?.id ?? idle[who]}>
              {e?.symbol && <Link to={`/token/${e.mint}`}><Icon src={e.icon} symbol={e.symbol} size={18} />{e.symbol}</Link>}
              <span className={e?.tone}>{e?.text ?? idle[who]}</span>
            </div>
            <p className="station-count"><b>{count[who][0].toLocaleString('en-US')}</b> {count[who][1]}</p>
          </li>
        )
      })}
    </ol>
  )
}

// ── Wallets and the feed ─────────────────────────────────────────────

type Board = FunctionReturnType<typeof api.agents.board>
function Wallets({ board, now }: { board?: Board; now: number }) {
  // The line is redrawn once a minute, not every second.
  const minute = Math.floor(now / 60_000) * 60_000
  const lines = useMemo(() => board?.house.map(a => ({ name: STRATEGY_NAMES[a.strategy], color: LINE_COLORS[a.strategy], points: a.points, worth: a.worth, start: a.start })) ?? [], [board])
  const open = board?.house.flatMap(a => a.open.map(t => ({ ...t, strategy: a.strategy }))) ?? []
  return (
    <section className="agents-wallets" aria-labelledby="wallets">
      <h2 id="wallets">Their wallets</h2>
      {!board ? <p className="note" role="status">Loading the wallets…</p> : !board.house.length ? <p className="note">The agents haven’t been given their pretend SOL yet.</p> : (
        <>
          <AgentLines lines={lines} now={minute} />
          <table className="agents-table">
            <thead><tr><th scope="col">Agent</th><th scope="col">Result</th><th scope="col">Trades</th><th scope="col">Won</th></tr></thead>
            <tbody>{board.house.map(a => (
              <tr key={a.id}>
                <th scope="row"><Link to={`/agents/${a.id}`}><Face n={a.face} size={30} />{a.name}</Link></th>
                <td><Change n={a.gain} /></td><td>{a.trades}</td><td>{a.trades ? `${Math.round((a.won / a.trades) * 100)}%` : '–'}</td>
              </tr>
            ))}</tbody>
          </table>
          <h3>Holding now</h3>
          {open.length ? <ul className="holding">{open.map(t => (
            <li key={t.id}><Link to={`/token/${t.mint}`}><Icon src={t.icon} symbol={t.symbol} size={24} /><b>{t.symbol}</b></Link><span>{t.sol.toFixed(3)} SOL, {STRATEGY_NAMES[t.strategy].toLowerCase()}</span>{t.now === undefined ? <em>Buying</em> : <Change n={t.now} />}</li>
          ))}</ul> : <p className="note">Nothing. They wait until a coin passes every check.</p>}
        </>
      )}
    </section>
  )
}

const ROLE = Object.fromEntries(CREW.map(c => [c.who, c.name])) as Record<Who, string>
function Feed({ log, now }: { log?: Entry[]; now: number }) {
  return (
    <section className="agents-feed" aria-labelledby="feed">
      <h2 id="feed">Live log</h2>
      {!log ? <p className="note" role="status">Waiting for the first line…</p> : (
        <ol tabIndex={0} aria-label="What the agents did, newest first">
          {log.map(l => (
            <li key={l.id}>
              <time dateTime={new Date(l.at).toISOString()}>{age(l.at, now)}</time><b className={`w-${l.who}`}>{ROLE[l.who]}</b>
              <p>{l.symbol && <><Link to={`/token/${l.mint}`}>{l.symbol}</Link>. </>}<span className={l.tone}>{l.text}</span>{l.agent && <small> for {l.agent}</small>}</p>
            </li>
          ))}
        </ol>
      )}
    </section>
  )
}

// ── What they've shown ──────────────────────────────────────────────────

export type Proofs = NonNullable<Board>['proofs'][number]
/** What a strategy has shown on live prices, against what it must show before it's called proven. */
export function Checks({ proof }: { proof: Pick<Proofs, 'checks'> }) {
  return (
    <ul className="checks">
      {proof.checks.map(c => <li key={c.what} className={c.ok ? 'ok' : ''}><i aria-hidden>{c.ok && <Check size={13} strokeWidth={3} />}</i><span>{c.what}</span><b>{c.now}</b><span className="sr">{c.ok ? 'passed' : 'not yet'}</span></li>)}
    </ul>
  )
}

/** The strategy's average trade beside a random coin's, under the same rules. */
type Beside = { strategy: Strategy; marks: { trades: number; percent: number }; luck: { trades: number; percent: number } }
export function Versus({ proof: { strategy, marks: m, luck }, name = STRATEGY_NAMES[strategy] }: { proof: Beside; name?: string }) {
  if (!m.trades || !luck.trades) return <p className="versus">Against luck: not enough finished trades yet.</p>
  const few = Math.min(m.trades, luck.trades) < PASS.trades, count = (n: number) => `${n} trade${n === 1 ? '' : 's'}`
  return (
    <p className="versus">
      <span>{name} <Change n={m.percent} /> <small>{count(m.trades)}</small></span><span>Random coins <Change n={luck.percent} /> <small>{count(luck.trades)}</small></span>
      <b>{few ? 'Too few trades to call it.' : m.percent <= luck.percent ? 'No better than luck so far.' : m.percent > 0 ? 'It beats luck so far.' : 'It loses less than luck, but it still loses.'}</b>
    </p>
  )
}

function Proof({ board }: { board?: Board }) {
  return (
    <section className="proof" aria-labelledby="proof">
      <div className="proof-head">
        <h2 id="proof">{board?.proofs.some(p => p.passed) ? 'What each strategy has proven' : 'None of them is proven yet'}</h2>
        <p>Each strategy is judged on every signal it gives at live prices, after trading costs. We call it proven when it passes all six checks. Look here before you go LIVE.</p>
        <p>Each one is also measured against luck: a random coin bought at the same minute and sold by the same rules.</p>
      </div>
      {!board ? <p className="note" role="status">Loading the results…</p> : (
        <ol className="locks">
          {board.proofs.map(p => {
            const done = p.checks.filter(c => c.ok).length
            return (
              <li key={p.strategy} style={{ '--of': LINE_COLORS[p.strategy] } as CSSProperties}>
                <h3>{STRATEGY_NAMES[p.strategy]}</h3>
                <p className="lock">{p.passed ? 'Proven: every check passed' : `Not proven. ${done} of ${p.checks.length} passed`}</p>
                <Checks proof={p} />
                <Versus proof={p} />
              </li>
            )
          })}
        </ol>
      )}
      <details className="proof-past">
        <summary>How they did on past trades</summary>
        <p>We also replayed {(TESTED_ON.trades / 1e6).toFixed(1)} million real trades from {TESTED_ON.day}. After costs, Momentum and Steady trend lost money on the other half of the coins. Dip rebound made a little, but on only {RECORD.rebound.trades} trades. Quick scalp did best, on only {RECORD.scalp.trades}, and we found it by searching that same day. Both are far too few to trust.</p>
        <table className="agents-table">
          <thead><tr><th scope="col">Strategy</th><th scope="col">Trades</th><th scope="col">Won</th><th scope="col">Average trade</th></tr></thead>
          <tbody>{STRATEGIES.map(s => <tr key={s}><th scope="row"><i style={{ background: LINE_COLORS[s] }} />{STRATEGY_NAMES[s]}</th><td>{RECORD[s].trades}</td><td>{RECORD[s].won}%</td><td><Change n={RECORD[s].percent} /></td></tr>)}</tbody>
        </table>
        <p>We tested slower rules too, on hourly prices of {SLOW.coins} bigger Solana coins since {SLOW.since}: buying breakouts, dips, crashes and steady climbs, and holding for days. We tried {SLOW.rules} of them. The ones that did best up to March 2025 all lost or only broke even after it, counted in SOL and after costs, so none is offered here.</p>
        <p>And we tried changing strategy with the market’s mood, quarter by quarter since {MOOD_TEST.since}, on prices the rules hadn’t seen. Switching lost {Math.abs(MOOD_TEST.switching)}% a trade, and staying with one strategy lost {Math.abs(MOOD_TEST.staying)}%. So Scout tells you the mood, and nobody trades on it.</p>
        <p className="fine">Trades from <a className="link" href="https://huggingface.co/datasets/pumpdatafun/pump-fun-trades-sample" target="_blank" rel="noopener noreferrer">pumpdata.fun’s free day</a>, CC BY 4.0. Settings were picked on half the coins and judged on the other half, except Quick scalp’s, which count both.</p>
      </details>
    </section>
  )
}

const RISKS: [string, string][] = [
  ['The strategies may not work', 'None has passed all six checks. That’s why every result here is shown next to luck, and why agents start with pretend money.'],
  ['A good start can be luck', `Under ${FEW} finished trades a result says almost nothing. The page of each agent tells you how much to trust it.`],
  ['A coin can fall faster than an agent can sell', `They look once a minute, so a stop at 25% can end at 60%. One trade never takes more than ${LIMITS.size[1]}% of the money, and an agent ${LIMITS.drop}% under its best stops itself.`],
  ['Prices can be wrong or missing', 'A price that jumps past belief is looked at again before anyone trades on it. A minute that arrives late is thrown away.'],
  ['The crew can go down', 'Nobody sells for you while it’s down. When it’s back, old orders are cancelled and open trades are sold at the price of that moment, not the one you hoped for.'],
]
/** What can go wrong, in plain words, and what's done about it. */
function Risks() {
  return (
    <section className="fails" aria-labelledby="fails">
      <h2 id="fails">How this could fail</h2>
      <dl>{RISKS.map(([what, so]) => <div key={what}><dt>{what}</dt><dd>{so}</dd></div>)}</dl>
    </section>
  )
}

function Ranking({ board, live, now }: { board?: Board; live: boolean; now: number }) {
  return (
    <section className="ranking" aria-labelledby="ranking">
      <h2 id="ranking">Best agents</h2>
      <p>{live ? 'Go LIVE with any of them and your trading wallet makes the same trades with real SOL. These results are from simulation.' : 'Copy any of them and your own wallet makes the same trades, with pretend money.'} Ranked by how far each one is from its start, so a $10 agent can beat a $100 one. Sense Luck buys coins at random. An agent that can’t stay ahead of it isn’t worth following. With fewer than {FEW} trades, any place here can be luck.</p>
      <MyCopies />
      {!board ? <p className="note" role="status">Loading the ranking…</p> : (
        <div className="table-wrap"><table className="agents-table">
          <thead><tr><th scope="col">Place</th><th scope="col">Agent</th><th scope="col">Strategy</th><th scope="col">Result</th><th scope="col">Trades</th><th scope="col">Won</th><th scope="col">Running</th><th scope="col">Versions</th><th scope="col">Copies</th><th scope="col"><span className="sr">Copy it</span></th></tr></thead>
          <tbody>{board.best.map((a, i) => (
            <tr key={a.id}><td>{i + 1}</td><th scope="row"><Link to={`/agents/${a.id}`}><Face n={a.face} size={30} />{a.name}{a.house && <small>SOLSENSE</small>}{!a.running && <small>Stopped</small>}</Link></th>
              <td>{STRATEGY_NAMES[a.strategy]}</td><td><Change n={a.gain} /></td><td>{a.trades}</td><td>{a.trades ? `${Math.round((a.won / a.trades) * 100)}%` : '–'}</td>
              <td>{a.running ? age(a.createdAt, now) : '–'}</td><td>{a.version}</td>
              <td>{alone(a.strategy) ? '–' : a.copiers}</td><td>{a.running && !alone(a.strategy) && (live ? <Link className="btn small" to={`/agents/${a.id}#live`} aria-label={`Go live with ${a.name}`}>Go LIVE</Link> : <Link className="btn small" to={`/agents/${a.id}#copy`} aria-label={`Copy ${a.name}`}>Copy</Link>)}</td></tr>
          ))}</tbody>
        </table></div>
      )}
    </section>
  )
}

// ── Making one ───────────────────────────────────────────────────────

const KNOBS: { key: 'size' | 'take' | 'stop' | 'hold' | 'minScore'; label: string; unit: string }[] = [
  { key: 'size', label: 'Money in each trade', unit: '%' }, { key: 'take', label: 'Take the profit at, after costs', unit: '%' }, { key: 'stop', label: 'Cut the loss at', unit: '%' },
  { key: 'hold', label: 'Hold at most', unit: ' min' }, { key: 'minScore', label: 'Lowest score to trade', unit: '/100' },
]
export function Knobs({ value, onChange }: { value: Settings; onChange: (s: Settings) => void }) {
  return (
    <div className="knobs">
      {KNOBS.map(({ key, label, unit }) => (
        <label key={key}><span>{label} <b>{value[key]}{unit}</b></span><input type="range" min={LIMITS[key][0]} max={LIMITS[key][1]} step={key === 'hold' ? 5 : 1} value={value[key]} onChange={e => onChange({ ...value, [key]: Number(e.target.value) })} /></label>
      ))}
    </div>
  )
}

const anyFace = () => Math.floor(Math.random() * 1000)
function Make({ ready }: { ready: boolean }) {
  // Links from the tournament lead straight here, once what's above has its full height.
  const here = useRef<HTMLElement>(null)
  useEffect(() => { if (ready && window.location.hash === '#make') here.current?.scrollIntoView() }, [ready])
  const { signedIn, synced } = useAccount()
  const mine = useQuery(api.agents.mine, synced ? {} : 'skip')
  const create = useMutation(api.agents.create)
  const go = useNavigate()
  const [name, setName] = useState('')
  const [face, setFace] = useState(anyFace)
  const [settings, setSettings] = useState<Settings>(DEFAULTS.rebound)
  const [learns, setLearns] = useState(true)
  const [usd, setUsd] = useState<(typeof STARTS)[number]>(STARTS[0])
  const [problem, setProblem] = useState('')
  const [busy, setBusy] = useState(false)
  const submit = async () => {
    if (!signedIn) { signIn(); return }
    if (!synced) { setProblem('Still signing you in. Try again in a moment.'); return }
    setBusy(true)
    setProblem('')
    try {
      const r = await create({ name, face, settings, learns, usd })
      if (r.id) go(`/agents/${r.id}`)
      else setProblem(r.problem ?? 'It wasn’t made. Try again.')
    } catch (e) {
      console.error('agent not made', e)
      setProblem('It wasn’t made. Check your connection and try again.')
    } finally { setBusy(false) }
  }
  return (
    <section className="make" id="make" ref={here} aria-labelledby="make-title">
      <div className="make-face">
        <Face n={face} size={168} busy />
        <button type="button" className="btn small" onClick={() => setFace(anyFace())}><Dices size={16} />Another look</button>
      </div>
      <form onSubmit={e => { e.preventDefault(); void submit() }}>
        <h2 id="make-title">Make your own agent</h2>
        <p>It starts in simulation, with pretend money and the crew’s help, and trades around the clock, even with this page closed. You can switch it to LIVE on its page. Or <Link to="/agents/connect">let your own AI make it</Link>.</p>
        {!!mine?.length && <ul className="mine" aria-label="Your agents">{mine.map(a => <li key={a.id}><Link to={`/agents/${a.id}`}><Face n={a.face} size={34} /><b>{a.name}</b><Change n={a.gain} /><ArrowRight size={15} /></Link></li>)}</ul>}
        <label className="field">Name<input value={name} onChange={e => setName(e.target.value)} maxLength={20} placeholder="Night Owl" autoComplete="off" required /></label>
        <fieldset className="plans">
          <legend>Strategy</legend>
          {STRATEGIES.map(s => (
            <label key={s} className={settings.strategy === s ? 'on' : ''}>
              <input type="radio" name="strategy" checked={settings.strategy === s} onChange={() => setSettings(DEFAULTS[s])} />
              <b>{STRATEGY_NAMES[s]}</b><span>{PLANS[s]}</span><small>In our tests: {percent(RECORD[s].percent)} a trade, over {RECORD[s].trades}</small>
            </label>
          ))}
        </fieldset>
        <StartWith value={usd} onChange={setUsd} name="usd" />
        <details><summary>Change its rules</summary><Knobs value={settings} onChange={setSettings} /></details>
        <label className="tick"><input type="checkbox" checked={learns} onChange={e => setLearns(e.target.checked)} /><span><b>Let it learn.</b> Once a day it may change when it sells, if that did better on newer signals. Your profit target stays yours. With this off, it asks you first.</span></label>
        {problem && <p className="problem" role="alert">{problem}</p>}
        <button className="btn primary" disabled={busy}>{busy ? 'Making it…' : signedIn ? 'Make this agent' : 'Sign in to make it'}</button>
        <p className="fine">SOLSENSE keeps {PROFIT_FEE}% of the profit on each winning trade, pretend in simulation and real when LIVE. No agent can touch your everyday wallet.</p>
      </form>
    </section>
  )
}
