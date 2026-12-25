// Real money for agents: the switch between Simulation and LIVE, the person's own trading wallet, and what it's doing.
// The wallet belongs to them. SOLSENSE may only trade from it, under rules Privy enforces (convex/lib/live.ts).
import { useAction, useMutation, useQuery } from 'convex/react'
import type { FunctionReturnType } from 'convex/server'
import { ArrowRight, ExternalLink, Radio, ShieldCheck } from 'lucide-react'
import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react'
import { Link } from 'react-router-dom'
import { api } from '../../../convex/_generated/api'
import type { Id } from '../../../convex/_generated/dataModel'
import { PROFIT_FEE, STARTS, STRATEGY_NAMES, type Strategy } from '../../../convex/lib/agents'
import { RECORD } from '../../../convex/lib/agentsSettings'
import { KEEP, SMALLEST_LIVE } from '../../../convex/lib/live'
import { allowTrading, makeWallet, refused, signIn, stopTrading, useAccount } from '../lib/account'
import { rpc } from '../lib/chain'
import { age, percent } from '../lib/format'
import { Face } from './AgentFace'
import { Address, Change, Icon } from './Bits'
import { StartWith } from './CopyAgent'

export type Money = 'sim' | 'live'
/** The two buttons. */
export function MoneySwitch({ value, onChange }: { value: Money; onChange: (m: Money) => void }) {
  return (
    <div className="money-switch" role="group" aria-label="Pretend or real money">
      <button type="button" aria-pressed={value === 'sim'} onClick={() => onChange('sim')}>Simulation</button>
      <button type="button" className="live" aria-pressed={value === 'live'} onClick={() => onChange('live')}><Radio size={15} aria-hidden /> LIVE</button>
    </div>
  )
}

const useMine = () => { const { synced } = useAccount(); return useQuery(api.live.mine, synced ? {} : 'skip') }
type Mine = NonNullable<ReturnType<typeof useMine>>

/** Runs one step at a time and keeps its error, in words. */
function useStep() {
  const [busy, setBusy] = useState(false), [problem, setProblem] = useState('')
  const act = async (work: () => Promise<{ problem?: string } | void | null>) => {
    setBusy(true)
    setProblem('')
    try { setProblem((await work())?.problem ?? '') }
    catch (e) { if (!refused(e)) { console.error('live step failed', e); setProblem('That didn’t work. Nothing was traded. Try again.') } }
    finally { setBusy(false) }
  }
  return { busy, problem, act }
}
const Problem = ({ text }: { text: string }) => (text ? <p className="problem" role="alert">{text}</p> : null)

/** What stands between this person and live trading, or null when nothing does. */
function useGate(mine: Mine | undefined): ReactNode | null {
  const { signedIn, synced, restoring } = useAccount()
  if (restoring) return <p className="note" role="status">Loading your account…</p>
  if (!signedIn) return <><p>Sign in to trade with real money. You’ll get a separate wallet just for your agents, and choose how much goes in.</p><button className="btn primary" onClick={signIn}>Sign in</button></>
  if (!synced || !mine) return <p className="note" role="status">Loading your trading wallet…</p>
  if (!mine.open) return <p>Live trading isn’t open yet. Everything stays in simulation until it is.</p>
  return null
}

// ── The trading wallet ───────────────────────────────────────────────

/** The wallet's SOL, read from Solana every 15 seconds. */
function useSol(address?: string) {
  const [sol, setSol] = useState<number | null>(null)
  const read = useCallback(() => { if (address) rpc<{ value: number }>('getBalance', [address, { commitment: 'confirmed' }]).then(r => setSol(r.value / 1e9), e => console.warn('balance not read', e)) }, [address])
  useEffect(() => { setSol(null); read(); const timer = setInterval(read, 15_000); return () => clearInterval(timer) }, [read])
  return sol
}

