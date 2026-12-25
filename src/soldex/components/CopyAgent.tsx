// Copying an agent: the offer on its page, and once it's copied, how your own copy is doing.
import { useMutation, useQuery } from 'convex/react'
import type { FunctionReturnType } from 'convex/server'
import { ArrowRight, Copy } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import { Link } from 'react-router-dom'
import { api } from '../../../convex/_generated/api'
import type { Id } from '../../../convex/_generated/dataModel'
import { END_WORDS, PROFIT_FEE, STARTS } from '../../../convex/lib/agents'
import { signIn, useAccount } from '../lib/account'
import { age } from '../lib/format'
import { Face } from './AgentFace'
import { Change, Icon } from './Bits'

type Usd = (typeof STARTS)[number]
export function StartWith({ value, onChange, name }: { value: Usd; onChange: (n: Usd) => void; name: string }) {
  return (
    <fieldset className="starts">
      <legend>Starts with</legend>
      {STARTS.map(n => <label key={n} className={value === n ? 'on' : ''}><input type="radio" name={name} checked={value === n} onChange={() => onChange(n)} />${n}</label>)}
    </fieldset>
  )
}

export function CopyAgent({ id, name, running, copiers, solUsd, now }: { id: Id<'agents'>; name: string; running: boolean; copiers: number; solUsd: number; now: number }) {
  const { signedIn, synced } = useAccount()
  const mine = useQuery(api.copies.of, synced ? { agent: id } : 'skip')
  const start = useMutation(api.copies.start)
  const [usd, setUsd] = useState<Usd>(STARTS[0])
  const [busy, setBusy] = useState(false)
  const [problem, setProblem] = useState('')
  const box = useRef<HTMLElement>(null)
  // The ranking's Copy buttons lead straight here.
  useEffect(() => { if (window.location.hash === '#copy') box.current?.scrollIntoView({ block: 'center' }) }, [])
  const go = async () => {
    if (!signedIn) { signIn(); return }
    if (!synced) { setProblem('Still signing you in. Try again in a moment.'); return }
    setBusy(true)
    setProblem('')
    try { setProblem((await start({ agent: id, usd })).problem ?? '') }
    catch (e) { console.error('not copied', e); setProblem('It wasn’t copied. Check your connection and try again.') }
    finally { setBusy(false) }
  }
  const others = copiers - (mine?.running ? 1 : 0)
  return (
    <section className="copy-agent" id="copy" ref={box} aria-labelledby="copy-h">
      {mine ? <Mine copy={mine} name={name} running={running} solUsd={solUsd} now={now} /> : (
        <>
          <h2 id="copy-h">Copy {name}</h2>
          <p>Whenever {name} buys or sells, your copy does the same, sized to your own money. It keeps going with this page closed.</p>
          <StartWith value={usd} onChange={setUsd} name="copy-usd" />
          {problem && <p className="problem" role="alert">{problem}</p>}
          <button className="btn primary" disabled={busy} onClick={go}><Copy size={16} />{busy ? 'Copying…' : signedIn ? `Copy with $${usd}` : 'Sign in to copy'}</button>
          <p className="fine">This is pretend money at real prices. For real money, press LIVE above. SOLSENSE keeps {PROFIT_FEE}% of the profit on each winning trade, and nothing from a losing one.{!running && ` ${name} isn’t trading right now, so your copy will wait.`}</p>
        </>
      )}
      {others > 0 && <p className="fine">{others.toLocaleString('en-US')} {mine ? 'other ' : ''}{others === 1 ? 'wallet copies' : 'wallets copy'} this agent.</p>}
    </section>
  )
}

type MyCopy = NonNullable<FunctionReturnType<typeof api.copies.of>>
function Mine({ copy: c, name, running, solUsd, now }: { copy: MyCopy; name: string; running: boolean; solUsd: number; now: number }) {
  const change = useMutation(api.copies.change), remove = useMutation(api.copies.remove)
  const [sure, setSure] = useState(false)
  const [problem, setProblem] = useState('')
  const act = async (work: () => Promise<{ problem?: string } | null>) => { setProblem(''); try { setProblem((await work())?.problem ?? '') } catch (e) { console.error('copy change failed', e); setProblem('That didn’t work. Try again.') } }
  return (
    <>
      <h2 id="copy-h">Your copy of {name}</h2>
      <p>{c.running ? (running ? `Following every trade for ${age(c.createdAt, now)}.` : `Waiting. ${name} isn’t trading right now.`) : `${c.stopped ?? 'You stopped copying'}. Anything still open is sold when ${name} sells.`} Pretend money.</p>
      <dl className="copy-facts">
        <div><dt>Your wallet</dt><dd>{solUsd > 0 ? `$${(c.worth * solUsd).toFixed(2)}` : `${c.worth.toFixed(3)} SOL`}</dd></div>
        <div><dt>Result</dt><dd><Change n={c.gain} /></dd></div>
        <div><dt>Trades won</dt><dd>{c.won} of {c.trades}</dd></div>
        <div><dt>Fees to SOLSENSE</dt><dd>{solUsd > 0 ? `$${(c.fees * solUsd).toFixed(2)}` : `${c.fees.toFixed(4)} SOL`}</dd></div>
      </dl>
      {c.list.length ? (
        <ol className="agent-trades">{c.list.map(t => (
          <li key={t.id}>
            <Link to={`/token/${t.mint}`}><Icon src={t.icon} symbol={t.symbol} size={26} /><b>{t.symbol}</b></Link>
            <p>{t.sol.toFixed(3)} SOL, {age(t.at, now)} ago{t.fee > 0 && <small> {t.fee.toFixed(5)} SOL fee</small>}</p>
            <div><Change n={t.percent} /><small>{t.open ? 'Holding' : `It ${END_WORDS[t.ended ?? 'time']}`}</small></div>
          </li>
        ))}</ol>
      ) : <p className="note">No trades yet. Yours start with {name}’s next buy.</p>}
      <div className="row">
        <button className="btn small" onClick={() => act(() => change({ id: c.id, running: !c.running }))}>{c.running ? 'Stop copying' : 'Copy again'}</button>
        <button className="btn small" onClick={() => (sure ? act(() => remove({ id: c.id })) : setSure(true))} onBlur={() => setSure(false)}>{sure ? 'Delete this copy and its trades?' : 'Delete'}</button>
      </div>
      {problem && <p className="problem" role="alert">{problem}</p>}
    </>
  )
}

/** The signed-in person's copies, on the control room's page. */
export function MyCopies() {
  const { synced } = useAccount()
  const copies = useQuery(api.copies.mine, synced ? {} : 'skip')
  if (!copies?.length) return null
  return (
    <div className="my-copies">
      <h3>You’re copying</h3>
      <ul className="mine">{copies.map(c => <li key={c.id}><Link to={`/agents/${c.agent}#copy`}><Face n={c.face} size={34} /><b>{c.name}</b>{c.running ? <Change n={c.gain} /> : <small>Stopped</small>}<ArrowRight size={15} /></Link></li>)}</ul>
    </div>
  )
}
