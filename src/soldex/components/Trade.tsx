// Buying and selling a coin, on its page.
import { ArrowDown, ExternalLink } from 'lucide-react'
import { useCallback, useEffect, useState } from 'react'
import { SOL_MINT, type Detail } from '../../../convex/lib/market'
import { balances, type Mint } from '../lib/chain'
import { openAccount, refused, signIn, useAccount } from '../lib/account'
import { compact, price, usd } from '../lib/format'
import { fromUnits, getOrder, swap, SwapError, toUnits, type Order, type Step } from '../lib/swap'

/** SOL kept back by Max, for this trade's network fees and the next one's. */
const KEEP = 10_000_000n
const SLIPPAGE: { bps: number | null; label: string }[] = [{ bps: null, label: 'Auto' }, { bps: 100, label: '1%' }, { bps: 300, label: '3%' }, { bps: 1000, label: '10%' }]
const STEPS: Record<Step, string> = { checking: 'Checking the trade…', signing: 'Waiting for your wallet…', sending: 'Sending to Solana…' }

/** How far a quote is from the coin's market price, as a fraction: above 0 is worse for the trader, below 0 better. */
export function gapOf(o: Order, side: 'buy' | 'sell', coinPrice: number, decimals: number): number {
  const coins = Number(side === 'buy' ? o.out : o.amount) / 10 ** decimals
  const paid = side === 'buy' ? o.inUsd : coins * coinPrice
  const got = side === 'buy' ? coins * coinPrice : o.outUsd
  return paid > 0 && got > 0 ? 1 - got / paid : 0
}

const DANGER: Record<string, string> = {
  'permanent-delegate': 'its creator can take coins out of any wallet', pausable: 'its creator can stop all trading', 'non-transferable': 'it can’t be sold',
  'frozen-by-default': 'new holders are frozen until its creator allows them',
}
/** What about this coin a buyer must accept before buying. */
export function dangers(m: Mint | undefined): string[] {
  if (!m) return []
  return [...(m.freezeAuthority ? ['its creator can freeze your coins so you can’t sell'] : []), ...m.danger.map(d => DANGER[d] ?? d)]
}

