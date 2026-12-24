// The visitor's own Solana wallet, through Wallet Standard: any wallet that follows it (Phantom, Solflare, Backpack and
// others) shows up by itself. SOLSENSE sees the address and asks for signatures; the keys never leave the wallet.
import { getWallets } from '@wallet-standard/app'
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import type { Signer } from './swap'

type Found = ReturnType<ReturnType<typeof getWallets>['get']>[number]
type Account = Found['accounts'][number]
type Features = {
  'standard:connect'?: { connect(input?: { silent?: boolean }): Promise<{ accounts: readonly Account[] }> }
  'standard:disconnect'?: { disconnect(): Promise<void> }
  'standard:events'?: { on(event: 'change', listener: (change: { accounts?: readonly Account[] }) => void): () => void }
  'solana:signTransaction'?: { signTransaction(input: { account: Account; transaction: Uint8Array; chain: 'solana:mainnet' }): Promise<readonly { signedTransaction: Uint8Array }[]> }
}
const can = (w: Found) => w.features as unknown as Features
const usable = (w: Found) => w.chains.some(c => c.startsWith('solana:')) && !!can(w)['standard:connect'] && !!can(w)['solana:signTransaction']
const onSolana = (list: readonly Account[]) => list.find(a => a.chains.some(c => c.startsWith('solana:')))

type WalletState = {
  wallets: { name: string; icon: string }[]
  signer: Signer | null
  name: string
  icon: string
  connect: (name: string) => Promise<void>
  disconnect: () => void
  /** Whether the "choose a wallet" window is open, from anywhere. */
  choosing: boolean
  choose: (open: boolean) => void
}
const Context = createContext<WalletState>({ wallets: [], signer: null, name: '', icon: '', connect: async () => {}, disconnect: () => {}, choosing: false, choose: () => {} })
export const useWallet = () => useContext(Context)

const LAST = 'soldex:wallet'
const remember = (name: string | null) => { try { if (name) localStorage.setItem(LAST, name); else localStorage.removeItem(LAST) } catch { /* private mode */ } }
const last = () => { try { return localStorage.getItem(LAST) } catch { return null } }

export function WalletProvider({ children }: { children: ReactNode }) {
  const [found, setFound] = useState<Found[]>([])
  const [on, setOn] = useState<{ wallet: Found; account: Account } | null>(null)
  const [choosing, choose] = useState(false)
  const tried = useRef(false)

  useEffect(() => {
    const api = getWallets()
    const read = () => setFound([...new Map(api.get().filter(usable).map(w => [w.name, w])).values()])
    read()
    const offs = [api.on('register', read), api.on('unregister', read)]
    return () => offs.forEach(off => off())
  }, [])

  const open = useCallback(async (name: string, silent: boolean) => {
    const wallet = found.find(w => w.name === name)
    if (!wallet) throw new Error(`${name} isn’t in this browser`)
    const { accounts } = await can(wallet)['standard:connect']!.connect(silent ? { silent: true } : undefined)
    const account = onSolana(accounts.length ? accounts : wallet.accounts)
    if (!account) throw new Error(`${name} didn’t share a Solana address`)
    setOn({ wallet, account })
    remember(name)
  }, [found])

  // The wallet used last time, if it still trusts this site. It never opens a window by itself.
  useEffect(() => {
    const name = last()
    if (tried.current || !name || !found.some(w => w.name === name)) return
    tried.current = true
    open(name, true).catch(() => {})
  }, [found, open])

  // Switching account in the wallet switches it here; removing access disconnects.
  useEffect(() => {
    if (!on) return
    return can(on.wallet)['standard:events']?.on('change', ({ accounts }) => {
      if (!accounts) return
      const account = onSolana(accounts)
      setOn(account ? { wallet: on.wallet, account } : null)
    })
  }, [on])

  const disconnect = useCallback(() => {
    if (on) can(on.wallet)['standard:disconnect']?.disconnect().catch(() => {})
    remember(null)
    setOn(null)
  }, [on])

  const signer = useMemo<Signer | null>(() => on && {
    address: on.account.address,
    sign: async tx => {
      const [out] = await can(on.wallet)['solana:signTransaction']!.signTransaction({ account: on.account, transaction: tx, chain: 'solana:mainnet' })
      return out.signedTransaction
    },
  }, [on])

  const value = useMemo<WalletState>(() => ({
    wallets: found.map(w => ({ name: w.name, icon: w.icon })), signer, name: on?.wallet.name ?? '', icon: on?.wallet.icon ?? '',
    connect: name => open(name, false), disconnect, choosing, choose,
  }), [found, signer, on, open, disconnect, choosing])
  return <Context.Provider value={value}>{children}</Context.Provider>
}

/** Opens this page inside Phantom's own browser, where a phone has its wallet. */
export const phantomLink = () => `https://phantom.app/ul/browse/${encodeURIComponent(location.href)}?ref=${encodeURIComponent(location.origin)}`
export const onPhone = () => /Android|iPhone|iPad|iPod/i.test(navigator.userAgent)

/** Did the wallet itself break? Phantom answers every request with this code, on any site, when its extension is in a bad state. */
export const broken = (e: unknown) => (e as { code?: number })?.code === -32603

/** Did the person close or refuse the wallet's window? */
export const refused = (e: unknown) => (e as { code?: number })?.code === 4001 || /reject|denied|cancel|declin/i.test(String((e as Error)?.message ?? e))
