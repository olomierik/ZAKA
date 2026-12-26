// Claiming the SOL that SOL Finder finds. Every account pays the wallet itself, and one transfer pays ArcSense its fee, shared with whoever's link was used. Solana refuses to
// close an account that still holds coins, and each transaction is tried out first: the wallet must end up with the SOL
// promised, or it isn't asked to sign.
import type { VersionedTransaction } from '@solana/web3.js'
import { FEE_PERCENT, FEE_WALLET, SHARER_PERCENT, type Claim, type Found } from '../../../convex/lib/claim'
import { accounts, follow, rpc, simulate, TOKEN, TOKEN_2022 } from './chain'
import type { Signer } from './swap'

const BUDGET = 'ComputeBudget111111111111111111111111111111'
/**
 * Accounts in one transaction. Phantom adds a check of its own for every account a transaction touches, and calls it
 * unsafe when they don't fit in the 1,232 bytes. Measured on 2026-12-24: 10 closed accounts take 618 bytes, and 880 once
 * Phantom has added its checks. 12 come to about 1,140 with those and ArcSense's fee. Its checks on a surplus haven't been
 * seen yet, so those stay at 10.
 */
export const PER_TX = { close: 12, spare: 10 }
/** For a wallet that refused the usual size: simpler to preview, but three times the approvals. */
export const PER_SMALL_TX = { close: 4, spare: 3 }
/** Paying a sharer adds a wallet and a transfer, so one account fewer keeps the size, and Phantom's own checks, as they were. */
export const PER_SHARED_TX = { close: 11, spare: 9 }
export { FEE_PERCENT, FEE_WALLET, SHARER_PERCENT }
/** The part of every fee ArcSense collects that goes to buying SOLSENSE ($SENSE) and burning it, in %. The owner does it by hand. */
export const BUYBACK_PERCENT = 80
const SYSTEM = '11111111111111111111111111111111'
/** Transactions signed together by a wallet that signs without asking. They must all land within about a minute. */
const PER_ROUND = 5
/** Instructions before the first claim: they set the fee and the limits. */
const SETUP = 3
const UNITS = 200_000
const UNIT_PRICE = 20_000
/**
 * Account data a transaction may load, which Phantom asks to have stated. Kept far above what a claim needs (1.4 MB):
 * wallets add checks of their own, and those load a program too. A limit of 0.4 MB made real claims fail on 2026-12-24.
 */
export const LOADS = 10_000_000
/** Network fees for one transaction, in lamports. */
export const FEE = 5_000 + Math.ceil((UNITS * UNIT_PRICE) / 1e6)

/** How pressing Claim ended, for our own count of what stops people (convex/stats.ts). */
export type End = 'claimed' | 'refused' | 'no-sol' | 'nothing' | 'checks' | 'wallet' | 'failed' | 'unsure'
export class ClaimError extends Error {
  constructor(message: string, readonly why: End = 'checks') { super(message) }
}
/** What to tell a wallet with no SOL. Solana won't deliver less than 0.00033 to an empty one (2026-12-25), so a smaller amount would only bounce. */
export const NO_SOL = 'This wallet has no SOL to pay the network fee. Send it 0.001 SOL from another wallet or an exchange, then claim again. You keep what isn’t used.'

export const total = (claims: Claim[]) => claims.reduce((s, c) => s + c.lamports, 0)
/** The fee on one transaction. ArcSense's own wallet doesn't pay itself. */
export const share = (claims: Claim[], owner: string) => (owner === FEE_WALLET ? 0 : Math.floor((total(claims) * FEE_PERCENT) / 100))
/** The sharer's part of that fee. Nobody is paid for using their own link. */
export const sharerCut = (claims: Claim[], owner: string, sharer?: string) =>
  (!sharer || sharer === owner || sharer === FEE_WALLET ? 0 : Math.floor((share(claims, owner) * SHARER_PERCENT) / FEE_PERCENT))
/** What one transaction leaves in the wallet. */
export const net = (claims: Claim[], owner: string) => total(claims) - share(claims, owner) - FEE

