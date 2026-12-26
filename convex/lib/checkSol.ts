// Reading a Solana coin for the SOLSENSE standard (standard.ts): its mint, who holds it, how it launched, which launch
// wallets are linked, whether real holders can sell, and whether its trading is real. Everything comes from Solana itself
// except the creator and the count of holders (Jupiter). The network is passed in, so the tests run on recorded answers.
import { ed25519 } from '@noble/curves/ed25519'
import { sha256 } from '@noble/hashes/sha256'
import { base58, decodeMint, fromBase64, PROGRAMS, WSOL } from '../../api/_solCore'
import type { Facts, Hand } from './standard'

/** Asks Solana. Throws when no node answers. */
export type Ask = <T>(method: string, params: unknown[]) => Promise<T>
/** What a check is doing now, for the page to show. */
export type Step = 'market' | 'rules' | 'launch' | 'sales'
export type Get = (url: string) => Promise<unknown>

const ABC = '123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz'
export function unbase58(s: string): Uint8Array {
  let n = 0n
  for (const c of s) { const i = ABC.indexOf(c); if (i < 0) throw new Error('not an address'); n = n * 58n + BigInt(i) }
  const out: number[] = []
  for (; n > 0n; n >>= 8n) out.unshift(Number(n & 255n))
  for (const c of s) { if (c !== '1') break; out.unshift(0) }
  return new Uint8Array(out)
}
/** A wallet someone has a key for. Pools, curves, locks and vaults are off the curve: only a program moves their coins. */
export function isPerson(address: string): boolean {
  try { ed25519.ExtendedPoint.fromHex(unbase58(address)); return true } catch { return false }
}
const text = (s: string) => new TextEncoder().encode(s)
export function pda(seeds: Uint8Array[], program: string): string {
  const id = unbase58(program)
  for (let bump = 255; bump >= 0; bump--) {
    const h = sha256(new Uint8Array([...seeds.flatMap(s => [...s]), bump, ...id, ...text('ProgramDerivedAddress')]))
    try { ed25519.ExtendedPoint.fromHex(h) } catch { return base58(h) }
  }
  throw new Error('no address')
}
const PUMP = '6EF8rrecthR5Dkzon8Nwu78hRvfCKubJ14M5uBEwF6P'
const ATA = 'ATokenGPvbdGVxr1b2hvZbsiqW5xWH25efTNsLJA8knL'
export const pumpCurve = (mint: string) => pda([text('bonding-curve'), unbase58(mint)], PUMP)
export const tokenAccount = (owner: string, program: string, mint: string) => pda([unbase58(owner), unbase58(program), unbase58(mint)], ATA)

/** The same work for many things, a few at a time. Those that fail are left out. */
export async function each<A, B>(list: A[], at: number, f: (a: A) => Promise<B>): Promise<B[]> {
  const out: (B | undefined)[] = [], jobs = list.map((a, i) => [a, i] as const)
  await Promise.all(Array.from({ length: Math.min(at, list.length) }, async () => { for (let j; (j = jobs.shift());) out[j[1]] = await f(j[0]).catch(() => undefined) }))
  return out.filter((b): b is B => b !== undefined && b !== null)
}

// ── Transactions ─────────────────────────────────────────────────────

type Bal = { accountIndex: number; mint: string; owner?: string; uiTokenAmount: { amount: string } }
export type Tx = {
  slot: number; blockTime: number | null
  meta: { err: unknown; preBalances: number[]; postBalances: number[]; preTokenBalances?: Bal[] | null; postTokenBalances?: Bal[] | null } | null
  transaction: { message: { accountKeys: ({ pubkey: string } | string)[] } }
}
type Sig = { signature: string; slot: number; err: unknown; blockTime: number | null }
const keysOf = (tx: Tx) => tx.transaction.message.accountKeys.map(k => (typeof k === 'string' ? k : k.pubkey))
/** What each owner of the coin gained or lost, in its smallest units. */
export function moves(tx: Tx, mint: string): Map<string, number> {
  const out = new Map<string, number>()
  if (!tx.meta || tx.meta.err) return out
  for (const [list, sign] of [[tx.meta.preTokenBalances, -1], [tx.meta.postTokenBalances, 1]] as const) for (const b of list ?? []) if (b.mint === mint && b.owner) out.set(b.owner, (out.get(b.owner) ?? 0) + sign * Number(b.uiTokenAmount.amount))
  for (const [k, n] of out) if (!n) out.delete(k)
  return out
}
export type Deal = { owner: string; amount: number; slot: number; at: number }
/** Buys (above zero) and sales (below) by people, against a pool or curve. A coin passed between two people isn't a trade. */
export function dealsOf(txs: Tx[], mint: string): Deal[] {
  return txs.flatMap(tx => {
    const m = [...moves(tx, mint)], pools = m.filter(([o]) => !isPerson(o))
    if (!pools.length) return []
    const side = -Math.sign(pools.reduce((a, [, n]) => a + n, 0))
    return m.filter(([o, n]) => isPerson(o) && Math.sign(n) === side).map(([owner, amount]) => ({ owner, amount, slot: tx.slot, at: (tx.blockTime ?? 0) * 1000 }))
  })
}

