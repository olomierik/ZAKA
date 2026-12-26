// Mission control: the seven local agents, live or replay feeds, and the proof gate.
import { useQuery } from 'convex/react'
import { useEffect, useMemo, useRef, useState } from 'react'
import { Link, useLocation } from 'react-router-dom'
import { api } from '../../../convex/_generated/api'
import type { Facts } from '../../../convex/lib/standard'
import {
  expectancy, maxDrawdown, metricsOf, nextReplay, openDesk, profitFactor, proofGate, runWalkForward, sharpe, step,
  STRATEGY_LABEL, type ClosedTrade, type CoordinationEvent, type MarketKind, type Position, type Role, type Scenario, type StrategyId,
  loadCopy, mirrorDesk, saveCopy, type CopyState,
} from '../../core'
import { scenarioQuote } from '../../core/feeds'
import { AgentChart } from '../components/AgentChart'
import { BrokerHub } from '../components/BrokerHub'
import { CopyVaults } from '../components/CopyVaults'
import { useLaunches, useTitle } from '../lib/hooks'
import { loadForex, loadMajors, loadMemes, replaySlice } from '../lib/deskFeeds'
import type { Bar, Quote } from '../../core/types'

const NODES: { role: Role; name: string; job: string }[] = [
  { role: 'ingest', name: 'Ingest', job: 'Normalizes snapshots, spreads and order flow.' },
  { role: 'guard', name: 'Safety Guard', job: 'Fails closed when a check is missing or bad.' },
  { role: 'regime', name: 'Regime', job: 'Trend, range, shock or illiquid.' },
  { role: 'strategy', name: 'Strategy desk', job: 'Session, reversion, orderflow, trend, Sense Luck.' },
  { role: 'risk', name: 'Risk', job: 'Protections, 2–5% size, staged exits.' },
  { role: 'execution', name: 'Execution', job: 'Paper fills with fee, slip and latency.' },
  { role: 'allocator', name: 'Allocator', job: 'Thompson weights and shadow promotion.' },
]

type Filter = 'all' | MarketKind
type Verdict = 'all' | 'approved' | 'blocked' | 'adapting'

