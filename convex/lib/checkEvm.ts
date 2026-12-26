// Reading a coin on Ethereum, Base, BNB Chain, Arbitrum or Robinhood Chain for the ArcSense standard (standard.ts).
//
// Our own reads: what the contract can do (its code), who holds the key, whether wallets that bought it can sell it (tried
// on a copy of the chain, nothing sent), who bought in its first block, and whether its trading is real (its transfers).
// A young coin's holders are counted here too, from its first transfer on. For older ones holder and lock numbers come from
// GoPlus, which indexes these chains. Its verdicts, and honeypot.is's, are shown
// as other checkers' opinions; one that says a coin can't be sold counts, since a missed trap costs more than a false one.
import { analyzeCode, EIP1967_BEACON, EIP1967_IMPLEMENTATION, NOBODY, type Power } from '../../engine/src/intel/bytecode'
import { dealsFrom, spread, type Ask, type Get, type Step } from './checkSol'
import type { Chain, Facts, Hand } from './standard'

export type EvmChain = Exclude<Chain, 'solana'>
/** `back`: blocks of history its free nodes give at once. `launch`: whether they go back to an old launch. `v2`: the exchange
 *  contract most sales of a coin in a v2 pool go through. How fast a chain makes blocks isn't written here: it changes. */
export const NETS: Record<EvmChain, { id: number; gecko: string; rpcs: string[]; back: number; launch: boolean; v2?: string }> = {
  ethereum: { id: 1, gecko: 'eth', rpcs: ['https://ethereum-rpc.publicnode.com', 'https://rpc.mevblocker.io'], back: 4_900, launch: true, v2: '0x7a250d5630b4cf539739df2c5dacb4c659f2488d' },
  base: { id: 8453, gecko: 'base', rpcs: ['https://base-rpc.publicnode.com', 'https://mainnet.base.org'], back: 45_000, launch: true, v2: '0x4752ba5dbc23f44d87826276bf6fd6b1c372ad24' },
  bsc: { id: 56, gecko: 'bsc', rpcs: ['https://bsc-rpc.publicnode.com'], back: 4_900, launch: false, v2: '0x10ed43c718714eb63d5aa57b78b54704e256024e' },
  arbitrum: { id: 42161, gecko: 'arbitrum', rpcs: ['https://arb1.arbitrum.io/rpc', 'https://arbitrum-one-rpc.publicnode.com'], back: 100_000, launch: true, v2: '0x4752ba5dbc23f44d87826276bf6fd6b1c372ad24' },
  robinhood: { id: 4663, gecko: 'robinhood', rpcs: ['https://rpc.mainnet.chain.robinhood.com', 'https://robinhood-rpc.publicnode.com'], back: 300_000, launch: true },
}
/** Uniswap v4 keeps every pool's coins in one contract. Each has 24,009 bytes of the same code (checked 25 December 2026). */
const V4: Record<EvmChain, string> = {
  ethereum: '0x000000000004444c5dc75cb358380d2e3de08a90', base: '0x498581ff718922c3f8e6a244956af099b2652b2b', bsc: '0x28e2ea090877bf75740558f6bfb36a5ffee9e9df',
  arbitrum: '0x360e68faccca8ca495c1b759fd9eee466db9fb32', robinhood: '0x8366a39cc670b4001a1121b8f6a443a643e40951',
}
/** Uniswap's and most wallets' way to spend a coin for you: v3 and v4 sales come through it. The same address everywhere. */
const PERMIT2 = '0x000000000022d473030f116ddee9f6b43ac78ba3'
const TRANSFER = '0xddf252ad1be2c89b69c2b068fc378daa952ba7f163c4a11628f55a4df523b3ef'
const ZERO = '0x' + '0'.repeat(40)
const hex = (n: number) => '0x' + Math.max(0, Math.floor(n)).toString(16)
const word = (s: string) => s.toLowerCase().replace(/^0x/, '').padStart(64, '0')
const who = (topic: string) => '0x' + topic.slice(26).toLowerCase()
const big = (s: string | undefined) => { try { return BigInt(s && s !== '0x' ? s : 0) } catch { return 0n } }

