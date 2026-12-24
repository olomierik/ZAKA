// Sending SOL or a coin out of the visitor's wallet, to any Solana wallet they name.
//
// SOLSENSE builds the transfer itself: at most four instructions, no programs but Solana's own. Before the wallet signs,
// the address must be one that can hold coins, and a trial run on Solana must take exactly the amount, plus fees, and
// deliver it. A signed transfer is sent again only as the same signed bytes, so it can land once at most.
import type { VersionedTransaction } from '@solana/web3.js'
import { SOL_MINT } from '../../../convex/lib/market'
import { accounts, readMint, rpc, simulate, tokenAccounts, tokenAmount, TOKEN, TOKEN_2022, type Account } from './chain'
import { accountState } from './account'
import type { Signer } from './swap'

const SYSTEM = '11111111111111111111111111111111'
const ATA = 'ATokenGPvbdGVxr1b2hvZbsiqW5xWH25efTNsLJA8knL'
const BUDGET = 'ComputeBudget111111111111111111111111111111'
/** Room for the transfer and a new token account, at a price that lands when Solana is busy. */
const UNITS = 150_000
const UNIT_PRICE = 100_000
/** What a transfer costs in network fees: Solana's 5,000 lamports and the priority fee above. */
export const FEE = 5_000n + BigInt(Math.ceil((UNITS * UNIT_PRICE) / 1e6))
/** A wallet must hold nothing, or at least this much (Solana's rent rule). Solana can lower it, so it's asked. */
export const rentFloor = () => rpc<number>('getMinimumBalanceForRentExemption', [0]).then(BigInt, () => 890_880n)
/** The most SOL a coin transfer may cost: its fee, and opening the coin's account at the other end. */
export const MAX_COST = 10_000_000n

/** An error whose message is written for the person withdrawing. */
export class WithdrawError extends Error {}

export type Plan = {
  from: string
  to: string
  mint: string
  amount: bigint
  decimals: number
  /** The coin's token program; empty for SOL. */
  program: string
}

/** A wallet Privy made signs without a pop-up, so a withdrawal needs a sign-in this recent: finding the page open isn't enough. */
export const FRESH_MS = 15 * 60_000
export const signedInLately = (now = Date.now(), at = accountState().signedInAt) => at > 0 && now >= at && now - at <= FRESH_MS

/** Why coins can't be sent to an address, or null. `account` is what Solana holds there, `onCurve` whether a key can own it. */
export function addressProblem(to: string, from: string, onCurve: boolean, account: Pick<Account, 'owner'> | null): string | null {
  if (to === from) return 'That’s this wallet’s own address.'
  if (account && (account.owner === TOKEN || account.owner === TOKEN_2022)) return 'That’s a coin’s address, not a wallet. Anything sent there would be lost.'
  if (!onCurve || (account && account.owner !== SYSTEM)) return 'That address belongs to a program, not a wallet. Anything sent there could be lost.'
  return null
}

/** Checks an address with Solana. `fresh` means nothing has ever been there. */
export async function checkAddress(to: string, from: string): Promise<{ fresh: boolean }> {
  const { PublicKey } = await import('@solana/web3.js')
  let key
  try { key = new PublicKey(to) } catch { throw new WithdrawError('That isn’t a Solana address. Check that all of it was copied.') }
  const [account] = await accounts([to])
  const problem = addressProblem(to, from, PublicKey.isOnCurve(key.toBytes()), account)
  if (problem) throw new WithdrawError(problem)
  return { fresh: !account }
}

/** Why an amount can't be sent, or null. */
export function amountProblem(p: Pick<Plan, 'mint' | 'amount'>, sol: bigint, coin: bigint, fresh: boolean, floor: bigint): string | null {
  if (p.amount <= 0n) return 'Enter an amount.'
  if (p.mint !== SOL_MINT) {
    if (p.amount > coin) return 'You don’t have that much.'
    return sol < FEE ? 'You need a little SOL in this wallet for the network fee.' : null
  }
  const left = sol - p.amount - FEE
  const least = `${(Math.ceil(Number(floor) / 1e5) / 1e4).toFixed(4)} SOL`
  if (left < 0n) return p.amount > sol ? 'You don’t have that much SOL.' : 'Leave a little SOL for the network fee, or press Max.'
  if (left > 0n && left < floor) return `Solana doesn’t allow a balance that small to stay behind. Press Max, or leave at least ${least}.`
  if (fresh && p.amount < floor) return `That address is new, so its first transfer must be at least ${least}.`
  return null
}
/** The most SOL that can be sent. */
export const maxSol = (sol: bigint) => (sol > FEE ? sol - FEE : 0n)