export function split<T>(list: T[], size: number): T[][] {
  const out: T[][] = []
  for (let i = 0; i < list.length; i += size) out.push(list.slice(i, i + size))
  return out
}

/**
 * The claims as rounds of signing, each a list of transactions. A wallet that asks its owner gets one transaction at a
 * time: Phantom let single ones through and blocked five together. Closing empty accounts comes first, apart from taking
 * surpluses: that instruction is newer, and a wallet that doesn't know it shouldn't hold up the rest.
 */
export function rounds(claims: Claim[], together = false, small = false, shared = false): Claim[][][] {
  const size = small ? PER_SMALL_TX : shared ? PER_SHARED_TX : PER_TX
  return (['close', 'spare'] as const).flatMap(how => split(split(claims.filter(c => c.how === how), size[how]).filter(t => net(t, '') > 0), together ? PER_ROUND : 1))
}
const STORE = 'solsense:claimed'
/**
 * Accounts already signed for in this tab, reloads included. Solana's nodes can go on listing a claimed account for some
 * seconds, and a second request for it can only fail, which a wallet shows as a risky, blocked transaction.
 */
export const spent = new Set<string>((() => { try { return JSON.parse(sessionStorage.getItem(STORE) ?? '[]') as string[] } catch { return [] } })())
const keep = () => { try { sessionStorage.setItem(STORE, JSON.stringify([...spent].slice(-2_000))) } catch { /* private browsing: this page still remembers */ } }

/** What's left to claim without these accounts. */
export function without(f: Found, gone = spent): Found {
  const out = f.claims.filter(c => gone.has(c.account))
  const less = (how: Claim['how'], was: Found['empty']) => {
    const list = out.filter(c => c.how === how)
    return { count: was.count - list.length, lamports: was.lamports - total(list) }
  }
  return { ...f, empty: less('close', f.empty), spare: less('spare', f.spare), claims: f.claims.filter(c => !gone.has(c.account)) }
}
/** What reaches the wallet, and the fee, over the whole claim. */
export const outcome = (claims: Claim[], owner: string, small = false, shared = false) => rounds(claims, false, small, shared).flat().reduce((s, t) => ({ gets: s.gets + net(t, owner), fee: s.fee + share(t, owner) }), { gets: 0, fee: 0 })

const able = new Set<string>()
/**
 * Whether a sharer's wallet can be paid. Solana refuses to put a small amount in a wallet that holds nothing, which would
 * fail the whole claim, and an address that isn't a wallet (a coin, say) could never spend it.
 */
export async function canReceive(address: string): Promise<boolean> {
  if (able.has(address)) return true
  const [a] = await accounts([address])
  const yes = !!a && a.lamports > 0 && a.owner === SYSTEM && !a.data[0]
  if (yes) able.add(address)
  return yes
}

export async function build(claims: Claim[], owner: string, blockhash: string, sharer?: string): Promise<VersionedTransaction> {
  const { PublicKey, TransactionInstruction, TransactionMessage, VersionedTransaction } = await import('@solana/web3.js')
  const { Buffer } = await import('buffer')
  const me = new PublicKey(owner)
  const budget = (kind: number, bytes: number, value: number) => {
    const data = Buffer.alloc(1 + bytes)
    data[0] = kind
    data.writeUInt32LE(value, 1)
    return new TransactionInstruction({ programId: new PublicKey(BUDGET), keys: [], data })
  }
  const list = claims.map(c => new TransactionInstruction({
    programId: new PublicKey(c.token2022 ? TOKEN_2022 : TOKEN),
    // CloseAccount (9) and WithdrawExcessLamports (38): from the account, to the wallet, signed by the wallet.
    data: Buffer.from([c.how === 'close' ? 9 : 38]),
    keys: [{ pubkey: new PublicKey(c.account), isSigner: false, isWritable: true }, { pubkey: me, isSigner: false, isWritable: true }, { pubkey: me, isSigner: true, isWritable: false }],
  }))
  const theirs = sharerCut(claims, owner, sharer)
  // The system program's transfer (2), after the accounts have paid out. ArcSense's comes last.
  for (const [to, lamports] of [[sharer ?? '', theirs], [FEE_WALLET, share(claims, owner) - theirs]] as const) {
    if (lamports <= 0) continue
    const data = Buffer.alloc(12)
    data.writeUInt32LE(2, 0)
    data.writeBigUInt64LE(BigInt(lamports), 4)
    list.push(new TransactionInstruction({ programId: new PublicKey(SYSTEM), data, keys: [{ pubkey: me, isSigner: true, isWritable: true }, { pubkey: new PublicKey(to), isSigner: false, isWritable: true }] }))
  }
  return new VersionedTransaction(new TransactionMessage({ payerKey: me, recentBlockhash: blockhash, instructions: [budget(2, 4, UNITS), budget(3, 8, UNIT_PRICE), budget(4, 4, LOADS), ...list] }).compileToV0Message())
}

