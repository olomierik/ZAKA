// The seven agents with real money in a trading wallet, end to end with nothing real: convex/coins.ts and convex/coinTrader.ts
// against a database in memory and stand-ins for Privy (which enforces the wallet's rules and checks our signature), Jupiter
// and Solana. After every story the books must agree with the wallet to the millionth of a dollar.
//   bun scripts/test-soldex-coins.ts          offline
//   bun scripts/test-soldex-coins.ts --live   also has the real Jupiter build each swap and tries it out on Solana, unsigned
import { generateKeyPairSync, verify } from 'node:crypto'
import { ComputeBudgetProgram, Keypair, TransactionInstruction, TransactionMessage, PublicKey, VersionedTransaction } from '@solana/web3.js'
import canonicalize from 'canonicalize'
import { getFunctionName } from 'convex/server'
import { base58, SOL_RPC_SERVER } from '../api/_solCore'
import { COINS, DOLLAR, pastLimit, quoteProblem, sizeOf, startProblem, total, USDC } from '../convex/lib/coins'
import { ATA, JUPITER, SOL_MINT, SYSTEM, TOKEN } from '../convex/lib/live'
import { openDays, pack } from '../src/core/daily'
import { tokenAccounts } from '../src/soldex/lib/chain'

let fails = 0
const check = (ok: boolean, msg: string, more?: unknown) => { if (!ok) fails++; console.log(ok ? '  ✓' : '  ✗', msg, ok || more === undefined ? '' : JSON.stringify(more, (_, x) => (typeof x === 'bigint' ? x + 'n' : x)).slice(0, 700)) }
type Row = Record<string, any>
const later = globalThis.setTimeout, realFetch = globalThis.fetch, warn = console.warn
const BTC = COINS['BTC/USD'].mint, ETH = COINS['ETH/USD'].mint, MIN = 60_000, DAY = 86_400_000
let now = Date.UTC(2027, 0, 5, 0, 5)
const realNow = Date.now

class Db {
  rows = new Map<string, Row>(); n = 0
  all(t: string) { return [...this.rows.values()].filter(r => r._id.startsWith(t + ':')) }
  async get(id: string) { const r = this.rows.get(id); return r ? structuredClone(r) : null }
  async insert(t: string, doc: Row) { const _id = `${t}:${++this.n}`; this.rows.set(_id, { ...structuredClone(doc), _id, _creationTime: now + this.n / 1e4 }); return _id }
  async patch(id: string, c: Row) { const r = this.rows.get(id)!; for (const [k, x] of Object.entries(c)) if (x === undefined) delete r[k]; else r[k] = structuredClone(x) }
  query(t: string) {
    const tests: ((r: Row) => boolean)[] = []; let down = false
    const q: any = { eq: (k: string, x: unknown) => { tests.push(r => r[k] === x); return q }, lte: (k: string, x: number) => { tests.push(r => r[k] <= x); return q } }
    const list = () => { const l = this.all(t).filter(r => tests.every(f => f(r))).map(r => structuredClone(r)); return down ? l.reverse() : l }
    const out: any = { withIndex: (_: string, f?: (x: any) => unknown) => { f?.(q); return out }, order: (o: string) => { down = o === 'desc'; return out }, take: async (n: number) => list().slice(0, n), collect: async () => list(), first: async () => list()[0] ?? null, unique: async () => { const l = list(); if (l.length > 1) throw new Error('more than one'); return l[0] ?? null } }
    return out
  }
}

