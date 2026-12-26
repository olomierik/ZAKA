// Paying for the MT5 robot (convex/plan.ts), run for real against a pretend Solana and a database in memory: transfers that
// don't pay, one transfer claimed twice, lost pages, slow nodes, free days. Nothing is sent anywhere.
//   bun scripts/test-soldex-plan.ts          offline
//   bun scripts/test-soldex-plan.ts --live   also tries the real transfer out on Solana, unsigned and unsent
import { getFunctionName } from 'convex/server'
import * as plan from '../convex/plan'
import { FEE_WALLET } from '../convex/lib/claim'
import { AHEAD_DAYS, DAY, DAYS, daysLeft, micro, PRICE, readPayment, TRIAL_DAYS, USDC } from '../convex/lib/plan'
import { isPlan, touched, build, type Plan } from '../src/soldex/lib/withdraw'
import { standingOf } from '../src/soldex/components/Subscription'

let fails = 0
const check = (ok: boolean, msg: string, more?: unknown) => { if (!ok) fails++; console.log(ok ? '  ✓' : '  ✗', msg, ok || more === undefined ? '' : JSON.stringify(more).slice(0, 500)) }
type Row = Record<string, any>
const PAYER = '7YttLkHDoNj9wyDur5pM1ejNaAvT9X4eqaYcHQqtj2G5', OTHER = '4Nd1mBQtrMJVYVfKf2PJy9NZUZdTAsp7D4xWLs4gDB4T'
let now = Date.UTC(2027, 0, 5)
const realNow = Date.now, realFetch = globalThis.fetch, warn = console.warn
Date.now = () => now

class Db {
  rows = new Map<string, Row>(); n = 0
  all(t: string) { return [...this.rows.values()].filter(r => r._id.startsWith(t + ':')) }
  async get(id: string) { const r = this.rows.get(id); return r ? structuredClone(r) : null }
  async insert(t: string, doc: Row) { const _id = `${t}:${++this.n}`; this.rows.set(_id, { ...structuredClone(doc), _id, _creationTime: now + this.n / 1e4 }); return _id }
  async patch(id: string, c: Row) { Object.assign(this.rows.get(id)!, structuredClone(c)) }
  query(t: string) {
    const tests: ((r: Row) => boolean)[] = []; let down = false
    const q: any = { eq: (k: string, x: unknown) => { tests.push(r => r[k] === x); return q }, gt: (k: string, x: number) => { tests.push(r => r[k] > x); return q } }
    const list = () => { const l = this.all(t).filter(r => tests.every(f => f(r))).map(r => structuredClone(r)); return down ? l.reverse() : l }
    const out: any = { withIndex: (_: string, f?: (x: any) => unknown) => { f?.(q); return out }, order: (o: string) => { down = o === 'desc'; return out }, take: async (n: number) => list().slice(0, n), collect: async () => list(), first: async () => list()[0] ?? null,
      unique: async () => { const l = list(); if (l.length > 1) throw new Error('not unique'); return l[0] ?? null } }
    return out
  }
}
type Bal = [owner: string, mint: string, amount: number]
const bal = (l: Bal[]) => l.map(([owner, mint, amount]) => ({ owner, mint, uiTokenAmount: { amount: String(amount) } }))
const tx = (o: { markers?: string[]; pre?: Bal[]; post?: Bal[]; err?: unknown; from?: string } = {}) => ({
  blockTime: now / 1000, meta: { err: o.err ?? null, preTokenBalances: bal(o.pre ?? [[PAYER, USDC, 50e6]]), postTokenBalances: bal(o.post ?? [[PAYER, USDC, 21e6], [FEE_WALLET, USDC, 29e6]]) },
  transaction: { message: { accountKeys: [{ pubkey: o.from ?? PAYER, signer: true }, ...(o.markers ?? []).map(pubkey => ({ pubkey, signer: false }))] } },
})
class Server {
  db = new Db(); jobs: { at: number; ref: any; args: Row }[] = []; chain = new Map<string, any>(); down = false; looks = 0
  async on(to = 'on') { await this.as(undefined, 'open', { to }); return this }
  ctx(user?: string): any {
    const run = async (ref: any, args: Row) => structuredClone(await (plan as any)[getFunctionName(ref).split(':')[1]]._handler(this.ctx(), args))
    return { db: this.db, auth: { getUserIdentity: async () => (user ? { tokenIdentifier: user } : null) }, runMutation: run, runQuery: run, scheduler: { runAfter: async (ms: number, ref: any, args: Row) => { this.jobs.push({ at: now + ms, ref, args }) } } }
  }
  as(user: string | undefined, fn: string, args: Row = {}): Promise<any> { return (plan as any)[fn]._handler(this.ctx(user), args) }
  /** The robot's question: may it buy? */
  stands(owner: string) { return plan.standing(this.ctx(), owner, now) }
  async pass(ms: number) {
    const end = now + ms
    globalThis.fetch = (async (_: unknown, init: RequestInit) => {
      this.looks++
      if (this.down) throw new Error('down')
      const { method, params } = JSON.parse(String(init.body)), all = [...this.chain]
      const result = method === 'getSignaturesForAddress' ? all.filter(([, t]) => t.transaction.message.accountKeys.some((k: Row) => k.pubkey === params[0])).map(([signature, t]) => ({ signature, err: t.meta.err })) : this.chain.get(params[0]) ?? null
      return new Response(JSON.stringify({ result }))
    }) as any
    console.warn = () => {}
    for (;;) { const j = this.jobs.filter(x => x.at <= end).sort((a, b) => a.at - b.at)[0]; if (!j) break; this.jobs.splice(this.jobs.indexOf(j), 1); now = Math.max(now, j.at); await this.ctx().runMutation(j.ref, j.args) }
    console.warn = warn; globalThis.fetch = realFetch; now = end
  }
  plan(owner = 'ann') { return this.db.all('plans').find(p => p.owner === owner) }
  paid() { return this.db.all('payments').filter(p => p.state === 'paid') }
}
const MIN = 60_000