/** How much of the trading is wallets on both sides of it, and how much three wallets make. Percent, by coins traded. */
export function spread(deals: { owner: string; amount: number; at: number }[]): NonNullable<Facts['recent']> {
  const by = new Map<string, { buy: number; sell: number }>()
  for (const d of deals) { const w = by.get(d.owner) ?? { buy: 0, sell: 0 }; if (d.amount > 0) w.buy += d.amount; else w.sell -= d.amount; by.set(d.owner, w) }
  const all = [...by.values()], sum = all.reduce((a, w) => a + w.buy + w.sell, 0) || 1, times = deals.map(d => d.at).filter(Boolean)
  return {
    trades: deals.length, buyers: all.filter(w => w.buy > 0).length, sellers: all.filter(w => w.sell > 0).length,
    wash: (all.reduce((a, w) => a + 2 * Math.min(w.buy, w.sell), 0) / sum) * 100,
    top3: (all.map(w => w.buy + w.sell).sort((a, b) => b - a).slice(0, 3).reduce((a, n) => a + n, 0) / sum) * 100,
    minutes: times.length ? Math.max(1, Math.round((Math.max(...times) - Math.min(...times)) / 60_000)) : 0,
  }
}

const readTx = (ask: Ask) => (signature: string) => ask<Tx | null>('getTransaction', [signature, { encoding: 'jsonParsed', commitment: 'confirmed', maxSupportedTransactionVersion: 1 }]).then(t => { if (!t) throw new Error('no such transaction'); return t })
const sigs = (ask: Ask, address: string, before?: string, limit = 1000) => ask<Sig[]>('getSignaturesForAddress', [address, { limit, commitment: 'confirmed', ...(before ? { before } : {}) }])

// ── The parts of a report ────────────────────────────────────────────

/** What the mint still lets someone do. */
export async function powers(ask: Ask, mint: string): Promise<{ powers: Facts['powers']; supply: number; decimals: number; program: string; tax: Facts['tax'] } | null> {
  const a = (await ask<{ value: { owner: string; data: [string, string] } | null }>('getAccountInfo', [mint, { encoding: 'base64', commitment: 'confirmed' }])).value
  const data = a && fromBase64(a.data[0]), flags = a && data ? decodeMint(data, a.owner) : null
  if (!a || !data || !flags) return null
  const hand = (on: boolean): Hand => (on ? 'person' : 'nobody'), has = (d: string) => flags.danger.includes(d) || flags.risky.includes(d)
  return {
    supply: Number(new DataView(data.buffer, data.byteOffset).getBigUint64(36, true)), decimals: data[44], program: a.owner, tax: has('transfer-fee') ? null : { buy: 0, sell: 0 },
    powers: {
      more: hand(flags.mintAuthority), block: hand(flags.freezeAuthority || has('pausable') || has('non-transferable') || has('frozen-by-default')),
      take: hand(has('permanent-delegate')), ...(has('transfer-fee') ? { tax: 'person' as const } : {}), ...(has('transfer-hook') ? { code: 'contract' as const } : {}),
    },
  }
}

