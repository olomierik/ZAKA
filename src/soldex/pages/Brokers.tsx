import { BrokerHub } from '../components/BrokerHub'
import { useTitle } from '../lib/hooks'

export function Brokers() {
  useTitle('Broker connections | SOLSENSE')
  return (
    <main className="mission">
      <BrokerHub proofOk={false} />
      <p className="note">The proof gate is judged on the desk. Until it passes, this page keeps live routing locked even if a connection is saved as Live.</p>
    </main>
  )
}
