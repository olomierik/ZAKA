// Paying for the MT5 robot: 30 days at a time, in USDC, from the person's own wallet. The transfer is built, tried out and
// followed by lib/withdraw.ts; whether it paid is decided on our server from Solana itself (convex/plan.ts), never here.
import { useMutation, useQuery } from 'convex/react'
import type { FunctionReturnType } from 'convex/server'
import { ExternalLink } from 'lucide-react'
import { useState } from 'react'
import { Link } from 'react-router-dom'
import { api } from '../../../convex/_generated/api'
import { FEE_WALLET } from '../../../convex/lib/claim'
import { DAY, daysLeft, extended, micro, SOON_DAYS, USDC } from '../../../convex/lib/plan'
import { openAccount, refused, useAccount } from '../lib/account'
import { balances } from '../lib/chain'
import { short } from '../lib/format'
import { fromUnits } from '../lib/swap'
import { FEE, planOf, trial, UnsureError, withdraw, WithdrawError, type Plan, type Step } from '../lib/withdraw'

type Mine = FunctionReturnType<typeof api.plan.mine>
const STEPS: Record<Step, string> = { checking: 'Checking the payment…', signing: 'Waiting for your wallet…', sending: 'Sending to Solana…' }
const day = (t: number) => new Date(t).toLocaleDateString([], { day: 'numeric', month: 'long', year: 'numeric' })
const days = (n: number) => `${n} ${n === 1 ? 'day' : 'days'}`

/** Where someone stands, in words. */
export function standingOf(m: Pick<Mine, 'plan' | 'trialDays' | 'price' | 'days'>, now: number): { title: string; text: string; ended: boolean; soon: boolean } {
  if (!m.plan) return { title: `${days(m.trialDays)} free`, text: `They start when your robot first connects, or when you first go LIVE. One price covers both. After that it’s $${m.price} in USDC for each ${days(m.days)}, only if you choose to pay.`, ended: false, soon: false }
  const left = daysLeft(m.plan.until, now), on = day(m.plan.until)
  if (m.plan.until <= now) return { title: m.plan.trial ? 'Your free days have ended' : 'Your subscription has ended', text: 'The agents aren’t buying anything new for you. What they hold is still sold when it’s due.', ended: true, soon: false }
  return { title: m.plan.trial ? `Free until ${on}` : `Paid until ${on}`, text: `${days(left)} left. Nothing is taken automatically.`, ended: false, soon: left <= SOON_DAYS }
}

export function Subscription() {
  const mine = useQuery(api.plan.mine, {})
  return mine?.on ? <Panel m={mine} /> : null
}

export function Panel({ m, now = Date.now() }: { m: Mine; now?: number }) {
  const { wallet } = useAccount(), order = useMutation(api.plan.order), sent = useMutation(api.plan.sent)
  const [review, setReview] = useState<{ plan: Plan; cost: bigint } | null>(null), [busy, setBusy] = useState<Step | 'review' | null>(null), [problem, setProblem] = useState(''), [asked, setAsked] = useState(false)
  const s = standingOf(m, now), last = m.last, looking = last?.state === 'waiting' && now - last.at < 7 * DAY
  const fail = (e: unknown) => {
    console.warn('payment stopped', e)
    setProblem(refused(e) ? 'You turned the payment down in your wallet. Nothing was sent.' : e instanceof WithdrawError ? e.message : 'The payment was stopped before anything was sent. Try again.')
  }

  const check = async () => {
    if (!wallet) { openAccount(true); return }
    setProblem(''); setBusy('review')
    try {
      const b = await balances(wallet.address, USDC), need = BigInt(micro(m.price))
      if (b.coin < need) throw new WithdrawError(`This wallet has ${fromUnits(b.coin, 6)} USDC on Solana, and you need ${m.price}. Add some, then come back.`)
      if (b.sol < FEE) throw new WithdrawError('This wallet also needs a little SOL for Solana’s network fee. 0.01 SOL is plenty.')
      const plan = await planOf(wallet.address, FEE_WALLET, USDC, need), { cost } = await trial(plan)
      setReview({ plan, cost })
    } catch (e) { fail(e) } finally { setBusy(null) }
  }
  const pay = async () => {
    if (!wallet || !review) return
    setProblem(''); setBusy('checking')
    let id: NonNullable<Mine['last']>['id'] | null = null, step = 'checking' as Step
    try {
      const o = await order({})
      if (o.problem !== null) throw new WithdrawError(o.problem)
      if (BigInt(o.amount) !== review.plan.amount) throw new WithdrawError('The price has changed. Reload the page to see it. Nothing was sent.')
      id = o.id
      await withdraw(wallet, { ...review.plan, marker: o.marker }, review.plan.amount, x => { step = x; setBusy(x) })
      setReview(null); await sent({ id })
    } catch (e) {
      // Past this point it may have gone through, so our server looks rather than anyone paying again.
      if (id && step === 'sending' && (e instanceof UnsureError || !(e instanceof WithdrawError))) { setReview(null); await sent({ id }).catch(x => console.warn('not told yet; the server looks by itself too', x)) }
      else fail(e)
    } finally { setBusy(null) }
  }

  return (
    <section className={`plan${s.ended ? ' ended' : ''}`} aria-labelledby="plan-h">
      <h2 id="plan-h">{s.title}</h2>
      <p>{s.text}</p>
      {looking ? (
        <div role="status">
          <p>We’re looking for your payment on Solana. It usually takes under a minute, and you can close this page. Please don’t pay again.</p>
          <div className="row"><button type="button" className="btn small" disabled={asked} onClick={() => { setAsked(true); setTimeout(() => setAsked(false), 10_000); void sent({ id: last.id }) }}>{asked ? 'Looking…' : 'Look again'}</button></div>
        </div>
      ) : review ? (
        <>
          <dl className="facts">
            <div><dt>You pay</dt><dd>{m.price} USDC</dd></div>
            <div><dt>You get</dt><dd>{days(m.days)}, until {day(extended(m.plan?.until, now))}</dd></div>
            <div><dt>From</dt><dd>{wallet?.name} {short(review.plan.from)}</dd></div>
            <div><dt>Network cost</dt><dd>{fromUnits(review.cost, 9)} SOL</dd></div>
          </dl>
          <p className="fine">The agents may lose money, and a payment can’t be undone. <Link className="link" to="/terms">Read the terms</Link>.</p>
          <div className="row"><button type="button" className="btn primary" disabled={!!busy || wallet?.address !== review.plan.from} onClick={() => void pay()}>{busy && busy !== 'review' ? STEPS[busy] : `Pay ${m.price} USDC`}</button><button type="button" className="btn" disabled={!!busy} onClick={() => setReview(null)}>Go back</button></div>
        </>
      ) : m.plan && (
        <>
          <div className="row"><button type="button" className={`btn${s.ended || s.soon ? ' primary' : ' small'}`} disabled={!!busy} onClick={() => void check()}>{busy ? 'Checking…' : `${s.ended || m.plan.trial ? 'Pay' : 'Add'} ${days(m.days)} for $${m.price}`}</button></div>
          <p className="fine">Paid in USDC on Solana from your own wallet. New days are added after the ones you have.</p>
        </>
      )}
      {problem && <p className="problem" role="alert">{problem}</p>}
      {last?.state === 'paid' && last.signature && <p className="fine">Last payment {day(last.at)}. <a className="link" href={`https://solscan.io/tx/${last.signature}`} target="_blank" rel="noopener noreferrer">See it on Solscan <ExternalLink size={12} aria-hidden /></a></p>}
    </section>
  )
}
