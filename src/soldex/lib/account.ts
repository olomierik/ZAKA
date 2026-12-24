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
  /** Sign-in was asked for and hasn't opened yet. */
  asked: boolean
  /** The account window is open. */
  open: boolean
  /** When this tab last signed in. A reload starts with none. */
  signedInAt: number
}
/** What PrivyRoot can do once it's up. */
export type Actions = { login: () => void; logout: () => Promise<void>; exportKey: (address: string) => Promise<void>; connectWallet: () => void; linkWallet: () => void }

const PICKED = 'solsense:wallet'
const SIGNED = 'solsense:signed-in'
/** This browser was signed in last time. */
export const wasSignedIn = () => { try { return localStorage.getItem(SIGNED) === '1' } catch { return false } }
const readPicked =() => { try { return localStorage.getItem(PICKED) ?? '' } catch { return '' } }

let state: State = { ready: false, failed: false, signedIn: false, email: '', wallets: [], picked: readPicked(), synced: false, asked: false, open: false, signedInAt: 0 }
let actions: Actions | null = null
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
  openIfAsked()
}
export function setActions(a: Actions | null) { actions = a; openIfAsked() }

/** Opens Privy once it's there, if someone asked for it while it was loading. */
function openIfAsked() {
  if (!state.asked) return
  if (state.failed) { setAccount({ asked: false }); return }
  if (!actions || !state.ready) return
  const { signedIn } = state
  setAccount({ asked: false })
  if (!signedIn) actions.login()
}

/** Opens Privy. If it can't be reached, the account window says so. */
export function signIn() {
  if (state.failed) { setAccount({ open: true }); return }
  if (state.signedIn) return
  setAccount({ asked: true })
  setTimeout(() => { if (state.asked) setAccount({ asked: false, open: true }) }, 15_000)
}

// Privy opens by itself once per visit, and only for someone who arrived on the landing page.
let greeted = typeof location !== 'undefined' && location.pathname !== '/'
export function greet() {
  if (greeted) return
  greeted = true
  if (!state.failed && !state.signedIn) setAccount({ asked: true })
}

export async function signOut() {
  setAccount({ open: false })
  await actions?.logout()
}

/** Exporting a key needs a sign-in from the last five minutes, so that finding the page open isn't enough. */
export const EXPORT_FRESH_MS = 5 * 60_000
export const canExport = (now = Date.now()) => state.signedInAt > 0 && now >= state.signedInAt && now - state.signedInAt <= EXPORT_FRESH_MS
export async function exportKey(address: string, opening: () => void) {
  if (!canExport()) throw new Error('For your safety, sign out and in again first. You can then export within five minutes.')
  opening()
  await actions?.exportKey(address)
}
/** Reconnects a wallet the account signed up with. */
export const reconnect = () => { setAccount({ open: false }); actions?.connectWallet() }
/** Adds another wallet to the account. */
export const addWallet = () => { setAccount({ open: false }); actions?.linkWallet() }

export function pickWallet(address: string) {
  try { localStorage.setItem(PICKED, address) } catch { /* private mode: kept until the page closes */ }
  setAccount({ picked: address })
}
/** The wallet that trades: the one picked, else the person's own, else the one Privy made. */
export const activeWallet = (wallets: Held[], picked: string): Held | null =>
  wallets.find(w => w.address === picked) ?? wallets.find(w => !w.made) ?? wallets[0] ?? null

export function useAccount() {
  const s = useSyncExternalStore(subscribe, accountState)
  const wallet = useMemo(() => (s.signedIn ? activeWallet(s.wallets, s.picked) : null), [s.signedIn, s.wallets, s.picked])
  return { ...s, wallet }
}
export const openAccount = (open: boolean) => setAccount({ open })

/** Did the person close or refuse the wallet's window? */
export const refused = (e: unknown) => (e as { code?: number })?.code === 4001 || /reject|denied|cancel|declin|exited|closed/i.test(String((e as Error)?.message ?? e))
