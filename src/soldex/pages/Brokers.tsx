// Connecting a demo account at someone's own broker (convex/brokers.ts). It never asks for a password: MT4 and MT5 logins are
// typed on MetaApi's page, and cTrader's on cTrader's. Until it's opened for a person, the page says it isn't open yet.
import { useMutation, useQuery } from 'convex/react'
import type { FunctionReturnType } from 'convex/server'
import { useEffect, useState, type FormEvent, type ReactNode } from 'react'
import { Link } from 'react-router-dom'
import { api } from '../../../convex/_generated/api'
import { signIn, useAccount } from '../lib/account'
import { useTitle } from '../lib/hooks'

const WAYS = [
  { name: 'MT4 and MT5', brokers: 'Exness, IC Markets, Pepperstone, XM and most others', how: 'You’d type your login on a separate secure page. SOLSENSE never sees your password.' },
  { name: 'cTrader', brokers: 'IC Markets, Pepperstone and other cTrader brokers', how: 'You’d sign in with your cTrader ID and choose which account to share.' },
]
type Mine = FunctionReturnType<typeof api.brokers.mine>
type Account = NonNullable<Mine['account']>
type Order = Mine['orders'][number]
type Pick = 'major' | 'stock' | 'forex'
const MARKETS: { id: Pick; name: string; what: string }[] = [
  { id: 'stock', name: 'US stocks', what: 'About 50 trades a year.' }, { id: 'forex', name: 'Forex and gold', what: 'Only about 9 trades a year, half of them gold.' },
  { id: 'major', name: 'Bitcoin and Ethereum', what: 'Brokers charge about 16% to 22% a year to hold these overnight. In your own wallet that’s free.' },
]
const NAME: Record<string, string> = { mt4: 'MT4', mt5: 'MT5', ctrader: 'cTrader' }
const dollars = (n: number) => (n < 0 ? '-' : '') + '$' + Math.abs(n).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })
const when = (t: number) => new Date(t).toLocaleString([], { day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' })
/** This tab set out for cTrader, so a code that comes back is this person's own. */
const SET_OUT = 'solsense:ctrader'
const setOut = {
  on: () => { try { sessionStorage.setItem(SET_OUT, String(Date.now())) } catch { /* private mode */ } },
  take: () => { try { const t = Number(sessionStorage.getItem(SET_OUT)); sessionStorage.removeItem(SET_OUT); return Date.now() - t < 600_000 } catch { return false } },
}
/** The code cTrader sent back, taken out of the address once. Empty: it came from somewhere we didn't send anyone. */
let returned: string | null | undefined
function codeBack(): string | null {
  if (returned !== undefined) return returned
  const code = new URLSearchParams(location.search).get('code')
  if (code) history.replaceState(history.state, '', '/brokers')
  return (returned = code && (setOut.take() ? code : ''))
}

const Safe = () => <p className="note broker-safe"><b>Nobody from SOLSENSE will ask for your broker password,</b> here, by email or on X. If someone does, it’s a scam.</p>

export function Brokers() {
  useTitle('Brokers | SOLSENSE')
  const { signedIn, synced, restoring } = useAccount()
  const mine = useQuery(api.brokers.mine, {})
  const finish = useMutation(api.brokers.finishCt)
  const [code] = useState(codeBack)
  const [problem, setProblem] = useState(code === '' ? 'That sign-in didn’t start here, so we’ve ignored it. Please connect again.' : '')
  useEffect(() => {
    if (!code || !synced || !returned) return
    returned = null
    finish({ code }).then(r => setProblem(r.problem ?? ''), () => setProblem('That didn’t go through. Please connect again.'))
  }, [code, synced, finish])

  if (mine === undefined || restoring || signedIn && !synced) return <main className="sim"><p className="note" role="status">Opening your broker page…</p></main>
  const { account, orders, open, ways } = mine
  if (account && account.status !== 'ended') return <Connected a={account} orders={orders} />
  if (!open) return <Shut why={account?.problem} />
  return (
    <main className="sim">
      <header className="desk-head">
        <h1>Let the agents trade your demo account</h1>
        <p>Connect a demo account from your own broker. When the seven agents buy or sell, the same trade is placed there, sized to your account. Real-money accounts are refused.</p>
      </header>
      {(problem || account?.problem) && <p className="problem" role="alert">{problem || account?.problem}</p>}
      <SetUp ways={ways} />
      <Safe />
    </main>
  )
}

const Shut = ({ why }: { why?: string }) => (
  <main className="sim">
    <header className="desk-head">
      <h1>Connect your broker</h1>
      <p>Not open yet. We’re building it so the agents can trade your broker’s demo account first, and a real one only after that.</p>
      <p className="desk-links"><Link className="btn primary" to="/simulation">Try the simulation now</Link></p>
    </header>
    {why && <p className="problem" role="alert">{why}</p>}
    <ul className="broker-ways">{WAYS.map(w => <li key={w.name}><h2>{w.name}</h2><p><b>{w.brokers}.</b> {w.how}</p></li>)}</ul>
    <Safe />
  </main>
)

export function SetUp({ ways }: { ways: Mine['ways'] }) {
  const { signedIn } = useAccount(), startMt = useMutation(api.brokers.startMt), startCt = useMutation(api.brokers.startCt)
  const [kind, setKind] = useState<'mt5' | 'mt4' | 'ctrader'>(ways.mt ? 'mt5' : 'ctrader'), [server, setServer] = useState('')
  const [markets, setMarkets] = useState<Pick[]>(['stock', 'forex']), [agreed, setAgreed] = useState(false)
  const [busy, setBusy] = useState(false), [problem, setProblem] = useState('')
  const kinds = [...(ways.mt ? ['mt5', 'mt4'] as const : []), ...(ways.ct ? ['ctrader'] as const : [])], mt = kind !== 'ctrader'
  const go = async (e: FormEvent) => {
    e.preventDefault()
    if (!signedIn) { signIn(); return }
    setBusy(true); setProblem('')
    try {
      if (mt) { const r = await startMt({ platform: kind, server, markets, agreed }); setProblem(r.problem ?? '') }
      else {
        const r = await startCt({ markets, agreed })
        if (r.url?.startsWith('https://id.ctrader.com/')) { setOut.on(); location.assign(r.url); return }
        setProblem(r.problem ?? 'cTrader isn’t answering. Please try again.')
      }
    } catch { setProblem('That didn’t go through. Check your connection and try again.') }
    setBusy(false)
  }
  return (
    <div className="sim-set">
      <form className="sim-form" onSubmit={go}>
        <fieldset>
          <legend>What your broker uses</legend>
          <div className="seg" role="group" aria-label="Platform">{kinds.map(k => <button type="button" key={k} aria-pressed={kind === k} onClick={() => setKind(k)}>{NAME[k]}</button>)}</div>
          {mt && <label>Server name<input type="text" value={server} onChange={e => setServer(e.target.value)} placeholder="Exness-MT5Trial7" autoComplete="off" spellCheck={false} maxLength={60} /></label>}
          {mt && <p className="fine">Your broker shows it beside the account number, in its app or its email. Demo servers usually say Demo or Trial.</p>}
        </fieldset>
        <fieldset>
          <legend>Markets</legend>
          {MARKETS.map(m => <label key={m.id} className="tick"><input type="checkbox" checked={markets.includes(m.id)} onChange={() => setMarkets(markets.includes(m.id) ? markets.filter(x => x !== m.id) : [...markets, m.id])} /><span><b>{m.name}.</b> {m.what}</span></label>)}
        </fieldset>
        <label className="tick"><input type="checkbox" checked={agreed} onChange={e => setAgreed(e.target.checked)} /><span>I let SOLSENSE’s agents buy and sell on this demo account by themselves, until I pause or disconnect it.</span></label>
        {problem && <p className="problem" role="alert">{problem}</p>}
        <div className="row"><button className="btn primary" disabled={busy || signedIn && (!agreed || !markets.length || mt && !server.trim())}>{busy ? 'One moment…' : !signedIn ? 'Sign in to connect' : mt ? 'Go to the login page' : 'Continue at cTrader'}</button></div>
      </form>
      <section className="sim-year broker-steps" aria-labelledby="steps-h">
        <h2 id="steps-h">What you need</h2>
        <ol>
          <li><b>A demo account in US dollars.</b> Your broker makes one free. Choose $20,000 or more of pretend money: brokers have a smallest trade, and gold’s is often about $4,000.</li>
          {mt ? <li><b>Its number and trading password.</b> You type them on MetaApi’s page, never here. MetaApi is the company that links us to MT4 and MT5, and it keeps them until you disconnect.</li>
            : <li><b>Your cTrader ID.</b> You sign in at cTrader and tick the demo account to share. We never see your password.</li>}
          <li><b>Some patience.</b> The agents finish about one trade a week in shares, forex and gold, and none on most days.</li>
        </ol>
        <p className="fine">The agents haven’t proven they make a profit. This is for seeing how they do at your broker’s own prices and costs.</p>
      </section>
    </div>
  )
}

export function Connected({ a, orders }: { a: Account; orders: Order[] }) {
  const rest = useMutation(api.brokers.rest), choose = useMutation(api.brokers.choose)
  const held = orders.filter(o => ['sent', 'open', 'selling'].includes(o.state)), past = orders.filter(o => !held.includes(o))
  const on = a.status === 'on', offered = a.offered ?? [], big = offered.filter(o => !o.fits), missing = 14 - offered.length
  return (
    <main className="sim">
      <header className="desk-head">
        <h1>{on ? 'Your demo account' : a.status === 'login' ? 'Now type your login at MetaApi' : a.status === 'choose' ? 'Which demo account?' : 'Connecting…'}</h1>
        <p>{on ? (a.resting ? 'You’ve paused buying. What the agents bought is still sold when it’s due.' : 'The agents place their trades here by themselves. You don’t need to keep this page open.')
          : a.status === 'login' ? 'It opens in a new tab. Use the demo account’s number and trading password, then come back. This page moves on by itself in a minute or two.'
            : a.status === 'choose' ? 'You shared more than one. The agents trade the one you pick.'
              : a.status === 'making' && a.kind === 'ct' ? 'Waiting for you to say yes at cTrader. If you closed that page, cancel and start again.' : 'This can take a few minutes. You can leave the page and come back.'}</p>
      </header>
      {a.problem && <p className={on || a.status === 'login' && a.problem.startsWith('Your login is in') ? 'note' : 'problem'} role="status">{a.problem}</p>}
      {a.status === 'login' && a.link?.startsWith('https://app.metaapi.cloud/') && <p className="desk-links"><a className="btn primary" href={a.link} target="_blank" rel="noreferrer">Open MetaApi’s login page</a></p>}
      {a.status === 'choose' && <div className="row">{a.choices?.map(c => <button key={c.id} className="btn" onClick={() => void choose({ remote: c.id })}>{c.broker} {c.login}</button>)}</div>}
      {on && <div className="sim-body">
        <dl className="sim-stats">
          <div><dt>Worth now</dt><dd>{dollars(a.equity ?? 0)}</dd></div>
          <div><dt>Without open trades</dt><dd>{dollars(a.balance ?? 0)}</dd></div>
          <div><dt>{NAME[a.platform ?? '']} demo</dt><dd>{a.name} {a.login}</dd></div>
        </dl>
        <section className="broker-orders" aria-label="Trades">
          <h2>Held now</h2>
          {held.length ? <Table head={['What', 'Size', 'Bought at', 'Result so far', 'Now']} ids={held.map(o => o.id)}
            rows={held.map(o => [o.symbol, size(o), o.price ? String(o.price) : '—', <Money n={o.state === 'sent' ? undefined : o.profit} />, o.state === 'sent' ? 'Waiting for your broker to confirm it' : o.state === 'selling' ? o.why ?? 'Selling' : 'Holding'])} />
            : <p className="note">Nothing yet. The agents only buy when a market gives them a reason, so quiet days are normal.</p>}
          {past.length > 0 && <><h2>Before</h2><Table head={['When', 'What', 'Size', 'Result', 'What happened']} ids={past.map(o => o.id)}
            rows={past.map(o => [when(o.closed ?? o.made), o.symbol, size(o), <Money n={o.pnl} />, o.state === 'closed' ? 'Sold' : o.state === 'ready' ? `Waiting to buy${o.why ? `: ${o.why}` : ''}` : o.state === 'missed' ? `Not bought: ${o.why}` : cap(o.why ?? '')])} /></>}
        </section>
        <section className="broker-fits" aria-labelledby="fits-h">
          <h2 id="fits-h">What they can trade here</h2>
          <p>{offered.filter(o => o.fits).map(o => o.symbol).join(', ') || 'Nothing yet: this account is too small for your broker’s smallest trades.'}</p>
          {big.length > 0 && <p className="fine">Too big for this account: {big.map(o => `${o.symbol} (smallest trade ${dollars(o.least)})`).join(', ')}. The agents never put more than a quarter of the account into one trade, and never borrow.</p>}
          {missing > 0 && <p className="fine">Your broker doesn’t offer {missing === 1 ? 'one' : missing} of the agents’ 14 markets.</p>}
        </section>
      </div>}
      <section className="sim-end">
        <p>{on ? `Connected ${when(a.began ?? a.at)}. Last looked ${when(a.at)}. Demo money only.` : 'Demo accounts only. Nothing is placed until it’s connected.'}</p>
        <End a={a} open={held.length} pause={on && <button className="btn small" onClick={() => void rest({ on: !a.resting })}>{a.resting ? 'Let them buy again' : 'Pause buying'}</button>} />
      </section>
    </main>
  )
}
/** Pausing and leaving. Leaving is asked twice, and says what happens to trades still open. */
function End({ a, open, pause }: { a: Account; open: number; pause: ReactNode }) {
  const leave = useMutation(api.brokers.leave), [sure, setSure] = useState(false), on = a.status === 'on', it = open === 1 ? 'it' : 'them'
  if (!sure) return <div className="row">{pause}<button className="btn small" onClick={() => (on ? setSure(true) : void leave({}))}>{on ? 'Disconnect' : 'Cancel'}</button></div>
  return (
    <div className="broker-leave" role="alertdialog" aria-label="Disconnect">
      <p>{open ? `The agents still have ${open} open ${open === 1 ? 'trade' : 'trades'} there. We won’t close ${it}: do that in your broker’s app.` : 'The agents will stop trading there.'} {a.kind === 'mt' ? 'We’ll have MetaApi delete your login.' : 'We’ll delete our access. You can also remove SOLSENSE in your cTrader ID settings.'}</p>
      <div className="row"><button className="btn small" onClick={() => void leave({})}>Disconnect it</button><button className="btn small" onClick={() => setSure(false)}>Keep it</button></div>
    </div>
  )
}
const cap = (s: string) => s.slice(0, 1).toUpperCase() + s.slice(1)
const size = (o: Order) => (o.units ? o.units.toLocaleString('en-US', { maximumFractionDigits: 4 }) : '—')
const Money = ({ n }: { n?: number }) => (n === undefined ? <>—</> : <span className={n >= 0 ? 'up' : 'down'}>{n > 0 ? '+' : ''}{dollars(n)}</span>)
const Table = ({ head, rows, ids }: { head: string[]; rows: ReactNode[][]; ids: string[] }) => (
  <div className="mission-table-wrap"><table className="mission-table">
    <thead><tr>{head.map(h => <th key={h}>{h}</th>)}</tr></thead>
    <tbody>{rows.map((r, i) => <tr key={ids[i]}>{r.map((c, j) => <td key={head[j]}>{c}</td>)}</tr>)}</tbody>
  </table></div>
)