const signer = generateKeyPairSync('ec', { namedCurve: 'P-256' }), ROUTER = Keypair.generate().publicKey
Object.assign(process.env, { PRIVY_APP_SECRET: 'test', PRIVY_SIGNER_ID: 'quorum', PRIVY_SIGNER_KEY: 'wallet-auth:' + signer.privateKey.export({ type: 'pkcs8', format: 'der' }).toString('base64') })
delete process.env.HELIUS_API_KEY; delete process.env.JUPITER_API_KEY
type Mode = 'lands' | 'lands-silently' | 'slow' | 'never' | 'fails'
class World {
  db = new Db(); jobs: { at: number; name: string; args: any }[] = []; user: { tokenIdentifier: string; subject: string } | null = { tokenIdentifier: 'ann', subject: 'did:privy:ann' }
  main = Keypair.generate(); wallet = Keypair.generate(); sol = 50_000_000; hold: Record<string, bigint> = { [USDC]: 1_000_000_000n, [BTC]: 0n, [ETH]: 0n }
  /** The market's price of each coin in dollars, which may differ from what the agents last read. */ price: Record<string, number> = { [BTC]: 50_000, [ETH]: 1_600 }
  height = 1_000; landed = new Map<string, any>(); modes: Mode[] = []; signed: { side: string; units: bigint }[] = []; orders = 0; pending: VersionedTransaction[] = []; down = false
  delegated = true; policy: any = null; policyId = ''; places: Record<string, [string, string]> = {}; wrapped = ''; steal = false; /** Something that happens while Privy is signing. */ meanwhile: (() => Promise<unknown>) | null = null
  effects = new Map<string, Record<string, bigint>>()
  get address() { return this.wallet.publicKey.toBase58() }
  held(units: bigint) { const b = Buffer.alloc(165); b.writeBigUInt64LE(units, 64); return { lamports: 2_039_280, owner: TOKEN, data: [b.toString('base64'), 'base64'] } }
  accountsNow(plus: Record<string, bigint> = {}) { return new Map<string, any>([[this.address, { lamports: this.sol - (Object.keys(plus).length ? 6_000 : 0), owner: SYSTEM, data: ['', 'base64'] }], ...Object.entries(this.places).map(([m, p]) => [p[0], this.held(this.hold[m] + (plus[m] ?? 0n))] as const)]) }
  allowed(tx: VersionedTransaction) {
    const m = tx.message, keys = m.staticAccountKeys.map(k => k.toBase58())
    return m.compiledInstructions.every(ix => {
      const program = keys[ix.programIdIndex], at = (i: number) => keys[ix.accountKeyIndexes[i]], f: Row = { programId: program }
      if (program === SYSTEM && ix.data[0] === 2) f['Transfer.to'] = at(1)
      if (program === TOKEN) { f.instructionName = ({ 9: 'CloseAccount', 17: 'SyncNative', 3: 'Transfer', 12: 'TransferChecked' } as Row)[ix.data[0]]; if (ix.data[0] === 9) f['CloseAccount.destination'] = at(1) }
      return this.policy.rules.some((r: any) => r.conditions.every((c: any) => (c.operator === 'in' ? c.value.includes(f[c.field]) : c.value === f[c.field])))
    })
  }
  order(q: URLSearchParams) {
    this.orders++
    const input = q.get('inputMint')!, output = q.get('outputMint')!, amount = BigInt(q.get('amount')!), me = this.wallet.publicKey, buy = input === USDC, coin = buy ? output : input
    const out = buy ? BigInt(Math.floor((Number(amount) / DOLLAR / this.price[coin]) * 1e8 * 0.999)) : BigInt(Math.floor((Number(amount) / 1e8) * this.price[coin] * DOLLAR * 0.999)), min = (out * (10_000n - BigInt(q.get('slippageBps')!))) / 10_000n
    const ix = (programId: string, data: number[], keys: [PublicKey, boolean, boolean][]) => new TransactionInstruction({ programId: new PublicKey(programId), data: Buffer.from(data), keys: keys.map(([pubkey, isSigner, isWritable]) => ({ pubkey, isSigner, isWritable })) })
    const list = [ComputeBudgetProgram.setComputeUnitLimit({ units: 200_000 }), ComputeBudgetProgram.setComputeUnitPrice({ microLamports: this.orders }), ix(ATA, [1], [[me, true, true], [new PublicKey(this.places[output][0]), false, true], [me, false, false], [new PublicKey(output), false, false]]), ix(JUPITER, [187], [[me, true, true], [ROUTER, false, true]]),
      ...(this.steal ? [ix(TOKEN, [12], [[new PublicKey(this.places[USDC][0]), false, true], [new PublicKey(USDC), false, false], [ROUTER, false, true], [me, true, false]])] : [])]
    const tx = new VersionedTransaction(new TransactionMessage({ payerKey: me, recentBlockhash: base58(new Uint8Array(32).fill(3)), instructions: list }).compileToV0Message())
    this.effects.set(base58(tx.message.serialize()), { [input]: -amount, [output]: out })
    return { requestId: 'r' + this.orders, inputMint: input, outputMint: output, inAmount: String(amount), outAmount: String(out), otherAmountThreshold: String(min), swapMode: 'ExactIn', slippageBps: Number(q.get('slippageBps')), feeBps: 2, priceImpact: -0.1, inUsdValue: buy ? Number(amount) / DOLLAR : (Number(amount) / 1e8) * this.price[coin], outUsdValue: Number(out) / DOLLAR, taker: q.get('taker'), router: 'metis', routePlan: [], signatureFeePayer: this.address, lastValidBlockHeight: this.height + 150, ...(this.hold[input] < amount ? { errorCode: 1, transaction: '' } : { transaction: Buffer.from(tx.serialize()).toString('base64') }) }
  }
  land(tx: VersionedTransaction, err: unknown = null) {
    const id = base58(tx.signatures[0])
    if (this.landed.has(id)) return
    const before = { ...this.hold }, sol = this.sol; this.sol -= 6_000
    if (!err) for (const [m, n] of Object.entries(this.effects.get(base58(tx.message.serialize()))!)) this.hold[m] += n
    const bal = (h: Record<string, bigint>) => Object.entries(h).filter(([, n]) => n).map(([mint, n]) => ({ owner: this.address, mint, uiTokenAmount: { amount: String(n) } }))
    this.landed.set(id, { meta: { err, preBalances: [sol], postBalances: [this.sol], preTokenBalances: bal(before), postTokenBalances: bal(this.hold) } })
  }
  async fetch(url: string, init: RequestInit = {}): Promise<Response> {
    const u = new URL(url), body = init.body ? JSON.parse(String(init.body)) : null, answer = (x: unknown, status = 200) => new Response(JSON.stringify(x), { status }), h = (init.headers ?? {}) as Record<string, string>
    if (u.hostname === 'api.privy.io') {
      if (u.pathname.startsWith('/v1/users/')) return answer({ linked_accounts: [this.main, this.wallet].map((k, i) => ({ type: 'wallet', chain_type: 'solana', wallet_client_type: 'privy', wallet_index: i, id: 'w' + i, address: k.publicKey.toBase58() })) })
      if (u.pathname === '/v1/policies') { this.policy = body; this.policyId = 'policy' + this.db.n; return answer({ id: this.policyId }) }
      if (u.pathname === '/v1/wallets/w1') return answer({ address: this.address, additional_signers: this.delegated ? [{ signer_id: 'quorum', override_policy_ids: [this.policyId] }] : [] })
      const said = Buffer.from(canonicalize({ version: 1, method: 'POST', url, body, headers: { 'privy-app-id': h['privy-app-id'] } })!)
      if (!verify('sha256', said, signer.publicKey, Buffer.from(h['privy-authorization-signature'] ?? '', 'base64'))) return answer({ error: 'bad signature' }, 401)
      const tx = VersionedTransaction.deserialize(Buffer.from(body.params.transaction, 'base64'))
      if (!this.delegated || !this.allowed(tx)) return answer({ error: 'policy', code: 'policy_violation' }, 400)
      const e = this.effects.get(base58(tx.message.serialize())); if (e) this.signed.push({ side: (e[USDC] ?? 0n) < 0n ? 'buy' : 'sell', units: e[USDC] ?? 0n })
      tx.sign([this.wallet]); if (this.meanwhile) { const f = this.meanwhile; this.meanwhile = null; await f() }
      return answer({ data: { signed_transaction: Buffer.from(tx.serialize()).toString('base64') } })
    }
    if (this.down) throw new Error('down')
    if (u.pathname.endsWith('/order')) return answer(this.order(u.searchParams))
    if (u.pathname.endsWith('/execute')) {
      const tx = VersionedTransaction.deserialize(Buffer.from(body.signedTransaction, 'base64')), mode = this.modes.shift() ?? 'lands'
      if (mode === 'lands' || mode === 'lands-silently') this.land(tx)
      if (mode === 'slow') this.pending.push(tx)
      if (mode === 'fails') this.land(tx, { InstructionError: [5, 'Custom'] })
      if (mode === 'never') this.height += 1_000
      return mode === 'lands' ? answer({ status: 'Success', signature: base58(tx.signatures[0]) }) : answer({ status: 'Failed', code: -1000 })
    }
    const ok = (result: unknown) => answer({ jsonrpc: '2.0', id: 1, result }), p = body.params, seen = this.accountsNow()
    if (body.method === 'getMultipleAccounts') return ok({ value: p[0].map((a: string) => seen.get(a) ?? null) })
    if (body.method === 'getBalance') return ok({ value: this.sol })
    if (body.method === 'getBlockHeight') return ok(this.height)
    if (body.method === 'getTransaction') return ok(this.landed.get(p[0]) ?? null)
    if (body.method === 'getSignatureStatuses') return ok({ value: p[0].map((s: string) => (this.landed.has(s) ? { err: null, confirmationStatus: 'confirmed' } : null)) })
    if (body.method === 'simulateTransaction') { const then = this.accountsNow(this.effects.get(base58(VersionedTransaction.deserialize(Buffer.from(p[0], 'base64')).message.serialize()))!); return ok({ value: { err: null, logs: [], accounts: p[1].accounts.addresses.map((a: string) => then.get(a) ?? null) } }) }
    throw new Error('unexpected call ' + body.method)
  }
  ctx(): any { const call = (ref: any, args: any) => this.run(getFunctionName(ref), args); return { db: this.db, auth: { getUserIdentity: async () => this.user }, runMutation: call, runQuery: call, scheduler: { runAfter: async (ms: number, ref: any, args: any) => { this.jobs.push({ at: now + ms, name: getFunctionName(ref), args }) } } } }
  async run(name: string, args: any = {}): Promise<any> { const [file, fn] = name.split(':'); return structuredClone(await (modules[file] as any)[fn]._handler(this.ctx(), args)) }
  /** Lets the clock run: what's scheduled, and `watch` every five minutes. */
  async pass(ms: number, slowLandsAfter = 30_000) {
    const end = now + ms; let watch = now + 5 * MIN, slow = this.pending.length ? now + slowLandsAfter : Infinity
    for (;;) {
      if (this.pending.length && slow === Infinity) slow = now + slowLandsAfter
      const j = this.jobs.sort((a, b) => a.at - b.at)[0], next = Math.min(j?.at ?? Infinity, watch, slow)
      if (next > end) break
      now = Math.max(now, next)
      if (next === slow) { for (const tx of this.pending.splice(0)) this.land(tx); slow = Infinity } else if (j && j.at <= next) { this.jobs.shift(); await this.run(j.name, j.args) } else { watch += 5 * MIN; await this.run('coins:watch') }
    }
    now = end
  }
}
const modules: Record<string, unknown> = { live: await import('../convex/live'), liveTrader: await import('../convex/liveTrader'), coins: await import('../convex/coins'), coinTrader: await import('../convex/coinTrader'), plan: await import('../convex/plan') }

