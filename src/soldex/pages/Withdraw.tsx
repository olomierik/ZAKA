// Sending SOL or a coin out of the wallet: fill in, review the full address, then sign (lib/withdraw.ts does the checking).
// A page rather than a window, because Privy's own windows can't draw over an open dialog.
import { useAction } from 'convex/react'
import { ExternalLink } from 'lucide-react'
import { useCallback, useEffect, useRef, useState } from 'react'
import { Link, useSearchParams } from 'react-router-dom'
import { api } from '../../../convex/_generated/api'
import { SOL_MINT } from '../../../convex/lib/market'
import { openAccount, refused, signIn, signOut, useAccount, type Held } from '../lib/account'
import { balances, readMint } from '../lib/chain'
import { compact, short, usd } from '../lib/format'
import { usePoll, useTitle } from '../lib/hooks'
import { fromUnits, toUnits } from '../lib/swap'
import { amountProblem, checkAddress, maxSol, planOf, rentFloor, signedInLately, trial, withdraw, WithdrawError, type Plan, type Step } from '../lib/withdraw'

const STEPS: Record<Step, string> = { checking: 'Checking the transfer…', signing: 'Waiting for your wallet…', sending: 'Sending to Solana…' }
const SOL_ROW = { mint: SOL_MINT, symbol: 'SOL', price: 0 }

export function Withdraw() {
  useTitle('Send | SOLSENSE Wallet')
  const { wallet: active, wallets, signedIn, restoring } = useAccount(), [params] = useSearchParams()
  const wallet = wallets.find(w => w.address === params.get('from')) ?? active
  if (restoring) return <main className="coin coin-wait" role="status" aria-label="Loading your wallet"><span /><span /></main>
  if (!wallet) return <main className="empty"><h1>Send to another wallet</h1><p>Sign in or connect your wallet to send SOL and coins to any Solana address.</p><button className="btn primary" onClick={() => (signedIn ? openAccount(true) : signIn())}>Connect wallet</button></main>
  return <Form key={wallet.address} wallet={wallet} />
}

