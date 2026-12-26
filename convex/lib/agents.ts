// The agents' trading rules: what they look at, what they refuse, what they score, how trades fill and how they end.
// No Convex and no network in here, so the live crew (convex/agents.ts), the backtester (scripts/backtest-agents.ts) and
// the tests all run exactly these rules. All money is SOL, and all of it is pretend.

/** One coin at one minute. Live it's read from DexScreener; in a backtest it's rebuilt from recorded trades. */
export type Snap = {
  mint: string
  symbol: string
  /** Dollars, or any unit that stays the same: only ratios are used. */
  price: number
  /** Percent. */
  m5: number
  h1: number
  /** Dollars traded. */
  vol5: number
  vol60: number
  liquidity: number
  marketCap: number
  /** Minutes since the coin's pool opened. */
  age: number
  buys5?: number
  sells5?: number
  icon?: string
  /** Chain safety. Missing on a live look means Guard refuses the coin. */
  safety?: Safety
}

/** What Guard needs from the coin checker. Null on a field means it was not read. */
export type Safety = {
  mint: 'nobody' | 'contract' | 'person' | 'unknown'
  freeze: 'nobody' | 'contract' | 'person' | 'unknown'
  sellTried: number
  sellWorked: number
  top1: number | null
  creator: number | null
  lpFixed: number | null
  lpHow: 'launchpad' | 'burned' | 'locked' | 'contract' | 'open' | null
  taxSell: number | null
}

/** A coin the checker would let through. Tests and the historical backtest use this; live looks never invent it. */
export const SAFE: Safety = { mint: 'nobody', freeze: 'nobody', sellTried: 3, sellWorked: 3, top1: 4, creator: 1, lpFixed: 100, lpHow: 'launchpad', taxSell: 0 }

export const STRATEGIES = ['momentum', 'rebound', 'trend', 'scalp'] as const
/** A strategy people can choose. */
export type Plan = (typeof STRATEGIES)[number]
/** `random` is SOLSENSE's own yardstick: it buys any coin Guard lets through. A strategy that can't beat it is only lucky. */
/** `own` is a bot from outside (bots.ts): somebody's own program picks its coins and says when to sell. */
export type Strategy = Plan | 'random' | 'own'
export const STRATEGY_NAMES: Record<Strategy, string> = { momentum: 'Momentum', rebound: 'Dip rebound', trend: 'Steady trend', scalp: 'Quick scalp', random: 'Pure luck', own: 'Outside bot' }

export type Exits = {
  /** Percent made, after all trading costs, at which everything is sold. */
  take: number
  /** Percent lost, costs included, at which everything is sold. */
  stop: number
  /** Sold once the price is this many percent under its best since the buy, after it has been at least that far up. 0: off. */
  trail: number
  /** Minutes held at most. */
  hold: number
}
export type Settings = Exits & {
  strategy: Strategy
  /** The lowest score that's traded, 0 to 100. */
  minScore: number
  /** Percent of the agent's money in one trade. */
  size: number
  maxOpen: number
}

/** Agents one person may have. */
export const PER_PERSON = 3
/** Pretend dollars an agent may start with. SOLSENSE's own start with the smallest, like most people would. */
export const STARTS = [10, 50, 100] as const

// ── Limits nobody can loosen: not a user, not the learner ───────────

export const LIMITS = {
  take: [5, 200], stop: [5, 40], trail: [0, 50], hold: [5, 180], minScore: [40, 95], size: [2, 5], maxOpen: [1, 5],
  /** Percent of the day's starting money. Past it an agent opens nothing until midnight UTC. */
  dayLoss: 15,
  /** Percent of the highest the agent's money has been. Past it the agent stops until its owner starts it again. */
  drop: 30,
  /** Losses in a row, then a rest of this many minutes. */
  streak: 4, rest: 60,
  /** Minutes before the same coin may be bought again. */
  again: 240,
  /** No trade is bigger than this share of what's in the coin's pool. */
  poolShare: 0.005,
} as const

