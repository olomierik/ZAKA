import { useQuery } from 'convex/react'
import { lazy, StrictMode, Suspense, useEffect } from 'react'
import { createRoot } from 'react-dom/client'
import { BrowserRouter, Link, NavLink, Route, Routes, useLocation } from 'react-router-dom'
import { api } from '../../convex/_generated/api'
import { Mark } from './components/Bits'
import { Search } from './components/Search'
import { WalletButton, WalletWindow } from './components/Wallet'
import { Account, Session } from './lib/session'
import { WalletProvider } from './lib/wallet'
import { Launchpads } from './pages/Launchpads'
import { Landing } from './pages/Landing'
import { Privacy, Terms } from './pages/Legal'
import { Screener, Watchlist } from './pages/Screener'
import './soldex.css'

// The coin page brings the chart library, so it loads when it's first needed.
const Token = lazy(() => import('./pages/Token').then(m => ({ default: m.Token })))
const Portfolio = lazy(() => import('./pages/Portfolio').then(m => ({ default: m.Portfolio })))
const TokenWait = () => <main className="coin coin-wait" role="status" aria-label="Loading coin"><span /><span /></main>

function Shell() {
  const { pathname, hash } = useLocation()
  const official = useQuery(api.settings.officialToken, {})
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
          <NavLink to="/screener">Screener</NavLink>
          <NavLink to="/launchpads">Launchpads</NavLink>
          <NavLink to="/portfolio">Portfolio</NavLink>
          <NavLink to="/watchlist">Watchlist</NavLink>
          {official && <Link className="nav-token" to={`/token/${official}`}>Token</Link>}
        </nav>
        {pathname !== '/' && <Search />}
        <div className="account"><WalletButton /><Account /></div>
      </header>
      <Routes>
        <Route path="/" element={<Landing />} />
        <Route path="/screener" element={<Screener />} />
        <Route path="/launchpads" element={<Launchpads />} />
        <Route path="/portfolio" element={<Suspense fallback={<TokenWait />}><Portfolio /></Suspense>} />
        <Route path="/watchlist" element={<Watchlist />} />
        <Route path="/token/:mint" element={<Suspense fallback={<TokenWait />}><Token /></Suspense>} />
        <Route path="/privacy" element={<Privacy />} />
        <Route path="/terms" element={<Terms />} />
        <Route path="*" element={<main className="empty"><h1>There’s no page here</h1><Link className="btn primary" to="/screener">Open the screener</Link></main>} />
      </Routes>
      <WalletWindow />
      <footer className="foot">
        <p>Market data from DexScreener, GeckoTerminal and Jupiter. Trades run through Jupiter and are signed in your own wallet; SOLSENSE never holds your coins. New coins often lose most of their value, and some are scams. Nothing here is financial advice.</p>
        <nav aria-label="Legal"><Link to="/privacy">Privacy</Link><Link to="/terms">Terms</Link></nav>
      </footer>
    </>
  )
}

createRoot(document.getElementById('root')!).render(
  <StrictMode><BrowserRouter><Session><WalletProvider><Shell /></WalletProvider></Session></BrowserRouter></StrictMode>,
)
