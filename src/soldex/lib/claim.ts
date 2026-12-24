// Claiming the SOL that SOL Finder finds. Every instruction pays the wallet itself and nobody else. Solana refuses to
// close an account that still holds coins, and each transaction is tried out first: the wallet must end up with the SOL
// promised, or it isn't asked to sign.
import type { VersionedTransaction } from '@solana/web3.js'
import type { Claim, Found } from '../../../convex/lib/claim'
import { accounts, follow, rpc, simulate, TOKEN, TOKEN_2022 } from './chain'
import type { Signer } from './swap'

const BUDGET = 'ComputeBudget111111111111111111111111111111'
/**
 * Accounts in one transaction. Phantom adds a check of its own for every account a transaction touches, and calls it
 * unsafe when they don't fit in the 1,232 bytes. Measured on 2026-12-24: 10 closed accounts take 618 bytes, and 880 once
 * Phantom has added its checks. 14 come to about 1,150. Its checks on a surplus haven't been seen yet, so those stay at 10.
 */
export const PER_TX = { close: 14, spare: 10 }
/** Transactions signed together by a wallet that signs without asking. They must all land within about a minute. */
const PER_ROUND = 5
/** Instructions before the first claim: they set the fee and the limits. */
const SETUP = 3
const UNITS = 200_000
const UNIT_PRICE = 20_000
/** Account data a transaction may load. Phantom asks for this to be stated. Measured: 0.11 MB with the older token program, 1.38 MB with the newer. */
const loads = (claims: Claim[]) => (claims.some(c => c.token2022) ? 2_500_000 : 400_000)
/** Network fees for one transaction, in lamports. */
export const FEE = 5_000 + Math.ceil((UNITS * UNIT_PRICE) / 1e6)

export class ClaimError extends Error {}

export const total = (claims: Claim[]) => claims.reduce((s, c) => s + c.lamports, 0)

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
export function rounds(claims: Claim[], together = false): Claim[][][] {
  return (['close', 'spare'] as const).flatMap(how => split(split(claims.filter(c => c.how === how), PER_TX[how]), together ? PER_ROUND : 1))
}
/** What's left to claim without these accounts. Solana's nodes can go on listing a claimed account for some seconds. */
export function without(f: Found, gone: Set<string>): Found {
  const out = f.claims.filter(c => gone.has(c.account))
  const less = (how: Claim['how'], was: Found['empty']) => {
    const list = out.filter(c => c.how === how)
    return { count: was.count - list.length, lamports: was.lamports - total(list) }
  }
  return { ...f, empty: less('close', f.empty), spare: less('spare', f.spare), claims: f.claims.filter(c => !gone.has(c.account)) }
}
/** What reaches the wallet once network fees are paid. */
export const afterFees = (claims: Claim[]) => Math.max(0, total(claims) - rounds(claims).flat().length * FEE)

export async function build(claims: Claim[], owner: string, blockhash: string): Promise<VersionedTransaction> {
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
  return new VersionedTransaction(new TransactionMessage({ payerKey: me, recentBlockhash: blockhash, instructions: [budget(2, 4, UNITS), budget(3, 8, UNIT_PRICE), budget(4, 4, loads(claims)), ...list] }).compileToV0Message())
}

export type Ready = { tx: VersionedTransaction; claims: Claim[] }
export type Run = { err: unknown; gained: number }

/** Tries a transaction out on Solana: did it work, and how much more SOL would the wallet have? */
async function trial(tx: VersionedTransaction, owner: string): Promise<Run> {
  const [[before], run] = await Promise.all([accounts([owner]), simulate(tx, [owner])])
  return { err: run.err, gained: (run.accounts?.[0]?.lamports ?? 0) - (before?.lamports ?? 0) }
}