/** The biggest wallets, pools and locks left out. */
export async function holders(ask: Ask, mint: string, supply: number, creator: string | null, count: number, pair: string): Promise<(NonNullable<Facts['holders']> & { people: string[] }) | null> {
  const top = (await ask<{ value: { address: string; amount: string }[] }>('getTokenLargestAccounts', [mint, { commitment: 'confirmed' }])).value
  if (!top?.length || !supply) return null
  const owners = (await ask<{ value: ({ data: { parsed?: { info?: { owner?: string } } } } | null)[] }>('getMultipleAccounts', [top.map(t => t.address), { encoding: 'jsonParsed', commitment: 'confirmed' }])).value.map(v => v?.data.parsed?.info?.owner)
  const by = new Map<string, number>()
  top.forEach((t, i) => { const o = owners[i]; if (o) by.set(o, (by.get(o) ?? 0) + Number(t.amount)) })
  return holdersFrom(by, supply, creator, count, pair)
}
/** The same, from what each owner holds. */
export function holdersFrom(by: Map<string, number>, supply: number, creator: string | null, count: number, pair: string): NonNullable<Facts['holders']> & { people: string[] } {
  const people = [...by].filter(([o]) => isPerson(o)).sort((a, b) => b[1] - a[1]), share = (n: number) => (n / supply) * 100
  return { count, top1: share(people[0]?.[1] ?? 0), top10: share(people.slice(0, 10).reduce((a, [, n]) => a + n, 0)), creator: creator ? share(by.get(creator) ?? 0) : null,
    // Only when the pool's own part is among them: some pools keep their coins under another name.
    boxed: by.has(pair) ? share([...by].filter(([o]) => !isPerson(o) && o !== pair).reduce((a, [, n]) => a + n, 0)) : null, people: people.map(([o]) => o) }
}

/** What these token accounts hold now. One that's gone holds nothing. */
async function balances(ask: Ask, accounts: string[]): Promise<number[]> {
  const r = await ask<{ value: ({ data: [string, string] } | null)[] }>('getMultipleAccounts', [accounts, { encoding: 'base64', commitment: 'confirmed' }])
  return r.value.map(v => { const b = v && fromBase64(v.data[0]); return b && b.length >= 72 ? Number(new DataView(b.buffer, b.byteOffset).getBigUint64(64, true)) : 0 })
}

/** A sender this busy is an exchange or a service: being paid by it links nobody. */
const BUSY_DAYS = 3
async function paidBy(ask: Ask, wallet: string): Promise<string | null> {
  const s = await sigs(ask, wallet)
  // Older than we can read back: not a wallet made for this launch.
  if (!s.length || s.length === 1000) return null
  const tx = await readTx(ask)(s[s.length - 1].signature), keys = keysOf(tx), me = keys.indexOf(wallet)
  if (!tx.meta || me < 0 || keys[0] === wallet || !(tx.meta.postBalances[me] > tx.meta.preBalances[me])) return null
  return keys[0]
}
async function isBusy(ask: Ask, wallet: string): Promise<boolean> {
  const s = await sigs(ask, wallet)
  return s.length === 1000 && (s[0].blockTime ?? 0) - (s[999].blockTime ?? 0) < BUSY_DAYS * 86_400
}

/** Whether no pool or program held the coin before this transaction, and one did after. */
export function opens(tx: Tx, mint: string): boolean {
  const sum = (l: Bal[] | null | undefined) => (l ?? []).filter(b => b.mint === mint && b.owner && !isPerson(b.owner)).reduce((a, b) => a + Number(b.uiTokenAmount.amount), 0)
  return !!tx.meta && sum(tx.meta.preTokenBalances) === 0 && sum(tx.meta.postTokenBalances) > 0
}

