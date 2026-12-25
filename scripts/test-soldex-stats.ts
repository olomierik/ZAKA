// The analytics page's reading of Solana, offline: what counts as a SOL Finder claim, and what doesn't.
//   bun scripts/test-soldex-stats.ts
import { FEE_WALLET } from '../convex/lib/claim'
import { appOf, dayOf, isVisitor, toClaim, type RawTx } from '../convex/lib/stats'

let fails = 0
const check = (ok: boolean, msg: string) => { if (!ok) fails++; console.log(ok ? '  ✓' : '  ✗', msg) }

const WALLET = 'F1GWmp725bKSEuMkc2sqiMyrzR3WqdbsGsmYoR1mpump', TOKEN = 'TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA', TOKEN_2022 = 'TokenzQdBNbLqP5VEhdkAS6EPFLC1PHnBqCXEpPxuEb'
const budget = { programId: 'ComputeBudget111111111111111111111111111111', data: 'x' }
const close = (programId = TOKEN) => ({ programId, parsed: { type: 'closeAccount', info: {} } })
const pay = (lamports: number, destination = FEE_WALLET) => ({ programId: '11111111111111111111111111111111', parsed: { type: 'transfer', info: { destination, lamports } } })
/** Ten closed accounts: 20,392,800 lamports out, 9,000 to the network, and the fee. */
const OUT = 20_392_800, NET = 9_000, FEE = Math.floor(OUT * 0.05)
const tx = (over: { ix?: RawTx['transaction']['message']['instructions']; wallet?: string; fee?: number; err?: unknown; gain?: number; time?: number | null } = {}): RawTx => {
  const fee = over.fee ?? FEE
  return {
    blockTime: over.time === undefined ? 1_798_127_000 : over.time,
    meta: { err: over.err ?? null, fee: NET, preBalances: [5_000_000, 0], postBalances: [5_000_000 + (over.gain ?? OUT - NET - fee), 0] },
    transaction: { message: { accountKeys: [{ pubkey: over.wallet ?? WALLET, signer: true }], instructions: over.ix ?? [budget, ...Array.from({ length: 10 }, () => close()), pay(fee)] } },
  }
}

console.log('claims')
const c = toClaim('sig', tx())
check(c?.wallet === WALLET && c.lamports === OUT - NET - FEE && c.fee === FEE && c.accounts === 10 && c.at === 1_798_127_000_000, 'a claim is read: who, how much reached them, our fee, how many accounts')
check(toClaim('sig', tx({ ix: [budget, close(TOKEN_2022), { programId: TOKEN, data: 'f' }, { programId: TOKEN_2022, data: 'A' }, pay(FEE)] }))?.accounts === 3, 'both token programs count, and surpluses a node gives only as bytes')
check(toClaim('sig', tx({ wallet: FEE_WALLET, fee: 0, ix: [budget, close()] }))?.wallet === FEE_WALLET, 'our own wallet’s claims are read though they pay no fee')

check(toClaim('sig', tx({ fee: Math.floor(OUT * 0.2) }))?.fee === Math.floor(OUT * 0.2), 'one from a page still open at the old 20% counts too')

const FRIEND = 'BWSoUNGXHiUSsVzExdsv5WMk73mPrG15ycJ1Srcj7gXs', HALF = Math.floor(FEE / 2)
const through = (theirs: number, ours: number, more: ReturnType<typeof pay>[] = []) => toClaim('sig', tx({ ix: [budget, close(), close(), pay(theirs, FRIEND), ...more, pay(ours)], gain: OUT - NET - theirs - ours }))
{
  const s = through(HALF, FEE - HALF)
  check(s?.sharer === FRIEND && s.shared === HALF && s.fee === FEE - HALF && s.lamports === OUT - NET - FEE && s.accounts === 2, 'one through a share link: who shared it, and what each side got')
  check(c !== null && !('sharer' in c), 'one without a link names no sharer')
}

console.log('not claims')
check(through(FEE, FEE) === null && through(HALF, HALF * 2) === null && through(1, FEE - 1) === null, 'a split SOL Finder doesn’t make')
check(through(HALF, FEE - HALF, [pay(5, TOKEN)]) === null, 'one that pays someone else as well')
check(toClaim('sig', tx({ fee: Math.floor(OUT * 0.1) })) === null, 'a share SOL Finder never charged')
check(toClaim('sig', tx({ err: { InstructionError: [3, 'x'] } })) === null, 'one that failed')
check(toClaim('sig', tx({ ix: [budget, pay(149_181_070)], gain: -149_190_070 })) === null, 'an ordinary payment to our wallet')
check(toClaim('sig', tx({ fee: 1, ix: [budget, close(), pay(1)] })) === null, 'closing accounts elsewhere and sending us a speck')
check(toClaim('sig', tx({ ix: [budget, close(), pay(FEE, WALLET)] })) === null, 'a fee paid to someone else')
check(toClaim('sig', tx({ ix: [close(), pay(FEE)] })) === null, 'one not built the way SOL Finder builds them')
check(toClaim('sig', tx({ ix: [budget, { programId: 'JUP6LkbZbjS1jKKwapdHNy74zcZ3tLUZoi5QNyVTaV4', data: 'A' }, pay(FEE)] })) === null, 'another program’s instruction with the same bytes')
check(toClaim('sig', { ...tx(), meta: null }) === null && toClaim('sig', tx({ time: null })) === null, 'one Solana hasn’t finished describing')

console.log('visitors')
check(isVisitor(crypto.randomUUID()), 'a browser’s random number is taken')
check(!isVisitor('') && !isVisitor(WALLET) && !isVisitor('someone@example.com') && !isVisitor(crypto.randomUUID().toUpperCase()), 'a wallet, an email or anything else is refused')
check(dayOf(Date.UTC(2026, 11, 24, 23, 59)) === '2026-12-24' && dayOf(Date.UTC(2026, 11, 25)) === '2026-12-25', 'days turn over at midnight UTC')

check(appOf('Phantom') === 'phantom' && appOf('OKX Wallet') === 'okx' && appOf('solsense') === 'solsense' && appOf('<b>anything else</b>') === 'other' && appOf('x'.repeat(5000) + 'phantom') === 'other', 'only wallet apps we know are counted by name')

console.log(fails ? `\n${fails} failed` : '\nall passed')
process.exit(fails ? 1 : 0)
