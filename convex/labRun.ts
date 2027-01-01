'use node'
// The strategy lab's heavy work, in Node because 2.5 years of hours for 8 markets don't fit Convex's small runtime:
//   scan  every 2 hours (page 03): what just happened or is about to, scored by the lead and the red team (page 02)
//   test  half an hour later, and Sunday 04:00 for Sunday's ideas: napkin, fake twins, gates, hidden 25% (pages 02, 04, 05)
// Both read public prices only. Neither can trade, and both stand still while the STOP flag is up.
import { v } from 'convex/values'
import { fetchLong, fetchSeries, hlPost, HOUR, UNIVERSE, type HistoryIndex, type Series } from '../src/core/lab/data'
import { enoughHistory, evaluate, eventOf, keyOf, parseKey, pick, scoreIdea, untried, type Verdict } from '../src/core/lab/pipeline'
import { cardOf, PER_DAY } from '../src/core/lab/shift'
import { internal } from './_generated/api'
import { internalAction } from './_generated/server'

/** Where the history files are: the site itself. */
const SITE = process.env.LAB_HISTORY_URL ?? 'https://arcsense.site'
/** Hyperliquid weighs history calls heavily; these gaps stay well under its limit. */
const GAP = { recent: 150, long: 600 }
/** The scanner works on prices no older than this. */
const FRESH_MS = 10 * 60_000
/** Ideas one scan may score before it gives up finding one that reaches 9. */
const TRIES = 12
const wait = (ms: number) => new Promise(r => setTimeout(r, ms))

async function recent(now: number): Promise<{ data: Series[]; missing: string[] }> {
  const post = hlPost(), data: Series[] = [], missing: string[] = []
  for (const coin of UNIVERSE) {
    try {
      const s = await fetchSeries(post, coin, 320, now), last = s.bars[s.bars.length - 1]
      if (last && now - (last.t + HOUR) <= FRESH_MS) data.push(s)
      else missing.push(`${coin} (prices too old)`)
    } catch (e) { missing.push(`${coin} (${String(e).slice(0, 60)})`) }
    await wait(GAP.recent)
  }
  return { data, missing }
}

/** Two and a half years for every market, or an error: an idea is never judged on part of its markets. */
async function long(now: number): Promise<Series[]> {
  const get = (path: string) => fetch(SITE + path, { signal: AbortSignal.timeout(30_000) }), post = hlPost()
  const r = await get('/history/index.json')
  if (!r.ok) throw new Error(`no history index: ${r.status}`)
  const idx = (await r.json()) as HistoryIndex, out: Series[] = []
  for (const coin of UNIVERSE) { out.push(await fetchLong(post, get, idx, coin, now, GAP.recent)); await wait(GAP.long) }
  if (!enoughHistory(out)) throw new Error('less than two years of history')
  return out
}

const r2 = (x: number | null | undefined) => (x === undefined || x === null || !Number.isFinite(x) ? null : Math.round(x * 100) / 100)
const slim = (x: Verdict) => ({
  key: x.key, family: x.candidate.family, scope: x.candidate.scope, stage: x.stage, passed: x.passed, why: x.why, opened: !!x.final,
  stats: JSON.stringify({
    lead: x.lead?.total, red: x.red?.total, napkin: x.napkin && { right: x.napkin.right, median: r2(x.napkin.median), ordinary: r2(x.napkin.ordinary) },
    lab: x.lab && { real: r2(x.lab.real), early: r2(x.lab.early), late: r2(x.lab.late), btc: r2(x.lab.btc) }, example: x.example,
    first75: x.inSample && { n: x.inSample.n, total: r2(x.inSample.total), pf: r2(x.inSample.pf), dd: r2(x.inSample.dd), periods: x.inSample.periods.map(r2) },
    hidden25: x.final && { n: x.final.n, total: r2(x.final.total), pf: r2(x.final.pf), dd: r2(x.final.dd), delayed: r2(x.final.delayed), withoutBest3: r2(x.final.withoutBest3), luck: r2(x.final.luck * 100) },
  }),
})

export const scan = internalAction({
  args: {},
  handler: async (ctx): Promise<string> => {
    const now = Date.now(), input = await ctx.runQuery(internal.lab.scanInput, {})
    const say = async (text: string, buried: ReturnType<typeof slim>[] = [], idea?: { key: string; why: string; card: string; stats: string }) => {
      await ctx.runMutation(internal.lab.recordScan, { text, buried, idea })
      return text
    }
    if (input.stop) return say('The STOP flag is up, so nothing was scanned.')
    if (input.today >= PER_DAY) return say(`Already ${PER_DAY} new ideas today.`)
    const known = input.known.flatMap(k => { const c = parseKey(k); return c ? [c] : [] }), pending = new Set(input.pending)
    const left = untried(known).filter(c => !pending.has(c.family))
    if (!left.length) return say('Every idea the lab knows has been tried or is waiting. It needs new behaviors.')
    const { data, missing } = await recent(now)
    if (missing.length) return say(`Skipped: missing ${missing.join(', ')}.`)
    const seen = new Map(left.flatMap(c => { const e = eventOf(c, data, now); return e ? [[keyOf(c), { c, e }] as const] : [] }))
    if (!seen.size) return say('Nothing new: no behavior that is still untried fired in the last 2 hours or is due in the next 24.')
    let hist: Series[]
    try { hist = await long(now) } catch (e) { return say(`Skipped: ${String(e instanceof Error ? e.message : e).slice(0, 120)}.`) }

    const buried: ReturnType<typeof slim>[] = []
    for (let k = 0; k < TRIES; k++) {
      const c = pick(untried(known).filter(x => seen.has(keyOf(x))), known, Math.floor(now / HOUR) + k)
      if (!c) break
      known.push(c)
      const s = scoreIdea(c, hist), { e } = seen.get(keyOf(c))!
      if (!s) continue
      const stats = JSON.stringify({ lead: s.lead.total, red: s.red.total })
      if (!s.fail) return say(`Saw ${seen.size} untried ideas with an event; one scored ${Math.min(s.lead.total, s.red.total)} of 12 and joined the inbox.`, buried, { key: keyOf(c), why: `Scored ${s.lead.total} by the lead and ${s.red.total} by the red team.`, card: JSON.stringify(cardOf(c, e, 'market scanner, Hyperliquid prices and funding')), stats })
      buried.push({ key: keyOf(c), family: c.family, scope: c.scope, stage: 'score', passed: false, why: s.fail, opened: false, stats })
    }
    return say(`Saw ${seen.size} untried ideas with an event; none of the ${buried.length} scored reached 9.`, buried)
  },
})

export const test = internalAction({
  args: { sunday: v.boolean() },
  handler: async (ctx, { sunday }): Promise<string> => {
    const input = await ctx.runQuery(internal.lab.testInput, { sunday })
    if (input.stop) return 'the STOP flag is up'
    if (!input.keys.length) return 'nothing to test'
    const data = await long(Date.now())
    let opened = input.opened
    const verdicts = input.keys.flatMap(k => { const c = parseKey(k); if (!c) return []; const x = evaluate(c, data, opened); if (x.final) opened++; return [slim(x)] })
    await ctx.runMutation(internal.lab.record, { verdicts })
    return verdicts.map(x => `${x.key}: ${x.stage}`).join('; ')
  },
})