export const PAGES = 12
/** Reads back to a coin's first block: who bought there, who among them is linked, and what they still hold. */
export async function launch(ask: Ask, o: { mint: string; start: string; supply: number; program: string; graduatedAt: number | null }): Promise<Facts['launch']> {
  let page = await sigs(ask, o.start), before: Sig[] = [], n = 1
  // The oldest page, with the one before it, so the first trades are there even when it's nearly empty.
  while (page.length === 1000) {
    if (n++ >= PAGES) return null
    before = page
    page = await sigs(ask, o.start, page[999].signature)
  }
  const all = [...before, ...page], whole = n <= 2, first = [...all].reverse().filter(s => !s.err)
  if (!first.length) return null
  const slot = first[0].slot, opening = first.filter(s => s.slot === slot).slice(0, 25), next = first.filter(s => s.slot > slot).slice(0, 15)
  const txs = await each([...opening, ...next], 6, s => readTx(ask)(s.signature))
  // The transaction that first put coins in the pool or curve. Without it we haven't read back to the launch.
  const born = txs.find(t => t.slot === slot && opens(t, o.mint))
  // Half a first block would make a grab look small.
  if (!born || txs.filter(t => t.slot === slot).length < opening.length) return null
  const creator = keysOf(born)[0], deals = dealsOf(txs, o.mint).filter(d => d.amount > 0)
  const got = new Map<string, number>(), later = new Set<string>()
  for (const d of deals) if (d.slot === slot) got.set(d.owner, (got.get(d.owner) ?? 0) + d.amount); else if (d.owner !== creator) later.add(d.owner)
  // Bought in the very transaction that made it: there the pool gains coins too, so it doesn't look like a trade.
  for (const [w, x] of moves(born, o.mint)) if (isPerson(w) && x > 0 && !got.has(w)) got.set(w, x)
  const others = [...got].filter(([w]) => w !== creator), share = (x: number) => (x / o.supply) * 100
  // Who paid for the early wallets: the creator, or one hidden wallet behind several of them.
  const early = [...new Set([...others.map(([w]) => w), ...later])].slice(0, 8)
  const paid = new Map((await each(early, 4, async w => [w, await paidBy(ask, w)] as const)).filter((x): x is readonly [string, string] => !!x[1]))
  const groups = new Map<string, string[]>()
  for (const [w, p] of paid) groups.set(p, [...(groups.get(p) ?? []), w])
  const linked = new Set<string>([creator])
  for (const [p, ws] of groups) if (p === creator || linked.has(p)) ws.forEach(w => linked.add(w))
  for (const [p, ws] of groups) if (ws.length > 1 && p !== creator && !(await isBusy(ask, p).catch(() => true))) { linked.add(p); ws.forEach(w => linked.add(w)) }
  // Two buyers inside one transaction signed it together.
  for (const t of txs) { const w = dealsOf([t], o.mint).filter(d => d.amount > 0).map(d => d.owner); if (w.length > 1) w.forEach(x => linked.add(x)) }
  const accounts = [...linked].slice(0, 40).map(w => tokenAccount(w, o.program, o.mint))
  const left = await balances(ask, accounts).catch(() => null), now = left && left.reduce((a, n) => a + n, 0)
  const read = whole && first.length <= opening.length + next.length && txs.length === opening.length + next.length
  return {
    first: others.length, firstShare: share(others.reduce((a, [, x]) => a + x, 0)), creatorShare: share(got.get(creator) ?? 0),
    linked: linked.size, linkedShare: now === null ? null : share(now), ...(left ? { creatorNow: share(left[0]) } : {}),
    buyers: read ? new Set(deals.map(d => d.owner)).size : null,
    seconds: o.graduatedAt && first[0].blockTime ? Math.max(0, Math.round(o.graduatedAt / 1000 - first[0].blockTime)) : null,
  }
}

/** A pool's last trades as GeckoTerminal lists them: 300 in one answer, where Solana would take a question for each. */
export function dealsFrom(raw: unknown, mint: string): Deal[] {
  type Item = { attributes?: { from_token_address?: string; to_token_address?: string; from_token_amount?: string; to_token_amount?: string; tx_from_address?: string; block_timestamp?: string; block_number?: number } }
  const list = (raw as { data?: Item[] } | null)?.data
  return (Array.isArray(list) ? list : []).flatMap(({ attributes: a }) => {
    const bought = a?.to_token_address?.toLowerCase() === mint.toLowerCase(), amount = Number(bought ? a?.to_token_amount : a?.from_token_amount), at = Date.parse(a?.block_timestamp ?? '')
    return a && (bought || a.from_token_address?.toLowerCase() === mint.toLowerCase()) && a.tx_from_address && amount > 0 && at ? [{ owner: a.tx_from_address, amount: bought ? amount : -amount, slot: a.block_number ?? 0, at }] : []
  }).reverse()
}
/** The pool's newest trades, from Solana itself. */
export async function recentDeals(ask: Ask, pair: string, mint: string): Promise<Deal[]> {
  const s = (await sigs(ask, pair, undefined, 100)).filter(x => !x.err).slice(0, 40)
  return dealsOf(await each(s, 6, x => readTx(ask)(x.signature)), mint)
}