export function Mission() {
  const { pathname } = useLocation()
  const copyRoute = pathname === '/copy' || pathname === '/agents/copy'
  useTitle(copyRoute ? 'Copy vaults | SOLSENSE' : 'Mission control | SOLSENSE')
  useEffect(() => { if (copyRoute) setView('copy') }, [copyRoute])
  const hist = useRef(new Map<string, Bar[]>())
  const replayHist = useRef(new Map<string, Bar[]>())
  const desk = useRef(openDesk())
  const warmed = useRef(false)
  if (!warmed.current) {
    warmed.current = true
    for (let i = 0; i < 4; i++) step(desk.current, nextReplay(replayHist.current, 'all', i, false), 40 + i)
  }
  const [bookTab, setBookTab] = useState<'all' | 'open' | 'closed'>('all')
  const launches = useLaunches()
  const [tick, setTick] = useState(0)
  const [run, setRun] = useState(true)
  const [speed, setSpeed] = useState(1)
  const [market, setMarket] = useState<Filter>('all')
  const [scenario, setScenario] = useState<Scenario>('none')
  const [scenarioNote, setScenarioNote] = useState('')
  const [shockLog, setShockLog] = useState<CoordinationEvent[]>([])
  const pendingShock = useRef<Scenario>('none')
  const [agent, setAgent] = useState<'all' | Role>('all')
  const [verdict, setVerdict] = useState<Verdict>('all')
  const [pick, setPick] = useState<CoordinationEvent | null>(null)
  const [node, setNode] = useState<Role | null>(null)
  const [liveQuotes, setLiveQuotes] = useState<Quote[] | null>(null)
  const [wf, setWf] = useState<ReturnType<typeof runWalkForward> | null>(null)
  const [view, setView] = useState<'copy' | 'desk'>('copy')
  const [copy, setCopy] = useState<CopyState>(() => loadCopy())
  const copyRef = useRef(copy)
  copyRef.current = copy
  const [, bump] = useState(0)

  const mints = useMemo(() => (liveQuotes ?? []).filter(q => q.mint).map(q => q.mint!).slice(0, 3), [liveQuotes])
  const c0 = useQuery(api.check.report, mints[0] ? { chain: 'solana', address: mints[0] } : 'skip')
  const c1 = useQuery(api.check.report, mints[1] ? { chain: 'solana', address: mints[1] } : 'skip')
  const c2 = useQuery(api.check.report, mints[2] ? { chain: 'solana', address: mints[2] } : 'skip')

  useEffect(() => {
    if (!run) return
    const id = window.setInterval(() => setTick(n => n + 1), Math.max(280, 1100 / speed))
    return () => clearInterval(id)
  }, [run, speed])

  useEffect(() => {
    let gone = false
    const pull = async () => {
      const checks: Record<string, Facts | null | undefined> = {}
      for (const [i, mint] of mints.entries()) {
        const r = [c0, c1, c2][i]
        if (r && 'facts' in r) checks[mint] = r.facts
      }
      const [maj, fx, meme] = await Promise.all([
        loadMajors(hist.current),
        loadForex(hist.current),
        loadMemes(hist.current, launches?.rows, checks),
      ])
      if (gone) return
      const replay = nextReplay(replayHist.current, 'all', tick, false)
      const live = [...maj.quotes, ...fx.quotes, ...meme.quotes]
      const merged: Quote[] = []
      for (const kind of ['meme', 'forex', 'major'] as MarketKind[]) {
        const got = live.filter(q => q.market === kind)
        merged.push(...(got.length ? got : replaySlice(replay, kind)))
      }
      desk.current.feeds.major = maj.status
      desk.current.feeds.forex = fx.status
      desk.current.feeds.meme = meme.status
      setLiveQuotes(merged)
    }
    pull().catch(() => { if (!gone) setLiveQuotes(null) })
    return () => { gone = true }
  }, [tick, market, scenario, launches?.updatedAt, c0, c1, c2])

  useEffect(() => {
    const quotes = liveQuotes?.length ? liveQuotes : nextReplay(replayHist.current, 'all', tick, false)
    const held = desk.current.book.positions
    const carried = desk.current.last.filter(q => held.some(p => p.symbol === q.symbol) && !quotes.some(x => x.symbol === q.symbol))
    const mergedQuotes = quotes.map(q => {
      const p = held.find(x => x.symbol === q.symbol)
      const prev = desk.current.last.find(x => x.symbol === q.symbol)
      if (p && prev && p.entry > 0 && Math.abs(q.price / p.entry - 1) > 0.25) return prev
      return q
    })
    const bookQuotes = carried.length ? [...mergedQuotes, ...carried] : mergedQuotes
    const shock = pendingShock.current
    const shocked = shock === 'none' ? bookQuotes : bookQuotes.map(q => {
      if (shock === 'rug') return q.market === 'meme' ? scenarioQuote(q, 'rug') : q
      if (shock === 'spread') return q.market === 'forex' || q.market === 'major' ? scenarioQuote(q, 'spread') : q
      return scenarioQuote(q, 'shock')
    })
    step(desk.current, shocked, 40 + tick)
    if (shock !== 'none') {
      pendingShock.current = 'none'
      setShockLog(desk.current.events.filter(e => e.role === 'guard' && e.status === 'blocked').slice(-8))
      setScenarioNote(shock === 'rug' ? 'Rug-pull drain applied: meme pools thinned and freeze authority marked live.' : shock === 'spread' ? 'Spread spike applied: Guard should refuse the widened forex and major quotes.' : 'Volatility shock applied: Guard and Regime should treat the last bar as a shock.')
      setScenario('none')
    }
    const nextCopy = mirrorDesk(copyRef.current, desk.current.fills, shocked, tick, desk.current.startCash)
    copyRef.current = nextCopy
    setCopy(nextCopy)
    saveCopy(nextCopy)
    bump(n => n + 1)
  }, [liveQuotes, tick, market, scenario])

  const d = desk.current
  const events = d.events
  const lastByRole = useMemo(() => {
    const m = new Map<string, CoordinationEvent>()
    for (const e of events) m.set(e.role, e)
    return m
  }, [events, tick])
  const pnls = d.book.closed.map(t => t.pnl)
  const luck = d.luck.closed.map(t => t.pnl)
  const gate = proofGate(pnls, luck, d.equity)
  const stats = metricsOf(pnls, luck, d.equity)
  const trace = events.filter(e => {
    if (market !== 'all' && e.market !== market) return false
    if (agent !== 'all' && e.role !== agent) return false
    if (verdict !== 'all' && e.status !== verdict) return false
    if (pick && (e.symbol !== pick.symbol || Math.abs(e.at - pick.at) > 120_000)) return false
    return true
  }).slice(-18)
  const inspect = node ? NODES.find(n => n.role === node) : null
  const inspectEvents = node ? events.filter(e => e.role === node).slice(-6) : []

  return (
    <main className="mission">
      <header className="mission-head">
        <div>
          <p className="mission-kicker">Local desk · no model API</p>
          <h1>{view === 'copy' ? 'Copy vaults' : 'Mission control'}</h1>
          <p>{view === 'copy' ? 'Follow a vault on paper while the seven-agent desk keeps ticking. Live copy stays locked until proof beats Sense Luck.' : 'Paper trading is active on this desk as soon as it opens. No agent setup is needed. Seven agents hand the work on: ingest, guard, regime, strategy, risk, fill, then the allocator. Live money stays locked until proof beats Sense Luck.'}</p>
        </div>
        <div className="mission-live" role="status"><i className={run ? 'on' : ''} />Paper trading active · {run ? 'running' : 'paused'} · step {tick}</div>
      </header>

      <ul className="mission-feeds" aria-label="Feed status">
        {(['major', 'forex', 'meme'] as MarketKind[]).map(k => {
          const f = d.feeds[k]
          return <li key={k} className={f.mode}><b>{k === 'major' ? 'Majors' : k === 'forex' ? 'Forex' : 'Solana'}</b><span>{f.mode === 'live' ? 'Live' : 'Replay'}</span><small>{f.source}{f.why ? ` · ${f.why}` : ''}</small></li>
        })}
      </ul>

      <div className="mission-bar">
        <div className="seg" role="group" aria-label="Desk view">
          <button type="button" aria-pressed={view === 'copy'} onClick={() => setView('copy')}>Copy Vaults</button>
          <button type="button" aria-pressed={view === 'desk'} onClick={() => setView('desk')}>Mission Control</button>
        </div>
        <Link className="link" to="/copy">Copy</Link>
        <Link className="link" to="/brokers">Brokers</Link>
        <Link className="link" to="/agents/crew">Custom Agents (Pro)</Link>
      </div>

      <AgentChart
        quotes={d.last}
        fills={d.fills}
        positions={d.book.positions}
        events={events}
        weights={d.weights}
        proofLocked={!gate.passed}
      />

      {view === 'copy' && (
        <CopyVaults
          copy={copy}
          onCopy={next => { copyRef.current = next; setCopy(next); saveCopy(next) }}
          fills={d.fills}
          closed={d.book.closed}
          luck={d.luck.closed}
          equity={d.equity}
          steps={Math.max(1, tick)}
          proof={{ pnls, luck, equity: d.equity }}
          positions={d.book.positions}
          quotes={d.last}
          deskCash={d.startCash}
        />
      )}
      {view === 'copy' && <BrokerHub proofOk={gate.passed} compact />}

      {view === 'desk' && <>
      <div className="mission-bar">
        <div className="seg" role="group" aria-label="Market">
          {([['all', 'All markets'], ['meme', 'Solana memecoins'], ['forex', 'Forex'], ['major', 'Crypto majors']] as const).map(([id, label]) => (
            <button key={id} type="button" aria-pressed={market === id} onClick={() => setMarket(id)}>{label}</button>
          ))}
        </div>
        <button type="button" className="btn small" onClick={() => setRun(r => !r)}>{run ? 'Pause' : 'Run'}</button>
        <label className="mission-speed">Speed <input type="range" min={1} max={4} value={speed} onChange={e => setSpeed(Number(e.target.value))} /></label>
        <Link className="link" to="/agents/crew">Custom Agents (Pro)</Link>
      </div>

      <PaperBook book={d.book} marks={d.marks} start={d.startCash} tab={bookTab} onTab={setBookTab} />
      <BrokerHub proofOk={gate.passed} compact />

      <section className="mission-lab" aria-label="Scenario lab">
        <h2>Scenario lab</h2>
        <p>Each button shocks the next step so Guard, Regime and Risk have to protect the book.</p>
        <div className="mission-bar">
          <button type="button" className="btn small" onClick={() => { pendingShock.current = 'rug'; setScenario('rug'); setTick(n => n + 1) }}>Rug-pull drain</button>
          <button type="button" className="btn small" onClick={() => { pendingShock.current = 'spread'; setScenario('spread'); setTick(n => n + 1) }}>Spread spike</button>
          <button type="button" className="btn small" onClick={() => { pendingShock.current = 'shock'; setScenario('shock'); setTick(n => n + 1) }}>Volatility shock</button>
        </div>
        {scenarioNote && <p className="mission-lock" role="status">{scenarioNote}</p>}
        {!!shockLog.length && <ul className="mission-shock">{shockLog.map(e => <li key={e.id}><b>{e.symbol}</b> {e.reason}</li>)}</ul>}
      </section>

      <section className="mission-graph" aria-label="Agent coordination">
        <ol>
          {NODES.map((n, i) => {
            const e = lastByRole.get(n.role)
            const c = d.counts[n.role]
            return (
              <li key={n.role}>
                <button type="button" className={`mission-node s-${e?.status ?? 'idle'}${node === n.role ? ' on' : ''}`} onClick={() => { setNode(n.role); if (e) setPick(e) }}>
                  <b>{n.name}</b>
                  <span>{e?.status ?? 'idle'}</span>
                  <small>{n.job}</small>
                  <em>{c.pass} pass · {c.block} block</em>
                </button>
                {i < NODES.length - 1 && <i className={'mission-edge' + (e ? ' lit' : '')} aria-hidden><u /></i>}
              </li>
            )
          })}
        </ol>
        {inspect && (
          <aside className="mission-inspect">
            <h3>{inspect.name}</h3>
            <p>{inspect.job}</p>
            <ul>{inspectEvents.map(e => <li key={e.id}><b>{e.status}</b> {e.symbol} · {e.reason}</li>)}</ul>
          </aside>
        )}
      </section>

      <div className="mission-charts">
        <section>
          <h2>Equity vs Sense Luck</h2>
          <Equity desk={d.equity} luck={d.luckEquity} />
        </section>
        <section>
          <h2>Regime timeline</h2>
          <ol className="mission-regimes">{d.regimes.slice(-24).map((r, i) => <li key={r.at + r.symbol + i} className={r.regime.toLowerCase()} title={`${r.symbol} ${r.regime}`}>{r.regime.slice(0, 1)}</li>)}</ol>
        </section>
      </div>

      <div className="mission-cols">
        <section>
          <h2>Coordination trace</h2>
          <div className="mission-filters">
            <select aria-label="Filter by agent" value={agent} onChange={e => setAgent(e.target.value as 'all' | Role)}>
              <option value="all">All agents</option>
              {NODES.map(n => <option key={n.role} value={n.role}>{n.name}</option>)}
            </select>
            <select aria-label="Filter by verdict" value={verdict} onChange={e => setVerdict(e.target.value as Verdict)}>
              <option value="all">All verdicts</option>
              <option value="approved">APPROVED</option>
              <option value="blocked">BLOCKED</option>
              <option value="adapting">ADAPTED</option>
            </select>
            <button type="button" className="btn small" onClick={() => setPick(null)}>Clear pick</button>
          </div>
          <ol className="mission-trace">
            {trace.map(e => (
              <li key={e.id}>
                <button type="button" onClick={() => setPick(e)}>
                  <b>{e.role}</b> {e.symbol} · {e.action} · {e.status}
                  <span>{e.reason}</span>
                </button>
              </li>
            ))}
          </ol>
          {!trace.length && <p className="note">No trace lines match these filters yet.</p>}
        </section>
        <section>
          <h2>Proof gate</h2>
          <p className={gate.passed ? 'up' : 'mission-lock'}>{gate.passed ? 'Proof passed. Live can be considered.' : 'Live capital is locked.'}</p>
          <ul className="checks">{gate.checks.map(c => <li key={c.what} className={c.ok ? 'ok' : ''}><span>{c.what}</span><b>{c.now}</b></li>)}</ul>
          <dl className="mission-stats">
            <div><dt>Desk expectancy</dt><dd>{expectancy(pnls).toFixed(2)}</dd></div>
            <div><dt>Sense Luck</dt><dd>{expectancy(luck).toFixed(2)}</dd></div>
            <div><dt>Profit factor</dt><dd>{profitFactor(pnls).toFixed(2)}</dd></div>
            <div><dt>Sharpe</dt><dd>{sharpe(pnls.map(x => x / 100)).toFixed(2)}</dd></div>
            <div><dt>Sortino</dt><dd>{stats.sortino.toFixed(2)}</dd></div>
            <div><dt>Vs luck</dt><dd>{stats.luckDelta.toFixed(2)}</dd></div>
            <div><dt>Max drawdown</dt><dd>{maxDrawdown(d.equity).toFixed(1)}%</dd></div>
            <div><dt>Equity</dt><dd>{d.book.equity.toFixed(0)}</dd></div>
          </dl>
        </section>
      </div>

      <section>
        <h2>Allocator · {d.regime}</h2>
        <Heat weights={d.weights} arms={d.arms} regime={d.regime} />
        <h2>Walk-forward learner</h2>
        <button type="button" className="btn small" onClick={() => setWf(runWalkForward('all', 64, 0.6))}>Run walk-forward</button>
        {wf && (
          <dl className="mission-stats">
            <div><dt>Train expectancy</dt><dd>{wf.train.expectancy.toFixed(2)}</dd></div>
            <div><dt>Test expectancy</dt><dd>{wf.test.expectancy.toFixed(2)}</dd></div>
            <div><dt>Test Sharpe</dt><dd>{wf.test.sharpe.toFixed(2)}</dd></div>
            <div><dt>Test vs luck</dt><dd>{wf.test.luckDelta.toFixed(2)}</dd></div>
          </dl>
        )}
        {d.shadows.length ? <ul className="mission-shadow">{d.shadows.map(s => <li key={s.id}><b>{s.verdict}</b> {s.why}</li>)}</ul> : <p className="note">No candidate has been judged yet. The learner waits for a walk-forward sample.</p>}
      </section>
      </>}
    </main>
  )
}

