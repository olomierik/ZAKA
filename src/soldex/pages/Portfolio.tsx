import { useAction } from 'convex/react'
import { useMemo } from 'react'
import { Link } from 'react-router-dom'
import { api } from '../../../convex/_generated/api'
import { SOL_MINT, type Row } from '../../../convex/lib/market'
import { Address, Change, Icon } from '../components/Bits'
import { openAccount, signIn, useAccount } from '../lib/account'
import { rpc } from '../lib/chain'
import { compact, price } from '../lib/format'
import { usePoll, useTitle } from '../lib/hooks'

const money = (n: number) => '$' + n.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })
/** Coins priced per visit, largest wallets included. */
const MOST = 150

export function Portfolio() {
  useTitle('SOLSENSE Wallet | ArcSense')
  const { wallet, signedIn, restoring } = useAccount()
  const address = wallet?.address ?? ''
  const holdings = useAction(api.wallet.holdings)
  const prices = useAction(api.market.tokens)
  const { data, error, retry } = usePoll(`portfolio:${address}`, async () => {
    if (!address) return null
    const [list, sol] = await Promise.all([holdings({ address }), rpc<{ value: number }>('getBalance', [address])])
    const mints = [SOL_MINT, ...list.map(h => h.mint)].slice(0, MOST)
    const groups: string[][] = []
    for (let i = 0; i < mints.length; i += 30) groups.push(mints.slice(i, i + 30))
    const rows = new Map((await Promise.all(groups.map(g => prices({ mints: g })))).flat().map(r => [r.mint, r]))
    return { sol: sol.value / 1e9, list, rows }
  }, 30_000)

  const { coins, solPrice, unpriced } = useMemo(() => {
    const coins = (data?.list ?? []).flatMap(h => { const r = data!.rows.get(h.mint); return r ? [{ r, amount: h.amount, value: h.amount * r.price }] : [] }).sort((a, b) => b.value - a.value)
    return { coins, solPrice: data?.rows.get(SOL_MINT)?.price ?? 0, unpriced: (data?.list.length ?? 0) - coins.length }
  }, [data])

  if (restoring) return <main className="coin coin-wait" role="status" aria-label="Loading your wallet"><span /><span /></main>
  if (!address) {
    return <main className="empty"><h1>See what your wallet holds</h1><p>Connect your wallet, or sign in with your email, to see your coins at live prices, and sell any of them from here.</p><button className="btn primary" onClick={() => (signedIn ? openAccount(true) : signIn())}>Connect wallet</button></main>
  }
  if (!data) {
    return error ? <main className="empty"><h1>Your coins didn’t load</h1><p>Solana’s node didn’t answer.</p><button className="btn primary" onClick={retry}>Try again</button></main>
      : <main className="coin coin-wait" role="status" aria-label="Loading your coins"><span /><span /></main>
  }
  const total = coins.reduce((s, c) => s + c.value, 0) + data.sol * solPrice
  return (
    <main className="portfolio">
      <header className="coin-head">
        <div className="coin-title"><h1>Your coins</h1><p><Address value={address} /></p></div>
        <div className="coin-price"><b>{money(total)}</b><span><small>{data.sol.toFixed(4)} SOL in the wallet</small></span></div>
        <Link className="btn" to="/withdraw">Send</Link>
      </header>
      {error && <p className="warn" role="status">Live updates are paused; the numbers may be a little old.</p>}
      {coins.length ? (
        <div className="table-wrap">
          <table className="coins held">
            <caption className="sr">Coins in your wallet</caption>
            <thead><tr><th className="c-coin" scope="col">Coin</th><th scope="col" className="c-vol">Amount</th><th scope="col">Value</th><th scope="col" className="c-age">Price</th><th scope="col">24h</th><th scope="col"><span className="sr">Trade</span></th></tr></thead>
            <tbody>{coins.map(({ r, amount, value }: { r: Row; amount: number; value: number }) => (
              <tr key={r.mint}>
                <th scope="row" className="c-coin"><Link to={`/token/${r.mint}`}><Icon src={r.icon} symbol={r.symbol} /><span className="coin-names"><span><b>{r.symbol}</b></span><small>{r.name}</small></span></Link></th>
                <td className="c-vol">{compact(amount)}</td><td>{money(value)}</td><td className="c-age">{price(r.price)}</td><td><Change n={r.change.h24} /></td>
                <td><Link className="btn small" to={`/token/${r.mint}?side=sell`}>Sell</Link></td>
              </tr>
            ))}</tbody>
          </table>
        </div>
      ) : <div className="empty"><h2>No coins with a market in this wallet</h2><Link className="btn primary" to="/screener">Find coins</Link></div>}
      {unpriced > 0 && <p className="note">{unpriced} more {unpriced === 1 ? 'token has' : 'tokens have'} no price{data.list.length >= MOST ? ' or didn’t fit in this list' : ''}, so {unpriced === 1 ? 'it isn’t' : 'they aren’t'} counted.</p>}
    </main>
  )
}