/** Three recent buyers sell a tenth of what they hold, on a copy of Solana: Jupiter builds each sale, nobody signs it. */
export async function trySales(ask: Ask, get: Get, mint: string, program: string, buyers: string[]): Promise<Facts['sale']> {
  const accounts = buyers.slice(0, 12)
  if (!accounts.length) return null
  const held = (await ask<{ value: ({ data: [string, string] } | null)[] }>('getMultipleAccounts', [accounts.map(w => tokenAccount(w, program, mint)), { encoding: 'base64', commitment: 'confirmed' }])).value
    .map((v, i) => { const b = v && fromBase64(v.data[0]); return { wallet: accounts[i], amount: b && b.length >= 72 ? new DataView(b.buffer, b.byteOffset).getBigUint64(64, true) : 0n, frozen: !!b && b[108] === 2 } })
    .filter(h => h.amount > 1000n)
  let tried = 0, worked = 0
  for (const h of held.slice(0, 6)) {
    if (tried >= 3) break
    if (h.frozen) { tried++; continue }
    const q = new URLSearchParams({ inputMint: mint, outputMint: WSOL, amount: (h.amount / 10n || 1n).toString(), swapMode: 'ExactIn', taker: h.wallet, slippageBps: '2000', excludeRouters: 'jupiterz,dflow,okx' })
    const order = (await get(`https://api.jup.ag/swap/v2/order?${q}`).catch(() => null)) as { transaction?: string | null } | null
    // No route or not enough SOL for fees says nothing about the coin.
    if (!order?.transaction) continue
    const run = await ask<{ value: { err: unknown; logs: string[] | null } }>('simulateTransaction', [order.transaction, { encoding: 'base64', sigVerify: false, replaceRecentBlockhash: true, commitment: 'confirmed' }]).then(r => r.value, () => null)
    if (!run) continue
    if (!run.err) { tried++; worked++ } else if (blockedByCoin(run.err, run.logs ?? [])) tried++
  }
  return { tried, worked, lost: null }
}
/** The coin refused the sale: frozen, paused, not transferable, or its own code said no. Anything else is a price that moved or fees. */
export const blockedByCoin = (err: unknown, logs: string[]) => /frozen|paused|non-transferable|TransferHook.*(fail|error)/i.test(logs.join('\n')) || /"Custom":17\b/.test(JSON.stringify(err))

type JupCoin = { id?: string; name?: string; symbol?: string; icon?: string; dev?: string; launchpad?: string; holderCount?: number; mcap?: number; usdPrice?: number; liquidity?: number; graduatedAt?: string; createdAt?: string; firstPool?: { id?: string; createdAt?: string }; audit?: { devMints?: number; devBalancePercentage?: number } }
/** Asks again after a pause: Jupiter and GeckoTerminal turn servers like ours away for a second or two at a time. */
export async function again<T>(work: () => Promise<T>, pauses = [1_200, 3_000]): Promise<T> {
  for (const ms of pauses) try { return await work() } catch { await new Promise(r => setTimeout(r, ms * (0.8 + Math.random() * 0.4))) }
  return await work()
}
/** Where a coin came from and where its history starts. `known` is our own record of launchpads, for when Jupiter doesn't answer. */
export function bornAt(mint: string, j: { launchpad?: string; graduatedAt?: string; firstPool?: { id?: string } } | null, known: { launchpad?: string; graduatedAt?: number } | null): { launchpad?: string; graduatedAt: number | null; start: string; pump: boolean } {
  const said = j?.launchpad || known?.launchpad, pump = said ? /pump/i.test(said) : mint.endsWith('pump'), launchpad = said || (pump ? 'pump.fun' : undefined)
  // Some launchpads' first pool is filed under the coin itself, whose history starts with the launch just the same. It's also
  // where to look when nobody says which pool came first: a pool opened later isn't mistaken for the launch (see `opens`).
  return { ...(launchpad ? { launchpad } : {}), graduatedAt: j?.graduatedAt ? Date.parse(j.graduatedAt) : known?.graduatedAt || null, start: pump ? pumpCurve(mint) : j?.firstPool?.id || mint, pump }
}

