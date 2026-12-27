// The coin checker: anyone pastes a coin from any of our chains and gets its report, judged by our own standard
// (lib/standard.ts). Every coin's first check is kept with what became of it, so the standard answers to results.
import { v } from 'convex/values'
import { internal } from './_generated/api'
import { action, internalAction, internalMutation, internalQuery, mutation, query, type ActionCtx, type MutationCtx } from './_generated/server'
import { NETS, readEvm, type EvmChain } from './lib/checkEvm'
import { addressIn, copyOf, matches, poolOf, short, type Match } from './lib/checkMarket'
import { again, readSolana, type Ask, type Step } from './lib/checkSol'
import { isAddress } from './lib/market'
import { CHAINS, isChain, judge, VERSION, type Chain, type Facts, type Verdict } from './lib/standard'
import { GRADUATES } from './launches'
import { DEX, getGecko, getJson, through } from './market'
import { SOL_RPC_SERVER } from '../api/_solCore'

/** A report this young is shown again rather than made again. */
const FRESH_MS = 180_000
/** A check that hasn't finished by now died. */
const LOST_MS = 120_000
/** Checks a minute for everyone together, and Solana checks a day that may use our Helius key (about 130 of its calls each,
 *  from a million free ones a month that SOL Finder and wallets need too). Past that, Solana's public nodes answer. */
const A_MINUTE = 20, HELIUS_A_DAY = 150
/** A whole check. What isn't read by then is reported as not read. */
const TIME_MS = 70_000

const EVM = /^0x[0-9a-f]{40}$/
/** How an address is kept: lower case where case means nothing. Null when it isn't one. */
export const clean = (chain: string, address: string): { chain: Chain; address: string } | null => {
  if (!isChain(chain)) return null
  if (chain === 'solana') return isAddress(address) ? { chain, address } : null
  return EVM.test(address.toLowerCase()) ? { chain, address: address.toLowerCase() } : null
}

// ── Finding the coin ─────────────────────────────────────────────────

/** What someone pasted: an address, a link to a coin's page, or a name. The deepest coins that match, on every chain we check. */
export const find = action({
  args: { q: v.string() },
  handler: async (ctx, { q }): Promise<Match[]> => {
    const text = q.trim().slice(0, 200), at = addressIn(text)
    if (text.length < 2) return []
    return await through(ctx, `check-find:${(at ?? text).toLowerCase() === at ? at : at ?? text.toLowerCase()}`, 60_000, async () => {
      if (!at) return matches(await getJson(`${DEX}/latest/dex/search?q=${encodeURIComponent(text.slice(0, 60))}`))
      const found = matches(await getJson(`${DEX}/latest/dex/tokens/${at}`), at)
      if (found.length) return found
      // A link to a pool instead of a coin.
      const pools = await Promise.all((at.startsWith('0x') ? CHAINS.filter(c => c !== 'solana') : ['solana'] as Chain[]).map(c => getJson(`${DEX}/latest/dex/pairs/${c}/${at}`).then(matches, () => [] as Match[])))
      if (pools.flat().length) return pools.flat()
      // Too new for the market lists. A Solana address can still be read from Solana itself.
      return !at.startsWith('0x') && isAddress(at) ? [{ chain: 'solana' as const, address: at, name: '', symbol: '', liquidity: 0, marketCap: 0 }] : []
    })
  },
})

// ── Running a check ──────────────────────────────────────────────────

/** Asks for a report. It starts one unless a fresh or running one is there. */
export const start = mutation({
  args: { chain: v.string(), address: v.string(), again: v.optional(v.boolean()) },
  handler: async (ctx, a): Promise<'ok' | 'busy' | 'bad'> => {
    const c = clean(a.chain, a.address), now = Date.now()
    if (!c) return 'bad'
    const had = await ctx.db.query('checks').withIndex('by_coin', q => q.eq('chain', c.chain).eq('address', c.address)).unique()
    if (had?.state === 'reading' && now - had.at < LOST_MS) return 'ok'
    if (had?.state === 'done' && now - (had.doneAt ?? 0) < (a.again ? 30_000 : FRESH_MS)) return 'ok'
    const lease = await ctx.db.query('leases').withIndex('by_key', q => q.eq('key', 'checks')).unique(), same = lease && now - lease.at < 60_000
    if (same && lease.count >= A_MINUTE) return 'busy'
    if (!lease) await ctx.db.insert('leases', { key: 'checks', at: now, count: 1 })
    else await ctx.db.patch(lease._id, same ? { count: lease.count + 1 } : { at: now, count: 1 })
    // The last report stays readable while a new one is made.
    if (had) await ctx.db.patch(had._id, { state: 'reading', step: 'market', at: now })
    else await ctx.db.insert('checks', { ...c, state: 'reading', step: 'market', at: now })
    await ctx.scheduler.runAfter(0, internal.check.run, { ...c, at: now, auto: false })
    return 'ok'
  },
})