/** What's different for a bot from outside. The limits on its money are everyone's; when to buy and sell is its own business. */
export const OWN = {
  /** Milliseconds between an order and the first price it may fill at. DexScreener's prices trail Solana itself by up to half
   *  a minute (measured 26 December 2026), so a bot watching the chain would otherwise buy at a price it knows is old. */
  soon: 60_000,
  /** Minutes a coin is held at most, for a bot that has gone quiet. */
  hold: 2_880,
  /** Minutes before the same coin may be bought again. */
  again: 5,
  /** Percent of its money in one trade when it doesn't say. */
  percent: 5,
} as const

const clamp = (n: number, [lo, hi]: readonly [number, number]) => Math.min(hi, Math.max(lo, n))
/** Any settings, made safe. */
export function safeSettings(s: Settings): Settings {
  const n = (v: number, r: readonly [number, number]) => clamp(Number.isFinite(v) ? Math.round(v) : r[0], r)
  return {
    strategy: s.strategy === 'random' || s.strategy === 'own' || STRATEGIES.includes(s.strategy) ? s.strategy : 'momentum',
    take: n(s.take, LIMITS.take), stop: n(s.stop, LIMITS.stop), trail: n(s.trail, LIMITS.trail), hold: n(s.hold, LIMITS.hold),
    minScore: n(s.minScore, LIMITS.minScore), size: n(s.size, LIMITS.size), maxOpen: n(s.maxOpen, LIMITS.maxOpen),
  }
}

// ── Guard: reasons a coin is refused, whatever its score ─────────────

export const GUARD = { liquidity: 10_000, marketCap: 20_000, vol60: 5_000, minAge: 5, crash5: -35, thin: 0.02, wash: 60, top1: 30, creator: 20, lp: 80, tax: 15 } as const
/** Pool money left, as a share of the high since the buy. Under this the trade is sold: a 35% drain. */
export const POOL_KEEP = 0.65

/** Why Guard refuses a coin. `safety: false` is only for a historical replay that cannot re-read the chain. */
export function refuse(s: Snap, opt?: { safety?: boolean }): string | null {
  if (!(s.price > 0)) return 'no price'
  if (s.liquidity < GUARD.liquidity) return 'too little money in its pool'
  if (s.marketCap < GUARD.marketCap) return 'market cap too small'
  if (s.vol60 < GUARD.vol60) return 'hardly trading'
  if (s.age < GUARD.minAge) return 'its pool just opened'
  if (s.m5 < GUARD.crash5) return 'crashing'
  if (s.liquidity / s.marketCap < GUARD.thin) return 'pool too thin for its size'
  if (s.vol60 / s.liquidity > GUARD.wash) return 'trading looks faked'
  if (s.buys5 != null && s.sells5 != null && s.buys5 + s.sells5 >= 20 && s.sells5 > s.buys5 * 3) return 'sellers are rushing out'
  if (opt?.safety === false) return null
  return refuseSafety(s.safety)
}

/** Fail closed: anything unread is a refusal, not a pass. */
export function refuseSafety(safe: Safety | undefined): string | null {
  if (!safe) return 'safety not known'
  if (safe.mint !== 'nobody') return safe.mint === 'unknown' ? 'mint authority not known' : 'someone can still make more coins'
  if (safe.freeze !== 'nobody') return safe.freeze === 'unknown' ? 'freeze authority not known' : 'someone can still freeze coins'
  if (!(safe.sellTried > 0)) return 'a sale was never tried'
  if (safe.sellWorked * 2 <= safe.sellTried) return 'holders could not sell'
  if (safe.top1 == null) return 'holders not known'
  if (safe.top1 > GUARD.top1) return 'one wallet holds too much'
  if (safe.creator == null) return 'creator holdings not known'
  if (safe.creator > GUARD.creator) return 'the creator still holds too much'
  if (safe.lpHow == null || safe.lpFixed == null) return 'pool lock not known'
  if (safe.lpHow !== 'launchpad' && safe.lpFixed < GUARD.lp) return 'pool money is not locked'
  if (safe.taxSell == null) return 'sell tax not known'
  if (safe.taxSell > GUARD.tax) return 'selling costs too much in tax'
  return null
}

// ── Analyst: a score for each strategy, or null when it isn't that setup ─

/** 0 at `a`, 1 at `b`, straight between. */
const ramp = (x: number, a: number, b: number) => Math.min(1, Math.max(0, (x - a) / (b - a)))
/** How fast it's trading now against its last hour. 1 is the same pace. */
export const pace = (s: Snap) => (s.vol60 > 0 ? (s.vol5 * Math.min(12, Math.max(1, s.age / 5))) / s.vol60 : 0)

