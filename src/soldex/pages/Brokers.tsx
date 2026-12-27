// The SOLSENSE robot: the agents trading someone's own MT5 account, a demo or (once it's open to them) a real one, through a small Expert Advisor they install
// themselves (convex/robot.ts, public/robot/SOLSENSE.mq5). No broker login ever comes near this page.
import { useMutation, useQuery } from 'convex/react'
import type { FunctionReturnType } from 'convex/server'
import { Check, Copy } from 'lucide-react'
import { useEffect, useState, type FormEvent, type ReactNode } from 'react'
import { Link } from 'react-router-dom'
import { api } from '../../../convex/_generated/api'
import { GOLD_SINCE, STOPS } from '../../../convex/lib/robot'
import { PLAY_NAME } from '../../core/gold'
import { Subscription } from '../components/Subscription'
import { signIn, useAccount } from '../lib/account'
import { newLink } from '../lib/connect'
import { useCopy, useTitle } from '../lib/hooks'

const FILE = '/robot/SOLSENSE.ex5', SOURCE = '/robot/SOLSENSE.mq5', ADDRESS = 'https://arcsense.site'
type Mine = FunctionReturnType<typeof api.robot.mine>
type Robot = NonNullable<Mine['robot']>
type Order = Mine['orders'][number]
type Pick = 'major' | 'stock' | 'forex'
const MARKETS: { id: Pick; name: string; what: string }[] = [
  { id: 'stock', name: 'US stocks', what: 'About 50 trades a year.' }, { id: 'forex', name: 'Forex and gold', what: 'Only about 9 trades a year, half of them gold.' },
  { id: 'major', name: 'Bitcoin and Ethereum', what: 'Brokers charge about 16% to 22% a year to hold these overnight. In your own wallet that’s free.' },
]
/** Quiet for longer than this, and it's probably switched off. */
const QUIET = 5 * 60_000
const dollars = (n: number) => (n < 0 ? '-' : '') + '$' + Math.abs(n).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })
const when = (t: number) => new Date(t).toLocaleString([], { day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' })
const ago = (ms: number) => { const m = Math.round(ms / 60_000); return m < 2 ? 'just now' : m < 60 ? `${m} minutes ago` : m < 2880 ? `${Math.round(m / 60)} hours ago` : `${Math.round(m / 1440)} days ago` }

const Safe = () => <p className="note broker-safe"><b>Nobody from SOLSENSE will ask for your MT5 password,</b> here, by email or on X. If someone does, it’s a scam.</p>

export function Brokers() {
  useTitle('MT5 robot | SOLSENSE')
  const { signedIn, synced, restoring } = useAccount(), mine = useQuery(api.robot.mine, {}), [key, setKey] = useState('')
  if (mine === undefined || restoring || signedIn && !synced) return <main className="sim"><p className="note" role="status">Opening your robot’s page…</p></main>
  const { robot, orders, open, real } = mine
  if (robot?.began) return <Working r={robot} orders={orders} fresh={key} onKey={setKey} />
  if (robot) return <Install r={robot} fresh={key} onKey={setKey} />
  if (!open) return <Shut />
  return (
    <main className="sim">
      <header className="desk-head">
        <h1>Let the agents trade in your own MT5</h1>
        <p>Install a small robot in MetaTrader 5. When the seven agents buy or sell, it places the same trade on your account, sized to fit. It works with any broker that has MT5.</p>
      </header>
      <SetUp onKey={setKey} real={real} />
      <Subscription />
      <Safe />
    </main>
  )
}

const Shut = () => (
  <main className="sim">
    <header className="desk-head">
      <h1>The agents, in your own MT5</h1>
      <p>Not open yet. We’re building a small robot that you install in MetaTrader 5, so the agents can trade your broker’s demo account first, and a real one only after that.</p>
      <p className="desk-links"><Link className="btn primary" to="/agents">Watch the agents with pretend money</Link></p>
    </header>
    <ul className="broker-ways">
      <li><h2>Your password stays with you</h2><p>You sign in to MT5 as you always do. The robot can’t see your password, and we never ask for it.</p></li>
      <li><h2>Any broker with MT5</h2><p>Exness, IC Markets, Pepperstone, XM and most others. There’s nothing to arrange with them.</p></li>
      <li><h2>It needs a computer</h2><p>MT5 has to stay open on a Windows computer, or on a rented one. The phone app can’t run robots.</p></li>
    </ul>
    <Safe />
  </main>
)

export function SetUp({ onKey, real = false }: { onKey: (key: string) => void; real?: boolean }) {
  const { signedIn } = useAccount(), start = useMutation(api.robot.start)
  const [markets, setMarkets] = useState<Pick[]>(['stock', 'forex']), [agreed, setAgreed] = useState(false), [busy, setBusy] = useState(false), [problem, setProblem] = useState('')
  const [money, setMoney] = useState<'demo' | 'real'>('demo'), [stop, setStop] = useState<number>(STOPS[1]), isReal = real && money === 'real'
  const go = async (e: FormEvent) => {
    e.preventDefault()
    if (!signedIn) { signIn(); return }
    setBusy(true); setProblem('')
    try { const { key, hash } = await newLink(), r = await start({ hash, markets, agreed, ...(isReal ? { stop } : {}) }); if (r.problem) setProblem(r.problem); else onKey(key) }
    catch { setProblem('That didn’t go through. Check your connection and try again.') }
    setBusy(false)
  }
  return (
    <div className="sim-set">
      <form className="sim-form" onSubmit={go}>
        {real && <fieldset>
          <legend>Which account?</legend>
          <div className="seg" role="group" aria-label="Account">{(['demo', 'real'] as const).map(m => <button type="button" key={m} aria-pressed={money === m} onClick={() => { setMoney(m); setAgreed(false) }}>{m === 'demo' ? 'Demo account' : 'Real money'}</button>)}</div>
          {isReal && <p className="problem"><b>You can lose money.</b> These agents haven’t proven they make a profit. In 2026, the year they’d never seen, they lost a little in our tests. Try a demo first.</p>}
        </fieldset>}
        <fieldset>
          <legend>What should they trade?</legend>
          {MARKETS.map(m => <label key={m.id} className="tick"><input type="checkbox" checked={markets.includes(m.id)} onChange={() => setMarkets(markets.includes(m.id) ? markets.filter(x => x !== m.id) : [...markets, m.id])} /><span><b>{m.name}.</b> {m.what}</span></label>)}
        </fieldset>
        {isReal && <fieldset>
          <legend>Sell everything and stop if they lose</legend>
          <div className="seg" role="group" aria-label="Loss limit">{STOPS.map(s => <button type="button" key={s} aria-pressed={stop === s} onClick={() => setStop(s)}>{s}%</button>)}</div>
          <p className="fine">Of the money you let them use. You choose that amount in MT5. Prices can jump, so you may lose more than this.</p>
        </fieldset>}
        <label className="tick"><input type="checkbox" checked={agreed} onChange={e => setAgreed(e.target.checked)} /><span>{isReal ? <>This is my own real money, and I can afford to lose it. SOLSENSE’s agents may buy and sell with it by themselves until I stop them. I’ve read the <Link className="link" to="/terms">terms</Link>.</> : 'I let SOLSENSE’s agents buy and sell on my demo account by themselves, until I pause or remove the robot.'}</span></label>
        {problem && <p className="problem" role="alert">{problem}</p>}
        <div className="row"><button className="btn primary" disabled={busy || signedIn && (!agreed || !markets.length)}>{busy ? 'One moment…' : signedIn ? 'Get my robot and key' : 'Sign in to start'}</button></div>
      </form>
      <section className="sim-year broker-steps" aria-labelledby="steps-h">
        <h2 id="steps-h">What you need</h2>
        <ol>
          <li><b>MetaTrader 5 on a Windows computer.</b> It has to stay open for the robot to work. The phone app can’t run robots, but you can watch the trades there.</li>
          {isReal ? <li><b>A real account in US dollars.</b> Best one of its own, with only money for this in it. Brokers have a smallest trade: with $1,000 most of the agents’ trades are too big to make, and gold’s smallest is often about $4,000.</li>
            : <li><b>A demo account in US dollars.</b> Your broker makes one free. Choose $20,000 or more of pretend money: brokers have a smallest trade, and gold’s is often about $4,000.</li>}
          <li><b>Some patience.</b> The agents finish about one trade a week in shares, forex and gold, and none on most days.</li>
        </ol>
        <p className="fine">The agents haven’t proven they make a profit. This is for seeing how they do at your broker’s own prices and costs.</p>
      </section>
    </div>
  )
}

const CopyBit = ({ text, name }: { text: string; name: string }) => {
  const { copied, copy } = useCopy()
  return <button type="button" className="btn small" onClick={() => void copy(text)}>{copied ? <Check size={14} aria-hidden /> : <Copy size={14} aria-hidden />} {copied ? 'Copied' : `Copy ${name}`}</button>
}
/** The key, shown once. Afterwards only a new one can be made. */
function Key({ fresh, onKey, made }: { fresh: string; onKey: (key: string) => void; made: number }) {
  const renew = useMutation(api.robot.newKey), [busy, setBusy] = useState(false), [problem, setProblem] = useState('')
  const go = async () => {
    setBusy(true); setProblem('')
    try { const { key, hash } = await newLink(), r = await renew({ hash }); if (r.problem) setProblem(r.problem); else onKey(key) } catch { setProblem('That didn’t go through. Please try again.') }
    setBusy(false)
  }
  return (
    <div className="robot-key">
      {fresh ? <><code>{fresh}</code><div className="row"><CopyBit text={fresh} name="key" /></div><p className="fine">Copy it now: we can’t show it again. If you lose it, make a new one.</p></>
        : <><p className="fine">Your key was made {when(made)} and can’t be shown again.</p><div className="row"><button type="button" className="btn small" disabled={busy} onClick={() => void go()}>{busy ? 'One moment…' : 'Make a new key'}</button></div><p className="fine">A new key stops the old one. Paste it into the robot’s settings.</p></>}
      {problem && <p className="problem" role="alert">{problem}</p>}
    </div>
  )
}

export function Install({ r, fresh, onKey }: { r: Robot; fresh: string; onKey: (key: string) => void }) {
  return (
    <main className="sim">
      <header className="desk-head">
        <h1>Install the robot</h1>
        <p>It takes about five minutes, once. This page moves on by itself when your robot calls.</p>
      </header>
      <p className={r.problem ? 'problem' : 'note'} role="status">{r.problem ?? (r.seen ? 'Your robot has called. It’s looking for the agents’ markets at your broker.' : 'Waiting for your robot’s first call…')}</p>
      <ol className="robot-steps">
        <li><h2>Get your key</h2><p>It tells your robot apart from everyone else’s. It can’t be used to trade or to reach your account.</p><Key fresh={fresh} onKey={onKey} made={r.made} /></li>
        <li><h2>Download the robot</h2><p><a className="btn primary" href={FILE} download>Download SOLSENSE.ex5</a></p><p className="fine">Want to see what it does first? <a className="link" href={SOURCE} download>Read its code</a>.</p></li>
        <li><h2>Put it in MT5</h2><p>In MT5, choose <b>File</b>, then <b>Open Data Folder</b>. Open <b>MQL5</b>, then <b>Experts</b>, and move the file there. Back in MT5, right-click <b>Expert Advisors</b> in the Navigator and choose <b>Refresh</b>.</p><p className="fine">Can’t see it? Scroll down the Navigator: SOLSENSE comes after the folders that MT5 brings.</p></li>
        <li><h2>Let it call SOLSENSE</h2><p>Choose <b>Tools</b>, <b>Options</b>, <b>Expert Advisors</b>. Tick <b>Allow WebRequest for listed URL</b>, add this address, and press OK.</p><div className="robot-key"><code>{ADDRESS}</code><div className="row"><CopyBit text={ADDRESS} name="address" /></div></div></li>
        <li><h2>Start it</h2><p>Press <b>Algo Trading</b> at the top so it turns green. Drag <b>SOLSENSE</b> from the Navigator onto any chart. Under <b>Inputs</b>, paste your key{r.real && <>, and in <b>RealMoney</b> type the most dollars the agents may hold at once, for example 1000</>}. Press OK. One chart is enough for every market.</p>{r.real && <p className="fine">The robot never holds more than that amount, whatever we tell it. Until you type it, the robot does nothing on a real account.</p>}</li>
      </ol>
      <Subscription />
      <section className="sim-end"><p>{r.real ? `Set up for a real-money account, with a ${r.real.stop}% loss limit.` : 'Set up for a demo account. On a real-money account it does nothing.'}</p><End open={0} began={false} /></section>
      <Safe />
    </main>
  )
}

export function Working({ r, orders, fresh = '', onKey = () => {} }: { r: Robot; orders: Order[]; fresh?: string; onKey?: (key: string) => void }) {
  const rest = useMutation(api.robot.rest), quit = useMutation(api.robot.quit), resume = useMutation(api.robot.resume), [sure, setSure] = useState(false), [said, setSaid] = useState(''), [now, setNow] = useState(() => Date.now())
  useEffect(() => { const t = setInterval(() => setNow(Date.now()), 15_000); return () => clearInterval(t) }, [])
  const held = orders.filter(o => ['sent', 'open', 'selling'].includes(o.state)), past = orders.filter(o => !held.includes(o)), quiet = now - (r.seen ?? 0) > QUIET, selling = held.some(o => o.state === 'selling')
  const offered = r.offered ?? [], money = r.real ? Math.min(r.real.limit, r.equity ?? 0) : r.equity ?? 0, big = offered.filter(o => o.least !== undefined && o.least > money / 4), missing = 14 - offered.length
  return (
    <main className="sim">
      <header className="desk-head">
        <h1>Your MT5 robot</h1>
        <p>{quiet ? `It last called ${ago(now - (r.seen ?? 0))}. MT5 may be closed, or the computer asleep.` : r.halted ? (r.halted === 'loss' ? `The agents lost ${r.real?.stop}% of the money you gave them, so ${held.length ? 'everything is being sold and ' : ''}they’ve stopped.` : `You stopped it.${held.length ? ' Everything is being sold.' : ''}`) : r.resting ? 'You’ve paused buying. What the agents bought is still sold when it’s due.' : `It’s working${r.real ? ' with your real money' : ''}. You don’t need to keep this page open, only MT5.`}</p>
      </header>
      {quiet && <p className="problem" role="status">{selling ? 'The agents have sold something you still hold. Open MT5 so the robot can sell it, or close it yourself.' : held.length ? 'While it’s off, nothing sells your open trades. Open MT5 again, or look after them yourself.' : 'While it’s off, it misses the agents’ trades.'}</p>}
      {!quiet && r.problem && <p className="problem" role="status">{r.problem}</p>}
      <div className="sim-body">
        <dl className="sim-stats">
          <div><dt>Worth now</dt><dd>{dollars(r.equity ?? 0)}</dd></div>
          <div><dt>Without open trades</dt><dd>{dollars(r.balance ?? 0)}</dd></div>
          <div><dt>{r.real ? 'MT5, real money' : 'MT5 demo'}</dt><dd>{r.broker} {r.login}</dd></div>
          {r.real && <div><dt>They may hold</dt><dd>{dollars(r.real.limit)}</dd></div>}
          {r.real && <div><dt>Sells everything at</dt><dd>{dollars(-(r.real.limit * r.real.stop) / 100)}</dd></div>}
          <div><dt>Last called</dt><dd>{ago(now - (r.seen ?? 0))}</dd></div>
        </dl>
        <Subscription />
        <section className="broker-orders" aria-label="Trades">
          <h2>Held now</h2>
          {held.length ? <Table head={['What', 'Size', 'Bought at', 'Result so far', 'Now']} ids={held.map(o => o.id)}
            rows={held.map(o => [o.symbol, size(o), o.price ? String(o.price) : '—', <Money n={o.state === 'sent' ? undefined : o.profit} />, o.state === 'sent' ? 'Waiting for the robot to confirm it' : o.state === 'selling' ? o.why ?? 'Selling' : 'Holding'])} />
            : <p className="note">Nothing yet. The agents only buy when a market gives them a reason, so quiet days are normal.</p>}
          {past.length > 0 && <><h2>Before</h2><Table head={['When', 'What', 'Size', 'Result', 'What happened']} ids={past.map(o => o.id)}
            rows={past.map(o => [when(o.closed ?? o.made), o.symbol, o.state === 'missed' || o.state === 'ready' ? '—' : size(o), <Money n={o.pnl} />, o.state === 'closed' ? 'Sold' : o.state === 'ready' ? `Waiting to buy${o.why ? `: ${o.why}` : ''}` : o.state === 'missed' ? `Not bought: ${o.why}` : cap(o.why ?? '')])} /></>}
        </section>
        <section className="broker-fits" aria-labelledby="fits-h">
          <h2 id="fits-h">What they can trade here</h2>
          <p>{offered.filter(o => !big.includes(o)).map(o => o.symbol).join(', ') || `Nothing yet: ${r.real ? 'the amount you let them hold' : 'this account'} is too small for your broker’s smallest trades.`}</p>
          {big.length > 0 && <p className="fine">Too big for {r.real ? 'the amount you let them hold' : 'this account'}: {big.map(o => `${o.symbol} (smallest trade ${dollars(o.least!)})`).join(', ')}. The agents never put more than a quarter of the account into one trade, and never borrow.</p>}
          {missing > 0 && <p className="fine">Your broker doesn’t offer {missing === 1 ? 'one' : missing} of the agents’ 14 markets.</p>}
        </section>
        {(r.canGold || r.gold) && !r.real && <GoldHere r={r} />}
        <details className="robot-more"><summary>Key and download</summary><Key fresh={fresh} onKey={onKey} made={r.made} /><p><a className="link" href={FILE} download>Download the robot again</a></p></details>
      </div>
      <section className="sim-end">
        <p>Started {when(r.began!)}. {r.real ? 'Real money.' : 'Demo money only.'}{said && <span className="problem" role="alert"> {said}</span>}</p>
        <End open={held.length} began pause={r.halted
          ? <button type="button" className="btn small" disabled={held.length > 0} onClick={() => void resume({}).then(x => setSaid(x.problem ?? ''))}>Start again</button>
          : <>
            <button type="button" className="btn small" onClick={() => void rest({ on: !r.resting })}>{r.resting ? 'Let them buy again' : 'Pause buying'}</button>
            {held.length > 0 && <button type="button" className="btn small danger" onBlur={() => setSure(false)} onClick={() => { if (sure) void quit({}); setSure(!sure) }}>{sure ? 'Yes, sell everything now' : 'Stop and sell everything'}</button>}
          </>} />
      </section>
    </main>
  )
}
/** Gold by the hour on a demo account: on or off, what it holds, and what it made there. */
function GoldHere({ r }: { r: Robot }) {
  const turn = useMutation(api.robot.gold), [busy, setBusy] = useState(false), [said, setSaid] = useState(''), g = r.gold, old = (r.version ?? 0) < GOLD_SINCE
  const go = async (on: boolean) => { setBusy(true); setSaid(''); try { setSaid((await turn({ on })).problem ?? '') } catch { setSaid('That didn’t go through. Please try again.') } setBusy(false) }
  const made = g?.done.reduce((s, d) => s + d.pnl, 0) ?? 0
  return (
    <section className="broker-fits" aria-labelledby="gold-h">
      <h2 id="gold-h">Gold by the hour</h2>
      <p>The robot reads your broker’s own 5-minute, 1-hour and 4-hour gold candles, and buys or sells when one of three rules says so. Each trade has a stop at your broker and risks about 1% of the account, so trades grow and shrink with it. <Link className="link" to="/agents?pair=XAU%2FUSD">See the rules and how they’ve done</Link>.</p>
      {old && <p className="note">Your robot is too old for this. <a className="link" href={FILE} download>Download the new one</a>, put it in the same folder in MT5, and drag it onto the chart again with your key.</p>}
      {g?.on && !old && <p className={g.why ? 'problem' : 'note'} role="status">{g.why ?? (g.held.length ? `Holding ${g.held.length === 1 ? 'one gold trade' : `${g.held.length} gold trades`}.` : 'On. Waiting for a price it likes.')}</p>}
      {g && (g.held.length > 0 || g.done.length > 0) && <Table head={['When', 'Rule', 'What', 'In', 'Out', 'Result']} ids={[...g.held, ...g.done].map(x => x.id)}
        rows={[...g.held.map(h => ['Now', PLAY_NAME[h.play], `${h.side > 0 ? 'Bought' : 'Sold'} ${h.lots} lots`, h.price.toFixed(2), 'Open', <Money n={h.profit} />]), ...g.done.map(d => [when(d.at), PLAY_NAME[d.play], `${d.side > 0 ? 'Bought' : 'Sold'} ${d.lots} lots`, d.price.toFixed(2), d.exit.toFixed(2), <Money n={d.pnl} />])]} />}
      {!!g?.done.length && <p className="fine">These {g.done.length} made <Money n={made} /> in the last ten days.</p>}
      <div className="row"><button type="button" className={g?.on ? 'btn small' : 'btn primary'} disabled={busy} onClick={() => void go(!g?.on)}>{busy ? 'One moment…' : g?.on ? 'Turn off and close its trades' : 'Turn on for my demo account'}</button></div>
      {said && <p className="problem" role="alert">{said}</p>}
    </section>
  )
}
/** Pausing and removing. Removing is asked twice, and says what happens to trades still open. */
function End({ open, began, pause }: { open: number; began: boolean; pause?: ReactNode }) {
  const leave = useMutation(api.robot.leave), [sure, setSure] = useState(false), it = open === 1 ? 'it' : 'them'
  if (!sure) return <div className="row">{pause}<button className="btn small" onClick={() => (began ? setSure(true) : void leave({}))}>{began ? 'Remove robot' : 'Cancel'}</button></div>
  return (
    <div className="broker-leave" role="alertdialog" aria-label="Remove robot">
      <p>{open ? `The agents still have ${open} open ${open === 1 ? 'trade' : 'trades'} in MT5. We won’t close ${it}: do that in MT5.` : 'The agents will stop trading there.'} Your key stops working. Take the robot off the chart in MT5 too.</p>
      <div className="row"><button className="btn small" onClick={() => void leave({})}>Remove it</button><button className="btn small" onClick={() => setSure(false)}>Keep it</button></div>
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