export const report = query({
  args: { chain: v.string(), address: v.string() },
  handler: async (ctx, a) => {
    const c = clean(a.chain, a.address)
    if (!c) return { state: 'bad' as const }
    const d = await ctx.db.query('checks').withIndex('by_coin', q => q.eq('chain', c.chain).eq('address', c.address)).unique()
    return d ? { state: d.state, step: d.step, at: d.at, doneAt: d.doneAt ?? null, facts: d.facts ? (JSON.parse(d.facts) as Facts) : null } : null
  },
})

/** Whether this Solana check may use our own key. */
export const helius = internalMutation({
  args: {},
  handler: async ctx => {
    const now = Date.now(), l = await ctx.db.query('leases').withIndex('by_key', q => q.eq('key', 'checks-helius')).unique()
    if (!l) { await ctx.db.insert('leases', { key: 'checks-helius', at: now, count: 1 }); return true }
    if (now - l.at >= 86_400_000) { await ctx.db.patch(l._id, { at: now, count: 1 }); return true }
    if (l.count >= HELIUS_A_DAY) return false
    await ctx.db.patch(l._id, { count: l.count + 1 })
    return true
  },
})

/** A node's answer to the question itself, such as a call that reverts. Another node would say the same. */
class Refusal extends Error {}
const wait = (ms: number) => new Promise(r => setTimeout(r, ms))
/** Asks a chain's nodes in turn, `gap` ms apart. A node that says no to the question itself is believed; a busy or broken one isn't. */
export function asker(urls: string[], until: number, gap = 0): Ask {
  let free = 0
  // What a node doesn't offer at all: not asked for again during this check. PublicNode keeps little of Solana's history and
  // answers as if the rest never happened, so it isn't asked about history.
  const refused = new Set<string>(urls.filter(u => u.includes('solana-rpc.publicnode')).map(u => u + 'getSignaturesForAddress'))
  return async <T>(method: string, params: unknown[]): Promise<T> => {
    let last = 'no node answered'
    for (let round = 0; round < 6; round++) for (const url of urls) {
      if (Date.now() > until) throw new Error(`out of time (${last})`)
      if (refused.has(url + method)) continue
      const now = Date.now(), turn = Math.max(now, free)
      free = turn + gap
      if (turn > now) await wait(turn - now)
      try {
        const res = await fetch(url, { method: 'POST', headers: { 'content-type': 'application/json' }, signal: AbortSignal.timeout(Math.min(15_000, Math.max(1_000, until - Date.now()))), body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }) })
        const j = (await res.json()) as { result?: T; error?: { message?: string } }
        // "No such transaction" only means that node doesn't have it.
        if (j.result !== undefined && !(j.result === null && method === 'getTransaction')) return j.result
        last = `${method}: ${new URL(url).hostname} answered ${res.status} ${String(j.error?.message ?? '').slice(0, 120)}`
        const why = String(j.error?.message ?? '')
        if (res.status === 403 || /blocked|not (allowed|supported|available)|archive|pruned|personal token/i.test(why)) refused.add(url + method)
        else if (res.status !== 429 && j.error && !/limit|too many|busy|timeout|unavailable|internal|try again|not found/i.test(why)) throw new Refusal(last)
      } catch (e) {
        if (e instanceof Refusal) throw e
        // Never the address: ours carries a key.
        last = `${method}: ${new URL(url).hostname} failed (${e instanceof Error ? e.name : 'unknown'})`
      }
      // Every node is busy: each round waits longer, and not all at the same moment.
      if (url === urls[urls.length - 1]) { if (urls.every(u => refused.has(u + method))) throw new Error(last); await wait(400 * 2 ** round * (0.7 + Math.random() * 0.6)) }
    }
    throw new Error(last)
  }
}

/** GeckoTerminal's list is a help, not worth a long wait. */
const listed = (network?: string) => (pair: string) => Promise.race([again(() => getGecko(`/pools/${pair}/trades`, network), [2_500]), wait(12_000).then(() => { throw new Error('GeckoTerminal was slow') })])

