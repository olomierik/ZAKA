// The signer for the quantum-safe vault (programs/vault). NOT AUDITED, and not offered in the app: no real money.
//
// LMS signatures, RFC 8554 and NIST SP 800-208, with RFC 9858's LMS_SHA256_M24_H5 and LMOTS_SHA256_N24_W8: SHA-256 only.
// One key holds 32 one-time keys. Signing two different messages with the same one lets anyone forge, so `choose` never
// gives a number twice, and a number counts as used the moment it's signed with, whether or not Solana took it.
import { sha256 } from '@noble/hashes/sha2'
import type { PublicKey, TransactionInstruction } from '@solana/web3.js'

const N = 24, CHAINS = 26, HEIGHT = 5
export const KEYS = 1 << HEIGHT
/** From this number on, a one-time key can only change to a new key. */
export const SPENDS = KEYS - 4
export const SIGNATURE = N + CHAINS * N + HEIGHT * N

const PBLC = [0x80, 0x80], MESG = [0x81, 0x81], LEAF = [0x82, 0x82], INTR = [0x83, 0x83]
const u32 = (n: number) => [n >>> 24, (n >>> 16) & 255, (n >>> 8) & 255, n & 255]
const join = (...parts: ArrayLike<number>[]) => { const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0)); let at = 0; for (const p of parts) { out.set(p, at); at += p.length } return out }
const hash = (...parts: ArrayLike<number>[]) => sha256(join(...parts)).subarray(0, N)

export type VaultKey = { /** 24 secret bytes: every one-time key comes from them. */ seed: Uint8Array; id: Uint8Array; /** The tree, by node number; 1 is the root. */ nodes: Uint8Array[]; /** 40 bytes: identifier and root. */ publicKey: Uint8Array }

/** RFC 8554, appendix A. */
const secretOf = (k: Pick<VaultKey, 'seed' | 'id'>, q: number, i: number) => hash(k.id, u32(q), [i >> 8, i & 255], [0xff], k.seed)
/** A chain's value after steps from..to. */
function walk(id: Uint8Array, q: number, i: number, value: Uint8Array, from: number, to: number): Uint8Array {
  const step = join(id, u32(q), [i >> 8, i & 255, 0], value)
  for (let j = from; j < to; j++) { step[22] = j; step.set(sha256(step).subarray(0, N), 23) }
  return step.slice(23)
}

export function vaultKey(seed: Uint8Array, id: Uint8Array): VaultKey {
  if (seed.length !== N || id.length !== 16) throw new Error('a vault key needs 24 secret bytes and a 16-byte identifier')
  const nodes: Uint8Array[] = []
  for (let q = 0; q < KEYS; q++) {
    const ends = Array.from({ length: CHAINS }, (_, i) => walk(id, q, i, secretOf({ seed, id }, q, i), 0, 255))
    nodes[KEYS + q] = hash(id, u32(KEYS + q), LEAF, hash(id, u32(q), PBLC, join(...ends)))
  }
  for (let n = KEYS - 1; n > 0; n--) nodes[n] = hash(id, u32(n), INTR, nodes[2 * n], nodes[2 * n + 1])
  return { seed, id, nodes, publicKey: join(id, nodes[1]) }
}
export const newVaultKey = () => vaultKey(crypto.getRandomValues(new Uint8Array(N)), crypto.getRandomValues(new Uint8Array(16)))

/** How far along each chain a message reaches, checksum included. */
function digits(id: Uint8Array, q: number, c: Uint8Array, message: Uint8Array): number[] {
  const d = [...hash(id, u32(q), MESG, c, message)], sum = d.reduce((n, x) => n + 255 - x, 0)
  return [...d, sum >> 8, sum & 255]
}

/** C, the chain values, then the path. Call it once per number, ever: go through `choose`. */
export function lmsSign(k: VaultKey, q: number, message: Uint8Array, c: Uint8Array = crypto.getRandomValues(new Uint8Array(N))): Uint8Array {
  if (!Number.isInteger(q) || q < 0 || q >= KEYS) throw new Error('no such one-time key')
  const y = digits(k.id, q, c, message).map((d, i) => walk(k.id, q, i, secretOf(k, q, i), 0, d))
  const path = Array.from({ length: HEIGHT }, (_, level) => k.nodes[((KEYS + q) >> level) ^ 1])
  return join(c, ...y, ...path)
}

