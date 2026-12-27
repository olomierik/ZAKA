import { Component, lazy, StrictMode, Suspense, useEffect, type ReactNode } from 'react'
import { createRoot } from 'react-dom/client'
import { BrowserRouter, Link, Navigate, NavLink, Route, Routes, useLocation } from 'react-router-dom'
import { X_HANDLE, X_URL } from './lib/social'
import { explorerToken } from '../core/tokenConfig'
import { AgentTabs, DeskBar, inAgents } from './components/AgentTabs'
import { Mark } from './components/Bits'
import { Search } from './components/Search'
import { AccountButton, AccountWindow, SignInWindow } from './components/Wallet'
import { useOfficial } from './lib/official'
import { setAccount } from './lib/account'
import { firstData } from './lib/hooks'
import { Session } from './lib/session'
import { useVisit } from './lib/visit'
import { inWallet, WalletTabs } from './components/WalletTabs'
import { Launchpads } from './pages/Launchpads'
import { Landing } from './pages/Landing'
import { Privacy, Terms } from './pages/Legal'
import { HoodScreener, Screener, Watchlist } from './pages/Screener'
import './soldex.css'

// The coin page brings the chart library, so it loads when it's first needed.
const Token = lazy(() => import('./pages/Token').then(m => ({ default: m.Token })))
const Portfolio = lazy(() => import('./pages/Portfolio').then(m => ({ default: m.Portfolio })))
const Finder = lazy(() => import('./pages/Finder').then(m => ({ default: m.Finder })))
const Analytics = lazy(() => import('./pages/Analytics').then(m => ({ default: m.Analytics })))
const Withdraw = lazy(() => import('./pages/Withdraw').then(m => ({ default: m.Withdraw })))
const Quantum = lazy(() => import('./pages/Quantum').then(m => ({ default: m.Quantum })))
const Receive = lazy(() => import('./pages/SenseWallet').then(m => ({ default: m.Receive })))
const Swap = lazy(() => import('./pages/SenseWallet').then(m => ({ default: m.Swap })))
const Backup = lazy(() => import('./pages/Backup').then(m => ({ default: m.Backup })))
const Bridge = lazy(() => import('./pages/Bridge').then(m => ({ default: m.Bridge })))
const Desk = lazy(() => import('./pages/Mission').then(m => ({ default: m.Mission })))
const AgentsHome = lazy(() => import('./pages/AgentsHome').then(m => ({ default: m.AgentsHome })))
const Record = lazy(() => import('./pages/Record').then(m => ({ default: m.Record })))
const Simulation = lazy(() => import('./pages/Simulation').then(m => ({ default: m.Simulation })))
const SolanaAgents = lazy(() => import('./pages/SolanaAgents').then(m => ({ default: m.SolanaAgents })))
const Check = lazy(() => import('./pages/Check').then(m => ({ default: m.Check })))
const CheckReport = lazy(() => import('./pages/Check').then(m => ({ default: m.CheckReport })))
const Standard = lazy(() => import('./pages/Check').then(m => ({ default: m.Standard })))
const Agent = lazy(() => import('./pages/Agent').then(m => ({ default: m.Agent })))
const Brokers = lazy(() => import('./pages/Brokers').then(m => ({ default: m.Brokers })))
const TokenWait = () => <main className="coin coin-wait" role="status" aria-label="Loading coin"><span /><span /></main>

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
          <NavLink to="/agents" className={inAgents(pathname) ? 'active' : ''}>Agents</NavLink>
          <NavLink to="/screener">Screener</NavLink>
          <NavLink to="/launchpads">Launchpads</NavLink>
          <NavLink to="/check"><span className="nav-wide">Coin </span>Check</NavLink>
          <NavLink to="/portfolio" className={inWallet(pathname) ? 'active' : ''}>Wallet</NavLink>
          <NavLink to="/watchlist">Watchlist</NavLink>
          <NavLink to="/claim"><span className="nav-most">SOL </span>Finder</NavLink>
          {official ? <a className="nav-token" href={explorerToken(official)} target="_blank" rel="noopener noreferrer">SENSE</a> : <Link className="nav-token" to="/#token">SENSE</Link>}
        </nav>
        {pathname !== '/' && <Search />}
        <div className="account"><AccountButton /></div>
      </header>
      {inWallet(pathname) && <WalletTabs />}
      {inAgents(pathname) && pathname !== '/agents' && <AgentTabs />}
      {pathname === '/desk' && <DeskBar />}
      <Routes>
        <Route path="/" element={<Landing />} />
        <Route path="/screener" element={<Screener />} />
        <Route path="/screener/robinhood" element={<HoodScreener />} />
        <Route path="/launchpads" element={<Launchpads />} />
        <Route path="/portfolio" element={<Suspense fallback={<TokenWait />}><Portfolio /></Suspense>} />
        <Route path="/claim" element={<Suspense fallback={<TokenWait />}><Finder /></Suspense>} />
        <Route path="/withdraw" element={<Suspense fallback={<TokenWait />}><Withdraw /></Suspense>} />
        <Route path="/wallet/receive" element={<Suspense fallback={<TokenWait />}><Receive /></Suspense>} />
        <Route path="/wallet/swap" element={<Suspense fallback={<TokenWait />}><Swap /></Suspense>} />
        <Route path="/wallet/bridge" element={<Suspense fallback={<TokenWait />}><Bridge /></Suspense>} />
        <Route path="/wallet/backup" element={<Suspense fallback={<TokenWait />}><Backup /></Suspense>} />
        <Route path="/quantum" element={<Suspense fallback={<TokenWait />}><Quantum /></Suspense>} />
        <Route path="/watchlist" element={<Watchlist />} />
        <Route path="/token/:mint" element={<Suspense fallback={<TokenWait />}><Token /></Suspense>} />
        <Route path="/analytics" element={<Suspense fallback={<TokenWait />}><Analytics /></Suspense>} />
        <Route path="/agents" element={<Suspense fallback={<TokenWait />}><AgentsHome /></Suspense>} />
        <Route path="/agents/record" element={<Suspense fallback={<TokenWait />}><Record /></Suspense>} />
        <Route path="/agents/copy" element={<Suspense fallback={<TokenWait />}><Desk /></Suspense>} />
        <Route path="/copy" element={<Suspense fallback={<TokenWait />}><Desk /></Suspense>} />
        <Route path="/simulation" element={<Suspense fallback={<TokenWait />}><Simulation /></Suspense>} />
        <Route path="/brokers" element={<Suspense fallback={<TokenWait />}><Brokers /></Suspense>} />
        <Route path="/desk" element={<Suspense fallback={<TokenWait />}><Desk /></Suspense>} />
        <Route path="/agents/crew" element={<Suspense fallback={<TokenWait />}><SolanaAgents /></Suspense>} />
        <Route path="/agents/tournament" element={<Navigate to="/agents" replace />} />
        <Route path="/agents/connect" element={<Navigate to="/agents" replace />} />
        <Route path="/agents/bots" element={<Navigate to="/agents" replace />} />
        <Route path="/agents/:id" element={<Suspense fallback={<TokenWait />}><Agent /></Suspense>} />
        <Route path="/check" element={<Suspense fallback={<TokenWait />}><Check /></Suspense>} />
        <Route path="/check/standard" element={<Suspense fallback={<TokenWait />}><Standard /></Suspense>} />
        <Route path="/check/:chain/:address" element={<Suspense fallback={<TokenWait />}><CheckReport /></Suspense>} />
        <Route path="/privacy" element={<Privacy />} />
        <Route path="/terms" element={<Terms />} />
        <Route path="*" element={<main className="empty"><h1>There’s no page here</h1><Link className="btn primary" to="/screener">Open the screener</Link></main>} />
      </Routes>
      <SignInWindow />
      <AccountWindow />
      <footer className="foot">
        <p>Market data from DexScreener, GeckoTerminal, Coinbase, Yahoo and public FX feeds. The agents trade pretend money. SOLSENSE never holds your coins. Official coin: SOLSENSE ($SENSE). New coins often lose most of their value, and some are scams. Nothing here is financial advice.</p>
        <nav aria-label="More"><Link to="/quantum">Quantum key</Link><Link to="/analytics">Analytics</Link><Link to="/privacy">Privacy</Link><Link to="/terms">Terms</Link><a href={X_URL} target="_blank" rel="me noopener noreferrer">@{X_HANDLE} on X</a></nav>
      </footer>
    </>
  )
}

createRoot(document.getElementById('root')!).render(
  <StrictMode><BrowserRouter><Session><Shell /><Quiet><Suspense fallback={null}><PrivyRoot /></Suspense></Quiet></Session></BrowserRouter></StrictMode>,
)
