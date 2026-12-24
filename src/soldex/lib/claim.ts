// Claiming the SOL that SOL Finder finds. Every instruction pays the wallet itself and nobody else. Solana refuses to
// close an account that still holds coins, and each transaction is tried out first: the wallet must end up with the SOL
// promised, or it isn't asked to sign.
import type { VersionedTransaction } from '@solana/web3.js'
import type { Claim } from '../../../convex/lib/claim'
import { accounts, follow, rpc, simulate, TOKEN, TOKEN_2022 } from './chain'
import type { Signer } from './swap'

const BUDGET = 'ComputeBudget111111111111111111111111111111'
/**
 * Accounts in one transaction. About 25 would fit, but Phantom warns about transactions near the size limit, and adds
 * checks of its own to the ones it signs, so half the space is left free.
 */
export const PER_TX = 10
/** Most transactions a wallet is asked to approve together. They must all land within about a minute. */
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
 * The claims as approvals, each a list of transactions. Closing empty accounts comes first, apart from taking surpluses:
 * that instruction is newer, and a wallet that doesn't know it shouldn't hold up the rest. The first approval is a
 * single transaction, so people see a small one work before a larger batch.
 */
export function rounds(claims: Claim[]): Claim[][][] {
  const [closes, spares] = (['close', 'spare'] as const).map(how => split(claims.filter(c => c.how === how), PER_TX))
  const [first, ...more] = closes.length ? closes : spares
  if (!first) return []
  return [[first], ...split(more, PER_ROUND), ...(closes.length ? split(spares, PER_ROUND) : [])]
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
export async function prepare(claims: Claim[], owner: string, blockhash: string, run = trial): Promise<Ready | null> {
  let left = claims
  for (let tries = 0; left.length && tries < 8; tries++) {
    const tx = await build(left, owner, blockhash)
    const { err, gained } = await run(tx, owner)
    if (!err) {
      if (gained < total(left) - FEE) throw new ClaimError('Solana would return less than expected, so nothing was sent. Check the wallet again.')
      return { tx, claims: left }
    }
    // The failing instruction names its account, counted after the setup ones.
    const at = (err as { InstructionError?: [number, unknown] }).InstructionError?.[0]
    if (at === undefined || at < SETUP) throw new ClaimError(/insufficient|AccountNotFound|InvalidAccountForFee/i.test(JSON.stringify(err)) ? 'This wallet needs a little SOL first, about 0.00001, to pay the network fee.' : 'Solana turned this down, so nothing was sent. Try again in a moment.')
    left = left.filter((_, i) => i !== at - SETUP)
  }
  return null
}

export type Progress = { step: 'checking' | 'signing' | 'sending'; done: number; of: number }
export type Result = { lamports: number; signatures: string[]; /** Sent, but Solana hasn't said either way. */ unsure: string[]; failed: number }

/**
 * Claims in rounds, each approved once. Stops at the first refusal; what already arrived stays claimed.
 * `ended` is why it stopped early, if it did.
 */
export async function claim(wallet: Signer, claims: Claim[], onStep: (p: Progress) => void): Promise<Result & { ended?: unknown }> {
  const [{ Buffer }, { base58 }, { VersionedTransaction }] = await Promise.all([import('buffer'), import('../../../api/_solCore'), import('@solana/web3.js')])
  const all = rounds(claims)
  const out: Result = { lamports: 0, signatures: [], unsure: [], failed: 0 }
  try {
    for (const [i, round] of all.entries()) {
      const say = (step: Progress['step']) => onStep({ step, done: i, of: all.length })
      say('checking')
      const { value } = await rpc<{ value: { blockhash: string; lastValidBlockHeight: number } }>('getLatestBlockhash', [{ commitment: 'confirmed' }])
      const ready = (await Promise.all(round.map(batch => prepare(batch, wallet.address, value.blockhash)))).filter(r => r !== null)
      if (!ready.length) continue
      say('signing')
      const raw = ready.map(r => r.tx.serialize())
      const signed: Uint8Array[] = []
      if (wallet.signAll) signed.push(...(await wallet.signAll(raw)))
      else for (const tx of raw) signed.push(await wallet.sign(tx))
      say('sending')
      await Promise.all(signed.map(async (bytes, n) => {
        const signature = base58(VersionedTransaction.deserialize(bytes).signatures[0])
        const end = await follow(Buffer.from(bytes).toString('base64'), signature, value.lastValidBlockHeight)
        if (end === 'landed') { out.lamports += total(ready[n].claims) - FEE; out.signatures.push(signature) }
        else if (end === 'unknown') out.unsure.push(signature)
        else out.failed++
      }))
    }
  } catch (ended) { return { ...out, ended } }
  return out
}
