// The bridge, offline. Circle: the burn's bytes and accounts against a real transfer, and a whole transfer on a pretend
// network. Relay: two answers it really gave (2026-12-25), passing as asked and refused once anything in them changes.
//   bun scripts/test-soldex-bridge.ts
import { Buffer } from 'buffer'
import { ed25519 } from '@noble/curves/ed25519'
import { Keypair, VersionedTransaction } from '@solana/web3.js'
import { amountProblem, bridge, BridgeError, checkAnswer, costOf, FEE, getQuote, judge, NETWORKS, readAddress, readStatus, RECORD, viaCircle, type Answer, type Ask } from '../src/soldex/lib/bridge'
import { burnData, burnIx, DOMAIN, mostFee, readDelivery, readFee } from '../src/soldex/lib/cctp'
import recorded from './fixtures/relay-out-of-solana.json'

let fails = 0
const check = (ok: boolean, msg: string) => { if (!ok) fails++; console.log(ok ? '  ✓' : '  ✗', msg) }
const same = (got: unknown, want: unknown, msg: string) => { const ok = JSON.stringify(got) === JSON.stringify(want); check(ok, ok ? msg : `${msg} (got ${JSON.stringify(got)}, want ${JSON.stringify(want)})`) }
const why = (f: () => unknown) => { try { f(); return 'passed' } catch (e) { return e instanceof BridgeError ? e.message : `not a BridgeError: ${e}` } }

const base = NETWORKS[0], ME = '5tzFkiKscXHK5ZXCGbXZxdw7gTjjD1mBwuoFbhUvuAi9', THEM = 'BWSoUNGXHiUSsVzExdsv5WMk73mPrG15ycJ1Srcj7gXs', TO = '0x000000000000000000000000000000000000beef', ELSE = '0x1111111111111111111111111111111111111111'
const sol: Ask = { from: ME, to: TO, network: base, give: 'SOL', get: 'coin', amount: 100_000_000n }, usdc: Ask = { ...sol, give: 'USDC', get: 'USDC', amount: 10_000_000n }
const A = recorded.sol as unknown as Answer, U = recorded.usdc as unknown as Answer

console.log('Relay’s real answers')
{
  const a = checkAnswer(sol, A), u = checkAnswer(usdc, U)
  same([a.out.toString(), a.minOut.toString(), a.symbol, a.decimals], ['3898178453030537', '3820214883969926', 'ETH', 18], '0.1 SOL to ETH on Base')
  same([u.out.toString(), u.minOut.toString(), u.symbol, u.decimals], ['9977113', '9777571', 'USDC', 6], '10 USDC to USDC on Base')
}

