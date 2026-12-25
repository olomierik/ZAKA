// Reading SOL Finder's claims off Solana, for the analytics page.
import { FEE_PERCENT, FEE_WALLET, OLD_FEE_PERCENT } from './claim'

const BUDGET = 'ComputeBudget111111111111111111111111111111'
const TOKENS = ['TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA', 'TokenzQdBNbLqP5VEhdkAS6EPFLC1PHnBqCXEpPxuEb']

export type Claimed = { signature: string; wallet: string; lamports: number; fee: number; accounts: number; at: number }

type Instruction = { programId?: string; data?: string; parsed?: { type?: string; info?: Record<string, unknown> } }
export type RawTx = {
  blockTime?: number | null
  meta?: { err: unknown; fee: number; preBalances: number[]; postBalances: number[] } | null
  transaction: { message: { accountKeys: { pubkey: string; signer: boolean }[]; instructions: Instruction[] } }
}

/** CloseAccount (9) and WithdrawExcessLamports (38). Nodes that don't know the newer one give its bytes, in base58. */
const takesOut = (x: Instruction) => TOKENS.includes(x.programId ?? '') && (/^(closeAccount|withdrawExcessLamports)$/.test(x.parsed?.type ?? '') || (!x.parsed && (x.data === 'A' || x.data === 'f')))

/**
 * The claim a transaction made, or null when it isn't one. Each claim pays SOLSENSE its share, so someone else's shows up
 * on the fee wallet; the share has to match what came out, so an ordinary payment to that wallet isn't taken for a claim.
 */
export function toClaim(signature: string, tx: RawTx): Claimed | null {
  const { meta, transaction: { message } } = tx
  const wallet = message.accountKeys[0]?.pubkey
  if (!meta || meta.err || !wallet || !tx.blockTime) return null
  const accounts = message.instructions.filter(takesOut).length
  if (!accounts || !message.instructions.some(x => x.programId === BUDGET)) return null
  const lamports = meta.postBalances[0] - meta.preBalances[0]
  if (lamports <= 0) return null
  const fee = message.instructions.reduce((sum, x) => sum + (x.parsed?.type === 'transfer' && x.parsed.info?.destination === FEE_WALLET ? Number(x.parsed.info.lamports ?? 0) : 0), 0)
  if (wallet !== FEE_WALLET) {
    const out = lamports + fee + meta.fee
    if (![FEE_PERCENT, OLD_FEE_PERCENT].some(rate => Math.abs(fee - (out * rate) / 100) <= (out * rate * 0.02) / 100)) return null
  }
  return { signature, wallet, lamports, fee, accounts, at: tx.blockTime * 1000 }
}

/** The day a moment falls on, in UTC: 2026-12-24. */
export const dayOf = (at: number) => new Date(at).toISOString().slice(0, 10)
/** The random number a browser is counted by. */
export const isVisitor = (id: string) => /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/.test(id)
