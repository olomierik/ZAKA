// The market research: every idea in the lab on 2.5 years of real hourly prices, in the order the server would try them,
// with the plan's own rules. `bun scripts/research-lab.ts [--all]` (--all also runs the retuned copies, for the record).
import { readFileSync } from 'node:fs'
import { makeSeries, unpack, UNIVERSE, type HistoryIndex, type Series } from '../src/core/lab/data'
import { allCandidates, evaluate, keyOf, pick, STAGES, untried, type Candidate, type Verdict } from '../src/core/lab/pipeline'

const dir = new URL('../public/history/', import.meta.url).pathname
const idx = JSON.parse(readFileSync(dir + 'index.json', 'utf8')) as HistoryIndex
const data: Series[] = []
for (const coin of UNIVERSE) { const at = idx.coins[coin], h = unpack(new Uint8Array(readFileSync(`${dir}${coin}.bin`)).buffer, at.start, at.hours); data.push(makeSeries(coin, h.bars, h.funding)) }

const t0 = performance.now(), known: Candidate[] = [], vs: Verdict[] = []
let opened = 0
const judge = (c: Candidate) => { const v = evaluate(c, data, opened); if (v.final) opened++; vs.push(v) }
if (process.argv.includes('--all')) allCandidates().forEach(judge)
else for (;;) { const c = pick(untried(known), known, known.length + 1); if (!c) break; known.push(c); judge(c) }

const day = (t: number) => new Date(t).toISOString().slice(0, 10)
console.log(`${vs.length} ideas in ${((performance.now() - t0) / 1000).toFixed(1)}s on ${data[0].bars.length} hours, ${day(data[0].bars[0].t)} to ${day(data[0].bars[data[0].bars.length - 1].t)}`)
const tally = (list: Verdict[]) => STAGES.map(s => list.filter(v => v.stage === s).length)
console.log('stopped at'.padEnd(18), STAGES.join(' / ')); console.log('all'.padEnd(18), tally(vs).join(' / '))
for (const f of new Set(vs.map(v => v.candidate.family))) console.log(f.padEnd(18), tally(vs.filter(v => v.candidate.family === f)).join(' / '))
for (const v of vs.filter(v => STAGES.indexOf(v.stage) >= 2).sort((a, b) => STAGES.indexOf(b.stage) - STAGES.indexOf(a.stage))) {
  console.log(`\n${v.stage.toUpperCase()} ${keyOf(v.candidate)} score ${v.lead!.total}/${v.red!.total} napkin ${v.napkin!.right}/20\n  ${v.why}`)
  if (v.inSample) console.log(`  75%: n ${v.inSample.n} total ${v.inSample.total.toFixed(1)}% pf ${v.inSample.pf.toFixed(2)} dd ${v.inSample.dd.toFixed(1)}% periods ${v.inSample.periods.map(x => x.toFixed(1)).join(', ')}`)
  if (v.final) console.log(`  25%: n ${v.final.n} total ${v.final.total.toFixed(1)}% pf ${v.final.pf.toFixed(2)} dd ${v.final.dd.toFixed(1)}% delayed ${v.final.delayed.toFixed(1)}% without best 3 ${v.final.withoutBest3.toFixed(1)}% luck ${(v.final.luck * 100).toFixed(1)}%`)
}
