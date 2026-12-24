import { useQuery } from 'convex/react'
import { lazy, StrictMode, Suspense, useEffect } from 'react'
import { createRoot } from 'react-dom/client'
import { BrowserRouter, Link, NavLink, Route, Routes, useLocation } from 'react-router-dom'
import { api } from '../../convex/_generated/api'
import { Mark } from './components/Bits'
import { Search } from './components/Search'
import { Account, Session } from './lib/session'
import { Landing } from './pages/Landing'
import { Screener, Watchlist } from './pages/Screener'
import './soldex.css'

// The coin page brings the chart library, so it loads when it's first needed.
const Token = lazy(() => import('./pages/Token').then(m => ({ default: m.Token })))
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
        <Link to="/" className="brand" aria-label="SOLDEX home"><Mark /><span>SOLDEX</span></Link>
        <nav aria-label="Main">
          <NavLink to="/screener">Screener</NavLink>
          <NavLink to="/watchlist">Watchlist</NavLink>
          <Link to={official ? `/token/${official}` : '/#token'}>Token</Link>
        </nav>
        {pathname !== '/' && <Search />}
        <div className="account"><Account /></div>
      </header>
      <Routes>
        <Route path="/" element={<Landing />} />
        <Route path="/screener" element={<Screener />} />
        <Route path="/watchlist" element={<Watchlist />} />
        <Route path="/token/:mint" element={<Suspense fallback={<TokenWait />}><Token /></Suspense>} />
        <Route path="*" element={<main className="empty"><h1>There’s no page here</h1><Link className="btn primary" to="/screener">Open the screener</Link></main>} />
      </Routes>
      <footer className="foot">
        <p>Market data from DexScreener and GeckoTerminal. New coins often lose most of their value, and some are scams. Nothing here is financial advice.</p>
      </footer>
    </>
  )
}

createRoot(document.getElementById('root')!).render(
  <StrictMode><BrowserRouter><Session><Shell /></Session></BrowserRouter></StrictMode>,
)
