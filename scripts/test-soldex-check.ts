// The coin checker (convex/check.ts, convex/lib/standard.ts, checkSol.ts, checkEvm.ts, checkMarket.ts): every rule at its line,
// a Solana launch bundled on purpose, a recorded trap and a recorded small coin, and the record of what became of coins.
// Nothing is asked of any network.
//   bun scripts/test-soldex-check.ts
import { readFileSync } from 'node:fs'
import { ed25519 } from '@noble/curves/ed25519'
import * as check from '../convex/check'
import { asker, clean, CRASH } from '../convex/check'
import { balancesOf, dealsIn, firstBlock, handsOf, holdersOf, lpOf, movesOf, opinions, poolAddress, readEvm, trySales, type EvmChain, type Move } from '../convex/lib/checkEvm'
import { addressIn, copyOf, matches, poolOf, short, type Pool } from '../convex/lib/checkMarket'
import { again, blockedByCoin, bornAt, dealsFrom, dealsOf, isPerson, launch, opens, pda, pumpCurve, spread, unbase58, type Ask, type Tx } from '../convex/lib/checkSol'
import { judge, LINES, MUST, RULES, type Facts } from '../convex/lib/standard'
import { base58 } from '../api/_solCore'

let fails = 0
const ok = (yes: boolean, msg: string, more?: unknown) => { if (!yes) fails++; console.log(yes ? '  ✓' : '  ✗', msg, yes || more === undefined ? '' : JSON.stringify(more)?.slice(0, 500)) }
const DAY = 86_400_000, NOW = Date.UTC(2026, 11, 26, 12)

