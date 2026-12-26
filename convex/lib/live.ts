// Real trades for agents: what may be signed, what a trade really cost and made, and ArcSense's share. No network and no
// Convex in here, so every rule can be tested. All amounts are lamports unless a name says SOL.
import { FEE_WALLET } from './claim'
import { LIMITS, PROFIT_FEE } from './agents'
import { SOL_MINT } from './market'

export const SYSTEM = '11111111111111111111111111111111'
export const BUDGET = 'ComputeBudget111111111111111111111111111111'
export const ATA = 'ATokenGPvbdGVxr1b2hvZbsiqW5xWH25efTNsLJA8knL'
export const JUPITER = 'JUP6LkbZbjS1jKKwapdHNy74zcZ3tLUZoi5QNyVTaV4'
export const TOKEN = 'TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA'
export const TOKEN_2022 = 'TokenzQdBNbLqP5VEhdkAS6EPFLC1PHnBqCXEpPxuEb'

/** The smallest real trade, in SOL. Under it, network costs eat the 10% the agents aim for. */
export const SMALLEST_LIVE = 0.004
/** SOL a trading wallet keeps for network costs, and so it can always sell. */
export const KEEP = 0.012
/** Agents one trading wallet may follow with real money, and how many may be followed at once by everybody. */
export const PER_WALLET = 3
export const EVERYBODY = 40
/** A buy that hasn't happened this long after the agent's is dropped: the price has moved on. */
export const LATE = 100_000
/** With no fresh prices for this long, nobody is watching the real trades, so they're sold. */
export const BLIND = 15 * 60_000

// ── What Privy lets ArcSense's key sign ──────────────────────────────

type Rule = { name: string; method: 'signTransaction'; conditions: { field_source: string; field: string; operator: 'eq' | 'in'; value: string | string[] }[]; action: 'ALLOW' }
/**
 * The rules on one trading wallet. Whatever they don't allow, Privy refuses: SOL can only go to the wallet's own wrapping
 * account (`wrapped`, how Solana swaps SOL) or to ArcSense's fee wallet, and coins can only move through Jupiter.
 */
export function policyOf(wallet: string, wrapped: string): { version: '1.0'; name: string; chain_type: 'solana'; rules: Rule[] } {
  const allow = (name: string, field_source: string, field: string, value: string | string[]): Rule => ({ name, method: 'signTransaction', conditions: [{ field_source, field, operator: Array.isArray(value) ? 'in' : 'eq', value }], action: 'ALLOW' })
  return {
    version: '1.0', name: 'ArcSense agent trading', chain_type: 'solana',
    rules: [
      allow('Swaps through Jupiter', 'solana_program_instruction', 'programId', [BUDGET, ATA, JUPITER]),
      allow('SOL to itself or the ArcSense fee', 'solana_system_program_instruction', 'Transfer.to', [wrapped, FEE_WALLET]),
      allow('Wrapping SOL', 'solana_token_program_instruction', 'instructionName', ['SyncNative']),
      allow('Closing accounts into itself', 'solana_token_program_instruction', 'CloseAccount.destination', wallet),
    ],
  }
}

// ── Checking a swap before it's signed ───────────────────────────────

export type Shape = { feePayer: string; signers: string[]; instructions: { program: string; accounts: string[]; data: Uint8Array }[] }
const u64 = (d: Uint8Array, at: number) => (d.length >= at + 8 ? new DataView(d.buffer, d.byteOffset, d.length).getBigUint64(at, true) : -1n)

/** Why Jupiter's transaction isn't just this swap, or null. Stricter than Privy's rules: ArcSense checks before it asks. */
export function swapProblem(s: Shape, wallet: string, wrapped: string, solIn: bigint): string | null {
  if (s.feePayer !== wallet || s.signers.length !== 1) return 'someone else would sign it too'
  let swaps = 0, moved = 0n
  for (const { program, accounts, data } of s.instructions) {
    if (program === BUDGET) continue
    // Opening a coin account: who pays, the account, whose it is.
    if (program === ATA) { if (accounts[2] !== wallet) return 'it would open an account for someone else'; continue }
    if (program === JUPITER) { if (!accounts.includes(wallet)) return 'the swap isn’t for this wallet'; swaps++; continue }
    if (program === SYSTEM) {
      // Transfer: [2, 0, 0, 0] and the amount; from, to.
      if (data.length !== 12 || data[0] !== 2 || accounts[0] !== wallet || accounts[1] !== wrapped) return 'it would send SOL somewhere else'
      moved += u64(data, 4)
      continue
    }
    if (program === TOKEN || program === TOKEN_2022) {
      if (data[0] === 17) continue
      // CloseAccount: account, where its SOL goes, owner.
      if (data[0] === 9 && accounts[1] === wallet) continue
      return 'it would do more with the coins than swap them'
    }
    return 'it uses a program ArcSense doesn’t know'
  }
  if (swaps !== 1) return 'it isn’t one swap'
  return moved > solIn ? 'it would use more SOL than the trade' : null
}

