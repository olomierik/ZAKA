// What each strategy starts with, and how it did on recorded trades it had no part in choosing. From
//   bun scripts/backtest-agents.ts <folder> --search
// on every trade of 15 October 2026 (pumpdata.fun's free day, CC BY 4.0): settings picked on half the coins, judged on the rest.
import type { Settings, Strategy } from './agents'

export const DEFAULTS: Record<Strategy, Settings> = {
  momentum: { strategy: 'momentum', take: 15, stop: 25, trail: 12, hold: 15, minScore: 40, size: 5, maxOpen: 3 },
  rebound: { strategy: 'rebound', take: 15, stop: 25, trail: 0, hold: 240, minScore: 40, size: 5, maxOpen: 3 },
  trend: { strategy: 'trend', take: 15, stop: 25, trail: 0, hold: 45, minScore: 60, size: 5, maxOpen: 3 },
}

/** Trades, percent won, percent a trade after costs, and profit factor. None passes (PASS in agents.ts). */
export const RECORD: Record<Strategy, { trades: number; won: number; percent: number; factor: number }> = {
  momentum: { trades: 304, won: 41, percent: -5.09, factor: 0.56 },
  rebound: { trades: 247, won: 52, percent: -1.14, factor: 0.87 },
  trend: { trades: 205, won: 36, percent: -1.73, factor: 0.61 },
}
export const TESTED_ON = { trades: 21_801_882, day: '15 October 2026' }
