// SOLSENSE's trading checks and launchpad lists, offline: tampered quotes and transactions must be refused.
//   bun scripts/test-soldex-trade.ts
import { Keypair, SystemProgram, TransactionInstruction, TransactionMessage, VersionedTransaction, PublicKey } from '@solana/web3.js'
import { Buffer } from 'buffer'
import { CURVE_DEXES, geckoRows, jupiterRow, padName, pickLaunches, toLaunch, toOrigin, type Origin } from '../convex/lib/launch'
import { SOL_MINT, type Detail, type Row } from '../convex/lib/market'
import { checksOf, toAudit } from '../src/soldex/components/Safety'
import { dangers, gapOf } from '../src/soldex/components/Trade'
import { TOKEN, tokenAccounts, type Mint } from '../src/soldex/lib/chain'
import { launchpadsOf } from '../src/soldex/lib/screen'
import { checkOrder, execute, fromUnits, getOrder, MAX_FEES, orderUrl, resultText, shapeOf, SwapError, toUnits, trialProblem, txProblem, type Ask, type Order, type Trial } from '../src/soldex/lib/swap'

let fails = 0
const check = (ok: boolean, msg: string) => { if (!ok) fails++; console.log(ok ? '  ✓' : '  ✗', msg) }
const same = (got: unknown, want: unknown, msg: string) => { const ok = JSON.stringify(got) === JSON.stringify(want); check(ok, ok ? msg : `${msg} (got ${JSON.stringify(got)}, want ${JSON.stringify(want)})`) }
const refuses = (f: () => unknown, why: RegExp, msg: string) => {
  try { f(); check(false, `${msg} (it was accepted)`) } catch (e) { check(e instanceof SwapError && why.test(e.message), `${msg}${why.test((e as Error).message) ? '' : ` (said: ${(e as Error).message})`}`) }
}

const COIN = '4zNvaRvz75H8GvNEzKJ1vBoAgBJd7zvC4gqpNdxjpump'
const OTHER = 'F1GWmp725bKSEuMkc2sqiMyrzR3WqdbsGsmYoR1mpump'
const me = Keypair.generate(), thief = Keypair.generate()
const taker = me.publicKey.toBase58()
const ask: Ask = { inputMint: SOL_MINT, outputMint: COIN, amount: 10_000_000n, taker, slippageBps: null }
// As Jupiter answered on 2026-12-24, with this test's wallet.
const answer = (over: Record<string, unknown> = {}) => ({
  mode: 'ultra', router: 'metis', inputMint: SOL_MINT, outputMint: COIN, inAmount: '10000000', outAmount: '378408118', otherAmountThreshold: '359487712', swapMode: 'ExactIn',
  slippageBps: 500, feeBps: 10, priceImpact: -0.74, inUsdValue: 0.59, outUsdValue: 0.58, routePlan: [{ swapInfo: { label: 'Pump.fun Amm' } }], signatureFeePayer: taker,
  requestId: '01a2a684-92b0-7148-856a-b722c69cb9c0', transaction: 'AQID', taker, ...over,
})