/** The smallest coin a dip is bought in, in dollars. On recorded trades, dips in smaller ones kept falling. */
export const DIP_CAP = 1_000_000
/** Quick scalp: coins that traded at least `turn` of their pool in the last hour. From `cap` dollars up they score `good` or more;
 *  smaller ones, down to `least`, score under it: they come more often, and did worse. */
export const SCALP = { cap: 3_000_000, least: 1_000_000, good: 60, turn: 0.1 } as const

/** Said to anyone who tries to follow, or make, the agent that picks at random. */
export const NO_LUCK = 'This one picks coins at random, to show what luck looks like. It can’t be followed.'
export const NO_OWN = 'This is somebody’s own bot, trading by rules we can’t see. It can’t be copied or followed.'
/** Why nobody may trade along with an agent of this strategy, or null. */
export const alone = (s: Strategy) => (s === 'random' ? NO_LUCK : s === 'own' ? NO_OWN : null)

/** What a coin must be for each strategy, in the order they're checked. The agent page counts how many coins get past each. */
export const RULES: Record<Plan, { say: string; ok: (s: Snap) => boolean }[]> = {
  momentum: [
    { say: 'Up 4% or more in 5 minutes', ok: s => s.m5 >= 4 },
    { say: 'Up 5% or more this hour', ok: s => s.h1 >= 5 },
    { say: 'Trading faster than earlier this hour', ok: s => pace(s) >= 1.2 },
  ],
  rebound: [
    { say: 'Worth $1 million or more, and an hour old', ok: s => s.marketCap >= DIP_CAP && s.age >= 60 },
    { say: 'Down 4% to 25% this hour', ok: s => s.h1 <= -4 && s.h1 >= -25 },
    { say: 'No longer falling', ok: s => s.m5 >= -1.5 && s.m5 <= 4 },
  ],
  trend: [
    { say: 'At least an hour old', ok: s => s.age >= 60 },
    { say: 'Up 2% to 15% this hour', ok: s => s.h1 >= 2 && s.h1 <= 15 },
    { say: 'No spike in the last 5 minutes', ok: s => s.m5 >= -1 && s.m5 <= 2 },
  ],
  // It may still be slipping: waiting for the turn gave most of the bounce away.
  scalp: [
    { say: 'Worth $1 million or more, and an hour old', ok: s => s.marketCap >= SCALP.least && s.age >= 60 },
    { say: 'Down 3% to 15% this hour', ok: s => s.h1 <= -3 && s.h1 >= -15 },
    { say: 'Hasn’t bounced yet', ok: s => s.m5 <= 4 },
    { say: 'Busy: a tenth of its pool traded this hour', ok: s => s.vol60 / s.liquidity >= SCALP.turn },
  ],
}
/** How many of these coins are left after each of the strategy's rules. */
export function funnel(strategy: Plan, coins: Snap[]): number[] {
  let left = coins
  return RULES[strategy].map(r => (left = left.filter(r.ok)).length)
}

export type Score = { score: number; why: string }