// ── The sums ─────────────────────────────────────────────────────────

console.log('The sums')
check(sizeOf(0.25, 1000 * DOLLAR, 1000 * DOLLAR) === 250 * DOLLAR && sizeOf(0.25, 100 * DOLLAR, 1000 * DOLLAR) === 100 * DOLLAR && sizeOf(0.4, 1000 * DOLLAR, 1000 * DOLLAR) === 0 && sizeOf(0.05, 60 * DOLLAR, 60 * DOLLAR) === 0 && sizeOf(NaN, 1e9, 1e9) === 0, 'a trade is the agents’ share, never more than there is, never over a third, never tiny')
check(pastLimit(100, 10, 90) && !pastLimit(100, 10, 90.01), 'the loss limit is reached at the limit')
check(quoteProblem('BTC/USD', 'buy', 100_000_000n, 200_000n, 50_000, 0.02) === null && /worse/.test(quoteProblem('BTC/USD', 'buy', 100_000_000n, 190_000n, 50_000, 0.02)!) && /worse/.test(quoteProblem('BTC/USD', 'sell', 90_000_000n, 200_000n, 50_000, 0.03)!) && /didn’t match/.test(quoteProblem('BTC/USD', 'buy', 100_000_000n, 260_000n, 50_000, 0.02)!) && /no fresh price/.test(quoteProblem('BTC/USD', 'buy', 1n, 1n, 0, 1)!), 'a quote far from the agents’ price is refused, too good ones as well')
check(!!startProblem(49, 1e12, 1) && !!startProblem(5001, 1e12, 1) && !!startProblem(100.5, 1e12, 1) && /has 99.99 USDC/.test(startProblem(100, 99_999_999, 1)!) && /0.02 SOL/.test(startProblem(100, 1e9, 0.019)!) && startProblem(100, 1e8, 0.02) === null, 'starting needs a sensible amount, and the money to be there')
check(total(10, [{ state: 'buying', symbol: 'BTC/USD', put: 5, price: 1 }, { state: 'open', symbol: 'BTC/USD', put: 5, units: '200000', price: 1 }], { 'BTC/USD': 50_000 }) === 15 + 100 * DOLLAR, 'worth counts cash, buys on their way and coins')

