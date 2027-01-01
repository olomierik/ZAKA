// Page 08, the night shift, and the strategy review of page 07, as plain functions the server calls on its timers.
// Nothing here trades or changes a limit: it writes notes and idea cards, and says which strategy should be paused.
import { HOUR, SCOPES } from './data'
import { familyById } from './families'
import { keyOf, parseKey, pick, STAGES, untried, type Candidate, type Event, type Stage } from './pipeline'

export type IdeaRow = { key: string; status: string; stage?: string; why: string; at: number }
export type TradeRow = { key: string; taken: boolean; pnl: number; pct: number; at: number; skip?: string }

/** Page 03: new ideas a day, at most. */
export const PER_DAY = 4

// ── Page 01: the card ────────────────────────────────────────────────

/** Every idea has one, written before it's tested. "No reason it repeats, no test." */
export type Card = { behavior: string; why: string; trigger: string; lasts: string; wrong: string; direction: string; source: string; seen: string }

const where = (c: Candidate) => (c.scope === 'all' ? 'all 8 coins' : SCOPES[c.scope].join(', '))
/** "follow 1 / fade -1" and 1 → "follow"; "hold (h)" and 6 → "hold 6h". */
const setting = (name: string, x: number) => {
  const choice = name.match(/^(.+) 1 \/ (.+) (-1|0)$/)
  if (choice) return x > 0 ? choice[1] : choice[2]
  return name.endsWith(' (h)') ? `${name.slice(0, -4)} ${x}h` : name.endsWith(' (%)') ? `${name.slice(0, -4)} ${x}%` : `${name} ${x}`
}
export const titleOf = (key: string) => { const c = parseKey(key); return c ? `${familyById(c.family)!.name} (${familyById(c.family)!.params.map((p, i) => setting(p.name, c.params[i])).join(', ')}) on ${where(c)}` : key }

export function cardOf(c: Candidate, e: Event | null, source: string): Card {
  const f = familyById(c.family)!, utc = (t: number) => new Date(t).toISOString().slice(0, 16).replace('T', ' ') + ' UTC'
  return {
    behavior: f.behavior, why: f.cause, trigger: f.params.map((p, i) => setting(p.name, c.params[i])).join(', ') + ', decided when the hour closes',
    lasts: `up to ${f.exits(c.params).hold} hours`, wrong: f.wrong, source,
    direction: !e?.side ? 'set by the trigger' : e.side > 0 ? 'long' : 'short',
    seen: !e ? 'from the logs' : e.ahead ? `next due ${utc(e.at)}` : `fired ${utc(e.at)} on ${e.coins.join(', ')}`,
  }
}

// ── Page 07: the review after every 20 closed trades ─────────────────

export const REVIEW_EVERY = 20

/**
 * Judges the oldest 20 paper trades closed since the last review. A strategy is paused when fewer than half moved as
 * predicted and the average after costs is negative. Imaginary trades are reported on, but never pause anything.
 */
export function review(key: string, trades: TradeRow[], since: number): { upTo: number; pause: boolean; evidence: string } | null {
  const t = trades.filter(x => x.key === key && x.taken && x.at > since).sort((a, b) => a.at - b.at).slice(0, REVIEW_EVERY)
  if (t.length < REVIEW_EVERY) return null
  const right = t.filter(x => x.pct > 0).length, sum = t.reduce((a, x) => a + x.pnl, 0)
  return { upTo: t[t.length - 1].at, pause: right < REVIEW_EVERY / 2 && sum < 0, evidence: `${right} of ${REVIEW_EVERY} trades moved as predicted, and they made ${usd(sum)} after costs (${usd(sum / REVIEW_EVERY)} a trade)` }
}

// ── Page 08 ──────────────────────────────────────────────────────────

/**
 * Sunday's three ideas, only from gaps in the logs: behaviors tried least, those whose buried ideas got furthest first.
 * Each cites the records behind it. Copies of anything already known, and behaviors with an idea pending, are left out.
 */
export function sundayIdeas(rows: IdeaRow[], seed: number, n = 3): { candidate: Candidate; why: string }[] {
  const known = rows.flatMap(r => { const c = parseKey(r.key); return c ? [c] : [] })
  const waiting = new Set(rows.filter(r => r.status === 'inbox').map(r => r.key.split('|')[0]))
  const left = untried(known).filter(c => !waiting.has(c.family)), fams = [...new Set(left.map(c => c.family))]
  const got = (r: IdeaRow) => Math.max(0, STAGES.indexOf((r.stage as Stage) ?? 'score'))
  const info = fams.map(fam => { const mine = rows.filter(r => r.key.startsWith(fam + '|')).sort((a, b) => got(b) - got(a) || b.at - a.at); return { fam, mine, deep: mine[0] ? got(mine[0]) : 0 } })
  info.sort((a, b) => b.deep - a.deep || a.mine.length - b.mine.length || a.fam.localeCompare(b.fam))
  return info.slice(0, n).map(({ fam, mine }, k) => {
    const candidate = pick(left.filter(c => c.family === fam), known, seed + k)!, best = mine[0]
    const why = best ? `${mine.length} idea${mine.length > 1 ? 's' : ''} of this behavior in the graveyard; the closest was ${titleOf(best.key)}, tested ${new Date(best.at).toISOString().slice(0, 10)}: ${best.why} These settings are more than one step away from all of them.` : 'The logs have no test of this behavior at all.'
    return { candidate, why }
  })
}

