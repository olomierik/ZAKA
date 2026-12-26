// What's left of the Solana agents: a way for the people who had one to see it, and to get at their trading wallet.
import { useQuery } from 'convex/react'
import { Link } from 'react-router-dom'
import { api } from '../../../convex/_generated/api'
import { Face } from '../components/AgentFace'
import { Change } from '../components/Bits'
import { LiveRoom } from '../components/Live'
import { useAccount } from '../lib/account'
import { useTitle } from '../lib/hooks'

export function SolanaAgents() {
  useTitle('Your Solana agents | SOLSENSE')
  const { synced } = useAccount()
  const mine = useQuery(api.agents.mine, synced ? {} : 'skip')
  return (
    <main className="agents">
      <header className="agents-head">
        <div>
          <h1>Your Solana agents</h1>
          <p>These have retired and no longer trade. Your trading wallet still works, so you can take out anything you put in.</p>
          <Link className="btn primary" to="/agents">See the seven agents</Link>
        </div>
      </header>
      <LiveRoom />
      {!!mine?.length && <ul className="mine" aria-label="Your agents">{mine.map(a => <li key={a.id}><Link to={`/agents/${a.id}`}><Face n={a.face} size={34} /><b>{a.name}</b><Change n={a.gain} /></Link></li>)}</ul>}
    </main>
  )
}
