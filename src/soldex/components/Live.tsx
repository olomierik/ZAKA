// Real money for agents: the switch between Simulation and LIVE, the person's own trading wallet, and what it's doing.
// The wallet belongs to them. SOLSENSE may only trade from it, under rules Privy enforces (convex/lib/live.ts).
import { useAction, useMutation, useQuery } from 'convex/react'
import type { FunctionReturnType } from 'convex/server'
import { ArrowRight, ExternalLink, Radio } from 'lucide-react'
import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react'
import { Link } from 'react-router-dom'
import { api } from '../../../convex/_generated/api'
import type { Id } from '../../../convex/_generated/dataModel'
import { type Plan } from '../../../convex/lib/agents'
import { refused, signIn, stopTrading, useAccount } from '../lib/account'
import { rpc } from '../lib/chain'
import { age } from '../lib/format'
import { Face } from './AgentFace'
import { Address, Change, Icon } from './Bits'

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
  if (!signedIn) return <><p>Sign in to see your old agents and your trading wallet.</p><button className="btn primary" onClick={signIn}>Sign in</button></>
  if (!synced || !mine) return <p className="note" role="status">Loading your trading wallet…</p>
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

/** Where somebody's trading money sits. It shows even once SOLSENSE may no longer trade with it, so it's never out of reach. */
function useTradingAddress(mine: Mine | undefined) {
  const { wallets } = useAccount()
  return mine?.purse?.address ?? wallets.find(w => w.trading)?.address
}

function TradingWallet({ mine, sol }: { mine: Mine; sol: number | null }) {
  const { wallets, wallet } = useAccount(), address = useTradingAddress(mine)
  const confirm = useAction(api.liveTrader.confirm)
  const { busy, problem, act } = useStep()
  const [sure, setSure] = useState(false)
  const main = wallet?.trading ? wallets.find(w => !w.trading) : wallet
  const takeBack = () => act(async () => { await stopTrading(address!); await confirm({}); setSure(false) })
  if (!address) return null
  return (
    <section className="purse" aria-labelledby="purse-h">
      <h3 id="purse-h">Your trading wallet</h3>
      <p className="purse-sol">{sol === null ? 'Reading…' : `${sol.toFixed(4)} SOL`}</p>
      <Address value={address} full />
      <p className="fine">It’s yours. Take out whatever is left, then end SOLSENSE’s permission to trade with it.</p>
      <div className="row">
        <Link className="btn small primary" to={`/withdraw?from=${address}${main ? `&to=${main.address}` : ''}`}>Take SOL out</Link>
        {mine.purse?.ready && <button className="btn small" disabled={busy} onClick={() => (sure ? takeBack() : setSure(true))} onBlur={() => setSure(false)}>{sure ? 'Stop everything and end permission?' : 'End permission'}</button>}
      </div>
      <Problem text={problem} />
    </section>
  )
}

// ── One agent, live ──────────────────────────────────────────────────

export function LivePanel({ id, name, strategy, size, running, solUsd, now }: { id: Id<'agents'>; name: string; strategy: Plan; size: number; running: boolean; solUsd: number; now: number }) {
  const { synced } = useAccount()
  const mine = useMine(), sol = useSol(useTradingAddress(mine)), gate = useGate(mine)
  const l = useQuery(api.live.of, synced ? { agent: id } : 'skip')
  return (
    <section className="copy-agent live-panel" id="live" aria-labelledby="live-h">
      <h2 id="live-h">{l?.running ? `${name} is trading your real money` : 'Your trading wallet'}</h2>
      {gate ?? (
        <>
          {l && (l.running || l.list.some(t => ['buying', 'open', 'selling', 'last'].includes(t.state)) || l.trades > 0) && <Running l={l} solUsd={solUsd} now={now} />}
          <TradingWallet mine={mine!} sol={sol} />
        </>
      )}
    </section>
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
  const mine = useMine(), sol = useSol(useTradingAddress(mine)), gate = useGate(mine)
  return (
    <section className="live-room" aria-labelledby="live-room-h">
      <div>
        <h2 id="live-room-h">Your real trades</h2>
        {gate ?? (mine!.lives.length ? (
          <ul className="live-list">{mine!.lives.map(l => (
            <li key={l.id}><Link to={`/agents/${l.agent}#live`}><Face n={l.face} size={40} /><span><b>{l.name}</b><small>{l.running ? `LIVE. ${l.won} of ${l.trades} trades won` : 'Stopped'}</small></span><Change n={l.gain} /><ArrowRight size={16} aria-hidden /></Link></li>
          ))}</ul>
        ) : <p>No agent is trading your real money.</p>)}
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
