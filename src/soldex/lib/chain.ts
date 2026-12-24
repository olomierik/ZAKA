// Reading Solana from the visitor's browser: balances, mints, and trying a transaction out before it's signed.
import type { VersionedTransaction } from '@solana/web3.js'
import { decodeMint, fromBase64, type MintFlags } from '../../../api/_solCore'
import { SOL_MINT } from '../../../convex/lib/market'

const RPC = 'https://solana-rpc.publicnode.com'
export const TOKEN = 'TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA'
export const TOKEN_2022 = 'TokenzQdBNbLqP5VEhdkAS6EPFLC1PHnBqCXEpPxuEb'
const ATA = 'ATokenGPvbdGVxr1b2hvZbsiqW5xWH25efTNsLJA8knL'

export type Account = { lamports: number; owner: string; data: [string, string] }

export async function rpc<T>(method: string, params: unknown[]): Promise<T> {
  const res = await fetch(RPC, {
    method: 'POST', headers: { 'content-type': 'application/json' }, signal: AbortSignal.timeout(15_000),
    body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }),
  })
  const j = (await res.json().catch(() => null)) as { result?: T; error?: { message?: string } } | null
  if (!j || j.error || j.result === undefined) throw new Error(j?.error?.message ?? `Solana’s node answered ${res.status}`)
  return j.result
}

export const accounts = async (addresses: string[]): Promise<(Account | null)[]> =>
  (await rpc<{ value: (Account | null)[] }>('getMultipleAccounts', [addresses, { encoding: 'base64', commitment: 'confirmed' }])).value

/** A token account's balance: a u64 at byte 64, under both token programs. */
export function tokenAmount(data: string | undefined): bigint {
  if (!data) return 0n
  const b = fromBase64(data)
  return b.length >= 72 ? new DataView(b.buffer, b.byteOffset).getBigUint64(64, true) : 0n
}

/** Where a wallet keeps a coin, under either token program. */
export async function tokenAccounts(owner: string, mint: string): Promise<[string, string]> {
  const { PublicKey } = await import('@solana/web3.js')
  const find = (program: string) =>
    PublicKey.findProgramAddressSync([new PublicKey(owner).toBytes(), new PublicKey(program).toBytes(), new PublicKey(mint).toBytes()], new PublicKey(ATA))[0].toBase58()
  return [find(TOKEN), find(TOKEN_2022)]
}

/** What a wallet has to trade with: SOL and one coin, in their smallest units. */
export async function balances(owner: string, mint: string): Promise<{ sol: bigint; coin: bigint }> {
  const [wallet, a, b] = await accounts([owner, ...(await tokenAccounts(owner, mint))])
  return { sol: BigInt(wallet?.lamports ?? 0), coin: tokenAmount(a?.data[0]) + tokenAmount(b?.data[0]) }
}

export type Mint = MintFlags & { decimals: number }
/** A coin's decimals and what its creator can still do, from the mint itself. */
export async function readMint(mint: string): Promise<Mint> {
  const [a] = await accounts([mint])
  const data = a && fromBase64(a.data[0])
  const flags = a && data ? decodeMint(data, a.owner) : null
  if (!flags || !data) throw new Error('This address isn’t a Solana coin')
  return { ...flags, decimals: data[44] }
}

/** Accounts a swap can change: the wallet, then its accounts for what goes in and what comes out. */
export async function watched(owner: string, inputMint: string, outputMint: string): Promise<string[]> {
  return [owner, ...(await tokenAccounts(owner, inputMint)), ...(await tokenAccounts(owner, outputMint))]
}

export async function simulate(tx: VersionedTransaction, addresses: string[]) {
  const { Buffer } = await import('buffer')
  return (await rpc<{ value: { err: unknown; logs: string[] | null; accounts: (Account | null)[] | null } }>('simulateTransaction', [
    Buffer.from(tx.serialize()).toString('base64'),
    { encoding: 'base64', sigVerify: false, replaceRecentBlockhash: true, commitment: 'confirmed', accounts: { encoding: 'base64', addresses } },
  ])).value
}

type Status = { value: ({ err: unknown; confirmationStatus?: string } | null)[] }
/**
 * Sends signed bytes, again and again as the same bytes, until Solana confirms them or they can no longer land.
 * `expired` is only said when they were never seen and their last block has passed; otherwise it's `unknown`.
 */
export async function follow(signed: string, signature: string, until: number, ask: typeof rpc = rpc, wait = (ms: number) => new Promise(r => setTimeout(r, ms))): Promise<'landed' | 'failed' | 'expired' | 'unknown'> {
  for (let i = 0; i < 90; i++) {
    await ask<string>('sendTransaction', [signed, { encoding: 'base64', skipPreflight: true, maxRetries: 0 }]).catch(e => console.warn('not taken, trying again', e))
    await wait(2_000)
    const status = await ask<Status>('getSignatureStatuses', [[signature], { searchTransactionHistory: i > 5 }]).then(r => r.value[0], () => undefined)
    if (status?.err) return 'failed'
    if (status && status.confirmationStatus !== 'processed') return 'landed'
    if (status === null && i % 5 === 4 && (await ask<number>('getBlockHeight', [{ commitment: 'finalized' }]).catch(() => 0)) > until) {
      const last = await ask<Status>('getSignatureStatuses', [[signature], { searchTransactionHistory: true }]).then(r => r.value[0], () => undefined)
      if (last === null) return 'expired'
      if (last) return last.err ? 'failed' : 'landed'
    }
  }
  return 'unknown'
}

export { SOL_MINT }
