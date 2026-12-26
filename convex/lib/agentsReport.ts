// What the crew tells people: the market's mood, how an agent's day went, what its losses had in common, and the one thing
// its owner has to decide. Plain sentences built from the agent's own records, so nothing is made up and no AI is asked.
// No Convex and no network in here (scripts/test-soldex-agents.ts).
import { END_WORDS, FEW, type End, type Snap } from './agents'

// ── The market's mood ────────────────────────────────────────────────

export const MOODS = ['calm', 'lively', 'nervous', 'falling'] as const
export type Mood = (typeof MOODS)[number]
export const MOOD_WORDS: Record<Mood, string> = { calm: 'calm', lively: 'lively', nervous: 'nervous', falling: 'falling hard' }
export type MarketMood = { mood: Mood; /** Percent of coins up over the hour. */ up: number; /** How far the middle coin moved, either way, in percent. */ move: number; /** What the middle coin did. */ middle: number }

const middleOf = (l: number[]) => [...l].sort((a, b) => a - b)[Math.floor(l.length / 2)]
const tidy = (n: number) => Math.round(n * 10) / 10
/** From the coins Guard let through that are an hour old. Null when they're too few to speak for the market.
 *  It's shown and kept with each signal. Nothing is bought or left because of it: switching strategy with the mood did worse in our test. */
export function moodOf(coins: Snap[]): MarketMood | null {
  const moves = coins.filter(c => c.age >= 60 && Number.isFinite(c.h1)).map(c => c.h1)
  if (moves.length < 10) return null
  const middle = middleOf(moves), move = middleOf(moves.map(Math.abs))
  return { mood: middle <= -8 ? 'falling' : move > 10 ? 'nervous' : move >= 5 ? 'lively' : 'calm', up: Math.round((moves.filter(m => m > 0).length / moves.length) * 100), move: tidy(move), middle: tidy(middle) }
}

// ── An agent's day ───────────────────────────────────────────────────

export type Done = { symbol: string; percent: number; ended: End; closedAt: number }
export type No = { why: string; n: number }
export type Day = {
  /** Percent the wallet moved since the day began, and since the agent did. */
  today: number; ever: number
  done: Done[]
  open: { symbol: string; now?: number }[]
  no: No[]
}
export const signedPercent = (n: number) => { const s = n.toFixed(1); return `${Number(s) > 0 ? '+' : ''}${s === '-0.0' ? '0.0' : s.replace('-', '−')}%` }
const count = (n: number, one: string, many = one + 's') => `${n} ${n === 1 ? one : many}`

/** The day in a few sentences. The wallet is SOL, so 0% is what simply holding it would have made. */
export function dayLines(d: Day): string[] {
  const out = [`Its wallet moved ${signedPercent(d.today)} today, and ${signedPercent(d.ever)} since it began. Just holding SOL would be 0%.`]
  if (!d.done.length) out.push('It finished no trades today.')
  else {
    const by = [...d.done].sort((a, b) => b.percent - a.percent), best = by[0], worst = by[by.length - 1], won = d.done.filter(t => t.percent > 0).length
    out.push(`It finished ${count(d.done.length, 'trade')} and won ${won}. ${d.done.length === 1 ? `${best.symbol} made ${signedPercent(best.percent)}: it ${END_WORDS[best.ended]}.` : `Best: ${best.symbol} ${signedPercent(best.percent)}. Worst: ${worst.symbol} ${signedPercent(worst.percent)}, it ${END_WORDS[worst.ended]}.`}`)
  }
  if (d.open.length) out.push(`It’s holding ${d.open.map(o => `${o.symbol}${o.now === undefined ? ' (buying)' : ` ${signedPercent(o.now)}`}`).join(', ')}.`)
  const said = d.no.reduce((a, b) => a + b.n, 0)
  if (said) { const most = [...d.no].sort((a, b) => b.n - a.n)[0]; out.push(`Risk Manager said no ${count(said, 'time')}${d.no.length > 1 ? `, most often because it ${because(most.why)}` : `: it ${because(most.why)}`}.`) }
  return out
}
/** Risk Manager's reasons (`hold` in agents.ts), as the end of a sentence about the agent. */
const because = (why: string) => {
  const n = why.match(/\d+/)?.[0]
  if (/^already holding it/.test(why)) return 'was already holding the coin'
  if (/^already|^resting/.test(why)) return `was ${why}`
  if (/^traded/.test(why)) return 'had only just traded the coin'
  if (/^down/.test(why)) return `had fallen ${n}% from its best`
  if (/^lost/.test(why)) return `had already lost ${n}% that day`
  return 'had too little SOL left to spend'
}
/** One more no, counted under its reason. */
export function tally(no: No[], why: string): No[] {
  const i = no.findIndex(n => n.why === why)
  return i < 0 ? [...no, { why, n: 1 }].slice(-12) : no.map((n, k) => (k === i ? { ...n, n: n.n + 1 } : n))
}

// ── The night's look back ────────────────────────────────────────────

const LOSS_WORDS: Record<End, string> = { stop: 'hit the stop', time: 'ran out of time', trail: 'fell back from their high', pool: 'lost the money in their pool', take: 'slipped under zero as they were sold', asked: 'were sold by the bot at a loss' }
/** What the losses had in common. Null until there are enough of them to say. */
export function wentWrong(done: Done[]): string | null {
  const lost = done.filter(t => t.percent <= 0)
  if (lost.length < 3) return null
  const by = new Map<End, { n: number; sum: number }>()
  for (const t of lost) { const g = by.get(t.ended) ?? { n: 0, sum: 0 }; g.n++; g.sum += t.percent; by.set(t.ended, g) }
  const [end, worst] = [...by].sort((a, b) => a[1].sum - b[1].sum)[0], all = lost.reduce((a, t) => a + t.percent, 0)
  if (!all) return null
  return `Of its last ${count(done.length, 'trade')}, ${lost.length} lost. ${worst.n === lost.length ? (worst.n === 1 ? 'It' : 'All of them') : `${worst.n} of those`} ${LOSS_WORDS[end]}, which is ${Math.round((worst.sum / all) * 100)}% of what was lost, ${signedPercent(worst.sum / worst.n)} each on average.${done.length < FEW ? ` With so few trades that can still be chance.` : ''}`
}

/** The one thing the owner has to decide, or that there's nothing. */
export function decision(a: { running: boolean; stopped?: string; trades: number; idea: boolean }): string {
  if (!a.running) return a.stopped ? 'It stopped itself. Start it again, change its rules, or leave it stopped.' : 'It’s stopped. Start it when you want it to trade.'
  if (a.idea) return 'There’s a change to its rules waiting for your yes or no.'
  return a.trades < FEW ? `Nothing to decide. Let it reach ${FEW} finished trades before you change anything.` : 'Nothing to decide today.'
}
