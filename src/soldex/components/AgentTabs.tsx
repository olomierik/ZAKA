// The rows above the agents' other pages: the way back to /agents, and on the old desk what it's doing now.
import { useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import { getDeskHud, subscribeDeskHud } from '../lib/deskHud'

const PAGES = ['/agents', '/simulation', '/copy', '/brokers']
const PARTS = [['Markets', '#sheet1'], ['Chart', '#plot1'], ['Floor', '#desk1'], ['Equations', '#eq1'], ['Trades', '#log1'], ['Equity', '#plot4'], ['Weights', '#eq2']]
export const inAgents = (path: string) => path === '/desk' || path.startsWith('/agents/') || PAGES.includes(path)

export const AgentTabs = () => (
  <nav className="wallet-tabs" aria-label="Agents"><div><Link to="/agents">← Back to the terminal</Link></div></nav>
)

export function DeskBar() {
  const [hud, setHud] = useState(getDeskHud)
  useEffect(() => subscribeDeskHud(() => setHud({ ...getDeskHud() })), [])
  return (
    <div className="desk-bar">
      {hud.price > 0 && <span>{hud.symbol} <b>{hud.price >= 100 ? hud.price.toFixed(2) : hud.price.toPrecision(5)}</b> <span className={hud.change >= 0 ? 'up' : 'down'}>{hud.change >= 0 ? '+' : ''}{hud.change.toFixed(2)}%</span></span>}
      <span>Paper equity <b>${Math.round(hud.equity).toLocaleString('en-US')}</b></span>
      <span>{hud.gatePassed ? 'Proof Gate passed' : 'Live locked until Proof Gate'}</span>
      <nav aria-label="Parts of the desk">{PARTS.map(([label, hash]) => <a key={hash} href={hash}>{label}</a>)}</nav>
    </div>
  )
}
