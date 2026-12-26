import { BrokerHub } from '../components/BrokerHub'
import { useTitle } from '../lib/hooks'

export function Brokers() {
  useTitle('Brokers | ArcSense')
  return (
    <main className="mission">
      <BrokerHub proofOk={false} />
    </main>
  )
}