export type Ready = { tx: VersionedTransaction; claims: Claim[] }
export type Run = { err: unknown; gained: number }

/** Tries a transaction out on Solana: did it work, and how much more SOL would the wallet have? */
async function trial(tx: VersionedTransaction, owner: string): Promise<Run> {
  const [[before], run] = await Promise.all([accounts([owner]), simulate(tx, [owner])])
  return { err: run.err, gained: (run.accounts?.[0]?.lamports ?? 0) - (before?.lamports ?? 0) }
}

/** A transaction for these claims that works, leaving out any account Solana won't let go. Null when none is left. */
export async function prepare(claims: Claim[], owner: string, blockhash: string, run = trial, wait = 1_200, sharer?: string): Promise<Ready | null> {
  let left = claims, short = 0
  for (let tries = 0; left.length && tries < 8; tries++) {
    const tx = await build(left, owner, blockhash, sharer)
    const { err, gained } = await run(tx, owner)
    if (!err) {
      if (gained < net(left, owner)) {
        // An earlier claim landing between the two readings can look like a shortfall, so it's read again.
        if (++short < 3) { await new Promise(r => setTimeout(r, wait)); continue }
        throw new ClaimError('Solana would return less than expected, so nothing was sent. Check the wallet again.')
      }
      return { tx, claims: left }
    }
    // The failing instruction names its account, counted after the setup ones.
    const at = (err as { InstructionError?: [number, unknown] }).InstructionError?.[0]
    if (at === undefined || at < SETUP || at >= SETUP + left.length) throw /insufficient|AccountNotFound|InvalidAccountForFee/i.test(JSON.stringify(err)) ? new ClaimError(NO_SOL, 'no-sol') : new ClaimError('Solana turned this down, so nothing was sent. Try again in a moment.')
    left = left.filter((_, i) => i !== at - SETUP)
  }
  return null
}

export type Progress = { step: 'checking' | 'signing' | 'sending'; done: number; of: number; /** Arrived so far. */ lamports: number }
export type Result = { lamports: number; /** The whole fee. */ fee: number; /** The sharer's part of it. */ shared: number; signatures: string[]; /** Sent, but Solana hasn't said either way. */ unsure: string[]; failed: number; /** Accounts not to offer again. */ gone: string[] }

/** Checks a round, asking again when a node doesn't answer. */
async function ready(round: Claim[][], owner: string, sharer?: string) {
  for (let tries = 1; ; tries++) {
    try {
      const { value } = await rpc<{ value: { blockhash: string; lastValidBlockHeight: number } }>('getLatestBlockhash', [{ commitment: 'confirmed' }])
      return { until: value.lastValidBlockHeight, list: (await Promise.all(round.map(batch => prepare(batch, owner, value.blockhash, undefined, undefined, sharer)))).filter(r => r !== null) }
    } catch (e) {
      if (e instanceof ClaimError || tries === 3) throw e
      await new Promise(r => setTimeout(r, 1_500 * tries))
    }
  }
}

/**
 * Claims round by round, one claim at a time. Two running together (a double tap was enough) ask for everything twice,
 * and the second of each pair has nothing left to claim: Phantom blocked those as risky on 2026-12-24.
 */