// ── The standard ─────────────────────────────────────────────────────
console.log('the standard')
const good = (more: Partial<Facts> = {}): Facts => ({
  chain: 'base', address: '0x1', name: 'Good', symbol: 'GOOD', dex: 'uniswap', pair: '0x2', price: 1, marketCap: 1e6, liquidity: 50_000, createdAt: NOW - 2 * DAY, at: NOW, buys24: 100, sells24: 90, links: [],
  sale: { tried: 5, worked: 5, lost: 0 }, tax: { buy: 0, sell: 0 }, powers: { more: 'nobody', block: 'nobody', code: 'nobody', tax: 'nobody', take: 'nobody' }, lp: { fixed: 100, how: 'burned' },
  holders: { count: 500, top1: 3, top10: 15, creator: 1, boxed: 0 }, launch: { first: 0, firstShare: 0, creatorShare: 2, linked: 1, linkedShare: 1, buyers: null, seconds: 600 },
  recent: { trades: 200, buyers: 80, sellers: 60, wash: 20, top3: 30, minutes: 60 }, copy: null, made: 1, others: [], ...more,
})
const state = (id: string, more: Partial<Facts>) => judge(good(more)).checks.find(c => c.id === id)?.state
const holders = (h: Partial<NonNullable<Facts['holders']>>) => ({ holders: { ...good().holders!, ...h } }), born = (l: Partial<NonNullable<Facts['launch']>>) => ({ launch: { ...good().launch!, ...l } }), recent = (r: Partial<NonNullable<Facts['recent']>>) => ({ recent: { ...good().recent!, ...r } })
ok(judge(good()).verdict === 'meets' && judge(good()).bad + judge(good()).warn + judge(good()).unknown === 0, 'a clean coin meets it', judge(good()).checks.filter(c => c.state !== 'ok'))
const lines: [string, string | undefined, Partial<Facts>][] = [
  ['sale', 'bad', { sale: { tried: 5, worked: 2, lost: null } }], ['sale', 'warn', { sale: { tried: 5, worked: 4, lost: 0 } }], ['sale', 'unknown', { sale: null }], ['sale', 'unknown', { sale: { tried: 0, worked: 0, lost: null } }],
  ['sellers', 'bad', { buys24: 99, sells24: 1, sale: null }], ['sellers', 'warn', { buys24: 99, sells24: 1 }], ['sellers', undefined, { buys24: 30, sells24: 0 }],
  ['tax', 'ok', { tax: { buy: 0, sell: 5 } }], ['tax', 'warn', { tax: { buy: 0, sell: 6 } }], ['tax', 'bad', { sale: { tried: 5, worked: 5, lost: 40 } }],
  ['liquidity', 'ok', { liquidity: 10_000 }], ['liquidity', 'warn', { liquidity: 9_999 }], ['liquidity', 'bad', { liquidity: 0 }], ['liquidity', 'unknown', { liquidity: null }],
  ['more', 'bad', { powers: { ...good().powers, more: 'person' } }], ['more', 'warn', { powers: { ...good().powers, more: 'contract' } }], ['block', 'bad', { powers: { ...good().powers, block: 'person' } }], ['take', 'bad', { powers: { ...good().powers, take: 'person' } }], ['taxes', 'warn', { powers: { ...good().powers, tax: 'person' } }],
  ['lp', 'warn', { lp: { fixed: 50, how: 'locked' } }], ['lp', 'ok', { lp: { fixed: 80, how: 'locked' } }], ['lp', 'ok', { lp: { fixed: 0, how: 'open', from: 40, most: 20 } }], ['lp', 'warn', { lp: { fixed: 0, how: 'open', from: 40, most: 60 } }], ['lp', 'unknown', { lp: { fixed: 0, how: 'contract' } }], ['lp', 'unknown', { lp: null }],
  ['top1', 'warn', holders({ top1: 11 })], ['top1', 'bad', holders({ top1: 31 })], ['top1', 'bad', holders({ top1: 31_396 })], ['top10', undefined, holders({ top1: 31_396 })], ['top10', 'bad', holders({ top10: 61 })], ['creator', 'bad', holders({ creator: 21 })], ['boxed', 'warn', holders({ boxed: 21 })],
  ['first', 'warn', born({ first: 2, firstShare: 6 })], ['first', 'bad', born({ first: 2, firstShare: 51 })], ['grab', 'warn', born({ creatorShare: 11 })], ['grab', 'bad', born({ creatorShare: 78 })], ['linked', 'bad', born({ linked: 6, linkedShare: 16 })],
  ['filled', 'bad', born({ buyers: 5, seconds: 600 })], ['filled', 'warn', born({ buyers: 50, seconds: 59 })], ['filled', 'ok', born({ buyers: 50, seconds: 60 })],
  ['wash', 'warn', recent({ wash: 51 })], ['wash', 'bad', recent({ wash: 81 })], ['wash', 'warn', { ...recent({ wash: 95 }), createdAt: NOW - 400 * DAY }], ['wash', 'unknown', recent({ trades: 19 })], ['wash', 'warn', recent({ wash: 95, trades: 99 })], ['wash', 'bad', recent({ wash: 95, trades: 100 })], ['top3', 'warn', recent({ top3: 76 })],
  ['copy', 'warn', { copy: { name: 'X', symbol: 'GOOD', chain: 'base', address: '0x3', marketCap: 1e9, sameName: false } }], ['copy', 'bad', { copy: { name: 'Good', symbol: 'GOOD', chain: 'base', address: '0x3', marketCap: 1e9, sameName: true } }], ['copy', 'warn', { copy: { name: 'Good', symbol: 'GOOD', chain: 'ethereum', address: '0x3', marketCap: 1e9, sameName: true } }],
  ['made', 'warn', { made: 3 }], ['made', 'bad', { made: 20 }],
]
for (const [id, want, more] of lines) if (state(id, more) !== want) ok(false, `${id} should be ${want}`, [state(id, more), more])
ok(true, `${lines.length} lines looked at`)
ok(new Set(lines.map(l => l[0])).size === RULES.length - 1, 'every rule is tried here (code apart)', RULES.map(r => r.id).filter(id => !lines.some(l => l[0] === id)))
ok(state('code', { powers: { ...good().powers, code: 'person' } }) === 'bad', 'code a person can replace breaks it')
ok(judge(good({ sale: null })).verdict === 'open' && judge(good({ holders: null })).verdict === 'open', 'without an answer that matters most, it can’t meet the standard')
ok(judge(good({ launch: null })).verdict === 'open' && judge(good({ launch: null, createdAt: 0 })).verdict === 'open' && judge(good({ launch: null, createdAt: NOW - 31 * DAY })).verdict === 'meets', 'nor can a new coin whose launch we couldn’t read; an old one can')
ok(judge(good({ sale: null, liquidity: 5_000 })).verdict === 'warns' && judge(good({ sale: null, liquidity: 0 })).verdict === 'fails', 'the worst thing found decides')
ok(MUST.every(id => RULES.some(r => r.id === id)) && RULES.every(r => r.asks && (r.warns || r.fails)), 'every rule says what it asks and when it’s broken')
const words = (id: string, more: Partial<Facts>) => judge(good(more)).checks.find(c => c.id === id)!.text
ok(/took 78% of all coins at launch, and has none of them left/.test(words('grab', born({ creatorShare: 77.8, creatorNow: 0 }))) && /few of them left/.test(words('grab', born({ creatorShare: 80, creatorNow: 1.9 }))) && !/left/.test(words('grab', born({ creatorShare: 80, creatorNow: 79 }))), 'a creator who grabbed it and no longer has it is named, without saying they sold: coins can be moved')
ok(/^Nobody but its creator/.test(words('filled', born({ buyers: 0, seconds: 1 }))) && /^Only 1 wallet bought/.test(words('filled', born({ buyers: 1, seconds: 1 }))), 'a launch nobody else joined says so')
ok(!/\bsafe\b/i.test(RULES.map(r => [r.asks, r.warns, r.fails].join(' ')).join(' ')), 'no rule calls a coin safe')

