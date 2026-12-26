// What each strategy starts with, and how it did on recorded trades it had no part in choosing. From
//   bun scripts/backtest-agents.ts <folder> --search
// on every trade of 15 October 2026 (pumpdata.fun's free day, CC BY 4.0): settings picked on half the coins, judged on the rest.
import { SCALP, type Plan, type Settings, type Strategy } from './agents'

export const DEFAULTS: Record<Strategy, Settings> = {
  momentum: { strategy: 'momentum', take: 10, stop: 5, trail: 5, hold: 10, minScore: 40, size: 20, maxOpen: 4 },
  rebound: { strategy: 'rebound', take: 10, stop: 25, trail: 5, hold: 180, minScore: 40, size: 20, maxOpen: 4 },
  trend: { strategy: 'trend', take: 10, stop: 25, trail: 0, hold: 40, minScore: 60, size: 20, maxOpen: 4 },
  // A tight stop or a short hold turned this one into a loss: these coins often dip further before they bounce.
  scalp: { strategy: 'scalp', take: 15, stop: 25, trail: 0, hold: 180, minScore: SCALP.good, size: 20, maxOpen: 4 },
  // Pure luck gets middling exits and the same size and limits. The fairer test is in agentProof: random coins sold by each strategy's own rules.
  random: { strategy: 'random', take: 10, stop: 25, trail: 0, hold: 60, minScore: 40, size: 20, maxOpen: 4 },
  // A bot from outside sells when it says so. Only the size and the number of coins are read, as the most it may do.
  own: { strategy: 'own', take: 200, stop: 40, trail: 0, hold: 180, minScore: 40, size: 30, maxOpen: 5 },
}

/** Trades, percent won, percent a trade after costs, and profit factor. None passes (PASS in agents.ts). Dip rebound's gain is
 *  on 76 trades, and its million dollar floor was picked after seeing both halves: a lead for the live test, not proof.
 *  Quick scalp was found by searching that same day, so both halves are counted together (+3.0% and +6.9%): only a lead too. */
export const RECORD: Record<Plan, { trades: number; won: number; percent: number; factor: number }> = {
  momentum: { trades: 304, won: 38, percent: -4.57, factor: 0.52 },
  rebound: { trades: 76, won: 46, percent: 1.52, factor: 1.49 },
  trend: { trades: 206, won: 31, percent: -2.06, factor: 0.54 },
  scalp: { trades: 32, won: 59, percent: 4.74, factor: 2.74 },
}
/** Slower rules on bigger coins, tested and left out (docs/SOLDEX.md, "Slower strategies"). */
export const SLOW = { coins: 28, rules: 152, since: 2023 }
/** Changing strategy with the market's mood (reports of 25 December 2026): percent a trade in SOL, each quarter traded unseen. */
export const MOOD_TEST = { since: 2024, switching: -2.36, staying: -1.53 }
export const TESTED_ON = { trades: 21_801_882, day: '15 October 2026' }