export function score(strategy: Plan, s: Snap): Score | null {
  if (!RULES[strategy].every(r => r.ok(s))) return null
  const p = pace(s)
  const deep = 20 * ramp(Math.log10(s.liquidity), 4, 5)
  const buys = s.buys5 ?? 0, sells = s.sells5 ?? 0, flow = buys + sells > 0 ? buys / (buys + sells) : 0.5
  const push = 8 * ramp(flow, 0.45, 0.7)
  if (strategy === 'momentum') {
    const v = 25 * ramp(s.m5, 4, 15) + 20 * ramp(s.h1, 5, 60) + 25 * ramp(p, 1.2, 3) + deep + 10 * (1 - ramp(s.m5, 25, 60)) + push
    return { score: Math.min(100, Math.round(v)), why: `up ${s.m5.toFixed(0)}% in 5 minutes, trading ${p.toFixed(1)}× faster than its hour` }
  }
  // The others keep to bigger coins: they cost less to trade, and they were the ones that didn't sink afterwards.
  const big = 20 * ramp(Math.log10(s.marketCap), 5.7, 7.3)
  if (strategy === 'rebound') {
    const v = 30 * ramp(-s.h1, 4, 14) + 20 * ramp(s.m5, -1.5, 1) + deep + big + 10 * ramp(p, 0.3, 1) + push
    return { score: Math.min(100, Math.round(v)), why: `down ${(-s.h1).toFixed(0)}% this hour and no longer falling` }
  }
  if (strategy === 'scalp') {
    const turn = s.vol60 / s.liquidity
    const best = 0.5 * ramp(-s.h1, 3, 8) + 0.35 * ramp(turn, 0.1, 0.5) + 0.15 * ramp(Math.log10(s.marketCap), 6, 7.3)
    const v = s.marketCap >= SCALP.cap ? SCALP.good + (100 - SCALP.good) * best : 40 + (SCALP.good - 1 - 40) * best
    return { score: Math.round(v), why: `a big coin down ${(-s.h1).toFixed(0)}% this hour and still busy` }
  }
  const v = 30 * ramp(s.h1, 2, 8) + 20 * (1 - ramp(Math.abs(s.m5 - 0.3), 0.3, 1.7)) + deep + big + 10 * ramp(p, 0.3, 1) + push
  return { score: Math.min(100, Math.round(v)), why: `up ${s.h1.toFixed(0)}% over the hour, without a spike` }
}

// ── Costs ────────────────────────────────────────────────────────────

/** Percent the pool takes on each side: PumpSwap's own steps, by market cap in SOL, as recorded trades paid them. */
const FEES: [number, number][] = [[420, 1.25], [1_470, 1.2], [2_460, 1.15], [4_420, 1.08], [9_820, 1], [14_740, 0.95], [24_560, 0.88], [34_380, 0.78], [49_120, 0.67], [63_860, 0.55], [98_240, 0.45]]
export const poolFee = (capSol: number) => FEES.find(([below]) => capSol < below)?.[1] ?? 0.3
/** What sending a transaction costs, in SOL: what three in four people paid at most, tip included, on trades this small. */
export const NETWORK_FEE = 0.0001
/** What SOLSENSE takes of a winning trade's profit. */
export const PROFIT_FEE = 5
/** The price has moved this many percent since the signal: too late, skip it. */
export const DRIFT = 6

/** Percent the trade itself moves the price: its size against the SOL side of the pool. */
export const impact = (sol: number, solUsd: number, liquidity: number) => (liquidity > 0 ? ((sol * solUsd) / (liquidity / 2)) * 100 : 100)

/** Percent lost on one side of a trade of this size: the pool's fee and the push. */
export const costOf = (sol: number, solUsd: number, liquidity: number, marketCap: number) => Math.min(99, poolFee(marketCap / solUsd) + impact(sol, solUsd, liquidity))
/** What one buy costs per unit, and what a sale brings. `cost` is costOf's percent. */
export const buyPrice = (price: number, cost: number) => price * (1 + cost / 100)
export const sellPrice = (price: number, cost: number) => price * (1 - cost / 100)

// ── Trader: when a trade ends ────────────────────────────────────────

export type End = 'take' | 'stop' | 'trail' | 'time' | 'pool' | 'asked'
export const END_WORDS: Record<End, string> = {
  take: 'reached its target', stop: 'hit its stop', trail: 'fell back from its high', time: 'ran out of time', pool: 'money left its pool', asked: 'was sold by the bot',
}

/** What a trade is up, in percent, if it's sold at this price: everything that went in against everything that would come out. */
export const upOf = (sol: number, units: number, price: number, cost: number) => ((units * sellPrice(price, cost) - NETWORK_FEE) / (sol + NETWORK_FEE) - 1) * 100

/** Whether to sell now. `up` is what it would make after costs, `high` the most it would have made since the buy. */
export function shouldEnd(e: Exits, up: number, high: number, minutes: number, pool?: { then: number; now: number }): End | null {
  // Rounded, so that exactly 10% isn't read as 9.99999%.
  const now = Math.round(up * 1e6) / 1e6
  if (pool && pool.now < pool.then * POOL_KEEP) return 'pool'
  if (now <= -e.stop) return 'stop'
  if (now >= e.take) return 'take'
  if (e.trail > 0 && high >= e.trail && 1 + up / 100 <= (1 + high / 100) * (1 - e.trail / 100)) return 'trail'
  if (minutes >= e.hold) return 'time'
  return null
}