if (!process.argv.includes('--live-only')) {
  Date.now = () => now
  // Waits pass at once, on the pretend clock.
  globalThis.setTimeout = ((f: () => void, ms = 0) => later(() => { now += Math.max(0, Math.min(ms, 20_000)); f() }, 0)) as typeof setTimeout
  console.warn = () => {}
  let world!: World
  globalThis.fetch = ((url: string, init?: RequestInit) => world.fetch(String(url), init)) as typeof fetch
  const holds = async (w: World, ...symbols: string[]) => { const d = openDays(); d.book.positions = symbols.map(symbol => ({ id: symbol, symbol, market: 'major', strategy: 'breakout', qty: 1, entry: 1, cost: 1, opened: 0, high: 1, poolThen: 1, taken: 0 }) as any); const r = w.db.all('deskRecord')[0]; if (r) await w.db.patch(r._id, { state: pack(d) }); else await w.db.insert('deskRecord', { state: pack(d), at: 0 }) }
  /** Someone with a trading wallet: 1,000 USDC and 0.05 SOL. */
  const fresh = async (usd: number | null = 1000, stop = 20) => {
    const w = world = new World(); for (const m of [USDC, BTC, ETH]) w.places[m] = await tokenAccounts(w.address, m)
    ;[w.wrapped] = await tokenAccounts(w.address, SOL_MINT)
    const flag = await w.db.insert('settings', { key: 'realCrypto', value: 'ann' }), desk = await w.db.insert('deskNow', { prices: { 'BTC/USD': 50_000, 'ETH/USD': 1_600 }, traded: {}, last: {}, at: now }); await holds(w)
    const reads = async (p: Record<string, number> = {}) => { for (const [s, x] of Object.entries(p)) w.price[COINS[s].mint] = x; await w.db.patch(desk, { at: now, prices: { 'BTC/USD': w.price[BTC], 'ETH/USD': w.price[ETH] } }) }
    await w.run('liveTrader:prepare', { address: w.address }); const ready = await w.run('liveTrader:confirm')
    const began = usd === null ? null : await w.run('coinTrader:start', { usd, stop, agreed: true })
    const trade = async (side: 'buy' | 'sell', symbol = 'BTC/USD', share = 0.25, id = `${side}-${symbol}-${now}`) => { const h = new Set((JSON.parse(w.db.all('deskRecord')[0].state).book.positions as Row[]).map(p => p.symbol)); if (side === 'buy') h.add(symbol); else h.delete(symbol); await holds(w, ...h); await w.run('coins:follow', { trades: [{ id, symbol, side, at: now, share }] }) }
    const live = () => w.db.all('coinLives')[0], trades = () => w.db.all('coinTrades')
    /** The books and the wallet, to the millionth. */
    const agrees = () => { const open = trades().filter(t => ['open', 'selling'].includes(t.state)); return live().cash - live().start === Number(w.hold[USDC] - 1_000_000_000n) && [BTC, ETH].every(m => w.hold[m] === open.filter(t => COINS[t.symbol].mint === m).reduce((n, t) => n + BigInt(t.units), 0n)) }
    return { w, flag, ready, began, reads, trade, live, trades, agrees }
  }

  console.log('Starting')
  {
    const f = await fresh(null), go = (a: Row = {}) => f.w.run('coinTrader:start', { usd: 100, stop: 10, agreed: true, ...a })
    check(f.ready.ready && f.w.landed.size === 0, 'Privy proves the wallet’s rules hold, and proving it moves nothing')
    check(/loss limit/.test((await go({ stop: 90 })).problem) && /whole dollars/.test((await go({ usd: 10 })).problem) && /has 1000.00 USDC/.test((await go({ usd: 1001 })).problem), 'it needs a loss limit, a sensible amount, and the money')
    await f.w.db.patch(f.flag, { value: 'off' }); check(/isn’t open/.test((await go()).problem) && !(await f.w.run('coins:mine')).open, 'off means nobody')
    await f.w.db.patch(f.flag, { value: 'on' }); check(/isn’t open/.test((await go()).problem), '“on” in the database isn’t enough: the agents’ record has to pass as well')
    await f.w.db.patch(f.flag, { value: 'bob' }); check(/isn’t open/.test((await go()).problem), 'open to somebody else isn’t open to me'); await f.w.db.patch(f.flag, { value: 'ann' })
    check(!(await go()).problem && f.live().running && /already/.test((await go()).problem), 'then it starts, once')
    f.w.user = null; check(await go().then(() => false, () => true) && (await f.w.run('coins:mine')).live === null, 'signed out, nothing')
  }

  console.log('Trading')
  {
    const f = await fresh(); await f.trade('buy'); await f.w.pass(MIN)
    check(f.trades()[0].state === 'open' && f.trades()[0].spent === 250 * DOLLAR && f.w.signed.length === 1 && f.agrees(), 'the agents buy, and a quarter of the money buys Bitcoin', f.trades())
    await f.trade('buy'); await f.w.pass(MIN); check(f.trades().length === 1, 'one of each at a time'); await f.trade('buy', 'ETH/USD'); await f.w.pass(MIN); check(f.trades().length === 2 && f.agrees(), 'Ether as well')
    await f.reads({ 'BTC/USD': 55_000 }); await f.trade('sell'); await f.w.pass(MIN)
    const t = f.trades()[0]; check(t.state === 'closed' && t.made > 20 * DOLLAR && f.live().won === 1 && f.live().made === t.made && f.agrees(), 'they sell, it sells, and the profit is what Solana says', [t, f.live()])
    const m = await f.w.run('coins:mine'); check(m.live.worth > 1020 * DOLLAR && m.trades.length === 2 && !/walletId|policy|purse"?:"?coin|owner/.test(JSON.stringify(m)), 'the page sees its own trades and no secrets', m)
    check((await (async () => { f.w.user = { tokenIdentifier: 'bob', subject: 'did:privy:bob' }; return f.w.run('coins:mine') })()).live === null, 'and nobody else’s')
    await f.w.run('coins:follow', { trades: [{ id: 'x', symbol: 'NVDA', side: 'buy', at: now, share: 0.2 }] }); check(f.trades().length === 2, 'shares and forex are left alone')
  }
  for (const [mode, what] of [['lands-silently', 'Jupiter says it failed but it landed'], ['slow', 'it takes a while'], ['never', 'it never arrives, and another is made'], ['fails', 'Solana turns it down, and another is made']] as [Mode, string][]) {
    const f = await fresh(); f.w.modes = [mode]; await f.trade('buy'); await f.w.pass(10 * MIN); const once = f.trades()[0].state === 'open' && f.w.hold[USDC] === 750_000_000n && f.agrees()
    f.w.modes = [mode]; await f.reads(); await f.trade('sell'); await f.w.pass(10 * MIN)
    check(once && f.trades()[0].state === 'closed' && f.w.hold[BTC] === 0n && f.agrees(), `bought once and sold once when ${what}`, [f.trades(), f.w.signed.length])
  }
  {
    const f = await fresh(); f.w.price[BTC] = 52_000; await f.trade('buy'); await f.w.pass(10 * MIN); check(!f.w.signed.length && /worse than the market/.test(f.trades()[0].note), 'a price 4% worse than the agents’ isn’t taken', f.trades())
    f.w.price[BTC] = 50_000; await f.w.pass(15 * MIN); check(f.trades()[0].state === 'open', 'and it’s bought when the price is right again')
    f.w.price[BTC] = 45_000; await f.trade('sell'); await f.w.pass(4 * MIN); const waited = f.trades()[0].state === 'selling'; await f.w.pass(60 * MIN); check(waited && f.trades()[0].state === 'closed' && f.agrees(), 'a sale waits a little for a fair price, then gets out', [f.trades()[0], waited])
  }
  {
    const f = await fresh(); f.w.price[BTC] = 60_000; await f.trade('buy'); await f.w.pass(70 * MIN); check(f.trades()[0].state === 'skipped' && f.live().cash === 1000 * DOLLAR && f.agrees(), 'an hour later it’s dropped and the money is back', f.trades())
    const g = await fresh(); g.w.steal = true; await g.trade('buy'); await g.w.pass(20 * MIN); check(!g.w.signed.length && g.w.hold[USDC] === 1_000_000_000n && /more with the coins than swap/.test(g.trades()[0].note), 'a swap that would also send USDC away is refused before Privy is asked', g.trades())
    const h = await fresh(); h.w.sol = 9_000_000; await h.trade('buy'); await h.w.pass(MIN); check(h.trades()[0].state === 'skipped' && /SOL/.test(h.trades()[0].note), 'too little SOL for network costs: not bought, and it says why')
    const i = await fresh(); i.w.hold[USDC] = 100_000_000n; await i.trade('buy'); await i.w.pass(MIN); check(i.trades()[0].state === 'skipped' && /enough USDC/.test(i.trades()[0].note), 'nor when its owner has taken the USDC out')
    const k = await fresh(); await k.trade('buy'); await k.w.pass(MIN); k.w.hold[BTC] = 0n; await k.trade('sell'); await k.w.pass(MIN); check(k.trades()[0].state === 'closed' && k.trades()[0].made === 0 && /weren’t in the wallet/.test(k.trades()[0].note), 'coins its owner moved are let go, and not called a loss')
  }

  console.log('Getting out')
  {
    const f = await fresh(1000, 10); await f.trade('buy'); await f.trade('buy', 'ETH/USD'); await f.w.pass(MIN)
    await f.reads({ 'BTC/USD': 41_000, 'ETH/USD': 1_300 }); await f.w.pass(6 * MIN); check(f.live().running, 'down 9%: it carries on', f.live())
    await f.reads({ 'BTC/USD': 39_500, 'ETH/USD': 1_200 }); await f.w.pass(12 * MIN)
    check(!f.live().running && f.live().stopped === 'loss' && f.trades().every(t => t.state === 'closed' && /loss limit/.test(t.why)) && f.w.hold[BTC] === 0n && f.w.hold[ETH] === 0n && f.agrees(), 'down 10%: everything is sold and it stops', [f.live(), f.trades()])
    await f.reads(); await f.trade('buy', 'BTC/USD', 0.25, 'later'); await f.w.pass(6 * MIN); check(f.trades().length === 2, 'and nothing is bought after that'); check(!(await f.w.run('coinTrader:start', { usd: 100, stop: 10, agreed: true })).problem && f.live().running && !f.live().sellAll && f.live().made === 0, 'until its owner starts again')
  }
  {
    const f = await fresh(); await f.trade('buy'); await f.w.pass(MIN); await f.w.run('coins:stop', { now: false }); await f.w.pass(10 * MIN); check(f.trades()[0].state === 'open' && !f.live().running, 'stopped: what’s held stays until the agents sell'); await f.trade('buy', 'ETH/USD'); await f.trade('sell'); await f.w.pass(MIN); check(f.trades().length === 1 && f.trades()[0].state === 'closed' && f.agrees(), 'and is sold when they do')
    const g = await fresh(); await g.trade('buy'); await g.w.pass(MIN); await g.w.run('coins:stop', { now: true }); await g.w.pass(MIN); check(g.w.hold[BTC] === 0n && g.trades()[0].why === 'You asked' && g.agrees(), '“sell everything now” does')
    const h = await fresh(); await h.trade('buy'); await h.w.run('coins:stop', { now: true }); await h.w.pass(5 * MIN); check(!h.w.signed.length && h.trades()[0].state === 'skipped' && h.live().cash === 1000 * DOLLAR, 'a buy that hadn’t been signed never happens')
    const i = await fresh(); i.w.modes = ['slow']; await i.trade('buy'); await i.w.pass(20_000, 90_000); const onItsWay = !!i.trades()[0].sent; await i.w.run('coins:stop', { now: true }); await i.w.pass(15 * MIN, 60_000); check(onItsWay && i.w.hold[BTC] === 0n && i.trades()[0].state === 'closed' && i.agrees(), 'one already on its way is sold again as soon as it lands', [i.trades(), onItsWay])
    const p = await fresh(); await p.trade('buy'); p.w.meanwhile = () => p.w.run('coins:stop', { now: true }); await p.w.pass(5 * MIN); check(p.w.landed.size === 0 && p.live().cash === 1000 * DOLLAR && p.agrees(), 'stopped at the very moment it’s being signed: it’s never sent', p.trades())
    const off = await fresh(); await off.trade('buy'); off.w.meanwhile = () => off.w.db.patch(off.flag, { value: 'off' }); await off.w.pass(5 * MIN); check(off.w.landed.size === 0 && off.trades()[0].state === 'skipped' && off.agrees(), 'nor when we switch LIVE off at that moment', off.trades())
    const q = await fresh(); await q.trade('buy'); await q.w.db.patch(q.trades()[0]._id, { sent: { signature: 's', until: 1, at: now, kind: 'buy' } }); await q.w.run('coins:stop', { now: true }); await q.w.run('coins:bought', { id: q.trades()[0]._id, units: '499000', spent: 249 * DOLLAR })
    check(q.trades()[0].state === 'selling' && q.live().cash === 751 * DOLLAR, 'one that lands after the stop is on its way out at once, and money not used comes back', [q.trades(), q.live()])
    const j = await fresh(); await j.trade('buy'); await j.w.pass(MIN); await holds(j.w); await j.w.pass(6 * MIN); check(j.trades()[0].state === 'closed', 'a sale everyone missed is caught within five minutes')
    const k = await fresh(); await k.trade('buy'); await k.w.pass(MIN); await k.w.db.patch(k.flag, { value: 'off' }); await k.trade('buy', 'ETH/USD'); await k.trade('sell'); await k.w.pass(MIN); check(k.trades().length === 1 && k.trades()[0].state === 'closed', 'switched off by us: nothing new, and what’s held is still sold')
    const l = await fresh(); await l.trade('buy'); await l.w.pass(MIN); await l.w.pass(60 * MIN); await l.trade('sell'); await l.w.pass(10 * MIN); check(l.trades()[0].state === 'closed', 'our prices stopped arriving an hour ago: a sale still goes through', l.trades())
    const m = await fresh(); await m.w.pass(60 * MIN); await m.trade('buy'); await m.w.pass(10 * MIN); check(!m.w.signed.length, 'but nothing is bought without fresh prices')
    const n = await fresh(); await n.trade('buy'); await n.w.pass(MIN); n.w.down = true; await n.reads(); await n.trade('sell'); await n.w.pass(20 * MIN); const stuck = n.trades()[0].state; n.w.down = false; await n.reads(); await n.w.pass(15 * MIN); check(stuck === 'selling' && n.trades()[0].state === 'closed' && n.agrees(), 'Jupiter and Solana down for twenty minutes: it keeps trying until it’s sold', n.trades())
    const o = await fresh(); await o.trade('buy'); await o.w.pass(MIN); o.w.delegated = false; await o.w.run('liveTrader:confirm'); check(!o.live().running && o.live().stopped === 'permission', 'its owner takes our permission back: it stops'); const signed = o.w.signed.length; await o.trade('sell'); await o.w.pass(5 * MIN); check(o.w.signed.length === signed, 'and we can’t touch the wallet any more')
  }

  console.log('Paying for it')
  {
    const f = await fresh(null); await f.w.db.insert('settings', { key: 'plan', value: 'on' }); await f.w.run('coinTrader:start', { usd: 1000, stop: 20, agreed: true }); check(f.w.db.all('plans').length === 1, 'the free days start when somebody goes LIVE')
    await f.trade('buy'); await f.w.pass(MIN); now += 15 * DAY; await f.reads(); await f.trade('buy', 'ETH/USD'); await f.trade('sell'); await f.w.pass(MIN); check(f.trades().length === 1 && f.trades()[0].state === 'closed', 'once they’re over nothing new is bought, and what’s held is sold')
    await f.w.run('coins:stop', { now: true }); check(/subscription/.test((await f.w.run('coinTrader:start', { usd: 100, stop: 20, agreed: true })).problem), 'and it can’t be started again without paying')
  }
  Date.now = realNow; globalThis.setTimeout = later; globalThis.fetch = realFetch; console.warn = warn
}

