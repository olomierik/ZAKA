import { Component, lazy, StrictMode, Suspense, useEffect, type ReactNode } from 'react'
import { createRoot } from 'react-dom/client'
import { BrowserRouter, Link, Navigate, NavLink, Route, Routes, useLocation } from 'react-router-dom'
import { X_HANDLE, X_URL } from './lib/social'
import { explorerToken } from '../core/tokenConfig'
import { AgentTabs, DeskBar, inAgents } from './components/AgentTabs'
import { Mark } from './components/Bits'
import { AccountButton, AccountWindow, SignInWindow } from './components/Wallet'
import { useOfficial } from './lib/official'
import { setAccount } from './lib/account'
import { firstData } from './lib/hooks'
import { Session } from './lib/session'
import { useVisit } from './lib/visit'
import { inWallet, WalletTabs } from './components/WalletTabs'
import { Landing } from './pages/Landing'
import { Privacy, Terms } from './pages/Legal'
import './soldex.css'

// Each page loads when it's first needed. The terminal brings the chart library.
const Finder = lazy(() => import('./pages/Finder').then(m => ({ default: m.Finder })))
const Lab = lazy(() => import('./pages/Lab').then(m => ({ default: m.Lab })))
const Analytics = lazy(() => import('./pages/Analytics').then(m => ({ default: m.Analytics })))
const Withdraw = lazy(() => import('./pages/Withdraw').then(m => ({ default: m.Withdraw })))
const Quantum = lazy(() => import('./pages/Quantum').then(m => ({ default: m.Quantum })))
const Backup = lazy(() => import('./pages/Backup').then(m => ({ default: m.Backup })))
const Bridge = lazy(() => import('./pages/Bridge').then(m => ({ default: m.Bridge })))
const Desk = lazy(() => import('./pages/Mission').then(m => ({ default: m.Mission })))
const Terminal = lazy(() => import('./pages/Terminal').then(m => ({ default: m.Terminal })))
const Record = lazy(() => import('./pages/Record').then(m => ({ default: m.Record })))
const Simulation = lazy(() => import('./pages/Simulation').then(m => ({ default: m.Simulation })))
const SolanaAgents = lazy(() => import('./pages/SolanaAgents').then(m => ({ default: m.SolanaAgents })))
const Check = lazy(() => import('./pages/Check').then(m => ({ default: m.Check })))
const CheckReport = lazy(() => import('./pages/Check').then(m => ({ default: m.CheckReport })))
const Standard = lazy(() => import('./pages/Check').then(m => ({ default: m.Standard })))
const Agent = lazy(() => import('./pages/Agent').then(m => ({ default: m.Agent })))
const Brokers = lazy(() => import('./pages/Brokers').then(m => ({ default: m.Brokers })))
const Scalper = lazy(() => import('./pages/Scalper').then(m => ({ default: m.Scalper })))
const TokenWait = () => <main className="coin coin-wait" role="status" aria-label="Loading"><span /><span /></main>
/** The coin screeners, coin pages, watchlist and wallet pages, taken off the site on 27 December 2026 when it became a forex
 *  terminal. Old links go to the terminal. Sending, bridging out and backing up stay, so nobody loses the way to their own money. */
const GONE = ['/screener/*', '/launchpads', '/watchlist', '/token/:mint', '/portfolio', '/wallet/receive', '/wallet/swap', '/copy', '/agents/copy', '/agents/tournament', '/agents/connect', '/agents/bots']

// Privy (sign-in and wallets) is the largest download, so it starts once the page has its first prices. If it can't load,
// everything but signing in and trading still works.
const noPrivy = (e: unknown) => { console.error('Privy didn’t load', e); setAccount({ failed: true }) }
const PrivyRoot = lazy(() => firstData.then(() => import('./lib/PrivyRoot')))
class Quiet extends Component<{ children: ReactNode }, { failed: boolean }> {
  state = { failed: false }
  static getDerivedStateFromError() { return { failed: true } }
  componentDidCatch(e: Error) { noPrivy(e) }
  render() { return this.state.failed ? null : this.props.children }
}