// ── What was pasted, and the market lists ────────────────────────────
console.log('finding coins')
const SENSE = 'F3RpTkMGihMjyXKnjSA1wWExMeHnjSDfS4PBsDXnpump', PEPE = '0x6982508145454ce325ddbe47a25d4ec3d2311933'
ok([SENSE, ` ${SENSE} `, `https://dexscreener.com/solana/${SENSE}`, `https://pump.fun/coin/${SENSE}?x=1`, `https://solscan.io/token/${SENSE}#holders`].every(s => addressIn(s) === SENSE), 'a Solana address is found in links')
ok([PEPE, PEPE.toUpperCase().replace('0X', '0x'), `https://etherscan.io/token/${PEPE}`, `https://dexscreener.com/ethereum/${PEPE}`].every(s => addressIn(s) === PEPE), 'and an Ethereum one, in lower case')
ok(addressIn('pepe') === null && addressIn('0x' + 'a'.repeat(64)) === null, 'a name or a transaction isn’t an address')
ok(clean('base', PEPE.toUpperCase().replace('0X', '0x'))?.address === PEPE && !clean('base', SENSE) && !clean('solana', PEPE) && !clean('dogechain', PEPE), 'an address only goes with its own kind of chain')
const pair = (o: any = {}) => ({ chainId: 'base', dexId: 'uniswap', pairAddress: '0xp', labels: ['v2'], baseToken: { address: PEPE, name: 'Pepe', symbol: 'PEPE' }, priceUsd: '1', txns: { h24: { buys: 200, sells: 100 } }, liquidity: { usd: 1000 }, marketCap: 5000, pairCreatedAt: 5, ...o })
ok(poolOf([pair(), pair({ pairAddress: '0xdeep', liquidity: { usd: 9000 }, pairCreatedAt: 3 })], 'base', PEPE)?.pair === '0xdeep', 'the deepest pool leads')
ok(poolOf([pair(), pair({ pairAddress: '0xq', pairCreatedAt: 3 })], 'base', PEPE)?.createdAt === 3 && poolOf([pair({ pairCreatedAt: undefined })], 'base', PEPE)?.createdAt === 0, 'its age is the oldest pool’s, or not known')
ok(poolOf([pair({ liquidity: undefined })], 'base', PEPE)?.liquidity === null && poolOf([pair({ liquidity: { usd: 0 } })], 'base', PEPE)?.liquidity === 0, 'an empty pool isn’t the same as one the list left out')
ok(poolOf([pair()], 'ethereum', PEPE) === null, 'another chain’s pool isn’t this coin’s')
ok(poolOf([pair({ info: { websites: [{ url: 'javascript:alert(1)' }, { url: 'https://a.example' }] } })], 'base', PEPE)?.links.length === 1, 'only https links are kept')
ok(short('a\u202eb\u0000c' + 'x'.repeat(99), 10) === 'a b c' + 'x'.repeat(4) + '…', 'names lose hidden characters and are cut', short('a\u202eb\u0000c' + 'x'.repeat(99), 10))
const me = { address: '0xme', symbol: '$pepe', name: 'Pepe', marketCap: 10_000, liquidity: 5_000, createdAt: 100 }, big = pair({ marketCap: 2e9, liquidity: { usd: 2e7 } })
ok(copyOf([big], me)?.sameName === true, 'a much bigger coin with its name is found')
ok(!copyOf([{ ...big, liquidity: { usd: 10 } }], me) && !copyOf([{ ...big, txns: { h24: { buys: 3, sells: 0 } } }], me) && !copyOf([{ ...big, pairCreatedAt: 200 }], me) && !copyOf([big], { ...me, address: PEPE.toUpperCase().replace('0X', '0x') }), 'but not one with a fake size, no trading, a later birth, or itself')
ok(matches([pair(), pair({ liquidity: { usd: 2000 } }), pair({ chainId: 'dogechain' }), pair({ chainId: 'bsc' })]).length === 2, 'one row a coin and chain, only chains we check')