console.log('quotes')
const o = checkOrder(answer(), ask, null)
check(o.out === 378408118n && o.minOut === 359487712n && Math.abs(o.impact - 0.0074) < 1e-9 && o.route === 'Pump.fun Amm', 'a real answer is read')
refuses(() => checkOrder(answer({ outputMint: OTHER }), ask, null), /different coins/, 'another coin is refused')
refuses(() => checkOrder(answer({ inputMint: OTHER }), ask, null), /different coins/, 'another coin in is refused')
refuses(() => checkOrder(answer({ inAmount: '20000000' }), ask, null), /different amount/, 'a bigger amount is refused')
refuses(() => checkOrder(answer({ taker: thief.publicKey.toBase58() }), ask, null), /another wallet/, 'another wallet is refused')
refuses(() => checkOrder(answer({ otherAmountThreshold: '1' }), ask, null), /15%/, 'a minimum far under the price is refused')
check(checkOrder(answer({ outAmount: '34845965020', otherAmountThreshold: '29619070267' }), ask, null).minOut === 29619070267n, 'exactly 15%, as Jupiter rounds it, is allowed')
refuses(() => checkOrder(answer({ outAmount: '34845965020', otherAmountThreshold: '29615585670' }), ask, null), /15%/, 'and 15.01% isn’t')
refuses(() => checkOrder(answer({ otherAmountThreshold: undefined }), ask, null), /receive/, 'no minimum is refused')
refuses(() => checkOrder(answer({ feeBps: 300 }), ask, null), /fee is over/, 'a 3% fee is refused')
refuses(() => checkOrder(answer({ referralAccount: OTHER }), ask, null), /someone else/, 'someone else’s referral fee is refused')
refuses(() => checkOrder(answer({ transaction: null, errorCode: 1 }), ask, null), /balance is too low/, 'too little balance is said in words')
refuses(() => checkOrder({ error: 'Failed to find any route' }, ask, null), /Nobody is trading/, 'no route is said in words')
check(checkOrder(answer({ taker: null, transaction: null }), { ...ask, taker: null }, null).transaction === null, 'a quote needs no wallet')
const url = new URL(orderUrl({ ...ask, slippageBps: 300 }, OTHER))
same(['amount', 'taker', 'slippageBps', 'referralAccount', 'referralFee'].map(k => url.searchParams.get(k)), ['10000000', taker, '300', OTHER, '50'], 'the request carries the trade, and the fee when SOLSENSE has a referral account')
check(!orderUrl(ask, null).includes('referral') && !orderUrl(ask, null).includes('slippage'), 'without one there’s no fee, and Auto leaves slippage to Jupiter')
const answers = (status: number, body: unknown) => (async () => new Response(typeof body === 'string' ? body : JSON.stringify(body), { status })) as unknown as typeof fetch
const thrown = async (p: Promise<unknown>) => { try { await p; return '' } catch (e) { return e instanceof SwapError ? e.message : `not a SwapError: ${e}` } }
check(/Too many quotes/.test(await thrown(getOrder(ask, answers(429, {})))) && /available/.test(await thrown(getOrder(ask, answers(502, '<html>')))), 'a busy or broken Jupiter is said in words')

const asked: string[] = []
const wild = (async (u: string) => { asked.push(new URL(u).searchParams.get('slippageBps') ?? 'auto'); return new Response(JSON.stringify(answer(asked.length === 1 ? { slippageBps: 2500, otherAmountThreshold: '283806088' } : { slippageBps: 1500, otherAmountThreshold: '321646901' }))) }) as unknown as typeof fetch
check((await getOrder(ask, wild)).slippageBps === 1500 && asked.join() === 'auto,1500', 'automatic slippage past 15% is asked for again, held to 15%')

console.log('transactions')
const build = (payer: PublicKey, ...ixs: TransactionInstruction[]) => new VersionedTransaction(new TransactionMessage({ payerKey: payer, recentBlockhash: COIN, instructions: ixs }).compileToV0Message())
const move = SystemProgram.transfer({ fromPubkey: me.publicKey, toPubkey: thief.publicKey, lamports: 1 })
const key = (k: PublicKey, isSigner = false) => ({ pubkey: k, isSigner, isWritable: true })
const token = (data: number[], ...keys: ReturnType<typeof key>[]) => new TransactionInstruction({ programId: new PublicKey(TOKEN), keys, data: Buffer.from(data) })
const account = new PublicKey((await tokenAccounts(taker, COIN))[0])
const problem = async (tx: VersionedTransaction) => txProblem(await shapeOf(tx), o, taker)
same(await problem(build(me.publicKey, move)), null, 'an ordinary transaction passes')
check(!!(await problem(build(me.publicKey, token([4, 255], key(account), key(thief.publicKey), key(me.publicKey, true))))), 'approving a stranger is refused')
check(!!(await problem(build(me.publicKey, token([13, 255], key(account), key(new PublicKey(COIN)), key(thief.publicKey), key(me.publicKey, true))))), 'and with ApproveChecked')
check(!!(await problem(build(me.publicKey, token([6, 2, 1], key(account), key(me.publicKey, true))))), 'giving away an account is refused')
same(await problem(build(me.publicKey, token([3, 1], key(account), key(thief.publicKey), key(me.publicKey, true)))), null, 'a transfer is left to the trial run, which measures it')
check(!!(await problem(build(thief.publicKey, SystemProgram.transfer({ fromPubkey: thief.publicKey, toPubkey: me.publicKey, lamports: 1 })))), 'one this wallet doesn’t sign is refused')
check(!!(await problem(build(thief.publicKey, move))), 'an unknown fee payer is refused')

