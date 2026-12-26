// SOLSENSE Wallet: the signed-in wallet's pages under one row of tabs (components/WalletTabs.tsx). Coins and Send are Portfolio.tsx and Withdraw.tsx;
// Receive and Swap are here, and the quantum-safe key is Quantum.tsx. The wallet itself is Privy's or the person's own.
import { useAction, useQuery } from 'convex/react'
import { useEffect, useState } from 'react'
import { useSearchParams } from 'react-router-dom'
import { api } from '../../../convex/_generated/api'
import { isAddress, SOL_MINT } from '../../../convex/lib/market'
import { Address } from '../components/Bits'
import { Safety } from '../components/Safety'
import { Trade } from '../components/Trade'
import { openAccount, signIn, useAccount } from '../lib/account'
import { readMint } from '../lib/chain'
import { detailFirst } from '../lib/direct'
import { price, short } from '../lib/format'
import { usePoll, useTitle } from '../lib/hooks'

export function Receive() {
  useTitle('Receive | SOLSENSE Wallet')
  const { wallet, signedIn, restoring } = useAccount()
  const address = wallet?.address ?? ''
  const [qr, setQr] = useState('')
  useEffect(() => {
    let live = true
    setQr('')
    if (address) import('qrcode').then(m => m.toDataURL(address, { width: 480, margin: 2, errorCorrectionLevel: 'M' })).then(url => { if (live) setQr(url) }, e => console.warn('no QR code', e))
    return () => { live = false }
  }, [address])
  if (restoring) return <main className="coin coin-wait" role="status" aria-label="Loading your wallet"><span /><span /></main>
  if (!address) return <main className="empty"><h1>Receive SOL and coins</h1><p>Connect a wallet, or sign in with your email and we’ll make you one. Its address will show here.</p><button className="btn primary" onClick={() => (signedIn ? openAccount(true) : signIn())}>Connect wallet</button></main>
  return (
    <main className="withdraw receive-page">
      <h1>Receive</h1>
      <p>Send SOL or any Solana coin to this address.</p>
      {qr ? <img className="qr" src={qr} width={240} height={240} alt="QR code of your wallet’s address" /> : <span className="qr" aria-hidden />}
      <Address value={address} full />
      <p className="note">Only use the Solana network. Coins sent from another network, such as Ethereum, won’t arrive and may be lost.</p>
    </main>
  )
}

export function Swap() {
  useTitle('Swap | SOLSENSE Wallet')
  const { wallet } = useAccount()
  const official = useQuery(api.settings.officialToken, {})
  const [params, setParams] = useSearchParams()
  const asked = params.get('coin') ?? '', mint = isAddress(asked) && asked !== SOL_MINT ? asked : official ?? ''
  const [text, setText] = useState(''), [bad, setBad] = useState(false)

  const holdings = useAction(api.wallet.holdings), prices = useAction(api.market.tokens), load = useAction(api.market.token)
  const address = wallet?.address ?? ''
  const { data: mine = [] } = usePoll(`swap-list:${address}`, async () => {
    if (!address) return []
    const mints = (await holdings({ address })).map(h => h.mint).filter(m => m !== SOL_MINT).slice(0, 30)
    return mints.length ? (await prices({ mints })).map(r => ({ mint: r.mint, symbol: r.symbol })) : []
  }, 60_000)
  const { data: coin, error } = usePoll(`token:${mint}`, async () => (mint ? await detailFirst(load({ mint }), mint) : null), 15_000)
  const rules = usePoll(`mint:${mint}`, () => (mint ? readMint(mint) : Promise.reject(new Error('no coin yet'))), 300_000)
  const pick = (m: string) => { setParams({ coin: m }, { replace: true }); setText(''); setBad(false) }

  return (
    <main className="withdraw">
      <h1>Swap</h1>
      <form className="swap-pick" onSubmit={e => { e.preventDefault(); const m = text.trim(); if (isAddress(m) && m !== SOL_MINT) pick(m); else setBad(true) }}>
        <label className="field"><span>Coin to swap with SOL</span>
          <select value={mint} onChange={e => pick(e.target.value)}>
            {official && <option value={official}>SENSE</option>}
            {mine.filter(c => c.mint !== official).map(c => <option key={c.mint} value={c.mint}>{c.symbol} ({short(c.mint)})</option>)}
            {mint && mint !== official && !mine.some(c => c.mint === mint) && <option value={mint}>{coin?.symbol ?? 'Coin'} ({short(mint)})</option>}
          </select>
        </label>
        <label className="field"><span>Or paste a coin’s address</span><input value={text} spellCheck={false} autoComplete="off" autoCapitalize="off" placeholder="Solana coin address" onChange={e => { setText(e.target.value); setBad(false) }} /></label>
        {text && <button className="btn">Use this coin</button>}
        {bad && <p className="problem" role="alert">That isn’t a Solana coin’s address. Check that all of it was copied.</p>}
      </form>
      {coin && coin.mint === mint ? (
        <>
          <p className="swap-coin"><b>{coin.name}</b> <span>{price(coin.price)}</span> <Address value={coin.mint} /></p>
          <Trade key={mint} t={coin} mint={rules.data} initial={params.get('side') === 'sell' ? 'sell' : 'buy'} />
          <Safety t={coin} mint={rules.data} mintError={rules.error} />
        </>
      ) : mint ? <p className="note" role="status">{error || coin === null ? 'No market was found for this coin yet, so it can’t be swapped here.' : 'Loading the coin…'}</p> : null}
    </main>
  )
}
