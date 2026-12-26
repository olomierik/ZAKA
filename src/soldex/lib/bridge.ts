// Moving SOL or USDC from Solana to another network. USDC goes through Circle's own bridge (cctp.ts), which needs no key.
// The rest goes through Relay (relay.link), once its key is saved: the wallet makes one deposit on Solana, into Relay's
// depository, for an order that names the address, network and coin to pay; Relay then pays it there.
//
// Relay's answer is refused unless it's exactly the transfer asked for, and the deposit is tried out on Solana before the
// wallet signs it. What can't be checked from here is Relay itself: it's a company that has to deliver.
import type { AddressLookupTableAccount as AddressLookupTableAccountType, Keypair, PublicKey, TransactionInstruction as TransactionInstructionType, VersionedTransaction } from '@solana/web3.js'
import { SOL_MINT } from '../../../convex/lib/market'
import { accounts, follow, rpc, simulate, tokenAccounts, tokenAmount, type Account } from './chain'
import { BridgeError, burnIx, byCircle, circleDelivery, feeNow, mostFee, type Delivery } from './cctp'
import type { Signer } from './swap'
import { signedInLately } from './withdraw'

const API = 'https://api.relay.link'
/** Relay's number for Solana. */
const SOLANA = 792703809
const NATIVE_SOL = '11111111111111111111111111111111', NATIVE = '0x0000000000000000000000000000000000000000'
export const USDC = 'EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v'
const DEPOSITORY = '99vQwtBwYtrqqD9YSXbdum3KBdxPAVxYTaQ3cfnJSrN2', VAULT = '7uTT8Xi5RWXzy7h9XL244GRgEycDYDhLjr3ZyNdXi8pZ'
const BUDGET = 'ComputeBudget111111111111111111111111111111'
/** Relay's deposits: an 8-byte name, the amount, the order. One for SOL, one for other coins. */
const DEPOSIT = { sol: '0d9e0ddf5fd51c06', coin: '0b9c60da27a3b413' }
const UNITS = 200_000, UNIT_PRICE = 50_000
/** Network fees for the deposit, in lamports. */
export const FEE = 5_000n + BigInt(Math.ceil((UNITS * UNIT_PRICE) / 1e6))
/** SOL that Max leaves in the wallet, for this and later transactions. */
export const KEEP = 5_000_000n

export type Network = { id: number; name: string; /** Relay's name for it in orders. */ slug: string; coin: string; usdc: { address: string; decimals: number }; /** The network's own coin on Solana, whose price checks Relay's. */ twin: string; tx: string }
const ETH = '7vfCXTUXx5WJV5JADk17DUJ4ksgau7utNKj4b963voxs'
/** Read from Relay's /chains on 2026-12-25. */
export const NETWORKS: Network[] = [
  { id: 8453, name: 'Base', slug: 'base', coin: 'ETH', usdc: { address: '0x833589fcd6edb6e08f4c7c32d4f71b54bda02913', decimals: 6 }, twin: ETH, tx: 'https://basescan.org/tx/' },
  { id: 1, name: 'Ethereum', slug: 'ethereum', coin: 'ETH', usdc: { address: '0xa0b86991c6218b36c1d19d4a2e9eb0ce3606eb48', decimals: 6 }, twin: ETH, tx: 'https://etherscan.io/tx/' },
  { id: 42161, name: 'Arbitrum', slug: 'arbitrum', coin: 'ETH', usdc: { address: '0xaf88d065e77c8cc2239327c5edb3a432268e5831', decimals: 6 }, twin: ETH, tx: 'https://arbiscan.io/tx/' },
  { id: 56, name: 'BNB Chain', slug: 'bnb', coin: 'BNB', usdc: { address: '0x8ac76a51cc950d9822d68b83fe1ad97b32cd580d', decimals: 18 }, twin: '9gP2kCy3wA1ctvYWQk75guqXuHfrEomqydHLtcTCqiLa', tx: 'https://bscscan.com/tx/' },
]