function Form({ wallet }: { wallet: Held }) {
  const [params] = useSearchParams()
  const [mint, setMint] = useState(params.get('coin') || SOL_MINT)
  const [text, setText] = useState('')
  const [to, setTo] = useState(params.get('to') ?? '')
  const [held, setHeld] = useState<{ mint: string; sol: bigint; coin: bigint; decimals: number } | null>(null)
  const [review, setReview] = useState<{ plan: Plan; gets: bigint; cost: bigint; fresh: boolean } | null>(null)
  const [busy, setBusy] = useState<Step | 'review' | null>(null)
  const [done, setDone] = useState<{ ok: true; text: string; signature: string } | { ok: false; text: string } | null>(null)
  const heading = useRef<HTMLHeadingElement>(null)

  const holdings = useAction(api.wallet.holdings), prices = useAction(api.market.tokens)
  const { data: coins = [SOL_ROW], error: listError } = usePoll(`withdraw:${wallet.address}`, async () => {
    // Wrapped SOL is left out: it isn't the SOL people mean, and it has the same address here.
    const mints = (await holdings({ address: wallet.address })).map(h => h.mint).filter(m => m !== SOL_MINT)
    const groups = [[SOL_MINT, ...mints.slice(0, 29)], ...Array.from({ length: Math.ceil(Math.max(0, mints.length - 29) / 30) }, (_, i) => mints.slice(29 + i * 30, 59 + i * 30))]
    const rows = new Map((await Promise.all(groups.map(g => prices({ mints: g })))).flat().map(r => [r.mint, r]))
    return [SOL_MINT, ...mints].map(m => ({ mint: m, symbol: m === SOL_MINT ? 'SOL' : rows.get(m)?.symbol ?? short(m), price: rows.get(m)?.price ?? 0 }))
  }, 60_000)
  const coin = coins.find(c => c.mint === mint) ?? { mint, symbol: short(mint), price: 0 }

  const isSol = mint === SOL_MINT
  const refresh = useCallback(async () => {
    try {
      const [b, decimals] = await Promise.all([balances(wallet.address, mint), isSol ? 9 : readMint(mint).then(m => m.decimals)])
      setHeld({ mint, sol: b.sol, coin: b.coin, decimals })
    } catch (e) { console.warn('balance not read', e) }
  }, [wallet.address, mint, isSol])
  useEffect(() => { void refresh(); const timer = setInterval(refresh, 20_000); return () => clearInterval(timer) }, [refresh])
  const mine = held?.mint === mint ? held : null
  const have = mine && (isSol ? maxSol(mine.sol) : mine.coin)
  const amount = mine ? toUnits(text, mine.decimals) : null
  const show = (n: bigint, d: number) => `${fromUnits(n, d)} ${coin.symbol}`
  const worth = (n: bigint, d: number) => (coin.price > 0 ? usd((Number(n) / 10 ** d) * coin.price) : null)
  useEffect(() => { if (review) heading.current?.focus() }, [review])

  const fail = (e: unknown) => {
    console.warn('withdrawal stopped', e)
    setDone({ ok: false, text: refused(e) ? 'You turned the transfer down in your wallet. Nothing was sent.' : e instanceof WithdrawError ? e.message : 'The transfer was stopped before anything was sent. Try again.' })
  }
  const check = async () => {
    if (!mine) return
    setDone(null); setBusy('review')
    try {
      const [{ fresh }, floor] = await Promise.all([checkAddress(to.trim(), wallet.address), rentFloor()])
      const wrong = amountProblem({ mint, amount: amount ?? 0n }, mine.sol, mine.coin, fresh, floor)
      if (wrong) throw new WithdrawError(wrong)
      const plan = await planOf(wallet.address, to.trim(), mint, amount!)
      const { gets, cost } = await trial(plan)
      setReview({ plan, gets, cost, fresh })
    } catch (e) { fail(e) } finally { setBusy(null) }
  }
  const send = async () => {
    if (!review) return
    setDone(null)
    try {
      const signature = await withdraw(wallet, review.plan, review.gets, setBusy)
      setDone({ ok: true, signature, text: `Sent ${show(review.plan.amount, review.plan.decimals)} to ${short(review.plan.to)}.` })
      setText(''); setTo(''); setReview(null)
      void refresh()
    } catch (e) { fail(e) } finally { setBusy(null) }
  }
  const stale = wallet.made && !signedInLately()

  return (
    <main className="withdraw">
      <h1 ref={heading} tabIndex={-1}>{review && !stale ? 'Check and send' : 'Send'}</h1>
      <section className="panel trade" aria-label="Send">
        {stale ? (
          <>
            <p>For your safety, sending needs a sign-in from the last 15 minutes. Sign out, then sign in again and come back here.</p>
            <button className="btn primary wide" onClick={() => signOut().then(signIn, e => console.warn('sign-out failed', e))}>Sign in again</button>
          </>
        ) : review ? (
          <>
            <dl className="facts">
              <div><dt>You send</dt><dd>{show(review.plan.amount, review.plan.decimals)}{worth(review.plan.amount, review.plan.decimals) && <small> {worth(review.plan.amount, review.plan.decimals)}</small>}</dd></div>
              {review.gets < review.plan.amount && <div><dt>They receive</dt><dd>{show(review.gets, review.plan.decimals)}</dd></div>}
              <div><dt>Network cost</dt><dd>{fromUnits(review.cost, 9)} SOL</dd></div>
              <div><dt>Network</dt><dd>Solana</dd></div>
            </dl>
            <p className="to-address"><span>To this address</span><code>{review.plan.to}</code></p>
            <ul className="terms">
              <li>Compare the whole address with the one you meant. A transfer can’t be undone.</li>
              {review.fresh && <li>Nothing has ever been sent to this address. Make sure it’s right.</li>}
              {review.gets < review.plan.amount && <li>This coin takes a fee on every transfer, so less arrives than you send.</li>}
              {!isSol && <li>Sending to an exchange? Make sure it accepts {coin.symbol}, or the coins may be lost.</li>}
            </ul>
            <button className="btn primary wide" disabled={!!busy} onClick={send}>{busy && busy !== 'review' ? STEPS[busy] : `Send ${coin.symbol}`}</button>
            <button className="btn wide" disabled={!!busy} onClick={() => { setReview(null); setDone(null) }}>Go back</button>
          </>
        ) : (
          <form onSubmit={e => { e.preventDefault(); void check() }}>
            <label className="field"><span>Coin</span>
              <select value={mint} disabled={!!busy} onChange={e => { setMint(e.target.value); setText(''); setDone(null) }}>
                {(coins.some(c => c.mint === mint) ? coins : [...coins, coin]).map(c => <option key={c.mint} value={c.mint}>{c.symbol}{c.mint === SOL_MINT ? '' : ` (${short(c.mint)})`}</option>)}
              </select>
            </label>
            {listError && coins.length === 1 && <p className="note" role="status">Your other coins didn’t load. Trying again…</p>}
            <label className="amount">
              <span>Amount{have !== null && <button type="button" className="link" disabled={!!busy} onClick={() => { setText(fromUnits(have, mine!.decimals)); setDone(null) }}>Max {compact(Number(have) / 10 ** mine!.decimals)}</button>}</span>
              <span className="amount-box"><input inputMode="decimal" autoComplete="off" placeholder="0" value={text} disabled={!!busy} aria-label={`Amount in ${coin.symbol}`} onChange={e => { const v = e.target.value.replace(',', '.'); if (/^\d*\.?\d*$/.test(v)) { setText(v); setDone(null) } }} /><b>{coin.symbol}</b></span>
            </label>
            <label className="field"><span>To (Solana address)</span>
              <input value={to} disabled={!!busy} spellCheck={false} autoComplete="off" autoCapitalize="off" placeholder="Paste the address" onChange={e => { setTo(e.target.value); setDone(null) }} />
            </label>
            <button className="btn primary wide" disabled={!!busy || !amount || !to.trim()}>{busy ? 'Checking…' : 'Review'}</button>
          </form>
        )}
        <div role="status">
          {done && <p className={done.ok ? 'success' : 'problem'}>{done.text} {done.ok && <a className="link" href={`https://solscan.io/tx/${done.signature}`} target="_blank" rel="noopener noreferrer">See it on Solscan <ExternalLink size={12} /></a>}</p>}
        </div>
      </section>
      <p className="note">From {wallet.name}, {short(wallet.address)}. <Link className="link" to="/portfolio">See what it holds</Link></p>
    </main>
  )
}