console.log('the same answers, tampered with')
{
  type Bad = [string, (j: any) => void]
  const out = (j: any) => j.protocol.v2.orderData.output, put = (j: any) => j.protocol.v2.orderData.inputs[0], ix = (j: any) => j.steps[0].items[0].data.instructions[0]
  const bads: Bad[] = [
    ['another sender', j => { j.details.sender = THEM }], ['another recipient', j => { j.details.recipient = ELSE }], ['another amount', j => { j.details.currencyIn.amount = '100000001' }],
    ['another coin in', j => { j.details.currencyIn.currency.address = 'EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v' }], ['another network', j => { j.details.currencyOut.currency.chainId = 1 }], ['another coin out', j => { j.details.currencyOut.currency.address = ELSE }],
    ['other decimals', j => { j.details.currencyOut.currency.decimals = 6 }], ['an added fee', j => { j.fees.app = { amount: '5' } }],
    ['an order paying someone else', j => { out(j).payments[0].recipient = ELSE }], ['an order paying twice', j => { out(j).payments.push(out(j).payments[0]) }], ['an order on another network', j => { out(j).chainId = 'ethereum' }], ['an order in another coin', j => { out(j).payments[0].currency = ELSE }], ['an order that makes a call', j => { out(j).calls = ['0x00'] }], ['an order without its list of calls', j => { delete out(j).calls }],
    ['an order for a tiny minimum', j => { out(j).payments[0].minimumAmount = '1' }], ['a minimum that isn’t a number', j => { out(j).payments[0].minimumAmount = '0x10' }],
    ['an order taking more', j => { put(j).payment.amount = '200000000' }], ['a refund to someone else on Solana', j => { put(j).refunds[0].recipient = THEM }], ['a refund to someone else there', j => { put(j).refunds[1].recipient = ELSE }], ['a refund on a third network', j => { put(j).refunds[1].chainId = 'polygon' }], ['no refund', j => { put(j).refunds = [] }],
    ['another depository', j => { j.protocol.v2.paymentDetails.depository = THEM }], ['another program', j => { ix(j).programId = THEM }], ['another signer', j => { ix(j).keys[2] = { pubkey: THEM, isSigner: true, isWritable: true } }], ['another vault', j => { ix(j).keys[3].pubkey = THEM }],
    ['a deposit of more', j => { ix(j).data = ix(j).data.replace('00e1f50500000000', '00c2eb0b00000000') }], ['a deposit for another order', j => { ix(j).data = ix(j).data.slice(0, -1) + (ix(j).data.endsWith('0') ? '1' : '0') }], ['another kind of instruction', j => { ix(j).data = 'ff' + ix(j).data.slice(2) }],
    ['a second instruction', j => { j.steps[0].items[0].data.instructions.push(ix(j)) }], ['a second step', j => { j.steps.push(j.steps[0]) }], ['another kind of step', j => { j.steps[0].id = 'approve' }], ['no order', j => { delete j.protocol }], ['no request number', j => { j.steps[0].requestId = 'x' }],
  ]
  let caught = 0
  for (const [name, spoil] of bads) { const j = structuredClone(A); spoil(j); const said = why(() => checkAnswer(sol, j)); if (/^SOLSENSE stopped this transfer/.test(said)) caught++; else check(false, `${name} got through: ${said}`) }
  same(caught, bads.length, `all ${bads.length} are refused`)
  check(why(() => checkAnswer(usdc, A)) !== 'passed' && why(() => checkAnswer(sol, U)) !== 'passed' && why(() => checkAnswer({ ...sol, network: NETWORKS[1] }, A)) !== 'passed', 'and so is one meant for another transfer')
}

console.log('asking the server')
{
  // The newer shape Relay documents: a step's data on the step itself, and one request number at the top.
  const flat = { ...structuredClone(A), requestId: A.steps![0].requestId, steps: A.steps!.map(s => ({ id: s.id, kind: s.kind, status: 'incomplete', data: s.items![0].data })) }
  let asked: unknown
  const q = await getQuote(sol, async x => { asked = x; return { answer: JSON.stringify(flat) } })
  same([q.minOut.toString(), q.id, asked], ['3820214883969926', A.steps![0].requestId, { from: ME, to: TO, network: 8453, currencyIn: '11111111111111111111111111111111', currencyOut: '0x0000000000000000000000000000000000000000', amount: '100000000' }], 'Relay’s newer answers are read and checked the same way')
  const said = (x: Promise<unknown>) => x.then(() => 'passed', e => (e instanceof BridgeError ? e.message : `not a BridgeError: ${e}`))
  const spoiled = structuredClone(flat) as any
  spoiled.details.recipient = ELSE
  check(/pays another address/.test(await said(getQuote(sol, async () => ({ answer: JSON.stringify(spoiled) })))), 'and a server that changed one would be caught')
  check(/busy/.test(await said(getQuote(sol, async () => { throw new Error('x') }))) && /busy/.test(await said(getQuote(sol, async () => ({ answer: '<html>' })))) && /isn’t open/.test(await said(getQuote(sol, async () => ({ error: 'off' })))) && /no route/.test(await said(getQuote(sol, async () => ({ error: 'none' })))) && /incomplete/.test(await said(getQuote(sol, async () => ({ answer: 'null' })))), 'refusals are said in words')
}

