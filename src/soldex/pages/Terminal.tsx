// The terminal: every pair the seven agents trade, its chart, and what each agent says about it (owner, 27 December 2026: "I
// want the Agents to be seen on the terminal"). Under it, somebody's own pretend money. The rules are in src/core.
import { useQuery } from 'convex/react'
import { Check, X } from 'lucide-react'
import { useMemo, useState } from 'react'
import { Link, useSearchParams } from 'react-router-dom'
import { api } from '../../../convex/_generated/api'
import { brief, digitsOf, forexOpen, gaugesOf, PAIRS, pairOf, signalsOf, type Gauge, type Pair, type Signal } from '../../core/terminal'
import { Agents7 } from '../components/Agents7'
import { AllDay, clock, NEXT, Working } from '../components/AllDay'
import { AVERAGE, PairChart, type Mark } from '../components/PairChart'
import { useAccount } from '../lib/account'
import { useNow, usePoll, useTitle } from '../lib/hooks'
import { nameOf } from '../lib/marketNames'
import { FRAMES, loadBars, loadBoard, type Board, type Frame } from '../lib/terminal'
import '../terminal.css'

const GROUPS = [['forex', 'Forex'], ['metal', 'Gold and silver'], ['crypto', 'Crypto']] as const
/** A forex price this old while the market should be open: a holiday, or the feed is stuck. */
const OLD = 3 * 3_600_000
const percent = (n: number) => `${n > 0 ? '+' : ''}${n.toFixed(2)}%`
const show = (symbol: string, price: number) => price.toLocaleString('en-US', { minimumFractionDigits: digitsOf(symbol, price), maximumFractionDigits: digitsOf(symbol, price) })
const titleOf = (p: Pair) => (p.group === 'forex' ? p.symbol : nameOf(p.symbol))