// ── What really happened, from Solana's own record ───────────────────

type Balance = { owner?: string; mint?: string; uiTokenAmount?: { amount?: string } }
export type Landed = { meta: { err: unknown; preBalances: number[]; postBalances: number[]; preTokenBalances?: Balance[] | null; postTokenBalances?: Balance[] | null } | null }
/** How much SOL and how many coins a landed transaction moved for the wallet that paid for it. Every cost is inside `sol`. */
export function movedBy(tx: Landed, wallet: string, mint: string): { failed: boolean; sol: number; units: bigint } {
  const m = tx.meta
  if (!m) throw new Error('Solana sent the transaction without its results')
  const held = (list: Balance[] | null | undefined) => (list ?? []).filter(b => b.owner === wallet && b.mint === mint).reduce((n, b) => n + BigInt(b.uiTokenAmount?.amount ?? '0'), 0n)
  return { failed: m.err !== null && m.err !== undefined, sol: m.postBalances[0] - m.preBalances[0], units: held(m.postTokenBalances) - held(m.preTokenBalances) }
}

// ── ArcSense's share ─────────────────────────────────────────────────

/** Network cost of the last transaction of a trade: it closes the coin's account and pays the fee. */
export const LAST_UNITS = 40_000
export const LAST_PRICE = 100_000
export const LAST_COST = 5_000 + Math.ceil((LAST_UNITS * LAST_PRICE) / 1e6)

/**
 * The end of a trade. `spent` is everything the buy took, `got` everything the sale brought, `back` the deposit that
 * comes back when the coin's account closes. The fee is 5% of what's left after every cost, and nothing on a loss.
 */
export function finish(spent: number, got: number, back: number): { fee: number; kept: number; percent: number; won: boolean; last: boolean } {
  // Closing brings more than it costs, or a fee is due: only then is there a last transaction.
  const before = got + back - spent, profit = before - LAST_COST
  const fee = profit > 0 ? Math.floor((profit * PROFIT_FEE) / 100) : 0
  const last = fee > 0 || back > LAST_COST
  const kept = last ? profit - fee : got - spent
  return { fee, kept, percent: spent > 0 ? (kept / spent) * 100 : 0, won: kept > 0, last }
}

/** How far a sale may fill under its quote, in 1/100 of a percent. Each failed try allows more: getting out matters most. */
export const sellSlippage = (tries: number) => [300, 500, 1_000, 1_500][Math.min(tries, 3)]
export const BUY_SLIPPAGE = 300
/** Milliseconds until the next try. */
export const wait = (tries: number) => Math.min(10 * 60_000, 8_000 * 2 ** Math.min(tries, 7))
/** A buy whose quote is worth this much less than what goes in isn't made. */
export const MOST_LOST = 0.05

/** What an open real trade is worth now, in SOL: what went in, moved as far as the agent's own price has. */
export const worthNow = (t: { sol: number; price: number }, price: number | undefined) => t.sol * ((price ?? t.price) / t.price) * 0.985

/** Why a real budget can't start, or null. */
export function startProblem(sol: number, size: number, free: number): string | null {
  if ((sol * size) / 100 < SMALLEST_LIVE) return `This agent puts ${size}% into each trade. With this much money that’s too small to be worth the network costs. Start with more.`
  if (free < sol) return `Your trading wallet needs ${(sol - Math.max(0, free)).toFixed(3)} SOL more. It also keeps ${KEEP} SOL for network costs.`
  return null
}

// ── Privy's request signature ────────────────────────────────────────

/** JSON with its keys in order (RFC 8785), for the plain text, numbers and lists ArcSense sends. */
export function ordered(v: unknown): string {
  if (Array.isArray(v)) return `[${v.map(ordered).join(',')}]`
  if (v && typeof v === 'object') return `{${Object.entries(v).filter(([, x]) => x !== undefined).sort(([a], [b]) => (a < b ? -1 : 1)).map(([k, x]) => `${JSON.stringify(k)}:${ordered(x)}`).join(',')}}`
  return JSON.stringify(v)
}

export { FEE_WALLET, LIMITS, SOL_MINT }