function TradingWallet({ mine, sol }: { mine: Mine; sol: number | null }) {
  const { wallets, wallet } = useAccount()
  const prepare = useAction(api.liveTrader.prepare), confirm = useAction(api.liveTrader.confirm)
  const { busy, problem, act } = useStep()
  const [sure, setSure] = useState(false)
  const main = wallet?.trading ? wallets.find(w => !w.trading) : wallet

  const setUp = () => act(async () => {
    const address = mine.purse?.address ?? wallets.find(w => w.trading)?.address ?? (await makeWallet())
    const rules = await prepare({ address })
    if (rules.problem) return rules
    // Permission from an earlier try would carry that try's rules.
    if (mine.purse) await stopTrading(address).catch(e => console.warn('nothing to take back', e))
    await allowTrading(address, rules.signer!, rules.policy!)
    // Privy may need a moment before the permission shows.
    for (let i = 0; ; i++) {
      const r = await confirm({})
      if (r.ready) return
      if (r.problem || i >= 3) return { problem: r.problem ?? 'Privy hasn’t confirmed the permission yet. Try again in a moment.' }
      await new Promise(done => setTimeout(done, 1_500))
    }
  })
  const takeBack = () => act(async () => { await stopTrading(mine.purse!.address); await confirm({}); setSure(false) })

  if (!mine.purse?.ready) {
    return (
      <section className="purse" aria-labelledby="purse-h">
        <h3 id="purse-h">{mine.purse ? 'Allow trading again' : 'Set up your trading wallet'}</h3>
        <p>Your agents trade from a wallet of their own, so your everyday wallet is never touched. It’s yours: you can export its key, take the SOL out, or end the permission whenever you like.</p>
        <ul className="allows">
          <li><ShieldCheck size={16} aria-hidden /><span><b>SOLSENSE may</b> swap coins there for you while you’re away, and take {PROFIT_FEE}% of the profit on each winning trade.</span></li>
          <li><ShieldCheck size={16} aria-hidden /><span><b>It may not</b> send your SOL to anyone else. Privy, which keeps the wallet, refuses that.</span></li>
        </ul>
        <Problem text={problem} />
        <button className="btn primary" disabled={busy} onClick={setUp}>{busy ? 'Setting it up…' : mine.purse ? 'Allow it again' : 'Make it and allow trading'}</button>
      </section>
    )
  }
  const from = `/withdraw?from=${mine.purse.address}${main ? `&to=${main.address}` : ''}`
  return (
    <section className="purse" aria-labelledby="purse-h">
      <h3 id="purse-h">Your trading wallet</h3>
      <p className="purse-sol">{sol === null ? 'Reading…' : `${sol.toFixed(4)} SOL`}</p>
      <Address value={mine.purse.address} full />
      <p className="fine">Send SOL to this address to fund it. It keeps {KEEP} SOL for network costs, so put in a little more than you plan to trade.</p>
      <div className="row">
        {main && <Link className="btn small" to={`/withdraw?to=${mine.purse.address}`}>Add SOL from your wallet</Link>}
        <Link className="btn small" to={from}>Take SOL out</Link>
        <button className="btn small" disabled={busy} onClick={() => (sure ? takeBack() : setSure(true))} onBlur={() => setSure(false)}>{sure ? 'Stop everything and end permission?' : 'End permission'}</button>
      </div>
      <p className="fine">If you end permission while a trade is open, SOLSENSE can’t sell it for you. Sell everything first.</p>
      <Problem text={problem} />
    </section>
  )
}

// ── One agent, live ──────────────────────────────────────────────────