async function read(ctx: ActionCtx, chain: Chain, address: string, tell: (s: Step) => void): Promise<Facts | null> {
  const jup = process.env.JUPITER_API_KEY?.trim(), until = Date.now() + TIME_MS, get = (u: string) => getJson(u, jup && u.startsWith('https://api.jup.ag/') ? { 'x-api-key': jup } : {})
  const pool = poolOf(await getJson(`${DEX}/tokens/v1/${chain}/${address}`).catch(() => []), chain, address)
  tell('rules')
  let facts: Facts
  if (chain === 'solana') {
    const own = process.env.HELIUS_API_KEY && (await ctx.runMutation(internal.check.helius, {})) ? [`https://mainnet.helius-rpc.com/?api-key=${process.env.HELIUS_API_KEY}`] : []
    const s = await readSolana(asker([...own, ...SOL_RPC_SERVER], until, own.length ? 110 : 230), get, address, pool, tell, listed(), (await ctx.runQuery(internal.launches.savedOrigins, { mints: [address] }))[0] ?? null)
    if (!s) return null
    const { jup } = s
    // Jupiter knows a coin on its launch curve before DexScreener does, and its pool's money when DexScreener leaves it out.
    facts = {
      chain, address, name: pool?.name || short(jup?.name, 40), symbol: pool?.symbol || short(jup?.symbol, 16), icon: pool?.icon ?? jup?.icon, dex: pool?.dex ?? '', pair: s.pair,
      price: pool?.price || jup?.price || 0, marketCap: pool?.marketCap || jup?.marketCap || 0, liquidity: pool?.liquidity || (jup?.liquidity ?? pool?.liquidity ?? null),
      createdAt: jup?.createdAt || pool?.createdAt || 0, launchpad: s.launchpad, buys24: pool?.buys24 ?? 0, sells24: pool?.sells24 ?? 0, links: pool?.links ?? [], at: Date.now(), copy: null, ...s.read,
    }
  } else {
    if (!pool) return null
    const r = await readEvm(asker(NETS[chain as EvmChain].rpcs, until), get, chain as EvmChain, address, pool, tell, listed(NETS[chain as EvmChain].gecko))
    if (!r) return null
    const { version: _, ...market } = pool
    facts = { chain, address, ...market, at: Date.now(), copy: null, ...r }
  }
  if (facts.symbol) facts.copy = copyOf(await getJson(`${DEX}/latest/dex/search?q=${encodeURIComponent(facts.symbol.replace('…', ''))}`).catch(() => []), facts)
  return facts
}

export const run = internalAction({
  args: { chain: v.string(), address: v.string(), at: v.number(), auto: v.boolean() },
  handler: async (ctx, a) => {
    const key = { chain: a.chain, address: a.address, at: a.at }
    let sent: Promise<unknown> = Promise.resolve()
    try {
      const facts = await read(ctx, a.chain as Chain, a.address, s => { sent = sent.then(() => ctx.runMutation(internal.check.step, { ...key, step: s })).catch(() => {}) })
      await sent
      await ctx.runMutation(internal.check.save, { ...key, facts: facts ? JSON.stringify(facts) : undefined, auto: a.auto })
    } catch (e) {
      console.warn(`check ${a.chain} ${a.address} failed:`, e instanceof Error ? e.message : 'unknown')
      await sent
      await ctx.runMutation(internal.check.step, { ...key, step: 'failed' })
    }
  },
})

export const step = internalMutation({
  args: { chain: v.string(), address: v.string(), at: v.number(), step: v.string() },
  handler: async (ctx, a) => {
    const d = await ctx.db.query('checks').withIndex('by_coin', q => q.eq('chain', a.chain).eq('address', a.address)).unique()
    // A newer check has taken over.
    if (!d || d.at !== a.at || d.state !== 'reading') return
    await ctx.db.patch(d._id, a.step === 'failed' ? { state: 'failed' } : { step: a.step })
  },
})

