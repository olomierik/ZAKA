// Real trading for agents, end to end with nothing real: convex/live.ts and convex/liveTrader.ts run against a database in
// memory and stand-ins for Privy (which enforces the wallet's rules and checks SOLSENSE's signature), Jupiter and Solana.
import { generateKeyPairSync, verify } from 'node:crypto'
import { Keypair, PublicKey, SystemProgram, ComputeBudgetProgram, TransactionInstruction, TransactionMessage, VersionedTransaction } from '@solana/web3.js'
import canonicalize from 'canonicalize'
import { getFunctionName } from 'convex/server'
import { base58 } from '../api/_solCore'
import { FEE_WALLET } from '../convex/lib/claim'
import { ATA, finish, JUPITER, LAST_COST, ordered, policyOf, SOL_MINT, startProblem, swapProblem, SYSTEM, TOKEN, TOKEN_2022, type Shape } from '../convex/lib/live'
import { DEFAULTS } from '../convex/lib/agentsSettings'
import { tokenAccounts } from '../src/soldex/lib/chain'

let failures = 0, passed = 0
const check = (ok: boolean, what: string) => { if (ok) passed++; else { failures++; console.error('FAIL', what) } }
const text = (x: unknown) => JSON.stringify(x, (_, v) => (typeof v === 'bigint' ? `${v}n` : v))
const same = (a: unknown, b: unknown, what: string) => check(text(a) === text(b), `${what}: ${text(a)} instead of ${text(b)}`)

// Waits are played 500 times faster.
const later = globalThis.setTimeout
globalThis.setTimeout = ((f: () => void, ms = 0) => later(f, ms / 500)) as typeof setTimeout
console.warn = () => {}
const complaints: string[] = []
console.error = ((real) => (...a: unknown[]) => { if (String(a[0]).startsWith('live:')) complaints.push(String(a[0])); else real(...a) })(console.error)

// ── A database in memory, as much of Convex's as these files use ─────

type Row = Record<string, any>
class Db {
  rows = new Map<string, Row>(); n = 0
  async get(id: string) { const r = this.rows.get(id); return r ? { ...r } : null }
  async insert(table: string, doc: Row) { const _id = `${table}:${++this.n}`; this.rows.set(_id, { ...doc, _id, _creationTime: this.n }); return _id }
  async patch(id: string, change: Row) { const r = this.rows.get(id); if (!r) throw new Error('nothing to patch'); for (const [k, v] of Object.entries(change)) if (v === undefined) delete r[k]; else r[k] = v }
  async delete(id: string) { this.rows.delete(id) }
  normalizeId(table: string, id: string) { return id.startsWith(table + ':') ? id : null }
  all(table: string) { return [...this.rows.values()].filter(r => r._id.startsWith(table + ':')) }
  query(table: string) {
    const tests: ((r: Row) => boolean)[] = []; let back = false
    const q = { eq: (k: string, v: unknown) => { tests.push(r => r[k] === v); return q }, lte: (k: string, v: number) => { tests.push(r => r[k] <= v); return q } }
    const list = () => { const l = this.all(table).filter(r => tests.every(t => t(r))).map(r => ({ ...r })); return back ? l.reverse() : l }
    const out = { withIndex: (_: string, f?: (x: typeof q) => unknown) => { f?.(q); return out }, order: (o: string) => { back = o === 'desc'; return out }, take: async (n: number) => list().slice(0, n), collect: async () => list(), first: async () => list()[0] ?? null, unique: async () => { const l = list(); if (l.length > 1) throw new Error('more than one'); return l[0] ?? null } }
    return out
  }
}

// ── A stand-in Solana with one coin, and Jupiter's market in it ──────

const RENT = 767_350, NET = 6_000, COIN = Keypair.generate().publicKey.toBase58(), ROUTER = Keypair.generate().publicKey
const signer = generateKeyPairSync('ec', { namedCurve: 'P-256' })
Object.assign(process.env, { PRIVY_APP_SECRET: 'test', PRIVY_SIGNER_ID: 'quorum', PRIVY_SIGNER_KEY: 'wallet-auth:' + signer.privateKey.export({ type: 'pkcs8', format: 'der' }).toString('base64') })
delete process.env.HELIUS_API_KEY; delete process.env.JUPITER_API_KEY