/** A transaction for these claims that works, leaving out any account Solana won't let go. Null when none is left. */
export async function prepare(claims: Claim[], owner: string, blockhash: string, run = trial, wait = 1_200): Promise<Ready | null> {
  let left = claims, short = 0
  for (let tries = 0; left.length && tries < 8; tries++) {
    const tx = await build(left, owner, blockhash)
    const { err, gained } = await run(tx, owner)
    if (!err) {
      if (gained < total(left) - FEE) {
        // An earlier claim landing between the two readings can look like a shortfall, so it's read again.
        if (++short < 3) { await new Promise(r => setTimeout(r, wait)); continue }
        throw new ClaimError('Solana would return less than expected, so nothing was sent. Check the wallet again.')
      }
      return { tx, claims: left }
    }
    // The failing instruction names its account, counted after the setup ones.
    const at = (err as { InstructionError?: [number, unknown] }).InstructionError?.[0]
    if (at === undefined || at < SETUP) throw new ClaimError(/insufficient|AccountNotFound|InvalidAccountForFee/i.test(JSON.stringify(err)) ? 'This wallet needs a little SOL first, about 0.00001, to pay the network fee.' : 'Solana turned this down, so nothing was sent. Try again in a moment.')
    left = left.filter((_, i) => i !== at - SETUP)
  }
  return null
}

export type Progress = { step: 'checking' | 'signing' | 'sending'; done: number; of: number; /** Arrived so far. */ lamports: number }
export type Result = { lamports: number; signatures: string[]; /** Sent, but Solana hasn't said either way. */ unsure: string[]; failed: number; /** Accounts not to offer again. */ gone: string[] }

/** Checks a round, asking again when a node doesn't answer. */
async function ready(round: Claim[][], owner: string) {
  for (let tries = 1; ; tries++) {
    try {
      const { value } = await rpc<{ value: { blockhash: string; lastValidBlockHeight: number } }>('getLatestBlockhash', [{ commitment: 'confirmed' }])
      return { until: value.lastValidBlockHeight, list: (await Promise.all(round.map(batch => prepare(batch, owner, value.blockhash)))).filter(r => r !== null) }
    } catch (e) {
      if (e instanceof ClaimError || tries === 3) throw e
      await new Promise(r => setTimeout(r, 1_500 * tries))
    }
  }
}

/**
 * Claims round by round. The next one is asked for while the last is still on its way to Solana, since no account is in
 * two of them. Stops at the first refusal; what was already approved still arrives. `ended` is why it stopped early.
 */
export async function claim(wallet: Signer, claims: Claim[], onStep: (p: Progress) => void): Promise<Result & { ended?: unknown }> {
  const [{ Buffer }, { base58 }, { VersionedTransaction }] = await Promise.all([import('buffer'), import('../../../api/_solCore'), import('@solana/web3.js')])
  const all = rounds(claims, !!wallet.signAll)
  const out: Result = { lamports: 0, signatures: [], unsure: [], failed: 0, gone: [] }
  const sent: Promise<void>[] = []
  let now: Omit<Progress, 'lamports'> = { step: 'checking', done: 0, of: all.length }, ended: unknown
  const say = (step: Progress['step'], done: number) => { now = { step, done, of: all.length }; onStep({ ...now, lamports: out.lamports }) }
  try {
    for (const [i, round] of all.entries()) {
      say('checking', i)
      const { list, until } = await ready(round, wallet.address)
      if (!list.length) continue
      say('signing', i)
      const raw = list.map(r => r.tx.serialize())
      const signed = wallet.signAll ? await wallet.signAll(raw) : [await wallet.sign(raw[0])]
      sent.push(...signed.map(async (bytes, n) => {
        const signature = base58(VersionedTransaction.deserialize(bytes).signatures[0])
        const end = await follow(Buffer.from(bytes).toString('base64'), signature, until)
        if (end === 'landed') { out.lamports += total(list[n].claims) - FEE; out.signatures.push(signature) }
        else if (end === 'unknown') out.unsure.push(signature)
        else { out.failed++; return }
        out.gone.push(...list[n].claims.map(c => c.account))
        onStep({ ...now, lamports: out.lamports })
      }))
    }
  } catch (e) { ended = e }
  if (sent.length) say('sending', all.length)
  await Promise.all(sent)
  return { ...out, ended }
}
