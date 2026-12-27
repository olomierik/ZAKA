// The packed coin lists (convex/lib/packed.ts): nothing a page shows may change, and they must be much smaller.
//   bun scripts/test-soldex-packed.ts [a saved list, as JSON lines]
import { packRows, rowsOf, unpackRows } from '../convex/lib/packed'
import type { Row } from '../convex/lib/market'
import { readFileSync } from 'node:fs'

let fails = 0
const check = (ok: boolean, msg: string, more?: unknown) => { if (!ok) fails++; console.log(ok ? '  ✓' : '  ✗', msg, ok ? '' : JSON.stringify(more)?.slice(0, 400) ?? '') }
const w = (n: number) => ({ m5: n, h1: n * 2.123456789, h6: -n, h24: 0 })
const base: Row = { mint: 'M1', pair: 'P1', dex: 'pumpswap', name: 'A "quoted" 名前 🐶', symbol: 'DOG', quote: 'SOL', icon: 'https://cdn.dexscreener.com/cms/images/abc?width=64', price: 0.00000123456789, change: w(1.5), volume: w(1234.56), buys: w(3), sells: w(4), liquidity: 56789.123, marketCap: 1234567.89, createdAt: 1798316244822, boosts: 0 }
const rows: any[] = [base, { ...base, mint: 'M2', icon: undefined, launchpad: 'pump.fun' }, { ...base, mint: 'M3', icon: 'https://x.test/a.png', launchpad: '' }, { ...base, mint: 'M4', icon: 'data:image/png;base64,1', launchpad: 'Bonk', stage: 'final', progress: 91.25 }, { ...base, mint: 'M5', icon: 'ipfs://1', launchpad: 'Bonk', stage: 'graduated', graduatedAt: 1798316244821, holders: 0 }]
const near = (a: any, b: any): boolean => typeof a === 'number' && typeof b === 'number' ? a === b || Math.abs(a - b) <= Math.abs(a) * 5e-6 : a && b && typeof a === 'object' ? [...new Set([...Object.keys(a), ...Object.keys(b)])].every(k => near(a[k], b[k])) : a === b
const back = unpackRows(packRows(rows))
rows.forEach((r, i) => check(near(r, back[i]), `coin ${i + 1} comes back the same`, [r, back[i]]))
check(back[0].createdAt === base.createdAt && !('icon' in back[1]) && !('launchpad' in back[0]) && (back[2] as any).launchpad === '', 'times exact, and what was missing stays missing')
check(rowsOf({ rows }).length === 5 && rowsOf({ packed: packRows(rows), rows: [] }).length === 5 && rowsOf(null).length === 0 && unpackRows(packRows([])).length === 0, 'old lists, new lists and none')
if (process.argv[2]) {
  const doc = JSON.parse(readFileSync(process.argv[2], 'utf8').trim().split('\n')[0]), packed = packRows(doc.rows), got = unpackRows(packed), was = JSON.stringify(doc.rows).length
  check(got.length === doc.rows.length && doc.rows.every((r: any, i: number) => near(r, got[i])), `${got.length} real coins come back the same`, doc.rows.find((r: any, i: number) => !near(r, got[i])))
  console.log(`    ${was} bytes before, ${packed.length} now (${Math.round(packed.length / was * 100)}%)`)
}
console.log(fails ? `\n${fails} failed` : '\nAll passed'); process.exit(fails ? 1 : 0)