export async function planOf(from: string, to: string, mint: string, amount: bigint): Promise<Plan> {
  if (mint === SOL_MINT) return { from, to, mint, amount, decimals: 9, program: '' }
  const m = await readMint(mint)
  return { from, to, mint, amount, decimals: m.decimals, program: m.token2022 ? TOKEN_2022 : TOKEN }
}

const u64 = (n: bigint) => { const b = new Uint8Array(8); new DataView(b.buffer).setBigUint64(0, n, true); return b }
const u32 = (n: number) => { const b = new Uint8Array(4); new DataView(b.buffer).setUint32(0, n, true); return b }

/** The transfer, unsigned. */
export async function build(p: Plan, blockhash: string): Promise<VersionedTransaction> {
  const { PublicKey, TransactionInstruction, TransactionMessage, VersionedTransaction } = await import('@solana/web3.js')
  const { Buffer } = await import('buffer')
  const key = (s: string) => new PublicKey(s)
  const ix = (program: string, keys: [string, 's' | 'w' | 'sw' | ''][], ...data: Uint8Array[]) => new TransactionInstruction({
    programId: key(program), data: Buffer.concat(data),
    keys: keys.map(([k, how]) => ({ pubkey: key(k), isSigner: how.includes('s'), isWritable: how.includes('w') })),
  })
  const list = [ix(BUDGET, [], Uint8Array.of(2), u32(UNITS)), ix(BUDGET, [], Uint8Array.of(3), u64(BigInt(UNIT_PRICE)))]
  if (p.mint === SOL_MINT) {
    list.push(ix(SYSTEM, [[p.from, 'sw'], [p.to, 'w']], u32(2), u64(p.amount)))
  } else {
    const at = p.program === TOKEN ? 0 : 1
    const source = (await tokenAccounts(p.from, p.mint))[at], target = (await tokenAccounts(p.to, p.mint))[at]
    // Opens the coin's account at the other end if there isn't one, then moves the coins (TransferChecked).
    list.push(ix(ATA, [[p.from, 'sw'], [target, 'w'], [p.to, ''], [p.mint, ''], [SYSTEM, ''], [p.program, '']], Uint8Array.of(1)))
    list.push(ix(p.program, [[source, 'w'], [p.mint, ''], [target, 'w'], [p.from, 's']], Uint8Array.of(12), u64(p.amount), Uint8Array.of(p.decimals)))
  }
  return new VersionedTransaction(new TransactionMessage({ payerKey: key(p.from), recentBlockhash: blockhash, instructions: list }).compileToV0Message())
}

/** The accounts a trial run is judged by: both wallets, then both accounts for the coin. */
export async function touched(p: Plan): Promise<string[]> {
  if (p.mint === SOL_MINT) return [p.from, p.to]
  const at = p.program === TOKEN ? 0 : 1
  return [p.from, p.to, (await tokenAccounts(p.from, p.mint))[at], (await tokenAccounts(p.to, p.mint))[at]]
}

type Seen = (Pick<Account, 'lamports' | 'data'> | null)[]
/** Why a trial run isn't the transfer asked for, or what the other end receives. */
export function judge(p: Plan, before: Seen, after: Seen, err: unknown, logs: string[]): { problem: string } | { gets: bigint } {
  if (err) {
    const text = JSON.stringify(err) + logs.join(' ')
    if (/insufficient lamports|InsufficientFundsForRent|insufficient funds for/i.test(text)) return { problem: 'There isn’t enough SOL in this wallet for the network fees.' }
    if (/insufficient funds/i.test(text)) return { problem: 'You don’t have that much.' }
    if (/frozen/i.test(text)) return { problem: 'This coin’s creator has frozen it in your wallet, so it can’t be moved.' }
    return { problem: 'Solana would turn this transfer down, so it wasn’t sent. Some coins don’t allow transfers.' }
  }
  const sol = (l: Seen, i: number) => BigInt(l[i]?.lamports ?? 0)
  const coin = (l: Seen, i: number) => tokenAmount(l[i]?.data[0])
  const cost = sol(before, 0) - sol(after, 0)
  if (p.mint === SOL_MINT) {
    if (cost > p.amount + FEE) return { problem: 'This transfer would cost more SOL than it should, so it wasn’t sent.' }
    const gets = sol(after, 1) - sol(before, 1)
    return gets === p.amount ? { gets } : { problem: 'This transfer wouldn’t deliver the full amount, so it wasn’t sent.' }
  }
  if (cost > MAX_COST) return { problem: 'This transfer would cost more SOL than it should, so it wasn’t sent.' }
  if (coin(before, 2) - coin(after, 2) !== p.amount) return { problem: 'This transfer would take a different amount than you entered, so it wasn’t sent.' }
  // Less arrives when the coin itself charges a fee on transfers; the person sees how much before they agree.
  const gets = coin(after, 3) - coin(before, 3)
  return gets > 0n && gets <= p.amount ? { gets } : { problem: 'This transfer wouldn’t arrive, so it wasn’t sent.' }
}

