// A quantum-safe key for a Solana wallet: made here in the browser, linked to the wallet by one transaction, and able to
// sign messages anyone can check.
//
// It's ML-DSA-44 (FIPS 204), and the root follows the format Solana's developers have published for the registry they plan
// (github.com/solana-program/pq-key-registry, docs/PROTOCOL.md, v1), as a key made outside the wallet from fresh randomness.
// Until Solana itself checks such keys, linking one protects nothing: the wallet's ordinary key still moves its coins.
import type { VersionedTransaction } from '@solana/web3.js'
import { MEMO, memoOf } from '../../../convex/lib/quantum'
import { accounts, follow, rpc, simulate } from './chain'
import type { Signer } from './swap'

const BUDGET = 'ComputeBudget111111111111111111111111111111'
/** A memo this long takes about 43,000. The rest is for checks a wallet adds of its own. */
const UNITS = 120_000
const UNIT_PRICE = 25_000
/** What linking costs, in lamports: network fees only. */
export const LINK_FEE = 5_000 + Math.ceil((UNITS * UNIT_PRICE) / 1e6)
const MOST_TEXT = 2_000

export class QuantumError extends Error {}

const utf8 = (s: string) => new TextEncoder().encode(s)
export const hex = (b: Uint8Array) => Array.from(b, x => x.toString(16).padStart(2, '0')).join('')
export const unhex = (s: string) => Uint8Array.from(s.match(/../g) ?? [], x => parseInt(x, 16))
export const base64 = (b: Uint8Array) => { let s = ''; for (const x of b) s += String.fromCharCode(x); return btoa(s) }
const unbase64 = (s: string) => Uint8Array.from(atob(s), c => c.charCodeAt(0))
const join = (...parts: Uint8Array[]) => { const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0)); let at = 0; for (const p of parts) { out.set(p, at); at += p.length } return out }
const hash = async (...parts: Uint8Array[]) => new Uint8Array(await crypto.subtle.digest('SHA-256', join(...parts)))
/** The format's domain tags: the length in one byte, then the text. */
const tag = (s: string) => join(Uint8Array.of(s.length), utf8(s))
const bytesOf = async (address: string) => { const { PublicKey } = await import('@solana/web3.js'); return new PublicKey(address).toBytes() }

/** ML-DSA-44 is scheme 0x0101, and it's the only key in the set: one entry, little-endian. */
const SCHEME = Uint8Array.of(0x01, 0x01), KEY_SET = Uint8Array.of(1, 0x01, 0x01)

/** What's registered: a hash that binds this key to this wallet and to no other. */
export async function rootOf(wallet: string, publicKey: Uint8Array): Promise<string> {
  const node = (a: Uint8Array, b: Uint8Array) => hash(tag('solana-pq-key-registry/v1/node'), a, b)
  // The key is leaf 0 of 32; the rest are empty, and an empty leaf is 32 zero bytes.
  let at = await hash(tag('solana-pq-key-registry/v1/leaf'), SCHEME, await hash(publicKey)), empty: Uint8Array = new Uint8Array(32)
  for (let level = 0; level < 5; level++) { at = await node(at, empty); empty = await node(empty, empty) }
  return hex(await hash(tag('solana-pq-key-registry/v1/root'), await bytesOf(wallet), KEY_SET, at))
}

export type Key = { wallet: string; /** 32 random bytes: the whole key comes from them. */ secret: Uint8Array; publicKey: Uint8Array; root: string }

export async function keyFrom(wallet: string, secret: Uint8Array): Promise<Key> {
  const { ml_dsa44 } = await import('@noble/post-quantum/ml-dsa.js')
  const { publicKey } = ml_dsa44.keygen(secret)
  return { wallet, secret, publicKey, root: await rootOf(wallet, publicKey) }
}
/** A new key, tried out before anyone relies on it. */
export async function makeKey(wallet: string): Promise<Key> {
  const key = await keyFrom(wallet, crypto.getRandomValues(new Uint8Array(32)))
  const again = await readBackup(backupOf(key))
  if (again.root !== key.root || !(await checkProof(await sign(again, 'SOLSENSE self-check'))).ok) throw new QuantumError('The new key didn’t pass its own test, so it wasn’t used. Try again.')
  return key
}

/** The backup file. It's the only copy: ArcSense never sees it. */
export const backupOf = (k: Key) => `ArcSense quantum key backup

Keep this file private and somewhere safe. Anyone who has it can sign as this key.
ArcSense has no copy and can't recover it.

wallet: ${k.wallet}
secret: ${hex(k.secret)}
root: ${k.root}
type: ML-DSA-44, the secret is its 32-byte seed
`
export async function readBackup(text: string): Promise<Key> {
  const wallet = /^wallet: ([1-9A-HJ-NP-Za-km-z]{32,44})\s*$/m.exec(text)?.[1], secret = /^secret: ([0-9a-f]{64})\s*$/m.exec(text)?.[1], root = /^root: ([0-9a-f]{64})\s*$/m.exec(text)?.[1]
  if (!wallet || !secret || !root) throw new QuantumError('That isn’t an ArcSense quantum key backup, or part of it is missing.')
  const key = await keyFrom(wallet, unhex(secret))
  if (key.root !== root) throw new QuantumError('This backup is damaged: its parts don’t belong together.')
  return key
}

/** What's signed: the wallet is part of it, so a signature can't be passed off as another wallet's. */
const signed = async (wallet: string, message: string) => join(tag('solsense-pq/v1/message'), await bytesOf(wallet), utf8(message))

