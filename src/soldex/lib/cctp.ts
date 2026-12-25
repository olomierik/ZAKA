// USDC from Solana to another network through Circle's own bridge (CCTP v2). The USDC is burned on Solana, and Circle issues
// the same amount on the other network, less its fee. No key, and nobody's float: Circle's program is public, and its
// delivery service (asked for in the burn itself) sends the last transaction, so the person needs no gas over there.
//
// The burn names the network, the address and the most Circle may keep, and Circle's contracts enforce all three.
import type { PublicKey, TransactionInstruction } from '@solana/web3.js'

export class BridgeError extends Error {}

const API = 'https://iris-api.circle.com/v2'
/** Circle's number for Solana, and for the networks it delivers to here. BNB Chain isn't one. */
const SOLANA = 5
export const DOMAIN: Record<number, number> = { 8453: 6, 1: 0, 42161: 3 }
export const byCircle = (network: number) => network in DOMAIN

const USDC = 'EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v'
const MESSENGER = 'CCTPV2vPZJS2u2BBsUoscuikbYjnpFmbFsvVuJdgUMQe', TRANSMITTER = 'CCTPV2Sm4AdWt5296sk4P66VBZ7bEhcARwFaaS9YPbeC'
const TOKEN = 'TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA'
/** deposit_for_burn_with_hook. */
const BURN = [111, 245, 62, 131, 204, 108, 223, 155]
/** "cctp-forward", version 0, nothing more: asks Circle to deliver. */
const DELIVER = [...new TextEncoder().encode('cctp-forward'), ...new Array<number>(20).fill(0)]
/** Confirmed, not finalised: about a second instead of about twenty. */
const FAST = 1000

/** The most a delivery may cost before something is plainly wrong, in millionths of a dollar. */
const FEE_LIMIT = (network: number) => (network === 1 ? 30_000_000n : 3_000_000n)

type Fees = { finalityThreshold?: number; minimumFee?: number; forwardFee?: { med?: number; medium?: number } }[]
/** What Circle asks for now: its share of the amount, and the delivery. */
export function readFee(network: number, amount: bigint, j: unknown): bigint {
  const f = Array.isArray(j) ? (j as Fees).find(x => x?.finalityThreshold === FAST) : undefined, share = f?.minimumFee, send = f?.forwardFee?.med ?? f?.forwardFee?.medium
  if (typeof share !== 'number' || typeof send !== 'number' || !Number.isSafeInteger(send) || !(share >= 0 && share <= 50) || send <= 0) throw new BridgeError('Circle’s fee couldn’t be read. Try again in a moment.')
  if (BigInt(send) > FEE_LIMIT(network)) throw new BridgeError('Delivery costs far more than usual right now. Try again later.')
  // The share is in hundredths of a percent, sometimes with decimals. Rounded up, so it's never short.
  const part = amount * BigInt(Math.ceil(share * 100)), whole = 1_000_000n
  return BigInt(send) + part / whole + (part % whole ? 1n : 0n)
}
export async function feeNow(network: number, amount: bigint): Promise<bigint> {
  const res = await fetch(`${API}/burn/USDC/fees/${SOLANA}/${DOMAIN[network]}?forward=true`, { cache: 'no-store', signal: AbortSignal.timeout(12_000) }).catch(() => null)
  if (!res?.ok) throw new BridgeError('Circle didn’t answer. Try again in a moment.')
  return readFee(network, amount, await res.json().catch(() => null))
}
/** The most Circle may keep: today's fee and a tenth more, so a small rise while someone reads doesn't stop them. */
export const mostFee = (fee: bigint) => fee + fee / 10n + 1n

