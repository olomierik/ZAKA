// Who is signed in, and which Solana wallet signs their trades. Privy does both: people sign in with an email (Privy
// makes them a wallet) or with a wallet they already have. This file is the small part every page carries. Privy's own
// code (~1 MB) is in PrivyRoot.tsx and loads beside the page, so prices never wait for it.
import { useMemo, useSyncExternalStore } from 'react'
import type { Signer } from './swap'

/** SOLSENSE's app at Privy. Public: it ships in the page, and the backend checks sign-ins against it (convex/auth.config.ts). */
export const PRIVY_APP_ID = 'cmy1c5s7k011v0hjyoz2px0nf'

export type Held = Signer & {
  name: string
  icon: string
  /** Privy made it for this account, rather than the person bringing their own. */
  made: boolean
  /** The wallet agents trade from. It's never picked for anything else unless the person picks it. */
  trading?: boolean
}
type State = {
  /** Privy has answered whether someone is signed in. */
  ready: boolean
  /** Privy's code didn't load. */
  failed: boolean
  signedIn: boolean
  /** The account's email, if it has one. */
  email: string
  wallets: Held[]
  /** The address picked when the account has several wallets. */
  picked: string
  /** Convex has accepted the sign-in, so the watchlist is the account's. */
  synced: boolean
  /** SOLSENSE's own sign-in window, which shows at once: closed, open, or waiting for Privy to take over. */
  signing: '' | 'open' | 'waiting'
  /** The account window is open. */
  open: boolean
  /** When this tab last signed in. A reload starts with none. */
  signedInAt: number
}
/** How someone wants to sign in. Without one, Privy asks. */
export type Way = { by: 'email'; email: string } | { by: 'wallet' }
/** What PrivyRoot can do once it's up. */
export type Actions = {
  login: (way?: Way) => void; logout: () => Promise<void>; exportKey: (address: string) => Promise<void>; connectWallet: () => void; linkWallet: () => void
  /** Makes one more wallet for this account, and answers with its address. */
  makeWallet: () => Promise<string>
  /** Lets SOLSENSE's key sign with a wallet, under that wallet's rules only. */
  allow: (address: string, signer: string, policy: string) => Promise<void>
  disallow: (address: string) => Promise<void>
}

const PICKED = 'solsense:wallet'
const SIGNED = 'solsense:signed-in'
/** This browser was signed in last time. */
export const wasSignedIn = () => { try { return localStorage.getItem(SIGNED) === '1' } catch { return false } }
const readPicked =() => { try { return localStorage.getItem(PICKED) ?? '' } catch { return '' } }

let state: State = { ready: false, failed: false, signedIn: false, email: '', wallets: [], picked: readPicked(), synced: false, signing: '', open: false, signedInAt: 0 }
let actions: Actions | null = null
let way: Way | undefined
const listeners = new Set<() => void>()
const subscribe = (f: () => void) => { listeners.add(f); return () => { listeners.delete(f) } }

export const accountState = () => state
export function setAccount(change: Partial<State>) {
  if ((Object.keys(change) as (keyof State)[]).every(k => Object.is(state[k], change[k]))) return
  state = { ...state, ...change }
  if (state.ready && 'signedIn' in change) {
    try { if (state.signedIn) localStorage.setItem(SIGNED, '1'); else localStorage.removeItem(SIGNED) } catch { /* private mode */ }
  }
  for (const f of listeners) f()
  handOver()
}
export function setActions(a: Actions | null) { actions = a; handOver() }

/** Privy takes over from SOLSENSE's window once it's up and someone has said how they want to sign in. */
function handOver() {
  if (!state.signing) return
  if (state.signedIn) { setAccount({ signing: '' }); return }
  if (state.signing !== 'waiting' || !actions || !state.ready) return
  setAccount({ signing: '' })
  actions.login(way)
}