// ── Solana ───────────────────────────────────────────────────────────
console.log('reading Solana')
const key = (n: number) => base58(ed25519.getPublicKey(new Uint8Array(32).fill(n))), TOKEN = 'TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA'
ok(base58(unbase58(SENSE)) === SENSE && base58(unbase58('11111111111111111111111111111111')) === '11111111111111111111111111111111', 'addresses go both ways')
ok(pumpCurve('5YxYkQhDy9dAb4tk3MUngR8unHpXWJneRMfXFGuACTEX') === 'AFp4oFW1upet1ZtCR29bX7jdhZdnsZBvcnuNESSf6J3v', 'pump.fun’s curve is found from the coin (a real one)')
ok(isPerson(key(1)) && !isPerson(pumpCurve(SENSE)) && !isPerson('nonsense'), 'a wallet and a program’s address are told apart')
const MINT = key(99), POOL = pda([new Uint8Array([1])], TOKEN), CREATOR = key(1), SUPPLY = 1e15
/** A transaction where owners end up with what's given. */
const tx = (slot: number, payer: string, change: [string, number, number][], lamports: [string, number, number][] = []): Tx => {
  const keys = [...new Set([payer, ...lamports.map(l => l[0])])], bal = (i: 1 | 2) => change.filter(c => c[i]).map((c, n) => ({ accountIndex: n, mint: MINT, owner: c[0], uiTokenAmount: { amount: String(c[i]) } }))
  return { slot, blockTime: 1000 + slot, meta: { err: null, preBalances: keys.map(k => lamports.find(l => l[0] === k)?.[1] ?? 0), postBalances: keys.map(k => lamports.find(l => l[0] === k)?.[2] ?? 0), preTokenBalances: bal(1), postTokenBalances: bal(2) }, transaction: { message: { accountKeys: keys } } }
}
ok(dealsOf([tx(5, key(2), [[POOL, 100, 60], [key(2), 0, 40]])], MINT)[0]?.amount === 40 && dealsOf([tx(5, key(2), [[POOL, 60, 100], [key(2), 40, 0]])], MINT)[0]?.amount === -40, 'a buy and a sale are told apart')
ok(dealsOf([tx(5, key(2), [[key(2), 40, 0], [key(3), 0, 40]])], MINT).length === 0, 'a gift between two people isn’t a trade')
/** A chain in memory: 1 creates and takes 30%; 2 and 3 buy in the same block, paid for by 7; 4 buys later, paid for by an exchange. */
function chain({ busy = true, missing = '', short = false } = {}) {
  const txs: Record<string, Tx> = {
    born: tx(10, CREATOR, [[POOL, 0, 0.7 * SUPPLY], [CREATOR, 0, 0.3 * SUPPLY]]),
    snipe2: tx(10, key(2), [[POOL, 0.7 * SUPPLY, 0.6 * SUPPLY], [key(2), 0, 0.1 * SUPPLY]]), snipe3: tx(10, key(3), [[POOL, 0.6 * SUPPLY, 0.52 * SUPPLY], [key(3), 0, 0.08 * SUPPLY]]),
    later4: tx(12, key(4), [[POOL, 0.52 * SUPPLY, 0.5 * SUPPLY], [key(4), 0, 0.02 * SUPPLY]]), later5: tx(13, key(5), [[POOL, 0.5 * SUPPLY, 0.49 * SUPPLY], [key(5), 0, 0.01 * SUPPLY]]),
    pay2: tx(1, key(7), [], [[key(2), 0, 9]]), pay3: tx(2, key(7), [], [[key(3), 0, 9]]), pay4: tx(3, key(8), [], [[key(4), 0, 9]]), pay5: tx(3, key(8), [], [[key(5), 0, 9]]),
  }
  const history: Record<string, string[]> = { [POOL]: short ? ['later5', 'later4'] : ['later5', 'later4', 'snipe3', 'snipe2', 'born'], [key(2)]: ['snipe2', 'pay2'], [key(3)]: ['snipe3', 'pay3'], [key(4)]: ['later4', 'pay4'], [key(5)]: ['later5', 'pay5'], [key(7)]: ['pay3', 'pay2'] }
  const ask = (async (method: string, params: any[]) => {
    if (method === 'getSignaturesForAddress') return params[0] === key(8) && busy ? Array.from({ length: 1000 }, (_, i) => ({ signature: 'x' + i, slot: 1, err: null, blockTime: 1000 - i })) : (history[params[0]] ?? []).map(s => ({ signature: s, slot: txs[s].slot, err: null, blockTime: txs[s].blockTime }))
    if (method === 'getTransaction') { if (params[0] === missing) throw new Error('gone'); return txs[params[0]] }
    if (method === 'getMultipleAccounts') return { value: params[0].map((_: string, i: number) => { const b = new Uint8Array(165); new DataView(b.buffer).setBigUint64(64, BigInt(i === 0 ? 0 : 0.05 * SUPPLY), true); return { data: [Buffer.from(b).toString('base64'), 'base64'] } }) }
    throw new Error(method)
  }) as Ask
  return launch(ask, { mint: MINT, start: POOL, supply: SUPPLY, program: TOKEN, graduatedAt: 1_100_000 })
}
{
  const l = await chain(), near = (a: number | null | undefined, b: number) => Math.abs((a ?? -1) - b) < 1e-6
  ok(!!l && l.first === 2 && near(l.firstShare, 18), 'the two wallets in the launch block are found, with their 18%', l)
  ok(near(l!.creatorShare, 30) && near(l!.creatorNow, 0), 'and what the creator took in the launch itself, and holds now', l)
  ok(l!.linked === 4 && near(l!.linkedShare, 15), 'both snipers were paid by one wallet: linked, with it and the creator', l)
  ok(l!.buyers === 4 && l!.seconds === 90, 'who bought to graduation, and how long it took', l)
  ok((await chain({ busy: false }))!.linked === 7, 'a payer that isn’t an exchange links its wallets too')
  ok((await chain({ missing: 'born' })) === null && (await chain({ missing: 'snipe2' })) === null, 'part of the launch block missing: no answer, not a kinder one')
  ok((await chain({ short: true })) === null, 'a node that forgot the oldest trades doesn’t make a later one the launch')
}
ok(!opens(tx(9, key(2), [[POOL, 5, 6]]), MINT) && opens(tx(9, key(2), [[POOL, 0, 6]]), MINT), 'only the transaction that first fills the pool counts as the launch')
ok((await launch((async () => Array.from({ length: 1000 }, (_, i) => ({ signature: 's' + i, slot: i, err: null, blockTime: 1 }))) as Ask, { mint: MINT, start: POOL, supply: 1, program: TOKEN, graduatedAt: null })) === null, 'a history too long to read back: no answer')
{
  const P = pumpCurve(SENSE)
  ok(bornAt(SENSE, null, null).start === P && bornAt(SENSE, null, null).launchpad === 'pump.fun', 'when Jupiter doesn’t answer, a pump.fun coin is still known by its address')
  ok(bornAt(MINT, null, { launchpad: 'pump.fun', graduatedAt: 5 }).start === pumpCurve(MINT) && bornAt(MINT, null, { launchpad: 'pump.fun', graduatedAt: 5 }).graduatedAt === 5, 'or from our own record of launchpads')
  ok(bornAt(MINT, null, null).start === MINT && !bornAt(MINT, null, null).launchpad && bornAt(MINT, { launchpad: 'bags', firstPool: { id: 'first' } }, null).start === 'first', 'any other coin’s history starts at its first pool, or at the coin')
  let tries = 0; const flaky = () => (++tries < 3 ? Promise.reject(new Error('429')) : Promise.resolve('yes'))
  ok((await again(flaky, [1, 1])) === 'yes' && tries === 3, 'a service that turns us away is asked again')
  tries = -9; ok((await again(flaky, [1, 1]).catch(e => e.message)) === '429' && tries === -6, 'but not for ever')
}
const w = spread([{ owner: 'a', amount: 100, at: 60_000 }, { owner: 'a', amount: -100, at: 120_000 }, { owner: 'b', amount: 100, at: 180_000 }, { owner: 'c', amount: -100, at: 240_000 }])
ok(w.wash === 50 && w.top3 === 100 && w.buyers === 2 && w.sellers === 2 && w.minutes === 3, 'wallets on both sides of the trading are counted', w)
ok(dealsFrom({ data: [{ attributes: { to_token_address: MINT, from_token_address: 'sol', to_token_amount: '5', from_token_amount: '1', tx_from_address: 'a', block_timestamp: '2026-12-26T10:00:00Z' } }, { attributes: { to_token_address: 'sol', from_token_address: MINT, from_token_amount: '3', tx_from_address: 'b', block_timestamp: '2026-12-26T09:00:00Z' } }, { attributes: { to_token_address: 'x', from_token_address: 'y', tx_from_address: 'c' } }] }, MINT).map(d => d.amount).join() === '-3,5' && !dealsFrom(null, MINT).length, 'GeckoTerminal’s list reads the same, oldest first')
ok(blockedByCoin({ InstructionError: [2, { Custom: 17 }] }, []) && blockedByCoin({}, ['Program log: Error: Account is frozen']) && !blockedByCoin({ InstructionError: [2, { Custom: 6001 }] }, ['Program log: slippage']), 'a frozen account is the coin’s doing, a moved price isn’t')

