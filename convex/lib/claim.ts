// SOL Finder's sums, with no Convex or network in them, so scripts/test-soldex-claim.ts can test them directly.
//
// Solana keeps a deposit in every coin account a wallet opens. An empty account gives all of it back when it's closed.
// Solana has also been cutting the deposit since September 2026 (SIMD-0437), so an account opened before a cut holds
// more than it needs, and the surplus can be taken out while the coins stay where they are.
import { base58, fromBase64, PROGRAMS, WSOL } from '../../api/_solCore'

export type Claim = {
  account: string
  mint: string
  token2022: boolean
  /** `close` empties and removes the account; `spare` takes the surplus and leaves the account and its coins. */
  how: 'close' | 'spare'
  lamports: number
}
export type Found = {
  /** Every coin account the wallet has. */
  accounts: number
  empty: { count: number; lamports: number }
  spare: { count: number; lamports: number }
  /** What to claim, largest first. A wallet with more than MOST claims the rest on its next check. */
  claims: Claim[]
}
/** Claims returned at once, so an answer fits in Convex's cache. */
export const MOST = 1_000
/** Where SOLSENSE's share of each claim goes. */
export const FEE_WALLET = '9ZL4E7WLXx1c4Qxqmtd9E7VEhGVa13DoUu3Gw6CXrnrA'
/** The fee on what's claimed, in %. All SOLSENSE's, unless the claim came through a share link. */
export const FEE_PERCENT = 5
/** The part of a claim, in %, that goes to whoever shared the link it came through. It comes out of the fee: the claimer pays no more. */
export const SHARER_PERCENT = 2.5
/** What it was until 25 December 2026. A page opened before the change still charges it, and its claims still count. */
export const OLD_FEE_PERCENT = 20
/** A surplus under this isn't worth its place in a transaction. */
const LEAST = 10_000

/** The deposit an account of this size needs, from what an account with no data needs. Solana counts 128 bytes extra. */
export const needed = (space: number, emptyDeposit: number) => Math.ceil(((space + 128) * emptyDeposit) / 128)

/** Token-2022 extensions on an account that stop it being closed: fees held back in it, or a private balance. */
function stuck(b: Uint8Array): boolean {
  const v = new DataView(b.buffer, b.byteOffset, b.byteLength)
  for (let at = 166; at + 4 <= b.length;) {
    const type = v.getUint16(at, true), size = v.getUint16(at + 2, true)
    if (!type || at + 4 + size > b.length) break
    if (type === 2 && v.getBigUint64(at + 4, true) > 0n) return true
    if (type === 5) return true
    at += 4 + size
  }
  return false
}

export type RawAccount = { pubkey: string; account: { lamports: number; data: [string, string] | string[]; owner: string } }

/** What one coin account can give back, or null. */
export function claimOf(raw: RawAccount, owner: string, emptyDeposit: number): Claim | null {
  const b = fromBase64(raw.account.data[0])
  if (b.length < 165 || base58(b.subarray(32, 64)) !== owner) return null
  const v = new DataView(b.buffer, b.byteOffset, b.byteLength)
  const mint = base58(b.subarray(0, 32)), token2022 = raw.account.owner === PROGRAMS.token2022
  const amount = v.getBigUint64(64, true), frozen = b[108] === 2
  const closer = v.getUint32(129, true) ? base58(b.subarray(133, 165)) : owner
  const { lamports } = raw.account
  const claim = { account: raw.pubkey, mint, token2022 }
  if (amount === 0n && !frozen && closer === owner && !(token2022 && stuck(b))) return { ...claim, how: 'close', lamports }
  // Wrapped SOL's lamports are the coins themselves.
  if (mint === WSOL) return null
  const spare = lamports - needed(b.length, emptyDeposit)
  return spare >= LEAST ? { ...claim, how: 'spare', lamports: spare } : null
}

export function find(raws: RawAccount[], owner: string, emptyDeposit: number): Found {
  const claims = raws.flatMap(r => claimOf(r, owner, emptyDeposit) ?? []).sort((a, b) => b.lamports - a.lamports)
  const sum = (how: Claim['how']) => {
    const list = claims.filter(c => c.how === how)
    return { count: list.length, lamports: list.reduce((s, c) => s + c.lamports, 0) }
  }
  return { accounts: raws.length, empty: sum('close'), spare: sum('spare'), claims: claims.slice(0, MOST) }
}