console.log('trial runs')
const held = (amount: bigint) => { const b = Buffer.alloc(165); b.writeBigUInt64LE(amount, 64); return { lamports: 2_039_280, data: [b.toString('base64'), 'base64'] as [string, string] } }
const sol = (lamports: number) => ({ lamports, data: ['', 'base64'] as [string, string] })
const buy = (over: Partial<Trial> = {}): Trial => ({ before: [sol(1e9), null, null, null, null], after: [sol(1e9 - 10_000_000 - 2_100_000), null, null, held(378408118n), null], err: null, logs: [], ...over })
same(trialProblem(buy(), o), null, 'a good buy passes, with its new token account paid for')
check(/more SOL/.test(trialProblem(buy({ after: [sol(1e9 - 10_000_000 - Number(MAX_FEES) - 1), null, null, held(378408118n), null] }), o) ?? ''), 'a buy that takes extra SOL is stopped')
check(/less than its minimum/.test(trialProblem(buy({ after: [sol(1e9 - 10_000_000), null, null, held(359487711n), null] }), o) ?? ''), 'a buy one unit under its minimum is stopped')
same(trialProblem(buy({ after: [sol(1e9 - 10_000_000), null, null, null, held(378408118n)] }), o), null, 'Token-2022 coins are counted')
const so: Order = { ...o, inputMint: COIN, outputMint: SOL_MINT, amount: 1000n, out: 50_000_000n, minOut: 48_000_000n }
const sell = (left: bigint, lamports: number): Trial => ({ before: [sol(1e9), held(5000n), null, null, null], after: [sol(lamports), held(left), null, null, null], err: null, logs: [] })
same(trialProblem(sell(4000n, 1e9 + 49_000_000), so), null, 'a good sale passes')
check(/more coins/.test(trialProblem(sell(3999n, 1e9 + 49_000_000), so) ?? ''), 'a sale that takes one coin too many is stopped')
check(/less than/.test(trialProblem(sell(4000n, 1e9 + 1_000_000), so) ?? ''), 'a sale that pays too little is stopped')
check(/slippage/.test(trialProblem(buy({ err: { InstructionError: [3, { Custom: 6001 }] }, logs: ['Error: Slippage tolerance exceeded'] }), o) ?? ''), 'a failed run is explained')

console.log('sending')
const log: string[] = []
const script = (...steps: (() => Response)[]) => (async (_u: string, init: RequestInit) => { log.push(String(init.body)); return steps[log.length - 1]() }) as unknown as typeof fetch
const now = async () => {}
const sig = await execute('SIGNED', 'req', script(() => { throw new Error('lost') }, () => new Response('{}', { status: 500 }), () => new Response(JSON.stringify({ status: 'Success', signature: 'abc' }))), now)
check(sig === 'abc' && log.length === 3 && new Set(log).size === 1, 'a lost answer is asked for again with the same signed transaction')
log.length = 0
check(/ran out/.test(await thrown(execute('S', 'r', script(() => new Response(JSON.stringify({ status: 'Failed', code: -1005 }))), now))) && log.length === 1, 'a refusal isn’t retried')
log.length = 0
const lost = () => { throw new Error('lost') }
check(/may still have gone through/.test(await thrown(execute('S', 'r', script(lost, lost, lost, lost), now))), 'when no answer ever comes, it says the trade may have landed')
check(/Nothing was spent/.test(resultText(-2003)), 'an expired quote is said in words')

