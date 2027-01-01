// The path an idea takes, with the plan's own numbers. Each step only uses what it is allowed to see: nothing before the
// final run ever reads the hidden last 25% of the history.
//   page 02  two scores out of 12 (lead and red team, the lower one counts), then the napkin test on 20 past events
//   page 04  the strategy lab: fake twins 24 hours early and late, the same trades on BTC, and a check for future data
//   page 05  the backtest gates on the first 75%, then one final run on the hidden 25%
import { cut, FEE, HOUR, SCOPES, slipOf, type Scope, type Series } from './data'
import { FAMILIES, familyById, signals, type Exits, type Family } from './families'
import { accountMove, oneAtATime, perf, simulate, type Perf, type Trade } from './sim'

export type Candidate = { family: string; params: number[]; scope: Scope }
export const keyOf = (c: Candidate) => `${c.family}|${c.params.join(',')}|${c.scope}`
export function parseKey(key: string): Candidate | null {
  const [family, p = '', scope] = key.split('|'), f = familyById(family), params = p.split(',').map(Number)
  if (!f || !(scope in SCOPES) || params.length !== f.params.length || !params.every(Number.isFinite)) return null
  return { family, params, scope: scope as Scope }
}

/** The plan's numbers, in one place, by page. The last three are ours: a check the plan asks the red team to make. */
export const GATE = {
  /** 02 */ score: 9, napkinEvents: 20, napkinRight: 12,
  /** 04 */ twinShift: 24, minTwins: 20,
  /** 05 */ historyDays: 730, holdShare: 0.25, periods: 3, periodsPositive: 2, pf: 1.2, dd: 8, totalTrades: 120, holdTrades: 30, slipX: 3, bestRemoved: 3,
  /** Red team, trial counts */ luckDraws: 1000, luckMiss: 0.05,
} as const

export type Stage = 'score' | 'napkin' | 'lab' | 'backtest' | 'final' | 'winner'
export const STAGES: Stage[] = ['score', 'napkin', 'lab', 'backtest', 'final', 'winner']
export type Score = { total: number; cause: number; visible: number; events: number; room: number }
export type Verdict = {
  key: string
  candidate: Candidate
  /** The step it stopped at; `winner` passed them all. */
  stage: Stage
  passed: boolean
  /** Why it stopped, in words. */
  why: string
  lead?: Score
  red?: Score
  napkin?: { right: number; of: number; median: number; ordinary: number }
  /** Average result of a trade, in %, after fees and normal slippage. */
  lab?: { real: number; early: number; late: number; btc: number | null }
  /** One trade the locked rule takes and a similar hour it skips. */
  example?: { take: { coin: string; at: number; side: number }; skip: { coin: string; at: number } | null }
  inSample?: Perf & { periods: number[] }
  final?: Perf & { delayed: number; withoutBest3: number; luck: number; luckNeeds: number }
}

type Prepared = { s: Series; sig: Int8Array; split: number }

/** True once there are two years of hours to judge on. The server waits rather than judge on less. */
export const enoughHistory = (data: Series[]) => data.some(s => s.bars.length * HOUR >= GATE.historyDays * 24 * HOUR)

function prepare(f: Family, c: Candidate, data: Series[]): Prepared[] {
  const ser = data.filter(s => SCOPES[c.scope].includes(s.coin) && s.bars.length > 200)
  // One cut date for every market, so a younger market never shows another one's hidden months.
  const start = Math.min(...data.map(s => s.bars[0].t)), end = Math.max(...data.map(s => s.bars[s.bars.length - 1].t))
  const cutT = start + (1 - GATE.holdShare) * (end - start)
  return ser.map(s => { const i = s.bars.findIndex(b => b.t >= cutT); return { s, sig: signals(f, s, c.params), split: i < 0 ? s.bars.length : i } })
    .filter(p => p.split > 200) // a market with no history in the first 75% can't be judged
}

const pooled = (prep: Prepared[], run: (p: Prepared) => Trade[]) => prep.flatMap(run).sort((a, b) => a.at - b.at)
const avg = (xs: number[]) => (xs.length ? xs.reduce((a, x) => a + x, 0) / xs.length : 0)
const median = (xs: number[]) => { if (!xs.length) return 0; const a = [...xs].sort((x, y) => x - y), m = a.length >> 1; return a.length % 2 ? a[m] : (a[m - 1] + a[m]) / 2 }
const band = (x: number, [one, two, three]: [number, number, number]) => (x >= three ? 3 : x >= two ? 2 : x >= one ? 1 : 0)
const day = (t: number) => new Date(t).toISOString().slice(0, 10)