export const HOURS = [1, 6, 24]
const HOUR = 3_600_000
export const save = internalMutation({
  args: { chain: v.string(), address: v.string(), at: v.number(), facts: v.optional(v.string()), auto: v.boolean() },
  handler: async (ctx, a) => {
    const d = await ctx.db.query('checks').withIndex('by_coin', q => q.eq('chain', a.chain).eq('address', a.address)).unique(), now = Date.now()
    if (!d || d.at !== a.at) return
    if (!a.facts) { await ctx.db.patch(d._id, { state: 'none', doneAt: now, facts: undefined, verdict: undefined }); return }
    const f = JSON.parse(a.facts) as Facts, j = judge(f)
    await ctx.db.patch(d._id, { state: 'done', step: '', doneAt: now, facts: a.facts, verdict: j.verdict, version: j.version, name: f.name, symbol: f.symbol, icon: f.icon, marketCap: f.marketCap })
    // Its first check under this version goes on the record. Later ones don't: people check again after something happened.
    if (!(f.price > 0) || (await ctx.db.query('checkRecords').withIndex('by_coin', q => q.eq('chain', a.chain).eq('address', a.address).eq('version', j.version)).first())) return
    const ids = (s: string) => j.checks.filter(c => c.state === s).map(c => c.id)
    await ctx.db.insert('checkRecords', {
      chain: a.chain, address: a.address, symbol: f.symbol, version: j.version, verdict: j.verdict, bad: ids('bad'), warn: ids('warn'), facts: a.facts, at: now, age: f.createdAt ? Math.max(0, now - f.createdAt) : 0,
      price: f.price, marketCap: f.marketCap, ...(f.liquidity === null ? {} : { liquidity: f.liquidity }), auto: a.auto, next: now + HOURS[0] * HOUR, after: [],
    })
    await tally(ctx, j.version, j.verdict, { coins: 1 })
  },
})

type Tally = { coins?: number; measured?: number; crashed?: number; up?: number }
async function tally(ctx: MutationCtx, version: number, verdict: string, add: Tally) {
  const t = await ctx.db.query('checkTotals').withIndex('by_version', q => q.eq('version', version).eq('verdict', verdict)).unique()
  const sum = { coins: (t?.coins ?? 0) + (add.coins ?? 0), measured: (t?.measured ?? 0) + (add.measured ?? 0), crashed: (t?.crashed ?? 0) + (add.crashed ?? 0), up: (t?.up ?? 0) + (add.up ?? 0) }
  if (t) await ctx.db.patch(t._id, sum)
  else await ctx.db.insert('checkTotals', { version, verdict, ...sum })
}

// ── What became of them ──────────────────────────────────────────────

/** A coin that lost this much in a day crashed. */
export const CRASH = -80

export const due = internalQuery({
  args: {},
  handler: async ctx => (await ctx.db.query('checkRecords').withIndex('by_next', q => q.gt('next', 0).lte('next', Date.now())).take(150)).map(r => ({ id: r._id, chain: r.chain as Chain, address: r.address, price: r.price })),
})

/** Prices the coins whose 1, 6 or 24 hours are up. */
export const follow = internalAction({
  args: {},
  handler: async ctx => {
    const list = await ctx.runQuery(internal.check.due, {}), found: { id: (typeof list)[number]['id']; percent: number; pool?: number }[] = []
    for (const chain of CHAINS) {
      const mine = list.filter(r => r.chain === chain)
      for (let i = 0; i < mine.length; i += 30) {
        const part = mine.slice(i, i + 30)
        // No answer isn't news about a coin: it's asked again in ten minutes.
        const raw = await getJson(`${DEX}/tokens/v1/${chain}/${part.map(r => r.address).join(',')}`).catch(() => null)
        if (!Array.isArray(raw)) continue
        for (const r of part) {
          const p = poolOf(raw, chain, r.address)
          // Gone from the lists, or a pool with nothing in it: whatever the last price was, nobody can sell at it.
          const empty = !p || !p.price || (p.liquidity !== null && p.liquidity < 100)
          found.push({ id: r.id, percent: empty ? -100 : (p.price / r.price - 1) * 100, ...(p && p.liquidity !== null ? { pool: p.liquidity } : {}) })
        }
      }
    }
    if (found.length) await ctx.runMutation(internal.check.keep, { found })
  },
})

export const keep = internalMutation({
  args: { found: v.array(v.object({ id: v.id('checkRecords'), percent: v.number(), pool: v.optional(v.number()) })) },
  handler: async (ctx, { found }) => {
    const now = Date.now()
    for (const { id, percent, pool } of found) {
      const r = await ctx.db.get(id)
      if (!r?.next || r.next > now) continue
      const hours = HOURS[r.after.length], next = HOURS[r.after.length + 1]
      // Read far too late (we were down): that hour is lost, and a day read late would flatter or hurt the record.
      const late = now - r.next > hours * HOUR * 0.5
      const after = [...r.after, { hours, percent: late ? NaN : Math.round(percent * 100) / 100, ...(pool === undefined ? {} : { pool }) }]
      await ctx.db.patch(id, { after, next: next ? r.at + next * HOUR : undefined })
      if (!next && !late) await tally(ctx, r.version, r.verdict, { measured: 1, crashed: percent <= CRASH ? 1 : 0, up: percent > 0 ? 1 : 0 })
    }
  },
})