type Mode = 'lands' | 'lands-silently' | 'slow' | 'never' | 'fails'
class World {
  db = new Db(); jobs: { name: string; args: any }[] = []; user: { tokenIdentifier: string; subject: string } | null = { tokenIdentifier: 'privy|ann', subject: 'did:privy:ann' }
  main = Keypair.generate(); wallet = Keypair.generate(); sol = 1_000_000_000; units = 0n; account = false; fees = 0
  /** Lamports for one unit. */ price = 0.001
  height = 1_000; landed = new Map<string, any>(); modes: Mode[] = []; signed: string[] = []; asked = 0; orders = 0; pending: VersionedTransaction[] = []
  delegated = true; policy: any = null; policyId = ''; lax = false; no2022 = false; twist: ((list: TransactionInstruction[]) => TransactionInstruction[]) | null = null
  places!: { wrapped: string; coin: [string, string] }
  /** Transactions whose last block has passed. */ late = new Set<string>()
  /** What each transaction would do, by its message. */ effects = new Map<string, { sol: number; units: bigint }>()

  get address() { return this.wallet.publicKey.toBase58() }
  accountsNow() { return new Map<string, any>([[this.address, { lamports: this.sol, owner: SYSTEM, data: ['', 'base64'] }], ...(this.account ? [[this.places.coin[1], this.held(this.units)] as const] : [])]) }
  held(units: bigint) { const b = Buffer.alloc(165); b.writeBigUInt64LE(units, 64); return { lamports: RENT, owner: TOKEN_2022, data: [b.toString('base64'), 'base64'] } }

  allowed(tx: VersionedTransaction) {
    const m = tx.message, keys = m.staticAccountKeys.map(k => k.toBase58())
    return m.compiledInstructions.every(ix => {
      const program = keys[ix.programIdIndex], at = (i: number) => keys[ix.accountKeyIndexes[i]]
      const fields: Record<string, string> = { programId: program }
      if (program === SYSTEM && ix.data[0] === 2) fields['Transfer.to'] = at(1)
      if (program === TOKEN || (program === TOKEN_2022 && !this.no2022)) { fields.instructionName = ({ 9: 'CloseAccount', 17: 'SyncNative', 3: 'Transfer', 4: 'Approve' } as Row)[ix.data[0]]; if (ix.data[0] === 9) fields['CloseAccount.destination'] = at(1) }
      return this.lax || this.policy.rules.some((r: any) => r.method === 'signTransaction' && r.conditions.every((c: any) => (c.operator === 'in' ? c.value.includes(fields[c.field]) : c.value === fields[c.field])))
    })
  }