/** Deterministic random numbers, so the same history always gives the same verdict. */
export function rng(seed: number) { let s = seed >>> 0 || 1; return () => (s = (s * 1664525 + 1013904223) >>> 0) / 2 ** 32 }
function hash(str: string) { let h = 2166136261; for (const ch of str) h = Math.imul(h ^ ch.charCodeAt(0), 16777619); return h >>> 0 }

/** The plain move after an event: in at the next open, out after the hold, with no stop or target. */
const plain = (ex: Exits): Exits => ({ stopAtr: 1e6, targetAtr: 1e6, hold: ex.hold })
/** The last bar a rule may fire on and still finish inside the first 75%. */
const lastIn = (p: Prepared, ex: Exits) => p.split - ex.hold - 2

// ── Page 02: two scores and the napkin test ──────────────────────────

/**
 * 0–3 each for the reason, the trigger, the past events and the move against its costs. The lead scores what is on the
 * card; the red team doubts it: a story that is told both ways (follow or fade, long or short) is a weaker story, a
 * condition that is on most of the time is no event, trades on the same day are one piece of evidence, and slippage is 3×.
 */
export function scores(f: Family, c: Candidate, prep: Prepared[]): { lead: Score; red: Score; events: Trade[] } {
  const ex = f.exits(c.params)
  const all = pooled(prep, p => simulate(p.s, p.sig, plain(ex), { from: 0, to: lastIn(p, ex), slipX: 1 }))
  const events = oneAtATime(all)
  const typical = median(all.map(t => Math.abs(t.gross)))
  const cost = (slipX: number) => avg(all.map(t => 2 * (FEE + slipOf(t.coin) * slipX))) || 1
  const fires = prep.reduce((a, p) => a + p.sig.reduce((n, x) => n + (x ? 1 : 0), 0), 0) / Math.max(1, prep.reduce((a, p) => a + p.s.bars.length, 0))
  const bothWays = f.params.some(x => x.values.includes(1) && x.values.includes(-1))
  const mk = (cause: number, visible: number, n: number, room: number): Score => {
    const parts = { cause: Math.max(0, cause), visible: Math.max(0, visible), events: band(n, [30, 60, 120]), room: band(room, [1, 2, 4]) }
    return { ...parts, total: parts.cause + parts.visible + parts.events + parts.room }
  }
  const seen = f.next ? 3 : 2
  return {
    lead: mk(f.causeScore, seen, events.length, typical / cost(1)),
    red: mk(f.causeScore - (bothWays ? 1 : 0), seen - (fires > 0.25 ? 1 : 0), new Set(events.map(t => day(t.at))).size, typical / cost(GATE.slipX)),
    events,
  }
}

/** Ordinary periods: the same coin and side, weeks earlier at the same hour (or near it), where the rule didn't fire. */
function ordinary(prep: Prepared[], events: Trade[], ex: Exits, seed: number): Trade[] {
  const r = rng(seed), out: Trade[] = []
  for (const ev of events) {
    const p = prep.find(x => x.s.coin === ev.coin)!
    for (let tries = 0; tries < 80; tries++) {
      const j = ev.i - 168 * (1 + Math.floor(r() * 12)) + (tries < 30 ? 0 : Math.floor(r() * 25) - 12)
      if (j < 30 || p.sig[j]) continue
      const one = new Int8Array(j + 1); one[j] = ev.side
      const t = simulate(p.s, one, plain(ex), { from: j, to: j + 1, slipX: 1 })
      if (t.length) { out.push(t[0]); break }
    }
  }
  return out
}

/** Page 03: both scores of a new idea, before it may join the inbox. Null when it reaches 9 from both; else why not. */
export function scoreIdea(c: Candidate, data: Series[]): { lead: Score; red: Score; fail: string | null } | null {
  const f = familyById(c.family), prep = f && prepare(f, c, data)
  if (!f || !prep?.length) return null
  const { lead, red } = scores(f, c, prep)
  return { lead, red, fail: scoreFail(lead, red) }
}
function scoreFail(lead: Score, red: Score): string | null {
  const low = lead.total <= red.total ? lead : red
  return low.total >= GATE.score ? null : `Scored ${low.total} of 12 by the ${low === lead ? 'lead' : 'red team'} (reason ${low.cause}, trigger ${low.visible}, past events ${low.events}, move against costs ${low.room}). It needs ${GATE.score}.`
}

// ── The whole path ───────────────────────────────────────────────────

