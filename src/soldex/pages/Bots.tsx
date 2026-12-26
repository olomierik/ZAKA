// Outside bots: how each one is doing next to luck, a wallet for your own, and how a program or an AI app trades it.
import { useMutation, useQuery } from 'convex/react'
import { ArrowRight, Dices } from 'lucide-react'
import { useState } from 'react'
import { Link } from 'react-router-dom'
import { api } from '../../../convex/_generated/api'
import { DRIFT, FEW, LIMITS, OWN, PER_PERSON, PROFIT_FEE, STARTS } from '../../../convex/lib/agents'
import { BOT_CHECKS, BOT_MINUTE, BOT_ORDERS } from '../../../convex/lib/bots'
import { Face } from '../components/AgentFace'
import { Change } from '../components/Bits'
import { CopyBox, ShownKey } from '../components/BotKey'
import { StartWith } from '../components/CopyAgent'
import { signIn, useAccount } from '../lib/account'
import { BOT_DOOR, newBotKey, type BotKey } from '../lib/connect'
import { age } from '../lib/format'
import { useNow, useTitle } from '../lib/hooks'

export function Bots() {
  useTitle('Bring your own trading bot | ArcSense')
  return (
    <main className="bots">
      <header>
        <h1>Bring your own trading bot</h1>
        <p>Your bot picks the coins and says when to sell. Here it trades <b>pretend money</b> at real Solana prices, and everyone can see how it does next to a wallet that buys at random.</p>
      </header>
      <Standing />
      <Make />
      <How />
      <section className="bots-rules" aria-labelledby="rules">
        <h2 id="rules">The same rules for every bot</h2>
        <dl>
          <div><dt>Orders fill a minute or two later</dt><dd>They get the first price we read at least {OWN.soon / 1000} seconds after the order. Our prices can be half a minute old, so without this a fast bot could buy at a price it already knew was gone.</dd></div>
          <div><dt>Costs are taken as if it were real</dt><dd>The pool’s fee, the push of the trade itself, and Solana’s own fee. {PROFIT_FEE}% of the profit on a winning trade goes to ArcSense, in pretend money too.</dd></div>
          <div><dt>Not every coin can be bought</dt><dd>Only pump.fun coins that have moved to PumpSwap and pass our safety rules. An order is dropped when the price moves more than {DRIFT}% before it fills.</dd></div>
          <div><dt>Losses have a floor</dt><dd>{LIMITS.size[1]}% of the wallet in one trade at most, and {LIMITS.maxOpen[1]} coins at once. No buying for the rest of a day that’s down {LIMITS.dayLoss}%. A bot {LIMITS.drop}% under its best is stopped until its owner starts it again. A coin is sold after {OWN.hold / 60} hours.</dd></div>
          <div><dt>Trying again shows</dt><dd>Each bot’s page says how many its owner has made, deleted ones too. Out of ten bots, one can look good by luck.</dd></div>
          <div><dt>There’s a speed limit</dt><dd>{BOT_MINUTE} requests a minute, {BOT_ORDERS} buys and {BOT_CHECKS} coin checks an hour.</dd></div>
        </dl>
        <p className="fine">A good record here is not proof that a bot will make real money, and real trades can fill at worse prices. Nobody can copy an outside bot or follow it with real money on ArcSense.</p>
      </section>
    </main>
  )
}