/** Everything a report needs besides the market, and what Jupiter adds to a coin DexScreener knows little about. */
export async function readSolana(ask: Ask, get: Get, mint: string, pool: { pair: string; createdAt: number; dex: string } | null, tell: (step: Step) => void = () => {}, listed: (pair: string) => Promise<unknown> = async () => null, known: { launchpad?: string; graduatedAt?: number } | null = null) {
  const quiet = <T>(p: Promise<T>) => p.catch((e: unknown) => { console.warn('part of a Solana check failed:', e instanceof Error ? e.message.slice(0, 200) : 'unknown'); return null })
  const [p, jup, gpRaw] = await Promise.all([powers(ask, mint), quiet(again(() => get(`https://api.jup.ag/tokens/v2/search?query=${mint}`))), quiet(get(`https://api.gopluslabs.io/api/v1/solana/token_security?contract_addresses=${mint}`))])
  if (!p) return null
  const j = ((Array.isArray(jup) ? jup : []) as JupCoin[]).find(t => t.id === mint) ?? null, from = bornAt(mint, j, known)
  const gp = (gpRaw as { result?: Record<string, { holder_count?: string; holders?: { account?: string; token_account?: string; percent?: string }[]; dex?: { id?: string; burn_percent?: number; tvl?: string }[]; trusted_token?: number }> } | null)?.result?.[mint] ?? null
  const pair = pool?.pair ?? (from.pump ? from.start : j?.firstPool?.id ?? '')
  // Solana's free nodes often refuse the holders question. GoPlus names the biggest wallets, but its numbers can be hours
  // old, so what they hold is read now.
  const theirs = async () => {
    const list = (gp?.holders ?? []).filter(h => h.account && h.token_account)
    if (!list.length) return null
    const now = await quiet(balances(ask, list.map(h => h.token_account!)))
    // Wallets on the list that have sold since: somebody else is the biggest now, and we don't know who.
    if (!now || now.reduce((a, n) => a + n, 0) / p.supply < 0.7 * list.reduce((a, h) => a + (Number(h.percent) || 0), 0)) return null
    const by = new Map<string, number>()
    list.forEach((h, i) => by.set(h.account!, (by.get(h.account!) ?? 0) + now[i]))
    return holdersFrom(by, p.supply, j?.dev ?? null, j?.holderCount || Number(gp?.holder_count) || 0, pair)
  }
  tell('launch')
  const [held, born, deals] = await Promise.all([
    quiet(holders(ask, mint, p.supply, j?.dev ?? null, j?.holderCount ?? 0, pair)).then(h => h ?? theirs()), quiet(launch(ask, { mint, start: from.start, supply: p.supply, program: p.program, graduatedAt: from.graduatedAt })), pair ? quiet(listed(pair)).then(r => { const d = dealsFrom(r, mint); return d.length ? d : quiet(recentDeals(ask, pair, mint)) }) : null,
  ])
  tell('sales')
  const buyers = [...new Set([...(deals ?? [])].reverse().filter(d => d.amount > 0).map(d => d.owner))]
  // A quiet coin: its biggest holders try the sale instead.
  const sale = await quiet(trySales(ask, get, mint, p.program, [...new Set([...buyers.slice(0, 8), ...(held?.people ?? [])])]))
  const { people: _, ...top } = held ?? { people: [] }
  if (held && born?.creatorNow !== undefined) (top as NonNullable<Facts['holders']>).creator = born.creatorNow
  // Pools a launchpad opened are locked by it. For others, GoPlus says how much of the pool was burned.
  const deep = gp?.dex?.length ? [...gp.dex].sort((a, b) => Number(b.tvl) - Number(a.tvl))[0] : null
  const lp: Facts['lp'] = from.launchpad && (!pool || /pump|launch|dbc|met|bags/i.test(pool.dex)) ? { fixed: 100, how: 'launchpad' } : typeof deep?.burn_percent === 'number' ? { fixed: deep.burn_percent, how: deep.burn_percent > 0 ? 'burned' : 'open' } : null
  return {
    read: { sale, tax: p.tax, powers: p.powers, lp, holders: held ? (top as NonNullable<Facts['holders']>) : null, launch: born, recent: deals?.length ? spread(deals) : null, made: j?.audit?.devMints ?? null, others: gp ? [] : null } satisfies Pick<Facts, 'sale' | 'tax' | 'powers' | 'lp' | 'holders' | 'launch' | 'recent' | 'made' | 'others'>,
    jup: j ? { name: j.name ?? '', symbol: j.symbol ?? '', icon: j.icon, price: j.usdPrice ?? 0, marketCap: j.mcap ?? 0, liquidity: j.liquidity ?? 0, createdAt: Date.parse(j.createdAt ?? j.firstPool?.createdAt ?? '') || 0 } : null, launchpad: from.launchpad, pair,
  }
}