type Log = { address: string; topics: string[]; data: string; blockNumber: string; transactionHash: string }
export type Move = { from: string; to: string; amount: bigint; block: number; tx: string }
export const movesOf = (logs: Log[], token: string): Move[] => logs.filter(l => l.address.toLowerCase() === token && l.topics[0] === TRANSFER && l.topics.length === 3)
  .map(l => ({ from: who(l.topics[1]), to: who(l.topics[2]), amount: big(l.data.slice(0, 66)), block: Number(l.blockNumber), tx: l.transactionHash }))
const transfers = (ask: Ask, token: string, from: number, to: number) => ask<Log[]>('eth_getLogs', [{ address: token, topics: [TRANSFER], fromBlock: hex(from), toBlock: hex(to) }]).then(l => movesOf(l, token))

/** The newest transfers: as far back as the node lets us, less when a busy coin has too many. */
export async function recentMoves(ask: Ask, token: string, head: number, back: number): Promise<{ moves: Move[]; blocks: number }> {
  for (let span = back; span >= 20; span = Math.floor(span / 6)) {
    try {
      const moves = await transfers(ask, token, head - span, head)
      if (moves.length <= 4_000 || span < 100) return { moves: moves.slice(-4_000), blocks: span }
    } catch { /* fewer blocks */ }
  }
  return { moves: [], blocks: 0 }
}

/** Where the coin's pool keeps its coins: the pair itself, v4's one contract, or for a launchpad's curve the address most trades go through. */
export function poolAddress(chain: EvmChain, pair: string, moves: Move[], version = ''): string | null {
  if (!moves.length && version === 'v4') return V4[chain]
  if (/^0x[0-9a-f]{40}$/i.test(pair)) { const p = pair.toLowerCase(); if (!moves.length || version === 'v2' || version === 'v3' || moves.some(m => m.from === p || m.to === p)) return p }
  if (moves.some(m => m.from === V4[chain] || m.to === V4[chain])) return V4[chain]
  const seen = new Map<string, [Set<string>, Set<string>]>()
  for (const m of moves) for (const [a, b, k] of [[m.from, m.to, 0], [m.to, m.from, 1]] as const) { if (NOBODY.has(a)) continue; const s = seen.get(a) ?? [new Set(), new Set()]; s[k].add(b); seen.set(a, s) }
  const most = [...seen].filter(([, [o, i]]) => o.size >= 3 && i.size >= 2).sort((a, b) => b[1][0].size + b[1][1].size - a[1][0].size - a[1][1].size)[0]
  return most?.[0] ?? null
}

/** Buys and sales, by wallet. In one transaction coins pass through routers, so a trade is what each address gained or lost in it. */
export function dealsIn(moves: Move[], pool: string, at: (block: number) => number): { owner: string; amount: number; at: number; block: number }[] {
  const txs = new Map<string, Move[]>()
  for (const m of moves) txs.set(m.tx, [...(txs.get(m.tx) ?? []), m])
  return [...txs.values()].flatMap(ms => {
    if (!ms.some(m => m.from === pool || m.to === pool)) return []
    const net = new Map<string, bigint>()
    for (const m of ms) { net.set(m.from, (net.get(m.from) ?? 0n) - m.amount); net.set(m.to, (net.get(m.to) ?? 0n) + m.amount) }
    const side = net.get(pool) ?? 0n
    if (!side) return []
    // The biggest on the other side is the trader; taxes and fees are the crumbs.
    const it = [...net].filter(([a, x]) => a !== pool && !NOBODY.has(a) && x !== 0n && x > 0n !== side > 0n).sort((a, b) => (b[1] > a[1] ? 1 : -1) * (side > 0n ? -1 : 1))[0]
    return it ? [{ owner: it[0], amount: Number(it[1]), at: at(ms[0].block), block: ms[0].block }] : []
  })
}