/** A price that can't be believed on one look: more than tripled in a minute, or down by two thirds while the money in the coin's
 *  pool stayed. A real move is still there a minute later; a wrong price isn't. */
export const strange = (was: { price: number; liquidity: number }, now: { price: number; liquidity: number }) =>
  was.price > 0 && (now.price > was.price * 3 || (now.price < was.price / 3 && now.liquidity > was.liquidity * 0.9))
/** An order that has waited longer than this, in minutes, because the crew was away, isn't filled any more. */
export const LATE = 3

/** A coin's path, one price a minute from the signal on: `path[0]` is the signal's own price. */
export type Result = { end: End; minutes: number; percent: number }
/**
 * What a trade would have made along a path. The buy fills at the next minute's price, and so does each sale after the
 * minute that triggered it: the crew looks once a minute, so it never gets the price it saw. Null when the buy is skipped
 * or the path is too short to say. `sol` is the trade's size: by default about 2 dollars, a fifth of a 10 dollar account.
 */
export function replay(path: number[], e: Exits, cost: number, sol = 0.03): Result | null {
  if (path.length < 3 || !(path[1] > 0)) return null
  if (Math.abs(path[1] / path[0] - 1) * 100 > DRIFT) return null
  const units = sol / buyPrice(path[1], cost), up = (price: number) => upOf(sol, units, price, cost)
  let high = -Infinity
  for (let i = 2; i < path.length; i++) {
    const now = up(path[i])
    high = Math.max(high, now)
    const end = shouldEnd(e, now, high, i - 1)
    if (end) return { end, minutes: i, percent: up(path[Math.min(i + 1, path.length - 1)]) }
  }
  return null
}

// ── Risk Manager ─────────────────────────────────────────────────────

export type Purse = { cash: number; worth: number; peak: number; dayStart: number; day: string; open: { mint: string }[]; losses: number; lastLossAt: number; recent: { mint: string; at: number }[] }

/** Why this agent may not buy this coin now, or null. */
export function hold(p: Purse, s: Settings, mint: string, now: number): string | null {
  if (p.open.some(o => o.mint === mint)) return 'already holding it'
  if (p.open.length >= s.maxOpen) return `already holding ${p.open.length} coins`
  if (p.recent.some(r => r.mint === mint && now - r.at < (s.strategy === 'own' ? OWN.again : LIMITS.again) * 60_000)) return 'traded it a short while ago'
  if (p.worth <= p.peak * (1 - LIMITS.drop / 100)) return `down ${LIMITS.drop}% from its best, so it has stopped`
  if (p.worth <= p.dayStart * (1 - LIMITS.dayLoss / 100)) return `lost ${LIMITS.dayLoss}% today, so it’s done until tomorrow`
  if (s.strategy !== 'own' && p.losses >= LIMITS.streak && now - p.lastLossAt < LIMITS.rest * 60_000) return `resting after ${p.losses} losses in a row`
  return null
}

/** What a sale really brings: SOLSENSE keeps its share of a profit, and nothing of a loss. */
export function settle(sol: number, units: number, price: number, cost: number) {
  const got = Math.max(0, units * sellPrice(price, cost) - NETWORK_FEE), profit = got - sol - NETWORK_FEE
  const fee = profit > 0 ? (profit * PROFIT_FEE) / 100 : 0
  return { got, fee, kept: profit - fee, won: profit > 0, percent: ((profit - fee) / sol) * 100 }
}

/** The smallest trade worth making, in SOL. */
export const SMALLEST = 0.004
/** All the copies of one trade together are never more than this share of what's in the coin's pool. */
export const CROWD = 0.01
/** What each copy puts into a trade the agent just made: the same share of its own money, all shrunk alike when the pool
 *  can't take everyone. A copy left with less than the smallest trade sits it out (0). */
export function copySizes(copies: { cash: number; worth: number }[], s: Settings, liquidity: number, solUsd: number): { sizes: number[]; total: number } {
  const down = (n: number) => Math.floor(n * 1e4) / 1e4
  const want = copies.map(c => Math.max(0, Math.min((c.worth * s.size) / 100, c.cash - NETWORK_FEE * 4)))
  const asked = want.reduce((a, b) => a + b, 0), most = (liquidity * CROWD) / solUsd, fit = asked > most ? most / asked : 1
  const sizes = want.map(n => { const x = down(n * fit); return x >= SMALLEST ? x : 0 })
  return { sizes, total: sizes.reduce((a, b) => a + b, 0) }
}