export function Terminal() {
  const [params, setParams] = useSearchParams(), asked = params.get('pair'), pair = pairOf(asked ?? '') ?? PAIRS[0]
  const own: Frame = pair.quick ? '15m' : '1d', [chosen, setChosen] = useState<{ pair: string; frame: Frame } | null>(null), frame = chosen?.pair === pair.symbol ? chosen.frame : own
  const now = useNow(15_000), latest = useQuery(api.practice.latest, {})
  const { data: board, error: noBoard } = usePoll('terminal', loadBoard, 30_000)
  const seen = usePoll(`bars:${pair.symbol}:${own}`, () => loadBars(pair.symbol, own), 60_000)
  const other = usePoll(`bars:${pair.symbol}:${frame}`, () => (frame === own ? Promise.resolve([]) : loadBars(pair.symbol, frame)), 60_000), chart = frame === own ? seen : other
  const price = board?.[pair.symbol], week = pair.group === 'crypto' ? { open: true, next: now } : forexOpen(now), open = week.open && (pair.group === 'crypto' || !price || now - price[2] < OLD)
  useTitle(`${price ? `${show(pair.symbol, price[0])} ` : ''}${pair.symbol} | SOLSENSE`)

  const held = latest?.held.find(h => h.symbol === pair.symbol)
  const trades = useMemo(() => (latest?.trades ?? []).filter(t => t.symbol === pair.symbol), [latest, pair]), sales = trades.filter(t => t.made !== null)
  // The newest price belongs to the candle that's still going.
  const live = useMemo(() => {
    const bars = chart.data ?? [], last = bars[bars.length - 1], p = price?.[0]
    return last && p && open && Math.abs(p / last.c - 1) < 0.1 ? [...bars.slice(0, -1), { ...last, c: p, h: Math.max(last.h, p), l: Math.min(last.l, p) }] : bars
  }, [chart.data, price?.[0], open])
  const says = useMemo(() => {
    if (!seen.data?.length) return null
    const at = price?.[0] ?? seen.data[seen.data.length - 1].c
    return brief(pair, seen.data, {
      price: show(pair.symbol, at), open, opens: week.open ? '' : `It opens again ${new Date(week.next).toLocaleString([], { weekday: 'long', hour: 'numeric', minute: '2-digit' })}, your time.`,
      held: held && { why: held.why, made: held.made, strategy: held.strategy }, trades: { finished: sales.length, won: sales.filter(t => t.made! > 0).length }, next: pair.quick ? `at ${clock(NEXT(now))}` : 'when its next day opens',
    })
  }, [seen.data, price?.[0], pair, open, held, sales.length, now])
  const [on, setOn] = useState({ lines: true, signals: true })
  const signals = useMemo(() => signalsOf(pair, seen.data ?? []), [seen.data, pair]), gauges = useMemo(() => gaugesOf(pair, seen.data ?? []), [seen.data, pair])
  const marks = useMemo((): Mark[] => {
    const step = FRAMES.find(f => f.id === own)!.ms, real = trades.map(t => ({ at: t.at, side: t.side, real: true })), done = new Set(real.map(t => `${t.side} ${Math.floor(t.at / step)}`))
    return [...real, ...(on.signals ? signals.filter(s => !done.has(`${s.side} ${Math.floor(s.at / step)}`)) : [])]
  }, [trades, signals, on.signals, own])
  const lines = useMemo(() => (frame === own && on.lines ? [...(pair.rules.includes('trend') ? [30 as const] : []), ...(pair.rules.includes('drop') ? [200 as const] : [])] : []), [frame, own, pair, on.lines])
  const pick = (symbol: string) => setParams(symbol === PAIRS[0].symbol ? {} : { pair: symbol }, { replace: true })
  const holding = new Set(latest?.held.map(h => h.symbol))

  return (
    <main className="term">
      <Pairs board={board} problem={noBoard && !board} chosen={pair.symbol} holding={holding} onPick={pick} />
      <section className="term-main" aria-label={pair.symbol}>
        <header className="term-head">
          <label className="term-pick"><span className="sr">Pair</span>
            <select value={pair.symbol} onChange={e => pick(e.target.value)}>{GROUPS.map(([id, name]) => <optgroup key={id} label={name}>{PAIRS.filter(p => p.group === id).map(p => <option key={p.symbol} value={p.symbol}>{p.symbol}{holding.has(p.symbol) ? ' (in a trade)' : ''}</option>)}</optgroup>)}</select>
          </label>
          <h1>{pair.symbol}{titleOf(pair) !== pair.symbol && <small>{titleOf(pair)}</small>}</h1>
          {price && <p className="term-price"><b>{show(pair.symbol, price[0])}</b> <span className={price[1] < 0 ? 'down' : price[1] > 0 ? 'up' : ''}>{percent(price[1])}{open && ' today'}</span></p>}
          {!open && <span className="term-shut">Closed</span>}
          <div className="seg" role="group" aria-label="Candle length">{FRAMES.map(f => <button key={f.id} aria-pressed={f.id === frame} onClick={() => setChosen({ pair: pair.symbol, frame: f.id })}>{f.name}</button>)}</div>
        </header>
        <div className="term-chart">
          {live.length > 0 ? <PairChart id={`${pair.symbol} ${frame}`} bars={live} days={frame === '1d'} digits={digitsOf(pair.symbol, live[live.length - 1].c)} lines={lines} marks={marks} bought={held?.from} label={`${pair.symbol}, one candle for each ${FRAMES.find(f => f.id === frame)!.says}`} />
            : <p role="status">{chart.error ? 'This pair’s prices aren’t answering. Trying again…' : 'Reading prices…'}</p>}
        </div>
        <div className="term-note">
          <label><input type="checkbox" checked={on.signals} onChange={e => setOn({ ...on, signals: e.target.checked })} /> Buy and sell signals</label>
          <label><input type="checkbox" checked={on.lines} onChange={e => setOn({ ...on, lines: e.target.checked })} /> Averages</label>
          {lines.map(n => <span key={n}><i style={{ background: AVERAGE[n] }} aria-hidden /> {n}-{pair.quick ? 'candle' : 'day'} average</span>)}
          {on.lines && frame !== own && <span>Averages show on {FRAMES.find(f => f.id === own)!.name}, which the agents go by.</span>}
        </div>
        {gauges.length > 0 && <Signals pair={pair} gauges={gauges} signals={signals} days={seen.data!} />}
        <Account />
      </section>
      <section className="term-agents" aria-labelledby="seven-h">
        <h2 id="seven-h">The seven agents on {pair.symbol}</h2>
        {latest && <Working at={latest.at} />}
        <Agents7 symbol={pair.symbol} brief={says} problem={!says && seen.error ? 'They can’t judge it without prices. Trying again…' : undefined} />
      </section>
    </main>
  )
}