export function LivePanel({ id, name, strategy, size, running, solUsd, now }: { id: Id<'agents'>; name: string; strategy: Strategy; size: number; running: boolean; solUsd: number; now: number }) {
  const { synced } = useAccount()
  const mine = useMine(), sol = useSol(mine?.purse?.ready ? mine.purse.address : undefined), gate = useGate(mine)
  const l = useQuery(api.live.of, synced ? { agent: id } : 'skip')
  return (
    <section className="copy-agent live-panel" id="live" aria-labelledby="live-h">
      <h2 id="live-h">{l?.running ? `${name} is trading your real money` : `Trade real money with ${name}`}</h2>
      {gate ?? (
        <>
          {l && (l.running || l.list.some(t => ['buying', 'open', 'selling', 'last'].includes(t.state)) || l.trades > 0) && <Running l={l} solUsd={solUsd} now={now} />}
          {!l?.running && mine!.purse?.ready && <GoLive id={id} name={name} strategy={strategy} size={size} running={running} solUsd={solUsd} sol={sol} />}
          <TradingWallet mine={mine!} sol={sol} />
        </>
      )}
    </section>
  )
}

function GoLive({ id, name, strategy, size, running, solUsd, sol }: { id: Id<'agents'>; name: string; strategy: Strategy; size: number; running: boolean; solUsd: number; sol: number | null }) {
  const start = useAction(api.liveTrader.start)
  const [usd, setUsd] = useState<(typeof STARTS)[number]>(STARTS[0]), [agreed, setAgreed] = useState(false)
  const { busy, problem, act } = useStep()
  const r = RECORD[strategy], needs = solUsd > 0 ? usd / solUsd + KEEP : 0
  const small = solUsd > 0 && ((usd / solUsd) * size) / 100 < SMALLEST_LIVE
  return (
    <div className="go-live">
      <p>From now on, every time {name} buys or sells, your trading wallet does too. It keeps going with this page closed.</p>
      <p className="risk"><b>{STRATEGY_NAMES[strategy]} isn’t proven.</b> In our tests on past trades it {r.percent < 0 ? 'lost' : 'made'} {percent(Math.abs(r.percent)).replace('+', '')} a trade, over {r.trades} trades.{r.percent >= 0 && ' That’s too few to trust.'} Real trades can do worse than simulated ones.</p>
      <StartWith value={usd} onChange={setUsd} name="live-usd" />
      <label className="tick"><input type="checkbox" checked={agreed} onChange={e => setAgreed(e.target.checked)} /><span>This is my own real money. I could lose all of it, and SOLSENSE doesn’t promise a profit.</span></label>
      {small ? <p className="note">This agent puts {size}% into each trade. With ${usd} that’s too small to be worth the network costs. Pick a bigger amount.</p>
        : sol !== null && needs > sol && <p className="note">Your trading wallet needs about {needs.toFixed(3)} SOL for this, and has {sol.toFixed(3)}. Add some below.</p>}
      <Problem text={problem} />
      <button className="btn primary" disabled={busy || !agreed || !running || small} onClick={() => act(() => start({ agent: id, usd, agreed: true }))}><Radio size={16} />{busy ? 'Starting…' : `Go LIVE with $${usd}`}</button>
      <p className="fine">{!running && `${name} isn’t trading right now, so it can’t go live. `}SOLSENSE takes {PROFIT_FEE}% of the profit on each winning trade, straight after the sale, and nothing from a losing one. It stops by itself if you’re down 30%.</p>
    </div>
  )
}

type One = NonNullable<FunctionReturnType<typeof api.live.of>>
const STATES: Record<One['list'][number]['state'], string> = { buying: 'Buying', open: 'Holding', selling: 'Selling', last: 'Finishing', closed: '', skipped: 'Not bought' }
const Tx = ({ of, children }: { of?: string; children: string }) => (of ? <a className="link" href={`https://solscan.io/tx/${of}`} target="_blank" rel="noopener noreferrer">{children} <ExternalLink size={11} aria-hidden /></a> : null)

