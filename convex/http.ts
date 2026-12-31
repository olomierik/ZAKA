import { httpRouter } from 'convex/server'
import { door } from './bots'
import { receive } from './connector'
import { door as robot } from './robot'
import { door as scalper } from './scalper'

const http = httpRouter()
// A person's own AI, through their private link (connector.ts). On the site it's arcsense.site/mcp?key=…, passed on by Netlify.
for (const method of ['POST', 'GET', 'DELETE'] as const) http.route({ path: '/mcp', method, handler: receive })
// Somebody's own trading bot, with its key in a header (bots.ts). On the site it's arcsense.site/bot/wallet and so on.
for (const method of ['GET', 'POST'] as const) http.route({ pathPrefix: '/bot/', method, handler: door })
// The SOLSENSE robot in somebody's own MT5, with its key in a header (robot.ts). On the site it's arcsense.site/ea.
http.route({ path: '/ea', method: 'POST', handler: robot })
// The gold scalper in somebody's own MT5 demo (scalper.ts). On the site it's arcsense.site/scalper-ea.
http.route({ path: '/scalper', method: 'POST', handler: scalper })
export default http