/** The indicators as they stand, what they need before they say buy, and what they said before. */
function Signals({ pair, gauges, signals, days }: { pair: Pair; gauges: Gauge[]; signals: Signal[]; days: { t: number }[] }) {
  const sales = signals.filter(s => s.made !== null), won = sales.filter(s => s.made! > 0).length, mean = sales.reduce((n, s) => n + s.made!, 0) / (sales.length || 1)
  const date = (t: number) => new Date(t).toLocaleString([], pair.quick ? { day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' } : { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' })
  return (
    <section className="term-signals" aria-labelledby="signals-h">
      <h2 id="signals-h">What makes them buy {pair.symbol}</h2>
      <div className="term-rules">
        {gauges.map(g => (
          <article key={g.name}>
            <h3>{g.name}<span className={g.buy ? 'up' : ''}>{g.buy ? 'Buy signal' : 'No signal'}</span></h3>
            <ul>{g.checks.map(c => <li key={c.text} className={c.ok ? 'ok' : ''}>{c.ok ? <Check size={15} aria-label="Yes" /> : <X size={15} aria-label="Not yet" />}{c.text}</li>)}</ul>
            <p>{g.sells}</p>
          </article>
        ))}
      </div>
      <details>
        <summary>Past signals here{sales.length > 0 && `: ${won} of ${sales.length} won, ${percent(mean)} each on average before costs`}</summary>
        {signals.length ? <ul className="easy-list">{[...signals].reverse().slice(0, 12).map(s => <li key={s.side + s.at}><div><b>{s.side === 'buy' ? 'Buy' : 'Sell'} at {show(pair.symbol, s.price)}</b><span>{s.why}</span></div><div>{s.made !== null && <b className={s.made < 0 ? 'down' : 'up'}>{percent(s.made)}</b>}<span>{date(s.at)}</span></div></li>)}</ul>
          : <p>No signal since {date(days[Math.min(200, days.length - 1)].t)}.</p>}
        <p className="fine">This is what the rules say on past prices. It isn’t a record of trades. Where the agents really traded, the chart says “Bought” or “Sold” in white.</p>
      </details>
    </section>
  )
}

function Pairs({ board, problem, chosen, holding, onPick }: { board?: Board; problem: boolean; chosen: string; holding: Set<string>; onPick: (s: string) => void }) {
  return (
    <nav className="term-pairs" aria-label="Pairs">
      {problem && <p className="note" role="status">Prices aren’t answering. Trying again…</p>}
      {GROUPS.map(([id, name]) => (
        <section key={id}>
          <h2>{name}</h2>
          <ul>{PAIRS.filter(p => p.group === id).map(p => {
            const q = board?.[p.symbol]
            return (
              <li key={p.symbol}><button aria-current={p.symbol === chosen || undefined} onClick={() => onPick(p.symbol)}>
                <b>{p.symbol}{holding.has(p.symbol) && <small>In a trade</small>}</b>
                <span>{q ? show(p.symbol, q[0]) : '…'}</span><span className={q ? (q[1] < 0 ? 'down' : q[1] > 0 ? 'up' : '') : ''}>{q ? percent(q[1]) : ''}</span>
              </button></li>
            )
          })}</ul>
        </section>
      ))}
    </nav>
  )
}

/** Somebody's own pretend money, or the button that starts it. */
function Account() {
  const { synced, restoring } = useAccount(), mine = useQuery(api.practice.mine, {}), daily = useQuery(api.desk.mine, synced ? {} : 'skip')
  return (
    <div className="sim easy term-account">
      {restoring || !mine ? <p className="note" role="status">Opening your account…</p> : <AllDay mine={mine} />}
      <nav className="easy-links" aria-label="More about the agents">
        <Link to="/agents/record">How they’ve done</Link>
        <Link to="/brokers">MT5 robot</Link>
        {daily && <Link to="/simulation">Your once-a-day account</Link>}
      </nav>
    </div>
  )
}