/** Runs one idea as far as it gets. `opened` is how many ideas have already had their look at the hidden 25%. */
export function evaluate(c: Candidate, data: Series[], opened = 0): Verdict {
  const key = keyOf(c), f = familyById(c.family)
  const v: Verdict = { key, candidate: c, stage: 'score', passed: false, why: '' }
  if (!f) return { ...v, why: 'Unknown behavior.' }
  const prep = prepare(f, c, data), ex = f.exits(c.params)
  if (!prep.length) return { ...v, why: 'No price history for these markets.' }
  const stop = (why: string): Verdict => ({ ...v, why })

  // 02: two scores, and the lower one counts.
  const { lead, red, events } = scores(f, c, prep)
  v.lead = lead; v.red = red
  const low = scoreFail(lead, red)
  if (low) return stop(low)

  // 02: the napkin test.
  v.stage = 'napkin'
  const recent = events.slice(-GATE.napkinEvents), ord = ordinary(prep, recent, ex, hash(key))
  const right = recent.filter(t => t.gross > 0).length, med = median(recent.map(t => t.net)) * 100, ordMed = median(ord.map(t => t.net)) * 100
  v.napkin = { right, of: recent.length, median: med, ordinary: ordMed }
  if (recent.length < GATE.napkinEvents || ord.length < GATE.napkinEvents) return stop(`Found ${recent.length} past events and ${ord.length} ordinary periods to compare; the napkin test needs ${GATE.napkinEvents} of each.`)
  if (right < GATE.napkinRight) return stop(`${right} of the last ${GATE.napkinEvents} events moved as predicted. It needs ${GATE.napkinRight}.`)
  if (med <= 0) return stop(`The middle one of the last ${GATE.napkinEvents} events lost ${Math.abs(med).toFixed(2)}% after fees.`)
  if (med <= ordMed) return stop(`The middle event made ${med.toFixed(2)}%, no better than ordinary periods (${ordMed.toFixed(2)}%).`)

  // 04: the strategy lab. The rule is locked; the real event must beat its fakes.
  v.stage = 'lab'
  const last = recent[recent.length - 1], lp = prep.find(p => p.s.coin === last.coin)!
  let skip = last.i - 1
  while (skip > 15 && lp.sig[skip]) skip--
  v.example = { take: { coin: last.coin, at: lp.s.bars[last.i].t + HOUR, side: last.side }, skip: skip > 15 ? { coin: last.coin, at: lp.s.bars[skip].t + HOUR } : null }
  const peeks = prep.some(p => {
    const fired = [...p.sig.keys()].filter(i => i < p.split && p.sig[i]), step = Math.max(1, Math.floor(fired.length / 25))
    return fired.some((i, k) => k % step === 0 && f.signal(cut(p.s, i + 1), i, c.params) !== p.sig[i])
  })
  const run = (shift: number, slipX = 1) => pooled(prep, p => simulate(p.s, p.sig, ex, { from: 0, to: lastIn(p, ex), shift, clean: shift !== 0, slipX }))
  const real = run(0), gap = f.twin ?? GATE.twinShift, early = run(-gap), late = run(gap)
  const btc = onBtc(real, data)
  v.lab = { real: avg(real.map(t => t.net)) * 100, early: avg(early.map(t => t.net)) * 100, late: avg(late.map(t => t.net)) * 100, btc: btc && btc.btc * 100 }
  const L = v.lab
  if (peeks) return stop('Data check failed: the rule gave a different answer when the future was hidden.')
  if (L.real <= 0) return stop(`Lost ${Math.abs(L.real).toFixed(3)}% a trade after fees.`)
  if (Math.min(early.length, late.length) < GATE.minTwins) return stop(`Only ${Math.min(early.length, late.length)} fake twins didn’t overlap real events, so the comparison can’t be made.`)
  if (L.real <= L.early) return stop(`The fake twin ${gap} hours earlier did as well (${L.early.toFixed(3)}% against ${L.real.toFixed(3)}%).`)
  if (L.real <= L.late) return stop(`The fake twin ${gap} hours later did as well (${L.late.toFixed(3)}% against ${L.real.toFixed(3)}%).`)
  if (btc && btc.own <= btc.btc) return stop(`The same trades on BTC did as well (${(btc.btc * 100).toFixed(3)}% against ${(btc.own * 100).toFixed(3)}%).`)

  // 05: the gates on the first 75%. Slippage is 3 times normal from here on, and one trade at a time,
  // because the risk wall gives one behavior one full-size trade.
  v.stage = 'backtest'
  const ins = oneAtATime(run(0, GATE.slipX)), pi = perf(ins)
  const t0 = Math.min(...prep.map(p => p.s.bars[0].t)), t1 = Math.max(...prep.map(p => p.s.bars[p.split - 1].t)), span = (t1 - t0) / GATE.periods
  const periods = Array.from({ length: GATE.periods }, (_, k) => perf(ins.filter(t => Math.min(GATE.periods - 1, Math.floor((t.at - t0) / span)) === k)).total)
  v.inSample = { ...pi, periods }
  const inNeeds = GATE.totalTrades - GATE.holdTrades
  if (periods.filter(x => x > 0).length < GATE.periodsPositive) return stop(`Made money in ${periods.filter(x => x > 0).length} of 3 periods (${periods.map(x => x.toFixed(1) + '%').join(', ')}). It needs ${GATE.periodsPositive}.`)
  if (pi.total <= 0) return stop(`Lost ${Math.abs(pi.total).toFixed(1)}% over the three periods together.`)
  if (pi.pf < GATE.pf) return stop(`Profit factor ${pi.pf.toFixed(2)}. It needs ${GATE.pf}.`)
  if (pi.dd > GATE.dd) return stop(`Worst fall ${pi.dd.toFixed(1)}%. The limit is ${GATE.dd}%.`)
  if (pi.n < inNeeds) return stop(`${pi.n} trades in the first 75%. It needs ${inNeeds}.`)

  // 05: the final run. The hidden 25% is opened once, and every check on it is made in that one run.
  v.stage = 'final'
  const hidden = (delay: number) => oneAtATime(pooled(prep, p => simulate(p.s, p.sig, ex, { from: p.split, to: p.s.bars.length, delay, slipX: GATE.slipX })))
  const hold = hidden(0), ph = perf(hold)
  const rest = perf([...hold].sort((a, b) => accountMove(b) - accountMove(a)).slice(GATE.bestRemoved)).total
  const luckNeeds = 1 - GATE.luckMiss / (opened + 1)
  v.final = { ...ph, delayed: perf(hidden(1)).total, withoutBest3: rest, luck: luckOf(prep, hold, ex, hash(key) ^ 0x9e3779b9), luckNeeds }
  const F = v.final
  if (F.n < GATE.holdTrades || pi.n + F.n < GATE.totalTrades) return stop(`${F.n} trades in the hidden 25% and ${pi.n + F.n} in all. It needs ${GATE.holdTrades} and ${GATE.totalTrades}.`)
  if (F.total <= 0) return stop(`Lost ${Math.abs(F.total).toFixed(1)}% in the hidden 25%.`)
  if (F.pf < GATE.pf) return stop(`Profit factor ${F.pf.toFixed(2)} in the hidden 25%. It needs ${GATE.pf}.`)
  if (F.dd > GATE.dd) return stop(`Worst fall ${F.dd.toFixed(1)}% in the hidden 25%. The limit is ${GATE.dd}%.`)
  if (F.delayed <= 0) return stop(`Entering one candle later lost ${Math.abs(F.delayed).toFixed(1)}% in the hidden 25%.`)
  if (F.withoutBest3 <= 0) return stop(`Without its ${GATE.bestRemoved} best trades it lost ${Math.abs(F.withoutBest3).toFixed(1)}% in the hidden 25%.`)
  if (F.luck < F.luckNeeds) return stop(`Red team: it beat ${(F.luck * 100).toFixed(1)}% of random entries in the hidden 25%. After ${opened} earlier looks at that data it needs ${(F.luckNeeds * 100).toFixed(1)}%.`)
  return { ...v, stage: 'winner', passed: true, why: `Passed every gate: ${pi.n + F.n} trades, ${pi.total.toFixed(1)}% in the first 75% and ${F.total.toFixed(1)}% in the hidden 25% (profit factor ${F.pf.toFixed(2)}).` }
}