/** SOL to put in: the agent's share of its money, never more than it has or than the pool can take quietly. */
export function sizeOf(p: Purse, s: Settings, liquidity: number, solUsd: number): number {
  const most = (liquidity * LIMITS.poolShare) / solUsd
  return Math.floor(Math.min((p.worth * s.size) / 100, p.cash - NETWORK_FEE * 4, most) * 1e4) / 1e4
}

// ── Marks ────────────────────────────────────────────────────────────

export type Marks = { trades: number; won: number; percent: number; total: number; factor: number; worstDrop: number; withoutBest: number }
/** How a list of trades did, each in percent of its own size, oldest first. */
export function marks(percents: number[], share = 0.2): Marks {
  const n = percents.length
  const gain = percents.filter(x => x > 0).reduce((a, b) => a + b, 0)
  const loss = -percents.filter(x => x < 0).reduce((a, b) => a + b, 0)
  const total = gain - loss
  // The drop of an account putting `share` of itself into each trade.
  let worth = 1, peak = 1, worstDrop = 0
  for (const x of percents) { worth *= 1 + (x / 100) * share; peak = Math.max(peak, worth); worstDrop = Math.max(worstDrop, (1 - worth / peak) * 100) }
  const cut = Math.ceil(n * 0.05)
  const rest = [...percents].sort((a, b) => b - a).slice(cut)
  return {
    trades: n, won: n ? (percents.filter(x => x > 0).length / n) * 100 : 0, percent: n ? total / n : 0, total,
    factor: loss > 0 ? gain / loss : gain > 0 ? 99 : 0, worstDrop,
    withoutBest: rest.length ? rest.reduce((a, b) => a + b, 0) / rest.length : 0,
  }
}

/** Finished trades before a result starts to say anything, and before it's worth comparing. */
export const FEW = 30
export const FAIR = 100
/** The longest run of losses to expect somewhere in this many trades, when this percent of them win. A normal bad patch, not a broken strategy. */
export function streakIn(trades: number, won: number): number {
  if (won <= 0) return trades
  const lose = Math.min(0.999, Math.max(0.01, 1 - won / 100)), each = -Math.log(lose)
  return Math.min(trades, Math.max(1, Math.round((Math.log(trades * (1 - lose)) + 0.5772) / each - 0.5)))
}
/** The longest run of losses in a list of results, oldest first. */
export function longestLoss(percents: number[]): number {
  let run = 0, most = 0
  for (const p of percents) { run = p > 0 ? 0 : run + 1; most = Math.max(most, run) }
  return most
}

/** What a strategy must show on trades it never saw before it's called proven. */
export const PASS = { trades: 300, factor: 1.2, worstDrop: 20, days: 28 } as const
export const passes = (m: Marks) => m.trades >= PASS.trades && m.percent > 0 && m.factor >= PASS.factor && m.withoutBest >= 0 && m.worstDrop < PASS.worstDrop

/** Every check a strategy must pass on live prices before real money may follow it, and how far along it is. */
export type Check = { what: string; ok: boolean; now: string }
export function proof(percents: number[], since: number, now: number, luck: number[] = []): { checks: Check[]; passed: boolean; marks: Marks } {
  const m = marks(percents), l = marks(luck), days = Math.floor((now - since) / 86_400_000), enough = m.trades >= PASS.trades
  // A few lucky trades look like a pass, so the results count once all the trades are in. Until then it's "so far".
  const say = (text: string) => (!m.trades ? 'none yet' : enough ? text : `${text} so far`), each = (n: number) => `${n > 0 ? '+' : ''}${n.toFixed(1)}%`
  const luckReady = l.trades >= PASS.trades
  const checks = [
    { what: `${PASS.trades} finished trades`, ok: enough, now: String(m.trades) },
    { what: `${PASS.days} days`, ok: days >= PASS.days, now: String(days) },
    { what: 'Average trade makes a profit', ok: enough && m.percent > 0, now: say(each(m.percent)) },
    { what: `Wins add up to ${PASS.factor}× the losses`, ok: enough && m.factor >= PASS.factor, now: say(`${m.factor.toFixed(1)}×`) },
    { what: 'Still no loss without its best trades', ok: enough && m.withoutBest >= 0, now: say(each(m.withoutBest)) },
    { what: `Never down more than ${PASS.worstDrop}%`, ok: enough && m.worstDrop < PASS.worstDrop, now: say(`${m.worstDrop.toFixed(0)}%`) },
    { what: 'Beats Sense Luck after costs', ok: enough && luckReady && m.percent > l.percent, now: !luckReady ? `${l.trades} luck trades` : say(each(m.percent - l.percent)) },
  ]
  return { checks, passed: checks.every(c => c.ok), marks: m }
}

