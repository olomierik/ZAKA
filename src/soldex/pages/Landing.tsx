import { ArrowRight } from 'lucide-react'
import { lazy, Suspense, useEffect } from 'react'
import { Link } from 'react-router-dom'
import { GATE } from '../../core/proof'
import { digitsOf, PAIRS } from '../../core/terminal'
import { explorerToken } from '../../core/tokenConfig'
import { Address } from '../components/Bits'
import { greet } from '../lib/account'
import { BUYBACK_PERCENT } from '../lib/claim'
import { usePoll, useTitle } from '../lib/hooks'
import { nameOf } from '../lib/marketNames'
import { useOfficial } from '../lib/official'
import { X_HANDLE, X_URL } from '../lib/social'
import { loadBoard } from '../lib/terminal'
import '../terminal.css'

// The chart is a big download, so it comes after the page is up.
const AtWork = lazy(() => import('../components/AtWork').then(m => ({ default: m.AtWork })))
const COUNT = (group: string) => PAIRS.filter(p => p.group === group).length

export function Landing() {
  useTitle('SOLSENSE: seven agents trading forex and crypto')
  // Sign-in opens by itself for someone who arrives here.
  useEffect(greet, [])
  const official = useOfficial()

  return (
    <main className="landing">
      <section className="hero">
        <div className="hero-copy">
          <h1>The forex terminal with seven agents.</h1>
          <p>Open any pair and hear what each agent makes of it, from reading the price to buying and selling. They work through forex, gold and crypto by themselves, with pretend money at real prices until they’ve proven themselves.</p>
          <div className="hero-actions">
            <Link className="btn primary" to="/agents">Open the terminal <ArrowRight size={16} /></Link>
            <Link className="btn" to="/agents/record">How they’ve done</Link>
          </div>
        </div>
        <div className="hero-map"><Pairs /></div>
      </section>

      <Suspense fallback={<section className="at-work at-work-wait" aria-label="Loading the agents" />}><AtWork /></Suspense>

      <section className="split keys work">
        <div>
          <h2>Follow the seven</h2>
          <p>It’s all on paper for now, so you can watch how they do before any real money is involved.</p>
          <Link className="btn primary" to="/agents">Start with pretend money <ArrowRight size={16} /></Link>
        </div>
        <dl>
          <div><dt>{COUNT('forex')}</dt><dd>currency pairs, from EUR/USD to USD/ZAR, judged once a day</dd></div>
          <div><dt>{COUNT('metal')}</dt><dd>metals, gold and silver, once a day</dd></div>
          <div><dt>{COUNT('crypto')}</dt><dd>crypto pairs you’ll find at forex brokers. Bitcoin and Ether are judged every 15 minutes</dd></div>
        </dl>
      </section>

      <section className="split keys">
        <div>
          <h2>They have to beat luck first</h2>
          <p>Beside the seven runs a trader that buys at random. If the desk can’t do better than that, it’s only lucky, so real money stays locked until it passes every check.</p>
          <Link className="link" to="/agents/record">See where they stand</Link>
        </div>
        <dl>
          <div><dt>{GATE.trades}</dt><dd>finished trades at least</dd></div>
          <div><dt>{GATE.factor}×</dt><dd>as much won as lost, after costs</dd></div>
          <div><dt>{GATE.drop}%</dt><dd>the deepest fall allowed</dd></div>
          <div><dt>Luck</dt><dd>must do worse than the desk</dd></div>
        </dl>
      </section>

      <section className="official" id="token">
        <div>
          <h2>The SOLSENSE ($SENSE) token</h2>
          <p>{BUYBACK_PERCENT}% of the fees SOLSENSE collects goes to buying SENSE and burning it, which takes those coins out of supply for good. That starts once the coin launches. Today the fees come from <Link className="link" to="/claim">SOL Finder</Link>. We buy and burn by hand.</p>
          {official ? (
            <p>This is the only official address. Check it character by character before you buy.</p>
          ) : official === undefined ? (
            <p role="status">Loading the official address…</p>
          ) : (
            <p>It’s launching on Robinhood Chain through PONS, and its address isn’t published yet. When it is, it will appear here. Until then, any coin using the SENSE or SOLSENSE name is not ours.</p>
          )}
          <p>Our only X account is <a className="link" href={X_URL} target="_blank" rel="noopener noreferrer">@{X_HANDLE}</a>.</p>
        </div>
        {official && <div className="official-actions"><Address value={official} full /><a className="btn primary" href={explorerToken(official)} target="_blank" rel="noopener noreferrer">View the token <ArrowRight size={16} /></a></div>}
      </section>
    </main>
  )
}

const SHOWN = ['EUR/USD', 'GBP/USD', 'USD/JPY', 'AUD/USD', 'GBP/JPY', 'XAU/USD', 'BTC/USD', 'ETH/USD']
function Pairs() {
  const { data, error } = usePoll('terminal', loadBoard, 30_000)
  return (
    <ul className="home-pairs" aria-label="Pairs on the terminal">
      {SHOWN.map(s => {
        const q = data?.[s], digits = q ? digitsOf(s, q[0]) : 0
        return (
          <li key={s}><Link to={`/agents?pair=${s}`}>
            <b>{s}{nameOf(s) !== s && <small>{nameOf(s)}</small>}</b>
            <span>{q ? q[0].toLocaleString('en-US', { minimumFractionDigits: digits, maximumFractionDigits: digits }) : error ? 'No price' : '…'}</span>
            <span className={q ? (q[1] < 0 ? 'down' : q[1] > 0 ? 'up' : '') : ''}>{q && `${q[1] > 0 ? '+' : ''}${q[1].toFixed(2)}%`}</span>
          </Link></li>
        )
      })}
    </ul>
  )
}