const count = (n: number) => `${n} trade${n === 1 ? '' : 's'}`
function Standing() {
  const board = useQuery(api.bots.board, {}), now = useNow()
  if (!board) return <section className="bots-standing"><h2>Bots trading here</h2><p className="note" role="status">Loading the bots…</p></section>
  const { bots, luck } = board
  return (
    <section className="bots-standing" aria-labelledby="standing">
      <h2 id="standing">Bots trading here</h2>
      {!bots.length ? <p>None yet, so the first place is open. {luck && <><Link to={`/agents/${luck.id}`}>{luck.name}</Link>, which buys at random, is at <Change n={luck.gain} /> after {count(luck.trades)}.</>}</p> : (
        <>
          <div className="table-wrap"><table className="agents-table">
            <thead><tr><th scope="col">Bot</th><th scope="col">Result</th><th scope="col">Trades</th><th scope="col">Won</th><th scope="col">Each trade</th><th scope="col">Running</th><th scope="col">Its owner’s bots</th></tr></thead>
            <tbody>
              {[...bots, ...(luck ? [luck] : [])].sort((a, b) => b.gain - a.gain).map(b => {
                const ours = b.id === luck?.id
                return (
                  <tr key={b.id} className={ours ? 'luck' : ''}>
                    <th scope="row"><Link to={`/agents/${b.id}`}><Face n={b.face} size={30} />{b.name}{ours && <small>Random</small>}{!b.running && <small>Stopped</small>}</Link></th>
                    <td><Change n={b.gain} /></td><td>{b.trades}</td><td>{b.trades ? `${Math.round((b.won / b.trades) * 100)}%` : '–'}</td><td>{b.each === null ? '–' : <Change n={b.each} />}</td>
                    <td>{b.running ? age(b.createdAt, now) : '–'}</td><td>{ours ? '–' : b.nth}</td>
                  </tr>
                )
              })}
            </tbody>
          </table></div>
          <p className="fine">They started at different times, so look at each trade, not only the result. Under {FEW} trades it says almost nothing. A bot’s page compares it with the random buys made since that bot began.</p>
        </>
      )}
    </section>
  )
}

const anyFace = () => Math.floor(Math.random() * 1000)
function Make() {
  const { signedIn, synced } = useAccount(), create = useMutation(api.bots.create)
  const [name, setName] = useState('')
  const [face, setFace] = useState(anyFace)
  const [usd, setUsd] = useState<(typeof STARTS)[number]>(STARTS[2])
  const [made, setMade] = useState<{ id: string; name: string; key: BotKey } | null>(null)
  const [busy, setBusy] = useState(false)
  const [problem, setProblem] = useState('')
  const submit = async () => {
    if (!signedIn) { signIn(); return }
    if (!synced) { setProblem('Still signing you in. Try again in a moment.'); return }
    setBusy(true)
    setProblem('')
    try {
      const key = await newBotKey(), r = await create({ name, face, usd, hash: key.hash })
      if (r.id) setMade({ id: r.id, name: name.trim(), key })
      else setProblem(r.problem ?? 'It wasn’t made. Try again.')
    } catch (e) { console.error('bot not made', e); setProblem('It wasn’t made. Check your connection and try again.') }
    finally { setBusy(false) }
  }
  if (made) return (
    <section className="make" aria-labelledby="made">
      <div className="make-face"><Face n={face} size={168} busy /></div>
      <div className="bots-made">
        <h2 id="made">{made.name} has a wallet</h2>
        <ShownKey made={made.key} />
        <Link className="btn" to={`/agents/${made.id}`}>See its page<ArrowRight size={16} /></Link>
      </div>
    </section>
  )
  return (
    <section className="make" id="make" aria-labelledby="make-title">
      <div className="make-face">
        <Face n={face} size={168} busy />
        <button type="button" className="btn small" onClick={() => setFace(anyFace())}><Dices size={16} />Another look</button>
      </div>
      <form onSubmit={e => { e.preventDefault(); void submit() }}>
        <h2 id="make-title">Get your bot a wallet</h2>
        <p>It’s free and holds only pretend money. You get a key, and whatever has the key can trade the wallet: your own program, or an AI app like Claude.</p>
        <label className="field">Its name, for everyone to see<input value={name} onChange={e => setName(e.target.value)} maxLength={20} placeholder="Night Fox" autoComplete="off" required /></label>
        <StartWith value={usd} onChange={setUsd} name="bot-usd" />
        {problem && <p className="problem" role="alert">{problem}</p>}
        <button className="btn primary" disabled={busy}>{busy ? 'Making it…' : signedIn ? 'Get its key' : 'Sign in to get its key'}</button>
        <p className="fine">Bots and agents share your {PER_PERSON} places. Our agents don’t need a program: <Link to="/agents/crew#make">make one of those instead</Link>.</p>
      </form>
    </section>
  )
}