/** Opens sign-in: Privy's window if it's loaded, else SOLSENSE's own, which hands over to it. */
export function signIn() {
  if (state.signedIn) return
  if (actions && state.ready) actions.login()
  else setAccount({ signing: 'open' })
}
/** Signs in one way: with an email, or by connecting a wallet. */
export function signInBy(chosen: Way) { way = chosen; setAccount({ signing: 'waiting' }) }
export const stopSigning = () => setAccount({ signing: '' })

// Sign-in opens by itself once per visit: for someone who arrived on the landing page and wasn't signed in last time.
let greeted = typeof location !== 'undefined' && location.pathname !== '/'
export function greet() {
  if (greeted) return
  greeted = true
  if (!wasSignedIn()) signIn()
}

export async function signOut() {
  setAccount({ open: false })
  await actions?.logout()
}

/** Resolves once `ok` is true, or after a while with whatever is true by then. */
const until = (ok: () => boolean, ms: number) => new Promise<boolean>(done => {
  if (ok()) { done(true); return }
  const end = () => { clearTimeout(timer); stop(); done(ok()) }
  const stop = subscribe(() => { if (ok()) end() })
  const timer = setTimeout(end, ms)
})
/** Proves it's still them: signs out, then straight back in with the same email. */
export async function signInAgain() {
  const { email } = state
  await signOut()
  // Privy says it has signed out a moment before the page hears of it.
  if (!(await until(() => state.ready && !state.signedIn, 8_000))) throw new Error('Signing out took too long. Try again.')
  signInBy(email ? { by: 'email', email } : { by: 'wallet' })
}

/** Exporting a key needs a sign-in from the last five minutes, so that finding the page open isn't enough. */
export const EXPORT_FRESH_MS = 5 * 60_000
export const canExport = (now = Date.now()) => state.signedInAt > 0 && now >= state.signedInAt && now - state.signedInAt <= EXPORT_FRESH_MS
/** Opens Privy's own window with the key. It's drawn by Privy's site, so nothing in SOLSENSE can read it. */
export async function exportKey(address: string) {
  if (!canExport()) throw new Error('Confirm it’s you first.')
  if (!actions) throw new Error('Your wallet is still loading. Try again in a moment.')
  await actions.exportKey(address)
}
const ready = () => { if (!actions) throw new Error('Your wallet is still loading. Try again in a moment.'); return actions }
export const makeWallet = () => ready().makeWallet()
export const allowTrading = (address: string, signer: string, policy: string) => ready().allow(address, signer, policy)
export const stopTrading = (address: string) => ready().disallow(address)
/** Reconnects a wallet the account signed up with. */
export const reconnect = () => { setAccount({ open: false }); actions?.connectWallet() }
/** Adds another wallet to the account. */
export const addWallet = () => { setAccount({ open: false }); actions?.linkWallet() }

export function pickWallet(address: string) {
  try { localStorage.setItem(PICKED, address) } catch { /* private mode: kept until the page closes */ }
  setAccount({ picked: address })
}
/** The wallet in use: the one picked, else the person's own, else the one Privy made. Never the agents' by itself. */
export const activeWallet = (wallets: Held[], picked: string): Held | null =>
  wallets.find(w => w.address === picked) ?? wallets.find(w => !w.made) ?? wallets.find(w => !w.trading) ?? null

export function useAccount() {
  const s = useSyncExternalStore(subscribe, accountState)
  const wallet = useMemo(() => (s.signedIn ? activeWallet(s.wallets, s.picked) : null), [s.signedIn, s.wallets, s.picked])
  // Someone signed in last time is probably still signed in: Privy just hasn't said so yet.
  return { ...s, wallet, restoring: !s.ready && !s.failed && !s.signing && wasSignedIn() }
}
export const openAccount = (open: boolean) => setAccount({ open })

/** Did the person close or refuse the wallet's window? */
export const refused = (e: unknown) => (e as { code?: number })?.code === 4001 || /reject|denied|cancel|declin|exited|closed/i.test(String((e as Error)?.message ?? e))