/** The instruction's bytes: how much, where to, for whom, and the most Circle may keep. */
export function burnData(network: number, to: string, amount: bigint, most: bigint): Uint8Array {
  if (!byCircle(network) || !/^0x[0-9a-fA-F]{40}$/.test(to) || most >= amount) throw new BridgeError('This transfer can’t go through Circle.')
  const out = new Uint8Array(8 + 8 + 4 + 32 + 32 + 8 + 4 + 4 + DELIVER.length), view = new DataView(out.buffer)
  out.set(BURN, 0)
  view.setBigUint64(8, amount, true)
  view.setUint32(16, DOMAIN[network], true)
  // The address, padded to 32 bytes. The next 32 stay zero: anyone may finish the delivery, so it can't get stuck on Circle.
  for (let i = 0; i < 20; i++) out[32 + i] = parseInt(to.slice(2 + i * 2, 4 + i * 2), 16)
  view.setBigUint64(84, most, true)
  view.setUint32(92, FAST, true)
  view.setUint32(96, DELIVER.length, true)
  out.set(DELIVER, 100)
  return out
}

/** The burn. `record` is a fresh address where Circle's program writes the transfer; it signs too. */
export async function burnIx(from: string, network: number, to: string, amount: bigint, most: bigint, record: PublicKey): Promise<TransactionInstruction> {
  const [{ PublicKey, SystemProgram, TransactionInstruction }, { Buffer }] = await Promise.all([import('@solana/web3.js'), import('buffer')])
  const messenger = new PublicKey(MESSENGER), transmitter = new PublicKey(TRANSMITTER), usdc = new PublicKey(USDC), me = new PublicKey(from), token = new PublicKey(TOKEN)
  const at = (program: PublicKey, name: string, ...more: Uint8Array[]) => PublicKey.findProgramAddressSync([new TextEncoder().encode(name), ...more], program)[0]
  const held = PublicKey.findProgramAddressSync([me.toBytes(), token.toBytes(), usdc.toBytes()], new PublicKey('ATokenGPvbdGVxr1b2hvZbsiqW5xWH25efTNsLJA8knL'))[0]
  const r = (pubkey: PublicKey) => ({ pubkey, isSigner: false, isWritable: false }), w = (pubkey: PublicKey) => ({ pubkey, isSigner: false, isWritable: true })
  return new TransactionInstruction({
    programId: messenger, data: Buffer.from(burnData(network, to, amount, most)),
    keys: [
      { pubkey: me, isSigner: true, isWritable: false }, { pubkey: me, isSigner: true, isWritable: true }, r(at(messenger, 'sender_authority')), w(held), r(at(messenger, 'denylist_account', me.toBytes())),
      w(at(transmitter, 'message_transmitter')), r(at(messenger, 'token_messenger')), r(at(messenger, 'remote_token_messenger', new TextEncoder().encode(String(DOMAIN[network])))), r(at(messenger, 'token_minter')), w(at(messenger, 'local_token', usdc.toBytes())), w(usdc),
      { pubkey: record, isSigner: true, isWritable: true }, r(transmitter), r(messenger), r(token), r(SystemProgram.programId), r(at(messenger, '__event_authority')), r(messenger),
    ],
  })
}

type Message = { status?: string; forwardState?: string; destinationMintTxHash?: string; delayReason?: string | null }
export type Delivery = { state: 'waiting' | 'arrived' | 'refunded' | 'failed'; tx?: string }
/** Where a transfer is, as Circle tells it. It has arrived only once the other network's transaction is seen. */
export function readDelivery(j: { messages?: Message[] } | null): Delivery {
  const m = j?.messages?.[0], tx = /^0x[0-9a-f]{64}$/i.test(m?.destinationMintTxHash ?? '') ? m!.destinationMintTxHash : undefined
  if (tx) return { state: 'arrived', tx }
  return { state: /fail/i.test(m?.forwardState ?? '') ? 'failed' : 'waiting' }
}
export async function circleDelivery(signature: string): Promise<Delivery> {
  const res = await fetch(`${API}/messages/${SOLANA}?transactionHash=${signature}`, { cache: 'no-store', signal: AbortSignal.timeout(10_000) })
  // Circle answers 404 until it has seen the burn.
  return readDelivery(res.ok ? await res.json().catch(() => null) : null)
}