/** Every transfer since a block, when that's little enough to read. */
export async function allMoves(ask: Ask, token: string, from: number, head: number, back: number): Promise<Move[] | null> {
  const parts = Math.ceil((head - from + 1) / back)
  if (parts > 6) return null
  const got = await Promise.all(Array.from({ length: parts }, (_, i) => transfers(ask, token, from + i * back, Math.min(head, from + (i + 1) * back - 1))))
  const all = got.flat()
  return all.length > 30_000 ? null : all
}
/** What everyone holds, or null when the transfers don't add up to all the coins: some were missed, or it moves coins in ways of its own. */
export function balancesOf(moves: Move[], supply: bigint): Map<string, bigint> | null {
  const by = new Map<string, bigint>()
  for (const m of moves) { if (m.from !== ZERO) by.set(m.from, (by.get(m.from) ?? 0n) - m.amount); if (m.to !== ZERO) by.set(m.to, (by.get(m.to) ?? 0n) + m.amount) }
  let sum = 0n
  for (const [a, n] of by) { if (n < 0n) return null; if (n === 0n) by.delete(a); sum += n }
  const off = sum > supply ? sum - supply : supply - sum
  return supply > 0n && off * 1000n <= supply ? by : null
}
const isCode = (c: string | null) => !!c && c !== '0x' && !c.startsWith('0xef0100')
/** Holders counted by us. */
async function countHolders(ask: Ask, by: Map<string, bigint>, supply: bigint, pool: string, creator: string | null): Promise<NonNullable<Facts['holders']>> {
  const top = [...by].filter(([a]) => a !== pool && !NOBODY.has(a)).sort((a, b) => (b[1] > a[1] ? 1 : -1)).slice(0, 25), pct = (n: bigint) => Number((n * 1_000_000n) / supply) / 10_000
  const code = await Promise.all(top.map(([a]) => ask<string>('eth_getCode', [a, 'latest']).catch(() => null))), people = top.filter((_, i) => !isCode(code[i])), boxes = top.filter((_, i) => isCode(code[i]))
  return { count: by.size, top1: pct(people[0]?.[1] ?? 0n), top10: people.slice(0, 10).reduce((a, [, n]) => a + pct(n), 0), boxed: boxes.reduce((a, [, n]) => a + pct(n), 0), creator: creator ? pct(by.get(creator) ?? 0n) : null }
}
/** Who can take the pool's money out: read from the pool's own shares (v2), or from who owns its first position (v3, v4). */
async function lockOf(ask: Ask, version: string, pair: string, filled: string | null): Promise<Facts['lp']> {
  const read = (to: string, data: string) => ask<string>('eth_call', [{ to, data }, 'latest']).catch(() => '0x')
  if (version === 'v2' && pair.length === 42) {
    const [all, dead, zero] = await Promise.all([read(pair, '0x18160ddd'), read(pair, '0x70a08231' + word('dead')), read(pair, '0x70a08231' + word('0'))])
    return big(all) > 0n ? { fixed: Number(((big(dead) + big(zero)) * 10_000n) / big(all)) / 100, how: big(dead) + big(zero) > 0n ? 'burned' : 'open' } : null
  }
  if (!filled) return null
  const logs = (await ask<{ logs: Log[] } | null>('eth_getTransactionReceipt', [filled]).catch(() => null))?.logs ?? [], nft = logs.find(l => l.topics[0] === TRANSFER && l.topics.length === 4 && who(l.topics[1]) === ZERO)
  if (!nft) return logs.length ? { fixed: 0, how: 'contract' } : null
  const owner = who('0x' + word(await read(nft.address, '0x6352211e' + word(nft.topics[3]))))
  if (NOBODY.has(owner)) return { fixed: 100, how: 'burned' }
  return { fixed: 0, how: isCode(await ask<string>('eth_getCode', [owner, 'latest']).catch(() => null)) ? 'contract' : 'open' }
}

type Sim = { status: string; logs?: Log[]; error?: { message?: string } }
const call = (ask: Ask, to: string, data: string) => ask<string>('eth_call', [{ to, data }, 'latest']).catch(() => '0x')
/** How a sale of this coin reaches its pool. In a v2 pool of the chain's main exchange: the whole sale, through that exchange.
 *  Elsewhere: the one step where a coin can say no, its move into the pool when the spender takes it, as an exchange does. */
