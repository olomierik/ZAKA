// Quantum keys on Solana, with no Convex or network in them, so scripts/test-soldex-quantum.ts can test them directly.
//
// A wallet links a quantum-safe key by signing one transaction whose memo carries the key's root (src/soldex/lib/quantum.ts
// makes it). Anyone can read the memo back, so the link doesn't depend on SOLSENSE.
export const MEMO = 'MemoSq4gqABAXKb96qnH8TysNcWxMyWCqXgDLGmfcHr'

export const memoOf = (root: string) => `solsense-pq:v1:${root}`
/** The root in a memo. Solana's transaction lists put the memo's length in front: "[79] solsense-pq:v1:…". */
export const rootIn = (memo: string): string | null => /^(?:\[\d+\] )?solsense-pq:v1:([0-9a-f]{64})$/.exec(memo)?.[1] ?? null

export type QuantumKey = { wallet: string; root: string; signature: string; at: number }
export type RawMemoTx = {
  blockTime?: number | null
  meta?: { err: unknown } | null
  transaction: { message: { accountKeys: { pubkey: string; signer: boolean }[]; instructions: { programId?: string; parsed?: unknown }[] } }
}

/** The key a transaction links, or null. Only the wallet that signed and paid can link one to itself. */
export function toKey(signature: string, tx: RawMemoTx): QuantumKey | null {
  const { meta, blockTime, transaction: { message } } = tx
  const payer = message.accountKeys[0]
  if (!meta || meta.err || !blockTime || !payer?.signer) return null
  const roots = message.instructions.flatMap(x => (x.programId === MEMO && typeof x.parsed === 'string' ? [rootIn(x.parsed)] : [])).filter(r => r !== null)
  return roots.length === 1 ? { wallet: payer.pubkey, root: roots[0], signature, at: blockTime * 1000 } : null
}
