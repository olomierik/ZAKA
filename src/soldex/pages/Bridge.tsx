// Bridging SOL or USDC from Solana to another network: fill in, review, sign once, then watch it arrive (lib/bridge.ts).
import { useAction, useQuery } from 'convex/react'
import { ExternalLink } from 'lucide-react'
import { useCallback, useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import { api } from '../../../convex/_generated/api'
import { amountProblem, bridge, BridgeError, costOf, delivery, getQuote, keepLast, KEEP, NETWORKS, readAddress, readLast, RECORD, STOP, symbolOut, trial, USDC, viaCircle, WARN, type Ask, type Delivery, type Last, type Quote, type Step } from '../lib/bridge'
import { openAccount, refused, signIn, signOut, useAccount, type Held } from '../lib/account'
import { balances, SOL_MINT } from '../lib/chain'
import { compact, short, usd } from '../lib/format'
import { usePoll, useTitle } from '../lib/hooks'
import { fromUnits, toUnits } from '../lib/swap'
import { rentFloor, signedInLately } from '../lib/withdraw'

const STEPS: Record<Step, string> = { checking: 'Checking the transfer…', signing: 'Waiting for your wallet…', sending: 'Sending from Solana…' }
/** USDC to its last digit, so "at least" is never rounded up. Six figures is plenty for the rest. */
const show = (n: bigint, decimals: number) => (Number(n) / 10 ** decimals).toLocaleString('en-US', decimals === 6 ? { maximumFractionDigits: 6 } : { maximumSignificantDigits: 6 })

export function Bridge() {
  useTitle('Bridge | SOLSENSE Wallet')
  const { wallet, signedIn, restoring } = useAccount()
  // USDC always works, through Circle. SOL and BNB Chain need Relay, whose key may not be saved.
  const relay = useQuery(api.bridge.ready, {})
  if (restoring || relay === undefined) return <main className="coin coin-wait" role="status" aria-label="Loading your wallet"><span /><span /></main>
  if (!wallet) return <main className="empty"><h1>Bridge to another network</h1><p>Move {relay ? 'SOL or USDC from Solana to Base, Ethereum, Arbitrum or BNB Chain' : 'USDC from Solana to Base, Ethereum or Arbitrum'}. Connect your wallet to start.</p><button className="btn primary" onClick={() => (signedIn ? openAccount(true) : signIn())}>Connect wallet</button></main>
  return <Form key={wallet.address} wallet={wallet} all={relay} />
}

function Form({ wallet, all }: { wallet: Held; all: boolean }) {
  const networks = all ? NETWORKS : NETWORKS.filter(n => viaCircle({ give: 'USDC', get: 'USDC', network: n }))
  const [give, setGive] = useState<Ask['give']>('USDC'), [get, setGet] = useState<Ask['get']>('USDC')
  const [network, setNetwork] = useState(NETWORKS[0])
  const [text, setText] = useState(''), [to, setTo] = useState('')
  const [held, setHeld] = useState<{ sol: bigint; usdc: bigint } | null>(null)
  const [review, setReview] = useState<{ ask: Ask; quote: Quote; cost: number | null; sol: bigint } | null>(null)
  const [agreed, setAgreed] = useState(false)
  const [busy, setBusy] = useState<Step | 'review' | null>(null), [problem, setProblem] = useState('')
  const [last, setLast] = useState<Last | null>(readLast)

  const relay = useAction(api.bridge.quote), prices = useAction(api.market.tokens)
  const { data: price } = usePoll('bridge-prices', async () => Object.fromEntries((await prices({ mints: [SOL_MINT, ...new Set(NETWORKS.map(n => n.twin))] })).map(r => [r.mint, r.price])), 60_000)
  const refresh = useCallback(() => balances(wallet.address, USDC).then(b => setHeld({ sol: b.sol, usdc: b.coin }), e => console.warn('balance not read', e)), [wallet.address])
  useEffect(() => { void refresh(); const t = setInterval(refresh, 20_000); return () => clearInterval(t) }, [refresh])

  const decimals = give === 'SOL' ? 9 : 6, amount = toUnits(text, decimals)
  const most = held && (give === 'SOL' ? (held.sol > KEEP ? held.sol - KEEP : 0n) : held.usdc)
  const fail = (e: unknown) => {
    console.warn('bridge stopped', e)
    setProblem(refused(e) ? 'You turned the transfer down in your wallet. Nothing was sent.' : e instanceof BridgeError ? e.message : 'The transfer was stopped before anything was sent. Try again.')
  }
  const check = async () => {
    if (!held) return
    setProblem(''); setAgreed(false); setBusy('review')
    try {
      const wrong = amountProblem(give, amount ?? 0n, held.sol, held.usdc, await rentFloor(), viaCircle({ give, get, network }) ? RECORD : 0n)
      if (wrong) throw new BridgeError(wrong)
      const ask: Ask = { from: wallet.address, to: await readAddress(to), network, give, get, amount: amount! }
      const quote = await getQuote(ask, relay)
      const { cost: sol } = await trial(ask, quote)
      setReview({ ask, quote, sol, cost: price ? costOf(ask, quote, price[SOL_MINT] ?? 0, price[network.twin] ?? 0) : null })
    } catch (e) { fail(e) } finally { setBusy(null) }
  }
  const send = async () => {
    if (!review) return
    setProblem('')
    const { ask, quote } = review
    try {
      const sent = await bridge(wallet, ask, quote, relay, setBusy)
      const next: Last = { ...sent, at: Date.now(), network: ask.network.id, text: `${show(ask.amount, decimals)} ${ask.give} to ${ask.network.name}, for ${short(ask.to)}` }
      keepLast(next)
      setLast(next); setReview(null); setText('')
      void refresh()
    } catch (e) { fail(e) } finally { setBusy(null) }
  }

  const cost = review?.cost ?? null, circle = review?.quote.most !== undefined, dear = cost !== null && cost > WARN, blocked = cost !== null && (cost > STOP || cost < -0.1)
  const worth = (n: bigint) => { const p = give === 'SOL' ? price?.[SOL_MINT] ?? 0 : 1; return p > 0 ? usd((Number(n) / 10 ** decimals) * p) : '' }
  const stale = wallet.made && !signedInLately()
  return (
    <main className="withdraw bridge">
      <h1>{review && !stale ? 'Check and bridge' : 'Bridge'}</h1>
      {last && <Arriving last={last} onClear={() => { keepLast(null); setLast(null) }} />}
      <section className="panel trade" aria-label="Bridge">
        {stale ? (
          <>
            <p>For your safety, bridging needs a sign-in from the last 15 minutes. Sign out, then sign in again and come back here.</p>
            <button className="btn primary wide" onClick={() => signOut().then(signIn, e => console.warn('sign-out failed', e))}>Sign in again</button>
          </>
        ) : review ? (
          <>
            <dl className="facts">
              <div><dt>You send</dt><dd>{show(review.ask.amount, decimals)} {give} <small>{worth(review.ask.amount)}</small></dd></div>
              <div><dt>Arrives on {review.ask.network.name}</dt><dd>{circle ? 'at least' : 'about'} {show(review.quote.out, review.quote.decimals)} {review.quote.symbol}</dd></div>
              {circle ? <div><dt>Circle’s fee, at most</dt><dd>{show(review.quote.most!, 6)} USDC</dd></div> : <div><dt>At least</dt><dd>{show(review.quote.minOut, review.quote.decimals)} {review.quote.symbol}</dd></div>}
              <div><dt>Cost of the bridge</dt><dd>{cost === null ? 'Couldn’t be worked out' : `${Math.max(0, cost * 100).toFixed(1)}%`}</dd></div>
              <div><dt>Solana’s costs, from your SOL</dt><dd>{show(review.sol, 9)} SOL</dd></div>
              <div><dt>Usually takes</dt><dd>under a minute</dd></div>
            </dl>
            <p className="to-address"><span>To this address on {review.ask.network.name}</span><code>{review.ask.to}</code></p>
            <ul className="terms">
              <li>Compare the whole address with the one you meant. A transfer can’t be undone.</li>
              <li>Don’t send to an exchange unless it accepts {review.quote.symbol} on {review.ask.network.name}.</li>
              <li>{circle ? 'Circle, the company behind USDC, delivers it. The USDC is removed from Solana and issued again over there.' : 'Relay, a separate company, delivers it. If it can’t, it should refund you on Solana or to this address.'}</li>
            </ul>
            {blocked ? <p className="problem">{cost! > STOP ? 'The bridge would cost too much for this amount. Try a larger one.' : 'This quote doesn’t match market prices, so it was stopped. Try again later.'}</p>
              : (dear || cost === null) && <label className="quantum-sure"><input type="checkbox" checked={agreed} onChange={e => setAgreed(e.target.checked)} /> {cost === null ? 'The cost couldn’t be checked. I’ve looked at the amounts above' : `I accept losing ${(cost * 100).toFixed(1)}% to the bridge`}</label>}
            <button className="btn primary wide" disabled={!!busy || blocked || ((dear || cost === null) && !agreed)} onClick={send}>{busy && busy !== 'review' ? STEPS[busy] : `Bridge to ${review.ask.network.name}`}</button>
            <button className="btn wide" disabled={!!busy} onClick={() => { setReview(null); setProblem('') }}>Go back</button>
          </>
        ) : (
          <form onSubmit={e => { e.preventDefault(); void check() }}>
            <label className="field"><span>From Solana</span><select value={give} disabled={!!busy} onChange={e => { setGive(e.target.value as Ask['give']); setText(''); setProblem('') }}><option>USDC</option>{all && <option>SOL</option>}</select></label>
            <label className="amount">
              <span>Amount{most !== null && <button type="button" className="link" disabled={!!busy} onClick={() => { setText(fromUnits(most, decimals)); setProblem('') }}>Max {compact(Number(most) / 10 ** decimals)}</button>}</span>
              <span className="amount-box"><input inputMode="decimal" autoComplete="off" placeholder="0" value={text} disabled={!!busy} aria-label={`Amount in ${give}`} onChange={e => { const v = e.target.value.replace(',', '.'); if (/^\d*\.?\d*$/.test(v)) { setText(v); setProblem('') } }} /><b>{give}</b></span>
            </label>
            <div className="bridge-to">
              <label className="field"><span>To network</span><select value={network.id} disabled={!!busy} onChange={e => setNetwork(networks.find(n => n.id === Number(e.target.value)) ?? networks[0])}>{networks.map(n => <option key={n.id} value={n.id}>{n.name}</option>)}</select></label>
              <label className="field"><span>Receive</span><select value={get} disabled={!!busy} onChange={e => setGet(e.target.value as Ask['get'])}><option value="USDC">USDC</option>{all && <option value="coin">{symbolOut({ get: 'coin', network })}</option>}</select></label>
            </div>
            <label className="field"><span>Your address on {network.name}</span><input value={to} disabled={!!busy} spellCheck={false} autoComplete="off" autoCapitalize="off" placeholder="0x…" onChange={e => { setTo(e.target.value); setProblem('') }} /></label>
            <button className="btn primary wide" disabled={!!busy || !amount || !to.trim() || !held}>{busy ? 'Checking…' : 'Review'}</button>
          </form>
        )}
        {problem && <p className="problem" role="alert">{problem}</p>}
      </section>
      <p className="note">{!all && <>Only have SOL? <Link className="link" to="/wallet/swap">Swap some to USDC</Link> first. </>}Only out of Solana for now. ArcSense adds no fee.</p>
    </main>
  )
}

function Arriving({ last, onClear }: { last: Last; onClear: () => void }) {
  const [d, setD] = useState<Delivery>({ state: 'waiting' }), [long, setLong] = useState(false)
  useEffect(() => {
    let live = true, timer: ReturnType<typeof setTimeout>
    const ask = async () => {
      const next = await delivery(last).catch(() => null)
      if (!live) return
      if (next) setD(next)
      setLong(Date.now() - last.at > 180_000)
      if (!next || next.state === 'waiting') timer = setTimeout(ask, Date.now() - last.at > 180_000 ? 20_000 : 3_000)
    }
    void ask()
    return () => { live = false; clearTimeout(timer) }
  }, [last])
  const network = NETWORKS.find(n => n.id === last.network)!
  return (
    <section className="bridge-last" aria-live="polite">
      <p><b>{d.state === 'arrived' ? 'Arrived' : d.state === 'refunded' ? 'Refunded' : d.state === 'failed' ? 'Not delivered' : 'On its way'}:</b> {last.text}</p>
      {d.state === 'waiting' && long && <p>It’s taking longer than usual. {last.id ? <>Your deposit is recorded on Solana, so keep this request number for Relay’s support: <code>{last.id}</code></> : 'Your transfer is recorded on Solana, and Circle can still deliver it. This page keeps checking.'}</p>}
      {d.state === 'refunded' && <p>Relay couldn’t deliver it, and says it sent the money back.</p>}
      {d.state === 'failed' && <p>{last.id ? <>Contact Relay’s support with this request number: <code>{last.id}</code></> : 'Circle couldn’t deliver it by itself. The transfer is still recorded on Solana and can be finished by hand: contact Circle’s support with the Solana link below.'}</p>}
      <p>
        <a className="link" href={`https://solscan.io/tx/${last.signature}`} target="_blank" rel="noopener noreferrer">Solana <ExternalLink size={12} /></a>{' '}
        {d.state === 'arrived' && d.tx && <a className="link" href={network.tx + d.tx} target="_blank" rel="noopener noreferrer">{network.name} <ExternalLink size={12} /></a>}{' '}
        {d.state !== 'waiting' && <button className="link" onClick={onClear}>Clear</button>}
      </p>
    </section>
  )
}
