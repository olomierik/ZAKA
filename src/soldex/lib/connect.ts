// The private link a person gives their own AI. It's made here, in the browser, and SOLSENSE only ever gets its
// fingerprint (convex/lib/connector.ts), so it can be shown once and never again.
import { fingerprint } from '../../../convex/lib/connector'

export type BotKey = { key: string; link: string; hash: string }
/** The key to one outside bot's wallet, and the same thing as a link for AI apps. */
export async function newBotKey(): Promise<BotKey> {
  const key = btoa(String.fromCharCode(...crypto.getRandomValues(new Uint8Array(32)))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')
  return { key, link: `${base()}/mcp?key=${key}`, hash: await fingerprint(key) }
}
/** The same, as a person's link to all their agents. */
export const newLink = newBotKey

/** On the site Netlify passes /mcp on to Convex (netlify.toml). Anywhere else, the test copy's own address. */
function base() { return location.hostname === 'arcsense.site' ? location.origin : String(import.meta.env.VITE_CONVEX_URL).replace(/\.cloud$/, '.site') }
/** Where bots knock (convex/bots.ts). */
export const BOT_DOOR = `${base()}/bot/`
