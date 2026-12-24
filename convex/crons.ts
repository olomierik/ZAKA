import { cronJobs } from 'convex/server'
import { internal } from './_generated/api'

const crons = cronJobs()
crons.interval('sweep the market cache', { hours: 1 }, internal.market.sweep, {})
crons.interval('sweep old launchpad origins', { hours: 6 }, internal.launches.sweep, {})
export default crons