export { BridgeError, type Delivery }
/** Whether Circle carries this one. */
export const viaCircle = (a: Pick<Ask, 'give' | 'get' | 'network'>) => a.give === 'USDC' && a.get === 'USDC' && byCircle(a.network.id)
/** SOL that Circle's program sets aside to record a transfer, at the most. */
export const RECORD = 4_000_000n

export type Ask = { from: string; to: string; network: Network; /** What leaves Solana, and what arrives. */ give: 'SOL' | 'USDC'; get: 'coin' | 'USDC'; amount: bigint }
type Ix = { programId: string; keys: { pubkey: string; isSigner: boolean; isWritable: boolean }[]; data: string }
type Money = { currency?: { chainId?: number; address?: string; decimals?: number }; amount?: string; minimumAmount?: string; amountUsd?: string }
type Paid = { chainId?: string; recipient?: string; currency?: string; amount?: string; minimumAmount?: string }
export type Answer = {
  message?: string
  steps?: { id?: string; kind?: string; requestId?: string; items?: { data?: { instructions?: Ix[]; addressLookupTableAddresses?: string[] } }[] }[]
  fees?: { app?: { amount?: string } }
  details?: { sender?: string; recipient?: string; currencyIn?: Money; currencyOut?: Money; timeEstimate?: number }
  protocol?: { v2?: { orderId?: string; orderData?: { inputs?: { payment?: Paid; refunds?: Paid[] }[]; output?: { chainId?: string; payments?: Paid[]; calls?: unknown[] } }; paymentDetails?: Paid & { depository?: string } } }
}
export type Quote = { id: string; out: bigint; minOut: bigint; decimals: number; symbol: string; seconds: number; instruction?: Ix; tables: string[]; /** Through Circle: the most it may keep. */ most?: bigint }

const currencyIn = (a: Ask) => (a.give === 'SOL' ? NATIVE_SOL : USDC)
const currencyOut = (a: Ask) => (a.get === 'coin' ? NATIVE : a.network.usdc.address)
export const decimalsOut = (a: Pick<Ask, 'get' | 'network'>) => (a.get === 'coin' ? 18 : a.network.usdc.decimals)
export const symbolOut = (a: Pick<Ask, 'get' | 'network'>) => (a.get === 'coin' ? a.network.coin : 'USDC')
const same = (a: string | undefined, b: string) => (a ?? '').toLowerCase() === b.toLowerCase()
const whole = (s: string | undefined) => (/^\d+$/.test(s ?? '') ? BigInt(s!) : -1n)

/** The other network's address, tidied, or why it can't be used. Its capitals are a checksum when it has any. */
export async function readAddress(text: string): Promise<string> {
  const { getAddress, isAddress } = await import('viem')
  const t = text.trim()
  if (!/^0x[0-9a-fA-F]{40}$/.test(t)) throw new BridgeError('That isn’t an Ethereum-style address. It starts with 0x and has 42 characters.')
  if (!isAddress(t)) throw new BridgeError('That address has a typing mistake: its capital letters don’t match. Copy it again.')
  if (/^0x0{36}/.test(t) || /dead$/i.test(t) && /^0x0{30}/.test(t)) throw new BridgeError('Nobody controls that address. Anything sent there would be lost.')
  if (NETWORKS.some(n => same(t, n.usdc.address))) throw new BridgeError('That’s the USDC contract, not a wallet. Anything sent there would be lost.')
  return getAddress(t)
}