// ── Ethereum-type chains ─────────────────────────────────────────────
console.log('reading Ethereum-type chains')
const [A, B, C, P, R] = [1, 2, 3, 4, 5].map(n => '0x' + String(n).repeat(40)), Z = '0x' + '0'.repeat(40)
const mv = (from: string, to: string, amount: number, t = 't' + Math.random(), block = 1): Move => ({ from, to, amount: BigInt(amount), tx: t, block })
{
  const d = dealsIn([mv(P, R, 100, 'x'), mv(R, A, 97, 'x'), mv(R, C, 3, 'x')], P, () => 0)
  ok(d.length === 1 && d[0].owner === A && d[0].amount === 97, 'a buy through a router is its buyer’s', d)
  ok(dealsIn([mv(A, P, 50)], P, () => 0)[0].amount === -50 && !dealsIn([mv(A, B, 50)], P, () => 0).length, 'a sale is one, a gift isn’t')
  ok(poolAddress('base', P, [mv(A, B, 1)], 'v2') === P && poolAddress('base', '0x' + 'f'.repeat(64), [], 'v4') === '0x498581ff718922c3f8e6a244956af099b2652b2b', 'the pool is its pair, or where v4 keeps every pool’s coins')
  const curve = [...Array(4)].flatMap((_, i) => { const x = '0x' + String(i + 6).repeat(40); return [mv(R, x, 5), mv(x, R, 4)] })
  ok(poolAddress('robinhood', '0x' + 'f'.repeat(64), curve) === R, 'or, for a launchpad’s curve, the address trades go through')
  const open = [mv(Z, P, 1000, 'open', 5), mv(P, A, 300, 'open', 5), mv(P, B, 60, 'b', 5), mv(P, C, 10, 'c', 6)]
  const f = firstBlock(open, P, 1000n, A)!
  ok(f.first === 1 && f.firstShare === 6 && f.creatorShare === 30, 'the first block: 6% to another wallet, 30% to the creator inside the launch', f)
  ok(balancesOf(open, 1000n)?.get(P) === 630n && balancesOf(open.slice(1), 1000n) === null && balancesOf([...open, mv(Z, A, 500)], 1000n) === null, 'holders are only counted when the transfers add up to every coin')
}
const zero = '0x', holdersOnly = '0x' + (1000n).toString(16).padStart(64, '0')
const node = (sim: { calls: any[] }) => (async (m: string, p: any[]) => m === 'eth_getCode' ? (p[0] === C ? '0x6001' : zero) : m === 'eth_simulateV1' ? [sim] : m === 'eth_call' && p[0].data.startsWith('0x70a08231') ? '0x' + (1_000_000n).toString(16).padStart(64, '0') : holdersOnly) as Ask
const went = (n: number) => ({ calls: [{ status: '0x1' }, { status: '0x1', logs: [{ address: B, topics: ['0xddf252ad1be2c89b69c2b068fc378daa952ba7f163c4a11628f55a4df523b3ef', '0x' + A.slice(2).padStart(64, '0'), '0x' + P.slice(2).padStart(64, '0')], data: '0x' + n.toString(16).padStart(64, '0'), blockNumber: '0x1', transactionHash: '0x' }] }] })
const sale = (sim: { calls: any[] }, who = [A]) => trySales(node(sim), 'robinhood', B, P, 'v3', who)
ok(JSON.stringify(await sale(went(500_000))) === '{"tried":1,"worked":1,"lost":0}', 'a holder who can sell')
ok((await sale(went(400_000)))?.lost === 20, 'a sale that loses 20% on the way')
ok(JSON.stringify(await sale({ calls: [{ status: '0x1' }, { status: '0x0', error: { message: 'execution reverted' } }] })) === '{"tried":1,"worked":0,"lost":null}', 'a holder who can’t')
ok((await sale({ calls: [{ status: '0x1' }, { ...went(500_000).calls[1], status: '0x0' }] }))?.worked === 0, 'a refused sale isn’t a sale, whatever its log says')
ok((await sale({ calls: [{ status: '0x1' }, { status: '0x0', error: { message: 'execution reverted: UniswapV2Library: INSUFFICIENT_LIQUIDITY' } }] }))?.tried === 0, 'an empty pool isn’t the coin’s refusal')
ok((await sale(went(500_000), [C]))?.tried === 0, 'a contract isn’t a holder to test with')
ok(handsOf('0x60', { address: A, contract: false }, true, null).code === 'person' && handsOf('0x60', { address: Z, contract: false }, false, { is_open_source: '1', is_mintable: '1' }).more === 'nobody' && handsOf('0x60', { address: Z, contract: false }, false, { is_open_source: '1', is_mintable: '1', hidden_owner: '1' }).more === 'person', 'a given-up key opens nothing, unless a hidden owner has it')
ok(lpOf({ lp_holders: [{ address: '0x' + '0'.repeat(36) + 'dead', percent: '0.9', is_contract: 0, is_locked: 1 }, { address: A, percent: '0.1', is_contract: 0, is_locked: 0 }] }, 'v2')?.how === 'burned' && lpOf({ lp_holders: [{ address: A, percent: '1', is_contract: 1, is_locked: 0 }] }, 'v3') === null, 'burned pool money is locked for good; a contract we don’t know isn’t called either')
ok(holdersOf({ holders: [{ address: P, percent: '0.5', is_contract: 1, is_locked: 0 }, { address: A, percent: '0.1', is_contract: 0, is_locked: 0 }, { address: B, percent: '0.2', is_contract: 0, is_locked: 1 }] }, P)?.top1 === 10, 'the pool and locked coins aren’t holders')
ok(opinions(null, null) === null && opinions({}, { honeypotResult: { isHoneypot: false } })!.length === 0, 'no opinion isn’t a good one')
ok(movesOf([{ address: B.toUpperCase().replace('0X', '0x'), topics: ['0xddf252ad1be2c89b69c2b068fc378daa952ba7f163c4a11628f55a4df523b3ef', 'a'], data: '0x', blockNumber: '0x1', transactionHash: '0x' }], B).length === 0, 'other events aren’t transfers')

