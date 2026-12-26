import { useEffect, useState } from 'react'
import { Link, NavLink, useLocation } from 'react-router-dom'
import { getDeskHud, subscribeDeskHud } from '../lib/deskHud'
import { AccountButton } from './Wallet'
import { Search } from './Search'

const SHEETS = [
  ['ZAKA', '#zaka'],
  ['Sheet1 Markets', '#sheet1'],
  ['Plot1 Execution Chart', '#plot1'],
  ['Desk1 Agent Floor', '#desk1'],
  ['Eq1 Equations', '#eq1'],
  ['Log1 Paper Book', '#log1'],
  ['Vaults', '#vaults'],
  ['Brokers', '#brokers'],
] as const

export function WorkbookChrome({ official }: { official?: string | null }) {
  const { pathname } = useLocation()
  const [hud, setHud] = useState(getDeskHud)
  useEffect(() => subscribeDeskHud(() => setHud({ ...getDeskHud() })), [])
  const desk = pathname === '/' || pathname === '/agents' || pathname === '/desk'
  const px = hud.price > 0 ? (hud.price >= 100 ? hud.price.toFixed(2) : hud.price.toPrecision(5)) : '—'
  const ch = `${hud.change >= 0 ? '+' : ''}${hud.change.toFixed(2)}%`
  return (
    <header className="wb-chrome">
      <div className="wb-top">
        <div className="wb-tick">
          <span>{hud.symbol}</span>
          <b className="num">{px}</b>
          <span className={hud.change >= 0 ? 'up' : 'down'}>{ch}</span>
        </div>
        <Link to="/" className="wb-brand" aria-label="ZAKA desk">ZAKA <span>ZAKA · agentic trading desk</span></Link>
        <div className="wb-pills">
          <span className="wb-pill">Paper Active</span>
          <Link className="wb-pill" to="/copy">Copy Vaults</Link>
          <Link className="wb-pill" to="/brokers">Connect Broker</Link>
          <AccountButton />
        </div>
      </div>
      <nav className="wb-nav" aria-label="Main">
        <NavLink to="/" end className={({ isActive }) => isActive || pathname === '/agents' || pathname === '/desk' ? 'active' : ''}>Desk</NavLink>
        <NavLink to="/screener">Screener</NavLink>
        <NavLink to="/copy" className={pathname === '/agents/copy' ? 'active' : ''}>Copy Vaults</NavLink>
        <NavLink to="/brokers">Brokers</NavLink>
        <NavLink to="/agents/crew">Custom Agents</NavLink>
        <span className="wb-more">
          <Link to="/launchpads">Launchpads</Link>
          <Link to="/check">Check</Link>
          <Link to="/portfolio">Wallet</Link>
          <Link to="/claim">SOL Finder</Link>
          {official && <Link to={`/token/${official}`}>SENSE</Link>}
        </span>
      </nav>
      <div className="wb-fx">
        <span className="fx">fx</span>
        <span className="eq">{hud.formula}</span>
        <span className="st">{hud.agents}/7 agents active · Paper equity ${hud.equity.toFixed(0).replace(/\B(?=(\d{3})+(?!\d))/g, ',')} · {hud.gatePassed ? 'Proof Gate passed' : 'Live locked until Proof Gate'}</span>
      </div>
      {desk && (
        <div className="wb-sheets">
          {SHEETS.map(([label, hash]) => <a key={hash} href={hash}>{label}</a>)}
        </div>
      )}
      {pathname.startsWith('/screener') || pathname.startsWith('/token') ? <div style={{ padding: '6px 8px' }}><Search /></div> : null}
    </header>
  )
}
