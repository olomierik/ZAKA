// What each strategy starts with, and how it did on recorded trades it had no part in choosing. From
//   bun scripts/backtest-agents.ts <folder> --search
// on every trade of 15 October 2026 (pumpdata.fun's free day, CC BY 4.0): settings picked on half the coins, judged on the rest.
import type { Settings, Strategy } from './agents'

export const DEFAULTS: Record<Strategy, Settings> = {
  momentum: { strategy: 'momentum', take: 10, stop: 5, trail: 5, hold: 10, minScore: 40, size: 20, maxOpen: 4 },
  rebound: { strategy: 'rebound', take: 10, stop: 25, trail: 5, hold: 180, minScore: 40, size: 20, maxOpen: 4 },
  trend: { strategy: 'trend', take: 10, stop: 25, trail: 0, hold: 40, minScore: 60, size: 20, maxOpen: 4 },
}

/** Trades, percent won, percent a trade after costs, and profit factor. None passes (PASS in agents.ts). Dip rebound's gain is
 *  on 76 trades, and its million dollar floor was picked after seeing both halves: a lead for the live test, not proof. */
export const RECORD: Record<Strategy, { trades: number; won: number; percent: number; factor: number }> = {
  momentum: { trades: 304, won: 38, percent: -4.57, factor: 0.52 },
  rebound: { trades: 76, won: 46, percent: 1.52, factor: 1.49 },
  trend: { trades: 206, won: 31, percent: -2.06, factor: 0.54 },
}
export const TESTED_ON = { trades: 21_801_882, day: '15 October 2026' }