type Saved = { chain: EvmChain; token: string; pool: Pool; answers: Record<string, any> }
const saved = JSON.parse(readFileSync('scripts/fixtures/check-evm.json', 'utf8')) as Record<'trap' | 'small', Saved>
const replay = async (s: Saved) => {
  const get = async (k: string) => { if (!(k in s.answers)) throw new Error('not recorded: ' + k.slice(0, 120)); const a = s.answers[k]; if (a?.failed) throw new Error(a.failed); return a }
  const r = (await readEvm(((m: string, p: unknown[]) => get(JSON.stringify([m, p]))) as Ask, get, s.chain, s.token, s.pool, () => {}, () => get('trades')))!
  const { version: _, ...market } = s.pool
  return { facts: { chain: s.chain, address: s.token, ...market, at: NOW, copy: null, ...r } as Facts, judged: judge({ chain: s.chain, address: s.token, ...market, at: NOW, copy: null, ...r } as Facts) }
}
const trap = await replay(saved.trap), small = await replay(saved.small)
ok(trap.judged.verdict === 'fails' && trap.facts.sale!.worked === 0 && trap.facts.sale!.tried === 5, 'a real trap: none of 5 holders could sell', trap.facts.sale)
ok(trap.judged.checks.some(c => /more coins than exist/.test(c.text)), 'and its faked numbers are called that')
ok(small.facts.sale!.worked === 5 && small.judged.verdict !== 'fails' && small.facts.holders!.count > 5 && Math.abs(small.facts.launch!.creatorShare - small.facts.holders!.creator!) < 0.1, 'a real small coin: holders can sell, and its creator’s 3.5% came from the launch', [small.facts.launch, small.facts.holders])