/** Refuses anything but the transfer asked for: who pays, who's paid, on which network, in what, and how much. */
export function checkAnswer(a: Ask, j: Answer): Quote {
  const stop = (why: string): never => { throw new BridgeError(`SOLSENSE stopped this transfer: ${why}.`) }
  const d = j.details, input = d?.currencyIn, output = d?.currencyOut, step = j.steps?.[0], v2 = j.protocol?.v2, order = v2?.orderData, pay = v2?.paymentDetails
  if (!d || !input || !output || !step || !order || !v2?.orderId || !pay) return stop('Relay’s answer is incomplete')
  if (d.sender !== a.from) stop('it isn’t from your wallet')
  if (!same(d.recipient, a.to)) stop('it pays another address')
  if (input.currency?.chainId !== SOLANA || input.currency.address !== currencyIn(a) || whole(input.amount) !== a.amount) stop('it spends something else')
  if (output.currency?.chainId !== a.network.id || !same(output.currency.address, currencyOut(a)) || output.currency.decimals !== decimalsOut(a)) stop('it delivers something else')
  if (whole(j.fees?.app?.amount ?? '0') !== 0n) stop('it adds a fee nobody asked for')

  // The order, which is what the deposit pays for.
  const from = order.inputs?.[0], to = order.output, paid = to?.payments?.[0]
  if (order.inputs?.length !== 1 || from?.payment?.chainId !== 'solana' || from.payment.currency !== currencyIn(a) || whole(from.payment.amount) !== a.amount) stop('its order takes something else')
  if (!to || to.chainId !== a.network.slug || to.payments?.length !== 1 || to.calls?.length !== 0) return stop('its order does more than pay you')
  if (!same(paid?.recipient, a.to) || !same(paid?.currency, currencyOut(a))) stop('its order pays someone or something else')
  if (!from!.refunds?.length || from!.refunds.some(r => !(r.chainId === 'solana' ? r.recipient === a.from : r.chainId === a.network.slug && same(r.recipient, a.to)))) stop('its refund would go elsewhere')
  if (pay.chainId !== 'solana' || pay.depository !== DEPOSITORY || pay.currency !== currencyIn(a) || whole(pay.amount) !== a.amount) stop('its deposit doesn’t match the order')
  const out = whole(output.amount), minOut = whole(paid?.minimumAmount)
  if (out <= 0n || minOut <= 0n || minOut > out || minOut * 100n < out * 95n) stop('it doesn’t promise enough')

  // The deposit itself.
  const data = step.items?.[0]?.data, list = data?.instructions ?? [], ix = list[0]
  if (j.steps!.length !== 1 || step.id !== 'deposit' || step.kind !== 'transaction' || step.items?.length !== 1 || list.length !== 1) stop('it needs more than one deposit')
  if (ix.programId !== DEPOSITORY) stop('it uses a program SOLSENSE doesn’t know')
  if (ix.keys.some(k => k.isSigner && k.pubkey !== a.from)) stop('someone else would have to sign')
  if (!ix.keys.some(k => k.pubkey === VAULT)) stop('it doesn’t go to Relay’s vault')
  const amount = new DataView(new ArrayBuffer(8))
  amount.setBigUint64(0, a.amount, true)
  const bytes = Array.from(new Uint8Array(amount.buffer), b => b.toString(16).padStart(2, '0')).join('')
  if (ix.data.toLowerCase() !== (a.give === 'SOL' ? DEPOSIT.sol : DEPOSIT.coin) + bytes + v2.orderId.slice(2).toLowerCase()) stop('its deposit is for another order')
  if (!/^0x[0-9a-f]{64}$/i.test(step.requestId ?? '')) stop('Relay’s answer is incomplete')
  return { id: step.requestId!, out, minOut, decimals: decimalsOut(a), symbol: symbolOut(a), seconds: Number(d.timeEstimate) || 0, instruction: ix, tables: data?.addressLookupTableAddresses ?? [] }
}

/** How the server is asked (convex/bridge.ts): it adds Relay's key. */
export type AskRelay = (q: { from: string; to: string; network: number; currencyIn: string; currencyOut: string; amount: string }) => Promise<{ answer: string } | { error: string }>
const REFUSED: Record<string, string> = {
  off: 'Bridging isn’t open yet.', busy: 'The bridge is busy. Try again in a minute.', small: 'That’s too little to bridge. Try a larger amount.', large: 'That’s more than the bridge can move right now. Try less.',
}

