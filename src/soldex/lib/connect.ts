// The private link a person gives their own AI. It's made here, in the browser, and SOLSENSE only ever gets its
// fingerprint (convex/lib/connector.ts), so it can be shown once and never again.
import { fingerprint } from '../../../convex/lib/connector'

export async function newLink(): Promise<{ link: string; hash: string }> {
  const secret = btoa(String.fromCharCode(...crypto.getRandomValues(new Uint8Array(32)))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')
  return { link: `${base()}/mcp?key=${secret}`, hash: await fingerprint(secret) }
}

/** On the site Netlify passes /mcp on to Convex (netlify.toml). Anywhere else, the test copy's own address. */
const base = () => (location.hostname === 'arcsense.site' ? location.origin : String(import.meta.env.VITE_CONVEX_URL).replace(/\.cloud$/, '.site'))