export function lmsVerify(publicKey: Uint8Array, q: number, message: Uint8Array, signature: Uint8Array): boolean {
  if (publicKey.length !== 16 + N || signature.length !== SIGNATURE || !Number.isInteger(q) || q < 0 || q >= KEYS) return false
  const id = publicKey.subarray(0, 16), at = (n: number) => signature.subarray(n * N, (n + 1) * N)
  const ends = digits(id, q, at(0), message).map((d, i) => walk(id, q, i, at(1 + i), d, 255))
  let node = KEYS + q, value = hash(id, u32(node), LEAF, hash(id, u32(q), PBLC, join(...ends)))
  for (let level = 0; level < HEIGHT; level++, node >>= 1) {
    const side = at(1 + CHAINS + level)
    value = node & 1 ? hash(id, u32(node >> 1), INTR, side, value) : hash(id, u32(node >> 1), INTR, value, side)
  }
  return value.every((b, i) => b === publicKey[16 + i])
}

/** The one-time key to sign with next. `next` is the vault's own count, `used` the highest number this device has signed
 * with (-1 for none), `restored` whether the key came from a backup, which can't know what another device signed. */
export function choose(next: number, used: number, restored: boolean, change: boolean): number {
  const q = Math.max(next, used + 1) + (restored && used < 0 ? 4 : 0)
  const end = change ? KEYS : SPENDS
  return q >= end ? -1 : q
}

export type Action =
  | { what: 'sol'; to: PublicKey; amount: bigint; until: number }
  | { what: 'token'; source: PublicKey; to: PublicKey; mint: PublicKey; program: PublicKey; amount: bigint; until: number }
  | { what: 'key'; key: Uint8Array; until: number }
const KIND = { sol: 0, token: 1, key: 2 }
const le64 = (n: bigint) => { const b = new Uint8Array(8); new DataView(b.buffer).setBigInt64(0, BigInt.asIntN(64, n), true); return b }

/** Exactly the bytes the program rebuilds from the transaction before it checks the signature. */
export function messageOf(program: PublicKey, vault: PublicKey, a: Action): Uint8Array {
  const zero = new Uint8Array(32)
  const [x, y] = a.what === 'sol' ? [a.to.toBytes(), zero] : a.what === 'token' ? [a.to.toBytes(), a.mint.toBytes()] : [a.key.subarray(0, 32), join(a.key.subarray(32), new Uint8Array(24))]
  return join(new TextEncoder().encode('solsense-vault-v1'), program.toBytes(), vault.toBytes(), [KIND[a.what]], le64(a.what === 'key' ? 0n : a.amount), le64(BigInt(a.until)), x, y)
}

export async function vaultAddress(program: PublicKey, first: Uint8Array): Promise<PublicKey> {
  const { PublicKey } = await import('@solana/web3.js')
  return PublicKey.findProgramAddressSync([new TextEncoder().encode('vault'), first.subarray(0, 16), first.subarray(16)], program)[0]
}

export async function createIx(program: PublicKey, payer: PublicKey, first: Uint8Array): Promise<TransactionInstruction> {
  const [{ SystemProgram, TransactionInstruction }, { Buffer }, vault] = await Promise.all([import('@solana/web3.js'), import('buffer'), vaultAddress(program, first)])
  return new TransactionInstruction({ programId: program, data: Buffer.from(join([0], first)), keys: [{ pubkey: payer, isSigner: true, isWritable: true }, { pubkey: vault, isSigner: false, isWritable: true }, { pubkey: SystemProgram.programId, isSigner: false, isWritable: false }] })
}

/** One signed action. Signs once: keep what it returns and resend that, never sign the number again. */
export async function actIx(program: PublicKey, vault: PublicKey, k: VaultKey, q: number, a: Action): Promise<TransactionInstruction> {
  const [{ TransactionInstruction }, { Buffer }] = await Promise.all([import('@solana/web3.js'), import('buffer')])
  const signature = lmsSign(k, q, messageOf(program, vault, a)), w = (pubkey: PublicKey, isWritable = true) => ({ pubkey, isSigner: false, isWritable })
  const keys = a.what === 'sol' ? [w(vault), w(a.to)] : a.what === 'token' ? [w(vault), w(a.source), w(a.to), w(a.mint, false), w(a.program, false)] : [w(vault)]
  return new TransactionInstruction({ programId: program, keys, data: Buffer.from(join([1, KIND[a.what], q], le64(a.what === 'key' ? 0n : a.amount), le64(BigInt(a.until)), signature, a.what === 'key' ? a.key : [])) })
}

/** The vault account: its key now, and the next one-time key's number. */
export function readVault(data: Uint8Array | null | undefined): { next: number; publicKey: Uint8Array; first: Uint8Array } | null {
  if (data?.length !== 96 || new TextDecoder().decode(data.subarray(0, 8)) !== 'SOLSVLT1') return null
  return { next: data[9], first: data.slice(16, 56), publicKey: data.slice(56, 96) }
}