if (process.argv.some(a => a.startsWith('--live'))) {
  console.log('With the real Jupiter and Solana, unsigned')
  const { swapFor } = await import('../convex/liveTrader'), node = async (method: string, params: unknown[]) => { for (const u of SOL_RPC_SERVER) { const j: any = await fetch(u, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }), signal: AbortSignal.timeout(12_000) }).then(r => r.json()).catch(() => null); if (j?.result) return j.result } return null }
  const cb = await Promise.all(['BTC-USD', 'ETH-USD'].map(p => fetch(`https://api.exchange.coinbase.com/products/${p}/ticker`).then(r => r.json()).then((x: any) => Number(x.price)))), price: Record<string, number> = { 'BTC/USD': cb[0], 'ETH/USD': cb[1] }
  // Ordinary public wallets that happen to hold each coin. They're only read and pretended with; nothing is ever signed.
  const holders = async (mint: string, least: number) => {
    const out: string[] = []
    for (const s of ((await node('getSignaturesForAddress', [mint, { limit: 24 }])) ?? []).filter((x: Row) => !x.err)) {
      const t = await node('getTransaction', [s.signature, { encoding: 'jsonParsed', maxSupportedTransactionVersion: 0, commitment: 'confirmed' }]), who = t?.transaction.message.accountKeys.find((k: Row) => k.signer)?.pubkey
      if (!who || out.includes(who)) continue
      const held = (t.meta.postTokenBalances ?? []).filter((b: Row) => b.owner === who && b.mint === mint).reduce((n: number, b: Row) => n + Number(b.uiTokenAmount.amount), 0)
      if (held < least || !((await node('getBalance', [who]))?.value > 20_000_000)) continue
      out.push(who)
      if (out.length === 3) break
    }
    return out
  }
  const [rich, btc, eth] = await Promise.all([holders(USDC, 50e6), holders(BTC, 20_000), holders(ETH, 1_000_000)])
  const shape = async (what: string, symbol: string, side: 'buy' | 'sell', takers: string[], amount: bigint) => {
    if (!takers.length) { console.log('  –', what, 'no wallet found to pretend with just now'); return }
    // Many of these wallets belong to bots, whose own trading spoils a trial. So it tries the next one.
    for (const [i, taker] of takers.entries()) try {
      const mint = COINS[symbol].mint, { order, tx } = await swapFor({ inputMint: side === 'buy' ? USDC : mint, outputMint: side === 'buy' ? mint : USDC, amount, taker, slippageBps: 50 })
      const bad = quoteProblem(symbol, side, side === 'buy' ? amount : order.minOut, side === 'buy' ? order.minOut : amount, price[symbol], 0.025), out = side === 'buy' ? (Number(order.out) / 1e8) * price[symbol] : Number(order.out) / 1e6, put = side === 'buy' ? Number(amount) / 1e6 : (Number(amount) / 1e8) * price[symbol]
      check(!bad, `${what}: checked, tried out on Solana, and ${((1 - out / put) * 100).toFixed(2)}% from Coinbase’s price (${tx.serialize().length} bytes)`, bad)
      return
    } catch (e) { if (i === takers.length - 1) check(false, what, String(e)) }
  }
  await shape('$50 into Bitcoin', 'BTC/USD', 'buy', rich, 50_000_000n); await shape('$50 into Ether', 'ETH/USD', 'buy', rich, 50_000_000n); await shape('Bitcoin into USDC', 'BTC/USD', 'sell', btc, 20_000n); await shape('Ether into USDC', 'ETH/USD', 'sell', eth, 1_000_000n)
}
console.log(fails ? `\n${fails} failed` : '\nAll passed')
process.exit(fails ? 1 : 0)