const MARKET_NAME: Record<MarketKind, string> = { major: 'Majors', forex: 'Forex', meme: 'Solana' }

function money(n: number) {
  const sign = n > 0 ? '+' : ''
  return `${sign}${n.toFixed(2)}`
}

function PaperBook({ book, marks, start, tab, onTab }: {
  book: { cash: number; equity: number; positions: Position[]; closed: ClosedTrade[] }
  marks: Record<string, number>
  start: number
  tab: 'all' | 'open' | 'closed'
  onTab: (t: 'all' | 'open' | 'closed') => void
}) {
  const exposure = book.positions.reduce((s, p) => s + p.qty * (marks[p.symbol] ?? p.entry), 0)
  const unreal = book.positions.reduce((s, p) => s + p.qty * (marks[p.symbol] ?? p.entry) - p.cost, 0)
  const realized = book.closed.reduce((s, t) => s + t.pnl, 0)
  const wins = book.closed.filter(t => t.pnl > 0).length
  const winRate = book.closed.length ? (wins / book.closed.length) * 100 : 0
  const closed = [...book.closed].reverse().slice(0, 24)
  return (
    <section className="mission-paper" aria-label="Paper portfolio">
      <div className="mission-paper-head">
        <div>
          <h2>Paper portfolio</h2>
          <p>Pretend money, filled by this desk. Live capital stays locked until the proof gate passes.</p>
        </div>
        <div className="seg" role="group" aria-label="Paper book view">
          {([['all', 'All'], ['open', 'Open'], ['closed', 'Closed']] as const).map(([id, label]) => (
            <button key={id} type="button" aria-pressed={tab === id} onClick={() => onTab(id)}>{label}</button>
          ))}
        </div>
      </div>
      <dl className="mission-paper-stats">
        <div><dt>Starting capital</dt><dd>{start.toFixed(0)}</dd></div>
        <div><dt>Cash available</dt><dd>{book.cash.toFixed(0)}</dd></div>
        <div><dt>Open exposure</dt><dd>{exposure.toFixed(0)}</dd></div>
        <div><dt>Total equity</dt><dd>{book.equity.toFixed(0)}</dd></div>
        <div><dt>Unrealized PnL</dt><dd className={unreal >= 0 ? 'up' : 'down'}>{money(unreal)} · {start ? money((unreal / start) * 100) : '0.00'}%</dd></div>
        <div><dt>Realized PnL</dt><dd className={realized >= 0 ? 'up' : 'down'}>{money(realized)} · {start ? money((realized / start) * 100) : '0.00'}%</dd></div>
        <div><dt>Closed trades</dt><dd>{book.closed.length}</dd></div>
        <div><dt>Win rate</dt><dd>{book.closed.length ? `${winRate.toFixed(0)}%` : '—'}</dd></div>
      </dl>
      {tab !== 'closed' && (
        <>
          <h3>Open paper positions</h3>
          {book.positions.length ? (
            <div className="mission-table-wrap">
              <table className="mission-table">
                <thead><tr><th>Symbol</th><th>Market</th><th>Strategy</th><th>Side</th><th>Size</th><th>Entry</th><th>Now</th><th>Stop / high</th><th>Unrealized</th></tr></thead>
                <tbody>
                  {book.positions.map(p => {
                    const px = marks[p.symbol] ?? p.entry
                    const pnl = p.qty * px - p.cost
                    const pct = p.cost ? (pnl / p.cost) * 100 : 0
                    const stop = p.entry * (1 - (p.stopPct ?? 8) / 100)
                    return (
                      <tr key={p.id}>
                        <td>{p.symbol}</td><td>{MARKET_NAME[p.market]}</td><td>{STRATEGY_LABEL[p.strategy]}</td><td>Buy</td>
                        <td>{p.cost.toFixed(0)}</td><td>{fmtPx(p.entry)}</td><td>{fmtPx(px)}</td>
                        <td>{fmtPx(stop)} / {fmtPx(p.high)}{p.tp1 != null ? ` · TP ${p.tp1.toFixed(1)}%` : ''}</td>
                        <td className={pnl >= 0 ? 'up' : 'down'}>{money(pnl)} · {money(pct)}%</td>
                      </tr>
                    )
                  })}
                </tbody>
              </table>
            </div>
          ) : <p className="note">Waiting for next approved entry...</p>}
        </>
      )}
      {tab !== 'open' && (
        <>
          <h3>Closed paper trades</h3>
          {closed.length ? (
            <div className="mission-table-wrap">
              <table className="mission-table">
                <thead><tr><th>Time</th><th>Symbol</th><th>Market</th><th>Strategy</th><th>Entry → exit</th><th>Size</th><th>Fees + slip</th><th>Realized</th><th>Exit</th></tr></thead>
                <tbody>
                  {closed.map((t, i) => (
                    <tr key={`${t.symbol}-${t.at}-${i}`}>
                      <td>{new Date(t.at).toISOString().slice(11, 19)}</td>
                      <td>{t.symbol}</td><td>{MARKET_NAME[t.market]}</td><td>{STRATEGY_LABEL[t.strategy]}</td>
                      <td>{fmtPx(t.entry)} → {fmtPx(t.exit)}</td>
                      <td>{t.size.toFixed(0)}</td>
                      <td>{t.fee.toFixed(2)} · {t.slipBps.toFixed(1)} bp</td>
                      <td className={t.pnl >= 0 ? 'up' : 'down'}>{money(t.pnl)} · {money(t.pct)}%</td>
                      <td>{t.reason}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ) : <p className="note">No paper trade has closed yet.</p>}
        </>
      )}
    </section>
  )
}

function fmtPx(n: number) {
  if (!(n > 0)) return '—'
  return n >= 100 ? n.toFixed(2) : n >= 1 ? n.toFixed(4) : n.toPrecision(4)
}

function Equity({ desk, luck }: { desk: number[]; luck: number[] }) {
  const w = 560, h = 160
  const all = [...desk, ...luck]
  const min = Math.min(...all), max = Math.max(...all)
  const span = Math.max(1, max - min)
  const path = (xs: number[]) => xs.map((v, i) => `${i ? 'L' : 'M'}${(i / Math.max(1, xs.length - 1)) * w},${h - ((v - min) / span) * (h - 8) - 4}`).join(' ')
  return (
    <svg className="mission-eq" viewBox={`0 0 ${w} ${h}`} role="img" aria-label="Equity curve">
      <path d={path(luck)} className="luck" />
      <path d={path(desk)} className="desk" />
    </svg>
  )
}

function Heat({ weights, arms, regime }: { weights: Record<string, number>; arms: Record<string, { paperOnly: boolean; n: number; pnl: number }>; regime: string }) {
  const ids = Object.keys(STRATEGY_LABEL) as StrategyId[]
  return (
    <ul className="mission-weights">
      {ids.map(id => {
        const w = weights[id] ?? 0
        const arm = arms[`${id}|${regime}`]
        return (
          <li key={id}>
            <span>{STRATEGY_LABEL[id]}</span>
            <i style={{ width: `${Math.round(w * 100)}%` }} />
            <b>{Math.round(w * 100)}%</b>
            {arm?.paperOnly && <small>paper-only</small>}
          </li>
        )
      })}
    </ul>
  )
}