  order(q: URLSearchParams) {
    this.orders++
    const buy = q.get('inputMint') === SOL_MINT, amount = BigInt(q.get('amount')!), me = this.wallet.publicKey, wrapped = new PublicKey(this.places.wrapped)
    const out = buy ? BigInt(Math.floor(Number(amount) / this.price)) : BigInt(Math.floor(Number(amount) * this.price)), min = (out * (10_000n - BigInt(q.get('slippageBps')!))) / 10_000n
    const ix = (programId: string, data: number[], keys: [PublicKey, boolean, boolean][]) => new TransactionInstruction({ programId: new PublicKey(programId), data: Buffer.from(data), keys: keys.map(([pubkey, isSigner, isWritable]) => ({ pubkey, isSigner, isWritable })) })
    let list = [
      ComputeBudgetProgram.setComputeUnitLimit({ units: 200_000 }), ComputeBudgetProgram.setComputeUnitPrice({ microLamports: this.orders }),
      ix(ATA, [1], [[me, true, true], [wrapped, false, true], [me, false, false], [new PublicKey(SOL_MINT), false, false]]),
      ...(buy ? [SystemProgram.transfer({ fromPubkey: me, toPubkey: wrapped, lamports: Number(amount) }), ix(TOKEN, [17], [[wrapped, false, true]])] : []),
      ix(JUPITER, [187], [[me, true, true], [ROUTER, false, true]]), ix(TOKEN, [9], [[wrapped, false, true], [me, false, true], [me, true, false]]),
    ]
    if (this.twist) list = this.twist(list)
    const tx = new VersionedTransaction(new TransactionMessage({ payerKey: me, recentBlockhash: base58(new Uint8Array(32).fill(3)), instructions: list }).compileToV0Message())
    this.effects.set(base58(tx.message.serialize()), buy ? { sol: -Number(amount) - NET - (this.account ? 0 : RENT), units: out } : { sol: Number(out) - NET, units: -amount })
    const short = buy ? BigInt(this.sol) < amount : amount > this.units
    return { requestId: 'r' + this.orders, inputMint: q.get('inputMint'), outputMint: q.get('outputMint'), inAmount: String(amount), outAmount: String(out), otherAmountThreshold: String(min), swapMode: 'ExactIn', slippageBps: Number(q.get('slippageBps')), feeBps: 10, priceImpact: -0.5, inUsdValue: 2, outUsdValue: 1.98, taker: q.get('taker'), router: 'metis', routePlan: [], signatureFeePayer: this.address, lastValidBlockHeight: this.height + 150, ...(short ? { transaction: '', errorCode: 1, errorMessage: 'Insufficient funds' } : { transaction: Buffer.from(tx.serialize()).toString('base64') }) }
  }

  land(tx: VersionedTransaction, err: unknown = null) {
    const id = base58(tx.signatures[0])
    if (this.landed.has(id)) return id
    const message = base58(tx.message.serialize()), swap = this.effects.get(message), before = { sol: this.sol, units: this.units }
    if (err) this.sol -= NET
    else if (swap) { this.sol += swap.sol; this.units += swap.units; this.account = true }
    else {
      const keys = tx.message.staticAccountKeys.map(k => k.toBase58())
      this.sol -= LAST_COST
      for (const ix of tx.message.compiledInstructions) {
        const program = keys[ix.programIdIndex]
        if (program === TOKEN_2022 && ix.data[0] === 9) { check(this.units === 0n && this.account, 'only an empty account is closed'); this.account = false; this.sol += RENT }
        if (program === SYSTEM) { const n = Number(Buffer.from(ix.data).readBigUInt64LE(4)); check(keys[ix.accountKeyIndexes[1]] === FEE_WALLET, 'the last transaction pays only the fee wallet'); this.sol -= n; this.fees += n }
      }
    }
    const token = (n: bigint) => (n ? [{ owner: this.address, mint: COIN, uiTokenAmount: { amount: String(n) } }] : [])
    this.landed.set(id, { meta: { err, preBalances: [before.sol, 9], postBalances: [this.sol, 9], preTokenBalances: token(before.units), postTokenBalances: token(this.units) } })
    return id
  }

