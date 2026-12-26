// Who may sign in: people with a session from SOLSENSE's app at Privy. The app id is public (src/soldex/lib/account.ts
// has the same one). Convex checks each session's signature against Privy's published keys, and that it is for this app.
import type { AuthConfig } from 'convex/server'

const APP = 'cmy1c5s7k011v0hjyoz2px0nf'

export default {
  providers: [{ type: 'customJwt', applicationID: APP, issuer: 'privy.io', jwks: `https://auth.privy.io/api/v1/apps/${APP}/jwks.json`, algorithm: 'ES256' }],
} satisfies AuthConfig
