// SOL Finder, offline: what may be claimed, the transactions that claim it, and refusing anything that isn't the claim.
//   bun scripts/test-soldex-claim.ts
import { Keypair, VersionedTransaction } from '@solana/web3.js'
import { Buffer } from 'buffer'
import { PROGRAMS, WSOL } from '../api/_solCore'
import { claimOf, find, MOST, needed, type Claim, type RawAccount } from '../convex/lib/claim'
import { TOKEN, TOKEN_2022 } from '../src/soldex/lib/chain'
import { build, canReceive, claim, ClaimError, endOf, FEE, FEE_WALLET, net, NO_SOL, outcome, PER_SHARED_TX, PER_TX, prepare, rounds, share, sharerCut, split, total, without } from '../src/soldex/lib/claim'
import { linkOf, sharerFrom } from '../src/soldex/lib/sharer'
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
const claims: Claim[] = Array.from({ length: PER_TX.close }, (_, i) => ({ account: Keypair.generate().publicKey.toBase58(), mint: coin.toBase58(), token2022: i % 2 === 1, how: i % 3 ? 'close' : 'spare', lamports: 1_000_000 + i }))
const tx = await build(claims, owner, BLOCK)
check(tx.serialize().length <= 830, `a full one leaves room for the wallet’s own checks (${tx.serialize().length} of 1,232 bytes)`)
const s = await shapeOf(tx)
same([s.feePayer, s.signers], [owner, [owner]], 'the wallet is the only signer')
check(s.instructions.slice(3, -1).every((ix, i) => ix.accounts.length === 3 && ix.accounts[0] === claims[i].account && ix.accounts[1] === owner && ix.accounts[2] === owner), 'every account pays the wallet itself, and nobody else')
same(s.instructions.slice(3, -1).map(ix => [ix.program, [...ix.data]]), claims.map(c => [c.token2022 ? TOKEN_2022 : TOKEN, [c.how === 'close' ? 9 : 38]]), 'closing and taking the extra are the only things asked for')
check(s.instructions.slice(0, 3).every(ix => ix.program.startsWith('ComputeBudget')) && s.instructions.length === PER_TX.close + 4, 'besides setting the network fee and limits')
check(Buffer.from(s.instructions[2].data).readUInt32LE(1) >= 5_000_000, 'with room for the checks a wallet adds, which load a program of their own')
{
  const last = s.instructions[s.instructions.length - 1], d = Buffer.from(last.data)
  same([last.program, last.accounts, d.readUInt32LE(0), Number(d.readBigUInt64LE(4))], ['11111111111111111111111111111111', [owner, '9ZL4E7WLXx1c4Qxqmtd9E7VEhGVa13DoUu3Gw6CXrnrA'], 2, Math.floor(total(claims) / 20)], 'and SOLSENSE’s 5%, to its own wallet, last')
  same([(await shapeOf(await build(claims, FEE_WALLET, BLOCK))).instructions.length, share(claims, FEE_WALLET), net(claims, owner)], [PER_TX.close + 3, 0, total(claims) - share(claims, owner) - FEE], 'which that wallet doesn’t pay itself')
}
const friend = Keypair.generate().publicKey.toBase58()
{
  const some = claims.slice(0, PER_SHARED_TX.close), sharedTx = await build(some, owner, BLOCK, friend)
  const x = await shapeOf(sharedTx), pays = x.instructions.slice(-2).map(ix => [ix.program, ix.accounts, Number(Buffer.from(ix.data).readBigUInt64LE(4))])
  const all = Math.floor(total(some) / 20), half = Math.floor(all / 2)
  same(pays, [['11111111111111111111111111111111', [owner, friend], half], ['11111111111111111111111111111111', [owner, FEE_WALLET], all - half]], 'through a share link, half the fee goes to the sharer and half to SOLSENSE')
  same([x.signers, x.instructions.length, net(some, owner)], [[owner], some.length + 5, total(some) - all - FEE], 'and the claimer gets exactly what they would have without it')
  check(sharedTx.serialize().length <= 845, `in a transaction about as small (${sharedTx.serialize().length} bytes)`)
  same([sharerCut(some, owner, owner), sharerCut(some, owner, FEE_WALLET), sharerCut(some, FEE_WALLET, friend), sharerCut(some, owner)], [0, 0, 0, 0], 'your own link, the fee wallet’s, and the fee wallet’s own claims pay no sharer')
  same((await shapeOf(await build(some, owner, BLOCK, owner))).instructions.slice(-1).map(ix => [ix.accounts, Number(Buffer.from(ix.data).readBigUInt64LE(4))]), [[[owner, FEE_WALLET], all]], 'so the whole fee is SOLSENSE’s then')
}
console.log('whose link it was')
{
  const day = 86_400_000, kept = JSON.stringify({ address: friend, at: 1_000 })
  same([sharerFrom(`?ref=${friend}`, null, 0), sharerFrom(`?ref=${owner}`, kept, 2_000), sharerFrom('', kept, 1_000 + 29 * day), sharerFrom('', kept, 1_000 + 31 * day)], [friend, owner, friend, null], 'the newest link counts, for 30 days')
  same([sharerFrom('?ref=not-an-address', null, 0), sharerFrom(`?ref=${FEE_WALLET}`, kept, 2_000), sharerFrom('', '{broken', 0), sharerFrom('', '{"address":"x","at":1}', 2), sharerFrom('', null, 0)], [null, null, null, null, null], 'anything else is nobody’s')
  same([linkOf(friend), linkOf(FEE_WALLET), linkOf()], [`https://arcsense.site/claim?ref=${friend}`, 'https://arcsense.site/claim', 'https://arcsense.site/claim'], 'each wallet has its own link')
}
const lots = (close: number, spare: number): Claim[] => Array.from({ length: close + spare }, (_, i) => ({ ...claims[0], account: String(i), how: i < close ? 'close' : 'spare' }))
same([rounds(lots(30, 15)), rounds(lots(80, 15), true), rounds([])].map(r => r.map(x => x.map(t => `${t[0].how} ${t.length}`))), [[['close 12'], ['close 12'], ['close 6'], ['spare 10'], ['spare 5']], [Array(5).fill('close 12'), ['close 12', 'close 8'], ['spare 10', 'spare 5']], []], 'one transaction per approval, more only for wallets that don’t ask')
same(rounds(lots(30, 15), false, false, true).map(r => r.map(t => `${t[0].how} ${t.length}`)), [['close 11'], ['close 11'], ['close 8'], ['spare 9'], ['spare 6']], 'one account fewer each when a sharer is paid')
check(rounds(lots(95, 15)).flat().every(t => new Set(t.map(c => c.how)).size === 1) && rounds(lots(95, 15)).flat(2).length === 110, 'and nothing is left out')
same([split([1, 2, 3, 4, 5], 2), outcome(claims, owner).gets, outcome([{ ...claims[0], lamports: 10 }], owner)], [[[1, 2], [3, 4], [5]], total(claims) - rounds(claims).flat().reduce((x, t) => x + share(t, owner) + FEE, 0), { gets: 0, fee: 0 }], 'shares and fees')