function Shell() {
  const { pathname, hash } = useLocation()
  const official = useOfficial()
  useVisit()
  useEffect(() => {
    const target = hash ? document.getElementById(hash.slice(1)) : null
    if (target) target.scrollIntoView()
    else window.scrollTo(0, 0)
  }, [pathname, hash])
  return (
    <>
      <header className="nav">
        <Link to="/" className="brand" aria-label="SOLSENSE home"><Mark /><span>SOLSENSE</span></Link>
        <nav aria-label="Main">
          <NavLink to="/agents" end>Terminal</NavLink>
          <NavLink to="/agents/record">Record</NavLink>
          <NavLink to="/brokers">MT5<span className="nav-wide"> robot</span></NavLink>
          <NavLink to="/scalper"><span className="nav-most">Gold </span>Scalper</NavLink>
          <NavLink to="/check"><span className="nav-wide">Coin </span>Check</NavLink>
          <NavLink to="/lab"><span className="nav-wide">Strategy </span>Lab</NavLink>
          <NavLink to="/claim"><span className="nav-most">SOL </span>Finder</NavLink>
          {official ? <a className="nav-token" href={explorerToken(official)} target="_blank" rel="noopener noreferrer">SENSE</a> : <Link className="nav-token" to="/#token">SENSE</Link>}
        </nav>
        <div className="account"><AccountButton /></div>
      </header>
      {inWallet(pathname) && <WalletTabs />}
      {inAgents(pathname) && pathname !== '/agents' && <AgentTabs />}
      {pathname === '/desk' && <DeskBar />}
      <Routes>
        <Route path="/" element={<Landing />} />
        {GONE.map(path => <Route key={path} path={path} element={<Navigate to="/agents" replace />} />)}
        <Route path="/claim" element={<Suspense fallback={<TokenWait />}><Finder /></Suspense>} />
        <Route path="/withdraw" element={<Suspense fallback={<TokenWait />}><Withdraw /></Suspense>} />
        <Route path="/wallet/bridge" element={<Suspense fallback={<TokenWait />}><Bridge /></Suspense>} />
        <Route path="/wallet/backup" element={<Suspense fallback={<TokenWait />}><Backup /></Suspense>} />
        <Route path="/quantum" element={<Suspense fallback={<TokenWait />}><Quantum /></Suspense>} />
        <Route path="/lab" element={<Suspense fallback={<TokenWait />}><Lab /></Suspense>} />
        <Route path="/analytics" element={<Suspense fallback={<TokenWait />}><Analytics /></Suspense>} />
        <Route path="/agents" element={<Suspense fallback={<TokenWait />}><Terminal /></Suspense>} />
        <Route path="/agents/record" element={<Suspense fallback={<TokenWait />}><Record /></Suspense>} />
        <Route path="/simulation" element={<Suspense fallback={<TokenWait />}><Simulation /></Suspense>} />
        <Route path="/brokers" element={<Suspense fallback={<TokenWait />}><Brokers /></Suspense>} />
        <Route path="/scalper" element={<Suspense fallback={<TokenWait />}><Scalper /></Suspense>} />
        <Route path="/desk" element={<Suspense fallback={<TokenWait />}><Desk /></Suspense>} />
        <Route path="/agents/crew" element={<Suspense fallback={<TokenWait />}><SolanaAgents /></Suspense>} />
        <Route path="/agents/:id" element={<Suspense fallback={<TokenWait />}><Agent /></Suspense>} />
        <Route path="/check" element={<Suspense fallback={<TokenWait />}><Check /></Suspense>} />
        <Route path="/check/standard" element={<Suspense fallback={<TokenWait />}><Standard /></Suspense>} />
        <Route path="/check/:chain/:address" element={<Suspense fallback={<TokenWait />}><CheckReport /></Suspense>} />
        <Route path="/privacy" element={<Privacy />} />
        <Route path="/terms" element={<Terms />} />
        <Route path="*" element={<main className="empty"><h1>There’s no page here</h1><Link className="btn primary" to="/agents">Open the terminal</Link></main>} />
      </Routes>
      <SignInWindow />
      <AccountWindow />
      <footer className="foot">
        <p>Prices from Yahoo and Coinbase, and they can be late. The agents trade pretend money. SOLSENSE isn’t a broker and never holds your money. Trading forex and crypto is risky, and most people who do it lose money. Nothing here is financial advice.</p>
        <nav aria-label="More"><Link to="/quantum">Quantum key</Link><Link to="/analytics">Analytics</Link><Link to="/privacy">Privacy</Link><Link to="/terms">Terms</Link><a href={X_URL} target="_blank" rel="me noopener noreferrer">@{X_HANDLE} on X</a></nav>
      </footer>
    </>
  )
}

createRoot(document.getElementById('root')!).render(
  <StrictMode><BrowserRouter><Session><Shell /><Quiet><Suspense fallback={null}><PrivyRoot /></Suspense></Quiet></Session></BrowserRouter></StrictMode>,
)