  async fetch(url: string, init: RequestInit = {}): Promise<Response> {
    const u = new URL(url), body = init.body ? JSON.parse(String(init.body)) : null, answer = (x: unknown, status = 200) => new Response(JSON.stringify(x), { status }), h = (init.headers ?? {}) as Record<string, string>
    if (u.hostname === 'api.privy.io') {
      if (h.authorization !== `Basic ${Buffer.from(`${h['privy-app-id']}:test`).toString('base64')}`) return answer({ error: 'who?' }, 401)
      if (u.pathname.startsWith('/v1/users/')) return answer({ linked_accounts: [{ type: 'email', address: 'a@b.c' }, ...[this.main, this.wallet].map((k, i) => ({ type: 'wallet', chain_type: 'solana', wallet_client_type: 'privy', wallet_index: i, id: 'w' + i, address: k.publicKey.toBase58() }))] })
      if (u.pathname === '/v1/policies') { this.policy = body; this.policyId = 'policy' + this.db.n; return answer({ id: this.policyId }) }
      if (u.pathname === '/v1/wallets/w1') return answer({ address: this.address, additional_signers: this.delegated ? [{ signer_id: 'quorum', override_policy_ids: [this.policyId] }] : [] })
      if (u.pathname === '/v1/wallets/w1/rpc') {
        this.asked++
        const said = Buffer.from(canonicalize({ version: 1, method: 'POST', url, body, headers: { 'privy-app-id': h['privy-app-id'] } })!)
        if (!verify('sha256', said, signer.publicKey, Buffer.from(h['privy-authorization-signature'] ?? '', 'base64'))) return answer({ error: 'bad signature' }, 401)
        const tx = VersionedTransaction.deserialize(Buffer.from(body.params.transaction, 'base64'))
        if (!this.delegated || !this.allowed(tx)) return answer({ error: 'policy', code: 'policy_violation' }, 400)
        tx.sign([this.wallet]); this.signed.push(base58(tx.signatures[0]))
        return answer({ method: 'signTransaction', data: { signed_transaction: Buffer.from(tx.serialize()).toString('base64'), encoding: 'base64' } })
      }
      return answer({ error: 'no such page' }, 404)
    }
    if (u.pathname.endsWith('/order')) return answer(this.order(u.searchParams))
    if (u.pathname.endsWith('/execute')) {
      const tx = VersionedTransaction.deserialize(Buffer.from(body.signedTransaction, 'base64')), id = base58(tx.signatures[0]), mode = this.modes.shift() ?? 'lands'
      if (mode === 'lands' || mode === 'lands-silently') this.land(tx)
      if (mode === 'slow') this.pending.push(tx)
      if (mode === 'fails') { this.land(tx, { InstructionError: [5, 'Custom'] }); return answer({ status: 'Failed', signature: id, code: -1000 }) }
      if (mode === 'never') { this.height += 1_000; return answer({ status: 'Failed', code: -1005 }) }
      return mode === 'lands' ? answer({ status: 'Success', signature: id }) : answer({ status: 'Failed', code: -1000 })
    }
    const ok = (result: unknown) => answer({ jsonrpc: '2.0', id: 1, result }), p = body.params, now = this.accountsNow()
    switch (body.method) {
      case 'getMultipleAccounts': return ok({ value: p[0].map((a: string) => now.get(a) ?? null) })
      case 'getBalance': return ok({ value: this.sol })
      case 'getLatestBlockhash': return ok({ value: { blockhash: base58(new Uint8Array(32).fill(this.height / 100 + 1)), lastValidBlockHeight: this.height + 150 } })
      case 'getBlockHeight': return ok(this.height)
      case 'getTransaction': return ok(this.landed.get(p[0]) ?? null)
      case 'getSignatureStatuses': return ok({ value: p[0].map((s: string) => (this.landed.has(s) ? { err: null, confirmationStatus: 'confirmed' } : null)) })
      case 'sendTransaction': { const tx = VersionedTransaction.deserialize(Buffer.from(p[0], 'base64')); const id = base58(tx.signatures[0]); if (this.modes[0] === 'never') { this.modes.shift(); this.height += 1_000; this.late.add(id) } return ok(this.late.has(id) ? id : this.land(tx)) }
      case 'simulateTransaction': {
        const e = this.effects.get(base58(VersionedTransaction.deserialize(Buffer.from(p[0], 'base64')).message.serialize()))!
        now.set(this.address, { ...now.get(this.address), lamports: this.sol + e.sol }); now.set(this.places.coin[1], this.held(this.units + e.units))
        return ok({ value: { err: null, logs: [], accounts: p[1].accounts.addresses.map((a: string) => now.get(a) ?? null) } })
      }
    }
    throw new Error('unexpected call ' + url)
  }