let running = false
export async function claim(wallet: Signer, claims: Claim[], onStep: (p: Progress) => void, small = false, sharer?: string): Promise<Result & { ended?: unknown }> {
  const busy = () => ({ lamports: 0, fee: 0, shared: 0, signatures: [], unsure: [], failed: 0, gone: [], ended: new ClaimError('A claim is already running. Finish that one first.') })
  if (running) return busy()
  running = true
  try {
    const locks = typeof navigator === 'undefined' ? undefined : navigator.locks
    if (!locks) return await claimAll(wallet, claims, onStep, small, sharer)
    // Other tabs of this browser too.
    return await locks.request(`claim:${wallet.address}`, { ifAvailable: true }, async lock => (lock ? await claimAll(wallet, claims, onStep, small, sharer) : busy()))
  } finally { running = false }
}

/**
 * Each request waits for the last one to arrive, so a wallet always previews it against where things stand. Stops at the
 * first refusal or failure; `ended` is why it stopped early.
 */
async function claimAll(wallet: Signer, claims: Claim[], onStep: (p: Progress) => void, small = false, from?: string): Promise<Result & { ended?: unknown }> {
  const [{ Buffer }, { base58 }, { VersionedTransaction }] = await Promise.all([import('buffer'), import('../../../api/_solCore'), import('@solana/web3.js')])
  // A sharer who can't be paid doesn't hold up the claim: the whole fee is ArcSense's then. The same if Solana won't say.
  const sharer = from && sharerCut(claims, wallet.address, from) > 0 && (await canReceive(from).catch(() => canReceive(from)).catch(() => false)) ? from : undefined
  const all = rounds(claims.filter(c => !spent.has(c.account)), !!wallet.signAll, small, !!sharer)
  const out: Result = { lamports: 0, fee: 0, shared: 0, signatures: [], unsure: [], failed: 0, gone: [] }
  let now: Omit<Progress, 'lamports'> = { step: 'checking', done: 0, of: all.length }, ended: unknown, asked = 0
  const say = (step: Progress['step'], done: number) => { now = { step, done, of: all.length }; onStep({ ...now, lamports: out.lamports }) }
  try {
    for (const [i, round] of all.entries()) {
      say('checking', i)
      const { list, until } = await ready(round, wallet.address, sharer)
      if (!list.length) continue
      say('signing', i)
      asked++
      const raw = list.map(r => r.tx.serialize())
      const signed = wallet.signAll ? await wallet.signAll(raw) : [await wallet.sign(raw[0])]
      for (const c of list.flatMap(r => r.claims)) spent.add(c.account)
      keep()
      say('sending', i)
      await Promise.all(signed.map(async (bytes, n) => {
        const signature = base58(VersionedTransaction.deserialize(bytes).signatures[0])
        const end = await follow(Buffer.from(bytes).toString('base64'), signature, until)
        if (end === 'landed') { out.lamports += net(list[n].claims, wallet.address); out.fee += share(list[n].claims, wallet.address); out.shared += sharerCut(list[n].claims, wallet.address, sharer); out.signatures.push(signature) }
        else if (end === 'unknown') out.unsure.push(signature)
        else { out.failed++; for (const c of list[n].claims) spent.delete(c.account); keep(); return }
        out.gone.push(...list[n].claims.map(c => c.account))
        onStep({ ...now, lamports: out.lamports })
      }))
      if (out.failed || out.unsure.length) break
    }
    // Every account was left out by the checks: say so, or the button would seem to do nothing.
    if (!asked) throw new ClaimError('Solana won’t release these accounts right now, so nothing was sent. Check the wallet again in a minute.', 'nothing')
  } catch (e) { ended = e }
  return { ...out, ended }
}

/** Why a claim ended, in one word. What arrived counts first: someone who stops halfway has still claimed. */
export function endOf(r: Result & { ended?: unknown }, refused: (e: unknown) => boolean): End {
  if (r.lamports > 0) return 'claimed'
  if (r.unsure.length) return 'unsure'
  if (r.failed) return 'failed'
  return r.ended instanceof ClaimError ? r.ended.why : refused(r.ended) ? 'refused' : 'wallet'
}
