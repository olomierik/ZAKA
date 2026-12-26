// The seven-agent desk: one book worked out from real daily prices, the same for every visitor.
import { useEffect, useMemo, useRef, useState } from 'react'
import { Link, useLocation, useSearchParams } from 'react-router-dom'
import {
  expectancy, guard, lineOf, look, metricsOf, openDesk, profitFactor, proofGate, regimeWord, ruleOf, runDays, RULE_NAME, scoreOf, sharpe, SINCE, STRATEGY_LABEL, TESTED, maxDrawdown,
  type ClosedTrade, type CoordinationEvent, type DayDesk, type MarketKind, type Position, type Role, type Scenario,
  loadCopy, mirrorDesk, saveCopy, type CopyState,
} from '../../core'
import { MessageBus } from '../../core/bus'
import { scenarioQuote } from '../../core/feeds'
import { TOKEN, TOKEN_UTILITY } from '../../core/tokenConfig'
import { AgentChart } from '../components/AgentChart'
import { AgentFloor } from '../components/AgentFloor'
import { CopyVaults } from '../components/CopyVaults'
import { useTitle } from '../lib/hooks'
import { isClosed, loadForex, loadLaunchpads, loadMajors, loadStocks } from '../lib/deskFeeds'
import { DESK_FORMULA, setDeskHud } from '../lib/deskHud'
import type { Bar, Quote } from '../../core/types'

const NODES: { role: Role; name: string; job: string }[] = [
  { role: 'ingest', name: 'Ingest', job: 'Brings in each market’s real prices.' },
  { role: 'guard', name: 'Safety Guard', job: 'Refuses a price it can’t believe, or a coin that fails a check.' },
  { role: 'regime', name: 'Regime', job: 'Says whether the market is going up over the long run.' },
  { role: 'strategy', name: 'Strategy desk', job: 'Follows trends in crypto, and buys dips in markets that are going up.' },
  { role: 'risk', name: 'Risk', job: 'Puts less into wilder markets, and stops buying if the book falls 20%.' },
  { role: 'execution', name: 'Execution', job: 'Buys and sells at the day’s opening price, costs included.' },
  { role: 'allocator', name: 'Allocator', job: 'Keeps score of each rule and where the money is.' },
]
const MARKETS_NEEDED = 14

type Filter = 'all' | MarketKind