console.log('the address')
{
  const said = (t: string) => readAddress(t).then(a => a, e => (e instanceof BridgeError ? e.message : `not a BridgeError: ${e}`))
  same(await said(' 0xd8da6bf26964af9d7eed9e03e53415d37aa96045 '), '0xd8dA6BF26964aF9D7eEd9e03E53415D37aA96045', 'a plain one gets its capitals')
  check(/typing mistake/.test(await said('0xd8dA6BF26964aF9D7eEd9e03E53415D37aA96046')), 'one wrong letter is noticed')
  check(/42 characters/.test(await said(ME)) && /42 characters/.test(await said('0x123')), 'a Solana address, or half of one, is refused')
  check(/Nobody controls/.test(await said('0x0000000000000000000000000000000000000000')) && /Nobody controls/.test(await said('0x000000000000000000000000000000000000dEaD')) && /USDC contract/.test(await said(base.usdc.address)), 'so are addresses where money would be lost')
}

console.log('amounts and trial runs')
{
  const floor = 329_600n
  same([amountProblem('SOL', 0n, 1n, 0n, floor), amountProblem('SOL', 10n ** 9n, 10n ** 9n, 0n, floor)?.slice(0, 14), amountProblem('SOL', 2n * 10n ** 9n, 10n ** 9n, 0n, floor)?.slice(0, 9), amountProblem('SOL', 9n * 10n ** 8n, 10n ** 9n, 0n, floor), amountProblem('USDC', 5n, 10n ** 9n, 4n, floor)?.includes('USDC'), amountProblem('USDC', 5n, 0n, 9n, floor)?.includes('little SOL'), amountProblem('USDC', 5n, 10n ** 9n, 9n, floor), amountProblem('USDC', 5n, FEE + floor, 9n, floor, RECORD)?.includes('0.0043')], ['Enter an amount.', 'Leave a little', 'You don’t', null, true, true, null, true], 'what the wallet can’t cover is said')
  const token = (n: bigint) => { const b = Buffer.alloc(165); b.writeBigUInt64LE(n, 64); return { lamports: 1, data: [b.toString('base64'), 'base64'] as [string, string] } }, w = (n: bigint) => ({ lamports: Number(n), data: ['', 'base64'] as [string, string] })
  const s = { give: 'SOL' as const, amount: 1_000n }, c = { give: 'USDC' as const, amount: 1_000n }, S = 10n ** 9n
  same([judge(s, [w(S), null], [w(S - 1_000n - FEE), null], null), judge(c, [w(S), token(5_000n)], [w(S - FEE), token(4_000n)], null)], [null, null], 'the right deposit passes')
  check([judge(s, [w(S), null], [w(S - 1_001n - FEE), null], null), judge(s, [w(S), null], [w(S), null], null), judge(s, [w(S), token(5n)], [w(S - 1_000n), token(4n)], null), judge(c, [w(S), token(5_000n)], [w(S - FEE), token(3_999n)], null), judge(c, [w(S), token(5_000n)], [w(S - FEE - 1n), token(4_000n)], null)].every(x => /different amount/.test(x ?? '')), 'one that takes more, less, or something else doesn’t')
  check(/isn’t enough/.test(judge(s, [], [], { InstructionError: [2, { Custom: 1 }] }) ?? '') && /turn this down/.test(judge(s, [], [], 'BlockhashNotFound') ?? ''), 'refusals are said in words')
  check(/frozen/.test(judge(c, [], [], { InstructionError: [2, { Custom: 17 }] }) ?? ''), 'frozen USDC is called that')
  const cost = costOf(sol, { out: 3_898_178_453_030_537n, decimals: 18 }, 61.6, 1573)
  check(cost !== null && cost > 0 && cost < 0.01 && costOf(sol, { out: 1n, decimals: 18 }, 0, 0) === null, `the cost is worked out from market prices (${((cost ?? 0) * 100).toFixed(2)}%), or not at all`)
}