export async function sign(key: Key, message: string): Promise<string> {
  if (!message.trim()) throw new QuantumError('Write a message first.')
  if (message.length > MOST_TEXT) throw new QuantumError(`Keep the message under ${MOST_TEXT.toLocaleString('en-US')} characters.`)
  const { ml_dsa44 } = await import('@noble/post-quantum/ml-dsa.js')
  const { secretKey } = ml_dsa44.keygen(key.secret)
  return JSON.stringify({ solsense: 'pq-message-v1', wallet: key.wallet, message, publicKey: base64(key.publicKey), signature: base64(ml_dsa44.sign(await signed(key.wallet, message), secretKey)) })
}

export type Checked = { ok: boolean; wallet: string; message: string; /** The key that signed. Compare it with the one the wallet linked. */ root: string }
export async function checkProof(text: string): Promise<Checked> {
  let p: Record<string, unknown>
  try { p = JSON.parse(text) as Record<string, unknown> } catch { throw new QuantumError('That isn’t a signed message from here. Paste all of it.') }
  const { wallet, message, publicKey, signature } = p ?? {}
  if (p?.solsense !== 'pq-message-v1' || typeof wallet !== 'string' || typeof message !== 'string' || typeof publicKey !== 'string' || typeof signature !== 'string') throw new QuantumError('That isn’t a signed message from here. Paste all of it.')
  try {
    const { ml_dsa44 } = await import('@noble/post-quantum/ml-dsa.js')
    const pk = unbase64(publicKey), sig = unbase64(signature)
    const ok = pk.length === 1312 && sig.length === 2420 && ml_dsa44.verify(sig, await signed(wallet, message), pk)
    return { ok, wallet, message, root: await rootOf(wallet, pk) }
  } catch { throw new QuantumError('Part of this signed message is damaged.') }
}

/** The transaction that links a key: network limits, and the memo. It moves nothing. */
export async function build(wallet: string, root: string, blockhash: string): Promise<VersionedTransaction> {
  const { PublicKey, TransactionInstruction, TransactionMessage, VersionedTransaction } = await import('@solana/web3.js')
  const { Buffer } = await import('buffer')
  const me = new PublicKey(wallet)
  const budget = (kind: number, bytes: number, value: number) => {
    const data = Buffer.alloc(1 + bytes)
    data[0] = kind
    data.writeUInt32LE(value, 1)
    return new TransactionInstruction({ programId: new PublicKey(BUDGET), keys: [], data })
  }
  const memo = new TransactionInstruction({ programId: new PublicKey(MEMO), keys: [{ pubkey: me, isSigner: true, isWritable: false }], data: Buffer.from(memoOf(root)) })
  return new VersionedTransaction(new TransactionMessage({ payerKey: me, recentBlockhash: blockhash, instructions: [budget(2, 4, UNITS), budget(3, 8, UNIT_PRICE), memo] }).compileToV0Message())
}

/** Why a trial run isn't the plain link asked for, or null. */
export function linkProblem(before: number, after: number, err: unknown): string | null {
  if (before < LINK_FEE || /insufficient|AccountNotFound|InvalidAccountForFee/i.test(JSON.stringify(err ?? ''))) return `This wallet needs a little SOL first, about ${(LINK_FEE / 1e9).toFixed(6)}, for the network fee.`
  if (err) return 'Solana turned this down, so nothing was sent. Try again in a moment.'
  return before - after > LINK_FEE ? 'This would cost more than the network fee, so it was stopped.' : null
}

export type Step = 'checking' | 'signing' | 'sending'
/** Links a key to the wallet that signs. Returns the transaction. */
export async function link(wallet: Signer, key: Key, onStep: (s: Step) => void): Promise<string> {
  if (wallet.address !== key.wallet) throw new QuantumError('This key was made for another wallet. Connect that one, or make a new key.')
  onStep('checking')
  const { value } = await rpc<{ value: { blockhash: string; lastValidBlockHeight: number } }>('getLatestBlockhash', [{ commitment: 'confirmed' }])
  const tx = await build(wallet.address, key.root, value.blockhash)
  const [[before], run] = await Promise.all([accounts([wallet.address]), simulate(tx, [wallet.address])])
  const problem = linkProblem(before?.lamports ?? 0, run.accounts?.[0]?.lamports ?? 0, run.err)
  if (problem) throw new QuantumError(problem)
  onStep('signing')
  const bytes = await wallet.sign(tx.serialize())
  const [{ VersionedTransaction }, { Buffer }, { base58 }] = await Promise.all([import('@solana/web3.js'), import('buffer'), import('../../../api/_solCore')])
  const first = VersionedTransaction.deserialize(bytes).signatures[0]
  if (!first || first.every(b => b === 0)) throw new QuantumError('Your wallet didn’t sign it. Nothing was sent.')
  onStep('sending')
  const signature = base58(first), end = await follow(Buffer.from(bytes).toString('base64'), signature, value.lastValidBlockHeight)
  if (end === 'failed') throw new QuantumError('Solana turned it down. Your key isn’t linked yet; try again.')
  if (end === 'expired') throw new QuantumError('It didn’t reach Solana in time. Your key isn’t linked yet; try again.')
  if (end === 'unknown') throw new QuantumError(`Solana hasn’t confirmed it yet, and it may still go through. Look it up before trying again: ${signature}`)
  return signature
}
