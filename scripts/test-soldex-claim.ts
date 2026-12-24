// SOL Finder, offline: what may be claimed, the transactions that claim it, and refusing anything that isn't the claim.
//   bun scripts/test-soldex-claim.ts
import { Keypair, VersionedTransaction } from '@solana/web3.js'
import { Buffer } from 'buffer'
import { PROGRAMS, WSOL } from '../api/_solCore'
import { claimOf, find, MOST, needed, type Claim, type RawAccount } from '../convex/lib/claim'
import { TOKEN, TOKEN_2022 } from '../src/soldex/lib/chain'
import { afterFees, build, ClaimError, FEE, PER_TX, prepare, rounds, split, total } from '../src/soldex/lib/claim'
import { shapeOf } from '../src/soldex/lib/swap'

let fails = 0
const check = (ok: boolean, msg: string) => { if (!ok) fails++; console.log(ok ? '  ✓' : '  ✗', msg) }
const same = (got: unknown, want: unknown, msg: string) => { const ok = JSON.stringify(got) === JSON.stringify(want); check(ok, ok ? msg : `${msg} (got ${JSON.stringify(got)}, want ${JSON.stringify(want)})`) }

const me = Keypair.generate().publicKey, other = Keypair.generate().publicKey, coin = Keypair.generate().publicKey
const owner = me.toBase58()
// What Solana asked on 2026-12-24 for an account with no data, and what it asked before September.
const NOW = 329_600, OLD = 2_039_280
const BLOCK = 'So11111111111111111111111111111111111111112'

type Over = { amount?: bigint; lamports?: number; state?: number; closer?: typeof other; mint?: Buffer; owner?: typeof other; program?: string; tail?: number[] }
const account = (o: Over = {}): RawAccount => {
  const b = Buffer.alloc(165 + (o.tail ? 1 + o.tail.length : 0))
  ;(o.mint ?? coin.toBuffer()).copy(b, 0)
  ;(o.owner ?? me).toBuffer().copy(b, 32)
  b.writeBigUInt64LE(o.amount ?? 0n, 64)
  b[108] = o.state ?? 1
  if (o.closer) { b.writeUInt32LE(1, 129); o.closer.toBuffer().copy(b, 133) }
  if (o.tail) { b[165] = 2; Buffer.from(o.tail).copy(b, 166) }
  return { pubkey: Keypair.generate().publicKey.toBase58(), account: { lamports: o.lamports ?? OLD, data: [b.toString('base64'), 'base64'], owner: o.program ?? PROGRAMS.token } }
}
const seen = (o: Over) => { const c = claimOf(account(o), owner, NOW); return c && [c.how, c.lamports] }

console.log('what can be claimed')
same([needed(165, NOW), needed(0, NOW)], [754_475, 329_600], 'the deposit follows Solana’s own number')
same(seen({}), ['close', OLD], 'an empty account gives back everything in it')
same(seen({ amount: 5n }), ['spare', OLD - 754_475], 'one with coins gives back only the extra, and stays')
same([seen({ amount: 5n, lamports: 754_475 }), seen({ amount: 5n, lamports: 760_000 })], [null, null], 'a new account, or a few lamports over, has nothing to claim')
same([seen({ state: 2 }), seen({ closer: other })], [['spare', OLD - 754_475], ['spare', OLD - 754_475]], 'an empty account that’s frozen, or that someone else may close, isn’t closed')
same([seen({ mint: Buffer.from(coin.toBuffer()), owner: other })], [null], 'someone else’s account is left out')
const { PublicKey } = await import('@solana/web3.js')
const wsol = new PublicKey(WSOL).toBuffer()
same([seen({ mint: wsol, amount: 9n, lamports: 5_000_000 }), seen({ mint: wsol })], [null, ['close', OLD]], 'wrapped SOL is never touched unless it’s empty')
const fee = (held: number) => [2, 0, 8, 0, held, 0, 0, 0, 0, 0, 0, 0]
const p = PROGRAMS.token2022
same([seen({ program: p, tail: [7, 0, 0, 0] }), seen({ program: p, tail: fee(0) })], [['close', OLD], ['close', OLD]], 'a newer coin’s empty account closes too')
same([seen({ program: p, tail: [7, 0, 0, 0, ...fee(3)] })?.[0], seen({ program: p, tail: [5, 0, 1, 0, 0] })?.[0]], ['spare', 'spare'], 'unless it holds back fees or a private balance')