console.log('amounts')
same([toUnits('1.5', 9), toUnits('.5', 6), toUnits('1.23456789', 6), toUnits('', 6), toUnits('.', 6), toUnits('1e9', 6), toUnits('-1', 6), toUnits('5', 0)].map(String), ['1500000000', '500000', '1234567', 'null', 'null', 'null', 'null', '5'], 'typed amounts')
same([fromUnits(1_500_000_000n, 9), fromUnits(5n, 6), fromUnits(100n, 0), fromUnits(1_000_000n, 6), fromUnits(0n, 9)], ['1.5', '0.000005', '100', '1', '0'], 'amounts back to text')
check(toUnits(fromUnits(123456789012345678n, 9), 9) === 123456789012345678n, 'and back again with nothing lost')
const q: Order = { ...o, inUsd: 100, outUsd: 100, out: 1_000_000n, amount: 1_000_000n }
same([gapOf(q, 'buy', 80, 6), gapOf(q, 'sell', 100, 6), gapOf({ ...q, outUsd: 40 }, 'sell', 100, 6), gapOf(q, 'buy', 300, 6)].map(n => +n.toFixed(2)), [0.2, 0, 0.6, -2], 'distance from the market price')

console.log('safety')
const clean: Mint = { mintAuthority: false, freezeAuthority: false, token2022: false, danger: [], risky: [], decimals: 6 }
same(dangers(clean), [], 'a clean coin has nothing to accept')
check(dangers({ ...clean, freezeAuthority: true, danger: ['permanent-delegate'] }).length === 2, 'freezing and taking coins must be accepted')
const audit = toAudit([{ id: COIN, holderCount: 6, audit: { devMints: 1900, topHoldersPercentage: 42.8, devBalancePercentage: 0.09 } }], COIN)
same(checksOf(clean, audit).map(c => c.ok), [true, true, false, false], 'a serial launcher and concentrated holders are warnings')
same(checksOf(undefined, null), [], 'nothing is claimed before the answers arrive')

