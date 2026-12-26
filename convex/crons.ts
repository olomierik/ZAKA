import { cronJobs } from 'convex/server'
import { internal } from './_generated/api'

const crons = cronJobs()
crons.interval('sweep the market cache', { hours: 1 }, internal.market.sweep, {})
crons.interval('sweep old launchpad origins', { hours: 6 }, internal.launches.sweep, {})
crons.interval('read SOL Finder claims from Solana', { minutes: 5 }, internal.stats.readClaims, {})
crons.interval('run the agents for a minute', { minutes: 1 }, internal.agents.run, {})
crons.interval('look after real agent trades', { minutes: 1 }, internal.live.watch, {})
crons.interval('read how agent signals turned out', { minutes: 30 }, internal.agents.readSeen, {})
crons.interval('ask how the rest turned out', { minutes: 10 }, internal.agents.readCalls, {})
crons.daily('the agents learn', { hourUTC: 0, minuteUTC: 20 }, internal.agents.review, {})
crons.interval('sweep the old agent log', { hours: 6 }, internal.agents.sweep, {})
crons.interval('count the weekly tournament', { minutes: 5 }, internal.tournament.count, {})
crons.interval('see what became of checked coins', { minutes: 10 }, internal.check.follow, {})
crons.interval('check new coins by ourselves', { minutes: 30 }, internal.check.sample, {})
crons.interval('run the seven agents', { minutes: 10 }, internal.desk.tick, {})
// As each quarter opens, and again in case that one failed. It stops at once when nobody's robot is on this pace.
crons.cron('the practice pace, every 15 minutes', '0,2,15,17,30,32,45,47 * * * *', internal.fast.tick, {})
// Coins open at midnight UTC, currencies at midnight in London, US indexes at 13:30 or 14:30.
crons.cron('the practice pace, more markets', '4,34 * * * *', internal.wide.tick, {})
crons.interval('look for payments nobody finished', { hours: 4 }, internal.plan.sweep, {})
crons.interval('watch real crypto trades', { minutes: 5 }, internal.coins.watch, {})
export default crons
