// Builds the strategy lab's price history, public/history/<coin>.bin and index.json (page 05 of the plan: 2+ years).
//   older hours   Binance's public archive of USDT perpetuals (monthly files on data.binance.vision's S3 bucket)
//   newest hours  Hyperliquid, where the paper account trades: as far back as it serves (5,000 hours)
// Volumes are Binance's scaled to Hyperliquid's, by the median ratio over the hours both have. Funding is per hour.
// Run: bun scripts/build-lab-history.ts [--from 2024-07]. Reads public data only; needs `unzip` on the machine.
import { execFileSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fetchRaw, hlPost, HOUR, MAX_BARS, pack, UNIVERSE, type Bar, type HistoryIndex } from '../src/core/lab/data'

const BUCKET = 'https://s3-ap-northeast-1.amazonaws.com/data.binance.vision/data/futures/um/monthly'
const from = process.argv.includes('--from') ? process.argv[process.argv.indexOf('--from') + 1] : '2024-07'
const OUT = new URL('../public/history/', import.meta.url).pathname
const tmp = mkdtempSync(join(tmpdir(), 'lab-history-'))

const months: string[] = []
for (let d = new Date(`${from}-01T00:00:00Z`); d.getTime() < Date.now(); d.setUTCMonth(d.getUTCMonth() + 1)) months.push(d.toISOString().slice(0, 7))

async function csv(path: string): Promise<number[][]> {
  const r = await fetch(`${BUCKET}/${path}`)
  if (r.status === 404) return [] // before the market was listed, or a month not published yet
  if (!r.ok) throw new Error(`${path}: ${r.status}`)
  const file = join(tmp, 'x.zip')
  writeFileSync(file, new Uint8Array(await r.arrayBuffer()))
  const text = execFileSync('unzip', ['-p', file], { encoding: 'utf8', maxBuffer: 2 ** 28 })
  return text.split('\n').filter(l => /^\d/.test(l)).map(l => l.split(',').map(Number))
}

const median = (xs: number[]) => { const a = [...xs].sort((x, y) => x - y); return a[a.length >> 1] }
mkdirSync(OUT, { recursive: true })
const idx: HistoryIndex = { built: new Date().toISOString(), source: 'Binance public archive (older hours), Hyperliquid (newest hours)', coins: {} }
const now = Date.now()

for (const coin of UNIVERSE) {
  const bars = new Map<number, Bar>(), rate = new Map<number, number>()
  for (const m of months) {
    for (const [t, o, h, l, c, v] of await csv(`klines/${coin}USDT/1h/${coin}USDT-1h-${m}.zip`)) bars.set(t, { t, o, h, l, c, v })
    for (const [t, every, r] of await csv(`fundingRate/${coin}USDT/${coin}USDT-fundingRate-${m}.zip`)) {
      // Settled at t for the `every` hours before it: spread over them, keyed by the hour it ends.
      const end = Math.round(t / HOUR) * HOUR
      for (let k = 0; k < every; k++) rate.set(end - k * HOUR, r / every)
    }
  }
  const hl = await fetchRaw(hlPost(), coin, now - (MAX_BARS - 10) * HOUR, now, 1500)
  const both = hl.bars.filter(b => b.v > 0 && (bars.get(b.t)?.v ?? 0) > 0)
  const gap = median(both.map(b => Math.abs(b.c / bars.get(b.t)!.c - 1)))
  if (both.length < 1000 || gap > 0.003) throw new Error(`${coin}: the two sources don't agree (${both.length} shared hours, median gap ${(gap * 100).toFixed(2)}%)`)
  const scale = median(both.map(b => b.v / bars.get(b.t)!.v))
  for (const b of bars.values()) b.v *= scale
  for (const b of hl.bars) bars.set(b.t, b)
  for (const f of hl.funding) rate.set(Math.floor(f.t / HOUR) * HOUR, f.rate)

  const start = Math.min(...bars.keys()), end = Math.max(...bars.keys()), rows: Bar[] = [], funding: number[] = []
  let filled = 0
  for (let t = start, last = bars.get(start)!; t <= end; t += HOUR) {
    const b = bars.get(t) ?? (filled++, { t, o: last.c, h: last.c, l: last.c, c: last.c, v: 0 })
    rows.push(b); last = b
    funding.push(rate.get(t + HOUR) ?? NaN)
  }
  writeFileSync(OUT + `${coin}.bin`, new Uint8Array(pack(rows, funding).buffer as ArrayBuffer))
  idx.coins[coin] = { start, hours: rows.length }
  console.log(coin, new Date(start).toISOString().slice(0, 10), '→', new Date(end).toISOString().slice(0, 13), `${rows.length} hours, ${filled} filled, ${funding.filter(x => !Number.isFinite(x)).length} without funding, prices ${(gap * 100).toFixed(3)}% apart, volume × ${scale.toFixed(3)}`)
}
writeFileSync(OUT + 'index.json', JSON.stringify(idx, null, 1))
rmSync(tmp, { recursive: true })
