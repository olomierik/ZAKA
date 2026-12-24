// Convex and the watchlist. SOLSENSE works signed out; signing in (lib/account.ts) keeps the watchlist on the account.
import { ConvexProvider, ConvexReactClient, useMutation, useQuery } from 'convex/react'
import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from 'react'
import { api } from '../../../convex/_generated/api'
import { useAccount } from './account'

const CONVEX_URL = import.meta.env.VITE_CONVEX_URL as string | undefined
// No "Leave site?" warning: open pages ask for a refresh every few seconds, and one in flight would set it off.
export const client = CONVEX_URL ? new ConvexReactClient(CONVEX_URL, { unsavedChangesWarning: false }) : null

type Watch = { mints: string[]; has: (mint: string) => boolean; toggle: (mint: string) => void; synced: boolean }
const WatchContext = createContext<Watch>({ mints: [], has: () => false, toggle: () => {}, synced: false })
export const useWatchlist = () => useContext(WatchContext)

const STORE = 'soldex:watchlist'
function readLocal(): string[] {
  try {
    const v: unknown = JSON.parse(localStorage.getItem(STORE) ?? '[]')
    return Array.isArray(v) ? v.filter((m): m is string => typeof m === 'string') : []
  } catch {
    return []
  }
}
function writeLocal(mints: string[]) {
  try { localStorage.setItem(STORE, JSON.stringify(mints)) } catch { /* private mode: kept until the page closes */ }
}

/** The account's watchlist once Convex has accepted the sign-in; until then, this browser's. */
function WatchProvider({ children }: { children: ReactNode }) {
  const { synced: signedIn } = useAccount()
  const [local, setLocal] = useState(readLocal)
  const saved = useQuery(api.watchlist.list, signedIn ? {} : 'skip')
  const importLocal = useMutation(api.watchlist.importLocal)
  const set = useMutation(api.watchlist.set).withOptimisticUpdate((store, { mint, on }) => {
    const now = store.getQuery(api.watchlist.list, {})
    if (now) store.setQuery(api.watchlist.list, {}, on ? [mint, ...now.filter(m => m !== mint)] : now.filter(m => m !== mint))
  })

  useEffect(() => {
    if (!signedIn || !local.length) return
    let live = true
    // Cleared here only once the account has them.
    importLocal({ mints: local }).then(() => { if (live) { setLocal([]); writeLocal([]) } }, e => console.error('watchlist import failed', e))
    return () => { live = false }
  }, [signedIn, local, importLocal])

  const mints = useMemo(() => (signedIn ? saved ?? local : local), [signedIn, saved, local])
  const toggle = useCallback((mint: string) => {
    const on = !mints.includes(mint)
    if (signedIn) {
      set({ mint, on }).catch(e => console.error('watchlist change failed', e))
      return
    }
    const next = on ? [mint, ...mints] : mints.filter(m => m !== mint)
    setLocal(next)
    writeLocal(next)
  }, [mints, signedIn, set])
  const value = useMemo<Watch>(() => ({ mints, toggle, has: m => mints.includes(m), synced: signedIn }), [mints, toggle, signedIn])
  return <WatchContext.Provider value={value}>{children}</WatchContext.Provider>
}

export function Session({ children }: { children: ReactNode }) {
  if (!client) {
    return (
      <main className="setup">
        <h1>SOLSENSE isn’t connected yet</h1>
        <p>Set <code>VITE_CONVEX_URL</code> to the Convex deployment’s address and start the site again. The steps are in <code>docs/SOLDEX.md</code>.</p>
      </main>
    )
  }
  return <ConvexProvider client={client}><WatchProvider>{children}</WatchProvider></ConvexProvider>
}
