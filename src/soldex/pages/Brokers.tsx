// Broker connections aren't open yet, and this page says so. It never asks for a login: when they open, people sign in on the
// broker's own page, or on MetaApi's for MT4 and MT5.
import { Link } from 'react-router-dom'
import { useTitle } from '../lib/hooks'

const WAYS = [
  { name: 'MT4 and MT5', brokers: 'Exness, IC Markets, Pepperstone, XM and most others', how: 'You’d type your login on a separate secure page. SOLSENSE never sees your password.' },
  { name: 'cTrader', brokers: 'IC Markets, Pepperstone and other cTrader brokers', how: 'You’d sign in with your cTrader ID and choose which account to share.' },
]

export function Brokers() {
  useTitle('Brokers | SOLSENSE')
  return (
    <main className="sim">
      <header className="desk-head">
        <h1>Connect your broker</h1>
        <p>Not open yet. We’re building it so the agents can trade your broker’s demo account first, and a real one only after that.</p>
        <p className="desk-links"><Link className="btn primary" to="/simulation">Try the simulation now</Link></p>
      </header>
      <ul className="broker-ways">
        {WAYS.map(w => <li key={w.name}><h2>{w.name}</h2><p><b>{w.brokers}.</b> {w.how}</p></li>)}
      </ul>
      <p className="note broker-safe"><b>Nobody from SOLSENSE will ask for your broker password,</b> here, by email or on X. If someone does, it’s a scam.</p>
    </main>
  )
}