console.log('Circle: the burn')
{
  const hexOf = (b: Uint8Array) => Buffer.from(b).toString('hex'), to = '0xb21d281dedb17ae5b501f6aa8256fe38c4e45757'
  // 101.721111 USDC, at most 0.252624 kept: the numbers of a real transfer on 2026-12-25 (425PWpfg…), here to Base.
  same(hexOf(burnData(8453, to, 101_721_111n, 252_624n)), '6ff53e83cc6cdf9b' + '1724100600000000' + '06000000' + '000000000000000000000000b21d281dedb17ae5b501f6aa8256fe38c4e45757' + '00'.repeat(32) + 'd0da030000000000' + 'e8030000' + '20000000' + '636374702d666f7277617264' + '00'.repeat(20), 'names the amount, network, address and most Circle may keep')
  DOMAIN[999] = 19
  const ix = await burnIx('5DQEVUH9Z8BD31TYQiHtNNTN5qhZDEmTNyV1WRNr6kXL', 999, to, 5n, 1n, Keypair.generate().publicKey)
  delete DOMAIN[999]
  same(ix.keys.slice(2, 10).map(k => k.pubkey.toBase58().slice(0, 6)).join(' '), '45hzrG 9EFeh3 A2aytL W1k5ij AawthJ 3WG7G3 E1bQJ8 CRBBbu', 'and uses the accounts that real transfer used')
  check(ix.keys.filter(k => k.isSigner).length === 3, 'only the wallet and the transfer’s own record sign')
  const no = (f: () => unknown) => why(f) !== 'passed'
  check(no(() => burnData(56, to, 5n, 1n)) && no(() => burnData(8453, '0x12', 5n, 1n)) && no(() => burnData(8453, to, 5n, 5n)), 'BNB Chain, a bad address, or a fee as large as the amount are refused')
  same([viaCircle(usdc), viaCircle(sol), viaCircle({ ...usdc, get: 'coin' }), viaCircle({ ...usdc, network: NETWORKS[3] })], [true, false, false, false], 'only USDC to USDC goes this way')
}

console.log('Circle: its fee')
{
  const f = (minimumFee: unknown, med: unknown) => [{ finalityThreshold: 2000, minimumFee: 0, forwardFee: { med: 1 } }, { finalityThreshold: 1000, minimumFee, forwardFee: { med } }]
  same([readFee(8453, 10_000_000n, f(1, 52_578)), readFee(8453, 10_000_001n, f(1.3, 50_000)), mostFee(53_578n)].map(String), ['53578', '51301', '58936'], 'its share, rounded up, plus delivery, plus a tenth')
  check([f(1, 0), f(1, -5), f(1, 1.5), f('1', 5), f(51, 5), f(-1, 5), [], null, {}, f(1, 3_000_001)].every(x => why(() => readFee(8453, 10_000_000n, x)) !== 'passed') && why(() => readFee(1, 10_000_000n, f(1, 3_000_001))) === 'passed', 'a fee that’s missing, odd or far too high is refused')
}