/** The same side on BTC over the same hours, against the trades that weren't on BTC. Null when there are too few. */
function onBtc(real: Trade[], data: Series[]): { own: number; btc: number } | null {
  const b = data.find(s => s.coin === 'BTC')
  if (!b) return null
  const at = new Map(b.bars.map((x, i) => [x.t, i])), own: number[] = [], btc: number[] = []
  for (const t of real) {
    const i = at.get(t.at), j = at.get(t.exitAt - HOUR)
    if (t.coin === 'BTC' || i === undefined || j === undefined) continue
    own.push(t.net)
    btc.push(t.side * (b.bars[j].c / b.bars[i].o - 1) - 2 * (FEE + slipOf('BTC')))
  }
  return own.length >= GATE.minTwins ? { own: avg(own), btc: avg(btc) } : null
}

/** Share of random-entry books (same markets, number of trades and exits, random hours and sides) the real one beat. */
function luckOf(prep: Prepared[], real: Trade[], ex: Exits, seed: number): number {
  if (!real.length) return 0
  const r = rng(seed), target = perf(real).avg
  // A pool of random trades a market, drawn from again and again: the same answer as fresh draws, far faster.
  const pool = new Map<string, Trade[]>()
  for (const p of prep) {
    const lo = p.split, hi = p.s.bars.length - ex.hold - 1, out: Trade[] = []
    for (let k = 0; k < 600 && hi > lo; k++) {
      const j = lo + Math.floor(r() * (hi - lo)), one = new Int8Array(j + 1)
      one[j] = r() < 0.5 ? 1 : -1
      out.push(...simulate(p.s, one, ex, { from: j, to: j + 1 }))
    }
    pool.set(p.s.coin, out)
  }
  let beaten = 0
  for (let d = 0; d < GATE.luckDraws; d++) {
    const book = real.flatMap(t => { const q = pool.get(t.coin)!; return q.length ? [q[Math.floor(r() * q.length)]] : [] })
    if (perf(book).avg < target) beaten++
  }
  return beaten / GATE.luckDraws
}