function Running({ l, solUsd, now }: { l: One; solUsd: number; now: number }) {
  const halt = useMutation(api.live.halt)
  const { busy, problem, act } = useStep()
  const open = l.list.some(t => t.state === 'open'), usd = (n: number, d = 2) => (solUsd > 0 ? `$${(n * solUsd).toFixed(d)}` : `${n.toFixed(4)} SOL`)
  return (
    <>
      <p>{l.running ? `Live for ${age(l.createdAt, now)}, starting with ${l.start.toFixed(3)} SOL.` : `${l.stopped ?? 'Stopped'}.`}{!l.running && open && ' What’s open is sold when the agent sells.'}</p>
      <dl className="copy-facts">
        <div><dt>Your money now</dt><dd>{usd(l.worth)}</dd></div>
        <div><dt>Result</dt><dd><Change n={l.gain} /></dd></div>
        <div><dt>Trades won</dt><dd>{l.won} of {l.trades}</dd></div>
        <div><dt>Paid to SOLSENSE</dt><dd>{usd(l.fees, 3)}</dd></div>
      </dl>
      {l.list.length ? (
        <ol className="agent-trades">{l.list.map(t => (
          <li key={t.id}>
            <Link to={`/token/${t.mint}`}><Icon src={t.icon} symbol={t.symbol} size={26} /><b>{t.symbol}</b></Link>
            <p>{t.sol.toFixed(4)} SOL, {age(t.at, now)} ago{t.fee > 0 && `, ${t.fee.toFixed(5)} SOL fee`}<small className="txs"><Tx of={t.buy}>Bought</Tx><Tx of={t.sell}>Sold</Tx><Tx of={t.last}>{t.fee > 0 ? 'Fee' : 'Closed'}</Tx></small>{t.note && t.state !== 'closed' && <small>{t.note}</small>}</p>
            <div>{t.percent !== undefined && <Change n={t.percent} />}<small>{t.state === 'closed' ? `It ${t.ended ?? 'was sold'}` : STATES[t.state]}</small></div>
          </li>
        ))}</ol>
      ) : <p className="note">No trades yet. Yours start with {l.name}’s next buy.</p>}
      {(l.running || open) && (
        <div className="row">
          {l.running && <button className="btn small" disabled={busy} onClick={() => act(() => halt({ id: l.id, now: false }))}>Back to simulation</button>}
          <button className="btn small" disabled={busy} onClick={() => act(() => halt({ id: l.id, now: true }))}>{l.running ? 'Stop and sell everything now' : 'Sell everything now'}</button>
        </div>
      )}
      <Problem text={problem} />
    </>
  )
}

// ── The control room's LIVE side ─────────────────────────────────────

export function LiveRoom() {
  const mine = useMine(), sol = useSol(mine?.purse?.ready ? mine.purse.address : undefined), gate = useGate(mine)
  return (
    <section className="live-room" aria-labelledby="live-room-h">
      <div>
        <h2 id="live-room-h">Your real trades</h2>
        {gate ?? (mine!.lives.length ? (
          <ul className="live-list">{mine!.lives.map(l => (
            <li key={l.id}><Link to={`/agents/${l.agent}#live`}><Face n={l.face} size={40} /><span><b>{l.name}</b><small>{l.running ? `LIVE. ${l.won} of ${l.trades} trades won` : 'Stopped'}</small></span><Change n={l.gain} /><ArrowRight size={16} aria-hidden /></Link></li>
          ))}</ul>
        ) : <p>No agent is trading your real money. {mine!.purse?.ready ? 'Pick one from the ranking below, or open one of yours, and press LIVE on its page.' : 'Set up your trading wallet, then pick an agent.'}</p>)}
        <p className="fine">None of these strategies has been proven to make a profit. Only use money you can afford to lose.</p>
      </div>
      {!gate && <TradingWallet mine={mine!} sol={sol} />}
    </section>
  )
}

/** Brings a panel into view when a link points straight at it. */
export function useArrive(hash: string) {
  const box = useRef<HTMLDivElement>(null)
  useEffect(() => { if (window.location.hash === hash) box.current?.scrollIntoView({ block: 'center' }) }, [hash])
  return box
}
