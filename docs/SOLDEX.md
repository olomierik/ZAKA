# SOLDEX: setup, launch and the move from Railway and Supabase

SOLDEX is a live Solana coin screener. The page is in `src/soldex`, the backend is Convex functions in `convex`, and
sign-in is Clerk. It uses no Railway service and no Supabase project.

| File | What |
|---|---|
| `convex/market.ts` | The board (one shared document, refreshed at most every 45 seconds while someone has SOLDEX open), coin pages, search, candles and trades |
| `convex/lib/market.ts` | Reading market data and ranking coins; tested by `bun scripts/test-soldex.ts` |
| `convex/watchlist.ts` | Signed-in people's watchlists |
| `convex/settings.ts` | The official token's address |
| `convex/auth.config.ts` | Which Clerk app may sign people in |

Data comes from DexScreener's and GeckoTerminal's public APIs. "Trade on Jupiter" opens Jupiter; SOLDEX never touches a
wallet and takes no fee.

## Run it on this computer

Two terminals. The first runs the backend, the second the page at http://localhost:5173.

```powershell
npx convex dev
```

```powershell
bun run dev
```

`.env.local` holds `VITE_CONVEX_URL` (written by Convex) and `VITE_CLERK_PUBLISHABLE_KEY`.

## The official token

Set it, with no deploy needed (add `--prod` for the live site; an empty address takes it down):

```powershell
npx convex run settings:setOfficialToken '{\"mint\":\"TOKEN_ADDRESS\"}'
```

The address then appears on the landing page, "Token" in the menu opens its page, and that page carries an "Official
SOLDEX token" badge.

## Launch

1. **Convex:** done on 2026-12-24. The project is `soldex` in the `godvil-consult` team, with the backend on its
   development deployment, `intent-puffin-826`. The production deployment is empty until the first launch.
2. **Convex variables,** on the production deployment (development already has the first): `CLERK_FRONTEND_API_URL` (required: deploys fail without it) and
   `COINGECKO_API_KEY` (optional).
3. **Clerk:** a production instance on the site's own domain, with its Convex integration turned on. Its sign-in script
   comes from `https://clerk.<domain>`: add that to `script-src` and `frame-src` in `netlify.toml`.
4. **Netlify variables:** `CONVEX_DEPLOY_KEY` (secret, from the Convex production deployment) and
   `VITE_CLERK_PUBLISHABLE_KEY`.
5. Merge to `main`. **Netlify then replaces the site now at arcsense.site with SOLDEX.**

## Every old key, and where it goes

Names only: values stay in Railway, Supabase and Netlify until the owner moves them. In the Convex dashboard, Settings →
Environment Variables accepts several `NAME=value` lines pasted at once.

### Moves to Convex

| Key | Why |
|---|---|
| `COINGECKO_API_KEY` | Charts and trades get their own rate limit. **Set it before launch:** the free limit is a handful of calls a minute, and Convex's cloud shares its address with other apps, so it was refused on the first try (2026-12-24). Visitors' browsers then ask GeckoTerminal themselves, which softens it but doesn't replace the key |

### Replaced: nothing to move

| Old key | Replaced by |
|---|---|
| `DATABASE_URL`, `REDIS_URL`, `REDIS_PUBSUB` | Convex's own database and live updates |
| `SUPABASE_URL`, `SUPABASE_SECRET_KEY`, `SUPABASE_SERVICE_ROLE_KEY`, `SUPABASE_ANON_KEY`, `VITE_SUPABASE_*` | Convex |
| `ARCDEX_SESSION_SECRET`, `AUTH_SECRET`, `JWT_SECRET`, `PRIVY_APP_ID`, `VITE_PRIVY_APP_ID` | Clerk |
| `WS_ALLOWED_ORIGINS`, `TRUST_PROXY`, `LOG_LEVEL`, `METRICS_TOKEN`, `ENGINE_ROLE`, `PORT`, `SITE_*`, `VITE_ARCDEX_WS_URL` | Convex runs the servers |

### Only for features SOLDEX doesn't have

Copying a secret nothing reads only adds a place it can leak from. Move these if the feature is ever rebuilt.

| Feature | Keys |
|---|---|
| Card deposits | `MOONPAY_*`, `CIRCLE_*`, `ENTITY_SECRET`, `ONRAMP_*` |
| Fees on Solana swaps | `JUP_REFERRAL_ACCOUNT`, `VITE_JUP_REFERRAL_ACCOUNT`, `JUPITER_API_KEY` |
| Email and push alerts | `RESEND_API_KEY`, `MAIL_FROM`, `VAPID_*`, `PUSH`, `ALERT_WEBHOOK_URL` |
| Admin panel, trade switch, fee sweeper | `ADMIN_*`, `GLOBAL_KILL_SWITCH`, `KILL_SWITCH_VENUES`, `FEE_RECIPIENT_EVM`, `SWEEPER*` |
| AI futures agent | `ANTHROPIC_API_KEY`, `ALGO`, `ALGO_EXPLORE` |
| Bots, copy trading, signals, practice, prediction pool, Arc futures | `BOT_*`, `AUTOTRADE_PAUSED`, `COPY`, `TIERS_*`, `SIG_*`, `SIGNALS_LAUNCHPAD_ONLY`, `PRACTICE`, `PREDICT_POOL*`, `UPDOWN`, `PERPS*`, `TRENCH*` |
| Other chains | `ARC_*`, `VITE_ARC*`, `ACROSS_*`, `ALCHEMY_API_KEY`, `VITE_HL_*`, `VITE_STARKNET_*` |

### Do not switch Railway off yet

`BOT_WALLET_SECRET` encrypts the private keys of people's bot and copy-trading wallets, which are stored in the database
at `DATABASE_URL`. **If either one is lost, any money left in those wallets can't be recovered.** Before turning off
Railway or Supabase:

1. Keep a safe copy of `BOT_WALLET_SECRET`, `BOT_PRIVATE_KEY` and a full export of the database.
2. Let people withdraw, and check that every bot and copy wallet is empty.
3. Export whatever should be kept from Supabase (profiles, posts, clans). None of it has been copied into Convex.

## Not carried over from ARCDEX

Swaps inside the app, futures, predictions, the bridge, bots, copy trading, clans, the feed, alerts, other chains and
languages. Their code is still in the repository (`src/arcdex`, `engine`, `api`) but the site no longer builds it.