console.log('launchpads')
const T = 1_800_000_000_000, H = 3_600_000
const zero = { m5: 0, h1: 0, h6: 0, h24: 0 }
const row = (over: Partial<Row> = {}): Row => ({ mint: COIN, pair: OTHER, dex: 'pumpfun', name: 'A', symbol: 'A', quote: 'SOL', price: 1, change: zero, volume: { ...zero, h1: 500 }, buys: zero, sells: zero, liquidity: 0, marketCap: 20_000, createdAt: T - H, boosts: 0, ...over })
const from = (over: Partial<Origin> = {}): Origin => ({ mint: COIN, launchpad: 'Meteora', graduatedAt: 0, holders: 5, ...over })
same([padName('met-dbc'), padName('pump.fun'), padName('brand-new-pad'), padName(null)], ['Meteora', 'Pump.fun', 'brand-new-pad', ''], 'launchpads by name, unknown ones too')
same([toLaunch(row(), undefined, { progress: 10, graduated: false }, T)?.stage, toLaunch(row(), undefined, { progress: 72.34, graduated: false }, T)?.progress], ['new', 72.3], 'New, then About to graduate, by the curve')
same(toLaunch(row(), undefined, undefined, T)?.launchpad, 'Pump.fun', 'a coin Jupiter doesn’t know is named by its venue')
check(toLaunch(row({ dex: 'raydium' }), undefined, undefined, T) === null, 'a coin from no launchpad isn’t listed')
check(toLaunch(row(), undefined, { progress: 100, graduated: false }, T) === null, 'a full curve isn’t offered')
check(toLaunch(row({ marketCap: 186 }), undefined, { progress: 95, graduated: false }, T) === null, 'nor is a full-looking curve worth $186')
check(toLaunch(row({ volume: zero }), undefined, { progress: 80, graduated: false }, T) === null, 'a stalled curve isn’t about to graduate')
check(toLaunch(row({ createdAt: T - 30 * H }), undefined, { progress: 5, graduated: false }, T) === null, 'a day-old coin isn’t new')
const grad = toLaunch(row({ dex: 'meteora', liquidity: 9_000 }), from({ graduatedAt: T - 2 * H }), undefined, T)
same([grad?.stage, grad?.graduatedAt, grad?.launchpad], ['graduated', T - 2 * H, 'Meteora'], 'a graduate, with when')
check(toLaunch(row(), from({ graduatedAt: T - H }), undefined, T) === null, 'a graduate still priced on its old curve waits for its new pool')
check(toLaunch(row({ dex: 'meteora', liquidity: 9_000 }), from({ graduatedAt: T - 90 * H }), undefined, T) === null, 'an old graduate drops off')
const many = Array.from({ length: 50 }, (_, i) => ({ ...toLaunch(row({ createdAt: T - i }), undefined, undefined, T)!, mint: `p${i}` }))
const mixed = pickLaunches([...many, { ...many[0], mint: 'm', launchpad: 'Meteora', createdAt: T - H }])
check(mixed.length === 31 && mixed.some(r => r.mint === 'm') && mixed[0].mint === 'p0', 'a busy launchpad doesn’t push out the others')
same(launchpadsOf([{ launchpad: 'A' }, { launchpad: 'B' }, { launchpad: 'B' }, {}]), ['B', 'A'], 'the filter lists launchpads by size')
const jup = { id: COIN, name: 'N', symbol: 'S', launchpad: 'met-dbc', graduatedAt: '2026-12-24T02:21:52Z', holderCount: 7, usdPrice: 0.5, mcap: 9, liquidity: 3, icon: 'javascript:x', stats1h: { priceChange: 5, buyVolume: 2, sellVolume: 3, numBuys: 4, numSells: 1 }, firstPool: { createdAt: '2026-12-24T01:00:00Z' } }
same(toOrigin(jup), { mint: COIN, launchpad: 'Meteora', graduatedAt: Date.parse('2026-12-24T02:21:52Z'), holders: 7 }, 'an unsafe icon is dropped; Jupiter’s launchpad and graduation time')
const jr = jupiterRow(jup)!
check(jr.volume.h1 === 5 && jr.buys.h1 === 4 && jr.pair === '' && !('icon' in jr), 'a seconds-old coin from Jupiter; an unsafe icon is dropped')
const gecko = { data: [{ attributes: { address: OTHER, name: 'ABC / SOL', base_token_price_usd: '0.01', volume_usd: { h1: '12' }, transactions: { h1: { buys: 3 } }, pool_created_at: '2026-12-24T01:00:00Z', fdv_usd: '99' }, relationships: { base_token: { data: { id: `solana_${COIN}` } } } }], included: [{ id: `solana_${COIN}`, attributes: { name: 'Abc Coin', symbol: 'ABC' } }] }
same(geckoRows(gecko, 'letsbonk-fun').map(r => [r.mint, r.name, r.quote, r.volume.h1, r.marketCap, r.dex]), [[COIN, 'Abc Coin', 'SOL', 12, 99, 'letsbonk-fun']], 'a LetsBonk curve from GeckoTerminal')
check(toLaunch(geckoRows(gecko, 'letsbonk-fun')[0], undefined, undefined, Date.parse('2026-12-24T02:00:00Z'))?.launchpad === 'LetsBonk' && Object.keys(CURVE_DEXES).length > 5, 'and it’s listed under LetsBonk')