console.log('Reading a transfer')
{
  const M = OTHER, ok = (t: any, m = M) => readPayment(t, m, micro(PRICE))
  check(ok(tx({ markers: [M] }))?.from === PAYER, 'the price, to our wallet, with the marker, pays')
  check(ok(tx({ markers: [M], post: [[FEE_WALLET, USDC, 29e6 - 1]] })) === null, 'a hair less doesn’t')
  check(ok(tx({ markers: [M], pre: [[FEE_WALLET, USDC, 500e6]], post: [[FEE_WALLET, USDC, 529e6]] })) !== null && ok(tx({ markers: [M], pre: [[FEE_WALLET, USDC, 500e6]], post: [[FEE_WALLET, USDC, 500e6]] })) === null, 'what we already had isn’t counted')
  check(ok(tx({ markers: [M], post: [[FEE_WALLET, OTHER, 29e9]] })) === null, 'another coin doesn’t pay, however much of it')
  check(ok(tx({ markers: [M], post: [[OTHER, USDC, 29e6]] })) === null, 'USDC sent to somebody else doesn’t')
  check(ok(tx({ markers: [M], err: { InstructionError: [2, 'x'] } })) === null, 'nor does a transfer Solana turned down')
  check(ok(tx({})) === null && ok(null) === null, 'nor one without the marker, or one that can’t be read')
}