type Blockhash = { value: { blockhash: string; lastValidBlockHeight: number } }

/** Builds the transfer and tries it out on Solana. Nothing is signed. */
export async function trial(p: Plan): Promise<{ tx: VersionedTransaction; gets: bigint; cost: bigint; until: number }> {
  const [{ value }, addresses] = await Promise.all([rpc<Blockhash>('getLatestBlockhash', [{ commitment: 'confirmed' }]), touched(p)])
  const tx = await build(p, value.blockhash)
  const before = await accounts(addresses)
  const run = await simulate(tx, addresses)
  const seen = judge(p, before, run.accounts ?? [], run.err, run.logs ?? [])
  if ('problem' in seen) throw new WithdrawError(seen.problem)
  const cost = BigInt(before[0]?.lamports ?? 0) - BigInt(run.accounts?.[0]?.lamports ?? 0) - (p.mint === SOL_MINT ? p.amount : 0n)
  return { tx, gets: seen.gets, cost, until: value.lastValidBlockHeight }
}

export type Step = 'checking' | 'signing' | 'sending'
type Status = { value: ({ err: unknown; confirmationStatus?: string } | null)[] }

/** Follows signed bytes until Solana confirms them or they can no longer land. */
export async function deliver(signed: string, signature: string, until: number, ask: typeof rpc = rpc, wait = (ms: number) => new Promise(r => setTimeout(r, ms))): Promise<void> {
  const send = () => ask<string>('sendTransaction', [signed, { encoding: 'base64', skipPreflight: true, maxRetries: 0 }])
  for (let i = 0; i < 90; i++) {
    await send().catch(e => console.warn('transfer not taken, trying again', e))
    await wait(2_000)
    const status = await ask<Status>('getSignatureStatuses', [[signature], { searchTransactionHistory: i > 5 }]).then(r => r.value[0], () => undefined)
    if (status?.err) throw new WithdrawError('Solana turned the transfer down. Your coins didn’t move.')
    if (status && status.confirmationStatus !== 'processed') return
    // Only a clear "never seen", after the last block that could take it, means it didn't happen.
    if (status === null && i % 5 === 4 && (await ask<number>('getBlockHeight', [{ commitment: 'finalized' }]).catch(() => 0)) > until) {
      const last = await ask<Status>('getSignatureStatuses', [[signature], { searchTransactionHistory: true }]).then(r => r.value[0], () => undefined)
      if (last === null) throw new WithdrawError('The transfer didn’t reach Solana in time. Your coins didn’t move; try again.')
      if (last && !last.err) return
    }
  }
  throw new WithdrawError(`Solana hasn’t confirmed the transfer yet, and it may still go through. Look it up before trying again: ${signature}`)
}

/** Checks, signs and sends one withdrawal. `agreed` is what the person was told would arrive. */
export async function withdraw(wallet: Signer & { made?: boolean }, p: Plan, agreed: bigint, onStep: (s: Step) => void): Promise<string> {
  if (wallet.address !== p.from) throw new WithdrawError('Your wallet changed. Start again.')
  if (wallet.made && !signedInLately()) throw new WithdrawError('For your safety, sign in again before withdrawing.')
  onStep('checking')
  await checkAddress(p.to, p.from)
  const { tx, gets, until } = await trial(p)
  if (gets < agreed) throw new WithdrawError('Less would arrive than you agreed to, so nothing was sent. Review it again.')
  onStep('signing')
  const signed = await wallet.sign(tx.serialize())
  const [{ VersionedTransaction }, { Buffer }, { base58 }] = await Promise.all([import('@solana/web3.js'), import('buffer'), import('../../../api/_solCore')])
  const signature = VersionedTransaction.deserialize(signed).signatures[0]
  if (!signature || signature.every(b => b === 0)) throw new WithdrawError('Your wallet didn’t sign the transfer. Nothing was sent.')
  onStep('sending')
  const id = base58(signature)
  await deliver(Buffer.from(signed).toString('base64'), id, until)
  return id
}