const f = find([account(), account({ amount: 5n }), account({ amount: 5n, lamports: 754_475 }), account({ lamports: 754_475 })], owner, NOW)
same([f.accounts, f.empty, f.spare, f.claims.map(c => c.lamports)], [4, { count: 2, lamports: OLD + 754_475 }, { count: 1, lamports: OLD - 754_475 }, [OLD, OLD - 754_475, 754_475]], 'added up, largest first')
const many = find(Array.from({ length: MOST + 5 }, () => account()), owner, NOW)
same([many.claims.length, many.empty.count], [MOST, MOST + 5], 'a huge wallet claims its first 1,000')

console.log('the transactions')
const claims: Claim[] = Array.from({ length: PER_TX }, (_, i) => ({ account: Keypair.generate().publicKey.toBase58(), mint: coin.toBase58(), token2022: i % 2 === 1, how: i % 3 ? 'close' : 'spare', lamports: 1_000_000 + i }))
const tx = await build(claims, owner, BLOCK)
check(tx.serialize().length <= 700, `a full one leaves room for the wallet’s own checks (${tx.serialize().length} of 1,232 bytes)`)
const s = await shapeOf(tx)
same([s.feePayer, s.signers], [owner, [owner]], 'the wallet is the only signer')
check(s.instructions.slice(3).every((ix, i) => ix.accounts.length === 3 && ix.accounts[0] === claims[i].account && ix.accounts[1] === owner && ix.accounts[2] === owner), 'every one pays the wallet itself, and nobody else')
same(s.instructions.slice(3).map(ix => [ix.program, [...ix.data]]), claims.map(c => [c.token2022 ? TOKEN_2022 : TOKEN, [c.how === 'close' ? 9 : 38]]), 'closing and taking the extra are the only things asked for')
check(s.instructions.slice(0, 3).every(ix => ix.program.startsWith('ComputeBudget')) && s.instructions.length === PER_TX + 3, 'besides setting the network fee and limits')
const lots = (close: number, spare: number): Claim[] => Array.from({ length: close + spare }, (_, i) => ({ ...claims[0], account: String(i), how: i < close ? 'close' : 'spare' }))
same([rounds(lots(95, 15)), rounds(lots(0, 25)), rounds([])].map(r => r.map(x => x.map(t => `${t[0].how} ${t.length}`))), [[['close 10'], Array(5).fill('close 10'), ['close 10', 'close 10', 'close 10', 'close 5'], ['spare 10', 'spare 5']], [['spare 10'], ['spare 10', 'spare 5']], []], 'one small approval first, and the two kinds never together')
check(rounds(lots(95, 15)).flat().every(t => new Set(t.map(c => c.how)).size === 1) && rounds(lots(95, 15)).flat(2).length === 110, 'and nothing is left out')
same([split([1, 2, 3, 4, 5], 2), afterFees(claims), afterFees([{ ...claims[0], lamports: 10 }])], [[[1, 2], [3, 4], [5]], total(claims) - 2 * FEE, 0], 'shares and fees')

console.log('trying them out first')
const three = claims.slice(0, 3)
const run = (script: { err: unknown; short?: number }[]) => {
  const sizes: number[] = []
  let i = 0
  return { sizes, run: async (t: VersionedTransaction) => { const n = t.message.compiledInstructions.length - 3; sizes.push(n); const step = script[Math.min(i++, script.length - 1)]; const left = three.filter(c => t.message.staticAccountKeys.some(k => k.toBase58() === c.account)); return { err: step.err, gained: total(left) - FEE - (step.short ?? 0) } } }
}
const thrown = async (x: Promise<unknown>) => { try { await x; return '' } catch (e) { return e instanceof ClaimError ? e.message : `not a ClaimError: ${e}` } }
const good = run([{ err: null }])
same((await prepare(three, owner, BLOCK, good.run))?.claims.length, 3, 'a trial that returns the SOL passes')
const bad = run([{ err: { InstructionError: [4, { Custom: 11 }] } }, { err: null }])
const kept = await prepare(three, owner, BLOCK, bad.run)
same([kept?.claims.map(c => c.account), bad.sizes], [[three[0].account, three[2].account], [3, 2]], 'an account Solana won’t let go is left out, and the rest tried again')
same(await prepare(three, owner, BLOCK, run([{ err: { InstructionError: [3, 'x'] } }]).run), null, 'none left: nothing to sign')
check(/less than expected/.test(await thrown(prepare(three, owner, BLOCK, run([{ err: null, short: 1 }]).run))), 'one lamport short is stopped')
check(/little SOL first/.test(await thrown(prepare(three, owner, BLOCK, run([{ err: 'InsufficientFundsForFee' }]).run))) && /turned this down/.test(await thrown(prepare(three, owner, BLOCK, run([{ err: 'BlockhashNotFound' }]).run))), 'an empty wallet and other refusals are said in words')

console.log(fails ? `\n${fails} failed` : '\nall passed')
process.exit(fails ? 1 : 0)