export async function saleOf(ask: Ask, chain: EvmChain, token: string, pool: string, version: string): Promise<(from: string, amount: bigint) => { from: string; to: string; data: string; gas: string }[]> {
  const gas = '0x4c4b40', router = NETS[chain].v2, approve = (from: string, spender: string, n: bigint) => ({ from, to: token, data: '0x095ea7b3' + word(spender) + word(n.toString(16)), gas })
  if (version === 'v2' && router) {
    const [mine, theirs, a, b] = await Promise.all([call(ask, pool, '0xc45a0155'), call(ask, router, '0xc45a0155'), call(ask, pool, '0x0dfe1681'), call(ask, pool, '0xd21220a7')])
    if (mine.length === 66 && mine === theirs) {
      const quote = who(a) === token ? who(b) : who(a)
      // swapExactTokensForTokensSupportingFeeOnTransferTokens(amount, 0, [coin, quote], seller, far off)
      return (from, n) => [approve(from, router, n), { from, to: router, data: '0x5c11d795' + word(n.toString(16)) + word('0') + word('a0') + word(from) + word('ffffffffff') + word('2') + word(token) + word(quote), gas }]
    }
  }
  return (from, n) => [approve(from, PERMIT2, n), { from: PERMIT2, to: token, data: '0x23b872dd' + word(from) + word(pool) + word(n.toString(16)), gas }]
}
/** Wallets that bought it sell half of what they hold, on a copy of the chain. */
export async function trySales(ask: Ask, chain: EvmChain, token: string, pool: string, version: string, buyers: string[]): Promise<Facts['sale']> {
  const some = [...new Set(buyers)].slice(0, 24)
  if (!some.length) return null
  const code = await Promise.all(some.map(b => ask<string>('eth_getCode', [b, 'latest']).catch(() => '0x60')))
  const people = some.filter((_, i) => code[i] === '0x' || code[i].startsWith('0xef0100'))
  const held = (await Promise.all(people.map(async p => ({ p, n: big(await ask<string>('eth_call', [{ to: token, data: '0x70a08231' + word(p) }, 'latest']).catch(() => '0x')) })))).filter(h => h.n > 1000n).slice(0, 5)
  const sell = await saleOf(ask, chain, token, pool, version)
  let tried = 0, worked = 0
  const lost: number[] = []
  for (const h of held) {
    const amount = h.n / 2n
    const r = await ask<{ calls: Sim[] }[]>('eth_simulateV1', [{ blockStateCalls: [{ calls: sell(h.p, amount) }] }, 'latest']).catch(() => null)
    const c = r?.[0]?.calls?.[1]
    // A pool too empty to pay anything out says nothing about the coin. The money in it has its own rule.
    if (!c || /INSUFFICIENT_(OUTPUT|LIQUIDITY)/.test(c.error?.message ?? '')) continue
    tried++
    if (c.status !== '0x1') continue
    const got = movesOf(c.logs ?? [], token).filter(m => m.to === pool && m.from === h.p).reduce((a, m) => a + m.amount, 0n)
    if (got > 0n) { worked++; lost.push(Number(((amount - got) * 10_000n) / amount) / 100) }
  }
  return { tried, worked, lost: lost.length ? Math.max(0, [...lost].sort((a, b) => a - b)[Math.floor(lost.length / 2)]) : null }
}

/** The first block at or after a time. */
export async function blockAt(ask: Ask, time: number, head: { n: number; t: number }, secs: number): Promise<number> {
  const t = async (n: number) => Number((await ask<{ timestamp: string }>('eth_getBlockByNumber', [hex(n), false])).timestamp)
  let lo = 1, hi = head.n, guess = head.n - (head.t - time) / secs, span = Math.max(64, Math.abs(head.n - guess) * 0.05)
  for (let i = 0; i < 24 && hi - lo > 1; i++) {
    const m = Math.min(hi - 1, Math.max(lo + 1, Math.round(guess))), at = await t(m)
    if (at < time) { lo = m; guess = m + span } else { hi = m; guess = m - span }
    if (lo > 1 && hi < head.n) guess = (lo + hi) / 2; else span *= 3
  }
  return hi
}

/** Who bought in the block its pool opened. */
export function firstBlock(moves: Move[], pool: string, supply: bigint, creator: string | null): Facts['launch'] {
  // Trading starts with the first coins the pool pays out to someone, after it was filled.
  const filled = moves.findIndex(m => m.to === pool), start = moves.find((m, i) => i > filled && m.from === pool && !NOBODY.has(m.to))
  if (filled < 0 || !start || !supply) return null
  const got = new Map<string, number>()
  for (const d of dealsIn(moves.filter(m => m.block === start.block), pool, () => 0)) if (d.amount > 0) got.set(d.owner, (got.get(d.owner) ?? 0) + d.amount)
  // What the creator came out of that block with, the launch transaction included: there the pool gains coins too, so it doesn't
  // look like a trade.
  const kept = moves.filter(m => m.block === start.block).reduce((a, m) => a + (m.to === creator ? Number(m.amount) : 0) - (m.from === creator ? Number(m.amount) : 0), 0)
  const others = [...got].filter(([w]) => w !== creator), share = (x: number) => (x / Number(supply)) * 100
  return { first: others.length, firstShare: share(others.reduce((a, [, x]) => a + x, 0)), creatorShare: share(Math.max(0, kept)), linked: 0, linkedShare: null, buyers: null, seconds: null }
}