console.log('Paying')
{
  const s = await new Server().on(), t0 = now, o = await s.as('ann', 'order')
  check(o.problem === null && o.amount === 29e6 && /^[1-9A-HJ-NP-Za-km-z]{32,44}$/.test(o.marker), 'an order has the price and a marker', o)
  await s.as('ann', 'sent', { id: o.id }); await s.pass(5_000)
  check(!s.paid().length && !s.plan(), 'saying it was sent isn’t enough')
  s.chain.set('sig1', tx({ markers: [o.marker] })); await s.pass(MIN)
  check(s.paid().length === 1 && s.paid()[0].signature === 'sig1' && s.paid()[0].from === PAYER, 'once it’s on Solana, it’s found within a minute')
  check(Math.abs(s.plan()!.until - t0 - DAYS * DAY) < 2 * MIN, 'and gives 30 days')
  await s.as('ann', 'sent', { id: o.id }); await s.pass(DAY); check(s.plan()!.paid === 1, 'looking again gives nothing more')
  const m = await s.as('ann', 'mine'); check(m.on && m.last.state === 'paid' && m.last.signature === 'sig1' && !('owner' in m.last), 'the page shows it', m)
  const x = await s.as('bob', 'mine'); check(x.plan === null && x.last === null, 'and nobody else’s page does')
  // One transfer, two people's markers.
  const b = await s.as('bob', 'order'), c = await s.as('cat', 'order'); s.chain.set('sig2', tx({ markers: [b.marker, c.marker] }))
  await s.as('bob', 'sent', { id: b.id }); await s.as('cat', 'sent', { id: c.id }); await s.pass(DAY)
  check(s.paid().filter(p => p.signature === 'sig2').length === 1, 'one transfer can’t pay for two people')
  const w = await s.as('ann', 'order'); await s.pass(DAY); const before = s.looks; await s.as('bob', 'sent', { id: w.id }).catch(() => {}); await s.pass(MIN); check(s.looks === before && !s.db.all('payments').find(p => p._id === w.id)!.sent, 'nobody can ask about somebody else’s payment')
}
{
  const s = await new Server().on(), a = await s.as('ann', 'order'), b = await s.as('ann', 'order'), t0 = now
  check(a.marker !== b.marker, 'two tabs get two markers')
  s.chain.set('x', tx({ markers: [a.marker] })); s.chain.set('y', tx({ markers: [b.marker] })); await s.as('ann', 'sent', { id: a.id }); await s.as('ann', 'sent', { id: b.id }); await s.pass(MIN)
  check(s.plan()!.paid === 2 && Math.abs(s.plan()!.until - t0 - 2 * DAYS * DAY) < 2 * MIN, 'and paying in both gives 60 days, not 30')
}
{
  const s = await new Server().on(), a = await s.as('ann', 'order'); s.chain.set('x', tx({ markers: [a.marker] })); await s.pass(3 * MIN)
  check(s.paid().length === 1, 'someone who paid and closed the page still gets their days')
  const b = await s.as('ann', 'order'); await s.pass(HOUR(5)); s.chain.set('z', tx({ markers: [b.marker] })); await s.as(undefined, 'sweep'); await s.pass(MIN)
  check(s.paid().length === 2, 'even hours later')
}
{
  const s = await new Server().on(), a = await s.as('ann', 'order'); s.chain.set('x', tx({ markers: [a.marker] })); s.down = true; await s.as('ann', 'sent', { id: a.id }); await s.pass(30_000)
  check(!s.paid().length, 'Solana’s nodes down: nothing found yet'); s.down = false; await s.pass(6 * MIN); check(s.paid().length === 1, 'and found once they’re back')
}
{
  const s = await new Server().on(); for (let i = 0; i < 20; i++) await s.as('ann', 'order'); check(/enough tries/.test((await s.as('ann', 'order')).problem), 'nobody can start payments endlessly')
  await s.as(undefined, 'give', { to: 'bob', days: AHEAD_DAYS + 1 }); check(/long way ahead/.test((await s.as('bob', 'order')).problem), 'nor pay years ahead by mistake')
  check(await s.as(undefined, 'order').then(() => false, () => true), 'paying needs a sign-in'); const off = new Server(); check(/free for now/.test((await off.as('ann', 'order')).problem), 'and nobody can pay while it’s free')
}

console.log('Free days')
{
  const s = new Server(); check((await s.stands('ann')).ok && !s.plan(), 'switched off, the robot is free and no days are used')
  await s.on(); const a = await s.stands('ann'); check(a.ok && a.trial === true && a.until === now + TRIAL_DAYS * DAY, 'switched on, 14 free days start at the robot’s first call')
  now += 13 * DAY; check((await s.stands('ann')).ok, 'still going on day 13'); now += DAY; const e = await s.stands('ann'); check(!e.ok && e.trial === true, 'over on day 14')
  now += 90 * DAY; check(!(await s.stands('ann')).ok, 'and they don’t start again')
  const o = await s.as('ann', 'order'), t0 = now; s.chain.set('x', tx({ markers: [o.marker] })); await s.as('ann', 'sent', { id: o.id }); await s.pass(MIN)
  const p = await s.stands('ann'); check(p.ok && !p.trial && Math.abs(p.until! - t0 - DAYS * DAY) < 2 * MIN, 'paying later counts from that day')
  await s.stands('bob'); const b = await s.as('bob', 'order'), t1 = now; s.chain.set('y', tx({ markers: [b.marker] })); await s.as('bob', 'sent', { id: b.id }); await s.pass(MIN)
  check(Math.abs(s.plan('bob')!.until - t1 - (TRIAL_DAYS + DAYS) * DAY) < 2 * MIN, 'paying early keeps the free days that are left')
}

console.log('What the page says')
{
  const base = { trialDays: TRIAL_DAYS, price: PRICE, days: DAYS }, at = (d: number, trial: boolean) => standingOf({ ...base, plan: { until: now + d * DAY, trial } }, now)
  check(standingOf({ ...base, plan: null }, now).title === '14 days free' && /\$29/.test(standingOf({ ...base, plan: null }, now).text), 'before: 14 days free, then the price')
  check(/^Free until/.test(at(10, true).title) && /^10 days left/.test(at(10, true).text) && !at(10, true).soon, 'during the free days'); check(at(2, false).soon && /^Paid until/.test(at(2, false).title), 'near the end it stands out')
  check(at(-1, true).ended && /free days have ended/.test(at(-1, true).title) && /still sold/.test(at(-1, false).text), 'after: what stops and what doesn’t'); check(daysLeft(now + 1, now) === 1 && daysLeft(now - 1, now) === 0, 'the last day counts as one')
}

