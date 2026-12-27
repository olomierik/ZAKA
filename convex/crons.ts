import { cronJobs } from 'convex/server'
import { internal } from './_generated/api'

const crons = cronJobs()
crons.interval('sweep the market cache', { hours: 1 }, internal.market.sweep, {})
crons.interval('sweep old launchpad origins', { hours: 6 }, internal.launches.sweep, {})
crons.interval('read SOL Finder claims from Solana', { minutes: 15 }, internal.stats.readClaims, {})
// The older Solana agents retired on 26 December 2026, so the timers that ran them, learned from them and counted their
// tournament are gone (git show 4ec814d:convex/crons.ts). This one stays: nothing real may ever be left unwatched.
crons.interval('look after real agent trades', { minutes: 30 }, internal.live.watch, {})
crons.interval('sweep the old agent log', { hours: 6 }, internal.agents.sweep, {})
crons.interval('see what became of checked coins', { minutes: 10 }, internal.check.follow, {})
crons.interval('check new coins by ourselves', { minutes: 30 }, internal.check.sample, {})
crons.interval('run the seven agents', { minutes: 10 }, internal.desk.tick, {})
// As each quarter opens, and again in case that one failed. It stops at once when nobody's robot is on this pace.
crons.cron('the practice pace, every 15 minutes', '0,2,15,17,30,32,45,47 * * * *', internal.fast.tick, {})
// Coins open at midnight UTC, currencies at midnight in London, US indexes at 13:30 or 14:30.
crons.cron('the practice pace, more markets', '4,34 * * * *', internal.wide.tick, {})
// Gold's five-minute candles, a little after they finish. It stops at once while gold is shut.
crons.cron('gold by the hour', '6,21,36,51 * * * *', internal.gold.tick, {})
crons.interval('look for payments nobody finished', { hours: 4 }, internal.plan.sweep, {})
crons.interval('watch real crypto trades', { minutes: 5 }, internal.coins.watch, {})
export default crons