export function Trade({ t, mint, initial }: { t: Detail; mint: Mint | undefined; initial: 'buy' | 'sell' }) {
  const { wallet: signer, signedIn, restoring } = useAccount()
  const [side, setSide] = useState(initial)
  const [text, setText] = useState('')
  const [slippage, setSlippage] = useState<number | null>(null)
  const [held, setHeld] = useState<{ sol: bigint; coin: bigint } | null>(null)
  const [quote, setQuote] = useState<{ key: string; order?: Order; error?: string } | null>(null)
  const [accepted, setAccepted] = useState('')
  const [step, setStep] = useState<Step | null>(null)
  const [done, setDone] = useState<{ ok: true; text: string; signature: string } | { ok: false; text: string } | null>(null)

  const buying = side === 'buy'
  const decimals = mint?.decimals
  const amount = decimals === undefined ? null : toUnits(text, buying ? 9 : decimals)
  const key = amount ? `${side}:${amount}:${slippage}` : ''
  const address = signer?.address

  const refresh = useCallback(() => {
    if (!address) { setHeld(null); return }
    balances(address, t.mint).then(setHeld, e => console.warn('balances not read', e))
  }, [address, t.mint])
  useEffect(() => { refresh(); const timer = setInterval(refresh, 20_000); return () => clearInterval(timer) }, [refresh])

  // A quote shortly after typing stops, and a new one every 12 seconds while the page is on screen.
  useEffect(() => {
    if (!key || step) return
    let live = true
    const ask = { inputMint: buying ? SOL_MINT : t.mint, outputMint: buying ? t.mint : SOL_MINT, amount: amount!, taker: null, slippageBps: slippage }
    const run = () => {
      if (document.hidden) return
      getOrder(ask).then(
        order => { if (live) setQuote({ key, order }) },
        e => { if (live) setQuote(q => (q?.key === key && q.order ? q : { key, error: e instanceof SwapError ? e.message : 'The quote didn’t load.' })) },
      )
    }
    const first = setTimeout(run, 450)
    const timer = setInterval(run, 12_000)
    return () => { live = false; clearTimeout(first); clearInterval(timer) }
  }, [key, step, t.mint])

  const order = key && quote?.key === key ? quote.order : undefined
  const outDecimals = buying ? decimals ?? 0 : 9
  const gap = order && decimals !== undefined ? gapOf(order, side, t.price, decimals) : 0
  const worse = Math.max(order?.impact ?? 0, gap)
  const percent = Math.round(worse * 100)
  const have = held && (buying ? held.sol : held.coin)
  const short = amount !== null && have !== null && amount > have
  const warnings = [
    ...(buying ? dangers(mint).map(d => `${t.symbol} is risky: ${d}.`) : []),
    ...(worse >= 0.15 ? [`You would get ${percent}% less than the market price. The pool is small for this amount, or it charges a high launch fee.`] : []),
    ...(gap <= -0.25 ? ['This quote is far better than the market price, which can mean a trap pool.'] : []),
  ]
  const terms = warnings.join('|')
  const blocked = worse >= 0.5

  const fill = (part: number) => {
    if (!held || decimals === undefined) return
    const max = buying ? (held.sol > KEEP ? held.sol - KEEP : 0n) : held.coin
    setText(fromUnits((max * BigInt(part)) / 100n, buying ? 9 : decimals))
  }
  const go = async () => {
    if (!signer || !order || !amount) return
    setDone(null)
    try {
      const { signature, order: filled } = await swap(signer, { inputMint: order.inputMint, outputMint: order.outputMint, amount, slippageBps: slippage }, order, setStep)
      const got = Number(filled.out) / 10 ** outDecimals
      setDone({ ok: true, signature, text: buying ? `Bought about ${compact(got)} ${t.symbol}.` : `Sold for about ${got.toFixed(4)} SOL.` })
      setText('')
      refresh()
      setTimeout(refresh, 3_000)
    } catch (e) {
      console.warn('trade stopped', e)
      setDone({ ok: false, text: refused(e) ? 'You turned the trade down in your wallet. Nothing was sent.' : e instanceof SwapError ? e.message : 'The trade was stopped before anything was sent. Try again.' })
      setQuote(null)
    } finally { setStep(null) }
  }

  const action = !signer ? null
    : step ? STEPS[step]
    : !amount ? 'Enter an amount'
    : short ? (buying ? 'Not enough SOL' : `Not enough ${t.symbol}`)
    : blocked ? 'The price is too far off to trade'
    : !order ? (quote?.key === key && quote.error ? 'No quote' : 'Getting a price…')
    : terms && accepted !== terms ? 'Tick the box to continue'
    : ''
  return (
    <section className="panel trade" id="trade" aria-label={`Trade ${t.symbol}`}>
      <div className="sides" role="group" aria-label="Buy or sell">
        <button aria-pressed={buying} className="s-buy" disabled={!!step} onClick={() => { setSide('buy'); setText('') }}>Buy</button>
        <button aria-pressed={!buying} className="s-sell" disabled={!!step} onClick={() => { setSide('sell'); setText('') }}>Sell</button>
      </div>
      <label className="amount">
        <span>{buying ? 'You pay' : 'You sell'}{have !== null && <button type="button" className="link" onClick={() => fill(100)}>Max {compact(Number(have) / 10 ** (buying ? 9 : decimals ?? 0))}</button>}</span>
        <span className="amount-box"><input inputMode="decimal" autoComplete="off" placeholder="0" value={text} disabled={!!step} aria-label={`Amount in ${buying ? 'SOL' : t.symbol}`} onChange={e => { const v = e.target.value.replace(',', '.'); if (/^\d*\.?\d*$/.test(v)) { setText(v); setDone(null) } }} /><b>{buying ? 'SOL' : t.symbol}</b></span>
      </label>
      <div className="presets">
        {buying ? ['0.1', '0.5', '1', '5'].map(v => <button key={v} disabled={!!step} onClick={() => { setText(v); setDone(null) }}>{v}</button>)
          : [25, 50, 75, 100].map(v => <button key={v} disabled={!!step || !held?.coin} onClick={() => { fill(v); setDone(null) }}>{v}%</button>)}
      </div>
      <div className="receive">
        <ArrowDown size={15} aria-hidden />
        <span>You receive about</span>
        <b>{order ? `${compact(Number(order.out) / 10 ** outDecimals)} ${buying ? t.symbol : 'SOL'}` : '–'}</b>
        {order && <small>{usd(buying ? (Number(order.out) / 10 ** outDecimals) * t.price : order.outUsd)}</small>}
      </div>
      {key && quote?.key === key && quote.error && <p className="problem" role="status">{quote.error}</p>}
      {warnings.length > 0 && (
        <div className="terms">
          <ul>{warnings.map(w => <li key={w}>{w}</li>)}</ul>
          {!blocked && <label><input type="checkbox" checked={accepted === terms} onChange={e => setAccepted(e.target.checked ? terms : '')} /> I understand and want to trade anyway</label>}
        </div>
      )}
      {!signer ? <button className="btn primary wide" disabled={restoring} onClick={() => (signedIn ? openAccount(true) : signIn())}>{restoring ? 'Loading your wallet…' : signedIn ? 'Connect your wallet to trade' : 'Connect wallet to trade'}</button>
        : <button className={'btn wide ' + (buying ? 'go-buy' : 'go-sell')} disabled={action !== ''} onClick={go}>{action || `${buying ? 'Buy' : 'Sell'} ${t.symbol}`}</button>}
      <div role="status">
        {done && <p className={done.ok ? 'success' : 'problem'}>{done.text} {done.ok && <a className="link" href={`https://solscan.io/tx/${done.signature}`} target="_blank" rel="noopener noreferrer">See it on Solscan <ExternalLink size={12} /></a>}</p>}
      </div>
      <details className="trade-more">
        <summary>Trade details</summary>
        <dl className="facts">
          <div><dt>Max slippage</dt><dd className="seg">{SLIPPAGE.map(o => <button key={o.label} aria-pressed={slippage === o.bps} disabled={!!step} onClick={() => setSlippage(o.bps)}>{o.label}</button>)}</dd></div>
          {order && <>
            {slippage === null && <div><dt>Auto</dt><dd>Set for each trade, 15% at most</dd></div>}
            {slippage !== null && <div><dt>Least you’d receive</dt><dd>{compact(Number(order.minOut) / 10 ** outDecimals)} {buying ? t.symbol : 'SOL'}</dd></div>}
            <div><dt>Price</dt><dd>{price(buying ? order.inUsd / (Number(order.out) / 10 ** outDecimals) : order.outUsd / (Number(order.amount) / 10 ** (decimals ?? 0)))}</dd></div>
            <div><dt>Price impact</dt><dd>{(order.impact * 100).toFixed(2)}%</dd></div>
            <div><dt>Trading fee</dt><dd>{order.feeBps / 100}%, included</dd></div>
            <div><dt>Route</dt><dd>{order.route}</dd></div>
          </>}
        </dl>
      </details>
    </section>
  )
}