  ctx(): any {
    const call = (ref: any, args: any) => this.run(getFunctionName(ref), args)
    return { db: this.db, auth: { getUserIdentity: async () => this.user }, runMutation: call, runQuery: call, scheduler: { runAfter: async (_: number, ref: any, args: any) => { this.jobs.push({ name: getFunctionName(ref), args }) } } }
  }
  async run(name: string, args: any = {}) { const [file, fn] = name.split(':'), f = (modules[file] as any)[fn], go = () => f._handler(this.ctx(), args); return f.isAction ? await go() : await still(go) }
  /** Runs what was scheduled, until nothing is left. Trades waiting for another try get it at once. */
  async settle(rounds = 1) {
    for (let i = 0; i < rounds; i++) {
      while (this.jobs.length) { const j = this.jobs.shift()!; await this.run(j.name, j.args) }
      // What was slow lands one round later, while the trade is still being followed.
      if (i === 1) for (const tx of this.pending.splice(0)) this.land(tx)
      if (i + 1 < rounds) { for (const t of this.db.all('liveTrades')) if (t.state !== 'open') t.next = 0; await this.run('live:watch') }
    }
  }
}
/** Convex holds the clock still while a query or a mutation runs, so this does too. */
const clock = Date.now
let held = 0
async function still<T>(work: () => Promise<T>): Promise<T> {
  if (!held++) { const at = clock(); Date.now = () => at }
  try { return await work() } finally { if (!--held) Date.now = clock }
}
const modules: Record<string, unknown> = { live: await import('../convex/live'), liveTrader: await import('../convex/liveTrader') }
let world!: World
globalThis.fetch = ((url: string, init?: RequestInit) => world.fetch(String(url), init)) as typeof fetch

const SOL_USD = 60
/** A person with a trading wallet of 1 SOL, and an agent that just bought the coin. */
async function fresh(ready = true) {
  const w = world = new World(), [wrapped] = await tokenAccounts(w.address, SOL_MINT)
  w.places = { wrapped, coin: await tokenAccounts(w.address, COIN) }
  await w.db.insert('settings', { key: 'live', value: 'on' })
  await w.db.insert('agentCrew', { at: Date.now(), solUsd: SOL_USD })
  const agent = await w.db.insert('agents', { owner: 'house', name: 'Sense Rebound', face: 1, running: true, settings: DEFAULTS.rebound })
  const won = Array.from({ length: 320 }, (_, i) => (i % 2 ? 6 : -3))
  await w.db.insert('agentProof', { strategy: 'rebound', since: Date.now() - 40 * 86_400_000, percents: won, recent: [], luck: { percents: Array.from({ length: 320 }, () => -1), recent: [] } })
  if (ready) { await w.run('liveTrader:prepare', { address: w.address }); await w.run('liveTrader:confirm') }
  const lead = async () => w.db.insert('agentTrades', { agent, mint: COIN, symbol: 'COIN', state: 'open', price: 1 })
  const buy = async () => { const live = w.db.all('agentLives')[0]; if (live) live.recent = []; const trade = await lead(); await w.run('live:opened', { trade, price: 1, liquidity: 100_000, solUsd: SOL_USD }); return trade }
  const sell = async (trade: string, ended = 'take') => { await w.db.patch(trade, { state: 'selling', ended }); await w.run('live:ending', { trade }) }
  const live = () => w.db.all('agentLives')[0], trades = () => w.db.all('liveTrades')
  return { w, agent, buy, sell, live, trades, start: (usd = 50) => w.run('liveTrader:start', { agent, usd, agreed: true }) }
}
/** The budget's books and the wallet must agree, to the lamport. */
const agrees = (f: Awaited<ReturnType<typeof fresh>>, before: number, what: string) => same(Math.round((f.live().cash - f.live().start) * 1e9), f.w.sol - before, what)

// ── The rules on their own ───────────────────────────────────────────