/** How the standard is doing: coins by verdict, and what a day did to them. */
export const record = query({
  args: {},
  handler: async ctx => {
    const rows = await ctx.db.query('checkTotals').withIndex('by_version', q => q.eq('version', VERSION)).collect()
    return rows.map(r => ({ verdict: r.verdict as Verdict, coins: r.coins, measured: r.measured, crashed: r.crashed, up: r.up }))
  },
})

export const recent = query({
  args: {},
  handler: async ctx => (await ctx.db.query('checks').withIndex('by_state_done', q => q.eq('state', 'done')).order('desc').take(12))
    .map(d => ({ chain: d.chain as Chain, address: d.address, name: d.name ?? '', symbol: d.symbol ?? '', icon: d.icon, marketCap: d.marketCap ?? 0, verdict: d.verdict as Verdict, doneAt: d.doneAt ?? 0 })),
})

// ── Checking coins by ourselves ──────────────────────────────────────

/** One new Solana coin and one from another chain each half hour, so the record isn't only coins people were worried about.
 *  Off until the setting `check-sample` is 'on': only the live site needs it. */
export const sample = internalAction({
  args: {},
  handler: async ctx => {
    if (!(await ctx.runQuery(internal.check.sampling, {}))) return
    const picks: { chain: Chain; address: string }[] = []
    const fresh: string | null = await ctx.runMutation(internal.check.graduate, {})
    if (fresh) picks.push({ chain: 'solana', address: fresh })
    const raw = await getJson(`${DEX}/token-profiles/latest/v1`).catch(() => [])
    const others = (Array.isArray(raw) ? raw : []).flatMap((p: { chainId?: string; tokenAddress?: string }) => { const c = clean(p.chainId ?? '', p.tokenAddress ?? ''); return c && c.chain !== 'solana' ? [c] : [] })
    const unseen: { chain: Chain; address: string }[] = await ctx.runQuery(internal.check.unseen, { coins: others.slice(0, 30) })
    picks.push(...unseen.slice(0, 1))
    for (const p of picks) await ctx.runMutation(internal.check.begin, p)
  },
})
/** Turns that on or off: `npx convex run check:setSampling '{"on":true}' --prod`. */
export const setSampling = internalMutation({
  args: { on: v.boolean() },
  handler: async (ctx, { on }) => {
    const d = await ctx.db.query('settings').withIndex('by_key', q => q.eq('key', 'check-sample')).unique()
    if (d) await ctx.db.patch(d._id, { value: on ? 'on' : 'off' })
    else await ctx.db.insert('settings', { key: 'check-sample', value: on ? 'on' : 'off' })
  },
})
export const sampling = internalQuery({ args: {}, handler: async ctx => (await ctx.db.query('settings').withIndex('by_key', q => q.eq('key', 'check-sample')).unique())?.value === 'on' })
/** Takes the newest graduated coin nobody has checked. Ones already checked leave the short list, so they aren't read again. */
export const graduate = internalMutation({
  args: {},
  handler: async (ctx): Promise<string | null> => {
    const doc = await ctx.db.query('cache').withIndex('by_key', q => q.eq('key', GRADUATES)).unique(), left: string[] = doc ? JSON.parse(doc.json) : []
    if (!doc || !left.length) return null
    let found: string | null = null
    while (left.length && !found) { const mint = left.shift()!; if (!(await ctx.db.query('checks').withIndex('by_coin', q => q.eq('chain', 'solana').eq('address', mint)).unique())) found = mint }
    await ctx.db.patch(doc._id, { json: JSON.stringify(left) })
    return found
  },
})
export const unseen = internalQuery({
  args: { coins: v.array(v.object({ chain: v.string(), address: v.string() })) },
  handler: async (ctx, { coins }) => {
    const out: { chain: Chain; address: string }[] = []
    for (const c of coins) if (!(await ctx.db.query('checks').withIndex('by_coin', q => q.eq('chain', c.chain).eq('address', c.address)).unique())) out.push({ chain: c.chain as Chain, address: c.address })
    return out
  },
})
export const begin = internalMutation({
  args: { chain: v.string(), address: v.string() },
  handler: async (ctx, c) => {
    if (await ctx.db.query('checks').withIndex('by_coin', q => q.eq('chain', c.chain).eq('address', c.address)).unique()) return
    const at = Date.now()
    await ctx.db.insert('checks', { ...c, state: 'reading', step: 'market', at })
    await ctx.scheduler.runAfter(0, internal.check.run, { ...c, at, auto: true })
  },
})
