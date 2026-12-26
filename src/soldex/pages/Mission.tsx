// Mission control: the seven local agents, live or replay feeds, and the proof gate.
import { useQuery } from 'convex/react'
import { useEffect, useMemo, useRef, useState } from 'react'
import { Link, useLocation } from 'react-router-dom'
import { api } from '../../../convex/_generated/api'
import type { Facts } from '../../../convex/lib/standard'
import {
  expectancy, kelly, maxDrawdown, metricsOf, nextReplay, openDesk, profitFactor, proofGate, runWalkForward, sharpe, step,
  STRATEGY_LABEL, VAULTS, startFollow, regimeWord, type ClosedTrade, type CoordinationEvent, type MarketKind, type Position, type Role, type Scenario, type StrategyId,
  loadCopy, mirrorDesk, saveCopy, type CopyState,
} from '../../core'
import { scenarioQuote } from '../../core/feeds'
import { AgentChart } from '../components/AgentChart'
import { AgentFloor } from '../components/AgentFloor'
import { BrokerHub } from '../components/BrokerHub'
import { CopyVaults } from '../components/CopyVaults'
import { useLaunches, useTitle } from '../lib/hooks'
import { loadForex, loadMajors, loadMemes, replaySlice } from '../lib/deskFeeds'
import { DESK_FORMULA, setDeskHud } from '../lib/deskHud'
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