// ── What the contract can do ─────────────────────────────────────────

const BLOCKS: Power[] = ['freeze', 'pause', 'trading', 'limits']
/** From its code and whoever holds its key. `gp`: GoPlus's reading of its source, which sees powers under names of their own. */
export function handsOf(code: string, owner: { address: string | null; contract: boolean }, implementation: boolean, gp: Record<string, unknown> | null): Facts['powers'] {
  const c = analyzeCode(code), yes = (k: string) => gp?.[k] === '1', open = gp?.is_open_source === '1'
  const alive = (!!owner.address && !NOBODY.has(owner.address)) || yes('hidden_owner') || yes('can_take_back_ownership')
  const key: Hand = !alive ? 'nobody' : owner.contract && !yes('hidden_owner') ? 'contract' : 'person'
  const has = (...p: Power[]) => p.some(x => c.powers.has(x))
  const by = (ours: boolean, theirs: boolean): Hand => ((ours && !open) || theirs || (ours && !gp) ? key : 'nobody')
  return {
    more: by(has('mint'), yes('is_mintable')),
    block: by(has(...BLOCKS), yes('is_blacklisted') || yes('transfer_pausable') || yes('cannot_sell_all') || yes('trading_cooldown')),
    // Whoever can swap an upgradeable coin's code isn't always its owner, so with nobody named it's still a contract's to change.
    code: implementation || yes('is_proxy') ? (key === 'person' ? 'person' : 'contract') : c.cloneOf ? 'nobody' : 'nobody',
    tax: by(has('fees'), yes('slippage_modifiable') || yes('personal_slippage_modifiable')),
    take: yes('owner_change_balance') ? (key === 'nobody' ? 'contract' : key) : 'nobody',
  }
}

type Gp = Record<string, unknown> & { holders?: { address: string; percent: string; is_contract: number; is_locked: number; tag?: string }[]; lp_holders?: { address: string; percent: string; is_contract: number; is_locked: number }[] }
const share = (s: unknown) => (Number(s) || 0) * 100
export function holdersOf(gp: Gp | null, pool: string | null): Facts['holders'] {
  if (!gp?.holders?.length) return null
  const out = gp.holders.filter(h => !h.is_locked && !NOBODY.has(h.address.toLowerCase()) && h.address.toLowerCase() !== pool && !h.is_contract).map(h => share(h.percent)).sort((a, b) => b - a)
  const boxed = gp.holders.filter(h => h.is_contract && !h.is_locked && !h.tag && !NOBODY.has(h.address.toLowerCase()) && h.address.toLowerCase() !== pool).reduce((a, h) => a + share(h.percent), 0)
  return { count: Number(gp.holder_count) || 0, top1: out[0] ?? 0, top10: out.slice(0, 10).reduce((a, n) => a + n, 0), boxed: pool ? boxed : null, creator: gp.creator_percent === undefined ? null : share(gp.creator_percent) }
}
export function lpOf(gp: Gp | null, version: string): Facts['lp'] {
  if (!gp?.lp_holders?.length) return null
  const burned = gp.lp_holders.filter(h => NOBODY.has(h.address.toLowerCase())).reduce((a, h) => a + share(h.percent), 0), locked = gp.lp_holders.filter(h => h.is_locked && !NOBODY.has(h.address.toLowerCase())).reduce((a, h) => a + share(h.percent), 0)
  // Launchpads keep a v3 or v4 position in a contract of their own. We can't tell a lock from a vault there, so we don't guess.
  const kept = gp.lp_holders.filter(h => h.is_contract && !h.is_locked && !NOBODY.has(h.address.toLowerCase())).reduce((a, h) => a + share(h.percent), 0)
  if (burned + locked < 80 && kept >= 50 && version !== 'v2') return null
  const most = Math.max(0, ...gp.lp_holders.filter(h => !h.is_locked && !NOBODY.has(h.address.toLowerCase())).map(h => share(h.percent)))
  return { from: Number(gp.lp_holder_count) || 0, most, fixed: Math.min(100, burned + locked), how: burned >= locked && burned > 0 ? 'burned' : locked > 0 ? 'locked' : 'open' }
}