// ── Ideas: the whole list, copies, and the market scanner (pages 01, 03 and 08) ──

/** Every setting of every behavior on every group of markets. Most are copies of each other, and copies aren't tested. */
export function allCandidates(): Candidate[] {
  const out: Candidate[] = []
  for (const f of FAMILIES) {
    const combos = f.params.reduce<number[][]>((acc, p) => acc.flatMap(a => p.values.map(x => [...a, x])), [[]])
    for (const params of combos) for (const scope of Object.keys(SCOPES) as Scope[]) out.push({ family: f.id, params, scope })
  }
  return out
}

/**
 * A renamed or retuned copy: the same behavior in the same direction, with the same settings on other markets, or with
 * one setting moved a single step. A buried idea stays buried under all of those names.
 */
export function isCopy(a: Candidate, b: Candidate): boolean {
  if (a.family !== b.family) return false
  const f = familyById(a.family)!
  let steps = 0
  for (let k = 0; k < f.params.length; k++) {
    const { values, is } = f.params[k], near = (x: number) => values.reduce((best, y, i) => (Math.abs(y - x) < Math.abs(values[best] - x) ? i : best), 0)
    if (is) { if (a.params[k] !== b.params[k]) return false } else steps += Math.abs(near(a.params[k]) - near(b.params[k]))
  }
  return steps <= 1
}

/** The ideas left that aren't a copy of anything already known. */
export function untried(known: Candidate[]): Candidate[] {
  return allCandidates().filter(c => !known.some(k => isCopy(c, k)))
}

/** One of `from`, of the behavior tried least so far. */
export function pick<T extends Candidate>(from: T[], known: Candidate[], seed: number): T | null {
  if (!from.length) return null
  const n = (c: Candidate) => known.filter(k => k.family === c.family).length
  const least = Math.min(...from.map(n)), pool = from.filter(c => n(c) === least)
  return pool[Math.floor(rng(seed)() * pool.length)]
}

/** How many more ideas the lab can try before only copies are left. */
export function ideasLeft(known: Candidate[]): number {
  const all = [...known]
  for (let n = 0; ; n++) { const c = pick(untried(all), all, n + 1); if (!c) return n; all.push(c) }
}

export type Event = { at: number; side: number; coins: string[]; ahead: boolean }
/** Page 03: what the scanner sees for one idea: due in the next 24 hours, or fired in the last 2. */
export function eventOf(c: Candidate, data: Series[], now: number): Event | null {
  const f = familyById(c.family)!, ser = data.filter(s => SCOPES[c.scope].includes(s.coin))
  if (f.next) {
    const at = f.next(c.params, now), fixed = f.params.findIndex(p => p.name.startsWith('long'))
    return at - now <= 24 * HOUR ? { at, side: fixed < 0 ? 0 : c.params[fixed], coins: ser.map(s => s.coin), ahead: true } : null
  }
  const hits: { at: number; side: number; coin: string }[] = []
  for (const s of ser) for (let i = s.bars.length - 2; i < s.bars.length; i++) { const side = i > 200 ? f.signal(s, i, c.params) : 0; if (side) hits.push({ at: s.bars[i].t + HOUR, side, coin: s.coin }) }
  if (!hits.length) return null
  const newest = hits.reduce((a, b) => (b.at > a.at ? b : a))
  return { at: newest.at, side: newest.side, coins: [...new Set(hits.map(h => h.coin))], ahead: false }
}