/** Relay's v3 answers put each step's data on the step, and the request number at the top. */
export function tidy(j: unknown): Answer {
  type Flat = Omit<Answer, 'steps'> & { requestId?: string; steps?: { id?: string; kind?: string; requestId?: string; data?: { instructions?: Ix[]; addressLookupTableAddresses?: string[] }; items?: { data?: { instructions?: Ix[]; addressLookupTableAddresses?: string[] } }[] }[] }
  const x = (j ?? {}) as Flat
  return { ...x, steps: x.steps?.map(s => ({ id: s.id, kind: s.kind ?? 'transaction', requestId: s.requestId ?? x.requestId, items: s.items ?? [{ data: s.data }] })) }
}

export async function getQuote(a: Ask, ask: AskRelay): Promise<Quote> {
  if (viaCircle(a)) {
    const most = mostFee(await feeNow(a.network.id, a.amount))
    if (most * 2n > a.amount) throw new BridgeError(`That’s too little to bridge: delivery to ${a.network.name} costs about $${(Number(most) / 1e6).toFixed(2)}.`)
    return { id: '', out: a.amount - most, minOut: a.amount - most, decimals: 6, symbol: 'USDC', seconds: 30, tables: [], most }
  }
  const got = await ask({ from: a.from, to: a.to, network: a.network.id, currencyIn: currencyIn(a), currencyOut: currencyOut(a), amount: a.amount.toString() }).catch(() => ({ error: 'busy' }))
  if ('error' in got) throw new BridgeError(REFUSED[got.error] ?? 'The bridge has no route for this right now. Try another amount or network.')
  let j: unknown
  try { j = JSON.parse(got.answer) } catch { throw new BridgeError(REFUSED.busy) }
  return checkAnswer(a, tidy(j))
}

/** What's lost on the way, as a fraction of what goes in, at market prices. Null when a price is missing. */
export function costOf(a: Pick<Ask, 'give' | 'get' | 'amount'>, q: Pick<Quote, 'out' | 'decimals'>, solPrice: number, coinPrice: number): number | null {
  const input = a.give === 'SOL' ? (Number(a.amount) / 1e9) * solPrice : Number(a.amount) / 1e6
  const output = (Number(q.out) / 10 ** q.decimals) * (a.get === 'coin' ? coinPrice : 1)
  return input > 0 && output > 0 ? 1 - output / input : null
}
/** Past this, a transfer isn't offered; past WARN, it has to be agreed to. */
export const STOP = 0.3, WARN = 0.03

/** Why an amount can't be bridged, or null. */
export function amountProblem(give: Ask['give'], amount: bigint, sol: bigint, usdc: bigint, floor: bigint, record = 0n): string | null {
  if (amount <= 0n) return 'Enter an amount.'
  if (give === 'USDC') return amount > usdc ? 'You don’t have that much USDC.' : sol < FEE + floor + record ? `You need a little SOL in this wallet too, about ${(Number(FEE + floor + record) / 1e9).toFixed(4)}, for Solana’s costs.` : null
  return amount > sol ? 'You don’t have that much SOL.' : sol - amount < FEE + floor ? 'Leave a little SOL for the network fee, or press Max.' : null
}