{
  const e = finish(32_000_000, 40_000_000, RENT)
  same([e.fee, e.kept, e.won, e.last], [Math.floor((8_000_000 + RENT - LAST_COST) * 0.05), 8_000_000 + RENT - LAST_COST - e.fee, true, true], 'the fee is 5% of what is left after every cost')
  same([finish(32_000_000, 30_000_000, RENT).fee, finish(32_000_000, 30_000_000, 0).last, finish(32_000_000, 32_005_000, 0).fee], [0, false, 0], 'a loss pays nothing, and neither does a gain smaller than its costs')
  check(/too small/.test(startProblem(0.05, 5, 9)!) && /needs 0.100 SOL more/.test(startProblem(0.6, 20, 0.5)!) && startProblem(0.6, 20, 0.6) === null, 'a budget needs trades worth making and the money to be there')
  const odd = { b: [1, { d: 'é"\n', c: null }], a: true, z: undefined }
  same(ordered(odd), canonicalize(odd), 'Privy’s request is written the way its standard says')
  const me = 'Me', wrapped = 'Wrapped', data = (first: number, lamports = 5n) => { const b = Buffer.alloc(12); b[0] = first; b.writeBigUInt64LE(lamports, 4); return new Uint8Array(b) }
  const swap = { program: JUPITER, accounts: [me], data: data(1) }, tx = (...more: Shape['instructions']): Shape => ({ feePayer: me, signers: [me], instructions: [swap, ...more] }), bad = (s: Shape) => swapProblem(s, me, wrapped, 5n)
  same([bad(tx()), bad(tx({ program: SYSTEM, accounts: [me, wrapped], data: data(2) }, { program: TOKEN, accounts: [wrapped, me, me], data: data(9) }))], [null, null], 'a plain swap passes')
  for (const [name, s] of Object.entries({
    'SOL to someone else': tx({ program: SYSTEM, accounts: [me, 'Thief'], data: data(2) }), 'more SOL than the trade': tx({ program: SYSTEM, accounts: [me, wrapped], data: data(2, 6n) }), 'another system call': tx({ program: SYSTEM, accounts: [me, wrapped], data: data(3) }),
    'an approval': tx({ program: TOKEN, accounts: ['c', 'Thief', me], data: data(4) }), 'a coin transfer': tx({ program: TOKEN_2022, accounts: ['c', 'Thief', me], data: data(3) }), 'an account closed to someone else': tx({ program: TOKEN, accounts: ['c', 'Thief', me], data: data(9) }),
    'an account for someone else': tx({ program: ATA, accounts: [me, 'x', 'Thief'], data: data(1) }), 'an unknown program': tx({ program: 'Other', accounts: [], data: data(1) }), 'two swaps': tx(swap), 'no swap': { ...tx(), instructions: [] },
    'another payer': { ...tx(), feePayer: 'x' }, 'another signer': { ...tx(), signers: [me, 'x'] }, 'a swap for someone else': { ...tx(), instructions: [{ ...swap, accounts: ['x'] }] },
  })) check(bad(s) !== null, `refused before signing: ${name}`)
  check(policyOf(me, wrapped).rules.every(r => r.action === 'ALLOW' && r.method === 'signTransaction') && !JSON.stringify(policyOf(me, wrapped)).includes('signMessage'), 'Privy’s rules only ever allow signing these transactions')
}

// ── Setting up ───────────────────────────────────────────────────────

{
  const f = await fresh(false), w = f.w
  check(/wallet of its own/.test((await w.run('liveTrader:prepare', { address: w.main.publicKey.toBase58() })).problem), 'the everyday wallet can’t be the trading wallet')
  check(/isn’t one of yours/.test((await w.run('liveTrader:prepare', { address: Keypair.generate().publicKey.toBase58() })).problem), 'nor can somebody else’s')
  const p = await w.run('liveTrader:prepare', { address: w.address })
  same([p.signer, p.policy], ['quorum', w.policyId], 'the person is asked to allow SOLSENSE’s key under this wallet’s rules')
  check(/trading wallet/.test((await f.start()).problem), 'nothing starts before the rules are proven')
  same(await w.run('liveTrader:confirm'), { ready: true }, 'the rules hold: a stranger is refused, trading and the fee are allowed')
  same(w.landed.size, 0, 'and proving it moved nothing')
  w.lax = true
  check(!(await w.run('liveTrader:confirm')).ready && complaints.some(c => /stranger/.test(c)), 'a wallet whose rules let SOL out never goes live')
  w.lax = false; await w.run('liveTrader:confirm'); await f.start()
  check(f.live().running && w.db.all('agents')[0].lives === 1, 'it starts, and the agent counts it')
  w.delegated = false
  same([(await w.run('liveTrader:confirm')).ready, f.live().running, w.db.all('agents')[0].lives], [false, false, 0], 'taking the permission back stops everything')
  w.user = null
  check(await w.run('liveTrader:prepare', { address: w.address }).then(() => false, () => true), 'signed out, nothing can be set up')
}
{
  const f = await fresh()
  f.w.sol = 100_000_000
  check(/SOL more/.test((await f.start()).problem), 'a budget bigger than the wallet is refused')
  f.w.sol = 1e9; await f.start()
  check(/already/.test((await f.start()).problem), 'and so is a second one for the same agent')
  await f.w.db.patch(f.w.db.all('settings')[0]._id, { value: 'privy|bob' })
  same([(await f.w.run('live:mine')).open, (await f.buy(), f.trades().length)], [false, 0], 'open to one account means only that one')
  await f.w.db.patch(f.w.db.all('settings')[0]._id, { value: 'off' })
  same((await f.buy(), f.trades().length), 0, 'and off means nobody')
}

