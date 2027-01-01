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
// The strategy lab (convex/lab.ts and labRun.ts): paper money only. Times are UTC; Dar es Salaam is 3 hours ahead.
crons.cron('strategy lab: scan the market', '5 */2 * * *', internal.labRun.scan, {})
crons.cron('strategy lab: test the inbox', '35 */2 * * *', internal.labRun.test, { sunday: false })
crons.cron('strategy lab: paper trading', '1,11,21,31,41,51 * * * *', internal.lab.paper, {})
crons.cron('strategy lab: hourly review', '55 * * * *', internal.lab.review, {})
crons.cron('strategy lab: 01:00, the day summarized', '0 22 * * *', internal.lab.summary, {})
crons.cron('strategy lab: Sunday 02:00, three ideas', '0 23 * * 6', internal.lab.ideas, {})
crons.cron('strategy lab: Sunday 04:00, red team', '0 1 * * 0', internal.labRun.test, { sunday: true })
crons.cron('strategy lab: 07:00, the brief', '0 4 * * *', internal.lab.brief, {})
export default crons