type Seen = (Pick<Account, 'lamports' | 'data'> | null)[]
/** Why a trial run isn't the transfer asked for, or null. Accounts: the wallet, its USDC account, then Circle's record. */
export function judge(a: Pick<Ask, 'give' | 'amount'>, before: Seen, after: Seen, err: unknown): string | null {
  if (/"Custom":17\b/.test(JSON.stringify(err ?? ''))) return 'This wallet’s USDC has been frozen by its issuer, so it can’t be moved.'
  if (err) return /insufficient|0x1\b|"Custom":1\b/i.test(JSON.stringify(err)) ? 'There isn’t enough in this wallet for the transfer and its network fee.' : 'Solana would turn this down, so nothing was sent. Try again in a moment.'
  const sol = BigInt(before[0]?.lamports ?? 0) - BigInt(after[0]?.lamports ?? 0), usdc = tokenAmount(before[1]?.data[0]) - tokenAmount(after[1]?.data[0])
  // Circle's record is paid for by the wallet, and signed for once more.
  const record = BigInt(after[2]?.lamports ?? 0), extra = record ? record + 5_000n : 0n
  if (record > RECORD) return 'Solana would set aside too much SOL for this, so nothing was sent.'
  const right = a.give === 'SOL' ? sol >= a.amount && sol <= a.amount + FEE && usdc === 0n : usdc === a.amount && sol <= FEE + extra
  return right ? null : 'This would take a different amount than you entered, so nothing was sent.'
}

export async function build(a: Ask, q: Quote, blockhash: string, record?: PublicKey): Promise<VersionedTransaction> {
  const { AddressLookupTableAccount, PublicKey, TransactionInstruction, TransactionMessage, VersionedTransaction } = await import('@solana/web3.js')
  const { Buffer } = await import('buffer')
  const budget = (kind: number, size: number, value: number) => {
    const data = Buffer.alloc(1 + size)
    data[0] = kind
    data.writeUInt32LE(value, 1)
    return new TransactionInstruction({ programId: new PublicKey(BUDGET), keys: [], data })
  }
  const wrap = (ix: TransactionInstructionType, tables: AddressLookupTableAccountType[] = []) => new VersionedTransaction(new TransactionMessage({ payerKey: new PublicKey(a.from), recentBlockhash: blockhash, instructions: [budget(2, 4, UNITS), budget(3, 8, UNIT_PRICE), ix] }).compileToV0Message(tables))
  if (q.most !== undefined) {
    if (!record || !viaCircle(a)) throw new BridgeError('This transfer can’t go through Circle.')
    return wrap(await burnIx(a.from, a.network.id, a.to, a.amount, q.most, record))
  }
  const ask = q.instruction
  if (!ask) throw new BridgeError('The quote is incomplete.')
  const read = q.tables.length ? await accounts(q.tables) : []
  const tables = read.flatMap((t, i) => (t ? [new AddressLookupTableAccount({ key: new PublicKey(q.tables[i]), state: AddressLookupTableAccount.deserialize(Buffer.from(t.data[0], 'base64')) })] : []))
  const deposit = new TransactionInstruction({ programId: new PublicKey(ask.programId), keys: ask.keys.map(k => ({ pubkey: new PublicKey(k.pubkey), isSigner: k.isSigner, isWritable: k.isWritable })), data: Buffer.from(ask.data, 'hex') })
  return wrap(deposit, tables)
}

/** The transfer, tried out on Solana. Nothing is signed. `cost` is the SOL it takes besides what's sent; `record` has to sign too. */
export async function trial(a: Ask, q: Quote): Promise<{ tx: VersionedTransaction; until: number; cost: bigint; record?: Keypair }> {
  const record = q.most === undefined ? undefined : (await import('@solana/web3.js')).Keypair.generate()
  const [{ value }, [usdc]] = await Promise.all([rpc<{ value: { blockhash: string; lastValidBlockHeight: number } }>('getLatestBlockhash', [{ commitment: 'confirmed' }]), tokenAccounts(a.from, USDC)])
  const tx = await build(a, q, value.blockhash, record?.publicKey), watch = [a.from, usdc, ...(record ? [record.publicKey.toBase58()] : [])]
  const [before, run] = await Promise.all([accounts(watch), simulate(tx, watch)])
  const problem = judge(a, before, run.accounts ?? [], run.err)
  if (problem) throw new BridgeError(problem)
  const spent = BigInt(before[0]?.lamports ?? 0) - BigInt(run.accounts?.[0]?.lamports ?? 0)
  return { tx, until: value.lastValidBlockHeight, cost: spent - (a.give === 'SOL' ? a.amount : 0n), ...(record ? { record } : {}) }
}

