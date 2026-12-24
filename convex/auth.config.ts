// Who may sign in: people with a session from SOLSENSE's Clerk app. CLERK_FRONTEND_API_URL is set on each Convex
// deployment (Clerk dashboard > Integrations > Convex shows it).
export default {
  providers: [{ domain: process.env.CLERK_FRONTEND_API_URL!, applicationID: 'convex' }],
}