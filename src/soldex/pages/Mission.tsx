// Mission control: the seven local agents, their live handoffs, and the proof gate. The desk runs in this browser.
import { useEffect, useMemo, useRef, useState } from 'react'
import { Link } from 'react-router-dom'
import { expectancy, maxDrawdown, openDesk, profitFactor, proofGate, quotesFor, sharpe, step, type CoordinationEvent, type MarketKind } from '../../core'
import { useTitle } from '../lib/hooks'

const NODES: { role: CoordinationEvent['role']; name: string; job: string }[] = [
  { role: 'ingest', name: 'Ingest', job: 'Normalizes snapshots, spreads and order flow.' },
  { role: 'guard', name: 'Safety Guard', job: 'Fails closed when a check is missing or bad.' },
  { role: 'regime', name: 'Regime', job: 'Trend, range, shock or illiquid.' },
  { role: 'strategy', name: 'Strategy desk', job: 'Breakout, dip, flow, session, and Sense Luck.' },
  { role: 'risk', name: 'Risk', job: 'Protections, 2–5% size, staged exits.' },
  { role: 'execution', name: 'Execution', job: 'Paper fills with fee, slip and latency.' },
  { role: 'allocator', name: 'Allocator', job: 'Thompson weights and shadow promotion.' },
]

type Filter = 'all' | MarketKind

export function Mission() {
  useTitle('Mission control | SOLSENSE')
  const desk = useRef(openDesk())
  const [tick, setTick] = useState(0)
  const [run, setRun] = useState(true)
  const [speed, setSpeed] = useState(1)
  const [market, setMarket] = useState<Filter>('all')
  const [shock, setShock] = useState(false)
  const [pick, setPick] = useState<CoordinationEvent | null>(null)
  const [, bump] = useState(0)

  useEffect(() => {
    if (!run) return
    const id = window.setInterval(() => setTick(n => n + 1), Math.max(200, 900 / speed))
    return () => clearInterval(id)
  }, [run, speed])

  useEffect(() => {
    const quotes = quotesFor(market, tick, shock)
    step(desk.current, quotes, 40 + tick)
    if (shock) setShock(false)
    bump(n => n + 1)
  }, [tick, market])

  const d = desk.current
  const events = d.events
  const lastByRole = useMemo(() => {
    const m = new Map<string, CoordinationEvent>()
    for (const e of events) m.set(e.role, e)
    return m
  }, [events, tick])
  const pnls = d.book.closed.map(t => t.pnl)
  const luck = d.luck.closed.map(t => t.pnl)
  const equity = equityCurve(d.book.closed.map(t => t.pnl), 10_000)
  const gate = proofGate(pnls, luck, equity)
  const trace = pick ? events.filter(e => e.symbol === pick.symbol && Math.abs(e.at - pick.at) < 120_000) : events.slice(-8)

  return (
    <main className="mission">
      <header className="mission-head">
        <div>
          <p className="mission-kicker">Local desk · no model API</p>
          <h1>Watch the agents hand the work on.</h1>
          <p>Every pulse is a real step: ingest, guard, regime, strategy, risk, fill, then the allocator. Live money stays locked until proof beats Sense Luck.</p>
        </div>
        <div className="mission-live" role="status"><i className={run ? 'on' : ''} />{run ? 'Desk running' : 'Paused'} · step {tick}</div>
      </header>

      <div className="mission-bar">
        <div className="seg" role="group" aria-label="Market">
          {([['all', 'All markets'], ['meme', 'Solana memecoins'], ['forex', 'Forex'], ['major', 'Crypto majors']] as const).map(([id, label]) => (
            <button key={id} type="button" aria-pressed={market === id} onClick={() => setMarket(id)}>{label}</button>
          ))}
        </div>
        <button type="button" className="btn small" onClick={() => setRun(r => !r)}>{run ? 'Pause' : 'Run'}</button>
        <label className="mission-speed">Speed <input type="range" min={1} max={4} value={speed} onChange={e => setSpeed(Number(e.target.value))} /></label>
        <button type="button" className="btn small" onClick={() => { setShock(true); setTick(n => n + 1) }}>Inject shock</button>
        <Link className="link" to="/agents/crew">Solana crew</Link>
      </div>

      <section className="mission-graph" aria-label="Agent coordination">
        <ol>
          {NODES.map((n, i) => {
            const e = lastByRole.get(n.role)
            return (
              <li key={n.role}>
                <button type="button" className={`mission-node s-${e?.status ?? 'idle'}`} onClick={() => e && setPick(e)}>
                  <b>{n.name}</b>
                  <span>{e?.status ?? 'idle'}</span>
                  <small>{n.job}</small>
                  <em>{events.filter(x => x.role === n.role).length} steps</em>
                </button>
                {i < NODES.length - 1 && <i className={'mission-edge' + (e ? ' lit' : '')} aria-hidden />}
              </li>
            )
          })}
        </ol>
      </section>

      <div className="mission-cols">
        <section>
          <h2>Coordination trace</h2>
          <ol className="mission-trace">
            {trace.map(e => (
              <li key={e.id}>
                <button type="button" onClick={() => setPick(e)}>
                  <b>{e.role}</b> {e.symbol} · {e.action}
                  <span>{e.reason}</span>
                </button>
              </li>
            ))}
          </ol>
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
            <div><dt>Max drawdown</dt><dd>{maxDrawdown(equity).toFixed(1)}%</dd></div>
            <div><dt>Equity</dt><dd>{d.book.equity.toFixed(0)}</dd></div>
          </dl>
        </section>
      </div>

      <section>
        <h2>Allocator · {d.regime}</h2>
        <ul className="mission-weights">
          {Object.entries(d.weights).map(([k, w]) => (
            <li key={k}><span>{k}</span><i style={{ width: `${Math.round(w * 100)}%` }} /><b>{Math.round(w * 100)}%</b></li>
          ))}
        </ul>
        <h2>Shadow learner</h2>
        {d.shadows.length ? <ul className="mission-shadow">{d.shadows.map(s => <li key={s.id}><b>{s.verdict}</b> {s.why}</li>)}</ul> : <p className="note">No candidate has been judged yet. The learner waits for a walk-forward sample.</p>}
      </section>
    </main>
  )
}

function equityCurve(pnls: number[], start: number) {
  const out = [start]
  let x = start
  for (const p of pnls) { x += p; out.push(x) }
  return out
}