export type Step = 'checking' | 'signing' | 'sending'
export type Sent = { /** Relay's number for it. Empty through Circle, which goes by the signature. */ id: string; signature: string }
/** Quotes afresh, checks, signs and sends. `agreed` is the quote the person was shown: no less may arrive. */
export async function bridge(wallet: Signer & { made?: boolean }, a: Ask, agreed: Quote, ask: AskRelay, onStep: (s: Step) => void): Promise<Sent> {
  if (wallet.address !== a.from) throw new BridgeError('Your wallet changed. Start again.')
  if (wallet.made && !signedInLately()) throw new BridgeError('For your safety, sign in again before bridging.')
  onStep('checking')
  let q = agreed
  // Circle keeps at most what the person agreed to, so that quote is used as long as it still covers today's fee.
  if (agreed.most !== undefined) { if ((await feeNow(a.network.id, a.amount)) > agreed.most) throw new BridgeError('Circle’s fee rose since your quote, so nothing was sent. Review it again.') } else q = await getQuote(a, ask)
  if (q.minOut < agreed.minOut) throw new BridgeError('The price moved since your quote, so nothing was sent. Review it again.')
  const { tx, until, record } = await trial(a, q)
  onStep('signing')
  let signed = await wallet.sign(tx.serialize())
  const [{ VersionedTransaction }, { Buffer }, { base58 }] = await Promise.all([import('@solana/web3.js'), import('buffer'), import('../../../api/_solCore')])
  const back = VersionedTransaction.deserialize(signed), first = back.signatures[0]
  if (!first || first.every(b => b === 0)) throw new BridgeError('Your wallet didn’t sign the transfer. Nothing was sent.')
  // Circle's record signs after the wallet, over exactly what the wallet signed.
  if (record) { back.sign([record]); signed = back.serialize() }
  onStep('sending')
  const signature = base58(first), end = await follow(Buffer.from(signed).toString('base64'), signature, until)
  if (end === 'failed') throw new BridgeError('Solana turned the transfer down. Your coins didn’t move.')
  if (end === 'expired') throw new BridgeError('The transfer didn’t reach Solana in time. Your coins didn’t move; try again.')
  if (end === 'unknown') throw new BridgeError(`Solana hasn’t confirmed the transfer yet, and it may still go through. Look it up before trying again: ${signature}`)
  return { id: q.id, signature }
}

/** Where a transfer is, as Relay tells it. */
export function readStatus(j: { status?: string; txHashes?: string[] } | null): Delivery {
  const tx = j?.txHashes?.find(h => /^0x[0-9a-f]{64}$/i.test(h))
  return { state: j?.status === 'success' ? 'arrived' : j?.status === 'refund' || j?.status === 'refunded' ? 'refunded' : j?.status === 'failure' ? 'failed' : 'waiting', ...(tx ? { tx } : {}) }
}
export async function delivery(sent: Sent): Promise<Delivery> {
  if (!sent.id) return circleDelivery(sent.signature)
  const res = await fetch(`${API}/intents/status/v3?requestId=${sent.id}`, { cache: 'no-store', signal: AbortSignal.timeout(10_000) })
  return readStatus(await res.json().catch(() => null))
}

const LAST = 'solsense:bridge'
export type Last = Sent & { text: string; network: number; at: number }
export const keepLast = (l: Last | null) => { try { if (l) localStorage.setItem(LAST, JSON.stringify(l)); else localStorage.removeItem(LAST) } catch { /* private browsing */ } }
export const readLast = (): Last | null => { try { const l = JSON.parse(localStorage.getItem(LAST) ?? 'null') as Last | null; return l && typeof l.id === 'string' && typeof l.text === 'string' && NETWORKS.some(n => n.id === l.network) ? l : null } catch { return null } }
export { SOL_MINT }