const SAYS: [string, string][] = [
  ['is_honeypot', 'it can’t be sold'], ['cannot_sell_all', 'you can’t sell all of it at once'], ['cannot_buy', 'it can’t be bought'], ['hidden_owner', 'it has a hidden owner'],
  ['can_take_back_ownership', 'its old owner can take control back'], ['owner_change_balance', 'its owner can change balances'], ['selfdestruct', 'its contract can delete itself'],
  ['is_airdrop_scam', 'it’s an airdrop scam'], ['fake_token', 'it’s a fake of another coin'],
]
/** Other checkers, in their own sentences. Null when none answered. */
export function opinions(gp: Gp | null, hp: { honeypotResult?: { isHoneypot?: boolean }; simulationSuccess?: boolean } | null): string[] | null {
  if (!gp && !hp) return null
  const told = (v: unknown) => v === '1' || (typeof v === 'object' && v !== null && (v as { value?: unknown }).value === 1), out = SAYS.filter(([k]) => told(gp?.[k])).map(([, s]) => `GoPlus says ${s}`)
  if (hp?.honeypotResult?.isHoneypot) out.push('honeypot.is says it can’t be sold')
  return out
}

export type Read = Pick<Facts, 'sale' | 'tax' | 'powers' | 'lp' | 'holders' | 'launch' | 'recent' | 'made' | 'others'>
/** Everything a report needs besides the market. `ask` talks to one of the chain's nodes. */
export async function readEvm(ask: Ask, get: Get, chain: EvmChain, token: string, pool: { pair: string; version: string; createdAt: number }, tell: (step: Step) => void = () => {}, listed: (pair: string) => Promise<unknown> = async () => null): Promise<Read | null> {
  const net = NETS[chain], quiet = <T>(p: Promise<T>) => p.catch(() => null)
  const [code, gpRaw, hp, block] = await Promise.all([
    ask<string>('eth_getCode', [token, 'latest']), quiet(get(`https://api.gopluslabs.io/api/v1/token_security/${net.id}?contract_addresses=${token}`)),
    net.id === 1 || net.id === 56 || net.id === 8453 ? quiet(get(`https://api.honeypot.is/v2/IsHoneypot?address=${token}&chainID=${net.id}`)) : null,
    ask<{ number: string; timestamp: string }>('eth_getBlockByNumber', ['latest', false]),
  ])
  if (!code || code === '0x') return null
  const gp = ((gpRaw as { result?: Record<string, Gp> } | null)?.result?.[token] ?? null) as Gp | null, known = gp && Object.keys(gp).length > 5 ? gp : null
  const head = { n: Number(block.number), t: Number(block.timestamp) }
  const [ownerRaw, slot, beacon, supplyRaw, before, recent] = await Promise.all([
    quiet(ask<string>('eth_call', [{ to: token, data: '0x8da5cb5b' }, 'latest'])), quiet(ask<string>('eth_getStorageAt', [token, EIP1967_IMPLEMENTATION, 'latest'])), quiet(ask<string>('eth_getStorageAt', [token, EIP1967_BEACON, 'latest'])),
    quiet(ask<string>('eth_call', [{ to: token, data: '0x18160ddd' }, 'latest'])), quiet(ask<{ timestamp: string }>('eth_getBlockByNumber', [hex(head.n - net.back), false])), recentMoves(ask, token, head.n, net.back),
  ])
  const owner = ownerRaw && ownerRaw.length === 66 && big(ownerRaw) < 1n << 160n ? '0x' + ownerRaw.slice(26).toLowerCase() : (String(known?.owner_address ?? '') || null)
  const ownerCode = owner && owner !== ZERO ? await quiet(ask<string>('eth_getCode', [owner, 'latest'])) : null
  if (!before) return null
  // Seconds a block takes, measured: chains change it.
  const secs = Math.max(0.01, (head.t - Number(before.timestamp)) / net.back)
  const at = (b: number) => (head.t - (head.n - b) * secs) * 1000, home = poolAddress(chain, pool.pair, recent.moves, pool.version)
  let deals: { owner: string; amount: number; at: number }[] = home ? dealsIn(recent.moves, home, at).slice(-600) : []
  // A quiet coin, or a chain whose nodes give only minutes: GeckoTerminal's list of its last trades goes back a day.
  if (deals.length < 40) { const more = dealsFrom(await quiet(listed(pool.pair)), token); if (more.length > deals.length) deals = more }
  const buyers = [...new Set([...deals].reverse().filter(d => d.amount > 0).map(d => d.owner))]
  // Its last buyers first, then its biggest holders: on some coins every recent buyer is a bot's contract.
  const sellers = [...buyers.slice(0, 12), ...(known?.holders ?? []).filter(h => !h.is_contract && h.address.toLowerCase() !== home).map(h => h.address.toLowerCase())]
  let creator = String(known?.creator_address ?? '').toLowerCase() || null
  const supply = big(supplyRaw ?? '0x')
  const young = pool.createdAt > 0 && head.t - pool.createdAt / 1000 < net.back * secs * 0.9
  // Contracts among the busiest traders are bots that even out prices between pools, not people making a coin look busy.
  const volume = new Map<string, number>()
  for (const d of deals) volume.set(d.owner, (volume.get(d.owner) ?? 0) + Math.abs(d.amount))
  const busiest = [...volume].sort((a, b) => b[1] - a[1]).slice(0, 15).map(([a]) => a)
  const bots = new Set((await Promise.all(busiest.map(async a => { const c = await quiet(ask<string>('eth_getCode', [a, 'latest'])); return c && c !== '0x' && !c.startsWith('0xef0100') ? a : '' }))).filter(Boolean))
  const human = deals.filter(d => !bots.has(d.owner))
  tell('launch')
  const opened = home && pool.createdAt > 0 && (net.launch || young) ? await quiet(blockAt(ask, pool.createdAt / 1000 - 5, head, secs)) : null
  const early = opened ? await quiet(transfers(ask, token, opened - Math.ceil(900 / secs), Math.min(head.n, opened + Math.ceil(600 / secs)))) : null
  // Whoever sent the transaction that made the coins.
  const made = early?.find(m => m.from === ZERO), maker = made ? await quiet(ask<{ from?: string }>('eth_getTransactionByHash', [made.tx])) : null
  if (maker?.from) creator = maker.from.toLowerCase()
  const every = made && home ? await quiet(allMoves(ask, token, made.block, head.n, net.back)) : null, by = every && balancesOf(every, supply)
  tell('sales')
  const [sale, counted, lock] = await Promise.all([
    home ? quiet(trySales(ask, chain, token, home, pool.version, [...sellers, ...[...(by ?? [])].sort((a, b) => (b[1] > a[1] ? 1 : -1)).slice(0, 12).map(([a]) => a).filter(a => a !== home)])) : null, by && home ? quiet(countHolders(ask, by, supply, home, creator)) : null,
    quiet(lockOf(ask, pool.version, pool.pair.toLowerCase(), early?.find(m => m.to === home)?.tx ?? null)),
  ])
  const launch = early && home ? firstBlock(early, home, supply, creator) : null, theirs = lpOf(known, pool.version)
  const others = opinions(known, hp as Parameters<typeof opinions>[1]), trap = others?.some(o => /^GoPlus .*can’t be sold/.test(o)), sim = (hp as { simulationResult?: { buyTax?: number; sellTax?: number } } | null)?.simulationResult
  // honeypot.is reports a 100% tax whenever its own sale fails, and it fails on coins thousands of people sell every day.
  const taxes = known?.sell_tax !== undefined && known.sell_tax !== '' ? { buy: share(known.buy_tax), sell: share(known.sell_tax) } : sim && typeof sim.sellTax === 'number' && !others?.some(o => o.startsWith('honeypot.is')) ? { buy: sim.buyTax ?? 0, sell: sim.sellTax } : null
  return {
    sale: trap && !(sale && sale.worked) ? { tried: Math.max(1, sale?.tried ?? 0), worked: 0, lost: null } : sale, tax: taxes,
    powers: handsOf(code, { address: owner, contract: !!ownerCode && ownerCode !== '0x' && !ownerCode.startsWith('0xef0100') }, big(slot ?? '0x') > 0n || big(beacon ?? '0x') > 0n, known),
    lp: theirs && theirs.fixed >= (lock?.fixed ?? 0) && !(lock?.how === 'contract' && theirs.how === 'open') ? theirs : lock, holders: counted ?? holdersOf(known, home), launch, recent: human.length ? spread(human) : null, made: null, others,
  }
}