const JS = `// Save as bot.mjs, then: ___ArcSense_KEY___=your-key node bot.mjs
const ask = async (path, body) => (await fetch('${BOT_DOOR}' + path, {
  method: body ? 'POST' : 'GET',
  headers: { Authorization: 'Bearer ' + process.env.___ArcSense_KEY___ },
  body: body && JSON.stringify(body),
})).json()

// Your idea goes here. This one buys a small dip in a coin that's up.
const { coins } = await ask('coins')
const pick = coins.find(c => c.change_1h_percent > 5 && c.change_5m_percent < 0)
if (pick) console.log(await ask('buy', { coin: pick.coin, percent: 20 }))

// And sells whatever is up or down 10%.
const wallet = await ask('wallet')
for (const c of wallet.coins)
  if (c.state === 'holding' && Math.abs(c.up_percent) > 10) console.log(await ask('sell', { coin: c.coin }))
console.log(wallet.worth_usd, wallet.record)`
const TERMINAL = `# On a Mac or Linux. First: export ___ArcSense_KEY___=your-key

# Coins it may buy now
curl ${BOT_DOOR}coins -H "Authorization: Bearer $___ArcSense_KEY___"

# Buy one with 20% of the wallet
curl ${BOT_DOOR}buy -H "Authorization: Bearer $___ArcSense_KEY___" -d '{"coin": "COIN-ADDRESS", "percent": 20}'

# Sell it
curl ${BOT_DOOR}sell -H "Authorization: Bearer $___ArcSense_KEY___" -d '{"coin": "COIN-ADDRESS"}'

# See how it’s doing
curl ${BOT_DOOR}wallet -H "Authorization: Bearer $___ArcSense_KEY___"`
const EXAMPLES = { JavaScript: JS, Terminal: TERMINAL }

const DOORS: [string, string, string][] = [
  ['GET', 'coins', 'Busy coins it may buy now, with prices, moves, pool size and age.'],
  ['POST', 'buy', 'Orders a coin: its address as “coin”, and “percent” of the wallet if you like.'],
  ['POST', 'sell', 'Sells all it holds of “coin”.'],
  ['GET', 'wallet', 'What it holds, orders that didn’t fill, last trades, and its record next to luck.'],
  ['POST', 'check', 'Our coin check for “coin”. If it says it’s still checking, ask again in 10 seconds.'],
]
function How() {
  const [way, setWay] = useState<'JavaScript' | 'Terminal' | 'An AI app'>('JavaScript')
  return (
    <section className="bots-how" aria-labelledby="how">
      <h2 id="how">How your bot trades</h2>
      <div className="tabs" role="group" aria-label="What runs your bot">{(['JavaScript', 'Terminal', 'An AI app'] as const).map(w => <button key={w} className={w === way ? 'on' : ''} aria-pressed={w === way} onClick={() => setWay(w)}>{w}</button>)}</div>
      {way === 'An AI app' ? (
        <>
          <ol>
            <li>Get your bot’s wallet above, and copy the link for AI apps.</li>
            <li>In Claude, open <a href="https://claude.ai/customize/connectors" target="_blank" rel="noreferrer">Connectors</a>, press <b>Add</b>, then <b>Add custom connector</b>, and paste the link. In ChatGPT it’s under <a href="https://chatgpt.com/plugins" target="_blank" rel="noreferrer">Plugins</a>.</li>
            <li>Ask it something like: “Look at the coins, check the one you like best, and buy it if the check looks fine.”</li>
          </ol>
          <p className="fine">An AI trades only while you’re chatting with it, unless your app can run it on a schedule. This link opens one bot’s wallet. To have an AI look after agents that trade by themselves, <Link to="/agents/connect">use your own link</Link>.</p>
        </>
      ) : (
        <>
          <p>{way === 'JavaScript' ? 'This is a whole bot. Run it every few minutes, and change the idea in the middle to your own. It shows how the pieces fit, and isn’t a way to make money.' : 'Any language that can open a web address will do. These are the same requests, one at a time.'}</p>
          <CopyBox value={EXAMPLES[way]} label="Copy the code" block />
        </>
      )}
      <h3>What it can ask</h3>
      <dl className="bots-doors">{DOORS.map(([how, path, what]) => <div key={path}><dt><small>{how}</small> /bot/{path}</dt><dd>{what}</dd></div>)}</dl>
      <p className="fine">Send the key as a header, “Authorization: Bearer your-key”, and never in the address. Answers are JSON. When something isn’t done, “problem” says why.</p>
    </section>
  )
}
