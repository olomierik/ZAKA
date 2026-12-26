import { useAction, useQuery } from 'convex/react'
import { BadgeCheck, ExternalLink } from 'lucide-react'
import { useMemo, useState } from 'react'
import { Link, useParams, useSearchParams } from 'react-router-dom'
import { api } from '../../../convex/_generated/api'
import { isAddress, SOL_MINT, type Detail, type Trade as Deal } from '../../../convex/lib/market'
import { Address, Change, Icon, Pressure, StarButton } from '../components/Bits'
import { Chart } from '../components/Chart'
import { CurveBar, Safety } from '../components/Safety'
import { Trade } from '../components/Trade'
import { readMint } from '../lib/chain'
import { detailFirst, tradesOr } from '../lib/direct'
import { age, compact, dexName, price, short, usd } from '../lib/format'
import { rowSeen, useFlash, useNow, usePoll, useTitle } from '../lib/hooks'
import { mergeTrades, useLiveTrades } from '../lib/live'
import { FRAMES, type Frame } from '../lib/screen'

/** Trades read from Solana as they happen, with GeckoTerminal's older ones underneath. */
function Trades({ t, live }: { t: Detail; live: Deal[] }) {
  const load = useAction(api.market.trades)
  const now = useNow(2_000)
  const { data: older, error, retry } = usePoll(`trades:${t.pair}`, () => (t.pair ? tradesOr(load({ pair: t.pair, mint: t.mint }), t.pair, t.mint) : Promise.resolve([])), live.length ? 120_000 : 30_000)
  const data = useMemo(() => (live.length ? mergeTrades(live, older ?? []) : older), [live, older])
  return (
    <section className="panel trades" aria-labelledby="trades-h">
      <h2 id="trades-h">Latest trades {live.length > 0 && <span className="live-dot"><i aria-hidden /> Live</span>}</h2>
      {!data ? (
        <p className="note">{error ? <>Trades didn’t load. <button className="link" onClick={retry}>Try again</button></> : 'Loading trades…'}</p>
      ) : !data.length ? <p className="note">No recent trades in this pool.</p> : (
        <div className="table-wrap">
          <table>
            <thead><tr><th scope="col">Time</th><th scope="col">Side</th><th scope="col">Value</th><th scope="col">{t.symbol}</th><th scope="col">Price</th><th scope="col">Wallet</th><th scope="col"><span className="sr">Transaction</span></th></tr></thead>
            <tbody>
              {data.map(d => (
                <tr key={d.id}>
                  <td>{age(d.at, now)} ago</td>
                  <td className={d.side === 'buy' ? 'up' : 'down'}>{d.side === 'buy' ? 'Buy' : 'Sell'}</td>
                  <td>${compact(d.usd)}</td>
                  <td>{compact(d.amount)}</td>
                  <td>{price(d.price)}</td>
                  <td><a href={`https://solscan.io/account/${d.wallet}`} target="_blank" rel="noopener noreferrer">{short(d.wallet)}</a></td>
                  <td><a href={`https://solscan.io/tx/${d.tx}`} target="_blank" rel="noopener noreferrer" aria-label="View on Solscan"><ExternalLink size={13} /></a></td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </section>
  )
}

function Activity({ t }: { t: Detail }) {
  const [frame, setFrame] = useState<Frame>('h24')
  const buys = t.buys[frame], sells = t.sells[frame]
  return (
    <section className="panel" aria-label="Activity">
      <div className="frames" role="group" aria-label="Period">
        {FRAMES.map(f => <button key={f.id} aria-pressed={f.id === frame} onClick={() => setFrame(f.id)}><small>{f.label}</small><Change n={t.change[f.id]} /></button>)}
      </div>
      <dl className="facts">
        <div><dt>Volume</dt><dd>{usd(t.volume[frame])}</dd></div>
        <div><dt>Trades</dt><dd>{compact(buys + sells)}</dd></div>
      </dl>
      <div className="flow"><span className="up">{compact(buys)} buys</span><span className="down">{compact(sells)} sells</span><Pressure buys={buys} sells={sells} /></div>
    </section>
  )
}

function Coin({ t, stale }: { t: Detail; stale: boolean }) {
  const official = useQuery(api.settings.officialToken, {}) === t.mint
  const [params] = useSearchParams()
  // A mint's rules rarely change, so once every few minutes is enough.
  const mint = usePoll(`mint:${t.mint}`, () => readMint(t.mint), 300_000)
  const loadCoin = useAction(api.market.token)
  const sol = usePoll(t.quote === 'SOL' ? 'sol-usd' : 'no-sol', async () => (t.quote === 'SOL' ? (await detailFirst(loadCoin({ mint: SOL_MINT }), SOL_MINT))?.price ?? 0 : 0), 60_000)
  const live = useLiveTrades(t, sol.data ?? 0)
  const latest = live[0]?.price ?? t.price
  const flash = useFlash(latest)
  const now = useNow()
  useTitle(`${t.symbol} ${price(latest)} | ArcSense`)
  const thin = t.liquidity > 0 && t.liquidity < 10_000
  const young = t.createdAt > 0 && now - t.createdAt < 86_400_000
  return (
    <main className="coin">
      <header className="coin-head">
        <Icon src={t.icon} symbol={t.symbol} size={48} />
        <div className="coin-title">
          <h1>{t.name} {official && <span className="official-badge"><BadgeCheck size={15} /> Official SOLSENSE ($SENSE)</span>}</h1>
          <p>{t.symbol}/{t.quote}{t.dex && ` on ${dexName(t.dex)}`} <Address value={t.mint} /></p>
        </div>
        <div className="coin-price"><b className={'price ' + flash}>{price(latest)}</b><span><Change n={t.change.h24} /> <small>24h</small></span></div>
        <StarButton mint={t.mint} name={t.name} />
      </header>
      {stale && <p className="warn" role="status">Live updates are paused; the numbers may be a little old.</p>}
      <div className="coin-grid">
        <div className="coin-main">
          <Chart key={t.pair} pair={t.pair} mint={t.mint} createdAt={t.createdAt} live={t.price} trades={live} />
          <Trades t={t} live={live} />
        </div>
        <aside>
          <CurveBar t={t} />
          <Trade t={t} mint={mint.data} initial={params.get('side') === 'sell' ? 'sell' : 'buy'} />
          {(thin || young) && (
            <ul className="risks panel">
              {thin && <li>Thin liquidity: {usd(t.liquidity)}. A small trade can move the price a lot.</li>}
              {young && <li>This pool opened {age(t.createdAt, now)} ago.</li>}
            </ul>
          )}
          <Safety t={t} mint={mint.data} mintError={mint.error} />
          <Activity t={t} />
          <section className="panel" aria-label="Key figures">
            <dl className="facts">
              <div><dt>Market cap</dt><dd>{usd(t.marketCap)}</dd></div>
              <div><dt>Liquidity</dt><dd>{usd(t.liquidity)}</dd></div>
              <div><dt>Pool age</dt><dd>{age(t.createdAt, now)}</dd></div>
              {t.pair && <div><dt>Pool</dt><dd><Address value={t.pair} /></dd></div>}
            </dl>
            {t.links.length > 0 && <ul className="links">{t.links.map(l => <li key={l.url}><a href={l.url} target="_blank" rel="noopener noreferrer nofollow">{l.label}</a></li>)}</ul>}
          </section>
        </aside>
      </div>
    </main>
  )
}

export function Token() {
  const { mint = '' } = useParams()
  const load = useAction(api.market.token)
  const { data: live, error, retry } = usePoll(mint, loaded => (loaded || !isAddress(mint) ? load({ mint }) : detailFirst(load({ mint }), mint)), 15_000)
  const seen = useMemo(() => rowSeen(mint), [mint])
  const data = live === undefined && seen ? { ...seen, links: [] } : live
  if (data) return <Coin key={mint} t={data} stale={error} />
  if (data === null) {
    return <main className="empty"><h1>No Solana pool trades this address</h1><p>Check the address, or search for the coin by name.</p><Link className="btn primary" to="/screener">Back to the screener</Link></main>
  }
  if (error) return <main className="empty"><h1>This coin didn’t load</h1><p>The market data source didn’t answer.</p><button className="btn primary" onClick={retry}>Try again</button></main>
  return <main className="coin coin-wait" role="status" aria-label="Loading coin"><span /><span /></main>
}