const held = find([account(), account(), account({ amount: 5n })], owner, NOW)
const rest = without(held, new Set([held.claims[0].account, 'someone else’s']))
same([rest.empty, rest.spare, rest.claims.length], [{ count: 1, lamports: OLD }, held.spare, 2], 'an account already claimed isn’t offered again')

same(rounds(lots(9, 4), false, true).map(r => r.map(t => `${t[0].how} ${t.length}`)), [['close 4'], ['close 4'], ['close 1'], ['spare 3'], ['spare 1']], 'smaller requests for a wallet that refused the usual ones')

console.log('trying them out first')
const three = claims.slice(0, 3)
const run = (script: { err: unknown; short?: number }[]) => {
  const sizes: number[] = []
  let i = 0
  return { sizes, run: async (t: VersionedTransaction) => { const n = t.message.compiledInstructions.length - 4; sizes.push(n); const step = script[Math.min(i++, script.length - 1)]; const left = three.filter(c => t.message.staticAccountKeys.some(k => k.toBase58() === c.account)); return { err: step.err, gained: net(left, owner) - (step.short ?? 0) } } }
}
const thrown = async (x: Promise<unknown>) => { try { await x; return '' } catch (e) { return e instanceof ClaimError ? e.message : `not a ClaimError: ${e}` } }
const good = run([{ err: null }])
same((await prepare(three, owner, BLOCK, good.run))?.claims.length, 3, 'a trial that returns the SOL passes')
const bad = run([{ err: { InstructionError: [4, { Custom: 11 }] } }, { err: null }])
const kept = await prepare(three, owner, BLOCK, bad.run)
same([kept?.claims.map(c => c.account), bad.sizes], [[three[0].account, three[2].account], [3, 2]], 'an account Solana won’t let go is left out, and the rest tried again')
same(await prepare(three, owner, BLOCK, run([{ err: { InstructionError: [3, 'x'] } }]).run), null, 'none left: nothing to sign')
check(/less than expected/.test(await thrown(prepare(three, owner, BLOCK, run([{ err: null, short: 1 }]).run, 1))), 'one lamport short is stopped')
same((await prepare(three, owner, BLOCK, run([{ err: null, short: 5 }, { err: null }]).run, 1))?.claims.length, 3, 'unless the next reading is right')
check(/Send it 0\.001 SOL/.test(await thrown(prepare(three, owner, BLOCK, run([{ err: 'InsufficientFundsForFee' }]).run))) && /turned this down/.test(await thrown(prepare(three, owner, BLOCK, run([{ err: 'BlockhashNotFound' }]).run))), 'an empty wallet and other refusals are said in words')

