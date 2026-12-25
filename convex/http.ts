import { httpRouter } from 'convex/server'
import { receive } from './connector'

const http = httpRouter()
// A person's own AI, through their private link (connector.ts). On the site it's arcsense.site/mcp?key=…, passed on by Netlify.
for (const method of ['POST', 'GET', 'DELETE'] as const) http.route({ path: '/mcp', method, handler: receive })
export default http