// ── The nodes ────────────────────────────────────────────────────────
console.log('asking the nodes')
const net = globalThis.fetch, web = (f: (url: string) => [number, unknown]) => { const seen: string[] = []; globalThis.fetch = (async (u: string) => { seen.push(u); const [s, b] = f(u); return new Response(JSON.stringify(b), { status: s }) }) as never; return seen }
const say = async (p: Promise<unknown>) => p.then(r => JSON.stringify(r), e => 'no: ' + e.message)
{
  let seen = web(u => (u.includes('one') ? [429, { error: { message: 'Too many requests' } }] : [200, { result: 7 }]))
  ok((await say(asker(['https://one.test/?api-key=SECRET', 'https://two.test'], Date.now() + 5_000)('m', []))) === '7' && seen.length === 2, 'a busy node is passed over')
  seen = web(() => [200, { error: { code: 3, message: 'execution reverted' } }])
  ok(/reverted/.test(await say(asker(['https://one.test', 'https://two.test'], Date.now() + 5_000)('m', []))) && seen.length === 1, 'a real no is believed the first time')
  web(u => (u.includes('one') ? [200, { result: null }] : [200, { result: { slot: 1 } }]))
  ok((await say(asker(['https://one.test', 'https://two.test'], Date.now() + 5_000)('getTransaction', []))) === '{"slot":1}', 'a node that lacks a transaction isn’t the last word')
  web(() => [403, { error: { message: 'Request blocked' } }])
  const no = await say(asker(['https://one.test/?api-key=SECRET'], Date.now() + 5_000)('m', []))
  ok(/^no: m: one\.test/.test(no) && !/SECRET/.test(no), 'our key never shows in a failure', no)
  globalThis.fetch = (async () => { throw new TypeError('bad https://one.test/?api-key=SECRET') }) as never
  ok(!/SECRET/.test(await say(asker(['https://one.test/?api-key=SECRET'], Date.now() + 900)('m', []))), 'nor when the connection breaks')
  globalThis.fetch = net
}

// ── The backend, in memory ───────────────────────────────────────────
console.log('running checks and keeping the record')
type Row = Record<string, any>
class Db {
  rows = new Map<string, Row>(); n = 0
  all(t: string) { return [...this.rows.values()].filter(r => r._id.startsWith(t + ':')) }
  async get(id: string) { const r = this.rows.get(id); return r ? structuredClone(r) : null }
  async insert(t: string, d: Row) { const _id = `${t}:${++this.n}`; this.rows.set(_id, { ...structuredClone(d), _id }); return _id }
  async patch(id: string, c: Row) { const r = this.rows.get(id)!; for (const [k, v] of Object.entries(c)) if (v === undefined) delete r[k]; else r[k] = structuredClone(v) }
  query(t: string) {
    const tests: ((r: Row) => boolean)[] = [], on = (f: (a: any, b: any) => boolean) => (k: string, v: unknown) => { tests.push(r => f(r[k], v)); return q }
    const q: any = { eq: on((a, b) => a === b), gt: on((a, b) => a > b), lte: on((a, b) => a <= b) }
    const list = () => this.all(t).filter(r => tests.every(f => f(r))).map(r => structuredClone(r))
    const out: any = { withIndex: (_: string, f?: (x: any) => unknown) => { f?.(q); return out }, order: () => out, take: async (n: number) => list().slice(0, n), collect: async () => list(), first: async () => list()[0] ?? null, unique: async () => { const l = list(); if (l.length > 1) throw new Error('not unique'); return l[0] ?? null } }
    return out
  }
}
const db = new Db(), jobs: string[] = [], real = Date.now
let clock = NOW
Date.now = () => clock
const ctx: any = { db, scheduler: { runAfter: async (_: number, f: any, a: any) => { jobs.push(a.address) } } }
const run = (f: any, a: Row = {}) => f._handler(ctx, a)
const T = (n: number) => '0x' + n.toString(16).padStart(40, '0')
ok((await run(check.start, { chain: 'base', address: T(1).toUpperCase().replace('0X', '0x') })) === 'ok' && jobs.length === 1 && jobs[0] === T(1), 'a check starts')
ok((await run(check.start, { chain: 'base', address: T(1) })) === 'ok' && jobs.length === 1, 'asked for twice, it runs once')
ok((await run(check.start, { chain: 'base', address: 'hello' })) === 'bad', 'nonsense is refused')
const save = (n: number, f: Partial<Facts>, auto = false) => run(check.save, { chain: 'base', address: T(n), at: db.all('checks').find(c => c.address === T(n))!.at, facts: JSON.stringify(good({ address: T(n), ...f })), auto })
await save(1, { price: 2 })
ok((await run(check.report, { chain: 'base', address: T(1) })).facts.price === 2 && db.all('checkRecords').length === 1, 'its report is kept, and put on the record')
ok((await run(check.start, { chain: 'base', address: T(1) })) === 'ok' && jobs.length === 1, 'a fresh report is shown again, not made again')
clock += 200_000
await run(check.start, { chain: 'base', address: T(1) }); ok(jobs.length === 2 && (await run(check.report, { chain: 'base', address: T(1) })).facts.price === 2, 'an old one is made again, and stays readable meanwhile')
await save(1, { price: 0.1, sale: { tried: 5, worked: 0, lost: null } })
ok(db.all('checkRecords').length === 1 && db.all('checkRecords')[0].verdict === 'meets' && db.all('checks')[0].verdict === 'fails', 'the record keeps the first verdict, whatever we say later')
const stale = db.all('checks')[0].at; await run(check.save, { chain: 'base', address: T(1), at: stale - 1, facts: JSON.stringify(good({ price: 9 })), auto: false })
ok((await run(check.report, { chain: 'base', address: T(1) })).facts.price === 0.1, 'a check that was overtaken can’t overwrite')
clock += 60_000; for (let i = 100; i < 125; i++) await run(check.start, { chain: 'base', address: T(i) })
ok((await run(check.start, { chain: 'base', address: T(200) })) === 'busy' && jobs.length === 2 + 20, 'past 20 a minute, people are asked to wait')
await run(check.step, { chain: 'base', address: T(100), at: db.all('checks').find(c => c.address === T(100))!.at, step: 'failed' })
ok((await run(check.report, { chain: 'base', address: T(100) })).state === 'failed', 'a failed check says so')