export function Mission() {
  const { pathname } = useLocation()
  const copyRoute = pathname === '/copy' || pathname === '/agents/copy'
  useTitle(copyRoute ? 'Copy vaults | ZAKA' : 'ZAKA · agentic trading desk')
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
  const [node, setNode] = useState<Role | null>(null)
  const [liveQuotes, setLiveQuotes] = useState<Quote[] | null>(null)
  const [wf, setWf] = useState<ReturnType<typeof runWalkForward> | null>(null)
  const [copy, setCopy] = useState<CopyState>(() => loadCopy())
  const copyRef = useRef(copy)
  copyRef.current = copy
  const [, bump] = useState(0)
  const [symbol, setSymbol] = useState('EUR/USD')
  const [testNonce, setTestNonce] = useState(0)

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
      setScenario(shock)
      window.setTimeout(() => setScenario('none'), 1200)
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
  const inspect = node ? NODES.find(n => n.role === node) : null
  const inspectEvents = node ? events.filter(e => e.role === node).slice(-6) : []
  const quote = d.last.find(q => q.symbol === symbol) ?? d.last[0]
  const unreal = d.book.positions.reduce((s, p) => s + p.qty * (d.marks[p.symbol] ?? p.entry) - p.cost, 0)
  const realized = d.book.closed.reduce((s, t) => s + t.pnl, 0)
  const kellyF = kelly(0.52, 1.4)
  const markets = useMemo(() => {
    const seen = new Set<string>()
    const rows = d.last.filter(q => { if (seen.has(q.symbol)) return false; seen.add(q.symbol); return true })
    if (market !== 'all') return rows.filter(q => q.market === market)
    return rows
  }, [d.last, market, tick])

  useEffect(() => {
    setDeskHud({
      symbol: quote?.symbol ?? symbol,
      price: quote?.price ?? 0,
      change: Number.isFinite(quote?.change60) ? quote!.change60 : 0,
      equity: d.book.equity,
      gatePassed: gate.passed,
      agents: 7,
      formula: DESK_FORMULA,
    })
  }, [quote, symbol, d.book.equity, gate.passed, tick])

  const shock = (kind: Scenario) => { pendingShock.current = kind; setTick(n => n + 1) }

  if (copyRoute) {
    return (
      <main className="mission">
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
        <BrokerHub proofOk={gate.passed} compact />
      </main>
    )
  }

  return (
    <main className="desk" id="zaka">
      <div className="desk-col">
        <section className="win" id="overview">
          <div className="win-title"><strong>ZAKA</strong><span>Desk overview</span><small>paper</small></div>
          <div className="win-body">
            <p>Seven local agents scan forex, gold, crypto majors and Solana coins, refuse what fails a check, then size a paper trade. Live money stays locked until proof beats Sense Luck.</p>
            <div className="desk-actions">
              <Link className="btn small" to="/copy">Copy Vaults</Link>
              <Link className="btn small" to="/brokers">Connect Broker</Link>
              <button type="button" className="btn small primary" onClick={() => setTestNonce(n => n + 1)}>Test 200 Bars</button>
            </div>
            <table className="wb-stats">
              <tbody>
                <tr><th>Paper Equity</th><td>${d.book.equity.toFixed(0)}</td></tr>
                <tr><th>Cash</th><td>${d.book.cash.toFixed(0)}</td></tr>
                <tr><th>Unrealized PnL</th><td className={unreal >= 0 ? 'up' : 'down'}>{money(unreal)}</td></tr>
                <tr><th>Realized PnL</th><td className={realized >= 0 ? 'up' : 'down'}>{money(realized)}</td></tr>
                <tr><th>Profit Factor</th><td>{profitFactor(pnls).toFixed(2)}</td></tr>
                <tr><th>Sharpe</th><td>{sharpe(pnls.map(x => x / 100)).toFixed(2)}</td></tr>
                <tr><th>Max Drawdown</th><td>{maxDrawdown(d.equity).toFixed(1)}%</td></tr>
                <tr><th>vs Sense Luck</th><td>{stats.luckDelta.toFixed(2)}</td></tr>
                <tr><th>Proof Gate</th><td className={gate.passed ? 'up' : 'mission-lock'}>{gate.passed ? 'PASSED' : 'LOCKED'}</td></tr>
              </tbody>
            </table>
          </div>
        </section>

        <section className="win" id="sheet1">
          <div className="win-title"><strong>Sheet1</strong><span>Live Markets</span><small>{markets.length}</small></div>
          <div className="win-body">
            <div className="seg" role="group" aria-label="Market">
              {([['all', 'All'], ['forex', 'Forex'], ['major', 'Majors'], ['meme', 'Solana']] as const).map(([id, label]) => (
                <button key={id} type="button" aria-pressed={market === id} onClick={() => setMarket(id)}>{label}</button>
              ))}
            </div>
            <div className="mission-table-wrap">
              <table className="sheet">
                <thead><tr><th>#</th><th>Symbol</th><th>Price</th><th>24h</th><th>Regime</th><th></th></tr></thead>
                <tbody>
                  {markets.map((q, i) => (
                    <tr key={q.symbol} className={`clickable${q.symbol === symbol ? ' on' : ''}`} onClick={() => setSymbol(q.symbol)}>
                      <td>{i + 1}</td>
                      <td>{q.symbol}</td>
                      <td>{fmtPx(q.price)}</td>
                      <td className={(q.change60 ?? 0) >= 0 ? 'up' : 'down'}>{(q.change60 ?? 0) >= 0 ? '+' : ''}{(q.change60 ?? 0).toFixed(2)}%</td>
                      <td>{regimeWord((() => { const rs = d.regimes.filter(r => r.symbol === q.symbol); return rs[rs.length - 1]?.regime ?? d.regime })())}</td>
                      <td><Spark bars={q.bars} /></td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        </section>
      </div>

      <div className="desk-col">
        <section className="win" id="plot1">
          <div className="win-title"><strong>Plot1</strong><span>Live TradingView Execution Chart</span><small>{symbol}</small></div>
          <div className="win-body">
            <AgentChart
              quotes={d.last}
              fills={d.fills}
              positions={d.book.positions}
              events={events}
              weights={d.weights}
              proofLocked={!gate.passed}
              symbol={symbol}
              onSymbol={setSymbol}
              testNonce={testNonce}
            />
          </div>
        </section>

        <section className="win" id="desk1">
          <div className="win-title">
            <strong>Desk1</strong><span>Live 7-Agent Trading Floor</span>
          </div>
          <div className="win-tools desk-shock">
            <button type="button" className="win-mini" onClick={() => shock('rug')}>Rug-pull drain</button>
            <button type="button" className="win-mini" onClick={() => shock('spread')}>Spread spike</button>
            <button type="button" className="win-mini" onClick={() => shock('shock')}>Volatility shock</button>
            <button type="button" className="win-mini" onClick={() => setTestNonce(n => n + 1)}>Test 200 Bars</button>
            <button type="button" className="win-mini" onClick={() => setRun(r => !r)}>{run ? 'Pause' : 'Run'}</button>
            <label className="mission-speed">Speed <input aria-label="Floor speed" type="range" min={1} max={4} value={speed} onChange={e => setSpeed(Number(e.target.value))} /> {speed}x</label>
          </div>
          <div className="win-body well">
            <AgentFloor
              events={events}
              fills={d.fills}
              counts={d.counts}
              lastStatus={lastByRole}
              highlight={symbol}
              shock={scenario}
              paused={!run}
              speed={speed}
              selected={node}
              onSelect={setNode}
            />
          </div>
          {scenarioNote && <p className="mission-lock" role="status" style={{ padding: '6px 8px' }}>{scenarioNote}</p>}
          {!!shockLog.length && <ul className="mission-shock" style={{ padding: '0 8px 8px' }}>{shockLog.map(e => <li key={e.id}><b>{e.symbol}</b> {e.reason}</li>)}</ul>}
          {inspect && (
            <aside className="mission-inspect">
              <h3>{inspect.name}</h3>
              <p>{inspect.job}</p>
              <p>{d.counts[inspect.role].pass} pass · {d.counts[inspect.role].block} block</p>
              <ul>{inspectEvents.map(e => <li key={e.id}><b>{e.status}</b> {e.symbol} · {e.reason}</li>)}</ul>
            </aside>
          )}
        </section>

        <section className="win" id="eq1">
          <div className="win-title"><strong>Eq1</strong><span>Live Desk Equations & Proof Gate</span></div>
          <div className="win-body">
            <div className="eq-grid">
              <article className="eq-card"><header>Position Sizing <span>(1)</span></header><code className="tex">Size = clamp(Equity × Kelly_f, 2%, 5%)</code><p className="live">Kelly_f = {kellyF.toFixed(3)} · equity ${d.book.equity.toFixed(0)}</p></article>
              <article className="eq-card"><header>Thompson Allocation <span>(2)</span></header><code className="tex">w_i ~ Beta(α_i, β_i) / Σ w</code><p className="live">{Object.entries(d.weights).map(([k, v]) => `${k} ${(v * 100).toFixed(0)}%`).join(' · ') || 'warming up'}</p></article>
              <article className="eq-card"><header>Profit Factor <span>(3)</span></header><code className="tex">PF = Σ wins / |Σ losses|</code><p className="live">PF = {profitFactor(pnls).toFixed(2)}</p></article>
              <article className="eq-card"><header>Expectancy vs Sense Luck <span>(4)</span></header><code className="tex">Δ_luck = E[desk] − E[luck]</code><p className="live">desk {expectancy(pnls).toFixed(2)} · luck {expectancy(luck).toFixed(2)} · Δ {stats.luckDelta.toFixed(2)}</p></article>
              <article className="eq-card"><header>Max Drawdown <span>(5)</span></header><code className="tex">DD = max (peak − equity) / peak</code><p className="live">DD = {maxDrawdown(d.equity).toFixed(1)}%</p></article>
              <article className="eq-card"><header>Proof Gate Theorem <span>(6)</span></header><code className="tex">PF ≥ 1.2 ∧ DD &lt; 20% ∧ Δ_luck &gt; 0</code><p className="live">{gate.passed ? 'Live can be considered.' : 'Live capital is locked.'} {gate.checks.filter(c => c.ok).length}/{gate.checks.length} checks</p></article>
            </div>
          </div>
        </section>

        <section className="win" id="log1">
          <div className="win-title"><strong>Log1</strong><span>Paper Positions & Closed Fills</span></div>
          <div className="win-body">
            <PaperBook book={d.book} marks={d.marks} start={d.startCash} tab={bookTab} onTab={setBookTab} />
          </div>
        </section>
      </div>

      <div className="desk-col">
        <section className="win" id="plot4">
          <div className="win-title"><strong>Plot4</strong><span>Equity vs Sense Luck</span></div>
          <div className="win-body well"><Equity desk={d.equity} luck={d.luckEquity} /></div>
        </section>

        <section className="win" id="eq2">
          <div className="win-title"><strong>Eq2</strong><span>Allocator Weights & Agent Activity</span></div>
          <div className="win-body">
            <Heat weights={d.weights} arms={d.arms} regime={d.regime} />
            <ul className="mission-weights" style={{ marginTop: 10 }}>
              {NODES.map(n => {
                const c = d.counts[n.role]
                const tot = Math.max(1, c.pass + c.block)
                return (
                  <li key={n.role}>
                    <span>{n.name}</span>
                    <i style={{ width: `${Math.round((c.pass / tot) * 100)}%` }} />
                    <b>{c.pass}/{tot}</b>
                  </li>
                )
              })}
            </ul>
            <button type="button" className="btn small" onClick={() => setWf(runWalkForward('all', 64, 0.6))}>Run walk-forward</button>
            {wf && <p className="note">Test expectancy {wf.test.expectancy.toFixed(2)} · vs luck {wf.test.luckDelta.toFixed(2)}</p>}
          </div>
        </section>

        <section className="win" id="vaults">
          <div className="win-title"><strong>Vaults</strong><span>Copy-Trade Quick Panel</span><small><Link to="/copy">/copy</Link></small></div>
          <div className="win-body">
            <ul className="vault-quick">
              {VAULTS.map(v => {
                const mine = copy.accounts.find(a => a.vault === v.id && a.status !== 'stopped')
                return (
                  <li key={v.id}>
                    <b>{v.name}</b>
                    <small>{v.marketLabel} · HWM fee {Math.round(v.feeRate * 100)}%</small>
                    {mine ? <span className="copy-on">Following · paper</span> : (
                      <button type="button" className="btn small primary" onClick={() => {
                        const next = startFollow(copyRef.current, v.id, 5_000, v.maxDrawdown, d.fills.map(f => f.id))
                        copyRef.current = next; setCopy(next); saveCopy(next)
                      }}>Copy Vault (Paper)</button>
                    )}
                  </li>
                )
              })}
            </ul>
          </div>
        </section>

        <section className="win" id="brokers">
          <div className="win-title"><strong>Brokers</strong><span>Non-Custodial Connections</span><small><Link to="/brokers">/brokers</Link></small></div>
          <div className="win-body">
            <p>Exness, OANDA, MT4/MT5 and crypto. Demo first. Live routing stays locked until the Proof Gate passes.</p>
            <BrokerHub proofOk={gate.passed} compact />
          </div>
        </section>
      </div>
    </main>
  )
}

const MARKET_NAME: Record<MarketKind, string> = { major: 'Majors', forex: 'Forex', meme: 'Solana' }

function money(n: number) {
  const sign = n > 0 ? '+' : ''
  return `${sign}${n.toFixed(2)}`
}

function Spark({ bars }: { bars: Bar[] }) {
  const xs = bars.slice(-16).map(b => b.c)
  if (xs.length < 2) return null
  const min = Math.min(...xs), max = Math.max(...xs), span = Math.max(1e-9, max - min)
  const d = xs.map((v, i) => `${i ? 'L' : 'M'}${(i / (xs.length - 1)) * 54},${14 - ((v - min) / span) * 12}`).join(' ')
  return <svg className="spark" viewBox="0 0 54 14" aria-hidden><path d={d} fill="none" stroke={xs[xs.length - 1] >= xs[0] ? '#0d9488' : '#dc2626'} strokeWidth="1.2" /></svg>
}

function PaperBook({ book, marks, start, tab, onTab }: {
  book: { cash: number; equity: number; positions: Position[]; closed: ClosedTrade[] }
  marks: Record<string, number>
  start: number
  tab: 'all' | 'open' | 'closed'
  onTab: (t: 'all' | 'open' | 'closed') => void
}) {
  const closed = [...book.closed].reverse().slice(0, 24)
  return (
    <section className="mission-paper" aria-label="Paper portfolio">
      <div className="mission-paper-head">
        <div>
          <h2>Paper portfolio</h2>
          <p>Pretend money, filled by this desk. Start {start.toFixed(0)}. Live capital stays locked until the proof gate passes.</p>
        </div>
        <div className="seg" role="group" aria-label="Paper book view">
          {([['all', 'All'], ['open', 'Open'], ['closed', 'Closed']] as const).map(([id, label]) => (
            <button key={id} type="button" aria-pressed={tab === id} onClick={() => onTab(id)}>{label}</button>
          ))}
        </div>
      </div>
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