// ── Trades ───────────────────────────────────────────────────────────

{
  const f = await fresh(); await f.start(); const w = f.w, before = w.sol, t = await f.buy(); await w.settle()
  same([f.trades()[0].state, w.units > 0n, w.signed.length], ['open', true, 3], 'the agent buys and so does the real wallet, with one signature')
  same(f.trades()[0].spent, before - w.sol, 'what it cost is what left the wallet, deposit and all')
  w.price *= 1.2; await f.sell(t); await w.settle()
  const d = f.trades()[0], profit = d.got + RENT - LAST_COST - d.spent
  same([d.state, d.fee, w.fees, w.units, w.account], ['closed', Math.floor(profit * 0.05), Math.floor(profit * 0.05), 0n, false], 'a win: 5% of the real profit is in SOLSENSE’s wallet, and the coin’s account is closed')
  agrees(f, before, 'the books match the wallet after a win')
  same([f.live().trades, f.live().won, d.kept], [1, 1, w.sol - before], 'and what it kept is what the wallet gained')
}
{
  const f = await fresh(); await f.start(); const w = f.w, before = w.sol, t = await f.buy(); await w.settle(); w.price *= 0.9; await f.sell(t, 'stop'); await w.settle()
  same([f.trades()[0].state, w.fees, f.live().won, f.live().losses, w.account], ['closed', 0, 0, 1, false], 'a loss pays nothing, and still gets the deposit back'); agrees(f, before, 'the books match after a loss')
}
for (const [mode, tries, what] of [['lands-silently', 0, 'Jupiter says it failed but Solana has it'], ['slow', 0, 'Solana takes a long time over it'], ['never', 1, 'it never reached Solana'], ['fails', 1, 'Solana turned it down']] as const) {
  const f = await fresh(); await f.start(); const w = f.w, before = w.sol; w.modes = [mode]; const t = await f.buy(); await w.settle(3)
  const one = f.trades()[0].spent, amount = Math.round(f.trades()[0].sol * 1e9)
  same([f.trades().length, f.trades()[0].state, one, w.signed.length - 2], [1, 'open', amount + NET + RENT, 1 + tries], `bought once when ${what}`)
  w.modes = [mode]; w.price *= 1.3; await f.sell(t); await w.settle(4)
  same([f.trades()[0].state, w.units, w.fees], ['closed', 0n, f.trades()[0].fee], `sold once when ${what}`)
  if (mode !== 'fails') agrees(f, before, `the books match when ${what}`)
}
{
  const f = await fresh(); await f.start(); const w = f.w, t = await f.buy(); await w.settle(); w.price *= 1.5; w.modes = ['lands', 'never']; await f.sell(t); await w.settle(1)
  same([f.trades()[0].state, w.fees], ['last', 0], 'a fee payment that got lost is still owed')
  await w.settle(3); same([f.trades()[0].state, w.fees > 0, w.fees], ['closed', true, f.trades()[0].fee], 'and is paid once, later')
}
{
  const f = await fresh(); await f.start(); const w = f.w, before = w.sol; w.no2022 = true; const t = await f.buy(); await w.settle(); w.price *= 1.5; await f.sell(t); await w.settle(6)
  same([f.trades()[0].state, w.fees > 0, w.account], ['closed', true, true], 'if Privy won’t close the account, the fee is paid and the account stays'); agrees(f, before, 'and the books still match')
}
for (const [what, twist] of Object.entries({
  'sends SOL to a thief': (l: TransactionInstruction[]) => [...l, SystemProgram.transfer({ fromPubkey: world.wallet.publicKey, toPubkey: ROUTER, lamports: 5 })],
  'approves a thief': (l: TransactionInstruction[]) => [...l, new TransactionInstruction({ programId: new PublicKey(TOKEN), data: Buffer.from([4]), keys: [{ pubkey: ROUTER, isSigner: false, isWritable: true }, { pubkey: ROUTER, isSigner: false, isWritable: false }, { pubkey: world.wallet.publicKey, isSigner: true, isWritable: false }] })],
})) {
  const f = await fresh(); await f.start(); f.w.twist = twist; const n = f.w.asked; await f.buy(); await f.w.settle(2)
  same([f.w.asked - n, f.w.sol], [0, 1e9], `an order that ${what} is never even put to Privy`)
}
{
  const f = await fresh(); await f.start(); const w = f.w, cash = f.live().cash; await f.buy(); await w.run('live:halt', { id: f.live()._id, now: false }); await w.settle()
  same([f.trades()[0].state, w.landed.size, f.live().cash], ['skipped', 0, cash], 'pressing stop before the buy leaves means it isn’t sent, and its money is back')
}
{
  const f = await fresh(); await f.start(); const w = f.w; await f.buy(); f.trades()[0].at -= 200_000; await w.settle(); same([f.trades()[0].state, w.landed.size], ['skipped', 0], 'a buy that comes too late isn’t made')
  await f.buy(); w.sol = 20_000_000; await w.settle(); same([f.trades()[1].state, f.trades()[1].note], ['skipped', 'Not enough SOL in the trading wallet'], 'nor one the wallet can’t pay for')
}
{
  const f = await fresh(); await f.start(); const w = f.w, t = await f.buy(); await w.settle(); await w.db.delete(t); await w.run('live:watch'); await w.settle(); same(f.trades()[0].state, 'closed', 'a deleted agent’s real trades are sold')
  await f.buy(); await w.settle(); w.db.all('agentCrew')[0].at -= 20 * 60_000; await w.run('live:watch'); await w.settle(); same([f.trades()[1].state, f.trades()[1].ended], ['closed', 'was sold because prices stopped arriving'], 'and so are they all when nobody can see prices')
}
{
  const f = await fresh(); await f.start(); const w = f.w, t = await f.buy(); await w.settle(); w.units = 0n; w.price *= 2; await f.sell(t); await w.settle(); same([f.trades()[0].state, w.fees], ['closed', 0], 'coins the owner moved away are written off without a fee')
}
{
  const f = await fresh(); await f.start(); const w = f.w; await f.buy(); await w.settle(); await w.run('live:halt', { id: f.live()._id, now: true }); await w.settle(); same([f.trades()[0].state, w.units, f.live().running], ['closed', 0n, false], 'sell everything now sells it')
  check((await f.start()).problem === undefined && f.live().running && f.live().trades === 1, 'and it can go live again, keeping its record')
}
{
  const f = await fresh(); await f.start(); const w = f.w; await f.buy()
  const a = await w.run('live:take'), b = await w.run('live:take'); same([a.length, b.length], [1, 0], 'two workers never get the same trade')
  same([await w.run('live:leaving', { id: a[0].id, kind: 'buy', signature: 's1', until: 9e9 }), await w.run('live:leaving', { id: a[0].id, kind: 'buy', signature: 's2', until: 9e9 })], [true, false], 'and a second signature for it can’t leave while one is on its way')
}
{
  const f = await fresh(); await f.start(10); const w = f.w
  for (let i = 0; i < 30 && f.live().running; i++) { const t = await f.buy(); await w.settle(); w.price *= 0.55; await f.sell(t, 'stop'); await w.settle(); f.live().dayStart = 0; f.live().losses = 0 }
  await f.buy(); check(!f.live().running && /Down 30%/.test(f.live().stopped), 'down 30%, it stops itself')
}

console.log(failures ? `${failures} failed, ${passed} passed` : `All ${passed} live trading checks passed`)
process.exit(failures ? 1 : 0)