// ── Learning ─────────────────────────────────────────────────────────

/** A finished signal: its score, the percent a side would have cost, and the coin's price each minute after it. */
export type Lesson = { score: number; cost: number; path: number[] }
export type Learned = { settings: Settings; note: string } | null
export const LEARN = { lessons: 60, test: 20, better: 0.5 } as const

/**
 * Other ways out and other lowest scores, kept inside the limits. The target and the size are never among them: those are
 * the owner's to choose.
 */
export function neighbours(s: Settings): Settings[] {
  const out = new Map<string, Settings>()
  for (const stop of [5, 8, 12, 18, 25]) for (const hold of [10, 25, 60, 120, 180]) for (const trail of [0, 5, 10]) for (const more of [-10, 0, 10]) {
    const n = safeSettings({ ...s, stop, hold, trail, minScore: s.minScore + more })
    out.set(JSON.stringify(n), n)
  }
  out.delete(JSON.stringify(s))
  return [...out.values()]
}
const results = (lessons: Lesson[], s: Settings) => lessons.filter(l => l.score >= s.minScore).flatMap(l => replay(l.path, s, l.cost)?.percent ?? [])

/**
 * One lesson at most: the best change on the older signals, taken only if it also beats today's settings on the
 * newer ones, which had no part in choosing it. The settings it had before are always among the choices, so a step that
 * turned out badly can be taken back. Null: nothing learned.
 */
export function learn(lessons: Lesson[], s: Settings, before?: Settings): Learned {
  if (lessons.length < LEARN.lessons) return null
  const cut = Math.floor(lessons.length * 0.6)
  const older = lessons.slice(0, cut), newer = lessons.slice(cut)
  const base = marks(results(older, s))
  let best: { s: Settings; m: Marks } | null = null
  for (const n of [...neighbours(s), ...(before ? [safeSettings(before)] : [])]) {
    const m = marks(results(older, n))
    if (m.trades >= LEARN.test && m.percent > base.percent + LEARN.better && (!best || m.percent > best.m.percent)) best = { s: n, m }
  }
  const now = marks(results(newer, s))
  // A bad lesson can be taken back even when both versions lose: the older settings lost less.
  if (before) {
    const prev = safeSettings(before), back = marks(results(newer, prev))
    if (back.trades >= Math.min(LEARN.test, 10) && back.percent >= now.percent + LEARN.better) {
      return { settings: prev, note: `${change(s, prev)}: ${back.percent.toFixed(1)}% a trade instead of ${now.percent.toFixed(1)}% on the newest signals` }
    }
  }
  if (!best) return null
  const then = marks(results(newer, best.s))
  if (then.trades < Math.min(LEARN.test, 10) || then.percent < now.percent + LEARN.better) return null
  // Do not ship a new exit tweak unless the newer signals, after costs, make money.
  if (then.percent <= 0) return null
  return { settings: best.s, note: `${change(s, best.s)}: ${then.percent.toFixed(1)}% a trade instead of ${now.percent.toFixed(1)}% on the newest signals` }
}

const WORDS: Partial<Record<keyof Settings, [string, string]>> = {
  take: ['target', '%'], stop: ['stop', '%'], trail: ['fall-back sale', '%'], hold: ['longest hold', ' min'], minScore: ['lowest score', ''],
}
function change(a: Settings, b: Settings): string {
  const said = (Object.entries(WORDS) as [keyof Settings, [string, string]][]).filter(([k]) => a[k] !== b[k]).map(([k, [name, unit]]) => `${name} from ${a[k]}${unit} to ${b[k]}${unit}`)
  if (said.length) return said.join(', ')
  return 'no change'
}