export function Mission() {
  const { pathname } = useLocation()
  const [params] = useSearchParams()
  const copyRoute = pathname === '/copy' || pathname === '/agents/copy'
  useTitle(copyRoute ? 'Copy vaults | SOLSENSE' : 'SOLSENSE · agentic trading desk')
  const hist = useRef(new Map<string, Bar[]>())
  const floor = useRef({ bus: new MessageBus(), counts: openDesk().counts })
  const [bookTab, setBookTab] = useState<'all' | 'open' | 'closed'>('all')
  const [tick, setTick] = useState(0)
  const [run, setRun] = useState(true)
  const [speed, setSpeed] = useState(1)
  const [market, setMarket] = useState<Filter>('all')
  const [scenario, setScenario] = useState<Scenario>('none')
  const [scenarioNote, setScenarioNote] = useState('')
  const [shockLog, setShockLog] = useState<CoordinationEvent[]>([])
  const [node, setNode] = useState<Role | null>(null)
  const [liveQuotes, setLiveQuotes] = useState<Quote[]>([])
  const [copy, setCopy] = useState<CopyState>(() => loadCopy())
  const copyRef = useRef(copy)
  copyRef.current = copy
  const [, bump] = useState(0)
  const wholeRef = useRef(false)
  const [symbol, setSymbol] = useState(() => params.get('pair') || 'BTC/USD')

  useEffect(() => {
    const pair = params.get('pair')
    if (pair) setSymbol(pair)
  }, [params])

  useEffect(() => {
    if (!run) return
    const id = window.setInterval(() => setTick(n => n + 1), Math.max(1_200, 4_000 / speed))
    return () => clearInterval(id)
  }, [run, speed])

  // Real prices only. A market that stops answering keeps its last ones for ten minutes, then drops out.
  useEffect(() => {
    let gone = false
    const got = new Map<MarketKind, { at: number; quotes: Quote[] }>()
    const LOAD = { major: loadMajors, launchpad: loadLaunchpads, forex: loadForex, stock: loadStocks }
    const pull = () => (Object.keys(LOAD) as MarketKind[]).forEach(kind => {
      LOAD[kind](hist.current).catch(() => null).then(r => {
        if (gone) return
        const real = r?.quotes.filter(q => q.market === kind && q.feed === 'live') ?? []
        if (real.length) got.set(kind, { at: Date.now(), quotes: [...real, ...(got.get(kind)?.quotes ?? []).filter(q => kind !== 'launchpad' && !real.some(x => x.symbol === q.symbol))] })
        else if (Date.now() - (got.get(kind)?.at ?? 0) > 600_000) got.delete(kind)
        setLiveQuotes((['major', 'stock', 'forex', 'launchpad'] as const).flatMap(k => got.get(k)?.quotes ?? []))
      })
    })
    pull()
    // Every 45 seconds, or every 9 while a market is still missing.
    let n = 0
    const id = window.setInterval(() => { n++; if (!document.hidden && (n % 5 === 0 || !wholeRef.current)) pull() }, 9_000)
    return () => { gone = true; clearInterval(id) }
  }, [])

  // The book is the same sum for everyone: every day since the record began, at real opening prices.
  const days = useMemo(() => liveQuotes.filter(q => q.market !== 'launchpad'), [liveQuotes])
  const whole = wholeRef.current = days.length >= MARKETS_NEEDED
  const d: DayDesk = useMemo(() => runDays(whole ? days.map(q => ({ market: q.market, symbol: q.symbol, bars: q.bars })) : [], SINCE), [days, whole])

  // Copied vaults take the desk's new trades, at the price when this page sees them.
  useEffect(() => {
    if (!whole) return
    const next = mirrorDesk(copyRef.current, d.fills, days, d.days.length, d.startCash)
    copyRef.current = next
    setCopy(next)
    saveCopy(next)
  }, [d, days, whole])

  // The floor walks past one market at a time. It only looks: trades are made once a day.
  useEffect(() => {
    const q = liveQuotes[tick % Math.max(1, liveQuotes.length)]
    if (!q || !run) return
    look(floor.current.bus, floor.current.counts, q, Date.now(), isClosed(q), d)
    bump(n => n + 1)
  }, [tick])

  const counts = floor.current.counts
  const events = floor.current.bus.recent()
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
  const quote = liveQuotes.find(q => q.symbol === symbol) ?? liveQuotes[0]
  const unreal = d.book.positions.reduce((s, p) => s + p.qty * (d.marks[p.symbol] ?? p.entry) - p.cost, 0)
  const realized = d.book.closed.reduce((s, t) => s + t.pnl, 0)
  const score = scoreOf(d)
  const markets = useMemo(() => {
    const seen = new Set<string>()
    const rows = liveQuotes.filter(q => { if (seen.has(q.symbol)) return false; seen.add(q.symbol); return true })
    if (market !== 'all') return rows.filter(q => q.market === market)
    return rows
  }, [liveQuotes, market])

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
  }, [quote, symbol, d.book.equity, gate.passed])

  // A drill: shows what the Guard would say if this happened now. It never touches the paper book.
  const shock = (kind: Scenario) => {
    const hit = liveQuotes.filter(q => (kind === 'rug' ? q.market === 'launchpad' : kind === 'spread' ? q.market === 'forex' || q.market === 'major' : q.market === 'launchpad'))
    const now = Date.now()
    setShockLog(hit.flatMap((q, i) => { const why = guard(scenarioQuote(q, kind)); return why ? [{ id: `drill-${now}-${i}`, at: now, market: q.market, symbol: q.symbol, role: 'guard' as const, action: 'refuse', status: 'blocked' as const, metrics: {}, reason: why, handoff: 'done' as const }] : [] }).slice(0, 8))
    setScenarioNote(`Drill: ${kind === 'rug' ? 'if launchpad pools were drained' : kind === 'spread' ? 'if spreads jumped' : 'if coin prices crashed'} right now, the Guard would refuse these. The paper book isn’t touched.`)
    setScenario(kind)
    window.setTimeout(() => setScenario('none'), 1200)
  }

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
          steps={Math.max(1, d.days.length)}
          proof={{ pnls, luck, equity: d.equity }}
          positions={d.book.positions}
          quotes={liveQuotes}
          deskCash={d.startCash}
        />
      </main>
    )
  }

  return (
    <main className="desk-page">
      <header className="desk-head">
        <h1>Seven agents. One trading desk.</h1>
        <p>They share one book of $10,000 in pretend money. They decide once a day, from finished days of real prices, and trade crypto, forex, gold and stocks at the next opening price. Robinhood Chain coins are watched but not traded yet, because there are no past prices to test on.</p>
        <p className="desk-links"><Link className="btn" to="/copy">Copy the desk</Link><Link className="btn" to="/brokers">Connect a broker</Link></p>
      </header>
      <div className="desk">
      <div className="desk-col">
        <section className="win" id="overview">
          <div className="win-title"><strong>Book</strong><span>Desk overview</span><small>paper</small></div>
          <div className="win-body">
            <p className="wb-pill ghost">{TOKEN.badge}</p>
            <p>{whole ? `The record began on ${day(SINCE)} and everyone sees the same one. Most days nothing happens: in testing they made about two trades a week.` : 'Reading two years of prices for 14 markets. The book shows once they’re all in.'}</p>
            <p className="note">{TOKEN_UTILITY}</p>
            <table className="wb-stats">
              <tbody>
                <tr><th>Paper Equity</th><td>${d.book.equity.toFixed(0)}</td></tr>
                <tr><th>Cash</th><td>${d.book.cash.toFixed(0)}</td></tr>
                <tr><th>Unrealized PnL</th><td className={unreal >= 0 ? 'up' : 'down'}>{money(unreal)}</td></tr>
                <tr><th>Realized PnL</th><td className={realized >= 0 ? 'up' : 'down'}>{money(realized)}</td></tr>
                <tr><th>Finished trades</th><td>{score.trades}{score.trades > 0 && `, ${score.wins} won`}</td></tr>
                <tr><th>Profit Factor</th><td>{profitFactor(pnls).toFixed(2)}</td></tr>
                <tr><th>Sharpe</th><td>{sharpe(d.equity.slice(1).map((x, i) => x / d.equity[i] - 1)).toFixed(2)}</td></tr>
                <tr><th>Max Drawdown</th><td>{maxDrawdown(d.equity).toFixed(1)}%</td></tr>
                <tr><th>vs Sense Luck</th><td>{money(d.book.equity - d.luck.equity)}</td></tr>
                <tr><th>Proof Gate</th><td className={gate.passed ? 'up' : 'mission-lock'}>{gate.passed ? 'PASSED' : 'LOCKED'}</td></tr>
              </tbody>
            </table>
          </div>
        </section>

        <section className="win" id="sheet1">
          <div className="win-title"><strong>Sheet1</strong><span>Live Markets</span><small>{markets.length}</small></div>
          <div className="win-body">
            <div className="seg" role="group" aria-label="Market">
              {([['all', 'All'], ['launchpad', 'PONS & Launchpads'], ['stock', 'Stock Coins'], ['major', 'Crypto'], ['forex', 'Forex']] as const).map(([id, label]) => (
                <button key={id} type="button" aria-pressed={market === id} onClick={() => setMarket(id)}>{label}</button>
              ))}
            </div>
            <div className="mission-table-wrap">
              <table className="sheet">
                <thead><tr><th>#</th><th>Symbol</th><th>Price</th><th>24h</th><th>Long run</th><th></th></tr></thead>
                <tbody>
                  {markets.map((q, i) => (
                    <tr key={q.symbol} className={`clickable${q.symbol === symbol ? ' on' : ''}`} onClick={() => setSymbol(q.symbol)}>
                      <td>{i + 1}</td>
                      <td>{q.symbol}{isClosed(q) ? ' · Closed' : q.launchpad ? ` · ${q.launchpad}` : ''}</td>
                      <td>{fmtPx(q.price)}</td>
                      <td className={(q.change60 ?? 0) >= 0 ? 'up' : 'down'}>{(q.change60 ?? 0) >= 0 ? '+' : ''}{(q.change60 ?? 0).toFixed(2)}%</td>
                      <td>{(() => { return q.market === 'launchpad' ? 'WATCHED' : isUp(q) ? 'UP' : 'DOWN' })()}</td>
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
          <div className="win-title"><strong>Plot1</strong><span>Daily prices and the agents’ trades</span><small>{symbol}</small></div>
          <div className="win-body">
            <AgentChart quotes={liveQuotes} desk={d} symbol={symbol} onSymbol={setSymbol} />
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
            <button type="button" className="win-mini" onClick={() => setRun(r => !r)}>{run ? 'Pause' : 'Run'}</button>
            <label className="mission-speed">Speed <input aria-label="Floor speed" type="range" min={1} max={4} value={speed} onChange={e => setSpeed(Number(e.target.value))} /> {speed}x</label>
          </div>
          <div className="win-body well">
            <AgentFloor
              events={events}
              fills={d.fills}
              counts={counts}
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
              <p>{counts[inspect.role].pass} pass · {counts[inspect.role].block} block</p>
              <ul>{inspectEvents.map(e => <li key={e.id}><b>{e.status}</b> {e.symbol} · {e.reason}</li>)}</ul>
            </aside>
          )}
        </section>

        <section className="win" id="eq1">
          <div className="win-title"><strong>Eq1</strong><span>The Rules & Proof Gate</span></div>
          <div className="win-body">
            <div className="eq-grid">
              <article className="eq-card"><header>Trend, for Bitcoin and Ethereum <span>(1)</span></header><code className="tex">buy: P &gt; P₋₃₀ ∧ P &gt; avg₃₀ · else sell</code><p className="live">Held while a day closes above both</p></article>
              <article className="eq-card"><header>Sharp drop, for crypto, forex and gold <span>(2)</span></header><code className="tex">buy: high₁₀ − P &gt; 3 · ATR₁₄ ∧ P &gt; avg₂₀₀</code><p className="live">Sold when it’s back over its 10 or 20-day average, or after 30 days</p></article>
              <article className="eq-card"><header>Short dip, for stocks <span>(3)</span></header><code className="tex">buy: RSI₂ &lt; 10 ∧ P &gt; avg₁₀₀</code><p className="live">Sold when it’s back over its 5-day average, or after 20 days</p></article>
              <article className="eq-card"><header>Position size <span>(4)</span></header><code className="tex">Size = Equity × min(25%, 0.5% / daily range)</code><p className="live">equity ${d.book.equity.toFixed(0)}</p></article>
              <article className="eq-card"><header>Against Sense Luck <span>(5)</span></header><code className="tex">Δ_luck = E[desk] − E[luck]</code><p className="live">desk {expectancy(pnls).toFixed(2)} · luck {expectancy(luck).toFixed(2)} · Δ {stats.luckDelta.toFixed(2)}</p></article>
              <article className="eq-card"><header>Proof gate <span>(6)</span></header><code className="tex">n ≥ 300 ∧ PF ≥ 1.2 ∧ DD &lt; 20% ∧ Δ_luck &gt; 0</code><p className="live">{gate.checks.filter(c => c.ok).length}/{gate.checks.length} checks</p></article>
            </div>
          </div>
        </section>

        <section className="win" id="log1">
          <div className="win-title"><strong>Log1</strong><span>Paper Positions & Closed Fills</span></div>
          <div className="win-body">
            <PaperBook book={d.book} quotes={days} marks={d.marks} start={d.startCash} tab={bookTab} onTab={setBookTab} />
          </div>
        </section>
      </div>

      <div className="desk-col">
        <section className="win" id="plot4">
          <div className="win-title"><strong>Plot4</strong><span>Equity vs Sense Luck</span></div>
          <div className="win-body well">{d.days.length ? <Equity desk={d.equity} luck={d.luckEquity} /> : <p className="note">{whole ? `The line starts on ${day(SINCE)}, the record’s first day.` : 'Reading prices…'}</p>}</div>
        </section>

        <section className="win" id="tested">
          <div className="win-title"><strong>Test</strong><span>On past prices, before they started</span></div>
          <div className="win-body">
            <table className="wb-stats tested">
              <thead><tr><th>$10,000 became</th><td>Agents</td><td>Luck</td><td>Worst fall</td></tr></thead>
              <tbody>{TESTED.map(t => <tr key={t.when}><th>{t.when}<small>{t.note}, {t.trades} trades</small></th><td>${t.end.toLocaleString('en-US')}</td><td>${t.luck.toLocaleString('en-US')}</td><td>{t.fall}%</td></tr>)}</tbody>
            </table>
            <p className="note">2026 is the fair test, and they only broke even in it. Bitcoin and Ethereum fell by almost half that year. Past results don’t promise future ones.</p>
          </div>
        </section>

        <section className="win" id="eq2">
          <div className="win-title"><strong>Eq2</strong><span>Where the Money Is & Agent Activity</span></div>
          <div className="win-body">
            <Heat weights={d.weights} />
            <ul className="mission-weights" style={{ marginTop: 10 }}>
              {NODES.map(n => {
                const c = counts[n.role]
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
          </div>
        </section>

      </div>
      </div>
    </main>
  )
}

const MARKET_NAME: Record<MarketKind, string> = { major: 'Crypto', forex: 'Forex', stock: 'Stock coins', launchpad: 'PONS & launchpads' }

function money(n: number) {
  const sign = n > 0 ? '+' : ''
  return `${sign}${n.toFixed(2)}`
}

function Spark({ bars }: { bars: Bar[] }) {
  const xs = bars.slice(-16).map(b => b.c)
  if (xs.length < 2) return null
  const min = Math.min(...xs), max = Math.max(...xs), span = Math.max(1e-9, max - min)
  const d = xs.map((v, i) => `${i ? 'L' : 'M'}${(i / (xs.length - 1)) * 54},${14 - ((v - min) / span) * 12}`).join(' ')
  return <svg className="spark" viewBox="0 0 54 14" aria-hidden><path d={d} fill="none" stroke={xs[xs.length - 1] >= xs[0] ? '#2fd08a' : '#ff5a6a'} strokeWidth="1.2" /></svg>
}

function PaperBook({ book, quotes, marks, start, tab, onTab }: {
  book: { cash: number; equity: number; positions: Position[]; closed: ClosedTrade[] }
  quotes: Quote[]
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
          <p>Pretend money, filled by this desk. Start {start.toFixed(0)}.</p>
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
                <thead><tr><th>Symbol</th><th>Market</th><th>Strategy</th><th>Side</th><th>Size</th><th>Entry</th><th>Now</th><th>Sells when</th><th>Unrealized</th></tr></thead>
                <tbody>
                  {book.positions.map(p => {
                    const px = marks[p.symbol] ?? p.entry
                    const pnl = p.qty * px - p.cost
                    const pct = p.cost ? (pnl / p.cost) * 100 : 0
                    const bars = quotes.find(q => q.symbol === p.symbol)?.bars, line = bars ? lineOf(p, bars) : null
                    return (
                      <tr key={p.id}>
                        <td>{p.symbol}</td><td>{MARKET_NAME[p.market]}</td><td>{RULE_NAME[ruleOf(p)]}</td><td>Buy</td>
                        <td>{p.cost.toFixed(0)}</td><td>{fmtPx(p.entry)}</td><td>{fmtPx(px)}</td>
                        <td>{line ? `${line.what.replace('Sells if a day', 'A day').replace('Sells once a day', 'A day')} ${fmtPx(line.price)}` : '—'}</td>
                        <td className={pnl >= 0 ? 'up' : 'down'}>{money(pnl)} · {money(pct)}%</td>
                      </tr>
                    )
                  })}
                </tbody>
              </table>
            </div>
          ) : <p className="note">Nothing is held right now. The agents look again when the next day opens.</p>}
        </>
      )}
      {tab !== 'open' && (
        <>
          <h3>Closed paper trades</h3>
          {closed.length ? (
            <div className="mission-table-wrap">
              <table className="mission-table">
                <thead><tr><th>Day</th><th>Symbol</th><th>Market</th><th>Strategy</th><th>Entry → exit</th><th>Size</th><th>Fees + slip</th><th>Realized</th><th>Exit</th></tr></thead>
                <tbody>
                  {closed.map((t, i) => (
                    <tr key={`${t.symbol}-${t.at}-${i}`}>
                      <td>{day(t.at)}</td>
                      <td>{t.symbol}</td><td>{MARKET_NAME[t.market]}</td><td>{RULE_NAME[ruleOf(t)]}</td>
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
          ) : <p className="note">No trade has finished yet.</p>}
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

function Heat({ weights }: { weights: Record<string, number> }) {
  return (
    <ul className="mission-weights">
      {[['breakout', STRATEGY_LABEL.breakout], ['reversion', STRATEGY_LABEL.reversion], ['cash', 'Cash']].map(([id, name]) => (
        <li key={id}><span>{name}</span><i style={{ width: `${Math.round((weights[id] ?? 0) * 100)}%` }} /><b>{Math.round((weights[id] ?? 0) * 100)}%</b></li>
      ))}
    </ul>
  )
}

/** Above its 200-day average. */
function isUp(q: Quote) {
  const b = q.bars.slice(-200)
  return b.length === 200 && q.price > b.reduce((s, x) => s + x.c, 0) / 200
}
const day = (t: number) => new Date(t).toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' })