// What became of them. Three coins, priced at 2 at the start.
const start = db.all('checkRecords')[0].at, HOUR = 3_600_000
clock += 61_000; for (const n of [2, 3]) { await run(check.start, { chain: 'base', address: T(n) }); await save(n, { price: 2 }) }
const follow = async (prices: Record<string, { price?: number; pool?: number } | null> | null) => {
  web(() => (prices === null ? [500, {}] : [200, Object.entries(prices).flatMap(([a, p]) => (p ? [pair({ baseToken: { address: a, name: 'x', symbol: 'x' }, priceUsd: String(p.price), liquidity: { usd: p.pool ?? 5000 } })] : []))]))
  await (check.follow as any)._handler({ runQuery: async () => run(check.due), runMutation: async (_: unknown, a: Row) => run(check.keep, a) }, {}); globalThis.fetch = net
}
const rec = (n: number) => db.all('checkRecords').find(r => r.address === T(n))!
await follow({ [T(1)]: { price: 9 } }); ok(!rec(1).after.length, 'nothing is read before its hour')
clock = start + HOUR + 600_000; await follow(null); ok(!rec(1).after.length && rec(1).next === start + HOUR, 'no answer from the price list isn’t news about a coin: asked again')
await follow({ [T(1)]: { price: 3 }, [T(2)]: { price: 1 }, [T(3)]: null })
ok(rec(1).after[0].percent === 50 && rec(2).after[0].percent === -50 && rec(3).after[0].percent === -100, 'an hour later: up, down, and gone', [rec(1).after, rec(3).after])
clock = start + 6 * HOUR + 600_000; await follow({ [T(1)]: { price: 3 }, [T(2)]: { price: 1.9, pool: 5 }, [T(3)]: null })
ok(rec(2).after[1].percent === -100, 'a price nobody can sell at, in an emptied pool, counts as gone')
ok(!(await run(check.record)).some((r: any) => r.measured), 'no result before a full day')
clock = start + 24 * HOUR + 600_000; await follow({ [T(1)]: { price: 2.5 }, [T(2)]: { price: 0.3 }, [T(3)]: null })
const total = (await run(check.record)).find((r: any) => r.verdict === 'meets')
ok(total.coins === 3 && total.measured === 3 && total.crashed === 2 && total.up === 1 && CRASH === -80, 'after a day: 1 of 3 up, 2 crashed', total)
clock += HOUR; const before = JSON.stringify(rec(1)); await follow({ [T(1)]: { price: 99 } }); ok(JSON.stringify(rec(1)) === before, 'then the coin’s record is closed')
await run(check.start, { chain: 'base', address: T(4) }); await save(4, { price: 1 }); clock += 20 * HOUR; await follow({ [T(4)]: { price: 1 } })
ok(Number.isNaN(rec(4).after[0].percent) || rec(4).after[0].percent === null, 'an hour read 19 hours late is thrown away')
const helius = []; for (let i = 0; i < 151; i++) helius.push(await run(check.helius)); ok(helius.filter(Boolean).length === 150, 'our own Solana key is used for at most 150 checks a day')
Date.now = real
console.log(fails ? `\n${fails} FAILED` : '\nall good')
process.exit(fails ? 1 : 0)
