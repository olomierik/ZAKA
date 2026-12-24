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

export { SOL_MINT }