console.log('withdrawals')
{
  const { addressProblem, amountProblem, build, deliver, FEE, FRESH_MS, judge, MAX_COST, maxSol, signedInLately, WithdrawError } = await import('../src/soldex/lib/withdraw')
  const to = thief.publicKey.toBase58(), FLOOR = 890_880n
  const solPlan = { from: taker, to, mint: SOL_MINT, amount: 1_000_000_000n, decimals: 9, program: '' }
  const coinPlan = { from: taker, to, mint: COIN, amount: 500n, decimals: 6, program: TOKEN }
  const TOKEN22 = 'TokenzQdBNbLqP5VEhdkAS6EPFLC1PHnBqCXEpPxuEb', SYS = '11111111111111111111111111111111'

  const s = await shapeOf(await build(solPlan, OTHER))
  same([s.signers, s.instructions.map(i => i.program.slice(0, 7))], [[taker], ['Compute', 'Compute', '1111111']], 'a SOL transfer: one signer, Solana’s own programs only')
  same([s.instructions[2].accounts, Buffer.from(s.instructions[2].data).readUInt32LE(0), Buffer.from(s.instructions[2].data).readBigUInt64LE(4) === solPlan.amount], [[taker, to], 2, true], 'it moves the amount to the address, and nothing else')
  const c = await shapeOf(await build(coinPlan, OTHER))
  const [mine] = await tokenAccounts(taker, COIN), [theirs] = await tokenAccounts(to, COIN)
  same([c.instructions[2].accounts, [...c.instructions[2].data]], [[taker, theirs, to, COIN, SYS, TOKEN], [1]], 'a coin transfer opens the coin’s account for the address, if there is none')
  same([c.instructions[3].program, c.instructions[3].accounts, [...c.instructions[3].data]], [TOKEN, [mine, COIN, theirs, taker], [12, 244, 1, 0, 0, 0, 0, 0, 0, 6]], 'then moves exactly the amount into it')
  const c22 = await shapeOf(await build({ ...coinPlan, program: TOKEN22 }, OTHER))
  same([c22.instructions[3].program, c22.instructions[3].accounts[0]], [TOKEN22, (await tokenAccounts(taker, COIN))[1]], 'a newer coin goes through its own token program')

  check(addressProblem(to, taker, true, null) === null && addressProblem(to, taker, true, { owner: SYS }) === null, 'a wallet, used or new, is fine')
  check(/own address/.test(addressProblem(taker, taker, true, null) ?? '') && /coin’s address/.test(addressProblem(COIN, taker, true, { owner: TOKEN }) ?? '') && /coin’s address/.test(addressProblem(mine, taker, false, { owner: TOKEN22 }) ?? ''), 'the same wallet, a coin or a coin account is refused')
  check(/program/.test(addressProblem(mine, taker, false, null) ?? '') && /program/.test(addressProblem(to, taker, true, { owner: OTHER }) ?? ''), 'an address no key can own, or a program’s, is refused')

  const sol = 2_000_000_000n
  check(amountProblem({ mint: SOL_MINT, amount: maxSol(sol) }, sol, 0n, true, FLOOR) === null && maxSol(sol) === sol - FEE && maxSol(FEE) === 0n, 'Max sends everything but the network fee')
  check(/that much SOL/.test(amountProblem({ mint: SOL_MINT, amount: sol + 1n }, sol, 0n, false, FLOOR) ?? '') && /network fee/.test(amountProblem({ mint: SOL_MINT, amount: sol }, sol, 0n, false, FLOOR) ?? ''), 'more SOL than there is, or none left for the fee, is refused')
  check(/stay behind.*0\.0009 SOL/.test(amountProblem({ mint: SOL_MINT, amount: maxSol(sol) - 5n }, sol, 0n, false, FLOOR) ?? '') && /new.*0\.0009 SOL/.test(amountProblem({ mint: SOL_MINT, amount: 1000n }, sol, 0n, true, FLOOR) ?? ''), 'balances Solana wouldn’t allow are explained')
  check(/that much/.test(amountProblem({ mint: COIN, amount: 6n }, sol, 5n, false, FLOOR) ?? '') && /little SOL/.test(amountProblem({ mint: COIN, amount: 5n }, 0n, 5n, false, FLOOR) ?? '') && amountProblem({ mint: COIN, amount: 5n }, sol, 5n, false, FLOOR) === null && /amount/.test(amountProblem({ mint: COIN, amount: 0n }, sol, 5n, false, FLOOR) ?? ''), 'coins: too many, no SOL for the fee, none, and all of them')

  const L = (n: bigint) => ({ lamports: Number(n), data: ['', 'base64'] as [string, string] })
  const K = (n: bigint) => { const b = Buffer.alloc(165); b.writeBigUInt64LE(n, 64); return { lamports: 2_039_280, data: [b.toString('base64'), 'base64'] as [string, string] } }
  const said = (r: { problem: string } | { gets: bigint }) => ('problem' in r ? r.problem : r.gets)
  const A = solPlan.amount
  same(String(said(judge(solPlan, [L(sol), null], [L(sol - A - FEE), L(A)], null, []))), String(A), 'a trial that takes the amount and delivers it passes')
  check(/cost more/.test(String(said(judge(solPlan, [L(sol), null], [L(sol - A - FEE - 1n), L(A)], null, [])))) && /full amount/.test(String(said(judge(solPlan, [L(sol), null], [L(sol - A - FEE), L(A - 1n)], null, [])))), 'one unit too expensive, or one short at the other end, is stopped')
  same(String(said(judge(coinPlan, [L(sol), null, K(900n), null], [L(sol - 2_059_280n), null, K(400n), K(500n)], null, []))), '500', 'a coin trial passes, with the new account’s rent')
  same(String(said(judge(coinPlan, [L(sol), null, K(900n), K(7n)], [L(sol - FEE), null, K(400n), K(497n)], null, []))), '490', 'a coin that charges for transfers shows what really arrives')
  check([[L(sol), null, K(399n), K(500n)], [L(sol - MAX_COST - 1n), null, K(400n), K(500n)], [L(sol), null, K(400n), null]].every(after => 'problem' in judge(coinPlan, [L(sol), null, K(900n), null], after, null, [])), 'taking more, costing too much or not arriving is stopped')
  check(/frozen/.test(String(said(judge(coinPlan, [], [], { InstructionError: [3, { Custom: 17 }] }, ['Program log: Error: Account is frozen'])))) && /network fees/.test(String(said(judge(solPlan, [], [], { InsufficientFundsForRent: { account_index: 0 } }, [])))), 'failures are said in words')

  const now = 1_800_000_000_000
  check(signedInLately(now, now - FRESH_MS) && !signedInLately(now, now - FRESH_MS - 1) && !signedInLately(now, 0) && !signedInLately(now, now + 1), 'a wallet Privy made needs a sign-in from the last 15 minutes')

  // Following a sent transfer: always the same bytes, and "didn't move" only once it can't land any more.
  const chain = (statuses: unknown[], height = 0) => {
    const sent: string[] = []
    let i = 0
    const ask = (async (method: string, params: unknown[]) => {
      if (method === 'sendTransaction') { sent.push(params[0] as string); if (sent.length === 2) throw new Error('busy'); return 'sig' }
      if (method === 'getBlockHeight') return height
      return { value: [statuses[Math.min(i++, statuses.length - 1)]] }
    }) as never
    return { sent, ask }
  }
  const run = async (c: ReturnType<typeof chain>) => { try { await deliver('BYTES', 'sig', 100, c.ask, async () => {}); return 'landed' } catch (e) { return e instanceof WithdrawError ? e.message : String(e) } }
  const slow = chain([null, null, { err: null, confirmationStatus: 'processed' }, { err: null, confirmationStatus: 'confirmed' }])
  check((await run(slow)) === 'landed' && slow.sent.length === 4 && slow.sent.every(x => x === 'BYTES'), 'it’s sent again as the same signed bytes until confirmed')
  check(/turned the transfer down/.test(await run(chain([{ err: { InstructionError: [2, 'x'] }, confirmationStatus: 'confirmed' }]))), 'a failure on Solana is said')
  check(/didn’t move/.test(await run(chain([null], 101))), 'past its last block and never seen: nothing moved')
  check(/may still go through/.test(await run(chain([null], 100))), 'before that, it never claims so')
}

void ({} as Detail)
console.log(fails ? `\n${fails} failed` : '\nall passed')
process.exit(fails ? 1 : 0)