console.log('Circle: a whole transfer, on a pretend network')
{
  const me = Keypair.generate(), from = me.publicKey.toBase58(), ask: Ask = { ...usdc, from, to: '0xb21d281dedb17ae5b501f6aa8256fe38c4e45757' }
  const usd = (n: bigint) => { const b = Buffer.alloc(165); b.writeBigUInt64LE(n, 64); return b.toString('base64') }, had = 5_000_000_000
  let med = 52_578, taken = 10_000_000n, set = 1_509_100, sent: string[] = []
  const real = globalThis.fetch
  globalThis.fetch = (async (url: string, init?: { body?: string }) => {
    if (String(url).includes('/burn/USDC/fees/5/6?forward=true')) return Response.json([{ finalityThreshold: 1000, minimumFee: 1, forwardFee: { med } }])
    const { method, params } = JSON.parse(init!.body!) as { method: string; params: any[] }
    const wallet = (lamports: number, n: bigint) => [{ lamports, owner: '', data: ['', 'base64'] }, { lamports: 1, owner: '', data: [usd(n), 'base64'] }]
    const result = method === 'getLatestBlockhash' ? { value: { blockhash: Keypair.generate().publicKey.toBase58(), lastValidBlockHeight: 9 } } : method === 'getMultipleAccounts' ? { value: wallet(had, 20_000_000n) }
      : method === 'simulateTransaction' ? { value: { err: null, logs: [], accounts: [...wallet(had - set - Number(FEE) - 5_000, 20_000_000n - taken), { lamports: set, owner: '', data: ['', 'base64'] }] } }
      : method === 'sendTransaction' ? (sent.push(params[0]), 'x') : method === 'getSignatureStatuses' ? { value: [{ err: null, confirmationStatus: 'confirmed' }] } : null
    return Response.json({ jsonrpc: '2.0', id: 1, result })
  }) as typeof fetch
  const relay = async () => ({ error: 'off' }), steps: string[] = []
  const wallet = { address: from, sign: async (b: Uint8Array) => { const tx = VersionedTransaction.deserialize(b); tx.sign([me]); return tx.serialize() } }
  const go = (w = wallet) => bridge(w, ask, quote, relay, s => steps.push(s)).then(() => 'sent', e => (e instanceof BridgeError ? e.message : `not a BridgeError: ${e}`))
  const quote = await getQuote(ask, relay)
  same([quote.most, quote.minOut].map(String), ['58936', '9941064'], 'the quote says what arrives at least')
  const done = await bridge(wallet, ask, quote, relay, s => steps.push(s)), tx = VersionedTransaction.deserialize(Buffer.from(sent[0], 'base64')), keys = tx.message.staticAccountKeys, body = tx.message.serialize()
  same(steps, ['checking', 'signing', 'sending'], 'it’s checked, signed, then sent')
  check(tx.signatures.length === 2 && tx.signatures.every((x, i) => ed25519.verify(x, body, keys[i].toBytes())), 'both signatures are there, and right')
  check(done.id === '' && keys[0].toBase58() === from && Buffer.from(tx.message.compiledInstructions[2].data).equals(Buffer.from(burnData(8453, ask.to, 10_000_000n, 58_936n))), 'and what’s sent is exactly what was agreed')
  sent = []
  med = 60_000
  check(/fee rose/.test(await go()), 'a fee above what was agreed stops it')
  med = 52_578; taken = 10_000_001n
  check(/different amount/.test(await go()), 'so does a trial that takes more USDC')
  taken = 10_000_000n; set = Number(RECORD) + 1
  check(/too much SOL/.test(await go()), 'or sets aside too much SOL')
  set = 1_509_100
  check(/didn’t sign/.test(await go({ ...wallet, sign: async (b: Uint8Array) => b })) && /wallet changed/.test(await go({ ...wallet, address: THEM })), 'or a wallet that didn’t sign, or changed')
  same(sent.length, 0, 'and none of those sent anything')
  check(/too little/.test(await getQuote({ ...ask, amount: 100_000n }, relay).then(() => 'passed', e => e.message)), 'ten cents is too little to be worth it')
  globalThis.fetch = real
}

console.log('delivery')
same([readDelivery({ messages: [{ forwardState: 'COMPLETE', destinationMintTxHash: '0x' + 'b'.repeat(64) }] }), readDelivery({ messages: [{ forwardState: 'PENDING' }] }).state, readDelivery({ messages: [{ forwardState: 'FAILED' }] }).state, readDelivery({ messages: [] }).state, readDelivery(null).state, readDelivery({ messages: [{ forwardState: 'COMPLETE', destinationMintTxHash: 'x' }] }).state], [{ state: 'arrived', tx: '0x' + 'b'.repeat(64) }, 'waiting', 'failed', 'waiting', 'waiting', 'waiting'], 'Circle’s has arrived only once the other network’s transaction is seen')
same([readStatus({ status: 'success', txHashes: ['0x' + 'a'.repeat(64)] }), readStatus({ status: 'refund' }).state, readStatus({ status: 'failure' }).state, readStatus({ status: 'pending' }).state, readStatus(null).state, readStatus({ status: 'success', txHashes: ['javascript:1'] })], [{ state: 'arrived', tx: '0x' + 'a'.repeat(64) }, 'refunded', 'failed', 'waiting', 'waiting', { state: 'arrived' }], 'Relay’s words are read, and only real links kept')

console.log(fails ? `\n${fails} failed` : '\nall passed')
process.exit(fails ? 1 : 0)