console.log('The transfer itself')
{
  const p: Plan = { from: PAYER, to: FEE_WALLET, mint: USDC, amount: BigInt(micro(PRICE)), decimals: 6, program: 'TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA', marker: OTHER }
  check(isPlan(p) && !isPlan({ ...p, to: PAYER }) && !isPlan({ ...p, amount: p.amount + 1n }) && !isPlan({ ...p, mint: OTHER }) && !isPlan({ ...p, marker: undefined }), 'only an exact subscription skips the fresh sign-in')
  const m = (await build(p, '11111111111111111111111111111111')).message, keys = m.staticAccountKeys.map(k => k.toBase58()), i = keys.indexOf(OTHER)
  check(i > 0 && !m.isAccountSigner(i) && !m.isAccountWritable(i) && m.header.numRequiredSignatures === 1, 'the marker only rides along: it can’t sign or be changed')
  check(!(await build({ ...p, marker: undefined }, '11111111111111111111111111111111')).message.staticAccountKeys.some(k => k.toBase58() === OTHER) && (await touched(p)).length === 4, 'an ordinary transfer carries none')
}
if (process.argv.includes('--live')) {
  Date.now = realNow
  const { rpc, simulate, accounts, balances } = await import('../src/soldex/lib/chain'), { judge } = await import('../src/soldex/lib/withdraw'), { base58, SOL_RPC_SERVER } = await import('../api/_solCore')
  const node = async (method: string, params: unknown[]) => { for (const u of SOL_RPC_SERVER) { const j: any = await fetch(u, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }), signal: AbortSignal.timeout(12_000) }).then(r => r.json()).catch(() => null); if (j?.result) return j.result } return null }
  // Somebody's ordinary wallet that holds USDC and SOL, from the last few transfers. Only read, and only pretended with.
  let found: { owner: string; tx: any } | null = null
  for (const s of (await node('getSignaturesForAddress', [USDC, { limit: 40 }]) ?? []).filter((x: Row) => !x.err)) {
    const t = await node('getTransaction', [s.signature, { encoding: 'jsonParsed', maxSupportedTransactionVersion: 0, commitment: 'confirmed' }]), who = t?.transaction.message.accountKeys.find((k: Row) => k.signer)?.pubkey
    if (!who || who === FEE_WALLET) continue
    const b = await balances(who, USDC).catch(() => null)
    if (b && b.coin >= 29_000_000n && b.sol > 5_000_000n) { found = { owner: who, tx: t }; break }
  }
  if (!found) check(false, 'no wallet found to pretend with; run it again')
  else {
    const p: Plan = { from: found.owner, to: FEE_WALLET, mint: USDC, amount: BigInt(micro(PRICE)), decimals: 6, program: 'TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA', marker: base58(crypto.getRandomValues(new Uint8Array(32))) }
    const { value } = await rpc<any>('getLatestBlockhash', [{ commitment: 'confirmed' }]), t = await build(p, value.blockhash), a = await touched(p), before = await accounts(a), run = await simulate(t, a), end = judge(p, before, run.accounts ?? [], run.err, run.logs ?? [])
    check('gets' in end && end.gets === p.amount, 'on real Solana the transfer would deliver exactly 29 USDC to our wallet', { err: run.err, end })
    console.log('    it would cost', (Number(before[0]!.lamports) - Number(run.accounts![0]!.lamports)) / 1e9, 'SOL,', t.serialize().length, 'bytes')
    // A real transfer's record, read as if the wallet that received USDC in it were ours.
    const gain = new Map<string, number>(); for (const [l, sign] of [[found.tx.meta.postTokenBalances, 1], [found.tx.meta.preTokenBalances, -1]] as const) for (const b of l) if (b.mint === USDC) gain.set(b.owner, (gain.get(b.owner) ?? 0) + sign * Number(b.uiTokenAmount.amount))
    const best = [...gain].sort((x, y) => y[1] - x[1])[0]
    if (best && best[1] > 0) { const as = JSON.parse(JSON.stringify(found.tx).split(best[0]).join(FEE_WALLET)), key = as.transaction.message.accountKeys.at(-1).pubkey, r = readPayment(as, key, best[1]); check(r?.got === best[1] && readPayment(as, key, best[1] + 1) === null, 'and a real transfer’s record reads to the last cent', r) }
  }
}

function HOUR(n: number) { return n * 60 * MIN }
Date.now = realNow
console.log(fails ? `\n${fails} failed` : '\nAll passed')
process.exit(fails ? 1 : 0)
