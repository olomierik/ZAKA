// The Agents page: one button to start, then your pretend money and the agents' trades. Everything else is a link at the
// bottom (owner, 2026-12-27: "make this whole agentic trading page simple and working").
import { useQuery } from 'convex/react'
import { Link } from 'react-router-dom'
import { api } from '../../../convex/_generated/api'
import { AllDay } from '../components/AllDay'
import { useAccount } from '../lib/account'
import { useTitle } from '../lib/hooks'

export function AgentsHome() {
  useTitle('Agents | SOLSENSE')
  const { synced, restoring } = useAccount(), mine = useQuery(api.practice.mine, {}), daily = useQuery(api.desk.mine, synced ? {} : 'skip')
  if (restoring || !mine) return <main className="sim easy"><p className="note" role="status">Opening the agents…</p></main>
  return (
    <main className="sim easy">
      <AllDay mine={mine} />
      <nav className="easy-links" aria-label="More about the agents">
        <Link to="/agents/record">How they’ve done</Link>
        <Link to="/brokers">MT5 robot</Link>
        {daily && <Link to="/simulation">Your once-a-day account</Link>}
      </nav>
    </main>
  )
}
