import { useQuery } from 'convex/react'
import { ArrowRight } from 'lucide-react'
import { useEffect, useMemo, useState } from 'react'
import { Link } from 'react-router-dom'
import { api } from '../../../convex/_generated/api'
import { Address, Change, Icon, Pressure } from '../components/Bits'
import { HeatMap } from '../components/HeatMap'
import { Search } from '../components/Search'
import { greet } from '../lib/account'
import { compact, price, usd } from '../lib/format'
import { useBoard, useTitle } from '../lib/hooks'
import { BUYBACK_PERCENT, FEE_PERCENT } from '../lib/claim'
import { FRAMES, NO_FILTERS, screen, type Frame } from '../lib/screen'
import { X_HANDLE, X_URL } from '../lib/social'

export function Landing() {
  useTitle('ArcSense: live Solana coin screener')
  // Sign-in opens by itself for someone who arrives here.
  useEffect(greet, [])
  const board = useBoard()
  const official = useQuery(api.settings.officialToken, {})
  const [frame, setFrame] = useState<Frame>('h24')
  const rows = useMemo(() => board?.rows ?? [], [board])
  const top = useMemo(() => screen(rows, { key: 'heat', dir: 'desc' }, 'h1', NO_FILTERS).slice(0, 6), [rows])
  const volume = rows.reduce((s, r) => s + r.volume.h24, 0)
  const trades = rows.reduce((s, r) => s + r.buys.h24 + r.sells.h24, 0)

  return (
    <main className="landing">
      <section className="hero">
        <div className="hero-copy">
          <h1>A desk you can watch think.</h1>
          <p>Seven local agents scan Solana coins, forex and crypto majors, refuse what fails a safety check, and only then size a paper trade. No model API. Live money stays locked until a strategy beats Sense Luck.</p>
          <Search hero />
          <div className="hero-actions">
            <Link className="btn primary" to="/agents">Open the desk <ArrowRight size={16} /></Link>
            <Link className="btn" to="/screener">Open the screener</Link>
            <Link className="btn" to="/claim">Find SOL stuck in your wallet</Link>
            {official && <Link className="btn" to={`/token/${official}`}>SENSE, our official coin</Link>}
          </div>
          {official && <div className="hero-ca"><span>Official SENSE address</span><Address value={official} full /></div>}
        </div>
        <div className="hero-map">
          <div className="map-head">
            <p>Size is volume. Colour is price.</p>
            <div className="seg" role="group" aria-label="Heat map period">
              {FRAMES.map(f => <button key={f.id} aria-pressed={f.id === frame} onClick={() => setFrame(f.id)}>{f.label}</button>)}
            </div>
          </div>
          {rows.length ? <HeatMap rows={rows} frame={frame} /> : <div className="heat heat-wait" role="status">Reading the market…</div>}
        </div>
      </section>

      {rows.length > 0 && (
        <dl className="tally">
          <div><dt>Coins on the board</dt><dd>{rows.length}</dd></div>
          <div><dt>Their volume, 24h</dt><dd>{usd(volume)}</dd></div>
          <div><dt>Their trades, 24h</dt><dd>{compact(trades)}</dd></div>
        </dl>
      )}

      <section className="finder-call">
        <div>
          <h2>Check a coin before you buy it</h2>
          <p>Paste a coin from Solana, Ethereum, Base, BNB Chain, Arbitrum or Robinhood Chain. We try real holders’ sales on a copy of the chain, see who can change the rules, and go back to the launch to see who grabbed it first. It’s free, and every rule we use is <Link className="link" to="/check/standard">published</Link>.</p>
        </div>
        <Link className="btn primary" to="/check">Check a coin <ArrowRight size={16} /></Link>
      </section>

      <section className="finder-call">
        <div>
          <h2>There may be SOL stuck in your wallet</h2>
          <p>Every coin you’ve bought left a small deposit behind, and Solana now asks for less than it used to. SOL Finder shows what you can claim back, on any wallet, without connecting it.</p>
          <p>Checking is free. If you claim, the fee is {FEE_PERCENT}%. <Link className="link" to="/claim#share">Share your link</Link> and half of that fee is yours on every claim it brings. {BUYBACK_PERCENT}% of what ArcSense keeps goes to buying SOLSENSE ($SENSE) and burning it.</p>
        </div>
        <Link className="btn primary" to="/claim">Check a wallet <ArrowRight size={16} /></Link>
      </section>

      <section className="finder-call">
        <div>
          <h2>SOLSENSE Wallet, with a quantum-safe key</h2>
          <p>Hold, receive, send and swap Solana coins, and bridge USDC to Base, Ethereum or Arbitrum. Then make a key built to resist quantum computers and link it to your wallet on Solana, in the format Solana’s developers have published. It doesn’t protect coins until Solana supports such keys, which its developers aim for by 31 March 2027.</p>
        </div>
        <Link className="btn primary" to="/quantum">Make a quantum-safe key <ArrowRight size={16} /></Link>
      </section>

      <section className="split">
        <div>
          <h2>Ranked by trading, not by who paid</h2>
          <p>Trending counts the last hour’s trades and volume, gives extra weight to the last five minutes, and adds a little for price. Coins that paid for promotion are labelled “Boosted” and get no lift.</p>
          <Link className="link" to="/screener">See the full list</Link>
        </div>
        <ol className="mini">
          {top.map(r => (
            <li key={r.mint}>
              <Link to={`/token/${r.mint}`}>
                <Icon src={r.icon} symbol={r.symbol} />
                <span className="coin-names"><span><b>{r.symbol}</b></span><small>{r.name}</small></span>
                <span className="mini-trades"><small>{compact(r.buys.h1 + r.sells.h1)} trades, 1h</small><Pressure buys={r.buys.h1} sells={r.sells.h1} /></span>
                <span className="mini-num"><b>{price(r.price)}</b><Change n={r.change.h1} /></span>
              </Link>
            </li>
          ))}
        </ol>
      </section>

      <section className="split keys">
        <div>
          <h2>From launch to open market</h2>
          <p>Follow coins from Pump.fun, Meteora, LaunchLab, LetsBonk, Bags and more, from their first minute to the day they graduate.</p>
          <Link className="link" to="/launchpads">See the launchpads</Link>
        </div>
        <dl>
          <div><dt>New</dt><dd>Launched minutes ago, newest first</dd></div>
          <div><dt>About to graduate</dt><dd>More than halfway to a full pool, read from Solana</dd></div>
          <div><dt>Graduated</dt><dd>Trading in an open pool for less than 3 days</dd></div>
          <div><dt>Your keys</dt><dd>Your wallet signs every trade. ArcSense never holds your coins</dd></div>
        </dl>
      </section>

      <section className="split keys">
        <div>
          <h2>Built for the keyboard</h2>
          <p>Go from the list to a coin and back without reaching for the mouse.</p>
        </div>
        <dl>
          <div><dt><kbd>/</kbd></dt><dd>Search any coin or address</dd></div>
          <div><dt><kbd>J</kbd> <kbd>K</kbd></dt><dd>Move down and up the list</dd></div>
          <div><dt><kbd>Enter</kbd></dt><dd>Open the coin</dd></div>
          <div><dt><kbd>S</kbd></dt><dd>Add it to your watchlist</dd></div>
        </dl>
      </section>

      <section className="official" id="token">
        <div>
          <h2>The SOLSENSE ($SENSE) token</h2>
          <p>{BUYBACK_PERCENT}% of the fees ArcSense collects goes to buying SOLSENSE ($SENSE) and burning it, which takes those coins out of supply for good. Today the fees come from <Link className="link" to="/claim">SOL Finder</Link>. We buy and burn by hand.</p>
          {official ? (
            <p>This is the only official address. Check it character by character before you buy.</p>
          ) : official === undefined ? (
            <p role="status">Loading the official address…</p>
          ) : (
            <p>The address isn’t published yet. When it is, it will appear here. Until then, any coin using the SENSE or SOLSENSE name is not ours.</p>
          )}
          <p>Our only X account is <a className="link" href={X_URL} target="_blank" rel="noopener noreferrer">@{X_HANDLE}</a>.</p>
        </div>
        {official && <div className="official-actions"><Address value={official} full /><Link className="btn primary" to={`/token/${official}`}>View the token <ArrowRight size={16} /></Link></div>}
      </section>
    </main>
  )
}