export type Counts = Record<Stage, number> & { tested: number }
export const freshCounts = (): Counts => ({ tested: 0, score: 0, napkin: 0, lab: 0, backtest: 0, final: 0, winner: 0 })
/** How many ideas got past a step. */
export const past = (c: Counts, stage: Stage) => STAGES.slice(STAGES.indexOf(stage) + 1).reduce((a, s) => a + c[s], 0)

const usd = (x: number) => `${x < 0 ? '-' : ''}$${Math.abs(x).toFixed(2)}`
const some = (n: number, one: string, many = one + 's') => `${n} ${n === 1 ? one : many}`

/** 01:00: the day that just ended, from the trade log, the skipped signals and the graveyard. */
export function dailySummary(o: { equity: number; before: number; trades: TradeRow[]; buried: IdeaRow[]; winners: string[]; stop: string | null; live: number }): string {
  const real = o.trades.filter(t => t.taken), skipped = o.trades.filter(t => !t.taken), sum = (t: TradeRow[]) => usd(t.reduce((a, x) => a + x.pnl, 0))
  return [
    `Paper account ${usd(o.equity)} (${usd(o.equity - o.before)} in 24 hours), ${some(o.live, 'approved strategy', 'approved strategies')}.`,
    `${some(real.length, 'paper trade')} closed (${sum(real)}). ${some(skipped.length, 'skipped signal')} finished; taken, they would have made ${sum(skipped)}.`,
    `${some(o.buried.length, 'idea')} buried${o.buried.length ? `: ${o.buried.slice(0, 5).map(b => `${titleOf(b.key)} at the ${b.stage} step`).join('; ')}` : ''}. ${o.winners.length ? `Passed every gate: ${o.winners.map(titleOf).join('; ')}.` : 'None passed every gate.'}`,
    o.stop ? `The STOP flag is up: ${o.stop}.` : '',
  ].filter(Boolean).join(' ')
}

export type Decision = { do: 'approve' | 'clearStop' | 'addHistory'; key?: string; text: string }
/** At most three things that need the owner, the most urgent first. */
export function decisions(o: { stop: string | null; winners: IdeaRow[]; paused: IdeaRow[]; historyDays?: number }): Decision[] {
  const out: Decision[] = []
  if (o.stop) out.push({ do: 'clearStop', text: `Clear the STOP flag? The account is ${o.stop}. Until you do, no new trades open.` })
  for (const w of o.winners) out.push({ do: 'approve', key: w.key, text: `Let ${titleOf(w.key)} trade on paper? ${w.why}` })
  for (const p of o.paused) out.push({ do: 'approve', key: p.key, text: `Start ${titleOf(p.key)} again? ${p.why}` })
  // Hyperliquid only serves 208 days, so an older history file would leave a hole.
  if ((o.historyDays ?? 0) > 180) out.push({ do: 'addHistory', text: 'Ask Claude to refresh the price history file? It is over 180 days old, and soon the lab can’t fill the gap.' })
  return out.slice(0, 3)
}

/** 07:00: the brief for the owner. */
export function morningBrief(o: { equity: number; peak: number; open: number; counts: Counts; live: string[]; waiting: number; left: number; decisions: Decision[] }): string {
  const c = o.counts
  return [
    `Paper account ${usd(o.equity)}, ${((1 - o.equity / o.peak) * 100).toFixed(1)}% under its peak, ${some(o.open, 'trade')} open.`,
    `${some(c.tested, 'idea')} tested so far: ${past(c, 'score')} scored 9 or more, ${past(c, 'napkin')} passed the napkin test, ${past(c, 'lab')} beat their fake twins, ${past(c, 'backtest')} passed the backtest and ${c.winner} passed the hidden data. ${some(o.waiting, 'idea')} in the inbox, about ${some(o.left, 'distinct idea')} left to try.`,
    o.live.length ? `Trading on paper: ${o.live.map(titleOf).join('; ')}.` : 'No approved strategy, so nothing trades.',
    o.decisions.length ? `Your decisions: ${o.decisions.map((d, i) => `${i + 1}. ${d.text}`).join(' ')}` : 'Nothing needs your decision today.',
  ].join(' ')
}