console.log('a whole claim, on a stand-in network')
{
  const real = globalThis.fetch
  const holds = new Map(lots(30, 12).map((c, i) => { const account = Keypair.generate().publicKey.toBase58(); return [account, { ...c, account, lamports: 1_000_000 + i }] }))
  const list = [...holds.values()]
  let wallet = 5_000_000, blocks = 0
  let refuses = false, stuck = false
  const aCoin = Keypair.generate().publicKey.toBase58(), empty = Keypair.generate().publicKey.toBase58()
  const leaves = (sum: number) => sum - Math.floor(sum / 20) - FEE
  const seenTx: string[] = [], landed = new Set<string>()
  const worth = (raw: string) => { const t = VersionedTransaction.deserialize(Buffer.from(raw, 'base64')); return { t, sum: t.message.staticAccountKeys.reduce((s, k) => s + (holds.get(k.toBase58())?.lamports ?? 0), 0) } }
  globalThis.fetch = (async (_: string, o: { body: string }) => {
    const { method, params } = JSON.parse(o.body)
    const me = (lamports: number) => ({ lamports, owner: '11111111111111111111111111111111', data: ['', 'base64'] })
    const answers: Record<string, () => unknown> = {
      getLatestBlockhash: () => ({ value: { blockhash: Keypair.generate().publicKey.toBase58(), lastValidBlockHeight: 9 + blocks++ } }),
      getMultipleAccounts: () => ({ value: (params[0] as string[]).map(a => (a === owner ? me(wallet) : a === friend ? me(1_000_000) : a === aCoin ? { ...me(1_000_000), owner: TOKEN } : null)) }),
      simulateTransaction: () => stuck ? { value: { err: { InstructionError: [3, 'x'] }, logs: [], accounts: null } } : ({ value: { err: null, logs: [], accounts: [me(wallet + leaves(worth(params[0]).sum))] } }),
      sendTransaction: () => { const { t, sum } = worth(params[0]); const s = Buffer.from(t.signatures[0]).toString('hex'); if (!landed.has(s)) { landed.add(s); seenTx.push(s); wallet += leaves(sum); for (const k of t.message.staticAccountKeys) holds.delete(k.toBase58()) } return s },
      getSignatureStatuses: () => ({ value: [{ err: refuses ? 'refused' : null, confirmationStatus: 'confirmed' }] }),
    }
    return new Response(JSON.stringify({ jsonrpc: '2.0', id: 1, result: answers[method]?.() }))
  }) as typeof fetch
  let asked = 0
  const signer = (stopAt: number) => ({ address: owner, sign: async (b: Uint8Array) => { if (++asked === stopAt) throw Object.assign(new Error('User rejected the request'), { code: 4001 }); const c = new Uint8Array(b); crypto.getRandomValues(c.subarray(1, 65)); return c } })
  const steps: string[] = []
  const first = await claim(signer(3), list, p => steps.push(`${p.step} ${p.done + 1}/${p.of}`))
  same([asked, first.gone.length, first.lamports, (first.ended as { code?: number })?.code, steps[0]], [3, 24, leaves(total(list.slice(0, 12))) + leaves(total(list.slice(12, 24))), 4001, 'checking 1/5'], 'turned down at the third: the first two still arrive')
  asked = 0
  const left = list.filter(c => !first.gone.includes(c.account))
  const second = await claim(signer(0), left, () => {})
  same([first.fee, second.fee], [list.slice(0, 24), list.slice(24)].map(x => rounds(x).flat().reduce((n, t) => n + share(t, owner), 0)), 'and says what SOLSENSE kept')
  same([asked, second.gone.length, second.failed, second.ended ?? null, holds.size, seenTx.length], [3, 18, 0, null, 0, 5], 'pressing Claim again takes everything that was left')
  // Through a share link, on wallets that can and can't be paid.
  same([await canReceive(friend), await canReceive(empty), await canReceive(aCoin)], [true, false, false], 'only a wallet that already holds SOL can be paid')
  for (const [from, pays, name] of [[friend, true, 'a sharer is paid in every transaction'], [empty, false, 'one who can’t be paid doesn’t stop the claim']] as const) {
    const through = lots(14, 0).map((c, i) => ({ ...c, account: Keypair.generate().publicKey.toBase58(), lamports: 4_000_000 + i }))
    for (const c of through) holds.set(c.account, c)
    const sent: Uint8Array[] = [], w = signer(0)
    const r = await claim({ address: owner, sign: async b => { sent.push(b); return w.sign(b) } }, through, () => {}, false, from)
    const to = (await Promise.all(sent.map(b => shapeOf(VersionedTransaction.deserialize(b))))).map(x => x.instructions.filter(ix => ix.program === '11111111111111111111111111111111').map(ix => ix.accounts[1]))
    const parts = rounds(through, false, false, pays).flat()
    same([r.gone.length, r.ended ?? null, r.shared, to], [14, null, pays ? parts.reduce((n, t) => n + Math.floor(share(t, owner) / 2), 0) : 0, parts.map(() => (pays ? [friend, FEE_WALLET] : [FEE_WALLET]))], name)
  }
  // Two taps on Claim, before the first has begun.
  const more = lots(20, 0).map((c, i) => ({ ...c, account: Keypair.generate().publicKey.toBase58(), lamports: 2_000_000 + i }))
  for (const c of more) holds.set(c.account, c)
  asked = 0
  const [one, two] = await Promise.all([claim(signer(0), more, () => {}), claim(signer(0), more, () => {})])
  same([asked, one.gone.length, two.gone.length, two.ended instanceof ClaimError], [2, 20, 0, true], 'two taps make one claim, and nothing is asked for twice')
  asked = 0
  await claim(signer(0), more, () => {})
  same([asked, without({ accounts: 20, empty: { count: 20, lamports: total(more) }, spare: { count: 0, lamports: 0 }, claims: more }).empty], [0, { count: 0, lamports: 0 }], 'what was claimed is never asked for again, even from an old list')
  const again = lots(30, 0).map((c, i) => ({ ...c, account: Keypair.generate().publicKey.toBase58(), lamports: 3_000_000 + i }))
  for (const c of again) holds.set(c.account, c)
  asked = 0
  refuses = true
  const failed = await claim(signer(0), again, () => {})
  same([asked, failed.failed, failed.lamports, failed.gone.length, without({ accounts: 30, empty: { count: 30, lamports: 1 }, spare: { count: 0, lamports: 0 }, claims: again }).claims.length], [1, 1, 0, 0, 30], 'one that fails on Solana stops the rest, and stays on offer')
  refuses = false
  const none = { lamports: 0, fee: 0, shared: 0, signatures: [], unsure: [], failed: 0, gone: [] }, no = (e: unknown) => (e as { code?: number })?.code === 4001
  // Accounts Solana won't let go, all of them: the page has to say so.
  stuck = true
  asked = 0
  const kept = await claim(signer(0), again.slice(0, 5), () => {})
  same([asked, kept.ended instanceof ClaimError && /won’t release/.test(kept.ended.message), endOf(kept, no)], [0, true, 'nothing'], 'when no account can be claimed, it says so and never opens the wallet')
  same([endOf(first, no), endOf({ ...none, ended: { code: 4001 } }, no), endOf({ ...none, ended: new ClaimError(NO_SOL, 'no-sol') }, no), endOf({ ...none, ended: new Error('boom') }, no), endOf(failed, no), endOf({ ...none, unsure: ['x'] }, no), endOf(two, no)],
    ['claimed', 'refused', 'no-sol', 'wallet', 'failed', 'unsure', 'checks'], 'each way of ending has its own word')
  globalThis.fetch = real
}

console.log(fails ? `\n${fails} failed` : '\nall passed')
process.exit(fails ? 1 : 0)
