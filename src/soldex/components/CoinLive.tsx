// LIVE for crypto wallets: the seven agents trading Bitcoin and Ether with somebody's own USDC (convex/coins.ts). The money
// sits in a trading wallet that belongs to them, kept apart from their everyday one, under rules Privy enforces.
import { useAction, useMutation, useQuery } from 'convex/react'
import type { FunctionReturnType } from 'convex/server'
import { ExternalLink, Radio, ShieldCheck } from 'lucide-react'
import { useCallback, useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import { api } from '../../../convex/_generated/api'
import { COINS, DOLLAR, SOL_START, START, STOPS, USDC } from '../../../convex/lib/coins'
import { allowTrading, makeWallet, refused, stopTrading, useAccount } from '../lib/account'
import { balances } from '../lib/chain'
import { Address } from './Bits'
import { Subscription } from './Subscription'

export type Mine = FunctionReturnType<typeof api.coins.mine>
export type Money = { usdc: number; sol: number } | null
const dollars = (micro: number) => { const n = micro / DOLLAR; return (n < 0 ? '-' : '') + '$' + Math.abs(n).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 }) }
const when = (t: number) => new Date(t).toLocaleString([], { day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' })

/** Runs one step at a time and keeps its error, in words. */
function useStep() {
  const [busy, setBusy] = useState(false), [problem, setProblem] = useState('')
  const act = async (work: () => Promise<{ problem?: string } | void | null>) => {
    setBusy(true); setProblem('')
    try { setProblem((await work())?.problem ?? '') } catch (e) { if (!refused(e)) { console.error('live step failed', e); setProblem('That didn’t work. Nothing was traded. Try again.') } } finally { setBusy(false) }
  }
  return { busy, problem, act }
}
const Problem = ({ text }: { text: string }) => (text ? <p className="problem" role="alert">{text}</p> : null)

/** What the trading wallet holds, read from Solana every 15 seconds. */
function useMoney(address?: string): Money {
  const [money, setMoney] = useState<Money>(null)
  const read = useCallback(() => { if (address) balances(address, USDC).then(b => setMoney({ usdc: Number(b.coin), sol: Number(b.sol) / 1e9 }), e => console.warn('balance not read', e)) }, [address])
  useEffect(() => { setMoney(null); read(); const t = setInterval(read, 15_000); return () => clearInterval(t) }, [read])
  return money
}

export function CoinLive() {
  const { synced } = useAccount(), mine = useQuery(api.coins.mine, synced ? {} : 'skip'), money = useMoney(mine?.purse?.address)
  if (!mine) return <p className="note" role="status">Opening LIVE…</p>
  return <Room mine={mine} money={money} />
}

export function Room({ mine, money }: { mine: Mine; money: Money }) {
  const l = mine.live, busy = mine.trades.some(t => ['buying', 'open', 'selling'].includes(t.state))
  return (
    <div className="sim-body coin-live">
      {l && (l.running || busy || mine.trades.length > 0) && <Now mine={mine} l={l} />}
      {!l?.running && !busy && mine.purse?.ready && <GoLive money={money} />}
      <Subscription />
      <Wallet mine={mine} money={money} held={busy} />
    </div>
  )
}

function Now({ mine, l }: { mine: Mine; l: NonNullable<Mine['live']> }) {
  const stop = useMutation(api.coins.stop), { busy, problem, act } = useStep(), [sure, setSure] = useState(false)
  const held = mine.trades.filter(t => ['buying', 'open', 'selling'].includes(t.state)), past = mine.trades.filter(t => !held.includes(t)), gain = l.worth - l.start, floor = l.start * (1 - l.stop / 100)
  const said = l.running ? 'The agents are trading your real money. They keep going with this page closed.'
    : l.stopped === 'loss' ? `Your loss limit was reached, so ${held.length ? 'everything is being sold' : 'everything was sold'} and they stopped.`
    : l.stopped === 'permission' ? `SOLSENSE no longer has permission to trade.${held.length ? ' It can’t sell what’s below for you. Allow it again, or sell it yourself.' : ''}`
    : `You stopped it.${held.length ? ' What’s below is sold when the agents sell, or now if you ask.' : ''}`
  return (
    <section className="coin-now" aria-labelledby="now-h">
      <h2 id="now-h">{l.running ? 'You’re LIVE' : 'Stopped'}</h2>
      <p className={l.stopped === 'permission' && held.length ? 'problem' : ''} role="status">{said}</p>
      <dl className="sim-stats">
        <div><dt>Worth now</dt><dd>{dollars(l.worth)}</dd></div>
        <div><dt>Result</dt><dd className={gain < 0 ? 'down' : gain > 0 ? 'up' : ''}>{gain > 0 ? '+' : ''}{dollars(gain)}</dd></div>
        <div><dt>Started with</dt><dd>{dollars(l.start)}</dd></div>
        <div><dt>Sells everything at</dt><dd>{dollars(floor)}</dd></div>
        <div><dt>Finished trades</dt><dd>{l.count}{l.count > 0 && `, ${l.won} won`}</dd></div>
      </dl>
      <Trades title="Held now" list={held} none={l.running ? 'Nothing yet. The agents look once a day, and often do nothing.' : ''} />
      <Trades title="Before" list={past} none="" />
      {(l.running || held.some(t => t.state === 'open')) && (
        <div className="row">
          {l.running && <button type="button" className="btn small" disabled={busy} onClick={() => void act(() => stop({ now: false }))}>Stop buying</button>}
          <button type="button" className="btn small danger" disabled={busy} onBlur={() => setSure(false)} onClick={() => (sure ? void act(async () => { await stop({ now: true }); setSure(false) }) : setSure(true))}>{sure ? 'Yes, sell everything now' : l.running ? 'Stop and sell everything' : 'Sell everything now'}</button>
        </div>
      )}
      <Problem text={problem} />
    </section>
  )
}

const DOING: Record<string, string> = { buying: 'Buying', open: 'Holding', selling: 'Selling', closed: 'Sold', skipped: 'Not bought' }
const Tx = ({ of, children }: { of?: string; children: string }) => (of ? <a className="link" href={`https://solscan.io/tx/${of}`} target="_blank" rel="noopener noreferrer">{children} <ExternalLink size={11} aria-hidden /></a> : null)
function Trades({ title, list, none }: { title: string; list: Mine['trades']; none: string }) {
  if (!list.length && !none) return null
  return (
    <section className="broker-orders" aria-label={title}>
      <h3>{title}</h3>
      {list.length ? (
        <div className="mission-table-wrap"><table className="mission-table">
          <thead><tr><th>When</th><th>What</th><th>Put in</th><th>Result</th><th>What happened</th></tr></thead>
          <tbody>{list.map(t => {
            const made = t.made ?? (t.worth !== undefined ? t.worth - t.put : undefined)
            return <tr key={t.id}><td>{when(t.at)}</td><td>{COINS[t.symbol].name}</td><td>{dollars(t.put)}</td><td>{t.state === 'skipped' || made === undefined ? '—' : <span className={made < 0 ? 'down' : 'up'}>{made > 0 ? '+' : ''}{dollars(made)}</span>}</td>
              <td>{DOING[t.state]}{t.why && t.state !== 'open' ? `: ${t.why.toLowerCase()}` : ''}{t.note ? `. ${t.note}` : ''} <Tx of={t.buy}>Bought</Tx> <Tx of={t.sell}>Sold</Tx></td></tr>
          })}</tbody>
        </table></div>
      ) : <p className="note">{none}</p>}
    </section>
  )
}

export function GoLive({ money }: { money: Money }) {
  const start = useAction(api.coinTrader.start), { busy, problem, act } = useStep()
  const [usd, setUsd] = useState(100), [stop, setStop] = useState<number>(STOPS[1]), [agreed, setAgreed] = useState(false)
  const short = money && (money.usdc < usd * DOLLAR ? `Your trading wallet has ${(Math.floor(money.usdc / 10_000) / 100).toFixed(2)} USDC. Send it at least ${usd} below, or start with less.` : money.sol < SOL_START ? `Your trading wallet also needs ${SOL_START} SOL for network costs.` : ''), odd = !Number.isInteger(usd) || usd < START.min || usd > START.max
  return (
    <form className="go-live" aria-labelledby="go-h" onSubmit={e => { e.preventDefault(); void act(() => start({ usd, stop, agreed: true })) }}>
      <h2 id="go-h">Go LIVE with real money</h2>
      <p>When the agents next buy Bitcoin or Ether, your trading wallet does too, with up to a quarter of your money in each. They look once a day, so it can be days before the first trade.</p>
      <p className="risk"><b>You can lose money.</b> These agents haven’t proven they make a profit. In 2026, the year they’d never seen, they lost a little in our tests.</p>
      <label className="field"><span>How much may they trade? ($)</span><input type="number" inputMode="numeric" min={START.min} max={START.max} step={1} value={usd || ''} onChange={e => setUsd(Number(e.target.value))} /></label>
      <fieldset className="stops"><legend>Sell everything and stop if I’m down</legend><div className="seg" role="group" aria-label="Loss limit">{STOPS.map(s => <button type="button" key={s} aria-pressed={stop === s} onClick={() => setStop(s)}>{s}%{!odd && ` ($${(usd * s) / 100})`}</button>)}</div></fieldset>
      <p className="fine">Prices can fall faster than we can sell, so you may lose more than this.</p>
      <label className="tick"><input type="checkbox" checked={agreed} onChange={e => setAgreed(e.target.checked)} /><span>This is my own real money, and I can afford to lose it. SOLSENSE’s agents may buy and sell with it by themselves until I stop them. I’ve read the <Link className="link" to="/terms">terms</Link>.</span></label>
      {odd ? <p className="note">Start with ${START.min} to ${START.max.toLocaleString('en-US')}, in whole dollars.</p> : short && <p className="note">{short}</p>}
      <Problem text={problem} />
      <button className="btn primary" disabled={busy || !agreed || odd || !!short || !money}><Radio size={16} aria-hidden /> {busy ? 'Starting…' : `Go LIVE with $${usd || 0}`}</button>
    </form>
  )
}

/** Making the trading wallet, filling it, emptying it, and taking our permission back. */
export function Wallet({ mine, money, held }: { mine: Mine; money: Money; held: boolean }) {
  const { wallets, wallet } = useAccount(), prepare = useAction(api.liveTrader.prepare), confirm = useAction(api.liveTrader.confirm), { busy, problem, act } = useStep(), [sure, setSure] = useState(false)
  const main = wallet?.trading ? wallets.find(w => !w.trading) : wallet, p = mine.purse
  const setUp = () => act(async () => {
    const address = p?.address ?? wallets.find(w => w.trading)?.address ?? (await makeWallet()), rules = await prepare({ address })
    if (rules.problem) return rules
    // Permission from an earlier try would carry that try's rules.
    if (p) await stopTrading(address).catch(e => console.warn('nothing to take back', e))
    await allowTrading(address, rules.signer!, rules.policy!)
    // Privy may need a moment before the permission shows.
    for (let i = 0; ; i++) {
      const r = await confirm({})
      if (r.ready) return
      if (r.problem || i >= 3) return { problem: r.problem ?? 'Privy hasn’t confirmed the permission yet. Try again in a moment.' }
      await new Promise(done => setTimeout(done, 1_500))
    }
  })
  const takeBack = () => act(async () => { await stopTrading(p!.address); await confirm({}); setSure(false) })
  if (!p?.ready) return (
    <section className="purse" aria-labelledby="purse-h">
      <h2 id="purse-h">{p ? 'Allow trading again' : 'First, make your trading wallet'}</h2>
      <p>The agents trade from a wallet of its own, so your everyday wallet is never touched. It’s yours: you can export its key, take your money out, or end our permission whenever you like.</p>
      <ul className="allows">
        <li><ShieldCheck size={16} aria-hidden /><span><b>SOLSENSE may</b> swap your USDC for Bitcoin or Ether there and back, while you’re away.</span></li>
        <li><ShieldCheck size={16} aria-hidden /><span><b>It may not</b> send your money to anybody. Privy, which keeps the wallet, refuses that.</span></li>
      </ul>
      <Problem text={problem} />
      <button type="button" className="btn primary" disabled={busy} onClick={() => void setUp()}>{busy ? 'Setting it up…' : p ? 'Allow it again' : 'Make my trading wallet'}</button>
      {p && <p><Link className="link" to={`/withdraw?from=${p.address}${main ? `&to=${main.address}` : ''}`}>Take my money out instead</Link></p>}
    </section>
  )
  return (
    <section className="purse" aria-labelledby="purse-h">
      <h2 id="purse-h">Your trading wallet</h2>
      <p className="purse-sol">{money ? `${(Math.floor(money.usdc / 10_000) / 100).toFixed(2)} USDC, ${money.sol.toFixed(4)} SOL` : 'Reading…'}</p>
      <Address value={p.address} full />
      <p className="fine">Send USDC on Solana to this address, and about {SOL_START} SOL for network costs. Bitcoin is held as cbBTC, issued by Coinbase, and Ether as ETH from the Wormhole bridge.</p>
      <div className="row">
        {main && <Link className="btn small" to={`/withdraw?from=${main.address}&to=${p.address}&coin=${USDC}`}>Add USDC from my wallet</Link>}
        <Link className="btn small" to={`/withdraw?from=${p.address}&coin=${USDC}${main ? `&to=${main.address}` : ''}`}>Take money out</Link>
        <button type="button" className="btn small" disabled={busy} onBlur={() => setSure(false)} onClick={() => (sure ? void takeBack() : setSure(true))}>{sure ? 'Stop and end permission?' : 'End permission'}</button>
      </div>
      {held && <p className="fine">Sell everything before you end permission. After that we can’t sell it for you.</p>}
      <Problem text={problem} />
    </section>
  )
}
