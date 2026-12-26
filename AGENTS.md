**The site is now SOLSENSE** (called SOLDEX until 2026-12-24; its coin is SENSE): a Solana screener with launchpad lists and in-app trading, in `src/soldex` and `convex`. Read [docs/SOLDEX.md](docs/SOLDEX.md) first. Everything below describes ARCDEX and ZAKA, whose code is still here but isn't built into the site.

# ZAKA + ARCDEX

> Built with Arc Studio - money-powered apps in minutes

Two apps in this repo:
- **ZAKA** — USDC mobile wallet for African markets (send, receive, withdraw to mobile money)
- **ARCDEX** — DexScreener-style DEX terminal for Arc mainnet (token terminal, swap, portfolio)

---

## Deployed Contracts

### ArcDexSwapRouter — the mainnet swap router
- **v2 — LIVE on Arc mainnet (current)** at `0xD07583f7DB671521AAcFdA2b4612AD187aA2924e` ([explorer](https://explorer.arc.io/address/0xD07583f7DB671521AAcFdA2b4612AD187aA2924e)).
  - **Fees:** `feeBps` 200 (2%, which is also `MAX_FEE_BPS`); `referralShareBps` 1500 (15% of the fee to the trader's referrer, capped at 50%).
  - **Referrer:** bound permanently on a wallet's first referred swap.
  - **Deployment:** deployer nonce 3, from owner `0x414B…c3dA`, with `feeWallet` `0x2742…86Bb`; not paused.
  - **Verified:** after deploy, the runtime bytecode matched the tested build apart from its immutables, and every getter was read back.
  - **Config:** `VITE_ARCDEX_SWAP_ROUTER_ADDRESS` is set on Vercel project `app` and in `.env`.
  - **ABI:** v2 swap functions take a trailing `address referrer`. The frontend reads `VERSION()` and picks the ABI.
- **v1 — superseded:** `0xC519B929981f5375D67Ab3930fFB100f0a606088`, 1%, no referrals. It stays deployed, and the indexer still reads its past trades from block 22548761.
  - Details below describe the shared design; the 1% figures are v1's.
  - v1 was verified the same way when it went live ([explorer](https://explorer.arc.io/address/0xC519B929981f5375D67Ab3930fFB100f0a606088)). Owner `0x414B6Be4CF906739FbF7D49165beCa5F4CeEC3dA` (same deploy-only wallet as ArcLaunchpad), `feeWallet` `0x274262A0321A0701b0A46a3576e07aE881c286Bb`, `feeBps` 100, not paused. After deploy, the on-chain runtime bytecode was verified identical to the tested build, apart from its immutables. Every config getter was read back. `VITE_ARCDEX_SWAP_ROUTER_ADDRESS` is set in `.env` and Vercel production. Vercel stores it as *sensitive*, so `vercel env pull` shows it empty; check the deployed bundle instead.

`contracts/ArcDexSwapRouter.sol`. Buys/sells any Argus coin (and $ARGUS) from the app, taking a 1% fee **in USDC** on every swap: off the input on buys, off the output on sells. Fee goes straight to `feeWallet` (default `0x274262A0321A0701b0A46a3576e07aE881c286Bb`), no accrual; `feeBps` is owner-adjustable but hard-capped on-chain at `MAX_FEE_BPS = 100`.
- `swapExactInV4(PoolKey[] keys, tokenIn, amountIn, minAmountOut, deadline)`: 1–3 hop Uniswap v4 path, run inside `PoolManager.unlock`. USDC-quoted launches are 1 hop; ARGUS-quoted launches are 2 hops through the ARGUS/USDC v4 pool (`USDC, ARGUS, fee 9850, tickSpacing 99, no hook`).
- `swapExactInV3(tokenIn, tokenOut, poolFee, amountIn, minAmountOut, deadline)`: via the real Arc SwapRouter02 at `0x53BF6B0684Ec7eF91e1387Da3D1a1769bC5A6F77` (struct **without** `deadline`, selector `0x04e45aaf`).
- Constructor: `(PoolManager 0x8366a39CC670B4001A1121B8F6A443A643e40951, SwapRouter02 0x53BF…6F77, USDC 0x3600…0000, feeWallet, owner)`.
- **Deploy:** `PRIVATE_KEY=… scripts/deploy-swap-router.sh` (owner = the deploying wallet; `FEE_WALLET` / `RPC_URL` optional overrides), then set `VITE_ARCDEX_SWAP_ROUTER_ADDRESS` in `.env` and Vercel production and redeploy. Until it's set, the Argus swap widget renders disabled with "Trading opens once the ARCDEX swap router is deployed."
- **Tests:** `forge test --match-contract ArcDexSwapRouterTest` (16 unit tests, incl. fuzz: fee ≤ 1%, router never retains funds).
- **Real-pool simulation:** `forge build && node scripts/sim-swap-router.mjs`. It injects `contracts/test/sim/ArcDexRouterSimHarness.sol` via `eth_call` state overrides against Arc mainnet: real Argus hooks, real pools, no funds or keys. It checks buy, sell round trips and the 2-hop route, and that the fee wallet gets exactly 1%. A Foundry fork test can't be used: Arc USDC forwards transfers to a precompile at `0x1800…` that Foundry doesn't implement.

### ArcDexCurveRouter — 2% on Mercuri and SolonPad curve trades (deployed 2026-09-27)
- **Mainnet:** `0xF8e8C8E2159e5Bb8af91fD342BfE5b9DB7a06441` ([explorer](https://explorer.arc.io/address/0xF8e8C8E2159e5Bb8af91fD342BfE5b9DB7a06441)). The owner deployed it from `/deploy/curve-router` with MetaMask, so the owner is the deploying wallet.
  - It's the default, `CURVE_ROUTER` in `api/_curves.ts`: curve trades go through it with no env var. `VITE_ARCDEX_CURVE_ROUTER_ADDRESS` can name another router, or `off` to send curve trades straight to the curve with no ARCDEX fee.
  - `curveRouterFrom` (same file) applies that rule for the app, the deploy page and `/api/index-trades`. The indexer always includes the deployed router, even when routing is off.
  - Arc is out of the build sandbox's reach, so the sandbox can't check the router on-chain. Use **Check it** in the banner on `/deploy/curve-router`, which checks the router in force against mainnet.
- **What:** `contracts/ArcDexCurveRouter.sol` (VERSION 1). It trades a Mercuri or SolonPad coin on its own bonding curve, before it graduates, and takes ARCDEX's fee in native USDC in the same transaction.
  - **Fees:** `feeBps` 200 (hard cap 2%). `referralShareBps` 1500 (15% of the fee, capped at 50%) goes to the trader's referrer, bound on a wallet's first referred trade (its own `referrerOf`, same rules as ArcDexSwapRouter).
  - **Functions:** `buyMercuri(token, minTokensOut, deadline, referrer)` and `buySolon(…)`, payable. `sellMercuri(token, tokensIn, minUsdcOut, deadline, referrer)` and `sellSolon(…)`, after an approval to the router.
  - **Only the launchpads' own curves:** callers name a token, and the curve is the one its factory records. For Mercuri that's `curveOf`, and the curve must name the token back. For SolonPad it's `getLaunchedToken`, native-USDC curves only. Anything else reverts `UnknownToken`.
  - **Buy:** the fee comes off `msg.value` and the rest goes to the curve. A buy that sells a curve out is partly refunded, and the fee is charged only on the part used (the rest of it goes back with the refund). Anything a buy pays back beyond what it sent goes to the trader too, fee-free.
  - **Sell:** the proceeds come to the router, the fee comes off them, and the trader's minimum applies after the fee.
  - **Who gets what:** Mercuri pays tokens, refunds and proceeds to its caller, and the router forwards them. A SolonPad buy pays the trader directly, so its snipe tax is the trader's (a creator stays exempt).
  - **Mercuri's referral share:** Mercuri's FeeManager binds a referrer to the router on its first trade. The router always names `feeWallet`, so Mercuri's 0.20% referral share of every trade through the router accrues to the fee wallet. The fee wallet claims it from FeeManager `0x31D1…2580` with `claim(to)`.
  - **Safety:** the router holds nothing between transactions (every amount is a balance change) and accepts native USDC only mid-trade. A referrer that can't take native USDC within 30k gas has its share sent to `feeWallet`. `feeWallet` itself must accept native USDC; the deploy script checks this.
  - **Events:** ArcDexSwapRouter's `Swapped`, `ReferrerBound` and `ReferralPaid`, naming USDC as `0x3600…` in its 6-decimal units. `/api/index-trades` indexes it with the swap routers once the variable below is set, so leaderboards, PnL, fee totals and referral earnings include curve trades.
  - **Owner:** pause, fee (at most 2%), referral share (at most 50%), fee wallet, and rescue of tokens and native USDC.
- **Deploy (owner), from the browser (no Foundry, no key in a terminal):** open `arcdex.online/deploy/curve-router`. It isn't linked anywhere; the page is `pages/DeployCurveRouter.tsx` and the work is in `lib/curveRouterDeploy.ts`. Connect the wallet that will own the router: an external wallet, not the in-browser trading wallet.
  1. **Simulate.** A fresh router, built from exactly the code the page deploys, trades each launchpad's latest live coin inside one `eth_call`: a 5 USDC buy, then a referred buy and sell-back. `ArcDexCurveRouterSimHarness` is injected with a state override, as in the script below, and every fee, referral share and leftover is checked. Nothing is sent. If the RPC won't take state overrides, the page says so and still offers the deploy.
  2. **Deploy.** One transaction from the wallet: owner = that wallet, fee wallet `0x2742…86Bb`. After a failed simulation the button reads "Deploy anyway" and asks first.
  3. **Check.** This runs by itself after deploying, and works for any address (a router deployed by the script below included). The on-chain code must equal the build byte for byte, apart from its immutables. The settings are read back: owner, fee wallet, 2%, 15%, not paused, both factories. Then the same simulated trades run through the deployed router (`buyVia` / `roundTripVia`).
  4. **Switch on.** Once every check passes, the page shows the address. Make it `CURVE_ROUTER` in `api/_curves.ts`, or set it as `VITE_ARCDEX_CURVE_ROUTER_ADDRESS` (step 3 of the terminal route below).
  - **The code it deploys** is `src/arcdex/lib/curveRouterBuild.ts`, generated from `forge build` by `scripts/gen-curve-router-build.mjs`. After changing the router or the harness, run `forge build && node scripts/gen-curve-router-build.mjs` and commit the result. Add `--check` to fail on a stale build. Foundry 1.5.1 and 1.7.1 compile identical bytes.
  - **Checked in a real browser (2026-09-27)** against anvil (chain 5042, the Mercuri and SolonPad stand-ins at their real addresses) with an injected wallet:
    - simulate, a cancelled signature, deploy, and the automatic checks, all passing;
    - a router deployed by the script (passes), a token and an empty address (both refused);
    - an RPC without state overrides, and a fee wallet that refuses USDC (the simulation names `NativeTransferFailed()`, and "Deploy anyway" asks first);
    - no sideways scroll at 390px.
- **Deploy (owner), from a terminal:**
  1. Simulate first: `forge build && node scripts/sim-curve-router.mjs`. It trades real Mercuri and SolonPad curves through a fresh router via `eth_call` state overrides; nothing is sent.
     - It picks each launchpad's latest coin still on its curve, searching back to the launchpad's first block. Name coins with `MERCURI_TOKEN=0x…` / `SOLON_TOKEN=0x…`.
     - A launchpad with no coin on its curve is skipped; at least one must be tested. A revert is named (e.g. `UnknownToken(0x…)`, `Error(Slippage)`), not shown as raw data.
  2. `PRIVATE_KEY=… bash scripts/deploy-curve-router.sh` (owner = the deploying wallet; `FEE_WALLET` and `RPC_URL` are optional overrides).
     - It checks first, and names what's missing: Foundry on PATH, the ZAKA folder on the latest main, `node_modules`, the key, the RPC answering as chain 5042, a fee wallet that takes native USDC (a contract wallet is tried with a simulated 1-wei transfer), and enough USDC for gas.
  3. Make the address `CURVE_ROUTER` in `api/_curves.ts`, or set `VITE_ARCDEX_CURVE_ROUTER_ADDRESS` in Vercel project `app` (Production) and redeploy.
  - `VITE_ARCDEX_CURVE_ROUTER_ADDRESS=off` sends curve trades straight to the curve with no ARCDEX fee, as before the router.
  - **Lint warnings:** `foundry.toml` sets `lint_on_build = false` (checked with Foundry v1.7.1, the version `.foundry-version` pins). Without it, every `forge build` printed 26 `warning[…]` lint blocks (style hints on existing contracts) that read like errors in the deploy output. Run `forge lint` to see them.
  - **Line endings:** `.gitattributes` keeps `*.sh` LF, so bash in Git Bash doesn't trip over the carriage returns a Windows checkout would otherwise add.
- **Tests:** `forge test --match-contract ArcDexCurveRouterTest` runs 43 tests against mocks of both curves as published. They cover the fee split, partial-fill refunds, referrals (including a referrer that refuses native USDC or burns gas), unknown, foreign and ERC-20-quoted tokens, deadline, pause, reentrancy and the admin caps, plus fuzzed value conservation. Each of 15 deliberately planted bugs failed a test.
- **Checked end to end on a local chain (2026-09-27):** anvil ran with Mercuri and SolonPad stand-ins at their real addresses, the router deployed by the deploy script, and the site built with the variable set.
  - The coin page bought and sold both launchpads' coins through the router: exactly 2% to the fee wallet, approvals to the router, nothing left behind, and the wallet (not the router) listed as the trader.
  - `sim-curve-router.mjs` passed there, and failed on a deliberately broken router.
  - Arc's RPC was out of the build sandbox's reach, so run the simulation against mainnet before deploying.

### ArcDexRouter — RETIRED, do not deploy to mainnet
The old `ArcDexRouter` (testnet `0xefa4f596da0c2acfcba47b43389be26e96912516`) points at `0x68b3465833fb72A70ecDF485E0e4C7bD8665Fc45`, which is **not** a swap router on Arc, and encodes the SwapRouter (v1) struct with `deadline`. Every mainnet swap through it would revert. `scripts/deploy-mainnet.sh` now just explains this and exits. Use ArcDexSwapRouter above.
- The old `SwapWidget.tsx` (Swap page, non-Argus token pages) used to read `VITE_ARCDEX_ROUTER_ADDRESS`. Vercel production had it set to the **testnet** address above, which is an empty account on mainnet. Users were asked for unlimited USDC approval to it, and "swaps" to it succeeded while doing nothing. It was deleted on 2026-09-26.
  - **Replaced by `components/TokenSwap.tsx`** (Swap page and `TokenPage`): launchpad coins trade on their curve (`CurveSwapWidget`); anything with a USDC or ARGUS pool trades through ArcDexSwapRouter (`ArgusSwapWidget`); otherwise it says there's no route.
  - At switch-over, all 30 of the most-traded coins routed (v4 via USDC).
- One mainnet approval to `0xefa4…2516` exists: 2 USDC from `0x2742…86Bb`. It was found by scanning 3 days of USDC `Approval` logs, and the owner should revoke it with `approve(0xefa4…, 0)`.

### ArcLaunchpad
Self-contained bonding-curve launchpad — no separate LaunchToken deploy needed, `createToken()` deploys each token itself. See `contracts/ArcLaunchpad.sol` for full design notes (why graduation doesn't migrate to an external Uniswap pool, why anti-snipe/anti-bundle are USDC-denominated not token-%-based).
- **Status: LIVE on Arc mainnet.** 28/28 tests passing (incl. 10,000-run fuzz on `testFuzz_buySellNeverBreaksInvariants`) via `forge test --match-contract ArcLaunchpadTest`, deployed and verified on-chain (state read back and cross-checked against expected values post-deploy).
  - **Address:** `0xEf6a8fdaF0181E19CC2C7575ada4b9c279809a67`
  - Explorer: https://explorer.arc.io/address/0xEf6a8fdaF0181E19CC2C7575ada4b9c279809a67
  - Owner: the deployer wallet (`0x414B6Be4CF906739FbF7D49165beCa5F4CeEC3dA`) — dedicated deploy-only wallet, not the project's main wallet
  - `platformFeeWallet`: `0x274262A0321A0701b0A46a3576e07aE881c286Bb` (same wallet as `ArcDexRouter`'s fees, per the default)
  - `VITE_ARC_LAUNCHPAD_ADDRESS` is set in Vercel production and `.env`
- **Redeploy / reference:** `scripts/deploy-launchpad.sh` — bytecode is in `contracts/out/ArcLaunchpad.sol/ArcLaunchpad.json`. Defaults `PLATFORM_FEE_WALLET` to `0x274262A0321A0701b0A46a3576e07aE881c286Bb` — override the env var if you ever want fees going elsewhere.
  - Constructor args used: `(0x414B6Be4CF906739FbF7D49165beCa5F4CeEC3dA, 0x274262A0321A0701b0A46a3576e07aE881c286Bb)`
- **$3 launch fee (owner decision, 2026-09-26) — collected by the app, not the contract** (`lib/launchFee.ts`):
  - The launch form first sends a $3 USDC transfer to `platformFeeWallet`, then launches. The contract is immutable and has no creation fee, so a direct `createToken` call skips it; enforcing it on-chain needs a new launchpad contract that the owner deploys.
  - If the fee goes through but the launch doesn't, the payment is kept as a credit for that wallet in that browser (7 days), and the next launch doesn't charge again.
  - The form works with the trading wallet too (it used to need an external wallet). It shows the fee, the initial buy and the total, checks the balance first, and opens the new coin's page after launch.
- **Fees — two additive layers, paid directly out of every trade, no accrual:**
  - 5% of each token's 1B supply → `platformFeeWallet` at creation (95% seeds the curve). No flat USDC creation fee in the contract (the $3 above is the app's).
  - Platform swap fee: fixed 1%, always, 100% to `platformFeeWallet`.
  - Creator tax: 0-3%, the creator's choice, fixed forever once launched — 60% straight to the creator's wallet, 40% to `platformFeeWallet`.
  - Worst case total per trade: 4%.
- **Launch and trade data — `/api/launchpad` (`api/_launchpadCore.ts`):** every `TokenLaunched` (with its metadata: image, description, socials) and `Trade` since the deploy block (22,461,045), kept in `arcdex_kv`, scanned incrementally, CDN-cached. `?token=` adds that coin's trades.
  - The browser's old lookups failed on the public RPC (one getLogs over the whole chain for metadata, 50k blocks for trades): no images, trades or charts. The browser now reads the index, with a direct chain scan as fallback (local dev, outages).
  - Tests: `bun scripts/test-launchpad-index.ts` (decoding, metadata safety, live endpoint).
- **Logo uploads — `/api/upload`:** signed-in wallets only (the `/api/session` token), 30 a day per wallet. PNG/JPEG/GIF/WebP up to 2 MB, sniffed from the bytes (no SVG); metadata sanitized. Stored in Supabase Storage bucket `launchpad-media`, created on first use. If an upload fails, the form falls back to an image link and inline (`data:`) metadata. Tests: `bun scripts/test-upload.ts` (mocked Supabase).
- **Approvals are exact** everywhere: `CurveSwapWidget`, one-tap `quickTrade.ts` (which also has a 5% minimum-out now, it had none), token creation. Trades are simulated before sending, and the launchpad's revert errors are shown in words.
- **Coin links open the right page (`pages/CoinPage.tsx`, `lib/launchpadCoins.ts`):** every `/token/0x…` link (search, discovery panel, feed, profiles, clans, a reload) used to open the Argus coin page, where a launchpad coin has no pool: "No routable pool", nothing to buy. The app now fetches the launchpad's coin list at start and opens launchpad coins on their curve page.
- **Buying was verified end to end on 2026-09-26** (local dev; each transaction simulated on mainnet with state overrides, nothing sent): external wallet left on Base (switched to Arc, approved $5, bought) and trading wallet (approve nonce 0, buy nonce 1). See "Sending transactions" below.
- **Buyback-and-burn is manual and off-contract, by design** — there is no on-chain treasury. To buy back the platform's own token: launch it through the UI like any other token, then from `platformFeeWallet` call `buy()` on ArcLaunchpad, then call `burn(amount)` on the token itself (`LaunchToken` is `ERC20Burnable`).
- **Anti-rug / anti-bot, all enforced on-chain:**
  - Anti-snipe: buys capped at $2,000/tx for the first 10 minutes after launch (`SNIPE_MAX_BUY_USDC`, `SNIPE_WINDOW_SECONDS`).
  - Anti-bundle: total buys capped at $5,000/block across ALL wallets (`MAX_USDC_PER_BLOCK`) — this is what actually stops multi-wallet bundlers, since per-wallet caps alone don't.
  - Anti-bot: `buy`/`sell`/`createToken` require `msg.sender == tx.origin`, blocking any contract-mediated call. This stops contract-based sniper/wash-trading bots specifically — it cannot stop a human wash-trading by hand across several of their own real wallets, and the contract's own doc comment says so rather than overclaiming.
  - No emergency-withdrawal function of any kind — real reserves have no path out except a user's own `sell`.
- $25,000 real-USDC graduation threshold — a status flag only; the same curve prices every trade before and after it, so there's no migration step and no price discontinuity.
- Once the platform's own token is launched through the UI and burns have started, set `VITE_ARC_PLATFORM_TOKEN_ADDRESS` to power the burn ticker.

### Bridge — `src/arcdex/pages/Bridge.tsx`, `src/arcdex/lib/bridgeKit.ts`
Both directions, via Circle CCTP v2 (Bridge Kit), with Circle's Forwarder minting on the destination (Arc is a supported forwarder destination, domain 26):
- **Deposit to Arc (chain X → Arc):** the external wallet signs approve + burn on X. `ensureWalletChain` switches it to X, adding X first if the wallet doesn't know it (4902), and switches back to Arc afterwards. The default recipient is the trading wallet. Deposit → "From another chain" opens `/bridge?dir=in`.
- **Send from Arc (Arc → chain X):** from the connected wallet or, one-tap, the trading wallet (`tradingWalletAdapter`, a `ViemAdapter` over its local account, Arc only). Solana is a destination only and needs a Solana address.
- **Quotes before signing:** `quoteBridge` prices the route with Circle's estimate (a throwaway, never-funded account; it never signs) and shows Circle's fees, our fee, what leaves the wallet and what arrives. Measured 2026-09-26 for $10: Arc → Base, Circle $0.055; Base → Arc $0.016; Arc → Ethereum $100, $1.49. Live progress (approve, burn, attestation, mint) and Retry use the kit's events and `kit.retry`.
- **Fixed 2026-09-26 (why sending from the trading wallet failed):** in a browser the kit's `ViemAdapter` asks the wallet to switch chains before each step (`wallet_switchEthereumChain`). The trading wallet signs locally, so that request went to Arc's RPC ("method not supported") and the approve step failed every time. `localChainSwitch` answers it in-app. Also:
  - The kit gets lag-tolerant clients (see "Sending transactions").
  - Approve and burn are always two plain transactions (`batchTransactions: false`), not an EIP-5792 batch that asks MetaMask to switch to a smart account.
  - A failed step shows why.
  - WalletConnect sessions include the bridge chains (`wagmi.ts`), so a phone wallet can switch to Base to sign a deposit.
- **Checked:** the kit's Arc → Base and Base → Arc transactions, dry-run against mainnet with a throwaway account (every transaction simulated with state overrides), and the trading wallet's Arc → Base in the browser, up to the attestation.

Fees: Circle's Bridge Kit has a native mechanism for this (`kit.setCustomFeePolicy`), used instead of a hand-rolled side-transfer. `computeBridgeFee()`: 0.5% of the transfer, bounded to [$0.05, $50]. Bridge Kit adds this **on top of** the transfer amount (wallet debits `amount + fee`, shown in `Bridge.tsx` before signing) and auto-splits it 10% to Circle / 90% to `PLATFORM_FEE_WALLET` — that 10/90 split is Circle's own mechanic on `CustomFeePolicy`, not something this app controls. Only applies to USDC (Bridge Kit rejects a custom fee policy on non-USDC tokens), which is all this app bridges.

### Dedicated Arc RPC — QuickNode (2026-09-29)
- **Endpoint:** QuickNode account "ARCDEX", endpoint `prettiest-cosmological-seed` (Arc Mainnet), on the **free trial**: 10M API credits for one month, 15 requests/s, no overage. Arc costs 20 credits a call, so that's ~500k calls a month for every visitor together.
- **Keep `VITE_ARC_WSS_URL` off.** Measured 2026-09-29: every WebSocket event is billed 20 credits, like a call (931 requests = 18,620 credits). The Terminal's live feed is ~10 events/s per open tab, ~200 credits/s: one open tab would use the trial's 10M credits in about 13 hours. The feeds stay on the public socket. The dedicated socket was only ~30 ms earlier per block.
- **Measured from the owner's machine** (`bun scripts/bench-arc-rpc.ts`): requests ~291 ms median against the public RPC's ~326 ms and Blockdaemon's ~297 ms. The slowest 10% took ~305 ms against the public RPC's 365–463 ms. It had the newest block 9 times in 10, the public RPC 6. Most of the ~300 ms is distance to the servers. On the Terminal, most load-time requests are log scans through the archive endpoints (`api/_arcLogs.ts`), where the public RPC answered 429s. The dedicated endpoint isn't in that path.
- **Referrer whitelist (on):** `arcdex.online`, `www.arcdex.online`, `localhost`. The URL carries its token and ships in the page, so this is what keeps other sites from using it. Vercel preview URLs aren't on it: previews fall back to the public RPC. A non-browser client can fake a referrer, so the whitelist stops casual reuse, not abuse.
- **Wiring (`VITE_ARC_RPC_URL`, `VITE_ARC_WSS_URL`; both optional, unset = public endpoints only):**
  - Reads (`arcReadTransport`, the shared `client`): the endpoint first, then Blockdaemon, then the public RPC. Blockdaemon moved ahead of the public RPC on 2026-09-29: it measured as fast and as fresh as the endpoint, so reads stay fast after the trial.
  - Receipts (`lib/receipts.ts`): polled from all three at once.
  - Live feeds (Terminal pulse, coin-page swaps, launchpad trades, `openArcSocket` in `api/arcRpc.ts`): its socket first.
  - Transactions are still sent through the public RPC: a fallback could send one twice.
- **It never makes things slower:** throttled (429 or "limit exceeded"), out of credits or refused (401/402/403), or down, it's benched for 1 / 10 minutes / 30s and the public RPC answers the same request. A revert is an answer and doesn't bench it. A socket that's refused or answers a subscription with an error sends every feed to the public socket for 5 minutes.
- **When the trial ends** the endpoint refuses and the app runs on the public endpoints. Watch usage under the endpoint's Metrics tab.
- **Tests:** `bun scripts/test-fast-rpc.ts` (fetch and WebSocket stubbed): first choice, throttling, refusal, reverts, sockets.

### Sending transactions — `lib/tx.ts`, `lib/rpc.ts` (2026-09-26)
Why buys, swaps and bridges failed for people, and the fixes:
- **Wrong network.** wagmi refuses to send while the wallet is on another chain ("does not match the target chain"). `sendArc()` (used by every trade, launch, cash send and burn) first puts an external wallet on Arc (`ensureArc`, adding Arc if needed). A slim `NetworkGuard` bar offers "Switch to Arc" (hidden on /bridge, which switches on purpose).
- **Lagging RPC nodes.** Arc's public RPC answers from nodes that can trail by a block (6 of 240 requests, measured). Right after an approval, the trade's simulation, gas estimate or `eth_fillTransaction` (viem 2.5x fills local-account transactions with it) could land on a node without the approval → "transfer amount exceeds allowance".
  - `lagTolerant()` retries exactly those failures (4 tries, 600ms apart).
  - It wraps the shared `client`, the wagmi Arc transport, the trading wallet and the Bridge Kit clients.
  - `waitForAllowance()` waits until an approval is visible before the trade.
- **Trading-wallet nonces.** The same lag made the trade reuse the approval's nonce. The trading wallet's nonce is now at least one past the last it broadcast in this tab (`recordBroadcasts` + `walletNonces` in `embeddedWallet.ts`). viem's own nonceManager misses this when that nonce is 0: a new wallet's first approval.
- **Phones.**
  - Connect Wallet opened *behind* the Buy sheet. Layering is now: sheets 1100, modals 1200, wallet prompt 1250, WalletConnect's modal 1300 (`--wcm-z-index`).
  - With WalletConnect on a phone, a pending request shows "Confirm in <wallet> · Open", a button that opens the wallet app (`WalletPromptHost`). Browsers only follow app links on a tap.
- **Local test wallet.** Buys, swaps, launch and bridge were checked in local dev with an in-page EIP-6963 test wallet. It never signs: each transaction is simulated against mainnet with state overrides, funded and approved, and gets a made-up receipt. The external-wallet version started on Base to exercise the switch.

### Charts — `components/PriceChart.tsx` (2026-09-26)
- Trades are text, not avatar circles (owner's request).
  - Buys show "+$500" in green just above the line; sells "-$250" in red just below.
  - **The chart stays clean (owner's request, round 2):** history is never drawn. A swap pops up only when it arrives live (`ChartTrade.live`, set by the page for swaps that came in after it opened, within 60s of happening). The same swap from GeckoTerminal and the chain pops once (keyed by transaction and side).
  - **Pops fly (owner's request, round 4):** each pop lasts 2 seconds (`POP_MS`, CSS `trade-fly`). It is fully readable for the first second, then flies off upward while it fades.
    - Buys and sells both fly upward, each in its own direction: up to 45° either side of straight up, 80–150px, set by `lib/chartMotion.ts` `flightOf`.
    - The direction is fixed per trade, so pops landing together scatter, and every pop shows (none is dropped for overlapping).
    - With reduced motion turned on, pops just fade.
  - Theses are off by default; the Thesis overlay turns them on.
  - Your own trades get a yellow outline.
  - Placement: yours, then theses, then the largest trades; overlapping labels are dropped (28 on phones, 70 on desktop).
- **Fits itself (owner's request, round 4):** every candle of the chosen timeframe fits the window, and changing the timeframe is all anyone needs to do.
  - A fit runs on load and on a new timeframe, coin, view or style. Since round 8, new bars slide the chart a bar left, as on fomo (see below); a history refresh keeps the bar spacing unless many bars were added.
  - The price axis goes back to auto on a new timeframe, coin, Price/MCap view or style.
  - A resize keeps the fit (`lockVisibleTimeRangeOnResize`, then a re-check). The edges are no longer pinned: `fixRightEdge` glued the last point to the price axis, and `fixLeftEdge` made 5.2 slide the chart on every new bar (round 7).
  - Someone who drags, pinches or wheel-zooms keeps their view until they change the timeframe; a double-click fits it again. The old "last 140 bars" window is gone.
- Like fomo's chart:
  - A legend: coin · timeframe, then the value under the crosshair and its change from the bar before.
  - % / log / auto scale buttons and a UTC clock under the chart.
  - Price by default, with a switch to market cap (see "Coin page chart" below).
  - Caps under $100K in full dollars on the axis.
- Launchpad coins use this chart too (the old `CurveChart` is gone), priced from the curve's reserves after each trade.
- **The line moves as fomo's does (owner's request, round 8, 2026-10-04: "the line moves going right, the entire chart shakes when it moves, and it shows the bends when buys and sells occur").** fomo's chart was read in Chrome: a TradingView Line chart on 15S bars, right offset 10 bars, the price axis on auto, and its visible range moving 15s with every new bar (sampled every 2s while trades came in).
  - **Each trade at once:** a trade moves the line's last point straight to its price (`series.update`), so every buy and sell shows as a bend, and each finished bar keeps its bend. The price glide (`GLIDE_MS`) and the axis stretching ahead of it are gone.
  - **The chart slides with each new bar:** `shiftVisibleRangeOnNewBar` is on, with `rightOffset` `RIGHT_OFFSET_BARS` (10, fomo's) in `lib/chartMotion.ts`.
    - The latest bar stays 10 bars short of the price axis, and every new bar slides the whole chart one bar left: the oldest scroll off.
    - The price axis re-fits to what's on screen as it goes. Together, that's the movement fomo's chart has.
    - Round 7's room on the right, bars walking into it and the glide back to a fit (`LIVE_GAP`, `needsRefit`, `REFIT_MS`) are gone.
  - **Fit:** every bar fits the window on load and for a new timeframe, coin, view or style (fomo fits too).
    - After a history refresh the chart keeps its bar spacing and the latest bar (`scrollToRealTime`). It re-fits only when the bar count jumped by more than 2, a backfill or a reload (`followAfterRedraw`).
    - Someone who drags, pinches or zooms keeps their view; a double-click fits again.
  - **The last point still pulses,** with its dotted price line (`chartStyle.ts`), and swaps still pop.
  - **Coins open on 15s, as fomo's do (owner, 2026-10-04: "on the Arc chart you did nothing").** The Arc chart had the new motion, but Arc coin pages opened on 15m, where a bar comes every 15 minutes and nothing seems to move.
    - Every coin page now opens on 15s (`OPEN_RES`) wherever its swaps come in live: Arc coins, curve coins, and Robinhood coins once their chain feed is running. Charts without live swaps (Futures, other tokens) open on 15m.
    - A timeframe someone picks holds while the coin is open (`picked`).
  - **Fits keep bars at least 3px wide (`MIN_FIT_SPACING`, `fitWindow`):** with more bars than fit at 3px (an hour or more of 15s bars), a fit shows the latest ones that do, about an hour in 742px. Fitting every bar would draw hours of 15s bars under a pixel each, hiding both the bends and the steps left. Older history is a drag away. The owner's round-4 "every candle fits" still holds up to that width.
  - **15s on Robinhood coins:** their pages now offer 15s whenever the pool's swaps come from the chain (`rhChartSource(…, fromChain)`), drawn from those swaps alone (GeckoTerminal has nothing under a minute), as Arc coins already did.
  - **Checked:**
    - lightweight-charts with these options, in the browser: a fit of 160 bars plus 10 of room; trades in the last bar moving its point at once; each new bar moving the visible range one bar while the latest point stays at the same x.
    - A live Robinhood coin on 15s.
    - `bun scripts/test-chart-motion.ts` (the offset and when a refresh re-fits).
- **The live end of the line, round 7 (replaced by round 8 above):** the line stopped 64px short of the axis, new bars walked into that room with the chart holding still, the view glided back to a fit, and prices glided between trades. The owner wanted fomo's motion instead.

### Phone home and desktop nav (2026-09-26)
- **Phone home** (`components/MobileHome.tsx`, top of the Terminal on phones): only what matters (owner's request, 2026-09-30).
  - Your cash with Deposit and Withdraw; with no wallet yet, "Get started" opens the trading wallet.
  - The AUTOTRADE button (redesigned 2026-09-30): your paper account's value while it runs, else how many coins the scanner is checking; a LIVE badge in live mode.
  - The week's top-traders strip was removed (owner's request); the leaderboard stays under More.
- **Desktop nav** has Swap and Bridge. Below 1180px wide, Feed, Leaderboard, Clans and Rewards drop out of the top bar; they stay in the left panel and the account menu.

### Trading wallet: withdraw, Portfolio, GeckoTerminal chart (2026-09-26)
- **Withdraw from the trading wallet.** The Trading wallet panel has Deposit and Withdraw, and a link to Portfolio. The account menu has Portfolio and Withdraw. The phone home has Withdraw under the cash.
- **Passcode rule (owner decision): money leaving the trading wallet for anywhere but the wallet that funded it needs the passcode** (and the passkey with 2FA on). This covers Withdraw, sending a coin, Send cash to a trader and Bridge → Send from Arc.
  - Rule and funding wallets: `lib/funding.ts`. The UI is `components/WithdrawGuard.tsx`. `verifyPasscode()` is in `embeddedWallet.ts`.
  - A funding wallet is an ordinary account (no contract code; EIP-7702 counts) that sent the trading wallet **at least $1 and at least 5% of everything that funded it** (2026-09-29). The share stops a dust attack: someone sends $0.01 from their own wallet, then uses the unlocked phone to "send it back" with everything else. It raises the attack's price rather than ruling it out: a wallet that sent 5% still qualifies.
    - Contracts paying out (sells, refunds) aren't funding and don't count toward the total.
    - Mints (bridge arrivals) count toward the total but aren't a funder. A deposit through the Bridge page records the wallet that burned the USDC (`addBridgeDeposit`, keyed by the burn, with the mint's transaction so it counts once); that wallet is then a funder under the same rule.
  - Deposits are read from both USDC log sources: the USDC contract (6 decimals) and `0xff…fe`, which logs native sends (18 decimals). Most wallets send natively, so only reading the contract missed them. An ERC-20 transfer is logged by both, so each (transaction, sender) counts once. The Transfers page reads both the same way.
  - Scans cover what Blockdaemon serves (`RECENT_DEPTH`, ~3.5 days), never the archive fallback (`recentLogsSince` in `lib/recentLogs.ts`), then only the blocks since the last scan. `useFundingScan` in `App.tsx` scans when the trading wallet is unlocked and every 5 minutes after, so a deposit is recorded while it's in range. A deposit that aged out before the wallet was ever unlocked isn't seen (passcode asked).
  - Deposits found are kept in localStorage as a ledger (amounts, last block scanned, contracts seen), signed by the trading wallet's own key, so an edited ledger is dropped and rescanned. Not found means the passcode is asked. Ledgers from before 2026-09-29 (`funding:v1`, addresses without amounts) are replaced by a rescan.
  - Free destinations: a funding wallet, and the trading wallet's own address (bridging to itself on another chain). An external wallet is never asked, because it confirms every transfer itself.
- **Portfolio (`pages/Portfolio.tsx`, `lib/portfolio.ts`) uses the unlocked trading wallet, else the connected wallet.** It used to only ask to connect a wallet.
  - It shows USDC cash and every coin held, valued live, with Sell to USDC (`TokenSwap` in a sheet, sell mode) and Send on each coin.
  - Coins checked:
    - coins bought from this browser (`lib/held.ts`, recorded by both swap widgets and quick buys);
    - router trades from Supabase;
    - the market list and the launchpad coins;
    - tokens sent to the wallet in the last ~2 days.
  - Balances are read by multicall. Prices come from the market list, the curve, else GeckoTerminal.
- **Coin page chart (owner's request, 2026-09-27):** only ARCDEX's own `PriceChart`. The embedded GeckoTerminal chart and its "Live · GeckoTerminal / ARCDEX chart" tabs are gone.
  - Every coin opens on 15m, Line and Price. A switch holds while that coin is open and isn't remembered, so choices an older build saved in the browser are ignored.
  - `PriceChart` still draws GeckoTerminal's candles, refreshed every 30s through `/api/gecko` (the paid key), or the engine's. Every swap is live on top.
- **Tests:**
  - `bun scripts/test-withdraw-guard.ts`: the rule, the share rule, native and ERC-20 logs (one real mainnet pair), bridge deposits counted once, resuming scans, and tamper-proof storage. 14 of 15 deliberately planted bugs failed it; the 15th (a locked wallet writing its ledger) is blocked by the signer anyway.
  - `bun scripts/test-recent-logs.ts`: Blockdaemon ranges and where a scan that lost a slice resumes.
  - `bun scripts/test-portfolio.ts`: which coins are checked and how they're priced.

### Launchpad coin cards and filters (2026-09-26, round 5)
- **Owner's request:** Argus-style launch cards, with the coin's image covering the whole card and cards that are never still, plus coin filtering. argus.world itself was out of reach from the build sandbox (blocked by its network policy); compare once it's allowed.
- **`components/CoinCard.tsx`:** the coin's image fills the card. A coin without an image gets gradient art in its own colors, with its ticker.
  - Overlaid:
    - ticker and market cap;
    - name and creator;
    - the description (on hover; always on the featured card);
    - a striped progress bar;
    - 24h volume and trades;
    - the risk badge (`riskOf` with the curve's data);
    - socials;
    - ⚡ Buy $5 (the trading wallet's quick buy);
    - a watchlist star, age, NEW (under 1h), GRADUATING (50%+ since round 6; was 70%) and GRADUATED.
  - **Motion:**
    - the art drifts (slow zoom and pan, varied per card from its address);
    - a sheen sweeps across;
    - the card tilts toward the mouse with a glare;
    - graduating coins get a spinning conic glow border, graduated ones a gold glow.
  - **Live trades:** each one flashes its card green or red and floats the amount up ("+$250").
  - **Motion pauses** while a card is off screen (IntersectionObserver, `data-live`) and stops with reduced motion.
- **`pages/Launchpad.tsx`:**
  - Tabs, each with a count: 🔥 Trending, ✨ New, 🟢 Live (round 6), 🚀 Graduating (50%+ since round 6), 🎓 Graduated, ★ Watchlist, 👤 My coins.
  - Search by name, ticker or address.
  - Sort: best for the tab, market cap, 24h volume, newest, progress, 24h trades or last trade.
  - Age filter (1h, 24h, 7d), "Has socials", "Low risk", and big/small cards. The choice is remembered per browser (`arcdex:launch-view`).
  - The hottest coin is a landscape hero card on Trending.
  - A live tape of every launchpad trade replaces the old activity list. Each trade moves its card's price and progress at once (`LaunchpadLiveTrade.rUsdcAfter`, new). The list still refreshes every 10s.
  - `LaunchpadToken.stats` (new) carries the index's 24h numbers.

### Launchpad: what Argus's Tokens page does (2026-09-26, round 6)
- **Source:** argus.world is still blocked from the build sandbox, but Argus publishes its app docs in its official repo, github.com/arguspad/argus-world (`docs/02-discover-tokens.md`, `03-create-token.md`, `06-glossary.md`). Round 6 adds what those docs describe and the launchpad lacked.
- **24h change and a trend line on every card** ("24h change" and "Trend" in Argus's glossary).
  - `api/_launchpadCore.ts` `trendOf()`, added to `statsOf()` as `change24` and `spark`: the price 24h ago (the opening price for a younger coin), then 24 closes to now, from the index's trades. That's 25 points, ~300 bytes a coin.
  - Both fields are optional on `LaunchStats`, because CDN-cached responses from before this change lack them.
  - `statsOf()` takes the launch time (`l.ts`) at both call sites.
  - `OPENING_PRICE` is the curve's price before any trade: $8,000 over 1.15B virtual tokens.
  - On the card, `components/Sparkline.tsx` (paths from `lib/spark.ts`) runs across the art just above the text. It is green when the coin is up and red when down, draws in from the left the first time it's on screen, and has a pulsing dot on the latest price. A change pill sits on the name row.
  - Live trades replace the last point and recompute the change.
  - New sort: "24h change". Terminal rows for ARCDEX coins now show the real 24h change (it was always 0).
  - **Holders are deliberately not on the cards.** The only cheap count (net buys from curve trades) would disagree with the coin page's exact count from Transfer logs.
- **Search as on Argus** (`components/CoinSearch.tsx`, matching in `lib/coinSearch.ts`):
  - Press ⌘K / Ctrl K anywhere on the page, or click the box. It matches a name, a ticker with or without `$`, or an address (from its start, or 6+ hex characters from anywhere).
  - Order: exact ticker or address, then ticker prefix, then name or word prefix, then contains; ties go to the bigger market cap.
  - Up to 8 matches drop down. The arrow keys move (wrapping) and Enter opens one. Enter with nothing picked opens the coin if there's exactly one match (a pasted address); otherwise it's "View all N matches". That switches to all coins with the quick filters off if the current view hid some, then scrolls to the grid. Escape closes it.
  - The grid still filters as you type, with the same matcher.
  - Empty states: "No coin matches …" with a hint to paste the full address, or "No coins match these filters" with Show all coins.
- **Scopes as on Argus:** a 🟢 Live tab (still on its curve). Graduating means live and at least 50% of the way (`GRADUATING_PCT` in `lib/launchpadCoins.ts`, used by the tab, the badge and the glow).
- **Launch form live preview** (Argus: "the preview updates as you enter your details"). The real `CoinCard` is shown in `preview` mode: NEW with no age or star, the description always shown, and "by you" before a wallet is connected.
  - It is built by `lib/launchPreview.ts` with the contract's own launch and first-buy math: the fees come off first, then the constant product, so the preview shows the market cap and progress the coin will open at.
  - Desktop: beside the form, sticky. Phones: under the fields, above the cost and the launch button.
- **Tests:**
  - `bun scripts/test-launch-cards.ts`: trend and change math, search ranking, sparkline geometry, and preview math checked against the index's own price function.
  - The launchpad browser suite covers every item above, plus the phone layout.

### Risk scores, faster confirmations, a live Terminal (2026-09-26, round 3)
- **Risk score on every coin (`lib/risk.ts`, `components/RiskBadge.tsx`):** 0–100, higher is riskier. Low under 30, Medium 30–59, High 60+. Hovering the badge lists the reasons; the Safety check spells them out for phones.
  - **Terminal rows and phone cards** are scored from the market data they already carry, with no extra requests: liquidity, market cap ÷ liquidity, age, holders, 24h trades, the 24h move, sells vs buys, copycat tickers, and "a bigger coin uses the same ticker".
  - On a launchpad curve, liquidity counts half, because it can't be pulled. Bonded coins get −5.
  - **Coin pages** add their own checks, so their score can be higher than the Terminal row's:
    - GeckoTerminal's honeypot flag (always 100) and trust score;
    - the top-10 share;
    - the dev's holdings and sells (`useDevPct`, lifted out of `SafetyPanel`);
    - creator tax;
    - the launchpad's launch-buyer bundling check.
  - The badge sits in the coin header and the Safety check; launchpad pages also show it in the stats row.
  - The Terminal has a RISK column and "Sort: risk" (safest first).
  - Tests: `bun scripts/test-risk-pulse.ts`.
- **Faster confirmations.**
  - **Why it was slow:** Arc's chain definition had no `blockTime`, so viem assumed Ethereum's 12s blocks and polled every 4s. Each confirmed transaction was noticed up to ~4.3s late, so a buy that needed an approval waited about 8.5s for nothing.
  - **Chain definition:** `arc` now declares `blockTime: 500`, which gives viem and wagmi 500ms polling. It also declares `contracts.multicall3`.
  - **`lib/receipts.ts` `waitForReceipt()`** is used by every trade, approval, transfer, launch and burn.
    - It asks both the public RPC and Blockdaemon for the receipt every 250ms and takes the first answer.
    - It never asks an endpoint again while that endpoint still owes an answer.
    - Simulated with 0.5s blocks: about 0.56s to notice a confirmation, against about 4.26s before.
  - **`lib/balances.ts`:** when a receipt lands, every balance on screen refreshes at once (header cash, the Trading wallet panel, both swap widgets and Portfolio). It fires again 1.2s later in case the first read hit a node one block behind.
  - **The shared read client (`api/launchpad.ts` `client`)** batches concurrent reads into one Multicall3 call (`batch: { multicall: true }`). It uses `arcReadTransport()`: the dedicated endpoint if set, then Blockdaemon, then the public RPC, each taking over when the one before throttles or fails ("Dedicated Arc RPC").
    - A revert is never retried on the other endpoint.
    - Writes (the trading wallet and wagmi) still go only to the public RPC.
- **A live Terminal (`api/marketPulse.ts`).**
  - One WebSocket to Arc carries up to three log subscriptions: every v4 swap (through the PoolManager, where Argus coins trade), swaps in the listed v3 pools only (not every stablecoin pair's arbitrage), and ArcLaunchpad trades.
  - Each swap is matched to a listed coin by pool (`ArcToken.quoteAddress`, new) and decoded with `decodeSwapLog`.
  - The coin's row or phone card flashes green on a buy and red on a sell. There are two alternating animations per side, so back-to-back trades each restart the flash.
  - Updates are batched every 150ms.
  - The "● live" badge counts trades per minute.
  - With the market engine connected, a trade the socket missed still flashes: the engine's trade count going up, with the side taken from the price move.
- **Lint:** `SortTh` moved out of the Terminal's render, so headers aren't remounted on every render.

### Compact forms and pages (2026-09-26, round 2)
- Swap and bridge forms are 420px at most (`.form-page`, `.swap-box`, `.swap-input`, `.swap-info`, `.swap-note`), with smaller inputs, presets and buttons.
- Content pages (Rewards, Burn, Clans, Feed, Transfers, Alerts, Leaderboard) share `.content-page` (centered, `--page-w`, 820px by default) and `.page-h` titles. Stat cards, the Portfolio total, the PnL chart and the profile banner are smaller.
- Other trade ages (Feed, discovery, trader pages, Rewards history, launchpad trades) count up live too.
- Not changed: at 1181–1340px wide the coin page's chart column is narrow (both side panels are open). Collapsing the Tokens panel on coin pages would fix it; that's a layout decision for the owner.
- **Tests:**
  - `bun scripts/test-live-trades.ts`: ages, merging GeckoTerminal's swaps with the chain's, and the live holder count.
  - `bun scripts/test-chart-motion.ts`: pop flights and the live end of the line.

## Argus integration (ARCDEX)

Every Argus coin across all 8 Portals, live, the way argus.world does it: **GeckoTerminal is the primary data source; Arc RPC fills in only what GeckoTerminal doesn't carry.**

- **Market list — `api/argus.ts` (edge).** Server-side aggregator of GeckoTerminal. Sources: $ARGUS's own pools, which also carry the ARGUS-quoted launches; the `argus` dex pools by 24h volume; and new pools. One row per token, its deepest pool. CDN-cached `s-maxage=60`; partial results (some calls throttled) are cached only 15s. It works to a 17s time budget, so a throttled upstream yields a shorter list, never a timeout.
  - **Stored list (v4 `arcdex_kv`):** the last list is kept in Supabase and served at once (~0.2s); a stale one is rebuilt in the background (`waitUntil`). A throttled rebuild keeps coins it missed for 15 minutes. Before the v4 migration, a cold CDN still means a 10–17s build.
  - The browser keeps the last list too (`localStorage` `arcdex:market:v1`, ≤24h), so a returning visitor's Terminal paints instantly.
  - `/api/gecko` saves each good GeckoTerminal answer to `arcdex_kv` and serves that copy (≤6h old, `X-Arcdex-Age` header) when GeckoTerminal throttles, instead of passing the 429 to the browser.
  - GeckoTerminal quirk: on `/tokens/{X}/pools`, `fdv_usd`/`market_cap_usd` describe **X**, not each pool's base. Those caps are dropped and refilled from `/tokens/multi/…`.
  - The Terminal merges refreshes, so a short (throttled) list doesn't remove coins; a coin drops out after 10 minutes unseen.
- **Token page — `src/arcdex/pages/ArgusTokenPage.tsx`**, opened for any Terminal row with `launchpad === 'Argus'`.
  - **Straight from the chain (`src/arcdex/api/poolSwaps.ts`):** every swap in the pool. History comes from `eth_getLogs` on Blockdaemon, newest first and drawn as it arrives. Each new swap is pushed over Arc's WebSocket the moment its block lands, and gaps after a reconnect or a background tab are backfilled.
    - Swaps drive the live price (the pool price after the last swap), the Swaps list, the chart's candles (1s/15s on-chain only; 1m+ merged onto GeckoTerminal's older candles, `lib/candles.ts`) and the chart's trader avatars.
    - Makers are each transaction's sender, batch-fetched. ARGUS-quoted coins are priced through the ARGUS/USDC v3 pool's `slot0`.
    - GeckoTerminal's live trades are polled every 3s while the tab is visible (`getArgusTrades(..., { proxyOnly: true })`: the paid key through `/api/gecko`, whose `/trades` answers are CDN-cached 2s and never served stale). `mergeSwaps` in `poolSwaps.ts` merges them: whichever of GeckoTerminal, the engine and the chain has a swap first shows it, and the chain's or engine's copy replaces GeckoTerminal's (matched by id or transaction). The first page is history; later ones are live.
    - GeckoTerminal's full trade list (with the free direct fallback) is used only if the chain can't be read.
  - **True holders (`/api/holders`, `api/_holdersCore.ts`, hook `api/holders.ts` → `useChainHolders`):** every holder's exact balance, rebuilt from the token's Transfer logs from the block its contract was created in (binary search on `getCode`). Stored in Supabase (v4 migration), so each request only scans new blocks.
    - A token's first count runs in ~14s slices across requests. The page polls while it runs and shows GeckoTerminal's count meanwhile. ARGUS, the busiest (~2 transfers per block), takes a few minutes the first time.
    - **Live count (`useLiveHolderCount`):** the index's count plus the Transfer logs after its `scanned_to` block. A wallet going from 0 to a balance adds one; one selling everything takes one away. Re-checked every 6s and 1.5s after each new trade; if the index moves mid-read the answer is thrown away and re-read. Shown in the header stat, the Holders tab and on launchpad coin pages.
    - The Terminal's Holders column comes from `arcdex_holder_scans` for coins scanned within about a day.
    - The Holders tab lists the top 50 on-chain holders (the liquidity pool and burn address are tagged), with ARCDEX PnL and theses for those who trade here; "On ARCDEX" shows the old ARCDEX-only view. Top-10 % excludes the pool and burn address.
  - From GeckoTerminal via `/api/gecko`: 5m/1h/6h/24h change, MC/FDV (scaled to the live price), liquidity, 24h volume, buys/sells, top-10 % (until the holder index is complete), GT score, honeypot flag, banner, description and socials.
  - From Arc RPC (`getArgusOnchain` in `src/arcdex/api/argusMarket.ts`): creator wallet, Portal #, hook, creator buy/sell tax, bonded. Each Portal is decoded with its own ABI.
  - Portal 8 records have no creator, so its "Creator payout wallet" comes from the creator registry's `payoutOf`.
- **Swap — `src/arcdex/components/ArgusSwapWidget.tsx`.**
  - `buildSwapRoute` gets the v4 PoolKey from `PositionManager.poolKeys(bytes25)` and verifies `keccak(key) == poolId` before using it.
  - Each trade approves the exact amount, runs `simulateContract` with the user's account for the real output, and sets min-out from the chosen slippage.
- **Copycat tickers.** Argus launches are permissionless, and several use the `USDC` ticker. `copycatOf()` flags them in the Terminal ("⚠ Not real USDC") and with a banner on the token page.
- **Upstream key (optional).** Set `COINGECKO_API_KEY` in Vercel to move `/api/argus`, `/api/gecko` and `/api/arcd` to CoinGecko's on-chain API (GeckoTerminal's own data, argus.world's source): same data, dedicated rate limit (`api/_geckoterminal.ts`). Without it, the free GeckoTerminal API is shared by IP and can throttle under load.
  - Pro and Demo keys look alike (`CG-…`): the key is tried on `pro-api.coingecko.com`, then on `api.coingecko.com` (Demo); a key neither accepts falls back to the free API, so a bad key can't break the site.
  - Every response carries `X-Arcdex-Upstream: coingecko-pro | coingecko-demo | geckoterminal`, which shows the key is active without exposing it. Tests: `bun scripts/test-geckoterminal.ts`.
  - The owner sets the key in Vercel project `app` (Production) themselves; it takes effect on the next deployment. Set on 2026-09-25.
  - **Out of credits (found 2026-10-01):** the Pro key's plan had used its monthly credits, and every call answered 429 "monthly credit limit reached" (code 10006). That isn't a rejected key, so nothing fell back: `/api/arcd` returned no market (the landing's $ARCD market cap and 24h change showed "…") and took 18s. Now a key out of credits is left alone for 30 minutes at a time and the free GeckoTerminal API answers (`OUT_OF_CREDITS_BENCH_MS`, tested in `scripts/test-geckoterminal.ts`). The free API is shared by IP and throttles under load: the owner should turn on overage or renew the plan in the CoinGecko dashboard. `/api/arcd` also falls back to the market engine's own $ARCD numbers, and every part of it has a time budget (it answers in about 2s).
- The on-chain Portal reader in `src/arcdex/api/argus.ts` is kept only as a fallback if `/api/argus` fails entirely.

## Every other Arc launchpad (2026-09-26)

The Argus integration above, extended to every launchpad GeckoTerminal lists on Arc: their coins are in the Terminal, open the full coin page, and trade through ArcDexSwapRouter wherever they sit in a Uniswap pool.

- **Registry — `api/_launchpads.ts`** (shared by the server list and the app):
  - Each launchpad has a name, a badge color, a site, and a regex matched against GeckoTerminal dex ids and names (`_` counts as a separator).
  - Sites are only listed where the address is confirmed (docs, DefiLlama's adapters, the awesome-arc list). ArcPad, Arc.fun, Flipt, Onmi and NebulaPad are recognized but not linked.
  - `isLaunchpadDex` keeps plain DEXes out (Uniswap, Curve, PEGD, …). A new venue named like a launchpad (`.fun`, `pad`, `launch`, `pump`, `meme`) is picked up without a code change.
- **Where each launchpad's coins trade** (from its docs and DefiLlama's Arc adapters, github.com/DefiLlama/dimension-adapters `fees/<name>`):

  | Venue | Launchpads | Routable by ARCDEX |
  |---|---|---|
  | Uniswap v4 | Argus, Minara (fee hook), o1, SolonPad instant mode (no hook), UBI.fun (Flaunch-style hook), graduated Mercuri | yes, if its hook allows it: ERC-20 USDC pools through ArcDexSwapRouter, native-USDC pools through Uniswap's Universal Router (next section) |
  | Uniswap v3 | Tolly (locked 1% pools), RadarDEX (reflection tokens), Archemist, graduated Sashimi | yes, if the pool came from SwapRouter02's factory |
  | Own curve | Mercuri, SolonPad (curve mode) | yes: on the curve itself, until the coin graduates ("Mercuri and SolonPad bonding curves" below) |
  | Own curve or DEX | Sashimi, Warp/CircleWarp (native USDC; graduates to WarpDex, a Uniswap V2 fork) | no: the coin page links to the launchpad |

- **Market list** (`api/_argusCore.ts` `buildMarket`, served by `/api/argus`):
  - Order: Argus first, as before. Then each other launchpad's top 20 by 24h volume, new pools on any listed launchpad, and missing caps filled in.
  - Each row carries `launchpad` (the badge).
  - The launchpads come from GeckoTerminal's `/networks/arc/dexes`, kept 6h in `arcdex_kv` (`arc:launchpads`). If that can't be read, the known ids in `KNOWN_LAUNCHPAD_DEXES` are used.
  - The server fetches 4 launchpads at a time with a Pro key, 2 with a Demo key, and 1 on the free API.
  - The response includes `launchpads`, so the browser's own rebuild (only when the server's copy is partial) asks for just the top 4 on the visitor's quota.
- **App:**
  - Terminal badges and source pills use each launchpad's color (`getLaunchpadColor`). Every non-ARCDEX coin with a pool opens `/token/<address>?pool=…`.
  - The coin page's badge, the About panel's Launchpad row and its link (argus.world only for Argus coins), and the copycat banner all name the coin's launchpad.
- **Trading** (`src/arcdex/api/argusMarket.ts`):
  - `buildSwapRoute(token, pool, createdAt)` routes a v3 pool only when its `factory()` is SwapRouter02's. The router finds v3 pools by (pair, fee), so a fork's pool would be swapped somewhere else.
  - v4 keys come from `PositionManager.poolKeys`. Launchpads that add liquidity through their own hook never register there; for those, the key is read from PoolManager's `Initialize` log within ±60k blocks of the pool's GeckoTerminal creation time. Either way, the key must hash to the pool id before it's used.
  - `bestSwapRoute` tries the page's pool, then the coin's other pools (deepest first), so a graduated coin's Uniswap pool is found.
  - The coin page re-checks the route in the background when the pool list refreshes (every 15s); it only starts over ("Finding route…") for a new coin or pool, so a trade clicked during a refresh isn't lost.
  - With no route, the swap widget says the coin trades on its launchpad's own contracts and links there (`venue`). Its fee note names the launchpad's pool fee instead of Argus's creator tax.
- **Known limits:**
  - ArcDexSwapRouter doesn't take native-USDC (address 0) pools; those trade through Uniswap's Universal Router (next section).
  - A hook that only allows its own router shows up at simulation. That's after the exact-amount approval to ARCDEX's router, which can't move funds by itself.
  - Mercuri's and SolonPad's curves trade on ARCDEX (below). Sashimi's and Warp's would need their contract ABIs, which aren't published.
- **Tests:**
  - `bun scripts/test-launchpads.ts`: recognition, discovery, the multi-launchpad build (order, concurrency, dedupe, caps, streaming) and Initialize-log key decoding.
  - Browser checks cover the Terminal pills and badges, a Tolly v3 route, a Minara v4 route via the Initialize fallback, the Warp link, and a fork-factory pool being refused.


## Native-USDC v4 pools, through Uniswap's Universal Router (2026-09-26)

Minara, SolonPad's instant launches and other launchpads open their Uniswap v4 pools against Arc's native USDC (`currency0 = 0x0`, 18 decimals). ArcDexSwapRouter only takes ERC-20 USDC pools, so these trade through Uniswap's own Universal Router, with ARCDEX's fee taken in the same transaction. Nothing new to deploy.

- **Code:** `src/arcdex/api/universalRouter.ts` (encoders, router and quoter lookup, Permit2). `buildSwapRoute` returns `{ kind: 'v4native', key }` for them; `ArgusSwapWidget` trades them in `submitNative`.
- **Contracts** (Uniswap's deploy lists for Arc): Universal Router 2.1.2 `0x8702…2650`, else 2.1.1 `0x4fca…9fb1`; V4Quoter `0x8Dc1…8F94`; Permit2 `0x0000…8BA3`. The router and quoter are used only after their `poolManager()` answers Arc's PoolManager `0x8366…0951`.
- **Buy**, one transaction, `msg.value` = the USDC (the 6-decimal amount × 10¹²):
  - `TRANSFER` each fee share (referrer, then fee wallet).
  - `V4_SWAP`: `SWAP_EXACT_IN_SINGLE`, `SETTLE_ALL` native, `TAKE_ALL` the token ≥ min out.
  - `SWEEP` native back to the trader: a partial fill's unswapped USDC, so nothing stays in the router.
- **Sell**: the token approves Permit2 (exact amount), Permit2 approves the router (exact amount, 30 minutes), then one `execute`:
  - `V4_SWAP`: `SWAP_EXACT_IN_SINGLE`, `SETTLE_ALL` the token through Permit2, `TAKE` the native USDC to the router.
  - `PAY_PORTION_FULL_PRECISION` each fee share. Each is a share of what's left, so each gets its exact share of the whole.
  - `SWEEP` the rest to the trader, ≥ min out.
- **Fee:** as ArcDexSwapRouter charges it. `feeBps` (2%) is read from that router and paid to its `feeWallet()`, `referralShareBps` (15%) of it to the referrer: the one bound there (`referrerOf`), else the visitor's stored invite (`referrerFor`), never the trader. The Universal Router doesn't bind referrers on-chain.
- **Safety:** quoted on the V4Quoter through the pool's hook; min out (slippage) enforced on-chain; over 15% price impact needs the tick box; the exact `execute` is simulated before signing, so a hook that refuses the router stops there.
- **Encoding:** both Arc deployments are built against v4-periphery whose `ExactInputSingleParams` has `minHopPriceX36` (sent as 0). `ADDRESS_THIS` is address(2), `OPEN_DELTA` is 0.
- **Cash (max) on any buy** leaves 0.15 USDC. Arc takes gas from the same USDC balance, up front, so a buy of all of it passes the simulation and then reverts on-chain; it also leaves gas to sell.
- **Tests:** `bun scripts/test-native-pools.ts`: selectors, commands and actions, the swap struct byte for byte against an independent encoding, fee shares, and the router's own arithmetic for sells (portions) and buys (partial fills). Browser checks cover a Minara coin's buy and sell (the signed transactions decoded), a bound referrer's share, a self-referral ignored and Cash (max).

## Mercuri and SolonPad bonding curves (2026-09-26)

Before graduating, a Mercuri coin, or a SolonPad coin launched in curve mode, trades only on its own bonding curve. ARCDEX now trades it there, from the trader's wallet, as those launchpads' own sites do. The coin is found from its address alone, so it works whether GeckoTerminal lists it or not (search → paste the address → Open token).

- **Code:** `src/arcdex/api/curves.ts`: factory lookups, curve state, quotes, the buy and sell calls, and trade-event decoding. `SwapRoute` has `{ kind: 'curve', curve }`, traded in `ArgusSwapWidget.submitCurve`.
- **Contracts:**
  - **Mercuri** (github.com/mercuri-finance/mercuri-launch-contracts, v1.0.0 as deployed): LaunchFactory `0x8f5D…59EB` `curveOf(token)`.
    - Each curve: `buy(minTokensOut, referrer, deadline)` payable; `sell(tokensIn, minUsdcOut, referrer, deadline)` after an approval.
    - Views `quoteBuy`, `quoteSell`, `phase()` (0 trading, 1 sold out and graduating: sells only, 2 graduated), `price()`, `progressBps()`.
  - **SolonPad** (github.com/solonlend/solonpad-skill): Pons V2 factory `0xd6b8…5A3b` `getLaunchedToken(token)`.
    - Each curve: `buy(quoteIn, minTokensOut, recipient)` payable, with `msg.value == quoteIn`; `sell(tokensIn, minQuoteOut, recipient)` after an approval.
    - No quote view: buys and sells are quoted by simulating them from the trader, with `minOut` 1 (a zero minimum can revert, `MinimumOutputRequired`).
    - Curves quoted in another ERC-20 (`isNativeQuote() == false`) aren't traded here.
  - Both take native USDC (18 decimals) as `msg.value`. Mercuri's refund on a buy that sells the curve out, and SolonPad's partial-fill refund near graduation, go to the caller: the trader.
- **Fee:** ARCDEX's 2% comes from ArcDexCurveRouter (`0xF8e8…6441`, "Deployed Contracts" above), the default in `api/_curves.ts`.
  - **With it:** trades go through the router, and the fee is taken in the same transaction. Sells are approved to the router. The widget shows Platform fee 2% (read from the router) and the curve's own fee.
    - Quotes: a buy is the curve's quote for what's left after the fee. A Mercuri sell is the curve's `quoteSell` minus the fee. A SolonPad sell is the router's own `sellSolon`, simulated after the approval.
    - `api/curves.ts`: `loadCurveRouter`, `quoteRouterBuy`/`quoteRouterSell`, `routerBuyCall`/`routerSellCall`, `curveSpender`. A configured router that can't be read stops the trade; it's never skipped.
  - **Without it (`VITE_ARCDEX_CURVE_ROUTER_ADDRESS=off`, as before the router was deployed):** ARCDEX adds no fee. ArcDexSwapRouter can't call a curve, and a fee sent in a second transaction wouldn't be atomic. The widget shows Platform fee 0% and the curve's own fee (1%), plus SolonPad's creator tax.
  - Mercuri pays 0.20% of each trade (out of its 1% fee) to the referrer a trader names on its first Mercuri trade, for all of that trader's later Mercuri trades, on the curve and in the graduated pool. ARCDEX names its fee wallet: from the widget for a wallet trading directly (`ArcDexSwapRouter.feeWallet()`), and from the router for the router itself (Mercuri's trader for everything routed).
  - Those shares accrue in Mercuri's FeeManager `0x31D1…2580`: the fee wallet claims them with `claim(to)`.
  - After graduation the coins trade in their Uniswap v4 pools with ARCDEX's 2%: Mercuri's pools pair with ERC-20 USDC (ArcDexSwapRouter), SolonPad's with native USDC (the Universal Router).
- **Snipe tax:** buys right after launch pay a launch snipe tax (Mercuri: from 99%, to 0 over 120 blocks; SolonPad: `currentSnipeTaxBps(recipient)`). The quote shows it; buying needs its own tick box ("I accept the X% snipe tax"), and the price-impact check sets it aside.
- **Coin page:** with a live curve, the curve is the market.
  - Its Buy/Sell events are the chart and the trades list (`poolSwaps.curveMeta`), read from the chain: they're the curve's complete list. The market engine indexes these curves too, for the Terminal.
  - A trade through the curve router names the router in the curve's event, so the page lists the transaction's sender as its maker (`resolveMakers`, as for pool swaps).
  - Its price leads (Mercuri's events carry it exactly; SolonPad's reserves are re-read after each trade). Supply, name and symbol come from the token when GeckoTerminal has none.
  - A banner shows the way to graduation, and the curve is re-read every 15s while live.
  - Portfolio values held curve coins on their curve, and its Sell sheet (`TokenSwap`) trades them there.
- **Tests:** `bun scripts/test-curves.ts`: every selector and event topic against the published sources, the calls byte for byte (straight to the curve and through the router), and trades decoded from both launchpads' events. Browser checks cover a Mercuri coin opened by address (curve route, fees, price, its trades from its events) and its buy (value, min out, the fee wallet as referrer) and sell (exact approval to the curve). They also cover the snipe-tax confirmation, a graduating curve taking sells only, a SolonPad coin's buy and sell, and the Portfolio's value and Sell sheet.

## Social trading layer (fomo.family-style) — ARCDEX

ARCDEX aims to be the social trading app for Arc. fomo.family (Solana, Base, BNB, Monad, Robinhood Chain, Ethereum) has no Arc support, so that's our gap. Owner decisions (2026-09-25): wallet = account; **2% platform fee, 15% of it to referrers**; onboarding via the in-browser trading wallet plus USDC deposits.

**Identity.** `src/arcdex/lib/identity.ts` `useTrader()` returns the unlocked in-browser trading wallet (one-tap, no pop-ups), or else the connected wallet. Profiles, trades and referrals all belong to that address. `embeddedWallet.ts` fires `WALLET_EVENT` on unlock and lock.

**Database** (`supabase/migrations/20260925000000_arcdex_social.sql`, run by the owner in the Supabase SQL editor). `arcdex_*` tables hold profiles, follows, theses (+likes), and the indexed router trades, referrals and payouts, plus SQL functions for the leaderboard (realized PnL), trader positions and referral stats.
- **Security:** public-read RLS; no client write policies.
- **Verified on PGlite:** safe to re-run, PnL math correct, constraints enforced, anonymous writes blocked.

**Server (Vercel `api/`).**
- `/api/session`: wallet signs a sign-in message (EOA + ERC-1271/6492) and gets a 30-day HMAC token. Needs `ARCDEX_SESSION_SECRET`, which is set. Tests: `bun scripts/test-session.ts`.
- `/api/social`: profile, follow, thesis and like writes for the token's own address only; 20 theses/day.
- `/api/index-trades`: idempotent, throttled indexer of router `Swapped`/`ReferrerBound`/`ReferralPaid` events (v1 from block 22548761, the current router, the deployed ArcDexCurveRouter, and any other curve router `VITE_ARCDEX_CURVE_ROUTER_ADDRESS` names) into Supabase. Pages call it opportunistically. Tests: `bun scripts/test-index-decode.ts`.
- **Live end-to-end check:** `bun scripts/test-social-live.ts` signs in two throwaway wallets against arcdex.online and exercises follow, thesis, like and permissions, then undoes every write. Passed on 2026-09-25.
- Writes and the indexer need `SUPABASE_SECRET_KEY` (or `SUPABASE_SERVICE_ROLE_KEY`) in Vercel. The owner sets it; until then they return 503 and the UI shows empty states.

**Client.**
- `src/arcdex/api/social.ts`: reads via the Supabase anon key; writes via `/api/social`, signing in automatically.
- Pages: `TraderPage` (profile, follow, positions with live PnL, top trades, theses), `LeaderboardPage`, `FeedPage` (everyone/following), `RewardsPage` (invite link, referral earnings).
- On a coin page:
  - chart trader avatars (`PriceChart` `trades` prop, with the overlay above the canvases);
  - `TokenSocialTabs` (Trades / Top traders / Thesis);
  - `SafetyPanel` (dev sold, dev %, top-10, tax, honeypot, thin liquidity);
  - `PositionCard` (PnL and share card).
- `ArgusSwapWidget`:
  - reads `VERSION`/`feeBps`/`referralShareBps` from the chain (`lib/routerInfo.ts`); v1 and v2 ABIs;
  - passes the referrer on v2;
  - $5–$100 quick buys; a price-impact warning at 5% and confirmation required at 15%;
  - one-tap trades via the trading wallet; a Share card after each trade.
- Referrals:
  - `lib/referral.ts` captures `/r/<name>` and `?ref=<username|address>` first-touch, and loads Supabase lazily. `referralLink()` returns `https://arcdex.online/r/<username|address>`.
  - The router binds the referrer on-chain on the first referred swap.

**fomo parity build (2026-09-25).** fomo.family was toured feature by feature (read-only, in Chrome) and rebuilt for Arc.
- **Database v2:** `supabase/migrations/20260925120000_arcdex_social_v2.sql` (tested on PGlite). **The owner must run it in the Supabase SQL editor.** Until then, the Holders tab, clans, most-held, trader stats, PnL chart, closed positions, multi-buys and transfer notes are empty. The rest of the app keeps working.
  - Adds `banner_url` on profiles, `arcdex_clans`, `arcdex_clan_members` (one clan per wallet) and `arcdex_transfer_notes`.
  - Adds the view `arcdex_positions_v`.
  - Adds these functions: `arcdex_token_holders`, `_most_held`, `_trader_stats`, `_pnl_history`, `_closed_positions`, `_multi_buys`, `_clan_leaderboard`, `_clan_members_pnl`, `_clan_holdings`.
  - `ProfileEditor` sends `banner_url` only when it changes, so profile saves keep working before the migration.
- **Server:** `/api/social` adds `clan.create/join/leave/update` and `transfer.note`. A transfer note must match an on-chain USDC `Transfer` from the signed-in wallet in that transaction's receipt. `/api/argus` attaches `bonded` flags (`api/_argusBonded.ts`, two multicalls).
- **Routing:** `lib/router.ts` provides real URLs, rewritten to the SPA by `vercel.json`:
  - `/token/:addr?pool=`, `/profile/:addr|username`
  - `/clans`, `/clans/:slug`
  - `/leaderboard`, `/feed`, `/alerts`, `/rewards`, `/transfers`
  - `/portfolio`, `/launchpad`, `/swap`, `/bridge`
- **Prefs:** `lib/prefs.ts`, stored in localStorage under `arcdex:prefs:v1`. Covers quick-trade buy/sell presets, blur balances, watchlist, recents, alert sound and minimum size, and discovery panel layout.
- **Shell (`App.tsx`):**
  - Left `DiscoveryPanel` with these tabs:
    - Alerts: following/everyone, min size, sound, grouped multi-trader buys.
    - Tokens: Watchlist, Crypto, Trending, Most held, Graduated, Bonding.
    - Leaderboard: clans, traders, your rank.
    - Feed.
    - The panel can be split into 2 columns or collapsed.
  - Right rail: trading wallet, "Follow top traders", "Discover clans".
  - Bottom `TickerBar`: blue chips and Arc status.
  - `SearchBox`: recents, All/Tokens/Users/Clans, inline Follow, "/" to focus.
  - `AccountMenu`: cash, Deposit, profile, Settings (presets, blur, sound), Transfers, Rewards, Clans.
- **Coin page (`ArgusTokenPage`):**
  - Header: watchlist star, copy CA, website, X, and search on X. The tab title reads `$MC | SYMBOL | ARCDEX`. The badge says ARGUS only for real Argus launches.
  - `PriceChart`:
    - Line or Candles, Price/MCap switch, screenshot, fullscreen. The line is green while the visible window is up and red while it's down, following pans and zooms.
    - Every coin opens on 15m, Line and Price (owner's request, 2026-09-27). A switch holds while the coin is open and isn't remembered. `lib/chartStyle.ts` keeps every chart on the page on one style.
    - Overlays: Trades, My swaps, Thesis marks, Friends only, Min size.
  - `TokenSocialTabs`:
    - Holders: position, PnL, avg entry MC, hold time, thesis.
    - Swaps (the first tab, open by default), like DexScreener's transactions: Date, Type, USD, amount, Price, MC at trade, Maker (the wallet), tx link; min size. The date is each swap's age counting up live (`12s ago` → `5m` → `3h` → `2d` → `4mo` → `1y`, `lib/ago.ts` and `components/Ago.tsx`: one shared 1-second clock for the whole page). New swaps flash in at the top.
    - On a narrow card the Swaps columns make way for Maker, which always shows: MC first, then Price, then amount (container queries on `.swaps-table` in `arcdex.css`, checked from 250px to 990px cards).
    - Thesis: threads, live position.
    - Top traders.
  - `AboutPanel`: 5M/1H/6H/24H, buys vs sells, volume, buyers vs sellers, links, View more.
  - `PositionCard`: Open/Closed.
  - Swap widget: editable presets (✎) and an "Unverified token" note.
- **Profile (`TraderPage` + `PnlChart`):**
  - Identity: banner, mutuals, clan badge, avg hold, trades, joined date.
  - Share, 𝕏, Send cash (`CashModals`), Follow/Edit.
  - Top 5 trades; PnL chart for 24H/7D/30D/All; realized PnL and volume for the chosen period.
  - Own page: cash with Deposit/Withdraw.
  - Positions: Open/Closed, sort, show dust. Pinned most-liked thesis. Swaps: All/Buys/Sells.
- **Other pages:**
  - Rewards: total earned, this week, `/r/` link. Tabs:
    - Referrals: each referred wallet and what they've paid you.
    - Creator rewards: `getCreatorRewards()` rebuilds 60% of the creator tax from ArcLaunchpad `Trade` logs, capped at the last ~3 days.
    - History: payouts.
  - Leaderboard: Traders/Clans, share your rank.
  - Clans: list and create, clan page (profit, top 3 coins, holdings, members/feed/thesis, Follow all).
  - Transfers: USDC in/out with notes.
  - Alerts.
- **Completed afterwards (2026-09-26)** — the items first left out:
  - **Card deposits:** Circle's Onramp Kit (`@circle-fin/onramp-kit`). Supports debit card, Apple Pay, Google Pay, and bank transfer in some regions; USDC is delivered straight to the user's wallet on Arc.
    - `api/onramp.ts` (Node runtime): `GET` returns `{enabled, sandbox}`; `POST` mints a 30-minute widget session for the signed-in wallet only.
    - UI: `components/CardDeposit.tsx`, the "Card" option in the Deposit modal.
    - **Owner setup:** since 2026-10-18 the route runs on the engine; see "Card deposits served by the engine" below (`CIRCLE_ONRAMP_API_KEY` on Railway, KYB with arcsense.site as the web URL). Until the key is set, the tab says card deposits are "being switched on".
  - **2FA:** an optional passkey on the trading wallet (`lib/embeddedWallet.ts`, WebAuthn PRF). With it on, the AES key is HKDF(PBKDF2(passcode) ‖ PRF output), stored as a v2 blob.
    - Unlock and export ask for the passkey; turn it on or off in the Trading wallet panel.
    - Tests: `bun scripts/test-wallet-2fa.ts`.
    - "Sign out of all devices" (Settings → Account) revokes session tokens server-side: `arcdex_session_revocations`, checked in `/api/social` and `/api/onramp`.
  - **Languages:** `lib/i18n.ts` with `t()`. Code imports it as `T`, because many files use `t` as a loop variable. Strings are keyed by their English text; `N_()` marks module-level strings.
    - Languages: en, fr, es, pt, sw, de, zh, in `lib/i18n/<lang>.ts`, each loaded on demand. 933 strings each, all complete.
    - Pickers: Settings → Language, the avatar menu, the pre-connect picker, and the landing nav. The app remounts on a language change.
  - **Points** (ARCDEX's rewards program): rolling 30-day seasons from 2026-09-25.
    - Scoring: 1 pt per $1 traded, 20% of referrals' points, 10 pts per active day, and 2 pts per like from traders (capped at 500).
    - SQL: `arcdex_points` / `arcdex_points_of`.
    - UI: Rewards → Points, Leaderboard → Points, and the profile stat.
  - **Chart indicators** (`lib/indicators.ts`, tested by `bun scripts/test-indicators.ts`): Volume, MA 7/25/99, EMA 20, Bollinger (20, 2), VWAP, RSI 14 (in its own pane).
  - **Account menu:** Manage account, Contact support (private `arcdex_support_tickets`, 5/day), and desktop notifications for Alerts.
  - **Database v3:** `supabase/migrations/20260926000000_arcdex_social_v3.sql`, tested on PGlite. **The owner must run it** after v2. It adds points, support tickets, session revocations and `arcdex_fee_stats()`.

## Landing page + $ARCD (official coin) — buyback & burn

- **Routing:** `arcdex.online/` is the landing page (`src/arcdex/landing/`). It's a separate ~16 KB bundle with no wallet libraries: `src/main.tsx` picks it for `/`, and everything else loads the app via `src/appMain.tsx`.
  - The app's Terminal now lives at **`/app`**. `/r/<name>` referral links are captured first, then land on the landing page.
- **$ARCD:** `0x4b93446882d29e094181b2fae14b126577a2676c` — ARCDEX (symbol ARCD), an Argus Portal 8 launch, created 2026-09-24.
  - Supply: 1,000,000,000, 18 decimals. There is no `mint`, `owner` or `burn` function; it does have Argus hook, portal and holder-reward functions.
  - Pool: ARCD/USDC on Uniswap v4, `0x87b65f…9897`. Constants live in `lib/arcd.ts`.
- **Policy shown on the page (owner's decision):** 100% of ARCDEX's own fee revenue buys back $ARCD and burns it.
  - Sources: 85% of swap fees (after the 15% referral share), the launchpad's 1% plus 40% of creator tax, and 90% of bridge fees.
  - Burn = transfer to `0x…dEaD`. The Argus token excludes that address from rewards.
  - Buybacks and burns are **manual**, done from the fee wallet `0x2742…86Bb`.
- **Data:** `GET /api/arcd` (edge, CDN 60s) returns market (GeckoTerminal), burned (`balanceOf(dEaD)`), fee-wallet USDC/ARCD, recent burns (last ~2 days of Transfer-to-dEaD logs) and `arcdex_fee_stats`.
- **`/burn` (in the app):** a public dashboard. When the connected wallet is the fee wallet, it also shows owner controls: "Buy back $ARCD" (opens the coin page) and "Burn $ARCD" (transfer to `0x…dEaD`, with confirmation).
  - The navbar 🔥 ticker shows $ARCD burned and links here.

## Whitepaper + roadmap (2026-09-26)

- **Roadmap data:** `src/arcdex/landing/roadmap.ts` is the one source for the landing page's `#roadmap` section (translated), the whitepaper and the X images.
  - `ROADMAP_START` (Phase 1's Monday, UTC) and `PHASE_DAYS` set every date. To move the plan, change `ROADMAP_START`. Each card's status (Planned, In progress, Done) follows the clock.
  - Items with `dep: true` get a †: they're built in the phase but go live only once a partner, an audit or a regulator allows it.
  - Strings are marked with `N_()`; new ones go into all six dictionaries.
- **Landing:** a `#roadmap` section (Phase 0 "Live now" + 7 phases) and a `#whitepaper` card (read, download the PDF, share on X), with links in the nav and footer.
- **Whitepaper:** `/whitepaper` (`landing/Whitepaper.tsx` + `whitepaper.css`, English only; `VERSION` and `PUBLISHED` at the top).
  - `whitepaper.html` is its own Vite entry, so X link previews read its OG/Twitter tags. `vercel.json` rewrites `/whitepaper` to it, and `src/main.tsx` routes it in dev.
  - The print styles make the PDF: a full-bleed dark cover, then A4 pages numbered by `@page` margin boxes.
  - `?card=cover` (1600×900) and `?card=roadmap` (1080×1350) render the images for X.
- **Files in `public/`:** `arcdex-whitepaper.pdf`, `arcdex-whitepaper-x.png` (also the link-preview image) and `arcdex-roadmap-x.png`. They're committed, not built, so regenerate them after editing the whitepaper or the roadmap:
  - build, run `vite preview --port 4173`, then `node scripts/whitepaper-assets.mjs` (options in its header);
  - check the PDF has no near-empty page (v1.0 is 8 pages).
- **Phase 1 needs the owner:** the swap fee cut (now 2% → 0.5%, the owner's decision D2 on 2026-10-15) is `setFeeBps(50)` on both Arc routers, by their owners, from `/admin` → Fees ("Fees: 0.5% on spot" below). Cashback is paid from the fee wallet. The site doesn't do either by itself.

## Speed + live data (2026-09-25)

- **Database v4:** `supabase/migrations/20260927000000_arcdex_speed.sql`, tested on PGlite. **The owner must run it** after v3. Until then, `/api/holders` answers 503 (pages show GeckoTerminal's count), and `/api/argus` and `/api/gecko` work as before, without their stored copies.
  - `arcdex_kv` (private): last good upstream responses.
  - `arcdex_holder_scans` and `arcdex_holder_balances` (public read): the holder index.
  - `arcdex_apply_holder_deltas()` (service role only): applies one contiguous block range at a time, so two scans can't double-count.
- **Arc RPC for logs — `api/_arcLogs.ts`,** shared by edge functions, the browser and scripts. Measured endpoints:
  - Blockdaemon: 100k-block `getLogs`, bursts OK, CORS, but limited history; older ranges say "pruned". That was ~900k blocks (≈5 days) on 2026-09-25, and ranges ~320k blocks back were already pruned on 2026-09-26. `scanLogs` falls back to the archives on "pruned".
  - Beam (`rpc.beamrpc.com`): full archive, 10k ranges, bursts OK.
  - public and QuickNode: full archive, 9k ranges, about 2 calls/s.
  - drpc: free plan refuses history. The explorer is behind a Cloudflare challenge.
  - `scanLogs` sends recent blocks to Blockdaemon and older ones across the archives, 5 workers in parallel. It splits on "max results" (20k logs per answer) and on timeouts, and returns the contiguous prefix it finished before its deadline.
- **Bundle:** `/app` loads ~0.7 MB of JS (was 2.58 MB).
  - ConnectKit removed (see Tech Stack).
  - The WalletConnect connector's eager `setup()` is skipped (`lazyWalletConnect` in `wagmi.ts`).
  - supabase-js replaced by a 100-line read-only PostgREST client, `lib/postgrest.ts`; `scripts/test-postgrest.ts` checks it matches supabase-js.
- **Scrolling:**
  - `.main-content` scrolls any page without its own scroller (Swap, Bridge, Portfolio and Launchpad were cut off below the fold).
  - `.app-shell` falls back to `100vh` where `dvh` isn't supported.
  - The chart no longer captures the mouse wheel or vertical swipes (zoom with a pinch, the time axis, or the wheel in fullscreen).
- **Tests:** `bun scripts/test-candles.ts`, `bun scripts/test-postgrest.ts`. Live against mainnet, no funds or keys:
  - `bun scripts/test-pool-swaps.ts`: on-chain swap loading and prices vs GeckoTerminal.
  - `bun scripts/test-holders.ts [token] [createdIso]`: a full holder count; it must report 0 negative balances.

## Every screen size: nothing off-screen (2026-09-30, owner's request)

"All features and buttons reachable, no button out of screen, on tablets and every size."
- **Measured first.** The top bar overflowed by 151px at 1280px, 88px at 1100px and 164px at 1024px, cutting off Connect Wallet and the language picker. On a 320px phone, opening search pushed Connect Wallet off the screen, and the results sheet (like every top-bar menu) sat partly under the tab bar.
- **The top bar** (`arcdex.css`, the "top bar is never wider than the screen" block): less important things drop out as the screen narrows, and each is still reachable elsewhere. The right side (language, account, Connect Wallet) never shrinks, and the links scroll sideways only as a last resort.

  | Width | What changes |
  |---|---|
  | ≤1480px | the secondary links (Feed, Leaderboard, Clans, Rewards; also in the left panel and the account menu) and the "Arc Mainnet" label drop out |
  | ≤1320px | the burn ticker is just its 🔥, still the way to /burn |
  | ≤1180px | the MAINNET badge goes and the links get tighter |
  | 901–1024px | the logo icon alone |
  | ≤900px | the links move into the ☰ drawer |
  | ≤767px | the phone layout, with the tab bar |

  - AUTOTRADE is a highlighted link right after Terminal.
- **The drawer (≤900px)** lists every page: Terminal, Feed, Leaderboard, Clans, Rewards, Launchpad, Swap, Bridge, Portfolio, Autotrade, Alerts, Transfers and $ARCD burn (`MOBILE_NAV` in `App.tsx`).
- **Phones (≤600px):** search opens as a full-width row under the top bar (its position is in the stylesheet, not inline, so the phone rule wins). Any menu open in the top bar lifts it above the tab bar (`.top-navbar:has(.menu-pop)`).
- **Checked (2026-09-30)** with an in-page audit: interactive elements off-screen and not in a scrollable box, and sideways page scroll.
  - Pages: /app, /autotrade, /swap, /bridge, /launchpad, /portfolio, /leaderboard, /feed, /clans, /rewards, /transfers, /burn, /alerts, a coin page, and the landing.
  - Widths: 1920, 1440, 1366, 1280, 1180, 1100, 1024, 1000, 960, 901, 820, 768, 390, 360 and 320px. Nothing off-screen.

## Search: any coin, by name or contract address (2026-09-30, owner's request)

- **`lib/coinFinder.ts` `useCoinFinder(query, local)`:** the coins the page already has, at once. Then, from two characters, each source capped at 5s so none holds the others back:
  - the engine's `GET /v1/search?q=`: every launch in its memory and its Postgres (`HistoryStore.searchTokens`), on every launchpad;
  - GeckoTerminal's `/search/pools`: names or token addresses, through `/api/gecko`;
  - for a full address no one lists, the token's own `symbol()`/`name()` on-chain.
- Merged by address and ranked with the Launchpad's matcher, `searchScore` in `api/_marketProtocol.ts` (shared with the engine): exact ticker or address, then prefixes, then contains; bigger coins first among equals.
- **Top bar (`SearchBox.tsx`):** coins with name, launchpad and MC. Enter opens the best match. A wallet address says "No token at this address", and View trader still works.
- **Terminal:** while its search box has text, "More on Arc" under the list shows coins the list isn't showing (`components/FoundOnArc.tsx`). The list itself still follows its tab and filters.
- **Checked:** a coin launched minutes earlier on an unlisted launchpad (NATFLEX), found by address and by name; a wallet address (no token, view as trader); and a 320px phone.

## Phones: native-app layout (2026-09-26)

One breakpoint, `max-width: 767px` (`lib/useMobile.ts`, and the last block of `arcdex.css`). Desktop is unchanged.
- **Shell:** a bottom tab bar (`MobileTabBar`: Home, Signals, Swap, Portfolio, More; Feed moved to More on 2026-09-30) replaces the hamburger. "More" is a sheet with every other page, the trading wallet, and the lists drawer (watchlist, trending, most held). The top bar respects safe areas (`viewport-fit=cover`).
- **Coin pages** (Argus, launchpad, other tokens) are pushed screens. The top bar has a back arrow (in-app history depth in `App.tsx`), and there is no tab bar.
  - Order: header → chart (edge to edge, 300px) → stats → tabs → position/safety/about.
  - A sticky Buy / Sell bar (`TradeBar`) opens the swap box in a bottom sheet (`Sheet`); widgets take `initialMode`.
- **Sheets (`components/Sheet.tsx`):** portal, backdrop tap / Esc / the phone's Back closes them. Each open sheet adds a history entry. `lib/sheetHistory.ts` keeps the page router from treating those pops as navigation, and `afterSheetClose` navigates only after the sheet's entry is gone. Modals (`.modal-card`) and dropdowns (`.menu-pop`) also open as bottom sheets on phones.
- **Trading wallet anywhere:** `openTradingWallet()` (`lib/tradingWalletSheet.ts`) opens it as a sheet. It's linked from More, Connect Wallet (as a first-class option: most phone users have no wallet app), the swap box, Deposit and Rewards. The right rail that holds it is hidden below 1180px.
- **Terminal:** compact rows (a single volume/liquidity line), view chips scroll with Filters pinned, and "Show more" replaces pages.
- **Fixed on the way:** `.token-detail-grid` used `align-items: flex-start`, so on narrow screens the chart column kept the chart's first width (648px) and the chart, controls and holder tables ran off the screen. Leaderboard tables drop a column on phones.
- **Installable:** `public/manifest.webmanifest` (standalone, start `/app`, icons 192/512) plus Apple web-app meta. Added to the home screen, ARCDEX opens full screen with no browser bar.
- **Checked** at 360px and 390px on every main page: nothing wider than the screen, except rows meant to scroll sideways.

## Real-time market engine — `engine/` (2026-09-25)

A long-running Bun service (not on Vercel) that ingests Arc directly and pushes to the site over WebSocket. See `engine/README.md` for architecture, deployment, protocol and tests.
- **Pipeline:** Arc WebSocket + getLogs (`chain/stream.ts`) → launchpad adapters (Argus Portals 7 & 8, ArcLaunchpad, Mercuri, SolonPad) and the swap parser (v4 PoolManager + v3 factory pools) → `MarketEngine` (hot state, 1s–1d candles) → Redis (hot), Postgres (history) and WebSocket/REST.
- **Mercuri and SolonPad (2026-09-27, `launchpads/mercuri.ts`, `solonpad.ts`, `curveBook.ts`):** their launches (`TokenCreated`, `TokenLaunched`) reach the Terminal as new tokens, and their curve trades stream live, until the coin graduates to its pool, which the swap parser reads like any other.
  - Each launch has its own curve contract, so the stream takes every Buy/Sell-shaped event on the chain (address-less topic filters, as for v3 swaps). A curve counts once its factory names it back.
  - Curves come from launch events, or are checked on their first trade: one launched before the engine's window. Each is checked once, however many trades ask at the same time. Definite "not a curve" answers are remembered; a check the chain couldn't answer is retried at the next trade (`curve_check_errors`).
  - SolonPad curves quoted in another ERC-20 (tokenized stocks) are left out.
  - The trade's wallet is the transaction's sender (a router in between names itself in the event). Prices are in native USDC: Mercuri's from the reserves each event carries, SolonPad's from what the trade paid on the curve.
  - Events and addresses are shared with the site: `api/_curves.ts`.
- **Every Arc launchpad (2026-09-30).** GeckoTerminal's Arc venues were traced to their launch contracts from real coins (`engine/scripts/discover-launchpads.ts`). 24h volume then: Argus $4.36M, Peach $840k, Faze $147k, o1 $91k, Minara $20k. Tolly, RadarDEX, Warp and Archemist list no pools any more.
  - **Any launchpad that opens a Uniswap v4 pool at launch** (`launchpads/v4Launches.ts`): a coin whose pool is initialized in the block that created it is a launch. It's named from the contract the transaction went to (`LAUNCH_ENTRY`: Aka.fun, o1, Minara, Long.supply), else "Other" with `entry` set, so new launchpads show up without a code change. Launchpads with their own adapter are skipped (`ADAPTER_ENTRY`), and an adapter's report replaces a generic one.
  - **Peach** (`launchpads/peach.ts`): no published ABI; its events were decoded against each transaction's transfers. Every coin has its own curve contract, priced in the USDC ERC-20, until it graduates to a v4 pool. A curve counts if a launch named it, or if its code matches Peach's curve template and was deployed with USDC as its quote. Curves quoted in other tokens (cirBTC, …) are left out.
  - **Faze** (`launchpads/faze.ts`): one contract launches and trades every coin. `getCoin(token)` gives each coin's quote; only native-USDC coins are indexed (some are quoted in Faze's own FAZE token). Its contract has a sniper tax and buy/sell-window fees, which the safety scanner should read.
  - **Code templates** (`intel/templates.ts`): a launchpad deploys the same contract for every coin, differing only where each deployment fills in its own values. `engine/scripts/learn-templates.ts` learns those byte ranges from real instances and writes `intel/templateData.ts`. Run it with `--check` to see whether today's contracts still match.
  - **Not yet:** Virtuals (Uniswap v2 pairs priced in its VIRTUAL token; the engine reads no v2 swaps yet).
  - Tests: `engine/test/v4Launches.test.ts`, `peach.test.ts`, `faze.test.ts`, on recorded mainnet data (`engine/scripts/capture-*.ts`).
- **Signals and paper trading (2026-09-30, `engine/src/bot`, owner decisions: the owner's own bot wallet on the engine, paper trading first).** Nothing here promises a win rate: the rules and thresholds are starting points, and paper results decide what changes.
  - **Safety scanner (`intel/`)**, one report per coin (`scanner.ts`). Any failed hard check means no signal; a check that can't be answered yet keeps it pending, never passed.
    - **Risk checks don't block (owner's decision, 2026-09-30):** holders (top 10 over 50%, the creator over 15%), `serial` (the creator launched 3+ other coins that day) and `copycat`. A coin that passes every hard check but not a risk check is `risky` (holders not known counts as risky), and a snipe on it becomes a **scalp** (below). A creator who already sold over half their buy is still a hard fail.
    - Why: in the first local runs, 5 of 6 snipe candidates had a creator who bought 49.9% of the supply for $2,500 at launch (one sold it all 110 seconds later). The owner chose to trade them small and fast rather than skip them.
    - Contract: the launchpad's own code (`templates.ts`, learned by `scripts/learn-templates.ts`: Argus P8, Peach, Faze, Mercuri, SolonPad, Aka.fun, o1, Minara coins; Argus P7 coins are clones of `0x1b74…e500`), else what it can do (`bytecode.ts`): mint, freeze, pause, trading switch, fees, limits, upgrade, drain, with a live owner. Also proxies and self-destruct. Every launchpad's standard coin was checked: none can mint, blacklist or pause.
    - Hook: none, a launchpad's own (template: Argus P7/P8), a known shared one, or a custom hook that can change or block swaps (fail).
    - Honeypot (`honeypot.ts`): a probe contract (`contracts/test/sim/HoneypotProbe.sol`) buys $1 through the real pool and hook, passes it to a fresh address and sells it from there, in one `eth_call` with state overrides. A sale that reverts is a honeypot; a round trip over 25% in a pool worth $2k+ is a tax. `engine/scripts/check-honeypot-probe.ts` checks it on mainnet, including a coin swapped for a deliberate honeypot (`contracts/test/sim/HoneypotToken.sol`).
    - Holders (`holders.ts`: top 10 over 50%, creator over 15%, contracts among the largest left out), bundling (3+ wallets taking over 25% of supply in the first 3 blocks), clusters (`clusters.ts`: 3+ early buyers funded from one source, or by the creator; hubs that paid 25+ wallets don't count), wash trading, the creator selling over half their buy or launching 3+ other coins that day, and copycat tickers.
      - Cluster funding traces a payment from a contract to the transaction's sender: a sell paid by the v4 PoolManager or a curve is the wallet's own transaction and says nothing, and a disperse names whoever sent it. A source whose payouts get no answer over the 100k-block window is counted over the same window in 9k-block slices (every endpoint takes those); a slice without an answer makes it a hub. (Counting only the last 10k blocks, as first built, missed a hub that paid 482 wallets hours earlier and blocked a clean coin.) (Before 2026-09-30, buyers who had sold something showed as a cluster "funded by" the PoolManager.)
    - Templates mask whole values (a fee baked into the code), so a launch with different settings still matches. Relearn with `bun engine/scripts/learn-templates.ts`; a source that can't be relearned keeps its last template.
  - **Signals (`signals/rules.ts`, `bot/bot.ts`):** watches every coin launched in the last 48h from the engine's own trades.
    - **Loosened 2026-09-30** (owner: "trades within 2 minutes, not waiting for 10×; we only need $1–5 a trade"). The rug guard and the safety scan stay as strict. Production's rejection counts weren't reachable from the build sandbox, so the thresholds came from the rules themselves; `GET /v1/bot/rejections` (below) now counts them for the next round.
    - Snipe: 20s–10min old, 6+ buyers (was 8), $200+ bought ($300), buys 1.3× sells (1.5×), no buyer over 25% of buys, not yet 5× from its first trade, within 15% of its peak. Since 2026-09-30 the buyers, the buying and the prices are the market's own (`Flow.organic`): the creator's buys and the launch blocks' are left out, every sale counts.
    - **Momentum fast scalp** (2026-09-30, owner's request: "scan many coins per minute and fast scalp for $1–2"): any watched coin 60s+ old (was 90s) whose last 2 minutes (a rolling tape, `RecentTapes`) show 6+ buyers (3 until 2026-10-01), $100+ bought ($150), buys 1.6× sells (2×), the price up 2–20% (35% until 2026-10-01) and within 8% of the window's high, no buyer over 40% of the buying, and $2,000+ liquidity ($2,500). The same coin again after 30 minutes, not right after its snipe. Signals carry `rule: 'momentum'`.
    - **Cleaner signals (2026-10-01, owner: "refine the trading signals so we have the cleanest signals").** Read from production's first 22 closed trades in the engine's paper book (a small sample; `GET /v1/bot/stats` now has `byRule`, and the Bot results tab shows it, so the next round can check it):
      - The momentum scalp's two winners had 17 and 19 buyers in the window; the three with 3–5 buyers all timed out without moving. It now needs 6.
      - The two that were already up 26% and 29% in the window both lost: the move is capped at +20%.
      - The coins costing 5.9% and 7.8% to buy and sell back lost to their costs. No fast scalp on a coin whose probe round trip is over 5%, no snipe or dip rebound over 12% (`tooCostly`, `MAX_ROUND_TRIP_PCT` in `signals/rules.ts`; the scanner shows it as "costs too much to buy and sell back").
      - Snipes on a risky coin (the creator holding about half the supply) stay fast scalps, as the owner decided on 2026-09-30: 8 took their profit, 1 was closed by the rug guard.
      - Tests: `engine/test/balanceAndSignals.test.ts`.
    - **Signals the bots trade, and bots that learn (the next round, owner: "the signal engine produces signals but the bots are not trading; refine the signal engine to produce quality signals; some bots don't learn and improve").** What production showed:
      - **Why bots skipped signals:** each bot learned one set of entry filters per strategy. A fast scalp comes from two rules that count buyers differently: a snipe on a risky coin counts them since launch (30–450), a momentum burst over two minutes (6–30). A buyer minimum learned on the winning snipe-scalps blocked every momentum signal.
      - **The record by rule** (the engine's paper book): momentum bursts won 4 of 14 (−$7.79), 8 of their 10 losses stopped out within 90 seconds; snipe-scalps won 12 of 16 (+$11.79).
      - **Filters per kind of signal (`bot/learner.ts`):** `StrategyTuning.rules` holds learned filters for `momentum`, `snipe` and `second-leg` separately, and `admits(t, features, rule)` checks a signal against its own kind's (`filtersFor`). The strategy-wide `filters` stay open. Older bots' filters move to the kind they were learned on when they load (`migrateTuning`: a fast scalp's and a snipe's to `snipe`, a dip rebound's to `second-leg`). Each learn note names its kind (`LearnNote.rule`), and the dashboard shows them per kind.
      - **Shared learning:** a bot with fewer than 20 trades of a kind also reads other bots' closed trades of that kind (one per signal, the last 300 per strategy, including the engine's own paper book: `PaperAccounts.observe`), so a new or quiet bot learns before its own 20th trade. Its notes say how many were its own ("read from its 3 trades and 11 of other bots'"). Exits are still learned from its own trades only.
      - **A losing kind is skipped:** a fast scalp's kind that won a quarter or less of its last 4–6 trades for the bot, at a loss, is skipped (`skip`), and tried again after 12 hours (`LEARN.retryRuleAfterMs`, in `relax`).
      - **Probation (`bot/probation.ts`):** a rule whose last 20 closed trades in the engine's paper book (at least 10, within 7 days) lost money and won under half is on probation. Its signals still fire and the paper book still trades them, so it keeps being measured, but visitors' bots and the owner's live bot sit them out ("probation" in the skip counts; a badge on the Signals tab; `probation` on the signal and in `GET /v1/bot/stats`). A rule whose thresholds changed (`RULE_REVISED`) is judged on its own trades once it has 10. Momentum starts on probation.
      - **A stricter momentum rule (`signals/rules.ts`):** 8 buyers in two minutes (was 6), and still being bought in its last 30 seconds (buys at least match sells, from 2+ wallets; `scalp:now` in the scanner). Snipes are unchanged: they win.
      - Tests: `engine/test/botLearning.test.ts` (per-kind filters, shared learning, skipping and retrying, the migration), `engine/test/probation.test.ts`, `balanceAndSignals.test.ts`.
    - **The bots as a team (2026-09-30, owner: "I opened a LIVE bot but the signals don't fire; improve the signal quality and the time a new bot takes to start trading; learn from other bots, paper or live; work together as a team").**
      - **What production showed** (every bot's trades, one outcome per signal):
        - clean-coin snipes: 6 signals, all 6 won (about +$3.84 a bot);
        - snipes on risky coins (fast scalps): 12 of 14 won;
        - momentum bursts: 5 of 15 won, at a loss (so still on probation).
        - The live bot (`kimi-one`) had done nothing wrong: its last 5 paper snipes all took profit, and no signal fired between it going live and the check. Signals ran at under 2 an hour. The candidates in the counters failed real safety checks (a sale-blocking hook, clustered funding, wash trading), and most launches never draw 6 real buyers. So the rules weren't loosened.
        - New bots followed Fast scalp only, so they never saw the clean snipes (a scalp-only bot like `dino` still doesn't).
      - **The team pool (`PaperAccounts.observe`, `teamTrades`):** every bot's closed trades, paper and live, and the engine's paper book, one per signal, the last 300 per strategy.
      - **Every bot reads it, always:** its own last 20 trades of a kind and the team's last 20, for entry filters ("read from its N trades and M of the team's"); exits from its own only. And every 10 minutes a running bot reads the team's trades closed since its settings last changed, once 5 have (`teamSync`, `TEAM`, `learn(…, force)`): it learns from signals it didn't take, before its own trades close.
      - **A new bot starts from the team's best (`teamPlaybook`):** for each strategy, the settings (exits and learned filters) of the teammate with the most made per trade there (10+ closed trades, in profit), as its version 1, with a `team` note ("Started from the team's best fast scalp settings: Veteran's (17 trades, 76% won)").
      - **A new bot trades at once:** `POST /v1/me/bots` gives it $1,000 of virtual USDC and starts it, and the site preselects Snipe and Fast scalp. Each strategy card shows the team's week ("Team, 7 days: 9 trades, 78% won, $27.48").
      - **Live on the team's record (`readinessWithTeam`, `TEAM_READY`):** a bot may go live on its own 20 trades as before, or with 5 of its own without a net loss while the team's trades on its strategies over the last 7 days meet the same bar (20+ trades, 55%+ won, a profit factor of 1.2+, a net profit). The checklist says which ("Proven by the team").
      - **Probation on everyone's trades:** the engine's paper book first, then the team's signals it didn't take, one per signal, paper or live.
      - **Site:** a Team card on each bot's Overview (bots trading, the team's week per strategy, how often this bot learned from the team, and a nudge to add a strategy the team is winning with that it doesn't follow). `GET /v1/me` and the bot view carry `team` (`TeamView`).
      - **The marketplace, live and paper apart:** `GET /v1/bots?mode=live|paper`, with `counts` of both. The Marketplace tab has Live bots (real USDC, their own wallets) and Paper bots (virtual USDC); it opens on Live, or on Paper while there are no live bots.
      - Checked in a browser against a stand-in engine (the engine's own account code, a seeded veteran and a live bot): the marketplace's two lists, the create screen with both strategies and the team's records, a new bot running at once with the veteran's settings, "Proven by the team", and the Team card.
      - Tests: `engine/test/team.test.ts` (live on the team's record, the playbook, the team sync, live trades in the pool, probation on everyone's trades, the marketplace's modes).
    - **Signal quality, 80% to live bots, sizes from capital (2026-09-30, owner: "the live bots make losses; 80% of the signals to live bots, 20% to paper; improve the signal quality; size trades by the bot's initial capital, not a default; let even $10 bots trade").**
      - **What the live bots lost:** both live bots (`carel`, `arcdex-agent`) bought BAGEY, a snipe with a safety score of 100 and 31 buyers, which dumped 32% six seconds after the buy. The engine's own paper trade lost too (−$9.91). What set it apart: buys only 1.6× sells, with 10 wallets already selling 22 seconds after launch. Every clean snipe that won had no sells yet, or buys 5× sells or more.
      - **The quality score (`signals/quality.ts`, 0–100):** the rule's win rate over its last 20 team trades (35; 0.5 while under 5), buys over sells (20; no sells or 5× is full), the safety score (20), buyers (10; 15+ is full), the largest buyer's share (10; none over 40%), and the round trip (5; none at 8%+). BAGEY scores about 15 points under a winning clean snipe. The weights are a starting point.
      - **80/20 (`QualityRank`):** each signal is ranked against the last 50 (probation signals left out). The top 80% are live-grade: every bot may take them. The bottom 20% are paper only: live bots, the owner's included, pass them over ("paper-grade" in the skip counts), and paper bots still trade and measure them. Of all signals, the top 40% are tier A. The first 8 after a restart rank by score alone (tier A from 80), and the rank is seeded from the stored signals. Each signal carries `quality` (score, grade, tier, rank, parts); the Signals tab shows a badge and says how the split works.
      - **Sizes from the bot's capital (`sizeFromCapital`, `CAPITAL_SIZING`), for paper and live bots (not the owner's bot):** 20% of what the bot is worth on a tier-A signal, 10% otherwise (paper-only signals are B; since 2026-09-30 the share follows the coin's risk instead: 20% on a safe coin, 10% on one with a risk flag), at least $1, so a $10 bot trades $2 or $1. Never over 1.5% of the pool's liquidity or the live cap ($50), and never a trade whose round trip eats the take-profit ("costly"). What it's worth: paper, cash plus open trades; live, the wallet's USDC plus open trades at cost, which at the start is its initial capital. It replaces the profit-target sizing (`sizeForTrade` stays for reference). The live trader still reads the wallet before each buy and caps at 20%, now in $0.10 steps with a $1 minimum (was $2).
      - **Small live bots:** the gas reserve is $0.30 (was $1: a swap on Arc costs about $0.005), and the day's loss limit is 10% of the wallet from $1 (was from $5).
      - Tests: `engine/test/quality.test.ts` (the score, the split, the tiers, sizes); `autotrade.test.ts` (tier shares, a $10 bot, a live bot passing over a paper-only signal); `live.test.ts` (a $10 wallet buys $2).
    - **Why live bots lost, and live speed (2026-09-30, owner: "the live bots are making losses: read the logs, refine the signals to guarantee profits, find out the reason").** No strategy can guarantee a profit; this is what the logs showed and what changed.
      - **The logs:** 5 live trades, all losses, on two signals, BAGEY (−32% in 6s) and ASTONKA (−25% in 32s), −$6.81 in all. Neither rose after the buy. Paper lost on both too.
      - **The reason:** a live buy landed about 2.5s after its signal, and a sale about 2s after its trigger. Paper filled both at once, at the signal's price and the trigger's. BAGEY was already 15% down when the live buys landed; ASTONKA 5% up.
        - Snipes make their move in those seconds. LUMOIN made +40% on paper within 5s; bought and sold at live speed it loses 67%. DAYSHIFT went from +40% to −40%.
        - Every signal of the last day was replayed on its coin's real trades (the engine's `/v1/tokens/:token/trades`). The last 40 averaged −5.6% a trade at instant fills and −3.7% at live speed; clean snipes went from +16% (6 of 8 won) to −1.3% (3 of 8).
        - Nothing tried made them reliably profitable at live speed: waiting 5–60s to confirm, a drift guard, tighter or wider exits, run-up, buyer and sell filters, even 1-second fills. Everything averaged −5% to 0%. Wins are common (50–80%), but a few gap-downs of −25% to −90% through the stop wipe out many small wins. The paper records that let bots go live were measured at fills a live bot can't get.
      - **Paper at live speed (`trading/paper.ts` `LIVE_SPEED`):** paper bots and the engine's paper book now fill as live does.
        - A buy fills at the first price 2.5s after its signal (cash set aside meanwhile; `PaperAccounts` `pending`, `Bot` `pendingHouse`), and is skipped if the price moved more than 5% by then ("drift").
        - A triggered exit (take-profit, stop, time, rug guard, the creator selling, a failed safety re-check) fills at the first price 2s later (`Position.pendingExit`, `onPrice(…, lagMs)`, `closeNow(…, lagMs)`), or at the last price on the next tick.
        - Paper records, probation, the team's records, readiness for live and learning now all reflect what live gets. `speed: null` keeps instant fills (older tests).
      - **Drift guard for live buys (`LiveTrader.open`, `priceNow`):** no buy once the price moved more than 5% since the signal, for visitors' live bots and the owner's.
      - **The live gate (`signals/liveSpeed.ts`):** the engine replays every signal on its coin's stored trades at live speed, with the exits a new bot trades with (`replayAtLiveSpeed`, `Bot.replayDue` every 30s, 8 signals at a time, the stored signals first after a restart). Each kind (`rule/strategy`) keeps its last 20 replays over 7 days (`LiveSpeedBook`).
        - Live bots trade a kind only once it has 10+ replays averaging at least +0.5% a trade after costs (`LIVE_GATE`). Otherwise its signals are paper only, with the reason.
        - The quality score's rule record is the live-speed one once it has 5 replays.
        - When the gate was built, no kind qualified: live bots wait, their USDC untouched, and trade by themselves when one does.
        - `GET /v1/bot/stats` has `liveSpeed`, and signals carry `quality.liveSpeed`.
      - **Site:** an "At live speed" card on the Signals tab (each kind: replays, won, average a trade, live or paper only). A live bot's Overview says which kinds it may trade now, or that it's waiting for proof.
      - Tests: `engine/test/liveSpeed.test.ts` (exits and buys at live speed, drift, replays of a LUMOIN-style spike, the gate, the engine replaying stored signals); `live.test.ts` (the drift guard).
    - **Where signals go: live bots only, every signal (2026-09-30, owner: "the signal engine produces signals but the trading engine doesn't trade; all the signals to live trades only for now; the settings from when paper trading was making profits, on live trades").**
      - **Why live bots stopped:** the live-speed gate (no kind of signal qualified) and the 80/20 routing sent every signal to paper only.
      - **The settings, as when paper was booming (before the gate and the 80/20):** live bots take every signal not on probation. Probation stays (momentum was on it then too).
        - The quality rank still sets the tier, so the size (20% or 10% of the bot's capital).
        - The drift guard stays: a live buy is skipped once the price moved over 5% since the signal (BAGEY was 15% down).
      - **Told plainly:** the paper profits then came from instant fills, which a live bot can't get. The same signals replayed at live speed averaged −3.7% a trade, so these settings don't bring back those profits by themselves. The "At live speed" card keeps showing what each kind makes at live speed.
      - **Visitors' paper bots get no signals for now:** "not traded: signals go to live bots only for now" (`live-only` in the skip counts), and a note on their dashboard. The engine's own paper book still trades and measures every signal at live speed, feeding probation, the replays and the team. While paper bots get no signals, a bot can go live on the team's record alone (no trades of its own needed).
      - **Settings (Railway, arcdex-engine):**
        - `BOT_LIVE_SIGNALS`: `all` (the default now) or `proven` (only the kinds that make money at live speed, and not the lowest 20% by quality).
        - `BOT_PAPER_SIGNALS`: `off` (the default now) or `on` (paper bots trade signals again).
        - `GET /v1/bot/stats` has `routing`; `GET /v1/me` has `paperSignals`.
      - **Fees on bot swaps:** bot swaps pay no per-swap fee (they go through Uniswap's Universal Router, not ArcDexSwapRouter). The platform's fee on a bot is a share of each winning live trade's profit, sent to the fee wallet `0x2742…86Bb` when the trade closes; losing trades pay nothing. All five live trades up to then lost, so the fee wallet had received nothing from bots.
      - **The profit fee is 15% (2026-09-30, owner: "no bot swap fee as usual, and 15% on profit realized for each winning trade"; it was 2%).** `PROFIT_FEE.bps` 1500 in `bot/userLive.ts` (`PROFIT_FEE_PCT` for words). Paper wins pay the same 15% virtually. The Tier 3 perk (not enforced) reads "half the profit fee: 7.5% instead of 15%". Tests: `accounts.test.ts`.
    - **Profit secured while it rises, smaller trades on risky coins (2026-09-30, owner: "make sure live bots secure a bit of profit; for coins we're sure are safe, hold longer or take a share while it's still rising?", then "do it").** Nothing here guarantees a profit.
      - **The evidence:** the 23 signals live bots took over 16 hours, replayed at live speed on the coins' real trades (buy 2.5s after, each sale 2s after its trigger, the drift guard, measured costs), each plan judged on both halves of the period.
        - Selling all at +15% (scalps) or +40% (snipes), as before: −7.4% a trade (−10.1% and −3.3% in the halves).
        - Half at +10%, then the stop to break-even and the rest trailing 25%, an hour at most: −1.1% (−1.7% and −0.2%). The trailing half caught runners of +108%.
        - Holding longer (half at +20%, a 30% trail, 2 hours) and trailing from the start both did worse.
        - Still not a profit on that sample: sudden crashes of 27–80%, which no stop catches at live speed, sink the average. They came on coins with a risk flag; coins that passed every check had only 2 trades there, too few to judge.
      - **Exit plan 2 (`trading/paper.ts` `STRATEGIES`, `breakevenAfterTp1`; `bot/learner.ts` `EXITS`, `EXIT_PLAN`, `toParams`):** snipes and fast scalps sell half at +10%. Then the stop moves to break-even after costs (`(1 + cost) / (1 − cost)` × the entry: a live position's cost is 0, its entry what it really paid) and the rest trails 25% under its peak. The −10% stop stays until then, out after 3 minutes unless up 3%, an hour at most, and out when the creator sells (snipes too, now). Dip rebounds keep their own take-profit (+35%) and sell half there, with the same break-even stop and trail.
        - The same for every book: the engine's paper book and the owner's bot (`STRATEGIES`), and visitors' paper and live bots (`toParams`). Snipe take-profits are learned between +6% and +60% (`TP_BOUNDS`).
        - **Bots from before move to it when they load (`upgradeExits`):** their exits become the plan's (the learned filters stay), as a new version with a learn note ("New exits: half sold at +10%, …"). `StrategyTuning.plan` is 2 once moved.
        - A trade closed after its first half says so: "Took half the profit at +11%, then sold the rest at its break-even stop (…)" (`closeNote`), and the site's trade rows read "half taken, the rest at break-even".
        - The live-speed replays (the "At live speed" card) run with the plan too: they're kept in memory, so after the deploy every stored signal is replayed with it.
      - **Size by the coin's risk (`paperAccounts.ts` `onSignal`, `bot/sizing.ts`):** 20% of what the bot is worth on a coin that passed every check with no risk flag, 10% on one with a risk flag (holders, serial, copycat, funding not traced), whatever its quality tier. Before, the tier set the share.
      - **Costs at +10% (`sizeFromCapital`):** a trade's price impact grows with its size, and at +10% a $30 trade in a $2,000 pool at a 4% round trip costs more than the take-profit makes. Such a size now comes down, $0.10 at a time, to the most that still nets something; only a coin whose round trip alone eats +10% (about 9.5%+) is skipped as "costly". Every signal live bots took in the sample had a round trip of 7.8% or less.
      - Tests: `trading.test.ts` (half at +10%, the break-even stop, the trail, an hour at most), `botLearning.test.ts` (a bot's trade end to end, `upgradeExits`), `autotrade.test.ts` (sizes; since the grades below, by grade), `live.test.ts` (a live bot sells half, then the rest at break-even), `accounts.test.ts` (the 15% fee on the whole trade, once it's closed), `signalOutcomes.test.ts` (a size that comes down to one that nets something).
    - **Signal grades, tiers by signal quality, and bots sharing a signal (2026-09-30, owner: "tiers based on signal quality: the highest tier gets the highest-quality signals, even at a small % gain, with its strategy made for them; all free by default, but ready for the day we charge, so users have already seen the potential; and all bots receiving the same signal make a huge buy on one coin, which the coin's issuer sells into"). Nothing here guarantees a profit; the grades are measured and shown, not promised.**
      - **What the signals showed** (every stored signal, 52 over 17 hours, replayed at live speed on the coins' real trades; 43 bought): the largest single buyer's share of the buying separated winners best. At 10% or less: 11 signals, 72% won with the default exits; over 20%: 26%. A risk flag didn't mark the losers: coins that passed every check won 17% (mostly momentum bursts), coins with a flag 53%.
        - **The cleanest (Prime):** 30+ buyers, the largest ≤ 10% of the buying, buys ≥ 5× sells (or none yet), run-up ≤ +10%, round trip ≤ 3%, liquidity $5,000+. All 11 were snipe-rule signals fired 32–54s after launch. Sold in full at +4% to +10%, 10 of 11 won; at +6%: +3.1% a trade, the one loss −0.5%. The default exits on them averaged +13% but lost 30% twice.
        - **Everything else**, sold in full at +6%: 8 of 12 won, −3.6% a trade; with the default exits, 3 of 12, −13%.
        - **Why a fast exit:** on the Prime coins the price reached +5% to +10% 10–48s after the signal; the creator's first sale came 33–503s after it (about two minutes typically). The creator sold within 10 minutes in 28 of 52 signals.
        - **Caution:** one day of signals, and most Prime coins followed one serial launcher's pattern. The grades keep their own records (below) and correct themselves.
      - **Grades (`signals/grades.ts`):** every signal is graded when it fires (`gradeOf`, `SignalQuality.level` and `levelWhy`): Prime (above); Core (largest buyer ≤ 20%, 15+ buyers, buys ≥ 3×, run-up ≤ +20%, round trip ≤ 5%, liquidity $3,000+); Standard, every other signal not on probation.
        - **Each grade's record (`GradeBook`, `Bot.gradeRecords`):** every stored signal replayed at live speed with the exits its grade trades with (Prime with Precision's), the last 20 over 7 days. After a restart the stored signals are replayed again, so the records fill at once.
        - **Review:** a grade whose last 10+ replays average under 0 or win under 60% is under review, and its signals are handed out one grade lower until it recovers (`effective`, `SignalQuality.review`).
      - **Precision, the top tier's strategy (`STRATEGIES.precision`, a bot's `tuning.precision`):** Prime signals only, all of it sold at +6%, −7% stop, out after 3 minutes unless up 2%, 10 minutes at most, out when the creator sells. A bot following Precision trades a Prime signal with it (before its other strategies); a Precision-only bot passes over other grades and says so. Learned take-profits stay between +3% and +10%.
      - **Size by grade (`GRADE_SHARE` in `bot/sizing.ts`):** 20% of the bot's worth on Prime, 15% on Core, 10% on Standard (replacing the risk-flag sizing of earlier that day: the data didn't support it). A signal without a grade (older engines, tests) counts as Standard.
      - **Tiers (`bot/tiers.ts`, the one table; `GET /v1/tiers`; the site's copy in `lib/tiers.ts`):**

        | Tier | $ARCD | Gets (once enforced) |
        |---|---|---|
        | Free | 0 | paper, 1 bot, Standard signals |
        | Tier 1 | 5M | live, 3 bots, Standard |
        | Tier 2 | 20M | live, 5 bots, Core and Standard, ahead of Tier 1 in a crowd |
        | Tier 3 | 50M | live, 5 bots, Prime and Precision, first in line, half the profit fee (7.5%) |

        - **What earns a tier:** $ARCD across the wallets an account links (`POST /v1/me/wallets` with the wallet's signature of `tierLinkMessage`; a wallet counts for one account; 5 at most; balances read every 10 minutes and when stale), or the owner's grant (a subscription paid another way: `POST /v1/bot/control` `grant-tier` {email, tier, days}, signed by `BOT_OWNER_ADDRESS`; 0 days takes it back; the Bot results tab has the form), whichever is higher.
        - **Free for now:** `TIERS_ENFORCED` (Railway, default off). Until it's `true`, every account gets every grade and strategy, 5 bots and live trading, at the standard 15% fee, and no one is ahead in a crowd. The account's own tier is shown everywhere, so users see what each tier's signals do before anything is charged. Setting `TIERS_ENFORCED=true` starts enforcing with no other change: grades a tier doesn't get are passed over ("Core signals are for Tier 2 and up"), live trading, bot count and Precision follow the tier, and Tier 3 pays 7.5%.
        - **Site:** a tier card under My bots (your tier, $ARCD linked, link or unlink a wallet with the trading wallet or a connected one, the four tiers), a Signal grades card on the Signals tab (each grade's record at live speed, what it takes, its exits, any review), grade badges on signals and trades ("◆ Prime · Tier 3"), "By signal grade" on each bot's Overview, and Precision in the strategy picker ("Tier 3 · free for now"). The landing's tiers section reads the same table.
      - **Many bots, one signal (`bot/crowd.ts`):**
        - **A cap per signal:** live bots together buy no more than moves the price a quarter of the take-profit (a +6% Precision trade: 0.75% of the pool; +10%: 1.25%), never over 2% of the pool, at most 25 bots; half when the creator still holds a big share (the `holders` flag).
        - **A fair order (`CrowdBook.allocate`):** higher tiers first (once enforced), then the bot that has waited longest since its last seat, then a rotation that changes with every signal. A bot left out is told why ("you're ahead next time"), and is.
        - **A ladder:** each later seat's take-profit is 0.25% higher (1.5% at most), so they don't all sell on the same tick; the first in, who paid least, sells first. Orders go out in seat order.
        - The platform's own bot takes only what visitors' bots leave under the cap.
        - Paper bots aren't capped (they don't move the market), but a paper fill pays the live crowd's price impact on top of its own.
        - **Measured then:** the most crowded signal had 9 bots, 3 live, buying $12.80 together, 0.19% of its pool. The creators' sales ($2,000–3,800) went into every buyer, not ours in particular. The cap is for when there are many more bots.
        - Positions carry `grade` and `crowd` (rank, bots, total bought, cap); live rows show "#3 of 5 bots".
      - Tests: `engine/test/tiers.test.ts` (grades, the review, Precision, the tier table and access, grants and linked wallets, the crowd's cap, order, ladder and leftover, paper crowd impact, enforcement), `accounts.test.ts` (six live bots on one signal: five seated at $50 under a $250 cap with laddered take-profits, the sixth told why and first on the next signal).
    - **Free live trading until 3 October, then tiers; live bots on Prime (2026-09-30, owner: "allow all live accounts to trade live without $ARCD for 3 days; on 3 October at 00:00 the system resets to tiers; let them enjoy now, and give them a performance they'll market on its P&L").**
      - **Off until further notice (2026-10-03, owner: "remove the tiers limit and let bots trade until further notice"):** tiers had started at 00:00 UTC that day, and live bots without $ARCD were passing over every signal. `TIERS_ENFORCE_AT` now defaults to `never` (`engine/src/config.ts`), so every account trades live and gets every grade and strategy, as before the deadline. To start tiers again, set `TIERS_ENFORCE_AT` to an ISO time or `TIERS_ENFORCED=true` on Railway. The site's fallback (`TIERS_START` in `lib/tiers.ts`) is null too, so no countdown or start date shows. Test: `tiers.test.ts`.
      - **The deadline (until 2026-10-03):** `TIERS_ENFORCE_AT` (Railway; default `2026-10-03T00:00:00Z`, 03:00 in East Africa; `never` turns it off). Until then every account, with or without $ARCD, trades live and gets every grade. At that moment tiers start by themselves (`Tiers.enforcedAt`); `TIERS_ENFORCED=true` still starts them at once. `GET /v1/tiers` and `/v1/me` carry `enforceAt`.
        - **After it, without $ARCD:** a live bot stays live but passes over signals ("live trading is for Tier 1 and up") until its owner links a wallet holding 5M $ARCD or gets a grant. Its open live trades are still managed and sold.
      - **Live bots trade Prime signals, with Precision (`liveGrade` in `signals/grades.ts`; `BOT_LIVE_GRADES`, default `proven`):**
        - A signal's `quality.liveOk` says whether live bots trade it: Prime (unless under review), or another grade once it's proven at live speed (the review's bar: 10+ replays, 60%+ won, a profit). Others are passed over with the grade's record in words ("Standard signals won 1 of their last 12 at live speed").
        - A live bot trades a Prime signal with Precision (all of it at +6%) whenever it follows the signal's strategy, not only when it follows Precision. The platform's own live bot does the same.
        - Why: on that day's replays, Prime sold in full at +6% won 10 of 11 (+3.1% a trade) and the live engine's own replays showed 7 of 8; Standard won 1 of 12 (−15.4%). Paper bots and the engine's paper book still trade every grade, so every grade keeps being measured. `BOT_LIVE_GRADES=all` sends every grade to live bots again.
        - Prime signals fired about 11 times in 17 hours then: live bots trade less often, and win more often.
      - **Site:** a banner on every Autotrade tab ("Free live trading … {time} left", counting down), the same on the landing's tiers section, "LIVE" on signals live bots trade, "Live bots trade it now / not yet" on each grade, and a note on live bots' Overview.
      - **Sharing:** a live bot's P&L card shows its P&L as a % of what its wallet held when it went live (`BotLiveView.startBalanceUsd`), and the post adds "🔥 N wins in a row" from 3 on.
      - Tests: `tiers.test.ts` (the deadline, which grades live bots trade), `accounts.test.ts` (a live bot trades a Prime scalp with Precision at 20% of its wallet, and passes over a Standard signal).
    - **Two strategies found by search, now Prime (2026-10-01, owner: "monitor the engine until it's profitable; refine it with more strategies until you find two or three correct ones with a good win rate"; and "live trades don't take positions at all").**
      - **Why live bots took nothing:** they trade Prime only, and no signal had graded Prime since the grades went live. The 8 signals since were Core or Standard (Core 4 of 7 won, −2.6% a trade; Standard 4 of 20, −7.5%).
      - **The search** (research scripts outside the repo): every coin of the engine's 72 hours with 15+ trades (139), walked trade by trade as the engine sees it. A buy fills 2.5s after the rule, each sale 2s after its trigger, with 1.2% costs a side. Rules were chosen on the first half of the coins by launch time and judged on the second half, which the choice never saw.
        - **Early crowd** (the snipe rule): 20–75s after launch, 10+ of the market's own buyers, none over 20% of the buying, buys at least 2× sells, up no more than 20%. All of it at +10%: 21 of 21, then 8 of 8 on the unseen half (+7% a trade). With the signal 15s late (the scan's time), still 28 of 29.
        - **Late crowd** (the snipe rule too): the same numbers 75s to 10 minutes after launch. 3 of 3, then 7 of 7 (+8.4%); few trades, so the grade's record is the check.
        - **Crowd momentum** (the momentum rule): a minute or more old and not an early-crowd coin; 12+ buyers in two minutes, buying 2× selling, up 2–15% in the window, no wallet over 20% of all its buying since launch, $5,000+ liquidity. At +10%: 14 of 16, then 21 of 23 (+6.8%).
        - **Losing variants:** on early-crowd coins momentum loses (they dump after the pump). A 10% crowd limit brings back −90% trades. Dip rebounds fell apart with small changes. Momentum without the crowd limit made +16%, then −0.5% on the unseen half.
        - **Signal timing:** the same coins entered when the engine actually signaled (31–43s, after its scan) won 27 of 41 (−2.8%). Entered at the first trade with 10+ buyers (about 20s), they won 36 of 42 (+4.7%).
      - **In the engine:**
        - `PRIME_RULES`, `isEarlyCrowd` and `gradeOf(features, rule)` in `signals/grades.ts`.
        - Momentum signals carry `launchTopBuyerPct` and `earlyCrowd` (`SignalFeatures`).
        - The bot marks early crowds as it watches a coin (`Bot.earlyCrowd`).
        - A young coin with 5+ market buyers gets its safety scan started at once, so the signal isn't held for it.
        - A Prime signal is past rule probation; its grade's own live-speed record decides.
        - The rules now fire where the strategies start (a snipe fires once per coin; firing at 4 buyers used up a coin's one signal on a losing grade):
          - snipe: 10+ buyers, buys 2×, largest buyer 20% or less;
          - momentum: 12+ buyers, buys 2×, up 15% at most, $5,000+ liquidity.
        - Precision sells all at +10% (was +6%), −10% stop, out after 3 minutes unless up 3.3%, 10 minutes at most. Paper bots still on the old +6% Precision tuning start over on it.
      - **What to expect:** both strategies fired about 10 times a day each in the data, mostly on a few serial launchers' coins, so a launcher changing its pattern changes the results. The Prime grade's live-speed record (the Signals tab) and its review are the check: a failing record hands Prime signals out as Core, and live bots stop taking them.
      - Tests: `tiers.test.ts` (both Prime strategies, the early-crowd mark, Precision at +10%), `balanceAndSignals.test.ts`, `botLearning.test.ts`, `signalMix.test.ts`, `botFlow.test.ts` (the rules at their new thresholds).
      - Tests: `liveSpeed.test.ts` (live bots only; readiness on the team's record), `botFlow.test.ts` (every signal to live bots).
    - **Live trades at $2, growing with profit; Core signals with quick exits (2026-10-01, owner: "make live trades take place at $2 each; let signals fire and live bots take positions with small gains but regular trades per day; as the capital increases, the trade size increases based on the PnL gained").** Nothing here promises a profit.
      - **Why live bots were quiet:** they took Prime signals only, and Prime fired seldom (none graded Prime in the hours after the grades went live). Core signals, a wide crowd that misses one of Prime's lines (age, liquidity, round trip), were passed over until "proven", and most were also held back by their rule's probation, which is measured with other exits.
      - **Size (`bot/sizing.ts` `liveTradeSize`, `sizeForLive`):** every live trade starts at $2 (`USER_LIVE.baseTradeUsd`; the platform's bot `BOT_LIVE_TRADE_USD`). As the bot's realized live profit (after gas and the 15% fee) grows the capital it went live with, the trade grows in step: $10 that made $5 trades $3, $10 that made $10 trades $4, $1,000 that made $50 trades $2.10.
        - It never goes under $2: losses don't shrink it, and deposits and withdrawals don't count.
        - Above $2, no trade is more than 20% of what the wallet holds now, so a bot that withdrew its profit trades less.
        - Caps: $50 for visitors' bots (`USER_LIVE.maxTradeUsd`), and `BOT_LIVE_MAX_TRADE_USD` for the platform's bot. The crowd cap and the pool and cost checks still apply.
        - The $2 is bought even when 20% of the wallet is less (`LiveLimits.minTradeUsd`), as long as the wallet keeps its reserve.
        - The profit is a running total: `BotWallet.pnlUsd` for visitors' bots, and the setting `live-growth` (`{at, startUsd, pnlUsd}`) for the platform's, so a restart keeps it. Going live again starts over from the balance then.
        - The day's loss limit for visitors' bots starts at $2 (was $1), so one stop-out doesn't end a small bot's day.
      - **Signals (`signals/grades.ts` `LIVE_GRADES`, `liveGrade`):** live bots take Prime and Core signals while each grade's record holds; Standard still needs proof. (Later the same day the strategy board became the default; this grade routing is `BOT_LIVE_GRADES=proven`. See the next section.)
        - A Core signal is past its rule's probation, as Prime is. Its grade's record at live speed decides: under review (10+ replays averaging under 0, or under 60% won), its signals are handed out as Standard and live bots pass them over until it recovers.
        - `BOT_LIVE_GRADES=all` sends every grade to live bots; `off` pauses every new live buy.
      - **Exits (`trading/paper.ts` `QUICK_EXITS`):** Prime is still traded with Precision (all of it at +10%). Every other live trade, Core included, uses the quick exits: all of it at +6%, −7% stop, out after 3 minutes unless up 2%, 10 minutes at most, and out when the creator sells.
        - These are Precision's first settings. On that day's replays the non-Prime signals sold in full at +6% won 8 of 12 (−3.6% a trade), against 3 of 12 (−13%) with their strategy's half-and-trail exits.
        - Each grade's record (`replayDue`) is now replayed with the exits live bots trade it with: Prime with Precision, the others with the quick exits.
      - **What to expect:** more live trades, each small ($2 until it has made something). Core's record at live speed is the check, shown on the Signals tab's grade cards. Core is still unproven with these exits, and a failing record takes it back out by itself.
      - **Site:** the live note on a bot's Overview, the live trade size on its Strategy tab (with the size now and the growth), the Live wallet section, and the platform bot's limits line. Every new string is in all six dictionaries.
      - Tests: `engine/test/liveGrowth.test.ts` (the size rule; the platform's bot keeping its growth across a restart and starting over when it goes live again), `accounts.test.ts` (a visitor's live bot: $2, a win at +6%, the running total, $3 once it has made 50%, the 20% cap above $2, never under $2), `signalMix.test.ts` (a Core signal fires without its rule's probation and goes to live bots; a Standard one keeps it), `tiers.test.ts` (Core live with no record, out under review), `live.test.ts` (the $2 base past the 20% share, but never into the reserve).
    - **Three strategies, a strategy board, and live bots that switch by themselves (2026-10-01, owner: "give only 3 strategies that have proven to be working and produced profits on paper and make them trade LIVE; let bots self-improve and auto-switch strategies based on the opportunity shown on the signals; let bots learn from paper trading bots; yesterday afternoon the bots were making good gains, restore that").** Nothing here promises a profit.
      - **What "yesterday afternoon" was:** until 19:33 EAT on 30 September, paper filled every trade at once, which a live bot can't. That is why paper looked good while the 5 live trades lost. At 20:28 paper bots stopped getting signals ("live bots only"); at 00:02 live bots stopped using learned settings. So the learning loop had been off since the evening.
        - Restored: paper bots get signals again (`BOT_PAPER_SIGNALS` on by default; `off` stops them) and learn as before (`bot/learner.ts`, the team sync); live bots trade with learned settings again.
        - Not restored: instant fills. Paper stays at live speed, so what paper learns is what a live bot can get.
      - **The three strategies (`bot/strategyBoard.ts` `BOT_STRATEGIES`):** Precision (Prime signals: an early crowd or a crowd momentum burst; 21/21 then 8/8 and 21/23 in the search), Snipe (clean coins: 6 of 6 on the team's paper record), Fast scalp (snipes on coins with a risk flag: 12 of 14; the engine's book 12/16, +$11.79).
        - Dip rebounds and plain momentum bursts are measured on paper only: the engine's book still trades dip rebounds, and momentum stays on probation.
        - Bots pick among the three (`strategiesOf`). A dip-rebound pick is dropped on load, and new bots follow all three their tier gets.
      - **The board (`pickStrategy`, `PaperAccounts.board`, every 10 seconds):** for each strategy, every paper book's last 20 trades over 48 hours. The books are each paper bot with 8+ trades on it, and the engine's own book (`setHouse`). Only trades opened at live speed count (from 30 September, 17:00 UTC).
        - **live:** the best book is in profit (8+ trades, average return above 0, a net profit, half or more won). Live bots trade the strategy with that book's settings: a paper bot's learned exits and filters (`boardParams`, `boardAdmits`), or the platform's for the engine's book.
        - **paused:** books have 8+ trades and none is in profit. Or live bots' own last trades on it lost, whatever paper shows: 6+ of the last 10 within 24 hours, under half won, a negative average. Its signals are passed over live ("not traded live: …").
        - **trial:** no book has 8 trades yet. Live bots trade it at the $2 base with the platform's settings while paper builds its record, so trading starts at once.
      - **Live bots switch by themselves (`liveRouting: 'board'`):** a live bot trades whichever of the three the signal calls for (Prime with Precision), whatever its picks, while the board has it on. Its picks are what it trades on paper. Sizes are the $2 base growing with profit, as above.
      - **The engine's own paper book on the board:** it trades a Prime signal with Precision and snipes and fast scalps with the quick exits (`platformParams`, which live bots fall back to). Its positions now keep their exits (`Position.exits`).
        - **Bug found by the new tests:** before, the book managed every position with its strategy's default exits whatever it opened with.
      - **The platform's bot wallet** follows the board too: the strategy's standing, the source's exits and filters.
      - **Settings (Railway, arcdex-engine):** `BOT_LIVE_GRADES` was `board` by default until the dollar plan (below) became the default the same day; `board` brings the board back. `proven` brings back the grade routing (Prime and Core), and `off` stops new live buys. `all` (every signal, each live bot on its own picks) was retired the same day and now means the default. `BOT_PAPER_SIGNALS=off` stops paper bots.
      - **API:** `GET /v1/bot/board` (`StrategyBoardResponse`). The grade cards no longer say whether live bots trade a grade on the board.
      - **Site:** a "Strategy board" card on the Signals tab and on a live bot's Overview (each strategy's status, whose settings, its record, its exits, live bots' own last 24 hours, and why). The live note says live bots switch by themselves; the strategy picker has three strategies and says picks are for paper. Every new string is in all six dictionaries.
      - **Checked:** the real engine run locally with no chain (it stays up and serves `/v1/bot/board`), and the page in Chromium at 1280px and 360px: the board renders, no sideways scroll, no page errors.
      - **What to expect:** right after a deploy the board reads the stored paper book from 30 September at live speed onward. A strategy with no paper bot ahead of the engine's book trades with the platform's settings. It takes hours of paper trading before a paper bot's learned settings lead. Watch the board: a paused strategy means paper isn't making money on it, and live bots rightly sit it out.
      - Tests: `engine/test/strategyBoard.test.ts`. It covers the three strategies; the live-speed cutoff and the 48-hour window; trial, live with the engine's book, and live with a paper bot's learned exits and filters; paused on paper and paused on live bots' own losses (and back once those are a day old); a live bot trading a snipe it didn't pick with that bot's settings; a paused strategy and a dip rebound passed over; paper bots getting signals; and the engine's book trading a Core snipe with the quick exits and a Prime early crowd with Precision.
    - **Launchpad coins only (2026-10-01, owner: "making sure all coins come from Arc launchpads, to avoid smart-contract coins").**
      - **Why:** production's own pages (owner, 04:17 UTC) showed the feed healthy: live, 4 blocks behind, a trade on the site ~1s after its block, all HTTP providers up. QuickNode wasn't needed. But coins from contracts no launchpad made were scanned like the rest: the example in the scan was a USDC-named "Other" coin. Those get only the bytecode heuristics and a one-time sell probe, which a custom contract can get past (a sell that fails later).
      - **The rule (`intel/launchpadGate.ts`; `SIGNALS_LAUNCHPAD_ONLY`, `strict` by default):** a coin can become a signal only if both hold.
        - **Origin:** a known Arc launchpad launched it. The adapters' Argus, ARCDEX, Mercuri, SolonPad, Peach and Faze, and the generic detector's Aka.fun, o1, Minara and Long.supply (`LAUNCHPAD_TEMPLATES`). "Other" never qualifies.
        - **Code:** where that launchpad's standard coin code is learned (`intel/templateData.ts`; Argus P7/P8, Mercuri, SolonPad, Peach, Faze, Aka.fun, o1, Minara), its code matches it. ARCDEX's and Long.supply's coins are trusted by origin until their templates are learned (`bun engine/scripts/learn-templates.ts`): both launchpads deploy every coin themselves.
        - `origin` drops the code half, for a launchpad that changed its token until it's relearned (a stale template shows as many `safety:launchpad` rejections from one launchpad). `off` is any coin, as before.
      - **Where (`bot/bot.ts`):**
        - A coin from an unknown origin is rejected as soon as it's evaluated, with no rules and no safety scan (scanner key `safety:launchpad`).
        - The code is checked from the cached contract read before the deep scan, so a custom contract costs no probe.
        - The scanner's report has it as a hard check (`launchpad`).
        - A coin already held from before the rule isn't sold for it: the open-position re-check ignores that check, while a real failure (a honeypot) still closes it.
      - **Site:** a note on the Scanner tab when it's on, and the reason's label, in all six languages. `GET /v1/bot/stats` `routing.launchpadOnly`.
      - **Checked:** the real engine run locally (`routing.launchpadOnly: strict`), and the Scanner tab at 360px (no sideways scroll, no page errors).
      - Tests: `engine/test/launchpadGate.test.ts`: the gate in each mode; an "Other" crowd rejected without a scan while the same crowd on an Argus coin fires; and a held coin not sold for the rule but closed on a honeypot. With that last exclusion removed, the test fails. `scanner.test.ts` covers the hard check.
    - **The dollar plan: live bots on snipes and fast scalps at $2, sold at +$1, learning from mistakes (2026-10-01, owner: "bring back LIVE trading using the snipe and fast scalp strategies that paper bots used yesterday afternoon and were self improving; live bots use those signals, trades at only $2, take $1 profit and close; let the agent also self improve by learning from mistakes").** Version 1 of the $2 plan: from 12:45 UTC the same day, version 2 (quick take-profits, below) replaced its exits and its learned filters. The default (`BOT_LIVE_GRADES=dollar`); `board` brings the strategy board back. Nothing here promises a profit.
      - **The signals (`signals/rules.ts`):** the snipe and momentum rules are back at their thresholds of the afternoon of 30 September (commit d381135). Snipes: 6 buyers, $200 bought, buys 1.3× sells, no buyer over 25%. Momentum: 6 buyers in 2 minutes, buys 1.6× sells, up 2–20%, $2,000 of liquidity, and no "still bought in the last 30 seconds" check (`minRecentBuyers` 0). `RULE_REVISED` moved to 2026-10-01 06:00 UTC for both rules.
      - **Routing (`PaperAccounts.dollarClaim`, `liveRouting: 'dollar'`):** a live bot takes every snipe and fast-scalp signal, whatever it picked. There's no grade, quality or board gate. It sits out a rule on probation, a kind its own learned filters skip, and dip rebounds. Tiers still apply once enforced.
      - **The trade (`bot/dollarPlan.ts`):** $2 flat (no growth with profit). All of it is sold once selling would make $1 (`dollarTakeProfit`: about +52% over what it paid, after the sale's estimated cost); this is the trade's profit before the 15% platform fee. Otherwise it's out at −10% (fast scalps −7%), when the creator sells, or after 10 minutes (fast scalps 20), with no earlier time stop. Positions carry `plan: 'dollar'`. The platform's bot wallet trades the same way.
      - **The day's loss counts from the plan's start (`RiskRules.since`, `LiveLimits.lossSince`).** The morning's DEGEN loss (−$9.96, under the old exits) would otherwise have kept both live bots out until midnight UTC.
      - **`BOT_LIVE_GRADES=all` is retired (07:45 UTC that day).** Railway had it set when the plan shipped, so the plan never ran. With `all`, each live bot traded only the strategy it picked: all 8 signals since 06:00 fired as fast scalps, 二锅头 follows snipes only, and arcdex-agent (fast scalps) was past its daily loss limit ($8.08 on DEGEN against $3.52, 10% of its $35 wallet). The CLI on the owner's machine is logged in to a Railway account without the arcdex project, so `all` now falls back to the default (the plan) instead. Unset the variable, or set it to `dollar`, to keep the dashboard in step.
      - **Learning from mistakes:**
        - **The engine** replays every snipe and fast-scalp signal on its coin's stored trades at live speed with the plan (`Bot.replayDue`, `Bot.dollar`). Replays now also close on the creator's sales (`Tick.creatorSold`). A rule whose last 20 trades on the plan lost money and won under half is on probation, and live bots sit it out (`dollarProbation`). Those are live bots' real trades and the replays, one per signal. Under 10, the paper book's record decides, as before.
        - **Each live bot** learns its own entry filters per kind of signal (`PaperAccount.dollarTuning`, learner `DOLLAR_LEARN`). It learns from its own live trades and from the team's: every other live bot's and the replays (`observeDollar`, `dollarSync` every 10 minutes once 5 new team trades are in). Rugs raise the liquidity and safety score it needs; fast stop-outs raise buys ÷ sells and cap the run-up; time-outs raise the buyers. A kind that lost 3 of its last 4 or worse is skipped for 12 hours (on paper only fast scalps' kinds are). Filters that block everything for 2 hours loosen partway.
        - The $1 take-profit never moves (`pinTakeProfit`). The notes read "Live ($2, sold at +$1): …" in the Learning tab. Its paper settings are separate and unchanged.
      - **Measured first** (research scripts outside the repo): 72 hours of real trades, 149 coins, buys 2.5s after the rule and sales 2s after their trigger, 1.2% a side.
        - **That afternoon's snipe rule:** 54 trades. 20 made the full $1 and 39 closed in profit, +$0.13 a trade ($6.85 in all). Both halves of the period were in profit (+7.7% and +4.5% a trade). The average loser lost 32% and the worst 90%: a rug that no stop catches at live speed.
        - **Momentum:** about break-even (+$0.02 to +$0.04 a trade on 112).
        - **Production's own signals** (after the safety scanner) with the plan: snipes on risky coins +3.4% a trade (25), clean snipes −13% (6, two rugs at −89%), momentum bursts −20% (22). That's why probation decides on the plan's replays. Expect about a third of trades to make the full $1 and the rest to close small or at a loss, with an occasional rug costing most of its $2.
      - **API and site:** `GET /v1/bot/board` carries `dollar` (`DollarPlanView`: the exits; each kind's replays, hits, wins and P&L; live bots' trades; probation). The Signals tab and a live bot's Overview show a "Live plan" card instead of the strategy board. The Strategy tab shows the $2 / $1 plan and what the bot learned for live (`BotLiveView.plan`). Every new string is in all six dictionaries.
      - Tests: `engine/test/dollarPlan.test.ts`. It covers the take-profit math (a $2 paper trade sold there makes $1.00) and the exits; a live bot taking a snipe it didn't pick and a momentum scalp at $2, holding at +40% and selling at +$1, and passing over a dip rebound and a probation signal; the day's loss counting from the plan's start; learning from 4 losing live snipes (skipped, the take-profit unchanged, the paper settings untouched); learning from the team's replays before its first trade (rugs in thin pools raise its liquidity minimum, and a thin-pool snipe is then skipped); and the engine replaying stored signals on the plan (the creator's sale closing one) into its record, the team pool and probation. The rule tests (`balanceAndSignals`, `botLearning`, `signalMix`) moved to the afternoon thresholds.
    - **Why trades lose, bots that learn it, and the comeback watch (2026-10-01, owner: "read the trade logs and let each bot learn from its mistakes and improve its profitability; find the reasons and patterns that make certain kinds of coins unprofitable; the bot should monitor certain coins to see whether the opportunity comes back").** Nothing here promises a profit.
      - **The first live trades on the plan:** both live bots bought $NOAH at 07:53 UTC and the rug guard sold both 9s later at −$1.53. NOAH was the 4th coin of the day from one launcher (0x32c959b0): it buys $2,500 at launch, ~40 small wallets lift the price ~10%, and it dumps its bag about 45s after launch. Its next coin (NOAH #2, 07:55) made +$0.90 for 二锅头 in under 3 minutes.
      - **The trade logs** (every bot's public log, the engine's paper book, the stored signals and every coin's tape; research scripts outside the repo): 230 snipes and fast scalps over two days, each replayed at live speed on the $2 plan. It made $1.11 in all.
        - **Dumps decide it:** 71 trades fell to half their entry within 5 minutes and cost $40.32; the rest made $41.43. The creator sold $100+ in 44 of them, a median of 71s after the entry.
        - **Crowded coins lose:** with 80 or fewer buyers already in, the plan made +7.3% a trade ($23.54 on 162), in both halves of the period; with more, 29% won and almost none reached $1 (−$21.47 on 51 with 120+). Organic coins with 76 or fewer buyers: 68% won, +15.4% a trade.
        - **Momentum bursts on a launcher's own wallets lose** (half or more of the buyers also bought the creator's other coins): −$2.86 on 30. With 80 or fewer buyers, momentum on other coins made +8.9% a trade.
        - **Old coins and selling lose:** 15+ minutes old, −15% a trade; $30+ sold before the entry, −9%.
        - **Comebacks after a dump lose:** re-entering once fresh buyers came back (never held it before the dump), buying outweighed selling, the price was off its low, with or without the creator gone: of the 20 best versions on the first half, none made money on the second.
        - **Not separating:** a creator holding a big launch bag, or 3+ launches that day, on their own.
      - **Each signal now carries its coin's crowd and creator (`SignalFeatures`, `intel/flow.ts` `crowdFeatures`, `Bot.crowdOf`):** `totalBuyers` (since launch, the creator and the launch blocks left out), `sellUsd` (sold by everyone but the creator), `overhang` (the creator's unsold coins as a share of the pool), `farmShare` (share of its buyers who also bought the creator's other coins in the last day) and `creatorLaunches`. A tape that misses the coin's start is filled from the stored trades once (`Tapes.prepend`), and every tape seeded after a restart (its last 100 trades) counts as missing it: NOAH's seeded tape began 39s after launch, past the launch block, and its first replay read 28 buyers and no creator's bag where there were 40 and a bag worth 52% of the pool. Replays of signals stored before this read them from the stored trades.
      - **Losing patterns (`bot/patterns.ts`):** every minute, candidate kinds of coin (crowded, selling, the creator's bag, a launcher's wallets, momentum on them, old, serial, run-up, one big buyer, at a few thresholds each) are checked against the last 7 days of the plan's outcomes, one per signal (live bots' trades, then the replays). A kind with 12+ trades that loses money, 3%+ a trade and 8+ points worse than the rest is a losing pattern. Live bots sit out a signal that matches one (`quality.pattern`, "not traded live: …", skip key `pattern`); paper bots and the replays keep trading it, so a pattern that stops losing is lifted by itself.
        - Checked the way it runs, each signal judged only on trades closed before it: every signal $1.11 (+$9.64, then −$8.53); the ones it let through $15.59 (+$6.62, then +$8.96), 66% won; the ones it sat out −$14.48. It held: 100+ buyers already in (−20% a trade), older than 15 minutes (−15%), $30+ sold before the entry (−9%).
      - **Each bot learns the same numbers (`bot/learner.ts`):** five new filters (`maxTotalBuyers`, `maxSellUsd`, `maxOverhang`, `maxFarmShare`, `maxAgeSec`; missing means open, so older tunings are unchanged), learned like the others from its own trades and the team's (live bots: the plan's replays and every other live bot's trades). A note says why ("snipes: 9 of 10 losses had buyers already in over 79, only 0 of 10 wins did: it now needs buyers already in of at most 79"). Filters that block everything for 2 hours loosen by half again.
      - **The comeback watch (`Bot.watchView`, `DollarPlanView.watch`):** coins a live trade lost on and coins live bots sat out for a pattern, the last 6 hours, with their price since and where the scanner has them. Every coin is re-checked by the rules every few seconds for 48 hours; a comeback is the dip-rebound rule (`second-leg`: ran, pulled back, being bought again) firing on one. Comebacks are replayed on the plan (stop −10%, 20 minutes) and traded live only once their last 10+ replays won half or more and made money (`COMEBACK`); the account side takes one only when the engine says so.
      - **Site:** the Live plan card adds "Why trades lose" (each pattern: trades, won, average, P&L, the other coins' average) and "Comeback watch"; comebacks have their own row; a bot's Strategy tab shows the new learned filters in words. Every new string is in all six dictionaries.
      - Tests: `engine/test/patterns.test.ts` (the crowd numbers; patterns found, lifted by themselves, not from too few trades, winning kinds, unknown numbers or stale trades; a launcher's momentum; a bot learning to skip crowded coins and saying why, and older tunings unchanged; the engine firing a crowded snipe with live bots told why, a small-crowd snipe going to them, a paper bot still taking a pattern signal, the comeback watch, and a tape seeded after a restart filled before its crowd is counted; without the fix that test fails).
    - **Quick take-profits: the $2 plan, version 2 (2026-10-01, owner: "Nothing happened, no trades, I hate waiting for hours in meme coin trading, I prefer quick take profits and leave").** The default (`BOT_LIVE_GRADES=dollar`). Nothing here promises a profit.
      - **Why nothing traded:** after the two live trades on $NOAH (07:53 and 07:55 UTC), live bots bought nothing for five hours.
        - First, each bot's learned filters passed over every signal. They were learned from the replays on the +$1 exits: no run-up over +8%, no "copycat" flag, buys at least 1.25× sells.
        - From about 10:00 UTC the snipe rule itself was on probation ("Snipes won 5 of their last 13"), judged with the +$1 exits (−10% stop, 10 minutes).
        - From 08:00 to 12:10, 16 signals fired; 7 were snipes on coins with 80 or fewer buyers.
      - **The plan (`bot/dollarPlan.ts`, `DOLLAR_PLAN.version` 2, from `since`):**
        - $2 a trade. All of it is sold once selling nets +7.5% after costs (`netGain`, `dollarTakeProfit`): about +10% on the price, $0.15 before the 15% fee. Otherwise it's out at −7%, when the creator sells, or after 3 minutes.
        - **$8 a trade from 14:30 UTC the same day** (owner: "increase the trading size to 8 usd so as to make profits increase"; `DOLLAR_PLAN.sizeUsd`, nothing else changed). A win at the take-profit makes about $0.60 before the fee, and a rug can cost most of the $8. The live trader still caps each trade at 20% of what the wallet is worth, never under $2 (`liveTrader.ts`), so a wallet under $40 trades less than $8. Replays, patterns and their dollar figures follow the size.
        - **20% of the wallet, and never stopped, from 15:00 UTC the same day** (owner: "Do not allow the bot to be stopped even if there is a rug, and change the cap according to increase on capital"):
          - **Size (`DOLLAR_PLAN.wallet`, `dollarTradeSize`):** each live bot's trade is 20% of what its wallet is worth (its USDC plus open trades at cost), in $0.10 steps, at least $2 and at most $50. It grows and shrinks with the capital: $34.40 trades $6.80, $200 trades $40. The live trader reads the balance again right before the buy and applies the same 20%. `DOLLAR_PLAN.sizeUsd` ($8) is now only the reference size for the replays, patterns and the platform's own bot.
          - **No stops (`DOLLAR_PLAN.neverStops`):** live bots on the plan have no daily loss limit (`LiveLimits.noDailyLoss`), no 30-minute pause after 4 losses in a row, and no switch back to paper when the wallet falls 50% below where it went live. They trade as long as the wallet can pay $2 and keep its $0.30 gas reserve. Paper bots keep all three protections.
          - Nothing to set on Railway: the engine redeploys from `main`.
          - **Paper bots too (from 15:15 UTC the same day, owner: "make it happen for paper bots also"; `PROTECT.neverStops` in `bot/paperAccounts.ts`, every visitor's bot on any routing):** no 30-minute pause after 4 losses in a row, no daily loss limit, and no stop when a paper account falls 50% below its deposits. A paper bot the drain guard had stopped (its last event was that stop) runs again when the engine loads; one its owner stopped stays stopped. The numbers stay in `PROTECT`, and the site hides them while the switch is on. The engine's own paper book (`RISK`) is unchanged.
          - Tests (`botLearning.test.ts`): four losses and the next signal still traded; a loss past the old $10 daily limit and the next signal traded; an account down 60% still running; drain-stopped bots restarted on load, owner-stopped ones not; and with `PROTECT.neverStops` off, the old pause, daily limit and stop.
          - Tests (`dollarPlan.test.ts`): sizes at $34.40, $200, $1,000, a wallet read down to $20 and $9; four dumps in a row (−$30 on $100, three times the old daily limit) and the next snipe still bought; a wallet 70% down staying live. Both stop tests fail with `neverStops` off.
        - Live bots take snipes (clean coins, and risky coins as fast scalps) on coins with 80 or fewer buyers already in (`maxBuyers`, `planBlocks`; skip key `crowded`) and no wallet over 15% of the market's own buying (`maxTopBuyerPct`, the signal's `topBuyerPct`; skip key `top-buyer`).
        - Momentum bursts and comebacks are replayed and measured first. They're traded live once their last 10+ replays on the plan won half or more and made money (`PROVE_FIRST`, `Bot.provenRecord`; skip key `prove-first`).
        - Probation and the proofs count only the signals live bots would buy (both limits above), and only this version's live trades (`Bot.dollarTrades`, `PaperAccounts.dollarLive`).
        - The day's loss counts from `since`.
      - **Measured first** (research scripts outside the repo). Every snipe and momentum signal of two days: 166 fired by the rules on 72 hours of tapes, and 64 that production fired after its scanner. Buys filled 2.5s after the signal and sales 2s after their trigger, at 1.2% a side. Gains over +20% were counted as +20%, so one spike can't carry a result.
        - Snipes with 80 or fewer buyers, at +10% / −7% / 3 minutes:
          - research: 48 trades, 85% won, +3.1% a trade;
          - production: 30 trades, 80% won, +0.7% a trade (+5.3% and −1.6% in its two halves);
          - the median trade was over in about 40 seconds.
        - +8% within 2 minutes and +12% / −8% did about as well; +5% did worse, because costs eat more of it.
        - **The largest buyer** (the best separator of winners already on 30 September, `signals/grades.ts`): with no wallet over 15% of the buying, both sources together made 55 trades (about 30 a day), 87% won, +3.8% a trade, in profit in both halves (+5.7% and +1.3%), with no rug. Over 15%: 23 trades, −1.8% a trade, and both of the sample's rugs.
        - **Then checked on the day's own signals** (06:00–12:48 UTC, after that sample), replayed the same way: with no wallet over 15%, 6 trades, 5 won, +$0.50; over 15%, 7 trades and −$4.71, among them all three of the day's rugs (NOAH 24.9%, UBI 17.2%, 四 20.9%: −76% to −86% each). Without the 15% limit the plan would have lost $4.21 on that morning's 13 trades.
        - Momentum bursts lost with every exit tried: production's 24 trades won 46%, −7.9% a trade.
        - About break-even overall. Most trades are small wins, and one rug (−76% to −90%, which no stop catches at live speed) costs as much as 8–10 of them.
      - **Learning can't stop a bot from trading (`bot/learner.ts` `LearnOptions.minAdmitShare`; `QUICK_LEARN` is 0.5):**
        - Each lesson is tried on its own. A lesson that would turn away more than half of the kind's recent signals isn't taken; those signals are the trades it learns from, its own and the team's.
        - Skipping a whole kind of signal is therefore never taken on the plan. A losing streak pauses a bot through the 4-loss pause (30 minutes) and the day's loss limit instead.
      - **Patterns only from coins the plan buys (`Bot.planOutcomes`):** right after the deploy, the losing-pattern finder ran on every replay and found "the creator holds coins worth 10%+ of the pool" (38 trades, −11% a trade). That came from the rugs the 15% limit already stops. Among the coins the plan buys, the same bag marked the winners: 51 of the 55 trades, 92% won, +5.6% a trade. Patterns, the card's replay record, probation and the proofs now all count only the signals live bots would buy. A signal kept out by a limit carries it (`SignalQuality.limit`), and the comeback watch lists it ("sat out: 140 buyers already in").
      - **Fresh settings:** a live bot's settings learned on the +$1 plan start over when it loads (`StrategyTuning.livePlan`, `onThisPlan`), with a note in its log. Its learn notes read "Live ($2, quick take-profits): …".
      - **Site:** the Live plan card (title, how it works, each kind's "took profit" counts), the live note on a bot's Overview, and its Strategy tab. Every changed string is in all six dictionaries.
      - **Tests:**
        - `engine/test/dollarPlan.test.ts` covers:
          - the take-profit math ($0.15 on $2), the exits, the 80-buyer limit and the 15% largest-buyer limit;
          - a live bot buying a snipe it didn't pick and selling it at +12%;
          - a crowded coin, a coin with one wallet at 25% of the buying, a momentum burst and a comeback passed over, and a momentum burst bought once the engine says it's proven;
          - four losses pausing a bot without any lesson that stops it;
          - learning from the team's replays, and the guard refusing a lesson that turns away 6 of 10;
          - settings from the +$1 plan starting over on load;
          - the engine's replays, probation and proofs.
        - `patterns.test.ts` now runs with the guard.
    - **Volume spikes, a fast-scalp signal (2026-10-01, owner: "no signal for newly launched coins with fewer than 30 holders; provide a signal after detecting a spike in trading volume; market cap above $6,000; take 25% of profit; the rug guard is eating most of users' capital: buy coins with liquidity above $5,000 USDC; apply this as one of your strategies for the fast scalper").** A new kind of signal, `rule: 'volume'`, traded as a fast scalp (`strategy: 'scalp'`). Nothing here promises a profit.
      - **The rule (`signals/rules.ts` `RULES.volume`, `volumeReady`):** a coin 10+ minutes old whose last minute traded at least 3× its usual rate and $200+. The usual rate is `baselinePerMin`: the 10 complete minutes before the last two, from the coin's `PricePath`. 70%+ of the minute must be buying, with the price not lower than at its start. The owner's floors: 30+ holders (`tapeHolders`: wallets still holding what they bought, from the coin's tape), a market cap over $6,000, and liquidity over $5,000. The same coin again after 30 minutes, not right after another signal on it. It's checked before the momentum rule, and the usual safety scan applies (launchpad coins only, honeypot, hooks…).
      - **Exits (`bot/dollarPlan.ts` `VOLUME_EXITS`, `volumeParams`):** all of it at +25% on the price (+22.5% after costs), out at −10%, when the creator sells, or after 20 minutes. The same for live bots (20% of the wallet a trade), paper bots and the engine's paper book (`dollarParams(…, rule)`).
      - **Live bots trade it at once.** Not the snipes' limits (80 buyers, 15% top buyer): `planBlocks(…, rule)` skips them for volume spikes, which are mostly on coins with a big crowd. Not the losing patterns either, which are drawn from snipes and momentum bursts; "older than 5 minutes" would keep out every spike. It has its own probation from its replays and live trades.
      - **Measured first** (research scripts outside the repo; 3.5 days of real trades, 183 coins, live speed, 1.2% a side):
        - **Chosen settings:** 28 trades (about 8 a day), 61% won, +7.0% a trade (+7.0% and +6.9% in the two halves), the worst −26%, no rug.
        - **The 10-minute floor:** without it most "spikes" were launch waves. A coin 2–3 minutes old with exactly ~30 holders, ~$40k cap and $7,500 bought in a minute, its launcher's own wallets. Those took +23% four times in five and rugged −75% to −91% the fifth: +7.6% a trade on the first days, then slightly negative on the day's 47 fresh coins (two rugs, HOOKED and 四).
        - **The take-profit:** +25% made more than +10% or +15% on the same signals.
        - Small samples: the volume kind's own record on the Live plan card is the check.
      - **Holders after a restart:** a coin's tape is then its last 100 trades, which can undercount its holders. A spike short only of holders is counted again with the coin's stored trades (`fullTape`) before it's turned away.
      - **"No trades fired" (the first hour after it went live):**
        - **Volume spikes:** none, because the market was quiet; 11 coins over 10 minutes old traded in 3 hours. The research rule found three spikes on the same trades, and the engine was right to skip them: JEANUSDC isn't a launchpad coin (launchpad-only rule), and USDCMUSE had tripped the rug guard 27 minutes before.
        - **Snipes:** the four signals in the hour failed the plan's limits (one wallet over 15%, 80+ buyers, a losing pattern).
        - **Looser spikes lose:** 2× instead of 3× is about break-even with −90% rugs, and 1.5× is −10% a trade. The 3×, $200, 70%-buying setting stays.
      - **Site:** the Live plan card lists volume spikes with their own exits and a line on what they are; the kinds and the paper results by rule name them. Every new string is in all six dictionaries. The scanner names why a coin isn't one (`volume:*` keys).
      - Tests: `engine/test/volumeSpike.test.ts` covers the rule and each floor, the baseline, the holder count, the exits, the limits not applying, and the engine firing it on a 20-minute-old coin, but not under 30 holders, under $5,000 of liquidity or in a coin's first 10 minutes. With the holder floor raised to 60, three of its tests fail. Also `dollarPlan.test.ts` (the plan's exits and kinds).
    - **Out before the launcher dumps: the $2 plan, version 3 (2026-10-02, owner: "improve the engine trade size and profitability and also signal firing rate").** Nothing here promises a profit.
      - **What the live record showed:** snipe-scalps on version 2 won 34 of 44 and lost $48.38. Every win was +$0.12 to +$1.09; every loss was a serial launcher (it buys $2,500 at launch, 20-odd small wallets lift the price about 0.2% a second) selling its whole bag 50–150s after launch, about one coin in four, a −75% gap the rug guard sells after. Version 2 bought ~44s after launch and held for +10%, which took ~45s more: into the dump.
      - **The snipe rule (`signals/rules.ts`):** 10 market buyers (was 6), $60 bought (was $200), no wallet over 15% of the buying (was 25%), still from 20s. It fires ~9s earlier (median 32s) and on about 1.8× as many coins live bots buy. `RULE_REVISED.snipe` is 2026-10-02 13:00 UTC.
      - **Exits (`bot/dollarPlan.ts` `SNIPE_EXITS`, version 3):** a snipe, clean or risky, is sold in full once selling nets +3% after costs (about +4% on the price), or after 30 seconds, at −7%, or when the creator sells. Momentum bursts, comebacks and volume spikes keep their exits. Live bots' plan settings start over on version 3.
      - **Size (`dollarTradeSize`):** 20% of what the wallet is worth, at least $2, as before; the cap is now 0.5% of the coin's liquidity and $500 (was a flat $50), so trades keep growing with the capital until the pool, not a fixed number, limits them. The platform's own bot sizes the same way from its wallet (was a fixed $8). `USER_LIVE.maxTradeUsd` is $500. The crowd cap (`bot/crowd.ts`) still limits all live bots together on one signal.
      - **Measured first** (research scripts outside the repo): 11 hours of production's own trades (652 coins, every snipe signal's tape), at production's delay (the signal 2.4s after the rule is met, the buy 2.5s later, sales 2s after their trigger, 1% a side). Version 2's rule and exits: 95 trades, −2.7% a trade, 10 rugs. Version 3: 170 trades, 90% won, +1.8% a trade (+0.9% and +2.7% in the two halves), 3 rugs. +5% within 30s and +4% within 20s did about as well. Skipping launchers whose earlier coins dumped early helped at one threshold and hurt at another, so it isn't used.
      - Tests: `dollarPlan.test.ts` (the snipe exits, the sizes and the pool's cap, the view), `signalMix.test.ts` (the new thresholds).
      - **Launcher memory (`bot/creatorMemory.ts`, same day, from the monitoring):** an hour after version 3 went live, launcher `0x70fc3d32` launched an "SI" coin every ~2 minutes and dumped 5 of 7 within 27–32s; v3 fired at 20–22s and 6 of 9 live trades were rugs (−$15.41). Now every coin is judged once: an early dump when its creator's first sale is 80%+ of its first buy within 5 minutes of the launch, clean when 5 minutes pass without one (40+ trades, launch buy seen). Live bots skip a snipe whose launcher's rate over its last 10 coins, (dumps + 1) / (coins + 4), is over 25% (`planBlocks` key `dumper`): a new launcher passes, one that just dumped doesn't, until three clean coins. Signals carry `launcherCoins` and `launcherDumps`; the memory is saved in the settings (`creator-memory`) every 5 minutes. On the 11-hour replay (learning only from coins finished before each signal): 170 trades, +1.46% a trade (+0.99% / +1.94%) without it; 126 trades, +1.75% (+1.72% / +1.77%) with it. Tests: `creatorMemory.test.ts`, `signalMix.test.ts`.
      - **Snipes from 25s (same day, 16:30 UTC, `RULES.snipe.minAgeSec`, was 20s):** launchers that dump do it from ~27s, and a signal at 20–22s bought just before. Replayed with the launcher memory at production's delay: the 11 hours before, +1.75% a trade (+1.72% / +1.77%) from 20s, +2.5% (+1.91% / +3.09%) from 25s; the new rule's first four hours (53 coins, 16 trades), −4.2% (1 rug) from 20s, +0.4% (+0.6% / +0.2%, no rug) from 25s. From 30s did worse on the 11 hours. `RULE_REVISED.snipe` is 16:30 UTC.
      - **Learning that can't idle a live bot (same day, 17:10 UTC):** arcdex-agent bought nothing for over an hour while three good snipes fired: stacked lessons learned from the team's replays ("at most 46 buyers in", "buys 4× sells", "under 2 minutes old"), each keeping half the replays, shut out the live flow, and none of the three separated winners on the 11-hour replay. On the plan, a bot's filters together must now keep 80% of the kind's recent signals (`QUICK_LEARN.minAdmitShare`, was 0.5), and filters that skipped 3+ signals for 45 minutes since its last buy loosen partway (`QUICK_RELAX`; `relax` counted from the last lesson too, and a bot learning from the team every 10 minutes never reached its 2 hours). The engine's losing patterns (`bot/patterns.ts`) and the plan's limits remain the hard gates.
      - **Plan version 4 (17:50 UTC): learned filters start over.** The filters live bots learned that afternoon came from replays full of the launchers' early dumps (now kept out by the launcher memory); arcdex-agent still skipped NLYRA (buys 2.1× sells) after loosening. Replayed with the current rule (25s, launcher memory: 11 hours, 119 trades, +2.72% a trade, +1.89% / +3.54%), none of those filters separated winners, not even run-up (+2.62% up to +16%, +2.83% above it), so none is a plan limit either. They relearn under the 80% guard.
    - **Dip rebound** (the `second-leg` strategy; it needed a 10× run): ran 2×+, pulled back 25–70% (was 50–85%), held a higher low for 3+ minutes (10), 8%+ off the bottom (20%), buying back (last 15 minutes' buys 1.2× sells, $100+). The same coin again after an hour (6).
    - **Signals within 2 minutes:** each part of the deep scan gets a time budget (honeypot probe 10s, holders 12s, funding trace 15s). Funding not traced in time is a risk flag (the coin can still be a fast scalp), not a hard block, and a scan missing an answer is retried after 15s instead of being held 2 minutes. A honeypot probe that doesn't answer still blocks.
    - **Why fast scalps outnumbered snipes and dip rebounds (2026-09-30, owner: "improve the other signals; leave the fast scalper, it works"):**
      1. **The snipe rule counted the creator's launch buy.** On a dev-sniped coin (the creator bought ~50% for $2,500 at launch, as in 5 of 6 early candidates), that one buyer was most of the buy volume, so "no buyer over 25%" failed for the whole snipe window. The same buy made "$200 bought" and "buys over sells" true on their own. The rule now reads the market's own buying: the creator's buys and the launch blocks' are left out (their stake and any bundle are the scanner's checks), every sale counts, and "not late" runs from the first price after launch.
      2. **The momentum rule pre-empted the dip rebound.** A rebound is a burst of buying too. With momentum checked first, it fired a scalp and held the coin for 30 minutes, so the rebound was never looked at. The rebound is now checked first (after the snipe window). One that isn't a signal (a risky coin, a scan still running) leaves the coin to the momentum rule as before, and after a rebound fires, momentum waits its usual 30 minutes on that coin.
      3. **Unknown risks.** A risk check that hadn't answered in the scan's time (holders not read, funding not traced) counted as a risk, so a snipe became a scalp and a rebound was rejected on missing data. Both now wait for the scan (retried every 15s) for up to 45s (`UNKNOWN_RISK_WAIT_MS`), a snipe no later than the end of its window; after that, as before. A known risk still makes a snipe a scalp and rejects a rebound (the owner's rule).
      4. **By design:** momentum can fire on any coin under 48 hours old, every 30 minutes, while a snipe fires once per coin in its first 10 minutes and a rebound needs a run, a pullback and a recovery. Scalps will stay the most common. The Signals tab now marks a snipe on a risky coin that was fired as a scalp ("from a snipe on a risky coin").
      - The fast-scalp rule (`scalpReady`, `RULES.scalp`) and its exits are unchanged.
      - Tests: `engine/test/signalMix.test.ts`. Against the rules before this change, 6 of its 7 fail; the 7th (a known risk: the scalp fires as before) is meant to pass either way.
    - **Signals produced, no trades (2026-09-30, owner: "identify why the engine's signals are produced but the bot doesn't initiate trades").** Production's logs weren't reachable from the build sandbox (the engine's host is blocked there), so the causes were found in the code and measured with the engine's own functions:
      1. **Fast scalps skipped as "too thin".** At +15% a $1.50 target needs about $2,500 of liquidity at a 4% round trip, $5,000 at 6% and $10,000 at 8%, and none at 12%+. The momentum rule fires from $2,000, and a risky snipe becomes a scalp at any liquidity the scanner passes ($1,000). Now such a trade is sized for $1 (above).
      2. **The engine's own paper book stopped trading.** Snipes and second legs had no longest hold, so positions up 10–99% in coins that stopped trading stayed open for good. Once five were open, every new signal was dropped with only a log line ("bot: not opening: 5 positions open"). Every strategy now has a longest hold, and time exits use the last price the bot saw when the engine has forgotten a coin (`Bot.priceOf`).
      3. **Silent drops.** A bot that was funded but not started, or that doesn't follow the signal's strategy (new bots follow Fast scalp and Snipe, not Second leg), passed over signals without a word. Now each shows in the bot's list of signals passed over ("not traded: the bot is stopped (press Start)", "…this bot follows snipe"). A stopped bot that was never funded is left out.
      - Also: cash (scalps size to $13–46), learned filters, the 4-loss pause, the daily loss limit, the 5-open cap, and a coin traded recently. Every skip now has a key (`canOpen` returns one too).
      - **Counted:** `GET /v1/bot/rejections` has `signals.bots` (visitors' bots: signals in 24h, how many at least one bot traded, and why not, once per bot and signal; a live order counts as traded) and `signals.owner` (the engine's paper book). The Scanner tab shows both above "Why coins are passed over". `bot/scanFeed.ts` keeps them as `OutcomeTally`: hourly counts, so it stays small with many bots.
      - Tests: `engine/test/signalOutcomes.test.ts`.
    - **Why coins are passed over (`GET /v1/bot/rejections`):** each scan row carries `keys` (`snipe:buyers`, `scalp:move`, `leg:peak`, `safety:honeypot`, `pending:clusters`, …; the rules' `failed` ids and the scanner's check ids), and the endpoint counts watched coins by their main one, with labels (`REASON_LABELS` in `bot/scanFeed.ts`). The Scanner tab shows the top 8.
    - **After a restart (2026-10-01):** `bot.seed()` puts every launch of the last 48h back on the scanner at once, with the engine's last 100 trades of each in the tapes, price paths and rug guard. Before, every deploy emptied it until each coin traded again (4 coins watched right after one, 68 an hour later).
    - **Scanning faster:** besides each coin's own trades, `bot.sweep()` evaluates every coin that traded in the last 3 minutes every 3s (up to 600 a sweep); a coin is evaluated at most every 2s. Contract reads start on a coin's first trade, so its scan is quick once a rule is met.
    - A candidate gets a deep scan (probe, holders, funding; at most 6 at once, 8 contract reads at once; cached 2 minutes, 10 for coins over 30 minutes old) and fires only if it passes. Each signal says whether ARCDEX can trade it today (`executable`: not Peach's or Faze's curves yet), and carries the coin's numbers (`features`: age, liquidity, market cap, buyers, buys ÷ sells, run-up, largest buyer, safety score, risk flags, probe round trip).
    - **The rug guard (`bot/rugGuard.ts`)** reads every trade: liquidity 35% under its 15-minute high (pulled or drained), an early insider (a launch-block bundler, or a wallet funded from a cluster or by the creator) selling 4%+ of the pool, anyone selling 12%+ of it, or the price 20% under the minute's high on sells twice the buys. An alarm closes every position in the coin at once (exit reason `rug`, with the reason in `note`): the bot's paper book, the bot wallet's live positions and every visitor's bot. The coin isn't bought again for 30 minutes (the scanner shows it rejected with the alarm). A paper position closes at the price after the trade that tripped it. The liquidity figure is the pool's depth around the current price (from each swap), so in a pool of several concentrated positions a big move can drop it without anyone removing liquidity: the guard then gets out early, the safe side. `/metrics` counts `bot_rug_exits`.
  - **Paper trading (`trading/paper.ts`; `BOT_MODE=paper`, the default, or `off`).** Every signal opens a paper position, in live mode too. $25 a position (`BOT_SIZE_USD`). Costs both ways: half the probe's measured round trip plus impact for the size against liquidity.
    - Snipe exits (exit plan 2 since 2026-09-30, "Profit secured while it rises" above; before: −35% stop, half at 2×, a 35% trail, 45 minutes, 3 hours): half at +10%, then a break-even stop and a 25% trail, −10% stop, out after 3 minutes unless up 3%, an hour at most, out when the creator sells. Second leg: −20% stop, half at 1.8×, 25% trail, 6 hours, never held past 12. (The longest holds came 2026-09-30: without them a position up 10–99% in a coin that stopped trading never closed, and five of them filled every slot.)
    - **Fast scalp** (a snipe on a risky coin, or a momentum burst): $5 (`BOT_SCALP_SIZE_USD`; `BOT_SIZE_USD` sizes only snipes and second legs), half sold at +10%, then a break-even stop and a 25% trail (exit plan 2, 2026-09-30; before that, all of it at +15%, and before that 75% at +30% with a trail), −10% stop, out after 3 minutes unless up 3%, never held past an hour (`maxHoldMin`; it was 10 minutes), and closed on the creator's first sell (`exitOnCreatorSell`: the bot closes at that sale's price, after the dump, as a real exit would be). At most 3 scalps open, within the 5; a coin can be scalped again after 30 minutes (`cooldownMinScalp`).
    - Risk: 5 open at most, one coin not traded again for 6 hours (scalps: 30 minutes), no new positions after a $100 loss in a UTC day. Open coins (the bot's or any visitor's bot's) are re-scanned each minute and closed everywhere if they fail (turned honeypot, creator dumping).
    - Results: `GET /v1/bot/stats` (win rate, average win and loss, profit factor, expectancy, drawdown, per strategy), `/v1/bot/positions`, `/v1/signals`, `/v1/safety/:token`, and the `signals` WebSocket channel (`SIGNAL`, `BOT_POSITION`). Kept in the engine's Postgres (`arcdex_bot_signals`, `arcdex_bot_positions`), else memory.
    - `/metrics` counts which checks block candidates (`bot_block_fail_<check>`, `bot_block_pending_<check>`), and each blocked candidate is logged once with its failing checks.
  - **Live trading (2026-09-30; owner's request: "a toggle to switch paper or live").** In live mode the bot wallet also trades each signal it can reach with real USDC. Paper keeps running beside it, and the two sets of results are kept apart (`stats().live`, `Position.mode`).
    - **Executor (`trading/live.ts`):** Uniswap's own Universal Router (2.1.2, else 2.1.1, whichever answers for the PoolManager), not ArcDexSwapRouter. That keeps the bot's trades out of ARCDEX's fee totals, leaderboards and feeds.
      - Buy: one transaction. The USDC goes in as `msg.value`, and the router pays the pool from it (SETTLE, payer: router; SETTLE_ALL for native pools, as the site does). TAKE_ALL sends the coins, at least the minimum, and SWEEP returns what the pool didn't take. On Arc the native balance is the USDC ERC-20 balance, so this works for ERC-20 USDC and native-USDC pools alike, and **no USDC approval is ever given**.
      - Sell: the coin comes in through Permit2, approved right after the buy (once per coin), so an exit never waits on an approval. TAKE_ALL sends the USDC to the bot.
      - Every transaction is simulated first (retried briefly for a lagging node), sent one at a time with its own nonce through the public RPC (`ARC_SEND_URL`), and read back from its receipt. Money in and out comes from the native-USDC logger `0xff…fe` (an ERC-20 USDC transfer is logged there and by `0x3600…`, so only one is read), plus the gas.
      - Only v4 pools against USDC. Launchpad curves, v3 and pools quoted in other coins stay paper ("paper only" in the live activity).
    - **Trader (`bot/liveTrader.ts`):** the same exits as paper (`exitsAt`), filled at what each sale really paid. The creator selling (in any pool) closes a live scalp at once. A failing sale is retried at 15%, 35% and 60% slippage, then marked stuck and tried again at each tick.
    - **Every swap goes through on-chain (2026-09-30, owner's request: "make LIVE trading functional; by default all swaps of the BOT successful on-chain").** For the owner's bot and every visitor's live bot:
      - **The pre-flight, before every buy (`trading/preflight.ts`, on by default):** one eth_call runs the exact buy, the two approvals and the sale of everything the buy delivered, as the bot's own wallet.
        - How: the harness `contracts/test/sim/BotRoundTrip.sol` is put at the wallet's address by a state override, so the router and the pool's hook see the real wallet with its real USDC. A node that refuses a call from an address with code is asked from another caller.
        - The sale is encoded with a placeholder amount, and the harness writes the balance over it once the buy has run.
        - Not bought: a coin it couldn't sell (a honeypot, a hook that blocks the wallet or router, a tax that eats the sale), a round trip over `BOT_LIVE_MAX_ROUND_TRIP_PCT` (20%), one that leaves nothing at the take-profit (under half the target, for a visitor's bot), or a pre-flight that can't run.
        - These are logged as "not bought (pre-flight: …)", with the revert in words. The buy's gas limit is what the simulation used, plus 40%. `BOT_LIVE_PREFLIGHT=off` turns the pre-flight off (the owner's bot only).
      - **Sending (`trading/live.ts`):**
        - Each transaction is simulated right before it's signed; one that would fail is never sent.
        - Fees leave room for the base fee to double. Only what's used is paid.
        - Transactions are signed in the engine, so the hash is known before the node answers (a dropped connection still finds the receipt). They are sent again every 10s while no receipt comes.
        - A nonce the node says is used, or a fee it says is too low, is corrected and the transaction signed again. One that never confirmed hands its nonce, at twice the fee, to the next transaction.
        - A buy whose price moved past its slippage is quoted again, once.
        - Swaps carry a 2-minute deadline and are waited for until it passes, so none can land later at a stale price.
      - **After:**
        - A buy sent but never confirmed whose coins arrived anyway becomes a position.
        - A sale sent but not confirmed is looked up before another is sent, so coins are never sold twice.
        - A forced close (a rug alarm, a failed safety check, "sell all") is retried every tick until it goes through, whatever the price does.
        - A withdrawal leaves the reserve in the wallet while trades are open, plus any fee not sent yet.
      - **The site:** the live panels say that every buy is checked first.
      - **Checked:**
        - `engine/test/preflight.test.ts` (34 tests, stand-in node): the encoding, the verdicts, revert reasons through the router's, v4's and the quoter's wrappers, sending (nonces, fee bumps, rebroadcasts, lost connections, reverts, stale nonces) and every trader outcome.
        - `contracts/test/BotRoundTrip.t.sol`: the harness against stand-in router, Permit2 and coin contracts that decode the engine's calls. It has no cheatcodes, and was run in ethereumjs (solc 0.8.28, via-IR, the repo's settings) because Foundry couldn't be installed in the build sandbox. All six passed; with patching switched off, two fail.
        - The engine's own encoders, run against the harness in the same local EVM: a coin that sells back passes with its round trip measured; a honeypot, a coin that blocks approvals, a wallet that can't pay and a minimum the pool can't meet are each refused.
        - `roundTripBuild.ts` was built with solc-js. The owner's `forge build && bun engine/scripts/gen-roundtrip-build.ts --check` compares the code without its metadata.
        - **On mainnet (2026-10-01, from the owner's machine):** `bun engine/scripts/check-live-trade.ts` passed every check in both pool kinds: an ERC-20 USDC pool ($1 bought and sold straight back for $0.98, a 2% round trip) and a native-USDC pool (0.5%), and each buy was refused with a minimum of twice the quote. `forge test --match-path contracts/test/BotRoundTrip.t.sol`: 6 of 6. `gen-roundtrip-build.ts --check` found the runtime code byte-for-byte the same as Foundry's; only the ABI's JSON differed (solc-js orders keys differently), so the file was regenerated from `forge build`.
    - **Limits (Railway variables):**
      - `BOT_LIVE_TRADE_USD` 2 and `BOT_LIVE_MAX_TRADE_USD` 25 (2026-10-01): every trade starts at $2 and grows with what the bot wallet's live trades made, up to the cap ("Live trades at $2, growing with profit" above).
      - `BOT_LIVE_MAX_OPEN` 3 and `BOT_LIVE_MAX_OPEN_SCALP` 2: positions open at once.
      - `BOT_LIVE_DAILY_LOSS_USD` 50: no new position after that realized loss in a UTC day.
      - `BOT_LIVE_RESERVE_USD` 2: USDC never traded, kept for gas.
      - `BOT_LIVE_SLIPPAGE_BPS` 1000: buys at most 10% under the V4Quoter's quote.
      - `BOT_LIVE_MAX_ROUND_TRIP_PCT` 20: no buy whose pre-flight round trip costs more; `BOT_LIVE_PREFLIGHT=off` skips the pre-flight (not recommended).
      - `BOT_LIVE_MAX_SHARE_PCT` 20: above the $2 base, no buy over this share of what the bot wallet is worth (its USDC, read right before the buy, plus open trades at cost). The $2 itself is bought whenever the wallet can pay it and keep its reserve. Visitors' live bots use 20% too (`USER_LIVE.maxShareOfBalance`).
      - The same coin isn't bought again for 6 hours.
    - **The switch (`bot/control.ts`, `POST /v1/bot/control`):** the owner's wallet (`BOT_OWNER_ADDRESS`) signs the exact text from `botControlMessage` in `api/_marketProtocol.ts`. The engine checks it for EOAs and contract wallets (`verifyMessage`); a signature is good for 5 minutes and once.
      - Actions: paper, live, or "sell every live position".
      - The mode is kept in Postgres (`arcdex_bot_settings`), so it survives a restart. Live is refused without a bot wallet. Switching to paper stops new live trades; open ones are still managed.
      - `GET /v1/bot/status` publishes the mode, the owner, the bot wallet, its balance, the limits, today's live P&L and the last 40 live events. The send URL is never published or logged (a private RPC URL can carry a token).
    - **Owner setup:**
      1. Make a **new** wallet that holds only what the bot may trade, and put its key in Railway as `BOT_PRIVATE_KEY` (0x + 64 hex). The engine reads it in `main.ts` only; it's never in the config object or the logs.
      2. Set `BOT_OWNER_ADDRESS` to the wallet you open arcdex.online with (the trading wallet or a connected one).
      3. Fund the bot wallet with USDC on Arc, then switch to Live on `/signals`.
      - Without `BOT_PRIVATE_KEY` the page says live trading isn't set up, and nothing can switch it on.
    - **Checked:**
      - `engine/test/live.test.ts`: encodings byte for byte against a real Arc buy (`fixtures/ur-swaps.json`, `scripts/capture-ur-swaps.ts`) and the site's encoder; receipt reading; the signed switch; the trader's limits, exits and retries against a stand-in wallet.
      - `bun engine/scripts/check-live-trade.ts`: the exact buy and sell calls, simulated on mainnet from a throwaway address (balance, token and Permit2 storage overrides), in the busiest ERC-20 USDC and native-USDC pools. Each goes through with its minimum and is refused with a minimum of twice the quote. It passed for both on 2026-09-30, and again with the pre-flight on 2026-10-01.
      - A local engine with throwaway, unfunded keys: status, a stranger's, stale, replayed and altered signatures refused, and the owner's live, sell-all and paper accepted.
      - Not checked yet: a real funded trade (that's the owner's first live trade), and the owner switching from the page with their own wallet (the page signs the same message the script did).
  - **Autotrade for everyone (2026-09-30, owner's request).**
    - **Paper accounts (`bot/paperAccounts.ts`):** any visitor gets one (no wallet): deposit virtual USDC, choose one or more strategies (Snipe, Fast scalp, Second leg), press Start.
      - Every signal of a followed strategy opens a position in each running account that has the cash, with modelled costs and its risk rules (open positions, a coin once per 6 hours, the daily loss stop). Accounts run on the engine, so they keep trading with the browser closed.
      - Reached with a random key kept in the browser (`localStorage` `arcdex:paper-key`); the engine stores only its SHA-256, in Postgres (`arcdex_paper_accounts`).
      - Caps: 20,000 accounts, 5 new accounts an hour per IP, $100,000 per deposit, $1,000,000 per account, the last 200 closed trades in the account (all of them in the trade log).
      - `POST /v1/paper/accounts` with `{name, strategies}` (the key, once); `GET|POST /v1/paper/account` with `X-Paper-Key` (deposit, start, stop, strategies, rename, reset); `GET /v1/paper/trades?limit=&before=` (the trade log).
    - **Named, self-tuning bots (2026-09-30, owner's request: "each account names its bot and picks its strategies; all of a user's bot trades available so the bot reads its loss trades and improves each user's strategies; prevent rug pulls and close fast so the account isn't drained; the amount per trade not set by the user, the minimum that secures $1–4 and closes").**
      - **A name:** 2–24 letters, digits, spaces or `. _ ' -` (`cleanName`), set at creation with the strategies, and renamable. Rows from before get `Bot XXXX` and default settings on load (`normalize`).
      - **Automatic size (`bot/sizing.ts`):** the visitor no longer sets an amount (the `size` action is refused). Each trade is the smallest (from $5, in $0.50 steps, up to $250) that, sold in full at the strategy's take-profit, nets its target after the probe's round trip and price impact both ways: fast scalps $1.5 (range $1–2), snipes and second legs $3 ($1–4). A thinner pool needs a bigger size. Where no size reaches the target, the trade is sized for $1, the low end of the range (`sizeForTrade`); only a coin where not even $1 can be netted is skipped. User bots sell everything at the take-profit.
        - **The balance comes first (2026-10-01, owner: "auto check the balance and don't use a high amount per trade on a small-capital bot"):** no trade over 20% of what the bot is worth (`SIZE_LIMITS.maxShareOfBalance`, `maxTradeFor`). Paper: cash plus open trades. Live: the wallet's USDC (the last read, at most 15s old) plus open trades at cost, and the live trader reads the balance again right before the buy and applies the same 20%, shrinking the trade (and its target) if it has to. A bot too small for its target inside that 20% takes the smallest size that nets $1, else the whole 20% if that nets at least $0.25 (`small`: "a small bot: at most 20% of its $30 a trade, so aiming for $0.63"), else it waits ("small-balance", counted in `GET /v1/bot/rejections`). The smallest trade is $2 (was $5). A pool too thin for the target never gets a bigger trade because the bot is rich: that stays "too thin". The Protection list shows the cap and today's most per trade.
      - **Its own settings per strategy (`StrategyTuning`, `bot/learner.ts`):** take-profit (scalp and snipe +10%, second leg +35% to start; half sold there since exit plan 2), stop (−10%, −10%, −15%), time stops, the profit target, and entry filters on each signal's `features` (minimum liquidity, buyers, buys ÷ sells and safety score; maximum run-up and largest buyer; risk flags to skip). Each position keeps the exits it opened with (`Position.exits`) and the tuning version.
      - **Learning from losses:** after each close, the learner reads the strategy's last 20 closed trades (once the current version has 5 of its own). Rugs and dumps → more liquidity and safety score needed, and the risk flags the rugged coins shared are skipped. Losers that rose most of the way to the take-profit → the take-profit comes closer (the size grows to keep the dollar target). Fast stop-outs → buys must outweigh sells more, and coins already up as far as those entries are skipped. Time-outs → more buyers. And the one threshold on one feature that would have kept out most losses for few wins. Bounded (take-profit ranges, filter caps); every change is a new version with its reason in the learn log.
      - **Rollback and loosening:** a version that wins 10 points less often than the one before it over 8+ trades is rolled back; filters that skipped 15+ signals with no trade for 2 hours come 40% back toward open.
      - **Drain protection:** the rug guard and the creator selling close its positions at once; 4 losses in a row pause new trades for 30 minutes; the daily loss limit is 10% of the deposits (between $10 and $100); an account down 50% from its deposits stops (open trades still managed). At most 5 open, 4 of them scalps.
      - **The trade log:** every closed trade, with the coin's numbers at entry, the tuning version, the profit target and why it closed (`note`), in Postgres (`arcdex_paper_trades`, kept for good; closed trades from older rows are backfilled once) or memory. A reset keeps it.
      - The account view adds the name, each strategy's tuning with its current size for a typical pool and its record, the learn log, activity and the signals it passed over (with why), and its protections.
      - Tests: `engine/test/botLearning.test.ts` (sizing, the rug guard, the momentum rule, the learner, a bot end to end), `engine/test/botFlow.test.ts` (the real `Bot` with a stand-in engine: a momentum burst to a visitor's buy, then a liquidity pull closing everything).
    - **Accounts, the marketplace and live bots (2026-09-30, owner's request: "a unique identifier per bot; a bot marketplace with positions and P&L; sign up with email and a 4-letter passcode, reset by email; bots running with devices off; paper first, then live for the same bot; a 2% fee on each trade's profit, none on losses; enable live trading").**
      - **Accounts (`bot/users.ts`, `bot/mailer.ts`, routes in `ws/botApi.ts`):** email + a 4-character passcode (letters or digits, case counts: 14.8M possibilities), stored as scrypt with a salt. 5 wrong tries lock the account 15 minutes (then 30, 60…, at most a day); an IP gets 30 wrong tries, 5 sign-ups and 5 resets an hour; an unknown email costs the same hashing as a known one. Sessions are signed tokens (30 days; `AUTH_SECRET`, else a random secret kept in `arcdex_bot_settings`); a reset, a passcode change or "sign out everywhere" voids older ones. Kept in Postgres `arcdex_bot_users`.
      - **Email (Resend):** sign-up emails a 6-digit verification code; "forgot passcode" emails a new passcode (sent first, then it takes over; every device signed out; at most every 5 minutes per email; the answer is the same whether or not the email has an account); withdrawals need an emailed code bound to that amount and address. Codes: 5 tries, one a minute. Without `RESEND_API_KEY` sign-up still works, but verification, resets, withdrawals and live mode don't.
      - **Bots belong to accounts:** up to 5 per account. Every bot's name is unique on the platform by its slug ("Night Owl" → `night-owl`), its public id in the marketplace. Older names that clash get a number on load. A browser-key bot joins the account on sign-up or sign-in (the key is sent once, then dropped); after that its key no longer reaches it (403).
      - **Marketplace:** `GET /v1/bots?sort=pnl|winrate|new|live` (bots with a deposit, a wallet or a trade; computed at most every 5s) and `GET /v1/bots/:slug` (open positions valued now, the last 50 trades, what it learned, its paper record). Never the owner's email. Site: the Marketplace tab, `/bots` and `/bots/<name>`.
      - **Paper first, then live for the same bot (`bot/userLive.ts`):** live opens once its paper record has 20+ closed trades, a 55%+ win rate, a profit factor of 1.2+ and a net profit (`READY`), the owner is signed in, and the bot's own wallet holds $10+. A verified email isn't needed (owner's request, 2026-09-30). Each live bot has its own wallet, made on the engine; its key is encrypted with AES-256-GCM under `BOT_WALLET_SECRET` (the bot's id as associated data) and never leaves the engine, so **the engine holds what owners deposit**. It trades through the bot wallet's executor and trader (Uniswap v4 pools against USDC), each buy checked by the pre-flight first ("Every swap goes through on-chain" above): its own size (target-sized, at most $50), its learned exits, the rug guard, at most 3 open (2 scalps), a daily loss limit of 10% of the wallet ($5–$100), $1 kept for gas, and back to paper if the wallet falls 50% below where it went live. Switching back to paper stops new live trades; open ones are still managed; "sell all live" closes them.
      - **The 2% fee:** a winning live trade sends 2% of its profit (after gas) to the fee wallet `0x2742…86Bb` right after it closes (a `fee` transaction on the position; retried each minute until sent); a loss pays nothing. Paper wins pay the same 2% virtually, so paper reads like live. Shown per trade and in totals.
        - Checked 2026-10-01 (`engine/test/accounts.test.ts`): a fee whose transfer fails stays owed (`feeDue`), is held back from withdrawals, and goes out at the next try a minute later. The transfer is native USDC, which on Arc is the same balance as the USDC token.
      - **Money out:** at most the balance less $0.20 for gas (less $1 while trades are open, and less any fee still owed). Two ways:
        - **Without email (the default since 2026-09-30, when the owner dropped email verification for live):** the account passcode (wrong tries count toward the sign-in lockout, `Users.checkPasscode`), and only back to a wallet that funded the bot. `bot/funders.ts` reads the bot wallet's USDC deposits from the chain (both log sources, each transaction and sender once; 9k-block slices from before the wallet was made, then only new blocks; kept on the wallet as `funding`). A funder is an ordinary wallet (no contract code; EIP-7702 counts) that sent at least $1 and at least 5% of everything ordinary wallets sent it, the site's trading-wallet rule: a $0.01 "deposit" from someone's own wallet doesn't make it a funder. Sales paid out by a contract aren't funding. So a stolen session plus the passcode can only send money back where it came from. Routes: `GET /v1/me/bots/:slug/funders`, `POST /v1/me/bots/:slug/withdraw {to, amountUsd, passcode}`.
        - **With a verified email:** a code for exactly that amount and address, then any Arc address (as before).
        - Tests: `engine/test/funders.test.ts` (deposits, the share rule, contracts, scanning); `accounts.test.ts` (live with no verified email; a withdrawal to a funder, refused to a stranger and to a dust sender, a wrong passcode, the lockout).
      - Routes: `/v1/auth/signup|login|forgot|verify/send|verify|passcode|logout-all`, `/v1/me`, `/v1/me/bots`, `/v1/me/claim`, `/v1/me/bots/:slug` (GET, POST: deposit, start, stop, strategies, rename, reset, mode, live-wallet, sell-live), `/v1/me/bots/:slug/trades`, `/v1/me/bots/:slug/withdraw/code`, `/v1/me/bots/:slug/withdraw`.
      - Tests: `engine/test/accounts.test.ts` (sign-up, lockouts, resets, verification and codes; unique names, owners and claims; the fee; the marketplace; readiness; a live bot's buy, take-profit and fee, a rug exit and a withdrawal against a stand-in wallet; rejection counts; the routes). Taking the fee out fails two of them.
      - **Owner setup (Railway, service arcdex-engine):**
        1. `RESEND_API_KEY` from resend.com, and `MAIL_FROM` on a domain verified there (default `ARCDEX <bots@arcdex.online>`, which needs arcdex.online verified in Resend).
        2. `BOT_WALLET_SECRET`: 32 random bytes as 64 hex characters (e.g. `openssl rand -hex 32`). Keep a copy somewhere safe: without it no bot wallet can be opened again. Changing it locks every existing bot wallet.
        3. Optional `AUTH_SECRET` (any long random string); without it the engine makes one and keeps it in its database.
        - Until 1 and 2 are set, the page says so, and every bot stays on paper.
        - **Is it on?** `GET /health` has `bots` (since 2026-10-01): `email` (1 is set), `userLive` (2 is set and usable), `ownerWallet` (BOT_PRIVATE_KEY), the owner's bot `mode`, and how many bots exist and run. Yes/no only, never a secret.
    - **The scanner (`bot/scanFeed.ts`):** every coin launched in the last 48h, with its status and why:
      - `new` (no trade yet);
      - `watching` (which market rules aren't met, and the snipe window left, or why it's waiting for a second leg);
      - `checking` (safety checks still running);
      - `rejected` (the failed hard checks);
      - `signal`.
      - A signal or rejection stays the coin's verdict.
      - `GET /v1/bot/scan?status=` and the `scan` WebSocket channel: the rows that changed, and the numbers (coins, checks a minute, signals and rejections in 24h), every 2s, so the site shows the engine working.
    - Tests: `engine/test/autotrade.test.ts`.
  - **Site: `/autotrade` (`/signals` still works; `pages/SignalsPage.tsx`).** Named AUTOTRADE in the app (owner's request): "⚡ AUTOTRADE", highlighted, in the top bar; Autotrade in the phone tab bar; and the AUTOTRADE button on the phone home (your paper account's value while it runs, else the coins being scanned).
    - A live scanner strip on every tab (a pulsing dot, coins scanned, checks a minute, the last check counting up, signals and rejections today).
    - **Since the accounts (2026-09-30):** My bots asks to sign up or sign in first (email + 4-character passcode, "Forgot your passcode?"), then shows the account bar (email, verify, change passcode, sign out, sign out everywhere), a chip per bot and "+ New bot", and each bot's dashboard with a live panel: the paper record against what live needs, email verification, the bot's wallet (address, balance, deposit note), the Paper/Live switch (live asks to confirm, naming the 2% fee), live P&L and fees, "Sell all live positions", withdrawals by emailed code, and the live activity. Tabs: My bots, Marketplace, Scanner (with the top rejection reasons), Signals, Bot results. The phone home's AUTOTRADE button reads the signed-in account's bot.
    - **The bot dashboard, redesigned (2026-09-30, owner: "PAPER to LIVE on one toggle button, fund the live and paper wallets, re-arrange the bot trading interface to be more professional and easy to navigate"):**
      - **Header:** the bot's name and Running/Stopped, its strategies, public page and P&L card, then **one Paper/Live switch** (`ModeSwitch`, a single button) and Start/Stop.
        - To live: the switch opens a checklist (`GoLive`): proven on paper (a progress bar and the numbers against what's needed), and the live wallet funded ($10+; make it or fund it from there). "Switch to LIVE" is enabled once both are done, and asks to confirm, naming the 2% fee.
        - Back to paper: one confirmation; open live trades are still managed.
        - The card turns red while live.
      - **Two wallets side by side:** Paper (virtual USDC, + Fund with $100 / $1,000 / $10,000 or any amount) and Live (its own wallet: balance, address that copies, + Fund, Withdraw; or Create live wallet). The one in use is marked.
        - **Fund live (`FundLive`):** from the ARCDEX wallet in one tap (the unlocked trading wallet or a connected wallet; $10 / $25 / $50 / $100 or any amount; a plain USDC transfer through `useSendUsdc`, with the trading wallet's passcode rule, `useWithdrawGuard`), or from anywhere to its address (QR code, copy).
        - **Withdraw (`WithdrawLive`):** to a funding wallet with the account passcode; with a verified email, "Send to another address (emailed code)".
      - **Four numbers** for the book in use (paper: value, P&L, win rate, open; live: wallet, live P&L, win rate, open and fees paid).
      - **Tabs:** Overview (open trades, the last 5 closed, the latest activity), Trades (the full log and CSV), Strategy (strategies, automatic sizing, each strategy's learned settings), Learning, Activity (what it did, signals passed over, the live wallet's log) and Settings (rename, profit notifications, protection, the live wallet's limits and "no approvals to click", sell all live, reset paper).
      - The page title no longer shows the engine's own bot mode (it read as the visitor's bot's); the Bot results tab still has it. The $ARCD tiers note moved under the dashboard.
      - Checked in a browser against a stand-in engine (the engine's own account and bot code, a stand-in wallet and chain): sign-up, a bot, funding paper, making the live wallet, the checklist with both steps done, switching to live and back, the fund panel (both ways), a withdrawal to the funding wallet with the passcode, the Settings tab, and a 390px phone with no sideways scroll.
    - Checked in a browser (2026-09-30) against a stand-in engine running the engine's own account, bot and marketplace code (a memory mailer, a stand-in wallet): sign-up, a bot, a name already taken refused, the paper record, email verification with the code from sign-up, the live wallet and balance, switching to live, a withdrawal by emailed code (the email names the amount and address), the marketplace and a bot page (no owner email), the rejection reasons, sign out, forgot passcode and sign in with the emailed one, and no sideways scroll at 360px. The verification box was hidden until a second code was asked for (and sign-up had just sent one): fixed.
    - Tabs before the accounts: **My autotrade** (create a bot: its name and strategies; then value, cash, P&L, win rate, deposit, strategy cards, each strategy's automatic size, exits and learned filters, Start/Stop, what it learned, its protections, open trades, the full trade log with Load more and a CSV download, its activity and the signals it passed over, reset), **Scanner** (every coin with its status and reasons, filtered by status), **Signals**, and **Bot results** (below).
    - Checked in a browser (2026-09-30) against a stand-in engine running the real `PaperAccounts`: creating a bot (a bad name refused), deposit, start, a simulated session (wins, near misses that taught it a closer take-profit, a rug alarm), the CSV, and no sideways scroll at 1280px and 360px.
  - **Landing (`landing/Landing.tsx`, redesigned 2026-10-01, owner's request: "Autotrade is the main feature now: more professional, less detail, a new slogan, smaller type, the contents rearranged"):**
    - Slogan: "Self-improving trading bots for Arc." (owner's pick). The hero is the slogan, one line and "Create your bot", beside the live bot board (`landing/LiveBots.tsx`: the marketplace's own list, `GET /v1/bots?sort=pnl`, polled every 5s; each P&L counts to its new value, its row flashes, a bot that changes rank slides; the top 5 that have traded, each linking to its /bots page, and the combined P&L).
    - Then: a metrics strip (coins scanned, signals in 24h, $ARCD market cap, $ARCD burned), How it works (3 short steps), Autotrade access with $ARCD (the tiers, below), $ARCD (price, 24h change, market cap, liquidity, burned, CA, links to the burn dashboard, explorer and GeckoTerminal), the rest of the app in six tiles, the roadmap in one line (phase dots, the current phase, the whitepaper), five questions, a closing call and the footer.
    - Gone: the long feature cards, the buyback flow and fee table, the recent burns list, the full roadmap cards and most of the FAQ (the whitepaper and the burn dashboard keep the detail). Type is smaller throughout (body 15px, the headline up to ~50px).
    - $ARCD's market cap and 24h change had stopped showing (see "Upstream key" below); the landing now also asks the market engine (`/v1/tokens/<ARCD>`) when `/api/arcd` has no market.
  - Before 2026-10-01:
  - Before 2026-10-01: an Autotrade section (scan, choose strategies, trades around the clock; paper with virtual USDC; results measured, not promised), its live numbers from `/v1/bot/scan`, a feature card, a hero button, a nav link and an FAQ entry.
  - **$ARCD access tiers (2026-10-01, owner's decision: Tier 1 at 5M, Tier 2 at 20M, Tier 3 at 50M $ARCD).** Since 2026-09-30 the tiers are by signal quality and the engine holds the table (`engine/src/bot/tiers.ts`; "Signal grades, tiers by signal quality" above); `src/arcdex/lib/tiers.ts` is the site's copy for when the engine can't be reached. Accounts link wallets to count their $ARCD; nothing is locked until `TIERS_ENFORCED=true`.
  - **Profit pop-ups on the landing page (2026-10-01, owner: "the pop up notification of PNL for any bot that makes a profit on the landing page, small, that won't disturb users and fades away in seconds"):** `landing/ProfitToasts.tsx` reads the engine's public feed of winning trades, `GET /v1/bots/profits?since=` (`PaperAccounts.recentProfits`: any bot, paper or live, the last hour, newest first). The feed carries the bot's name and page, never its owner, and is worked out at most every 5s.
    - The landing reads it every 8s while the tab is visible. One pop-up at a time, bottom left (bottom centre on phones), 4 seconds on screen, then at least 6 seconds before the next. When many bots profit on one coin, the biggest stands for them. At most 2 wait their turn; older ones are dropped. On arrival only the latest recent profit shows.
    - Each pop-up shows the bot's name, PAPER or LIVE, the profit and its % and the coin, and opens the bot's page on a click. It uses `role="status"` with no sound and no focus change, and just fades under reduced motion. It's rendered into `<body>`, because `.ld > *` forces `position: relative`.
    - Checked in a browser against a stand-in engine: on screen 4.0s, the next 6.0s later (a poll during a pop-up no longer extends it); 360px phone centred with no sideways scroll. Route test: `accounts.test.ts`.
  - **Traffic counter (2026-10-01, owner: "a small card that shows the live count of online users, people who have visited and those who are online, like a traffic counter"):** a small card under the hero's call to action (`landing/TrafficCard.tsx`): ● online now · visitors today · visitors in all, each number counting to its new value.
    - **Heartbeats (`lib/traffic.ts`):** every open page of the site, the landing and the app (`App.tsx`), sends `POST /v1/traffic/beat {id}` every 30s while visible. The body is text/plain, a simple request with no preflight. The id is random, kept in this browser's localStorage (`arcdex:visitor`); there is no cookie, and nothing else about the visitor is sent or stored.
    - **Engine (`engine/src/traffic.ts`, `Traffic`):** online is ids heard from in the last 75s (memory); today and in all are distinct ids since midnight UTC and since counting began on 2026-10-01 (Postgres `arcdex_visitors`: id, first and last seen). An id is written at most every 30 minutes, the stored counts are read at most every 15s, and one IP can bring at most 20 new ids an hour. Beats from other sites' pages (Origin not in `WS_ALLOWED_ORIGINS`) aren't counted. `GET /v1/traffic` gives the counts.
    - Checked in a browser against a stand-in engine running `Traffic`: a reload and the app counted as the same visitor; visitors who left dropped from online within ~80s while today and in all kept them; 360px phone on one line. Tests: `engine/test/traffic.test.ts`.
  - **P&L cards (2026-10-01, owner: "let each bot produce a P&L card shareable to social media").** `renderBotCard` in `lib/shareCard.ts` draws a 1200×630 PNG: the bot's name, strategies, PAPER/LIVE, P&L in dollars and percent, win rate, trades, since when, and the curve of its closed trades; `components/BotShare.tsx` (`ShareBotButton`, `BotShareModal`, `cardFromAccount`, `cardFromMarket`) opens it in `ShareCardModal` (now any card image): Share… (the phone's share sheet, with the image), Post on X, Download image, Copy link. On the owner's dashboard, on every bot's public page, and from a profit notification. Paper cards say "Paper trading · virtual USDC".
  - **Profit notifications (2026-10-01, owner: "notifications for each profit realized on each trade").** `GET /v1/me/profits?since=` (signed in; at most a day back) lists the winning trades an owner's bots closed. `components/ProfitAlerts.tsx`, mounted in `App.tsx`, asks every 15s (a minute in a background tab) while ARCDEX is open on any page: a toast per profit (bot, amount, coin, %, strategy, paper/live, after the 2% fee) with Share P&L card and View, and a system notification once the owner turns on "Notify me of every profit" on their bot's dashboard (the browser asks first). First run on a device starts from now; seen trades are remembered (`arcdex:profit-seen`). With every ARCDEX tab closed there is no notification yet: that needs web push (a service worker, VAPID keys and sending from the engine).
  - **Bot results tab (was the whole `/signals` page).**
    - A PAPER/LIVE badge, and the bot panel: the mode switch (only the owner's wallet, signed; live asks to confirm, with the limits shown), the bot wallet, its balance, today's live P&L, the limits, "Sell all live positions", and the live activity log.
    - Results per strategy (Snipe, Fast scalp, Second leg), for Paper or Live.
    - Live signals with their checks (a scalp's risk flags in amber). Open and closed positions of the chosen book; live ones carry their transactions (explorer links), the gas, and a sale that keeps failing.
    - Read from the engine (`getBotStats`, `getSignals`, `getBotPositions`, `getBotStatus`, `sendBotControl` and the `signals` channel in `api/marketStream.ts`); an engine without `/v1/bot/status` still shows the rest.
    - It says the results are measured, not promised. Without an engine running the bot it says the signal engine isn't reachable.
    - The engine answers the site only from `WS_ALLOWED_ORIGINS` (CORS). To try it locally, run the engine with `WS_ALLOWED_ORIGINS=http://localhost:5173` and set `VITE_ARCDEX_WS_URL=ws://localhost:8099/ws` in `.env.development.local` (gitignored).
  - Tests: `engine/test/intel.test.ts`, `scanner.test.ts`, `trading.test.ts`, `live.test.ts`.
- **Argus launches (measured 2026-09-25):**
  - Portal 7 `0xB021…97Da` handles ~3,000 launches/day. Its event `0x1d891723…` carries token, creator, name, symbol and poolId.
  - Portal 8 `0xeed7…5D93` handles ~125/day through `Launched` + `LaunchMetadata`.
  - Portals 1–6 are dormant.
  - Each launch tx also carries the PoolManager `Initialize`, so the pool is registered before its first trade.
- **v4 pools with `currency0 = 0x0`** trade native USDC (18 decimals). The engine prices them. The coin page trades them through Uniswap's Universal Router ("Native-USDC v4 pools").
- **Database v5:** `supabase/migrations/20260928000000_arcdex_market_engine.sql`, tested on PGlite. Only needed if the engine stores history in Supabase; the Railway deployment below uses its own Postgres instead.
  - It adds `arcdex_mkt_*` tokens, pools, trades, candles, liquidity and cursor tables.
  - Functions: `arcdex_mkt_rebuild_candle` and `arcdex_mkt_cleanup`. Retention: trades 72h, 1s candles 6h, 5s 24h, 15s 3d, 1m 30d.
- **Running on Railway (since 2026-09-25):** project **arcdex**, service **arcdex-engine**, built from GitHub `olomierik/ZAKA` `main` (the only repo the Railway GitHub App can see).
  - Public URL: `https://arcdex-engine-production.up.railway.app` (WebSocket `wss://…/ws`, `/health`, `/v1/…`).
  - History goes to the project's own Postgres (`DATABASE_URL=${{Postgres.DATABASE_URL}}`, `store/postgresHistory.ts`, tables created on start); hot state to its Redis (`REDIS_URL=${{Redis.REDIS_URL}}`). Also set: `TRUST_PROXY=1`, `WS_ALLOWED_ORIGINS=https://arcdex.online,https://www.arcdex.online`, `LOG_LEVEL=info`. Supabase keeps the site's own data.
  - The root `railway.toml` builds `engine/Dockerfile`, health-checks `/health`, and redeploys only on engine file changes. A restart resumes from the cursor saved in Redis/Postgres.
  - **Railway doesn't read `railway.toml` any more (2026-09-30):** the service's Config-as-code file path is empty, and Railway has deprecated config files (they work until 2026-12-01). The settings live in the service itself (arcdex-engine → Settings), set by the owner to match the file: Builder **Dockerfile**, path `engine/Dockerfile`; Watch Paths as in `watchPatterns`; healthcheck `/health`, 120s; restart on failure, 10 retries. Change them there, and keep `railway.toml` in step as their record.
    - With Railway's default builder (Railpack) the service runs the website's `bun run build` (`vite build`) and fails ("Failed to resolve /src/main.tsx"). That, plus Railway's GitHub App losing its view of the repo ("Could not load branches"), kept the engine down from 2026-09-27 to 2026-09-30.
    - **Redeploy** on an old deployment rebuilds that deployment's commit. To ship `main`, push to it (with the GitHub access working, Railway builds each push that touches a watched file) or use "Deploy latest commit".
    - After a long outage the engine catches up at ~800 blocks/s (measured 2026-09-30: 322k blocks in ~7 minutes); `/health` says `degraded` / `catching_up` meanwhile, and the bot doesn't trade replayed trades.
  - **A failed start no longer takes the engine down (2026-09-30, after "the signal engine just went unreachable" right after PR #18 was merged and deployed).** The chain stream's first call (`eth_blockNumber`) failing, e.g. an RPC answering with an error page, used to end the process ("engine failed to start"). Railway then restarted it into the same failure, and after 10 retries left the service down. Railway's logs weren't reachable from the build sandbox, so this was found in the code and reproduced locally: the engine exited within 2 seconds when the chain didn't answer.
    - Now (`engine/src/lifecycle.ts`): the stream is started in the background and retried (5s, 10s, … up to a minute apart) while the API and the bots keep serving. `/health` says `down` (503) until it starts, so a redeploy that can't reach the chain fails its health check and the running deployment stays.
    - A timer that throws (market tick, bot tick, sweep, scan push, …) is logged and counted (`timer_errors`), not fatal, and an unhandled promise rejection is logged (`unhandled_rejections`) instead of ending the process.
    - Checked against a stand-in RPC that answers its first calls with a 502 page: the engine stayed up, served every endpoint the Autotrade page reads, and started the stream on the second try. Tests: `engine/test/lifecycle.test.ts`.
    - **If it's down again:** Railway → arcdex-engine → Deployments. The latest deployment's logs name the error (`chain stream did not start`, `… failed`, `unhandled rejection`). To restore service at once, **Redeploy** the last deployment that worked; that rebuilds its commit.
- **The site uses the engine (switched on 2026-09-25):** the owner set `VITE_ARCDEX_WS_URL=wss://arcdex-engine-production.up.railway.app/ws` in Vercel project `app` (Production). The REST base is derived from it. To switch off, remove the variable and redeploy; pages then use their direct-from-chain path (`poolSwaps.ts`), which is also their automatic fallback within 4s whenever the engine is unreachable. A custom `wss://api.arcdex.online/ws` would need that DNS pointed at Railway first.
  - Measured on 2026-09-25 against Railway: trades p50 1.7s block → client (p90 2.4s, including up to ~1s of block-timestamp rounding), new launches ~2s, and 1s candle closes matched 15/15.
- **Frontend (`src/arcdex/api/marketStream.ts`):** one shared, ref-counted WebSocket. What uses it:
  - **Coin page:** engine trades via REST + `token` channel, merged by trade id, with chain fallback after 4s or on REST failure.
  - **PriceChart:** engine candles + `CANDLE_UPDATE`, with a 5s timeframe in engine mode.
  - **Terminal:** `new_tokens` rows with a NEW badge, visible before their first trade; `market` ticks update prices; list polling slows to 60s.
  - **Search:** includes fresh launches.
- **Tests:** `bun run engine:test` — 53 tests (+2 Postgres ones that need `PG_TEST_URL`; `engine/test/curves.test.ts` covers Mercuri and SolonPad), including catch-up backpressure, live batching, replays of recorded mainnet data (`engine/test/fixtures/mainnet.json`) and a RESP3 Redis round-trip against Bun's client. Live latency: `bun engine/scripts/latency-check.ts <ws-url> 60`.

## The site's read functions run on the engine (2026-10-02, shipped 2026-10-03)

Vercel paused arcdex.online (402) for the CPU its functions used. The read functions (`/api/argus`, `/api/gecko`, `/api/holders`, `/api/launchpad`, `/api/radar`, `/api/dex`) are served by the market engine (`engine/src/site/siteApi.ts`, `/api/*` in `ws/server.ts`), with their stored copies and the holder index in the engine's own Postgres (`setKvStore`, `HolderStore`), GeckoTerminal calls metered from its one IP (`setGtFetch`), a response cache, the trade indexer once a minute, and the launchpad indexes warmed at start. The site calls the engine first (`src/arcdex/api/siteFetch.ts`) and its own `/api/…` only when the engine can't be reached. `SITE_API=off` stops them on the engine. The Dockerfile copies the `api/` files they import (`engine/test/image.test.ts` checks it), and Railway's Watch Paths need them too. Tests: `engine/test/siteApi.test.ts`.

## ARCSENSE: the rebrand (2026-10-03)

Owner: ARCDEX becomes **ARCSENSE**, spot and futures trading on Arc, at www.arcsense.site; $ARCD is left out entirely ("don't even mention it"); platform fees keep going to the same fee wallet, unchanged.
- **Name:** every user-visible "ARCDEX" is "ARCSENSE" and every "arcdex.online" is "arcsense.site" (app, landing, page titles and link previews, the app manifest, share cards, referral and profile links, all seven dictionaries). Not renamed on purpose: the `arcdex:` browser storage keys (trading wallets live there), `VITE_ARCDEX_*` variable names, `X-Arcdex-*` headers, file and folder names. The wallet sign-in message reads "Sign in to ARCSENSE (arcsense.site)" on both sides (`api/_session.ts`, `src/arcdex/api/social.ts`).
- **$ARCD removed:** the burn page and its menu entries, the navbar burn ticker, the landing's $ARCD and tiers sections, the Autotrade tier card and free-trading countdown, `/api/arcd` (site and engine), `lib/arcd.ts` (its fee wallet and explorer constants moved to `lib/platform.ts`), the roadmap's buyback line and every dictionary entry about it. The engine's tier code still reads $ARCD internally; tiers are off and nothing shows it.
- **Logo (owner's, 2026-10-03):** the "A" with a rising arrow, cut from the owner's image: `public/arcsense-mark.png` (transparent, header and landing), `favicon-64.png`, app icons on white (`icon-192.png`, `icon-512.png`, `apple-touch-icon.png`, maskable-safe) and the full logo for link previews (`arcsense-logo.png`). The name shows as in the logo: "Arc" in the text colour, "sense" in the mark's blue-to-violet (`.brand-word`, `.ld-word`).
- **Supabase on the engine:** `api/_supabaseAdmin.ts` falls back to the project's public address, so Railway needs only `SUPABASE_SECRET_KEY`; wallet sign-in needs `ARCDEX_SESSION_SECRET` of at least 32 characters.
- **The whitepaper is offline** (the page, `whitepaper.html`, its PDF and X images): it described $ARCD's fee model. An ARCSENSE whitepaper is still to be written.
- **The landing page** (`landing/Landing.tsx`): "Spot and futures trading on Arc.", a perpetual-futures card (BTC, ETH, SOL; up to 10×; testnet first, then mainnet after an independent audit), the app's features, where the fees go (since 2026-10-03: 30% buy back and burn $SENSE, 70% to liquidity pools; see "$SENSE buyback and liquidity" below), the roadmap and four questions. The bots' board and profit pop-ups are off while Autotrade is paused (`LiveBots.tsx`, `ProfitToasts.tsx` are kept).

## ARCSENSE looks like Binance, in blue (2026-10-04)

**Superseded on 2026-10-12** by motion.gift's layout ("The trading terminal, in motion.gift's layout" below): the top bar, Markets, the spot screen and the palette described here are gone.

Owner: "the app should behave like Binance where we're in common, spot and futures included; layout and UX like Binance but blue; not everything; a site that makes people want to buy $SENSE; the landing page can go, but $SENSE must be visible". Binance's spot, futures and home pages were studied in Chrome (read-only).
- **Theme (`arcdex.css` `:root`, `landing.css`):**
  - Binance's dark palette: page `#0b0e11`, panels `#181a20`, raised `#1e2329`, lines `#2b3139`, text `#eaecef`, muted `#848e9c`, green `#0ecb81`, red `#f6465d`.
  - ARCSENSE blue where Binance has yellow: buttons `--accent-btn` `#2a6df4`, links `--accent-text`.
  - IBM Plex Sans for text and numbers, with tabular figures (`index.html` loads it).
  - The chart uses the same colours (`PriceChart`, `lib/chartStyle.ts`).
  - The redesign's rules sit at the end of `arcdex.css`, after the older ones they override.
- **Top bar (`components/NavBar.tsx`):**
  - Markets (the coin list), Spot ($SENSE/USDC), Futures (Testnet), Swap, Portfolio, Bridge, $SENSE, then More (the social pages). Links that don't fit move into More as the screen narrows.
  - On the right: search, $SENSE's live price and 24h change, a blue **Buy $SENSE** button and the account.
  - Desktop has no side panels any more (no discovery panel, no right rail). The ☰ drawer keeps them on narrow screens.
  - The bottom bar (`Rails.tsx` `TickerBar`): Arc's status, $SENSE/USDC first, then the blue chips.
- **$SENSE's numbers (`lib/sense.ts`):**
  - One shared poller of the engine's `/v1/tokens/<SENSE>`, every 15s (`useSense`), used by the top bar, Markets, the spot screen and the home page.
  - Also the constants: address, pool, `SENSE_PATH`.
  - Its logo is the site's own `arcsense-mark.png`; the IPFS image loads slowly.
- **Markets (`pages/Terminal.tsx`, `/app`, also `/markets`):**
  - Binance's overview cards: $SENSE (price, market cap, liquidity, Buy), Hot coins, Top gainers (with $500+ volume and $1,000+ liquidity) and Top volume.
  - Binance's table: Name (SYMBOL/QUOTE), Price, 24h change, Market cap, Liquidity, 24h volume, 24h trades, Holders, Risk, Trade.
  - $SENSE is pinned above the first page, marked Official.
- **Spot (`pages/ArgusTokenPage.tsx` on desktop, `/spot` opens $SENSE/USDC, as Binance opens on its own pair):**
  - The pair bar.
  - Market trades where Binance has its order book (`components/SpotPanels.tsx` `MarketTrades`): Arc coins trade against pools, so the trades are the book, with the 24h buy/sell balance underneath.
  - The chart (420px), then a buy form and a sell form side by side (`ArgusSwapWidget` `side`, `compact`): market orders only, which fill at once against the pool.
  - The pair list on the right (`PairList`: what's trading now on the engine, $SENSE first, ★ favourites).
  - Position, safety and about under the pair list; trades, holders and theses underneath.
  - Every other coin's page has a one-line $SENSE strip.
  - Phones keep the app layout (chart, stats, tabs, Buy / Sell bar).
- **Futures (`pages/FuturesPage.tsx`):**
  - Binance's ticker strip and pair bar, with a pair picker.
  - The chart (430px), a trades column (everyone's opens and closes, this pair first), and Binance's order panel:
    - Isolated, and a leverage button that opens Adjust leverage;
    - Limit / Market; Avbl, price and margin inputs; a share-of-balance slider; TP/SL;
    - **Buy / Long** and **Sell / Short** side by side, each with its liquidation price and cost.
  - Below the order panel, an account box (test balance, gas, both faucets). Positions, open orders, trade history and the pool are underneath.
  - The contract calls are unchanged.
- **Home (`landing/Landing.tsx`, `/`):** Binance's home.
  - Headline "TRADE ARC. / OWN $SENSE." with the fee line, two laurel badges (First: spot + futures on Arc; 30% of fees burn $SENSE), and $SENSE's contract address with Copy and Buy $SENSE.
  - Beside it, a markets card (Popular with $SENSE first, New listing, Futures) and $SENSE's card (price, market cap, liquidity, bought back, burned, Buy).
  - Then futures, where the fees go, the app, the roadmap, questions (now including how to buy $SENSE) and the footer.
- **Phones:** the tab bar is Markets · Futures · **Trade** ($SENSE's screen) · Portfolio · More (Swap moved to More).
- **Round 2 (same day, owner: "the main page takes so much space the coins can't be seen, on phones and PCs; remove 'the first', just an exchange; style Swap and Bridge to attract multichain users"):**
  - **Markets, as Binance proportions it:**
    - Desktop: no title line; four compact cards; then one toolbar (tabs, live count, search, sort, Filters).
    - Launchpad pills and min/max ranges sit behind Filters; page numbers are under the table.
    - The first coin row is about 270px from the top on desktop (8+ rows on a 900px screen).
    - Phones: the cards are hidden, and the cash strip is one line (`MobileHome`: cash, Withdraw, Deposit; the futures banner is gone, Futures has its own tab).
    - Phone rows are like Binance's app: name and volume, price, and the 24h change in a green or red box. $SENSE is pinned first. The first coin is about 144px down, with 11 on a 812px screen.
  - **Wording:** "exchange" everywhere "first" was. The home badge reads "10× · Futures on BTC, ETH and SOL", and the stale dictionary entries are gone.
  - **Networks (`components/Chains.tsx`, `lib/bridgeChains.ts`):**
    - Each chain's mark in its colour (no third-party logos bundled), a strip of all of them, and `ChainPicker`, a button that opens a searchable grid.
    - `lib/bridgeChains.ts` holds the 11 networks; `lib/bridgeKit.ts` builds `BRIDGE_CHAINS` from it, so pages that only show networks don't load Circle's library.
    - Don't name a class `fixed`: Tailwind's `.fixed` makes it `position: fixed`.
  - **Swap (`pages/Swap.tsx`), as Binance's Convert:**
    - A From box (USDC on Arc), then a To box with search, quick picks ($SENSE first, copycat tickers left out) and the most traded list.
    - The picked coin's header has Change and View chart, and the swap widget sits below it.
    - Beside it: "USDC on another chain?" with the 11 networks and Deposit USDC to Arc, how it works in three steps, and $SENSE's card.
  - **Bridge (`pages/Bridge.tsx`):**
    - Deposit to Arc / Send from Arc tabs.
    - From and To boxes, each with its network picker (Arc's side fixed), a large amount and "You receive ≈ …", and a flip button.
    - The quote, the route (Circle CCTP v2), and a stepper for approve → burn → attestation → mint with explorer links. Retry works as before.
    - Beside it: why bridge here, all supported networks (Solana greyed out for deposits), and "On Arc? Start trading". The bridge logic is unchanged.
  - **Checked** in the browser pane: the Markets positions on desktop and at 375px; the Swap and Bridge layouts at 1280px and 375px; the network picker (Ethereum picked, the route and note follow; Solana left out of deposits). No sideways scroll.
- **Every new string is in all six dictionaries.**
- **Checked (local dev against the live engine):**
  - Markets, spot, futures and home at 1440 and 1280px: the top bar fits, More opens, no script errors.
  - Home, Markets, spot and futures at 375px: no sideways scroll.
- **Local dev against the live engine:** set `VITE_ARCDEX_WS_URL=ws://localhost:5173/__engine/ws` in `.env.development.local`. `vite.config.ts` proxies `/__engine` to Railway with ARCSENSE's origin (the engine answers only its own origins).

## Robinhood Chain: its coins and stock tokens, traded from Arc (2026-10-04)

Owner: "let users see Robinhood coins and buy and sell them just like Arc coins". Scope chosen: view and trade Robinhood Chain's coins, funded from Arc, with the fee in each trade and Arc untouched. Robinhood's stock tokens can be traded too, blocked by the visitor's location (owner's choice; **the owner's legal check comes first**, and location blocking isn't watertight).

- **Robinhood Chain:** chain 4663, an Arbitrum Orbit L2 with ETH gas and ~100ms blocks (viem's `robinhood`). Its dollar is Paxos's USDG.
  - Coins mostly trade against WETH or native ETH; stock tokens trade against USDG.
  - Circle's Bridge Kit doesn't support the chain. Across does.
  - Constants and reads are in `lib/robinhood.ts`.
- **Where:**
  - `/robinhood` (`pages/RobinhoodMarkets.tsx`): the Markets layout. Cards: how it works, stock tokens, hot coins, top gainers (a day old at least). Tabs: All / Memecoins / Stocks / New, plus search and sort.
  - `/robinhood/token/0x…?pool=` (`pages/RobinhoodTokenPage.tsx`): the spot screen's layout. Market trades, the chart (`PriceChart` with a GeckoTerminal source), buy and sell forms side by side, the coin's pools, and every trade. Phones get chart, stats, trades and a Buy / Sell bar.
  - Reached from an Arc | Robinhood Chain switch in the Markets toolbar (phones: a tab at the end of the tab row), More (top bar and phones) and the drawer.
- **Data (`api/robinhoodMarket.ts`):** GeckoTerminal's network `robinhood`, called straight from the visitor's browser (`gtDirect` in `gtClient.ts`, the same 2s pacing). It never goes through the app's proxy or the engine: their shared quota stays Arc's.
  - **The list:** the 60 busiest pools, the newest pools, and two pages of the search "Robinhood Token". It's one row per coin: the main pool is the deepest one quoted in USDG, WETH or ETH, and volume is summed over the coin's pools.
  - **Caching:** the list is kept in the browser for 30 minutes (`arcdex:rh-market:v1`) and rebuilt at most every 90s.
  - **Wash filter:** a pool doing over $10k in a day from fewer than 4 wallets is hidden; it seemed common, e.g. ZYNOREK's "$68M" from 1 buyer and 1 seller. Quiet pools and pools under 2 hours old are kept.
  - **Trap pools (2026-10-04):** some coins have pools with a 20–90% fee priced hundreds of times off the market, with large "liquidity" and almost no trades (SHRINU / USDG 20% and 55%: $818K "liquidity", $629 of volume, priced ~300× under SHRINU's busy WETH pool).
    - A coin's main pool (price, chart, trades, liquidity) used to be its deepest, which picked the trap: SHRINU showed −99% and the trap's chart. Now pools are ranked (`rankPools`): no trap fee (≥10%, `TRAP_FEE_PCT`, read from the pool's name by `poolFeePct`), then traders, then volume, then a USDG/WETH/ETH quote, then depth.
    - `markPools` marks a pool off the market when it has a trap fee or a price more than 1.5× from the best pool's. Off-market pools are left out of the coin's volume, tagged "⚠ Off-market pool" and can't be opened on the coin page; a link naming one opens the best pool. The coin's price is always its best pool's.
    - The browser's market list moved to `arcdex:rh-market:v2`, so lists built the old way are dropped.
  - GeckoTerminal escapes some names ("S&amp;P"); they're unescaped.
- **The list on the engine (2026-10-04, owner: "Only BANKR coins are shown, PONS and other launchpads' coins are not there").**
  - **Why:** the browser built the list itself, 17 GeckoTerminal calls in a row:
    - the busiest pools and the stock tokens;
    - each launchpad's pools (Bankr, Clanker, Clank.trade, Virtuals, Pons ×3, EasyA, Mint Club, o1, Frontier.fun, Hoodit);
    - then more pages.

    GeckoTerminal's free API lets one IP make about five calls before it answers 429 (measured 2026-10-04: at one call every 4s, 6 went through, then about one in three). A throttled call was skipped after one retry. So Bankr's, Clanker's and Clank.trade's pools came in, and every launchpad after them was dropped, every time.
  - **`api/rhmarket.ts` (the engine's `/api/rhmarket`):** the list is read a little at a time on the engine's own GeckoTerminal budget (the metered 25 calls a minute).
    - Whenever the stored copy (`arcdex_kv` `rh:market`) is over 40s old, the next 2 calls of the round (`rhListPaths` in `api/_rhCore.ts`) refresh their pools. That's about 3 calls a minute while anyone looks, and the whole list is re-read every ~6 minutes.
    - A throttled call is tried again next time; one answered with an error is left for that round.
    - A pool not read again for an hour drops out.
    - Stock-named coins are checked once on Robinhood Chain (the beacon slot, by plain RPC).
    - With no stored copy, the first request reads as many calls as fit in 12s.
  - **`api/_rhCore.ts`:** the list logic, shared by the browser and the engine with no browser or chain libraries: the launchpads, `poolToCoin`, trap pools, `mergeCoins`, `listed`. `robinhoodMarket.ts` and `lib/robinhood.ts` re-export it, so their imports didn't change.
  - **The site (`loadRhMarket`):** the engine's list first (through `siteFetch`).
  - **Without the engine, the browser builds the list itself:**
    - The busiest pools come first.
    - Then the rest of the round, from where its last build stopped (`arcdex:rh-cursor`), stopping at the first refusal.
    - Coins the last list had that this build didn't reach stay for an hour after they were last read.
    - So over a few builds every launchpad comes in.
  - **Coin pages** still call GeckoTerminal from the browser, first in its queue.
  - **Railway:** the Dockerfile copies `api/_rhCore.ts` and `api/rhmarket.ts`, and `railway.toml` watches them. Add both to the service's own Watch Paths, or an edit to them alone won't redeploy the engine.
  - **Tests (`scripts/test-robinhood.ts`, offline):**
    - a round is one call per launchpad venue, and a whole round lists all ten launchpads;
    - the stock check (a vouched stock listed, an impostor and a coin from no launchpad not);
    - a throttled call held, an error skipped, an hour-old pool dropped;
    - the route: a first list, the stored copy after, and two calls in the background when it's stale.
- **Live trades from the chain (2026-10-04, owner: "the Robinhood trading activity and loading is very slow, it doesn't respond like Arc coins; the buy and sell pop-ups on the chart don't show at all").**
  - **Why:**
    - The coin page's trades were GeckoTerminal's, polled every 12s, and GeckoTerminal's indexer lags. A trade reached the page well after the chart's 60s pop window (`LIVE_WINDOW_MS`), so nothing ever popped.
    - Every GeckoTerminal call shares one 2s pace per visitor, and the market list's ~18 calls queued ahead of the coin page's.
  - **Now (`api/rhSwaps.ts`), as `poolSwaps.ts` does for Arc:** the pool's swaps come from Robinhood Chain's public RPC.
    - **On open:** the last 30k blocks (~50 minutes; ~1.5s for the busiest pool), or 300k (~8.5h) when that found under 50 swaps.
    - **Live:** a filtered `getLogs` plus the latest block every 0.8s, start to start, while the tab is visible. Each new swap shows ~0.4–0.5s after its block, is marked live, pops on the chart, moves the chart's last candle (`ticks`) and sets the price.
    - **Which logs:** v4 pools (Uniswap's and Pons's) by pool id on the PoolManager, `0x8366…0951` as on Arc. v2/v3 pools by address, with the v3 and v2 `Swap` topics. Decoded with the shared `decodeSwapLog`; the coin's side comes from address order.
    - **Dollars:** USDG is $1. ETH and WETH are priced from Uniswap v3's WETH/USDG pool `0x52e6…71ca` (`slot0`). Any other quote is priced off the coin's GeckoTerminal price, once.
    - **Makers:** the transaction's sender, 3 reads at a time (the RPC refuses batches), for the newest 40 rows. Older ones come from GeckoTerminal's trades.
  - **The RPC (measured 2026-10-04):**
    - No WebSocket, and batches are refused (429). 20 calls at once and 10 a second are fine.
    - A call takes ~0.3s, and logs are readable 0–9 blocks behind the head.
    - Logs carry no block time (`blockTimestamp` is `0x0`), and blocks come every 0.102s. So a swap's time is counted back from the latest block, timed by the browser's clock.
    - One `getLogs` may span 10M blocks and return 10k logs.
    - QuickNode serves Robinhood Chain over WebSocket too. It would need an endpoint of the owner's and bills each event, so it isn't used.
  - **GeckoTerminal now:** older trades and makers (every 60s while the chain feeds the page; every 12s, as before, for a pool the chain can't read), candles, stats and pools.
  - **GeckoTerminal's queue:** `gtClient.ts` releases the highest priority first (`gtDirect(…, { priority })`). The coin page's calls go before any market list's: the coin itself (3), its candles (2), then its trades (1). The first release waits a tick, so a page's calls are all in line before one goes (a chart's effect runs before its page's).
  - **Opens at once:** the page starts from the coin's row in the market list already in the browser (`rhSeed`).
    - A link with a pool reads the pool's two tokens from the chain (`rhPoolTokens`): `token0()`/`token1()`, or a v4 pool's `Initialize` event, newest 10M-block slice first. So trades start without GeckoTerminal: 100 rows 2.5s after a cold load while GeckoTerminal was throttled.
  - **Safety:** the chain's live price feeds the trade form's price guard only for a pool GeckoTerminal has listed for the coin and not marked off-market. A link to a trap pool can't set the market price before GeckoTerminal answers.
- **Stock tokens:**
  - **What they are:** named "<Company> • Robinhood Token". On-chain, each is a beacon proxy on Robinhood's beacon `0xe10b…1b00` (`isStockToken` reads the EIP-1967 beacon slot).
  - **Impostors:** the chain decides. A token with a stock name that isn't on the beacon gets a warning and no stock tag.
  - Counted on 2026-10-04: 17 listed, among them NVDA, SPY, TSLA, AAPL, GOOGL, META, AMC, GLD, MSTR and QQQ.
- **Trading (`lib/acrossQuote.ts` quotes and checks, `lib/across.ts` sends, `components/RobinhoodTrade.tsx`):** Across's Swap API.
  - **Buy:** USDC on Arc, signed on Arc, where gas is USDC, so the trading wallet trades at once. It goes to `SpokePool.deposit`, and the coin arrives at the same address on Robinhood Chain in ~2s. Refunds come back as USDC on Arc (`refundOnOrigin`).
  - **Sell:** signed on Robinhood Chain with ETH gas (`SpokePoolPeriphery.swapAndBridge`); USDC arrives on Arc.
  - **Gas:** "Add $0.50 of gas" swaps Arc USDC for ETH on Robinhood Chain (~0.00017 ETH, 10–20 sales, no fee). A first buy offers it as a tick box, approved together with the buy.
  - **Fee:** the swap router's `feeBps` (2%), as Across's `appFee`, to the fee wallet `0x2742…86Bb`. A buy's fee arrives as the coin on Robinhood Chain (the fee wallet is an ordinary account there too); a sale's fee arrives as USDC on Arc.
  - **Quote checks:** a quote is refused unless its transaction is exactly the trade asked for:
    - the contract Across publishes for that chain (SpokePool `0x9b4a…4a84` on Arc, periphery `0x97cc…5fd4` on Robinhood Chain);
    - no native value;
    - the trader as depositor, and the token and amount asked for;
    - the right destination chain;
    - the approval asked for on that contract;
    - a recipient that is the trader or Across's handler (`0xa8ad…b6bd` / `0xa074…547b`), whose instructions name the trader and, with a fee, the fee wallet;
    - a minimum received.
  - **Sending:** the approval is always for the exact amount (Across's own approval transactions ask for unlimited and are ignored). Then a fresh quote, which stops if it delivers 3% less than the one shown. The exact transaction is simulated from the trader, then sent, and the fill is followed through Across's `/deposit/status` until it lands or is refunded.
  - **Safety rails:** a contract wallet (not EIP-7702) can't buy, because it may not exist at the same address there.
  - **The price guard (2026-10-04, owner: "fix the price impact"):** Across picks its own route on Robinhood Chain, and it took SHRINU's trap pool both ways. A $25 buy quoted "771M SHRINU ≈ $5.4K" while the form said "Total cost 0.0%"; a ~$7 sale quoted $0.01 (99.8%) behind only a tick box.
    - Every quote is valued at the coin's market price (`quoteValue` in `lib/acrossQuote.ts`). Price impact is what the swap delivered (before the 2% fee, after the bridge's fee) against the market value. Total cost includes the fees.
    - `quoteVerdict`, with `QUOTE_LIMITS`:
      - over 25% better than the market: refused, a route through an off-market pool ("This quote pays 222× SHRINU's market price…");
      - 50%+ price impact: refused;
      - 15%+ price impact or total cost: a tick box;
      - no market price: a tick box.
    - Refused quotes show why, and the button reads "No fair route".
    - `runAcross` also stops when the fresh quote before signing delivers over 25% more than the one shown: the route changed.
    - The form shows Price impact on its own row, next to the total cost.
    - Checked: NVDA $25 under 0.1% impact (2.3% / 1.9% total), MOW $25 2.4% / under 0.1%, SHRINU both ways refused.
  - **LI.FI was looked at instead (2026-10-04):** it supports both chains, but bridges through Across too (AcrossV4) and its DEX step (Kyberswap) routed the same SHRINU buy into the trap (783M SHRINU ≈ $5,500). It had no quote for selling SHRINU or buying MOW. It priced NVDA a little better.
    - Its integrator fee builds up in LI.FI's fee collector and must be claimed to the fee wallet, a different way of collecting fees. Its transactions go to LI.FI's own contracts, which would need their own quote checks.
    - Not used; the price guard applies to whatever route is quoted.
- **Stock gate (buys only; selling is never blocked):**
  - The country comes from `netlify/edge-functions/geo.ts` at `/geo` (Netlify's edge, never cached), read by `lib/geo.ts`.
  - Unknown means not allowed: local dev, an outage, a blocked request.
  - Blocked countries (`STOCK_RESTRICTED`): the US, Canada, the UK, Switzerland, the UAE, and sanctioned countries (Cuba, Iran, North Korea, Syria, Russia, Belarus). Elsewhere the buyer ticks that they're not a US person and don't live there; the tick is remembered in this browser.
  - In local dev, `?geo=XX` (or localStorage `arcdex:dev-geo`) sets a country.
- **Portfolio:** "On Robinhood Chain" (`components/RobinhoodHoldings.tsx`, `lib/rhPortfolio.ts`): the coins held there, valued and counted in the total, each with Sell to USDC, plus the ETH for gas.
  - Coins checked: those bought from this browser (`arcdex:held-rh:v1:<owner>`) and the cached market list, in one multicall. The section makes no GeckoTerminal calls of its own, and is hidden when nothing is held there.
  - Blockscout's token API answers 403 (a challenge page), so it isn't used.
- **Wallets:** `robinhood` is in `wagmi.ts`, so a connected wallet is switched (or the chain added) for a sale. The trading wallet signs there through `getEmbeddedWalletClientOn`. The "Switch to Arc" bar is hidden on Robinhood pages.
- **Across API key (2026-10-04):** Across requires an API key and an integrator ID in production; without the key, requests get strict rate limits (429). The form to get both is docs.across.to/tools/integrator-id.
  - **Where the key lives:** it's a secret, so it's never in the page. `netlify/edge-functions/across.ts` serves `/across/swap/approval` and `/across/deposit/status`, adding `Authorization: Bearer <key>` from the Netlify environment variable `ACROSS_API_KEY`. It also adds `ACROSS_INTEGRATOR_ID` (or `VITE_ACROSS_INTEGRATOR_ID` in `netlify.toml`, which the page sends itself).
  - **What it forwards:** only requests from the site's own pages (`Sec-Fetch-Site: same-origin`): quotes between Arc and Robinhood Chain with any fee at most 2% and paid to the fee wallet, and a deposit's status. Everything else is refused.
  - **Without a key:** it answers 503 and `acrossFetch` (`lib/acrossQuote.ts`) asks Across directly for the rest of the visit, as before. Local dev, which has no edge, does the same.
  - Answers sent with the key carry `x-arcsense-across: key`, which is how to check it's on.
- **Owner steps:**
  1. Put the Across API key in Netlify (project `arcsense-app` → environment variables, `ACROSS_API_KEY`, marked secret) and the integrator ID as `ACROSS_INTEGRATOR_ID`, then redeploy.
  2. The legal check on offering stock tokens.
  3. Buy fees collect as coins on Robinhood Chain at the fee wallet: selling them needs ETH gas there.
- **Not in the $SENSE ledger yet:** `engine/src/sense/program.ts` counts fees paid by ARCSENSE's own contracts. A Robinhood sale's fee comes from Across's handler on Arc, and a buy's fee is a coin on Robinhood Chain.
- **Tests:**
  - `bun scripts/test-robinhood.ts [--live]`, offline on recorded quotes (`scripts/fixtures/across-*.json`, `rh-pools.json`, `rh-shrinu.json`). It also covers trap pools (SHRINU's recorded pools: the WETH pool first, both traps off the market) and the price guard (MOW's quotes pass; SHRINU's trap-routed buy and sale, `across-trap-*.json`, are refused; the 15%, 50% and +25% limits). Without the off-market check, or with pools ranked by depth again, it fails. It covers the quote URL, real quotes passing, and 20 tampered quotes refused. It also covers market rows, wash and quiet pools, stock names, restricted countries and routes. It also covers the `/across` proxy: what it forwards and refuses, and that the key goes only in the `Authorization` header to Across (with a fake key). `--live` adds fresh Across quotes and on-chain stock checks. Removing the recipient check or the native-value check fails it.
  - `bun scripts/check-rh-swaps.ts` (live, nothing sent): the busiest v4 and v3 pools read the way the page reads them, against GeckoTerminal's trades. 300 of 300 matched on side, coin amount, dollars (within 5%) and time (within 20s), and new swaps arrived ~0.4–0.5s after their block.
  - `bun scripts/sim-robinhood.ts` simulates on mainnet, from a throwaway address with state overrides (nothing sent), the exact transactions for a $5 MOW buy, a $5 NVDA buy, a $0.50 gas top-up and a 10 MOW sale. Each goes through with exactly the amount approved, and is refused with less.
- **Checked in the browser (local dev):**
  - `/robinhood` and its Stocks tab, at 1024px and 375px with no sideways scroll.
  - NVDA's page: chart, trades, pools, and the gate (no country → closed, Kenya/Tanzania → the tick, US → blocked, selling open).
  - A $5 quote of 0.0207 NVDA ≈ $4.86 (2.8% all in).
  - An address with no token.
  - A read-only test wallet (the fee wallet's public address, every signature refused): Buy $0.21 asked for exactly `approve(SpokePool, 210000)` on Arc USDC.
  - The Arc Markets page unchanged on phones (first coin 144px down).

## ARCDEX again: the platform and its coin, launchpad coins only (2026-10-04)

Owner: "Change the CA on our landing page to 0x4b93…676c, the ticker is ARCDEX, I have given you the logo; remove SENSE and make ARCDEX our platform coin; bring back the coin info, the burn rate, its MC and each buy and burn in real time; this is a multichain DEX where spot and futures trade, now Arc and Robinhood are tradable; make it appealing; only list coins launched on launchpads, on both Arc and Robinhood, to avoid malicious contracts". Asked, the owner chose:
- **ARCDEX everywhere:** app, landing page, page titles, link previews, share cards, sign-in text and the header wordmark. The domain stays arcsense.site.
- **The 30% / 70% fee split, now for $ARCDEX:** 30% of fees buy back $ARCDEX and burn it, 70% go to liquidity. Fee collection is unchanged (fee wallet `0x2742…86Bb`).
- **Robinhood's stock tokens stay listed** beside launchpad coins, with buying still blocked by country.

- **The coin (`lib/coin.ts`, was `lib/sense.ts`):** `0x4b93446882d29e094181b2fae14b126577a2676c`, an Argus Portal 8 launch. On-chain its name is ARCDEX and its symbol ARCD (wallets show ARCD; the site shows $ARCDEX). 1B supply; pool `0x87b65f…9897`, recovered from git history.
  - The engine's ledger is `engine/src/coin/program.ts` (was `sense/`), served at `GET /v1/coin/program` (`/v1/sense/program` still answers). The old `sense-program` setting is left alone; the ARCDEX ledger starts fresh.
  - **Burn history:** besides the program's own burns, it reads every $ARCDEX anyone sent to `0x…dEaD` since the coin was created (block 22,522,612), through the archive-aware `scanLogs`. That gives the burned total, the share of supply, the count, and the 24-hour and 7-day amounts. Checked against mainnet on 2026-10-04: 403 burns, ~32.76M burned (3.28%). `bun engine/scripts/check-coin-program.ts` runs the ledger against mainnet in memory.
- **Logo:** the owner's image cut into `public/arcdex-mark.png` (header, transparent), `arcdex-logo.png` and `arcdex-og.png` (link previews, on the logo's own background). The wordmark is lower-case "arcdex", as in the logo.
- **Landing (`landing/Landing.tsx`, `landing/CoinLive.tsx`):** "Trade Arc & Robinhood. Own $ARCDEX."
  - The coin card shows price, market cap, liquidity, 24h volume and trades.
  - The burn meter shows the burned total, the share of supply, and the last 24 hours and 7 days.
    - **Burned is read from the dead wallet (owner, 2026-10-04):** `useCoinBurned` (`lib/coin.ts`) reads `balanceOf(0x…dEaD)` on $ARCDEX from Arc (Blockdaemon and the public RPC, first answer wins; ~0.45s) every 15s. It feeds the meter, the hero's share burned and `/burn`'s total, so the number shows before the engine answers and doesn't depend on it. The engine's ledger still gives the 24h, 7d, count and history (it matched: 32,761,511.04).
  - A live feed lists buys, sells and burns.
  - The burn chart shows a bar per day on a square-root scale, so the launch week's big burns don't flatten every later day, with dates under it.
  - Then the CA with Copy, a "Two chains. One exchange." section listing each chain's launchpads, and the fee split (`CoinProgram.tsx`, was `SenseProgram.tsx`).
- **App:** $ARCDEX takes $SENSE's places: the top-bar price and Buy button, the pinned Markets row, Spot, the bottom ticker and the pair list.
  - The burn page is `pages/ArcdexPage.tsx` at `/burn`; `/sense` still opens it. It isn't at `/arcdex`, which an old standalone page (`arcdex.html`) already serves.
  - That page's owner controls now burn $ARCDEX: before, they still pointed at SENSE.
- **Sign-in (`api/_session.ts`):** the message reads "Sign in to ARCDEX (arcsense.site)". The engine accepts both names (`SIGN_IN_BRANDS`), so a page loaded before the switch still signs in.
- **Launchpad coins only:**
  - **On Arc:** `isLaunchpadCoin` (`api/_launchpads.ts`) passes ARCDEX's own launchpad, a known launchpad, or a venue named like one. "Other" and plain DEX pools don't pass. It's applied to Markets, search, the spot pair list, the Swap list and the landing's lists. Blue chips (WETH, EURC…) carry no launchpad.
  - **On Robinhood Chain:** `RH_LAUNCHPADS` (`api/robinhoodMarket.ts`) holds the launchpads by GeckoTerminal dex id: Bankr, Clanker, Clank.trade, Virtuals, Pons (curve and DEX), EasyA Kickstart, Mint Club, o1, Frontier.fun and Hoodit. A coin is listed once one of its pools is a launchpad's (`isListedRh`); Robinhood's stock tokens are listed once the chain vouches for them.
    - The list build also reads each launchpad's busiest pools, so it makes about 18 GeckoTerminal calls. The browser's list key is `arcdex:rh-market:v3`.
    - Rows tagged with their launchpad.
    - A coin page for an unlisted coin blocks buying (selling stays open, so nobody is stuck holding it).
  - **Fixed afterwards (2026-10-04):** a page that asked for the Robinhood list while a build was running got only the finished list. React's development mode runs effects twice, so `/robinhood` sat empty for up to a minute when GeckoTerminal throttled. Now every caller gets rows as each call lands (`listeners` in `loadRhMarket`): measured from a cold start, 22 coins by 14s and 42 by 26s while throttled.
- **Tests:** `scripts/test-robinhood.ts` (which Robinhood coins are listed), `engine/test/coinProgram.test.ts` (burns by anyone show in the history without counting as the program's), and `test-session`, `test-curve-index` and `test-launchpads`. Every new string is in all six dictionaries.

## The coin board, safety ratings and a listing standard, on Arc and Robinhood Chain (2026-10-04)

Owner: "what feature should I add to attract more users and avoid buying rugs; should we set a standard for which coins appear, classifying coins as near bond, graduated, new?", then "do it for all chains". The owner didn't pick the two numbers offered, so the suggested ones are used: **Near bond at 70%**, and **$2K of liquidity and 20 holders** for the default lists. Each is one constant to change.

- **Stages (`lib/coinStage.ts`):**

  | Stage | When |
  |---|---|
  | **New** | under an hour old |
  | **Bonding** | still on a launchpad's curve |
  | **Near bond** | 70%+ along that curve (`STAGE.nearPct`) |
  | **Graduated** | off the curve, or launched straight into a pool |
  | **Established** | a day old, $10K+ of liquidity and 100+ holders (on Robinhood Chain, 50+ wallets trading in 24h stand in for holders) |

  - **Arc:** curve coins are ArcLaunchpad, Mercuri and SolonPad (their curve's progress), and Argus launches not yet bonded.
    - **Argus progress (`api/_argusBonded.ts` `launchStatus`):** each launch's start and bond ticks, from its Portal record, plus the launch pool's current tick (a v3 pool's `slot0`, or v4's StateView `getSlot0` by the hook's `poolId`, cached). That's one more multicall a build; the market list carries it as `ArgusPool.progress`. Since the next round it's by market cap, and the engine reads every Argus coin on its curve (below).
    - Measured: 28 Argus coins in 2.5s, 20 bonded and 8 bonding (the top one 45%). Every bonded flag matched the stored copy.
    - Before, the site's Argus rows said `graduated: false` and no progress.
  - **Robinhood Chain:** Pons's curve pools (`pons-v2`, `pons-dot-family`) are Bonding; since the next round, with Pons's own progress (below). Every other launchpad launches straight into a pool. Robinhood's stock tokens are Established.
- **Safety rating (`lib/safety.ts`):** ✅ Safe, ⚠ Risky, ⛔ Danger or ◌ Checking, with the reasons in words.
  - **On Arc, from the engine's safety scan:** the sell test, contract, hook, creator and buyers (below), plus the launcher's record and the market data.
    - **Danger:** a failed sell test (a honeypot, or a heavy tax), hook, contract, proxy, self-destruct, creator (already sold most) or launchpad check. Also a fake ticker, or a launcher that dumped 2+ coins at a rate (dumps + 1) / (coins + 4) over 40%.
    - **Risky:** a failed bundle, clusters, wash, liquidity, holders, serial or copycat check; a launcher rate over 25%; or a high market risk.
    - **Safe:** the sell test passed (on a curve there's none to wait for) and nothing above.
    - **Checking:** not scanned yet.
  - **A coin the engine doesn't track, and every Robinhood Chain coin,** is rated from its market data (`lib/risk.ts`), and its badge says so. Only a low market risk reads as Safe; wash trading is Danger, and a Robinhood stock token is Safe.
- **Engine (`bot/boardSafety.ts`, `Bot.boardSafety`, `GET /v1/safety?tokens=…`, up to 120 a request):**
  - Answers at once from each coin's last report, as the site reads it (`CoinSafety` in `api/_marketProtocol.ts`), with the launcher's record (`bot/creatorMemory.ts`).
  - A coin with no report, or one over 10 minutes old, is queued: two scans at a time, a request's first coins (the top of the page) first, newer requests ahead of older asks, 400 waiting at most.
  - Coins under 6 hours old get the full scan. Older ones get the sell test alone (`report(…, { probe: true })`, cached 30 minutes), since reading days of transfers for holders takes too long.
  - The site (`api/coinSafety.ts`) asks every 20s for the coins worth asking about: the young and on-curve ones, the busiest 150, the youngest 40 graduates and $ARCDEX.
- **The listing standard (`meetsStandard`):** the default lists leave out Danger, and pool coins under $2K of liquidity or 20 holders (holders unknown doesn't count against a coin). New coins and coins on a curve are thin by nature, so only Danger keeps those out. A search, or **Show risky coins** (remembered in the browser, `arcdex:show-risky`), shows everything with its badge; a note says how many are hidden. The overview cards (Hot coins, Top gainers, Top volume) only pick coins that meet it.
- **The board (`components/CoinBoard.tsx`), on Arc's Markets and on Robinhood Chain's:** a ☰ List / ▦ Board switch (`arcdex:mk-view`).
  - **Columns:** New (newest first); Near bond (70%+ first, then the rest still bonding, closest first, with progress bars); Graduated (youngest first).
  - **Cards:** launchpad, age, 🔥 trades in 15 minutes, market cap, liquidity, holders (or wallets trading), 24h change and the badge.
  - **Phones:** one column at a time behind tabs.
- **The lists:**
  - **Arc's tabs:** All · New · Near bond · Graduated · Established · Trending · Top volume (New pair and New <15m are gone).
  - **Robinhood Chain's tabs:** All · Memecoins · Stocks · New · Bonding · Graduated · Established.
  - The Risk column is now Safety, sorted safest first. Curve coins show 🚀 and their progress.
- **Checked:**
  - In the browser (dev server against the live engine, which then had no `/v1/safety`, so market ratings): Arc's board (New 6, Near bond 29, Graduated 85), Robinhood's board, the tabs and the hidden-coins note. At 375px: column tabs and no sideways scroll.
  - `bun scripts/test-coin-board.ts`: stages, every rating rule, the standard.
  - `engine/test/boardSafety.test.ts`: what the site reads of a report; full scan vs sell test; two at a time, top of the page first; fresh reports not rescanned; untracked coins null.
  - The engine suite: 588 pass.
- **Every new string is in all six dictionaries** (44).
- **Not done yet:**
  - On-chain checks on Robinhood Chain (a sell test there needs the engine to read that chain).
  - Rug alerts to holders, and creator pages (suggested next).
  - The safety rating on coin pages, which still show their own risk score and Safety check panel.

## Fewer, truer coins: $15K and not rugged, OGs and duplicates, near bond by market cap (2026-10-04)

Owner: "stock coins don't show up; the platform shows our native coin as risky, remove it, only for our coin; if a coin has duplicates launched by the same creator, flag the duplicates and label the real one OG; near-bonding coins on Arc show only one, provide the correct data, you know the MC for bonding; coins that have rugged or are below $15K market cap on all chains, don't show them, except our native coin; no Robinhood button on the landing page, and the landing page shouldn't mention the chains: just the word ARCDEX", plus a list of sentences to remove.

- **Listed at all (`lib/safety.ts` `isListable`, `isRugged`, `LISTING.minMarketCapUsd` 15,000):** a coin is shown only with $15K or more of market cap and not rugged; $ARCDEX always.
  - **Rugged:** the scan's creator check failed (the creator sold most of their coins), down 90%+ in a day, or a pool (not a curve) drained under $500 of liquidity.
  - **Where:** Arc's Markets (list, board, overview cards), Robinhood Chain's Markets, the Swap page's picker and quick picks, the spot screen's pair list, and the landing's live markets. A search still finds every coin, so a coin can always be looked up by name or address.
  - This comes before the listing standard (Danger hidden, $2K liquidity and 20 holders for pool coins), which still applies on top.
  - **What it means for curves:** Argus coins open at about $2,500 (5.5% of their curve), so they appear once they reach $15K (about a third of the way).
- **$ARCDEX has no safety rating:** "Official" instead of a badge in the Markets list, cards, board and risk sort. Its coin page has no risk badge, Safety check panel or copycat banner (`ArgusTokenPage` `isCoin`).
- **OG and duplicates (`lib/dupes.ts` `markDupes`):** among listed coins with the same ticker (compared without `$`, case or punctuation), the earliest launched is the **OG**, and leads its group. The rest are **⚠ DUPLICATE**, or **⚠ DUPLICATE · SAME CREATOR** when the OG's creator launched it too. An unknown launch time can't make a coin the OG.
  - Creators come from the market list, or the engine's scan (`CoinSafety.creator`, new, from `boardView`).
  - Shown in Arc's and Robinhood's lists, cards and board. A group's toggle reads "+N duplicates".
  - On Robinhood Chain the creator isn't known, so duplicates there are never "same creator".
- **Near bond on Arc, by market cap (`engine/src/market/bonding.ts` `BondingBook`, `GET /v1/bonding?limit=`):**
  - **Why only one showed:** GeckoTerminal's list carries a few dozen Argus coins, and progress counted ticks. A coin at half its graduation cap read 90%+, a fresh one 0%.
  - **Now:** every 30s the engine reads every Argus launch it tracks (Portal 7 and 8, under 48h old, traded in the last 6h, 400 at most): its Portal record once, then its hook's `bonded()` and the pool's tick from v4's StateView, in batches of 25.
    - Progress is the share of the graduation market cap: 1.0001^-(ticks to go), since the price moves 0.01% a tick (`mcProgress`).
    - A coin past its bond tick, or whose hook says bonded, is graduated and dropped for good.
    - Each coin carries its market cap and the cap it graduates at (`BondingCoin` in `api/_marketProtocol.ts`).
  - **Measured on mainnet (2026-10-04):** every Argus coin graduates at about **$45,080** of market cap, the same across 177 coins on their curve (24 more had graduated). The busiest was ONEIRA at $14.7K, 32.6%.
  - **Near bond (70%) is about $31.5K.** Coins between $15K and that are listed as Bonding.
  - **The site:**
    - Terminal polls `/v1/bonding` every 30s. Its progress replaces the list's for coins the list has, and coins it lacks are added as rows (`bondingToArcToken`), subject to the same $15K rule.
    - `api/_argusBonded.ts` `progressOf` and the browser's fallback reader (`api/argus.ts` `mcProgress`) use the same formula.
- **Pons on Robinhood Chain (`api/rhmarket.ts` `ponsCurves`):** each Pons coin's own progress, Pons's measure: ETH raised over its graduation threshold (4.2 ETH for ETH-quoted launches).
  - **`pons-dot-family`:** Pons's active factory `0xa5aa…1feb` answers `graduationStatus(token)` with (current, threshold, graduated).
  - **`pons-v2`:** the pool GeckoTerminal lists is the curve itself (`realQuoteReserve()`, `graduationThreshold()`, `graduated()`, as SolonPad's on Arc).
  - **Reading:** batches of at most 24 calls, 2 a refresh (the public RPC answers 77 with 429). A curve is read again after 60s; a graduated one never.
  - **Rows:** they carry `curveProgress` and `graduated` (`RhCoin`). `rhStageInput` follows them: GeckoTerminal still lists graduated coins on the curve venues (DELTA, HMM and eight more did), and they were shown as Bonding.
  - **Checked on mainnet:** 39 Pons coins read; HOODNIGHT at 3.28 of 4.2 ETH (78%) was near bond.
- **Robinhood's stock tokens were missing** because the engine refreshed its Robinhood list only while someone was looking, and dropped pools not seen for an hour. After a quiet spell, stocks and whole launchpads aged out.
  - The engine now reads the list itself every 40s (`siteApi.ts`, two GeckoTerminal calls a step, a round of 17 in about 6 minutes), and keeps pools for 6 hours (`RH_KEEP_MS`).
  - The stock checks are one JSON-RPC batch (`stockChecks`), not 20 requests at once.
  - **Checked locally:** NVDA, AVGO, SPY, META, INTC, CRCL and four more are listed, beside Bankr, Clanker, Clank.trade, Virtuals and Pons.
- **The landing page names no chain:**
  - **Headline and hero:** the headline is just "ARCDEX" (`.ld-h1-name`). The hero pill reads "Multichain DEX · spot & futures".
  - **Removed:** the Robinhood links and button, the "Two chains. One exchange." section with its chain cards and the "Launchpad coins only" card, the "$ARCDEX contract on Arc · wallets show the symbol as ARCD" note, the burn section's subtitle and "Wallets show its symbol as ARCD."
  - **Kept:** live markets stand on their own (`.ld-mkts-solo`).
  - **$ARCDEX's contract (owner):** the hero shows the Arc CA (`COIN`), labelled, with Copy (`.ld-cas`). That label is the only place the landing names a chain.
    - From 2026-10-04 the Robinhood CA `0xdf12A26048Be60079b5486Ae63Cbde713DbEc265` (ARCDEX / ARCD on Robinhood Chain) sat under it.
    - The owner had it removed on 2026-10-05, along with `COIN_RH`.
  - **Reworded:** the tiles, futures text, FAQ, page title and link previews (`index.html`) without chain names. The live feed says "Connecting…".
- **Bridge:** the "Why bridge with ARCDEX" panel is gone. **Swap:** the "Trades go through ARCDEX's swap router…" line is gone.
- **Tests:**
  - `engine/test/bonding.test.ts`: the formula both ways; which coins it follows; a graduated coin dropped and its record read once; a dropped read asked again.
  - `scripts/test-coin-board.ts`: the $15K and rugged rules, OG and duplicates, Pons stages and reads.
  - `scripts/test-robinhood.ts`: its stand-in RPC now answers batches.
  - The engine suite: 592 pass.
- **Every new string is in all six dictionaries** (24).

## Solana: every launchpad's coins, bought with SOL, Solana USDC or USDC on Arc (2026-10-04)

Owner: "time to bring Solana to the platform". Asked, the owner chose: the trading wallet gets its own Solana address, and Phantom (or Solflare, Backpack) can be connected too; every Solana launchpad is listed; the 2% fee goes to a Solana address the owner would give. Then Relay turned out to pay app fees in USDC to an EVM address, so the fee goes to the existing fee wallet `0x2742…86Bb` and no Solana address is needed (the owner can still give one if wanted).

- **How a trade works (`lib/relayQuote.ts` checks, `lib/relay.ts` sends, `components/SolanaTrade.tsx`): Relay** (api.relay.link). Across bridges USDC to Solana but can't swap there ("Destination swaps are not supported yet for routes involving Solana"). LI.FI routes every Arc → Solana coin through a second signature on Solana.
  - **Buy:** one signature on Arc. An approval of exactly the amount to Relay's depository `0x4cd0…bc31`, then its `depositErc20(depositor, token, amount, id)`. Relay's solver delivers the coin to the buyer's Solana address in about a second and pays Solana's fees, the new token account included: **no SOL needed to buy**. Refunds come back as USDC on Arc.
  - **Sell:** one signature on Solana, by the wallet holding the coin. Relay returns instructions and lookup tables; the page builds a v0 transaction (`@solana/web3.js`, loaded only for a sale) with a fresh blockhash, Solana's node simulates it (it must succeed and cost the seller at most 0.01 SOL), then the trading wallet's Solana key or the wallet app signs it. About 0.000005 SOL in fees; USDC lands on Arc.
  - **SOL for selling:** "Add $0.50 of SOL" (Arc USDC → native SOL through Relay, no fee, about 0.004 SOL: hundreds of sales); offered as a tick box on a first buy.
  - **Fee:** Relay's app fee, 2% (the swap router's `feeBps`) of what goes in, for `0x2742…86Bb`. **Relay doesn't pay app fees out in the trade**: they accrue at Relay as a USDC balance, claimed with a signature from the fee wallet (relay.link, or its `/app-fees/{address}/claim` API). The owner claims them.
  - **The checks (a quote is refused unless it's exactly the trade asked for):**
    - buys: the buyer and Solana address, the coin, the amount, the approval exactly the amount to Relay's depository, the deposit's depositor/token/amount word by word, no native value, only an approval and a deposit, and a 2% fee in Arc USDC;
    - sales: the seller and the Arc address paid, the coin and amount, paid in Arc USDC, only programs a sale uses (`SOL_PROGRAMS`: token accounts, DFlow, Jupiter, Relay's depository `DPArt…`, memo, compute budget, system, token programs), the seller as the only signer, a deposit with Relay, and Relay's memo naming the quote;
    - both: the price guard as on Robinhood Chain (`relayValue`, `quoteVerdict`: over 25% better than the market refused, 50%+ price impact refused, 15%+ a tick box), a fresh quote before signing that mustn't deliver 3% less or 25% more, and a minimum received.
  - Some coins have no Relay route (seen: one with a transfer hook, one thin coin): the form says so.
- **Wallets (`lib/solanaWallet.ts`):**
  - **The trading wallet's Solana key** is derived from its own private key in `embeddedWallet.ts` (`solanaSeed`: HKDF-SHA256, salt "arcdex", info "arcdex:solana:ed25519:v1"). Nothing new is stored, the one backup restores both, and it exists only while the wallet is unlocked. Its address shows in the trading wallet panel.
  - **Wallet apps:** Phantom, Solflare or Backpack's injected providers; the one picked is reconnected silently if it already trusts the site.
  - The trade forms and the wallet bar share which Solana wallet trades (`pickSolSigner`).
  - **The passcode rule holds:** a buy or SOL top-up the trading wallet pays for but delivers to a Solana wallet app (not its own Solana address) asks for the passcode (`useWithdrawGuard` in `SolanaTrade`), so someone with the unlocked browser can't connect their own wallet app and buy into it. Delivered to the trading wallet's own Solana address, it's one tap. Sales always pay the trader's own Arc address (the quote check).
- **The list (`api/_solCore.ts`, engine route `api/solmarket.ts` at `/api/solmarket`, as Robinhood Chain's):**
  - **Launchpads (`SOL_LAUNCHPADS`, GeckoTerminal's Solana venues):** pump.fun and PumpSwap, Raydium LaunchLab, LetsBonk, Meteora DBC, Moonshot, Moonit, Boop, daos.fun, Bags, Heaven, Wavebreak, Token Mill, Virtuals, Clanker, Printr, Stonk.fun, EasyA Kickstart. Launchpad coins only.
  - Read two GeckoTerminal calls at a time whenever the stored copy (`arcdex_kv` `sol:market`) is over 40s old; the engine asks every 40s itself (`siteApi.ts`). A pool not seen for 6 hours drops out.
  - **From the chain:**
    - **curves**, read from each coin's launchpad pool account and decoded by the program that owns it (GeckoTerminal's pool address is that account): pump.fun's bonding curve (tokens sold of the 793.1M for sale; `complete`), LaunchLab's pool (SOL raised over its 85 SOL target; LetsBonk uses it too), Meteora DBC's pool and its config's migration threshold (Moonshot and Bags use it). Re-read after a minute while on the curve, never once graduated. GeckoTerminal lists graduated pump.fun coins on pump.fun's venue for good, so this decides Bonding vs Graduated. Boop's and other curves aren't read: Bonding, no percentage.
    - **mints** (`decodeMint`), read once: mint and freeze authorities, and Token-2022 extensions (permanent delegate, pausable, non-transferable, frozen by default: danger; transfer hook, transfer fee, close authority: risky).
  - **RPCs:** Solana's own (`api.mainnet-beta.solana.com`, 100 accounts a call) for the engine; publicnode for browsers (Solana's own refuses browser origins; publicnode takes at most 10 accounts a call, `batchFor`).
  - Without the engine, the browser reads the first five launchpad calls itself, then the curves and mints.
- **Ratings and stages:** `solSafety` (`lib/safety.ts`): freeze or mint authority and the danger extensions are Danger (and can't be bought), the risky ones Risky, wash trading Danger (also millions of volume through a pool with no liquidity, `isWashSol`), else the market data. `solStage` (`lib/coinStage.ts`) follows the chain's curve read. The $15K / not-rugged rule and the listing standard apply as on the other chains.
- **Pages:** `/solana` (`pages/SolanaMarkets.tsx`: Near bond, Hot coins and Top gainers cards; All · New · Near bond · Bonding · Graduated · Established; a launchpad filter; sort by bonding progress; list or board; OG and duplicates), `/solana/token/<mint>?pool=` (`pages/SolanaTokenPage.tsx`: the curve's progress bar, the mint's rating, trades from GeckoTerminal every 4s so new ones pop, the chart, buy and sell side by side, pools), Portfolio's "On Solana" (`components/SolanaHoldings.tsx`: both Solana wallets' coins, valued, with Sell to USDC, and their SOL). Reached from the chain switch (Arc · Robinhood · Solana), More, the drawer and the phone's Markets tabs.
- **Checked:**
  - On mainnet, nothing sent (`bun scripts/check-solana-sale.ts`): a Relay sale quote for a wallet holding BONK passed the checks, built (858 bytes) and simulated on Solana (0.000005 SOL in fees); a $5 buy quote passed with a $0.10 fee.
  - Curves and mints decoded on mainnet: a graduated pump.fun coin, LaunchLab 5.47%, Meteora DBC 8.3%, PYUSD's permanent delegate and transfer fee, USDC's authorities. A local build of the list: 100 coins in six GeckoTerminal calls, 66 on their curve, SWARM 91.5% and ALON 75.7% near bond.
  - In the browser (local dev, the browser's own build): the markets, the near-bond card, a coin page with its curve bar and Safe rating, a $5 quote (127K SWARM ≈ $4.65, Relay $0.29, total cost 7.1%), and a throwaway trading wallet's Solana address matching web3.js's from the same seed (deleted after).
  - `bun scripts/test-solana.ts`: parsing and launchpads, curves and mints from real accounts, real Relay quotes passing and 18 tampered ones refused, the price guard, stages, ratings and routes. Engine suite 592 pass.
- **Every new string is in all six dictionaries** (64).
- **Pay with SOL or Solana USDC (2026-10-05, owner: "users with Solana wallets can not buy the coins, make Solana trades work").** Buying needed USDC on Arc, so a Phantom-only visitor couldn't buy. The form now has **Pay with** / **Receive**: USDC on Arc, SOL, or USDC (Solana).
  - **SOL and Solana USDC are a swap on Solana alone** (Relay's same-chain swap, `side: 'swap'`, `chain: 'solana'`): one transaction signed by the Solana wallet (Phantom/Solflare/Backpack, or the trading wallet's own Solana key). No Arc wallet and no bridge. The coin, or the SOL/USDC from a sale, lands in the same wallet in seconds. ARCDEX's 2% is Relay's app fee, taken in the currency going in or out (SOL or USDC); it accrues at Relay for the fee wallet `0x2742…86Bb` as before.
  - A Solana wallet app opens on SOL; the trading wallet (or no wallet) on USDC on Arc. Without a wallet, a buy is quoted for a placeholder address (never sent to) so the price shows before connecting.
  - **Checks for a swap (`checkSolSteps`):** one `swap` step; only known programs; the trader as the only signer; system transfers only to the trader or Relay's solvers (`RELAY_SOL_SOLVERS`), at most 5% of the SOL going in (or 0.01 SOL); the memo naming the quote; from and to the trader's own wallet, the coin and amount asked for, a minimum received. Before signing, the transaction is simulated and may cost the trader no more SOL than it puts in plus 0.01.
  - **Price guard in dollars (`relayValueUsd`):** SOL at GeckoTerminal's wSOL price (asked again every 30s until it answers), else Relay's own dollar value for the SOL side. The coin is always valued at its market price, so a trap route is still caught.
  - Tests: `scripts/test-solana.ts` adds a real swap quote (`fixtures/relay-solswap.json`) and 9 tampered ones refused.
  - **Checked in the browser:** with no wallet connected, 0.05 SOL quoted 2.3K PEXRA at under 0.1% impact, 2% in all. One coin (Human) has no Relay route at any address: the form says so.
- **Interrupted builds:** when GeckoTerminal throttles the browser's own list build, the coins the last list had that it didn't reach are kept (as Robinhood Chain's builder does), instead of the list shrinking to the first call's coins.
- **Not done yet:** a real funded trade (the owner's first), holders. Live trades from the chain and search came on 2026-10-05 ("Live trades, search and fees on every chain").

## BNB Chain: four.meme's coins, curve and graduated (2026-10-05)

Owner: "go for BNB Chain". four.meme is BNB Chain's launchpad; its coins are listed, rated and traded like Solana's, at the trader's same EVM address (the trading wallet signs there with its own key; gas is BNB).

- **four.meme (checked on mainnet 2026-10-05):** TokenManager2 `0x5c95…762b` trades every coin on its curve; TokenManagerHelper3 `0xf251…e034` answers `getTokenInfo(token)` (version 0 for a coin four.meme didn't launch, else its quote, BNB or USDT, tokens left for sale, and whether liquidity was added: graduated) and quotes trades (`tryBuy`, `trySell`).
  - Coin addresses end in `4444` (standard coins) or `ffff` (seen on its curve venue); `isFourAddress` takes both, and the contract must still vouch.
  - Progress is tokens sold of the 800M for sale (`fourProgress`). At the end of the curve the coin graduates to PancakeSwap (XCS went from 84.7% to graduated in minutes while this was being checked).
  - **four.meme refuses a sale in the block the tokens were bought in** (revert "GW"): a buy can't be flipped at once.
- **The list (`api/_bscCore.ts`, engine route `api/bscmarket.ts` at `/api/bscmarket`, as Solana's):** GeckoTerminal's `four-meme` venue (the curves) and PancakeSwap's v2, v3 and Infinity pools (the graduates: only four.meme addresses are kept), and new pools, two calls at a time whenever the stored copy (`arcdex_kv` `bsc:market`) is over 40s old; the engine asks every 40s itself. four.meme's `getTokenInfo` is read for every coin (150 a multicall, BNB Chain's own RPC then publicnode): coins it disowns are dropped, curve coins are re-read after a minute, graduates never. Without the engine, the browser reads five calls and asks four.meme itself.
  - **WBNB is `0xbb4cdb9cbd36b01bd1cbaebf2de08d9173bc095c`.** A first draft had two characters wrong, which GeckoTerminal answered with no price; checked against PancakeSwap's WBNB/USDT pair's `token1`.
- **Trading (`components/BscTrade.tsx`):**
  - **Graduated coins, through Relay** (`lib/relayQuote.ts` `chain: 'bsc'`, `lib/relay.ts` `runRelayEvm`). Pay with or receive **USDC on Arc** (one signature on Arc, the coin lands on BNB Chain in ~2s; a sale is signed on BNB Chain and the USDC lands on Arc), **BNB** or **USDT** (a swap on BNB Chain). ARCDEX's 2% is Relay's app fee.
    - Checks: the trader as sender and recipient, the coin, currencies and amount; on Arc, the depository deposit word by word; on BNB Chain, native BNB only to Relay's router `0xb92f…ff4f` with exactly the amount, an ERC-20 only through its approval proxy `0xccc8…15be` after an approval of exactly the amount to it, the calldata naming the trader, no native value otherwise; a fee on every trade but the BNB top-up.
    - The price guard in dollars: BNB from PancakeSwap's WBNB/USDT pair `0x16b9…0dae` read on-chain (GeckoTerminal as fallback), else Relay's own value for the BNB side; the coin at its market price.
    - A contract wallet can't buy with Arc USDC (it may not exist at the same address on BNB Chain).
  - **Coins on their curve, on four.meme's own contract** (`lib/fourMeme.ts`), with the coin's quote (BNB, or USDT for a USDT coin). **ARCDEX takes no fee there** (no router; a fee in a second transaction wouldn't be atomic); four.meme's own ~1% is shown.
    - Buy: `tryBuy` quotes it; a USDT coin's USDT is approved exactly (`amountApproval`); `buyTokenAMAP(token, funds, minAmount)` with `amountMsgValue` as value. Sale: the tokens approved exactly to TokenManager2, then `sellToken(token, amount, minFunds)`. 5% slippage; the minimum comes from the quote shown, and a fresh quote that's worse refuses the trade. Each call is simulated from the trader before it's signed. A coin the helper names another manager for (four.meme's V1) isn't traded.
  - **Gas:** "+$0.50 BNB" (Arc USDC → BNB at the same address through Relay, no fee) when a trade signed on BNB Chain needs gas; $5–$25 options to fund a BNB buy from Arc USDC.
  - No passcode is asked: everything lands at the trading wallet's own address (bridging to itself), as the rule allows.
- **Ratings and stages:** `bscSafety` (wash trading Danger; vouched for by four.meme with a low market risk Safe; else the market data), `bscStage` (four.meme's word; before it answers, its curve venue means Bonding). The $15K / not-rugged rule and the listing standard apply.
- **Pages:** `/bnb` (also `/bsc`; `pages/BscMarkets.tsx`), `/bnb/token/<address>?pool=` (`pages/BscTokenPage.tsx`: the curve bar, trades every 4s, chart, buy and sell side by side, pools), Portfolio's "On BNB Chain" (`components/BscHoldings.tsx`: coins bought from this browser and the market list, one multicall, with Sell, and the BNB). Reached from the chain switch (Arc · Robinhood · Solana · BNB), More, the drawer and the phone's Markets tabs. The "Switch to Arc" bar is hidden there.
- **Engine:** `engine/Dockerfile` copies `api/_bscCore.ts` and `api/bscmarket.ts`, and `railway.toml` watches them. Add both to the service's own Watch Paths on Railway, or an edit to them alone won't redeploy the engine.
- **Tests:**
  - `bun scripts/test-bsc.ts` (offline): rows and four.meme's vouching, progress, the engine's rows, stages and ratings. Also real Relay quotes for every route (`fixtures/relay-bsc.json`, recorded by `bun scripts/capture-relay-bsc.ts`, quotes only) passing and 21 tampered ones refused, four.meme's calls byte for byte, and routes.
  - `bun scripts/sim-four.ts` (mainnet, nothing sent): a 0.01 BNB buy of a live curve coin from a throwaway address with the exact call; the same-block sale refused; a real holder's sale of half its tokens after an exact approval; each refused with a minimum of twice the quote.
- **Checked in the browser (local dev, the browser's own list build):** the markets with real curve progress (78–90% near bond); 龙虾 (graduated) quoted $5 of Arc USDC → 113.4 (0.4% impact, 4.4% all in) and 0.01 BNB → 184.7 (under 0.1%, 2.0%); a curve coin quoted 0.01 BNB → 996.4K with four.meme's fee and 0% ARCDEX; 375px with no sideways scroll.
- **Every new string is in all six dictionaries** (63 with the Solana ones).
- **Not done yet:** a real funded trade (the owner's first), holders. Live trades from the chain and search came the same day ("Live trades, search and fees on every chain").

## Live trades, search and fees on every chain (2026-10-05)

Owner: "what else is missing", then "do it" to the top three: Solana and BNB Chain coin pages as live as Arc's, search across every chain, and the 30/70 fee ledger counting every chain's fees.

- **Live trades from the chain (`lib/useChainTrades.ts`):** one hook for the Solana and BNB Chain coin pages, after Robinhood Chain's page.
  - The chain's swaps come first. They set the price, the chart's live end (`ticks`) and the pops, and add a 15s timeframe (`solChartSource` / `bscChartSource` with `fromChain`).
  - GeckoTerminal fills in older trades and makers: every 60s while the chain feeds the page, every 4s (as before) when it can't.
  - A quote with no dollar price is priced once from GeckoTerminal's coin price.
- **BNB Chain (`api/bscSwaps.ts`):**
  - **What's read:**
    - A coin on four.meme's curve: TokenManager2's `TokenPurchase` / `TokenSale` events. These aren't indexed by coin, so every four.meme trade is read (a few a block) and the coin's own are kept. Each names its trader.
    - PancakeSwap v2: `Swap` on the pair.
    - PancakeSwap v3: its `Swap`, Uniswap v3's plus two protocol-fee words.
    - Infinity pools stay on GeckoTerminal.
  - **How:** history in 4,000-block slices, newest first; then a `getLogs` every second while the tab is visible. Makers of PancakeSwap swaps are the transaction's sender, 20 to a batch request.
  - **RPC (publicnode, measured):**
    - Blocks every 0.45s; logs carry `blockTimestamp`; batches accepted.
    - A `getLogs` may span 5,000 blocks; only the last ~2 hours are served without a key.
  - **Measured:** a live PancakeSwap pair over 25s gave 21 swaps, a median 1.6s after their block (block times are whole seconds). The chain read two swaps GeckoTerminal didn't have yet.
- **Solana (`api/solSwaps.ts`):**
  - **What's read:** the pool account's newest transactions (`getSignaturesForAddress`, "confirmed"), each read once (`getTransaction`, jsonParsed). The trader is the signer.
  - **A transaction becomes a trade** from the pool's side: the coin and quote held by accounts the pool owns (pump.fun's curve and PumpSwap pools), plus the curve's own lamports. That's exact whoever routed it.
    - Otherwise (LaunchLab, Meteora, Raydium keep vaults under an authority), from the signer's side, with the transaction fee and token-account rent set aside.
    - A transaction moving no coin for either (bots' arbitrage legs, liquidity) isn't a trade.
  - **RPC (publicnode):**
    - A batch request may hold only one `getTransaction`, so they go four at a time in parallel, the newest six a poll (every 1.5s).
    - A busy pool's oldest unread ones are left to GeckoTerminal.
  - **Measured:** 8 trades in 25s on HIGGS, a median 2.7s after they landed.
  - Pools quoted in SOL or USDC only.
- **Search across every chain:**
  - **The engine route (`api/chainsearch.ts`, `/api/chainsearch?q=`):** searches the lists the engine keeps for Robinhood Chain, Solana and BNB Chain (`rh:market`, `sol:market`, `bsc:market`, read at most every 20s), with no GeckoTerminal call.
    - Listed coins only, ranked as the Launchpad ranks: exact ticker or address, then prefixes, then contains; bigger coins first.
  - **The finder (`lib/coinFinder.ts`):** adds those hits, tagged with their chain and kept apart by chain and address.
  - **The top bar (`SearchBox.tsx`):**
    - Shows each chain's mark and opens the right coin page.
    - A pasted Solana address offers "Open on Solana".
  - Engine: `engine/Dockerfile` copies `api/chainsearch.ts`, and `railway.toml` watches it. **Add it to the service's own Watch Paths on Railway too.**
- **The fee ledger (`engine/src/coin/program.ts`) counts every chain's fees:**
  - **Robinhood Chain sales:** their 2% arrives as USDC on Arc from Across's handler `0xa074…547b` in the relayer's fill. It's now a fee source.
  - **Solana and BNB Chain trades (Relay):**
    - Relay keeps the 2% for the fee wallet until it's claimed. Every two minutes the ledger reads Relay's balance for the fee wallet (`api.relay.link/app-fees/{wallet}/balances`).
    - What each currency's balance grew by is a fee, at Relay's dollar value; a drop is a claim. Price moves alone add nothing.
    - These fee entries carry `via: 'relay'` and no transaction.
    - `GET /v1/coin/program` adds `relay` (accrued, still to claim). The claim's arrival on Arc isn't counted again, since it comes from Relay's solver.
  - `/burn` shows what's held at Relay. With the fee wallet connected, it shows a "Claim at relay.link" step.
  - **Not counted yet:** a Robinhood Chain buy's fee, which arrives as the coin on Robinhood Chain.
- **Tests:**
  - `scripts/test-bsc.ts`: real four.meme and PancakeSwap logs (`fixtures/bsc-swaps.json`, recorded by `scripts/capture-bsc-swaps.ts`).
  - `scripts/test-solana.ts`: real PumpSwap and pump.fun transactions (`fixtures/sol-swaps.json`, recorded by `scripts/capture-sol-swaps.ts`).
  - `scripts/test-search.ts`: ranking, Solana addresses in any case, and how often the lists are read.
  - `engine/test/coinProgram.test.ts`: the Across handler, Relay accruals, claims and price moves, and the two-minute read.
- **Checked in the browser:**
  - A BNB Chain page on the chain feed: trades seconds old, real traders and the 15s timeframe.
  - A Solana page on the chain feed with GeckoTerminal's older trades underneath.
- **Every new string is in all six dictionaries** (10).

## Solana wallets trade every chain: SOL or Solana USDC in, any chain's coin out (2026-10-05)

Owner: "make it also a Solana [exchange]: people buy other chains' coins using SOL and USDC on Solana, to attract Solana meme users; Solana wallets connect, transact, swap and bridge". Asked where a Phantom user's coins on Arc, BNB Chain and Robinhood Chain are held, the owner chose **an account from the Solana wallet** (no passcode, the same account on every device).

- **The account (`lib/solAccount.ts`):** a Solana wallet can't sign on an EVM chain, so its coins there are held by an EVM account of its own.
  - **The key:** the wallet signs one fixed message (`solAccountMessage`: it names the site, the wallet and says the signature is the key). The signature is checked against the wallet's own key (ed25519), then HKDF-SHA256 (salt "arcdex", info "arcdex:solana-account:secp256k1:v1") turns it into the account's key.
  - Ed25519 signatures are deterministic, so the same wallet always opens the same account, on any device. Nothing is stored but the open account in this tab (sessionStorage `arcdex:sol-account`, cleared with the tab).
  - **In the app:** it takes the trading wallet's unlocked slot (`openAccountKey`, `accountOwner` in `embeddedWallet.ts`), so every EVM trade form, Portfolio and the trading-wallet signers work with it. It has no Solana address of its own (the wallet itself trades there), and no export, passcode or passkey.
  - **It closes** on Sign out, when the Solana wallet disconnects, or when that wallet switches to another account (`solanaWallet.ts`). Connecting another wallet closes one opened for a different wallet.
  - **Sending money out:** to the Solana wallet it comes from, straight through. Anywhere else, the wallet signs a confirmation, checked against its key (`WithdrawGuard` `viaSolana`), where a trading wallet asks for its passcode.
- **The trades (`lib/relayQuote.ts` `xin` / `xout`, `lib/relay.ts`, `components/SolanaCross.tsx`):** Relay, as for Solana coins.
  - **Buy (`xin`):** SOL or USDC on Solana → the coin on Arc, BNB Chain or Robinhood Chain, delivered to the account in ~2s. One signature in the Solana wallet; Relay's v2 depository `99vQ…JSrN2`.
  - **Gas on a first buy:** when the account has none on that chain (under 0.2 USDC on Arc, 0.0003 BNB, 0.00005 ETH), $0.50 of the chain's gas is added (`topupGas`), so the coin can be sold. Relay puts it inside its fee; the form and the price guard count it as delivered, not lost.
  - **Sell (`xout`):** the coin → SOL or USDC in the Solana wallet. Signed by the account on its chain (one tap), through Relay's approval proxy after an approval of exactly the amount.
  - **Deposit and withdraw:** SOL or Solana USDC → USDC on Arc, and back. Arc's USDC goes through Relay's depository on Arc.
  - **Fees:** ARCDEX's fee is Relay's app fee for `0x2742…86Bb`: 2% on trades, 0.5% on deposits and withdrawals (the bridge's). It accrues at Relay with the other Relay fees; the owner claims it (`/burn` shows it).
  - **Routes (checked 2026-10-05):** SOL to $ARCDEX, to BNB Chain coins and to Robinhood Chain's memecoins. Robinhood's stock tokens have no route, so their pages don't offer it.
- **The checks (a quote is refused unless it's exactly the trade asked for):**
  - **Both ways:** only SOL or Solana USDC on the Solana side; only Arc, BNB Chain or Robinhood Chain on the other; ARCDEX's fee present; no gas top-up that wasn't asked for, and none over 1.5× what was.
  - **Solana side (`xin`):**
    - a single v2 deposit whose amount is the amount asked for, and whose order id is Relay's order;
    - the order pays only the account, in the coin asked for, with no calls, and refunds only to the buyer;
    - only known programs, the buyer as the only signer, simulated before signing.
  - **EVM side (`xout`):** the trader as sender, an approval of exactly the amount to Relay's approval proxy (or depository, for Arc USDC), no native value, and Relay's order paying only the Solana wallet.
  - **The price guard:** in dollars, as for Solana coins (`relayValueUsd`): SOL at GeckoTerminal's price, the coin at its market price. Over 25% better than the market or 50%+ price impact is refused; 15%+ takes a tick box.
- **Where:**
  - **Connect Wallet:** an EVM group, a **Solana** group (Phantom, Solflare, Backpack; on a phone without one, "Open in Phantom" opens the page in Phantom's browser) and the trading wallet. With no EVM wallet in use, connecting signs once and opens the account.
  - **Coin pages:** "◎ Pay with SOL or USDC on Solana" under the buy and sell forms (`SolanaPayCard`), on desktop and in the phone's trade sheet, on Arc, BNB Chain and Robinhood Chain coin pages and the Swap page. It opens by itself when a Solana wallet is in use.
  - **Deposit:** "From your Solana wallet" (the default for a Solana account). **Withdraw:** "To an Arc address" or "◎ To a Solana wallet".
  - **Bridge:** Solana is a source too (SOL or USDC in, through Relay). Arc → Solana offers "USDC · Circle CCTP" or "SOL or USDC · Relay".
  - **Account:** the menu reads "◎ Solana account" with Sign out. The trading-wallet panel shows the account card: its Solana wallet, its EVM address, its USDC on Arc, Deposit, Withdraw and Portfolio.
- **Tests:** `bun scripts/test-xsol.ts` (offline, on real quotes recorded by `scripts/capture-relay-xsol.ts`, nothing sent):
  - requests built as recorded, and 11 real quotes passing;
  - 22 tampered ones refused, plus a wrong chain and a wrong currency;
  - the gas top-up inside Relay's fee, and the price guard;
  - the account key: the same signature always gives the same key.
- **Checked in the browser** (local dev, a throwaway in-page Solana wallet; nothing signed on any chain):
  - Connect → account opened. The menu, the account card, Deposit (from Solana, $10 of Solana USDC → $9.93 on Arc, 0.7% in all), Withdraw (to a Solana wallet) and the Bridge both ways.
  - Quotes: 0.1 SOL → 2.02M $ARCDEX (4.3% impact on its thin pool, 7.1% in all), 0.05 SOL → 123 龙虾 on BNB Chain (4.8%), 0.05 SOL → 47 AI on Robinhood Chain (4.0%), and 40 AI → 0.0365 SOL (2.5%).
  - At 375px the card fits the trade sheet with no sideways scroll.
- **Every new string is in all six dictionaries** (45).
- **Not done yet:** a real funded trade from a real Phantom (the owner's first).

## DexScreener comparison: why there are no users, and what was fixed (2026-10-05)

Owner: "we have no users; compare us with DexScreener on platform quality and how a user would feel switching; fix the shortcomings; top notch". Both sites were toured side by side in Chrome as a first-time visitor: DexScreener's screener, its Arc page, a coin page, New Pairs, Gainers and Multicharts, then ours.

- **What a visitor from DexScreener found:**
  - **Coverage.** DexScreener already lists Arc and Robinhood Chain, so our data alone isn't unique.
    - Arc's most-traded coins weren't listed or searchable here: TOLLY (#1 there, $2.1M), ARCMAN ($19.9M), COOL, LONG, KAIRO, FAZE, AF, ASTOCK.
    - They trade on plain Uniswap pools. The market list read only launchpad venues, and the launchpad-only rule dropped them.
    - Searching "tolly" offered only $2.5K copycats.
  - **Wrong numbers.** ARGUS showed −31.5% over 24h where DexScreener showed −4.4%.
  - **Speed.**
    - Markets took 5.6s to first show anything; a coin page took ~9s against DexScreener's ~2s.
    - Coin logos from IPFS took 35–50s, so most never appeared.
  - **First impression.**
    - The home page opened on a $5.25K coin down 65% with $176 of volume.
    - "Live markets" held one coin: the engine's activity feed carries no details for most coins, so every other row was dropped.
    - "Fees collected $0".
  - **No reach.** Every coin page had the same title and link preview, so Google and shared links showed nothing about the coin.
- **Fixed:**
  - **Arc coverage (`api/_argusCore.ts`, `api/_launchpads.ts`).** The market list also reads Arc's top pools on every DEX (`/networks/arc/pools`, `/trending_pools`).
    - **Established coins** (`isEstablishedCoin`, `ESTABLISHED`) are listed beside launchpad coins: $25K+ liquidity, 3+ days old, $100K+ market cap, 25+ trades in 24h. Stablecoins never count.
    - This relaxes the owner's launchpad-only rule of 2026-10-04 for proven coins only. The safety rating still keeps Danger out of the default lists.
    - Applied in the Terminal, search (a search hit needs the depth and cap; its age isn't known), Swap, the spot pair list and the home page.
    - A launchpad coin keeps its badge when its deepest pool is a plain DEX's (`dedupe`).
  - **24h change (`engine/src/market/tokenState.ts`).** Each minute's close now remembers its pool, and changes compare the main pool with itself.
    - The bug: when a coin's main pool changed, closes from the old one stayed in the ring.
    - Slots saved before the change aren't compared (null for up to 24h after the deploy, rather than wrong).
  - **Speed.**
    - **Logos** go through wsrv.nl (`lib/logo.ts` `logoSrc` / `useLogo`), a free Cloudflare image cache, resized to twice their drawn size. IPFS goes through dweb.link first; the original link is the fallback.
    - **Fonts** no longer block scripts (`index.html`: preload + `media="print"` swap). They had held every script back ~1.7s.
    - **Page code** loads alongside the app shell (`src/main.tsx` route prefetch) instead of six files in a row. In the local production build, a coin page's six files now start within 40ms of each other; the chart page used to start after 1.1s locally and ~7.8s live.
      - The prefetch did nothing at first. The script that added it wrote `\b` as a backspace byte, so `/^\/(token|spot)␈/` never matched. The Bash tool turns `\\` into `\` inside heredocs, so write such code with the editor. `test-dex-parity.ts` now fails on control characters in `main.tsx` and checks the route.
      - `CoinPage` also starts loading `ArgusTokenPage` while it asks whether the coin is a curve coin, for in-app navigation.
    - **Duplicate requests:** same-path GETs through `siteFetch` share one request (in flight and for 1.5s).
  - **Home page (`landing/Landing.tsx`), market first.**
    - Hero: "Find any coin, see whether it's safe, and buy it in one tap", with live counts (coins live, 24h volume, trades).
    - The Arc CA and Buy $ARCDEX stay in the hero, beside a **Trending now** card: the busiest coins on every chain, with a small chain mark.
    - Then Top gainers / New listing / Futures, then **More than a screener** (one-tap buys, safety ratings, pay from any wallet, rugs filtered).
    - $ARCDEX's live card sits in the burn section. The traffic counter moved to the footer.
    - Data: the engine's `/api/trending` (`api/trending.ts`): the markets' rules on all four chains' stored lists, the busiest first, and each chain's totals.
  - **Coin pages in search and link previews.**
    - `netlify/edge-functions/coin-meta.ts` writes each coin page's title ("ARGUS $13.02M | Argus · ARGUS / USDC on Arc | ARCDEX"), description, logo, canonical link and Twitter card into the page before it leaves Netlify.
    - Paths: `/token`, `/solana/token`, `/bnb/token`, `/robinhood/token` and `/spot`.
    - The data comes from the engine's `/api/coinmeta` (`api/coinmeta.ts`, 1.5s at most). Without an answer, the page goes out unchanged.
    - **Crawlers only** (`isCrawler`: search engines, X, Telegram, Discord, WhatsApp, Facebook and other link previews). People's browsers skip it: asking the engine added ~0.3s to their first byte, and the app sets the title itself.
    - Also `/sitemap.xml` (`sitemap.ts`, every listed coin, cached an hour) and `public/robots.txt`.
  - **Markets** shows its 24h totals beside the live badge (desktop).
- **Engine:** `engine/Dockerfile` copies `api/trending.ts` and `api/coinmeta.ts`, and `railway.toml` watches them. **Add both to the service's own Watch Paths on Railway.**
  - Railway's service doesn't watch `api/_argusCore.ts` or `api/trending.ts` either: 47862dd, which changed only those, never deployed (the engine stayed on 019452d). The next commit touched `engine/README.md` to ship it. Copy `railway.toml`'s `watchPatterns` into the service's Watch Paths.
- **Not changed, for the owner (switching costs a screener user feels):**
  - **The 2% fee** is about twice what trading terminals charge (around 1%); Uniswap direct is only the pool's fee. Since 2026-10-15 the plan is 0.5% (D2): `setFeeBps(50)` on both Arc routers, by their owners ("Fees: 0.5% on spot").
  - **The name:** the domain is arcsense.site and the brand ARCDEX. arcdex.online now points at Netlify, so making it the primary domain (Netlify → Domain management) would match.
  - **Phone wallets:** no WalletConnect project id (cloud.reown.com), so phone wallets can't connect by QR code.
  - **Card deposits** need only the owner's Circle key on Railway since 2026-10-18 ("Card deposits served by the engine").
  - **Distribution:** listing in Arc's ecosystem directories, DefiLlama and on X/Telegram, where DexScreener's traffic comes from.
- **Arc's established coins from the engine's own trades (2026-10-06, `engine/src/market/established.ts`):**
  - **Why:** GeckoTerminal answered nearly every call from the engine's IP with 429, so the Arc list's builds were cut short and its top coins came and went. In one build 17 of 19 calls failed.
  - **What:** the engine already sees every Arc swap. `EstablishedBook` keeps the coins with no launch record that meet the established rule on its own numbers (liquidity, market cap, 24h trades).
    - It reads each one's `name()`/`symbol()` and the block its contract was created in (`creationBlock`, a binary search on `getCode`), once, three coins a round every 20s. The results are kept in the bot settings (`arc-established`).
    - `api/_argusCore.ts` `setArcExtra` / `withArcExtra` add the coins the stored list lacks to `/api/argus`, trending and coin titles, and fill a market cap GeckoTerminal left out. GeckoTerminal's row wins wherever it has one (it has the logo).
  - **The trade count matters:** some deep pools are wash-traded copies. One "TOLLY" (`0xf1ee…`) showed $9.5M of liquidity and $381K of volume from 5 trades a day; the real coin trades thousands of times. The engine's chain count agrees with GeckoTerminal's, and the 25-trades rule keeps such copies out.
  - **The spot pair list** now applies the same rule as Markets (launchpad or established, `$15K`, not rugged), leaves copycat tickers out as Swap does, and keeps established coins when the engine's activity list (launch records only) arrives. Before, its first paint showed the wash-traded copies and a stablecoin.
  - Tests: `engine/test/established.test.ts` (which coins are read, the rows, old coins, nothing read twice after a restart, the merge).
- **Community sentiment, as DexScreener shows it (2026-10-06, `engine/src/votes.ts`, `components/CoinVotes.tsx`):** 🚀 🔥 💩 🚩 on every coin page on every chain (not on $ARCDEX's, which carries no rating).
  - One vote per visitor per coin: pick another to switch, the same again to take it back. The visitor is the traffic counter's random browser id (`lib/traffic.ts` `visitorId`); this browser remembers its own picks (`arcdex:votes`).
  - **Engine:** `GET /v1/votes?chain=&address=`, `POST /v1/votes` (text/plain, the site's own origins only). One IP gets 30 votes an hour; counts are read at most every 15s per coin. Stored in `arcdex_coin_votes` (one row per chain, coin and voter).
  - It's a sentiment signal, not a vote anyone can rely on: a script can make new ids.
  - **Checked** in the local production build against a stand-in running the engine's `Votes`: vote, switch, take back, the bar, the pick lit up after a reload, and a 375px phone with no sideways scroll. A tab opened in the background reads the counts at once (the first draft waited for it to be visible).
  - Tests: `engine/test/votes.test.ts` (one vote each, switching and taking back, bad input, 30 an hour, the 15s cache, the route refusing other sites).
- **DexScreener features still missing here:**
  - multicharts;
  - liquidity providers and bubble maps;
  - paid boosts and ads (DexScreener's revenue);
  - a public API;
  - a native mobile app (ARCDEX installs as a web app).
- **Tests:**
  - `bun scripts/test-dex-parity.ts`: established coins, badges kept through the pool merge, trending rules and totals, each coin page's head (escaping included), sitemap paths and logo links.
  - `engine/test/market.test.ts`: the ARGUS case, across a restart and with slots saved the old way.

## Hyperliquid: futures on every market, and predictions (2026-10-11)

Owner: "READ THE FILES [the SOLSENSE Upgrade Build Pack] and improve everything; take a look at liquid.trade … WE WANT TO COMPETE WITH THEM". Liquid is a front end to Hyperliquid: perpetuals on crypto, stocks, commodities, indices and FX (Hyperliquid's builder dexes), and Hyperliquid's prediction markets (HIP-4). ARCDEX now offers both, from the browser, with nothing new on the engine: Hyperliquid's API allows any origin and rate-limits by the visitor's own IP. The audit, the Liquid comparison and the plan: `docs/UPGRADE-2026-10.md`.

- **Trading is off until the owner switches it on (`VITE_HL_TRADING=on`).** The build pack says "no live trading or mainnet execution by default until explicit enablement" and "do not deploy live trading … without my explicit approval".
  - Off, every market, price, book, chart, prediction and account shows. Nothing reaches Hyperliquid's `/exchange` (`hlExchange` refuses) and no money moves: no orders, closes, cancels, approvals, deposits or withdrawals.
  - "Trading opens soon" stands where the order buttons are. The money buttons are hidden.
- **Code (`src/arcdex/hl/`):**
  - `client.ts`: `/info` (retried on 429 and 5xx), `/exchange` (never retried), and one shared WebSocket routed by channel and coin, user, dex or interval.
  - `signing.ts`, `msgpack.ts`, `wire.ts`: written from the official Python SDK and checked against its own test vectors.
    - L1 actions: msgpack(action) ‖ nonce ‖ vault ‖ expiry, hashed into a phantom agent signed with the Exchange domain (chain 1337).
    - User-signed actions: the HyperliquidSignTransaction domain; the wallet's current chain as `signatureChainId`.
    - Order wires and rounding: prices to 5 significant figures and the decimals rule; sizes floored to the lot.
    - Asset ids: core perps by index; builder dexes 100000 + dex × 10000 + index; outcome sides 100000000 + 10 × outcome + side.
  - `markets.ts`: the core dex and the USDC-settled builder dexes `xyz` and `io` (301 markets on 2026-10-11: 178 crypto, 114 on xyz, 9 on io), their categories, and outcome markets with readable titles from their templates.
  - `access.ts`: who signs, what the account still needs (a deposit, unified mode, the builder fee, an agent), "Enable trading", and the location gate.
    - The trading wallet, or a Solana wallet's ARCDEX account, signs everything itself: no pop-ups.
    - An external wallet approves an agent key once. The key is made and kept in the browser; Hyperliquid lets it trade but never withdraw. Withdrawals are signed by the wallet itself.
  - `account.ts`: the account across every dex, spot USDC, outcome holdings, open orders and fills, kept up to date by the account's own streams.
  - `exec.ts`: every order carries a client id; when an answer is lost, each order is looked up by its id and reported as the venue has it, never re-sent and never assumed filled.
  - `live.ts`: the shared market list (30s, kept in the browser), mids for every dex, a coin's live numbers, its book, trades and candles, and what the account can trade.
  - `funding.ts`, `fundingQuote.ts`: Arc USDC ↔ the Hyperliquid account through Relay.
- **Futures (`/futures`, a market at `/futures/<coin>` such as `/futures/xyz:NVDA`; `pages/PerpsPage.tsx`):** Liquid's layout in ARCDEX's colours.
  - A strip of the busiest markets (one per ticker: four stocks trade on both xyz and io), and the pair bar: price, mark, oracle, 24h change and volume, open interest, funding with the countdown to the hour, max leverage.
  - The market picker: All, Favourites, Crypto, Stocks, Pre-IPO, Indices, Commodities and FX, with search and sorting by volume, 24h change, funding or open interest.
  - The chart (`PriceChart` with Hyperliquid's candles and candle stream; the last bar moves with every trade; large trades and your own fills pop), the order book (price grouping, coin or USD, a click fills the limit price) and trades.
  - The order panel: Cross or Isolated (isolated only where the market says so), leverage up to the market's maximum, starting at 3× unless a position is open there (`DEFAULT_LEVERAGE`). Market (IOC, 1/3/5% price cap) or Limit (post-only option), size in USD with a share-of-balance slider, reduce-only, TP/SL, the estimated liquidation price for isolated, the margin, and the fees (Hyperliquid's rate for the account plus ARCDEX's). $10 at the least.
  - Underneath: positions (P&L and ROE, liquidation price, funding, TP/SL editing, Close), open orders (Cancel, Cancel all), trade history and balances.
  - Phones: chart, book and trades, the account, and a Buy / Long · Sell / Short bar that opens the order panel in a sheet.
- **Predictions (`/predict`, `pages/PredictPage.tsx`):** 218 markets on 2026-10-11, in Crypto, Stocks, Indices, Commodities, FX, Sports, Economics, Companies and Culture.
  - Each card: the question, the odds bar, both sides' prices (named as the market names them: Yes/No, the teams, Over/Under), the countdown, and the underlying's price for price markets. A question with several outcomes lists its leaders.
  - A market's full view: every outcome, the underlying's chart, and how it settles (the market's own terms).
  - Trading: buy or sell either side, market or limit (in cents), whole contracts, $10 at the least, "Pays if right" shown. Settlement is Hyperliquid's own.
  - Your predictions: contracts, average price, value and P&L, Sell; and open orders with Cancel.
- **Top traders (Leaderboard → Futures, `/leaderboard/futures`; a trader at `/futures/trader/0x…`):** Liquid's leaderboard and trader profiles.
  - Hyperliquid publishes its whole leaderboard as one file: 47,349 traders and 39 MB on 2026-10-11, too big for a browser. The engine's `/api/hlleaders` (`api/hlleaders.ts`) reads it at most every 10 minutes while someone is looking, keeps the top 100 of each window (24H, 7D, 30D, all time) by P&L among accounts worth $10K or more, and serves ~51 KB (`arcdex_kv` `hl:leaders:v1` keeps the last good copy).
  - Ranked by P&L only, as Hyperliquid's own board is. Its return figure is measured against what an account started the window with, so accounts that grew from small deposits read millions of percent: the return is a column, shown capped at ">1,000%".
  - Display names are Hyperliquid's own, except anything that looks like an email address or a link, which shows as the address.
  - The first build downloads the whole file, longer than the engine lets a request wait (10 seconds). The first answer waits at most 8 seconds and then says "loading" (503, `Retry-After`), the page asks again every 10 seconds, and the engine warms the board when it starts.
  - A trader's page (`pages/HlTraderPage.tsx`, `hl/leaders.ts`): account value, unrealized P&L, P&L for each window and its chart (Hyperliquid's `portfolio`), open positions with a Trade button for each market, and the latest 60 trades. All public venue data; ARCDEX never copies a trade by itself.
  - Linked from the futures page ("Top futures traders").
  - Tests: `engine/test/hlleaders.test.ts` (what's kept, names, the first answer, a slow first build, a failed refresh keeping the last copy). Checked in the browser against the real leaderboard through a local copy of the route: the board, a trader's page and its trades, and a 375px phone.
  - Railway: the Dockerfile copies `api/hlleaders.ts` and `railway.toml` watches it; add it to the service's own Watch Paths.
- **Supported routes (`/routes`, `pages/RoutesPage.tsx`, the registry in `lib/routes.ts`):** the build pack's "transparent supported-route registry".
  - Every way to trade or move money on ARCDEX, in four groups (spot on Arc, cross-chain trades, bridge, futures and predictions): what goes in and out, the provider, ARCDEX's fee, the usual time, the limits, and whether it's live, switched off or testnet. Then what isn't supported (other tokens through the bridge, coins on the bridge networks, Starknet, Hyperliquid's spot tokens and vaults).
  - Each provider's health, checked from the visitor's own browser: Arc, the engine, Hyperliquid, Relay, Across, Circle CCTP, Robinhood Chain, Solana and BNB Chain, three calls each (never from the browser's cache), the middle time shown, with block heights where a chain answers.
  - Keep `lib/routes.ts` in step when a route changes. In More, the drawer and the sitemap.
  - Tests: `bun scripts/test-routes.ts` (every route complete, its providers checked on the page, its page one the app has, Hyperliquid's routes off while trading is).
- **Paper trading (2026-10-12; `hl/paper.ts`, `components/HlPaper.tsx`):** a Live | Paper switch above the futures order panel. The build pack's Strategy Lab phase starts with "alerts and paper trading".
  - **Who and what:** anyone, no wallet, on every Hyperliquid market, with virtual USDC: $10,000 to start, reset to $1K, $10K or $100K.
  - **Where it starts:** while live trading is off, the page opens on Paper, and "Trading opens soon" offers it too.
  - **Fills:** a market order fills against Hyperliquid's full-precision book (a fresh `l2Book`), level by level, within the 1/3/5% price cap.
    - A limit that would cross fills the same way, whole or not at all; post-only ones are refused.
    - The rest wait, holding back their margin and fee as Hyperliquid does, and fill at their own price once the price reaches it.
  - **Fees:** what a real order through ARCDEX pays. Hyperliquid's base 0.045% taker / 0.015% maker, plus ARCDEX's 0.05% builder fee (`paperFees`).
  - **Positions:**
    - Isolated margin: a loss stops at the margin.
    - Adding to a position uses its own leverage.
    - Liquidation at the maintenance margin: half the initial margin at the market's maximum leverage.
    - Take-profit and stop-loss close the whole position.
  - **Funding:** Hyperliquid's own hourly rate for each market (`fundingHistory`), paid from the position's margin: size × price × rate, so longs pay a positive rate. An hour waits until every market held has its rate, 15 minutes at most.
  - **The price path (`step`):** each pass moves a market's price from where it was to where it is, and fires what it crosses in the order the price reaches it. A buy at 97 fills before a stop at 95.
    - Something already crossed (a gap) fires at the price after the gap; a resting limit fills at its own price.
  - **Nothing is missed while away (`replay`):** the account remembers when it was last checked.
    - After a gap of 15s or more (a closed page, a throttled background tab), Hyperliquid's candles in between are replayed, with funding in time order. They're the finest that fit one request: 1m for up to 3.3 days.
    - Each candle runs open → the side against it → the other side → close.
    - An order or position only meets candles that opened after it.
    - One notice says what happened ("While you were away (18 min), from Hyperliquid’s candles: …").
  - **In this browser:** the account is kept in localStorage (`arcdex:hl-paper:v1`). One tab drives it at a time (a 4-second lease) and the others follow it.
  - **Notices:** a limit filled, a take-profit or stop-loss hit, a liquidation, an order cancelled.
  - **Labelled PAPER everywhere:** the switch, the order panel's banner, the account box and tabs, the phone's sheet and bar, and every notice.
    - The note under the panel says what's simulated, what isn't (your own orders' market impact, partial fills), and that nothing goes to Hyperliquid.
  - **Tests:** `bun scripts/test-paper.ts`: fills, closes and flips, held-back margin, liquidation, limits and gaps, TP/SL, the price path, funding, the candle replay. 22 of 22 planted bugs failed it.
  - **Checked in the browser** against live Hyperliquid data:
    - A $1,000 ETH long filled at the book's price: margin $333.28, liquidation 1,726.3.
    - A take-profit fired as the price crossed it.
    - A resting buy filled at its own price, at the maker fee.
    - With the stored account rewound 18 minutes, the reload replayed the real 1m candles and fired a stop at exactly its price, in the bar that dipped through it.
    - A 375px phone.
  - **Every new string is in all six dictionaries** (50).
- **Price alerts (2026-10-12; `hl/alerts.ts`, `components/HlAlerts.tsx`, `components/PriceAlertWatcher.tsx`):** the other half of the Strategy Lab's start.
  - **Setting one:** the 🔔 beside a market's price on `/futures` opens a dialog: a level (typed, or ±1/2/5/10% from now), the move it means, sound, and system notifications (asked for when ticked).
    - An alert fires once, when the price gets to its level from where it was: up to a level above, down to one below.
    - Up to 50 wait at a time; the newest 100 that fired are kept.
  - **The list:** an Alerts tab under the chart, in Live and Paper alike (no wallet needed): level, price now, when and where it was set, waiting or reached, Set again, Delete, Clear reached.
  - **Watched on every page:** the app loads the watcher (`PriceAlertWatcher`, its own small chunk) once an alert exists.
    - While alerts wait, it follows Hyperliquid's mids over its WebSocket and checks once a second.
    - One tab drives it (a 4-second lease); every open tab shows the notice.
    - Notices sit top right (top on phones), and a click opens the market. The driving tab also plays the sound and sends the system notification.
  - **Nothing is missed while away:** after a gap of 15s or more, the candles in between are read first. A level a candle reached fires with that candle's time ("While you were away, at 03:32 (from Hyperliquid’s candles)").
    - Only candles that opened after the alert was set count.
    - Live checks use the mid, while candles are made of trades, so a brief trade print past a level counts after a gap.
  - **Kept in this browser** (`arcdex:hl-alerts:v1`). Nothing is sent anywhere, so with every ARCDEX tab closed there's no notification until the next visit (that needs web push).
  - **Tests:** `bun scripts/test-alerts.ts`: direction, live firing, the candle replay, limits, the watch starting fresh. 13 of 13 planted bugs failed it.
  - **Checked in the browser** against live data:
    - An alert set from the dialog fired on the Markets page within seconds of BTC reaching it.
    - With an alert rewound 20 minutes, the reload fired it at the candle that reached its level.
    - Set again, the Alerts tab, and a 375px phone.
  - **Every new string is in all six dictionaries** (29).
- **Funding through Relay:** Arc USDC → the Hyperliquid perps balance (an exact approval to Relay's depository, then its deposit), and back to Arc (Relay's authorization, then a Hyperliquid `sendAsset` to Relay's depository there). No ARCDEX fee on either.
  - A quote is refused unless it's exactly what was asked: the same account on both sides, the currencies and amount, Relay's own contracts, an approval of exactly the amount, Relay's order paying only the account and refunding only to it, with no calls, and at least 97% of the money arriving.
  - Measured on 2026-10-11: $25 in, $24.97 out; $25 back, $24.97.
- **ARCDEX's fee is a Hyperliquid builder fee:** 0.05% on futures orders and 0.1% on prediction sells (Hyperliquid charges builder fees on outcome sells only), approved by the trader once, up to 0.1%.
  - Hyperliquid pays a builder only while it has 100+ USDC in its perps account. The fee wallet has none, so until the owner funds it orders go out without ARCDEX's fee and nobody is asked to approve one (checked live, `builderReady`).
- **Location gate (`hlEligibility`):** Hyperliquid's terms exclude US persons, Ontario and sanctioned territories (Cuba, Iran, North Korea, Syria, Russia, Belarus, Crimea, Donetsk, Luhansk). Opening positions and depositing are off there, and wherever the country can't be told; closing, cancelling and withdrawing never are. The edge's `/geo` now also returns the subdivision (`?geo=XX-YY` in local dev).
- **Elsewhere:**
  - The testnet futures moved to `/futures/testnet`, linked from the futures page.
  - Top bar: Futures and Predict. Phones: Futures in the tab bar, Predict in More. The drawer has both.
  - Portfolio: "On Hyperliquid" (`components/HlHoldings.tsx`): the account's value, counted in the total, its positions and its predictions.
  - Landing: the futures cards are Hyperliquid's (BTC, ETH, SOL, then the busiest xyz markets, each with its maximum leverage), and the nav, tiles, questions and footer name futures and predictions as they now are.
  - The sitemap lists `/futures`, `/predict` and the busiest markets' pages.
- **Tests:**
  - `bun scripts/test-hyperliquid.ts` (offline): msgpack, every SDK signing vector, wire numbers, rounding and asset ids; real Relay quotes passing and 21 tampered ones refused; 224 recorded outcome markets with readable titles; orders built from the panel's inputs; the builder-fee rules.
  - `VITE_HL_TRADING=on bun scripts/check-hyperliquid.ts` (live, nothing at stake): a throwaway key's order, cancel and builder approval are refused because the account doesn't exist, and the venue's error names the address it recovered, the key's. Also the WebSocket's message shapes.
- **Checked in the browser** (local dev, live Hyperliquid data):
  - BTC and xyz:NVDA: chart, book, trades, the picker and its categories, the strip.
  - Predict: the cards, and the trade dialog's numbers ($25 at 59¢ buys 42 contracts for $24.74 and pays $42).
  - Phones at 375px: no sideways scroll, and the order sheet.
  - The switched-off state.
- **Not checked:** a real order, deposit or withdrawal; they need funds and the switch.
- **Every new string is in all six dictionaries** (236).
- **Owner steps:**
  1. When ready, set `VITE_HL_TRADING=on` in Netlify (`arcsense-app` → environment variables) and redeploy. Try it with a small amount first.
  2. Send 100+ USDC to the fee wallet `0x2742…86Bb`'s Hyperliquid perps account and keep it in standard mode; from then on orders carry ARCDEX's fee.
  3. Take legal advice on offering leveraged perpetuals and prediction markets: the location gate is a minimum, not clearance.

## ARCSENSE: spot and futures first (2026-10-03)

Owner: "hide the autotrade marketplace and let the users see only COMING SOON; hide the launchpad; put futures and spot trading as our main features; rebrand the app to be the first on Arc".
- **Navigation:** the top bar is Spot (the terminal) · Futures (SOON) · Swap · Bridge · Portfolio, then Feed, Leaderboard, Clans, Rewards; phones have Spot · Futures · Swap · Portfolio · More. Autotrade is in the drawer and More, marked by its own page.
- **Futures (`pages/FuturesPage.tsx`, `/futures`):** live on Arc testnet since 2026-10-03; see "ARCSENSE futures on Arc testnet" below. Before that (same day), a preview screen priced from Binance's public data, replaced because Binance's data terms (CC BY-NC-SA) don't allow commercial use.
  - **List your coin:** a form (project, token address, website or X, contact, notes) sent from the signed-in wallet as a support ticket (`arcdex_support_tickets`, category `other`, message starting "Coin listing request").
- **Autotrade (`pages/AutotradeSoon.tsx`, `/autotrade`, `/bots`):** "coming soon" only. A signed-in owner with bots gets "Manage and withdraw" to `/autotrade/manage`: the Autotrade page in an owners-only mode (`SignalsPage` `manage`: My bots, no marketplace, scanner or signals), so money in bot wallets is never out of reach.
- **Launchpad hidden:** out of every menu and the landing page; `/launchpad` shows the spot terminal; Rewards' "Creator rewards" tab is hidden (creators' share is still paid on-chain on every trade).
- **$SENSE on the landing (owner, 2026-10-03):** the contract address `0x91402b32C4Ab7915132b8B24e0d084E0428667ED` (on-chain: ARCSENSE / SENSE, 1B supply, an Argus launch; pool `0x8793…e047`) in the hero with a Copy button (full address on wide screens, shortened under 560px) and "Buy $SENSE" to its coin page.
- **Positioning:** "Spot and futures exchange on Arc" (landing, page titles, link previews, the app manifest, the wallet-connect description). Until 2026-10-04 it said "the first spot and futures trading platform on Arc"; the owner dropped "first" ("just an exchange").

## $SENSE buyback and liquidity (2026-10-03)

Owner: of ARCSENSE's fees, 30% buy back $SENSE and burn it, 70% go to liquidity pools, and people can see it on the landing page. All platform fees count (my recommendation; fees from $SENSE trades alone are near zero). Fee collection is unchanged: every fee still goes to the fee wallet `0x2742…86Bb`.

- **The ledger (`engine/src/sense/program.ts`, `GET /v1/sense/program`, `SENSE_PROGRAM=off` stops it):** the fee wallet's activity on Arc, read every 30 s (9k-block slices, both USDC log sources, $SENSE), kept in the settings (`sense-program`).
  - **Fees:** USDC paid to the fee wallet by ARCSENSE's trading contracts, in someone else's transaction (`FEE_SOURCES`):
    - swap routers v1 and v2;
    - the curve router;
    - ArcLaunchpad;
    - Universal Router 2.1.2 and 2.1.1.

    `SENSE_FEE_SOURCES` adds more (the futures contract on mainnet). A person's transfer isn't a fee: on 2026-10-03, $11.95 arrived as a plain transfer from `0x90a9…7799`. Nor are fees on the fee wallet's own trades through the router (the router pays them back to itself).
  - **Buyback:** a transaction the fee wallet sent that brought $SENSE in; its value is what went out, other tokens at the engine's price.
  - **Burn:** $SENSE the fee wallet sent to `0x…dEaD`.
  - **Liquidity:** a transaction the fee wallet sent that added liquidity (v4 `ModifyLiquidity` or v3 `Mint`) and brought no token back, so a swap through a hook isn't counted; or USDC sent to a `SENSE_LIQUIDITY_TARGETS` address. Liquidity taken back out counts against it.
  - **Owed:** 30% and 70% of fees; pending = owed − done.
  - **Start:** 2026-10-04 00:00 UTC, the first block at or after it, found once the chain gets there. The fee wallet launched $SENSE on Argus with a $20 buy, then bought $3 and $1.34 more. Those are creator buys, not buybacks of fees, and the start leaves them out.
- **Checked against the real fee wallet (2026-10-03):**
  - Fees since 1 October: $0. The router "fees" in `arcdex_trades` over those days were the fee wallet's own trades.
  - The three creator buys were read as buys, and nothing was misread as liquidity.
  - Tests: `engine/test/senseProgram.test.ts`.
- **Site:**
  - **Landing (`landing/SenseProgram.tsx`):** "Where the fees go": 30% buyback & burn (bought back, burned, still to buy), 70% liquidity (added, still to add, fees collected), the latest actions with explorer links, and the full ledger.
  - **`/sense` (`pages/SensePage.tsx`, also `/burn`; "$SENSE" in the nav, "$SENSE burn" in the drawer and More):** the full ledger.
  - **Fee wallet connected:** steps to buy $SENSE (its coin page), burn everything the wallet holds (with a confirmation), and add liquidity.
  - The FAQ and the futures notes say the same 30/70.
- **Buybacks, burns and liquidity are done by the owner from the fee wallet.** The ledger counts them by itself and shows anything still owed.

## ARCSENSE futures on Arc testnet (2026-10-03)

Owner: "yes do it all" to the plan: a USDC pool as every trader's counterparty, BTC/ETH/SOL at up to 10×, Arc testnet first, an independent audit before mainnet. Audit scope, trust assumptions and open questions: **`contracts/AUDIT-SensePerps.md`**.

- **Oracle: RedStone's signed prices (`redstone-primary-prod`), checked on-chain by our own `SenseOracle`.**
  - Each price is signed by 5 nodes every 10 seconds; the contract takes 3 distinct authorised signers with one timestamp and their median.
  - Why not the others (checked 2026-10-03):
    - Chainlink Data Streams is on Arc mainnet, but needs paid credentials.
    - Arc's Chainlink push feeds move only on 0.5% or daily.
    - Pyth's Hermes now answers 401 without a key, and Pyth lists Arc testnet only.
  - RedStone's own on-chain connector is BUSL-1.1 (production use needs their licence), so ARCSENSE checks RedStone's public data-package format with its own code. Verified against real gateway packages: `testRealRedstonePackages`, and `engine/test/fixtures/redstone-snapshot.json`.
- **Contracts (`contracts/SensePerps.sol`, Foundry, 45 tests; 20 of 20 planted bugs caught):**
  - `SensePerps` (the pool as sLP shares, positions, requests, liquidations, TP/SL, fees).
  - `SenseOracle` (signers behind a 2-day timelock).
  - `SenseTestUSDC` (testnet only: 1,000 a day from `faucet()`).
  - Markets 0–2: BTC, ETH, SOL at 10×. Fees: 0.08% to open and to close, liquidation below 1% of size, 0.0025% an hour to borrow, 250,000 open interest per side.
  - Trading fees go 100% to the fee wallet `0x2742…86Bb` (`platformFeeShareBps`; the owner can give the pool a share). LPs earn borrow fees and traders' losses.
  - The owner is the deploy wallet `0x414B…c3dA`.
  - Every order is two steps: the request goes on-chain, then the keeper fills it with the first price signed after it, usually 15–30 s later.
  - After `forge build`, regenerate the ABI and bytecode the engine and site use: `node scripts/gen-perps-build.mjs` (`--check` to verify) writes `engine/src/perps/abi.ts` and `build.ts`.
- **The engine (`engine/src/perps`, `PERPS=off` stops it):**
  - **Prices (`redstone.ts`):** RedStone's gateway polled every 4 s; every signature checked as the contract checks it.
  - **Chart (`candles.ts`, `store.ts`):** candles from those prices, kept in Postgres (`arcsense_perps_candles`: 1m for 30 days, 1h for good). RedStone keeps no history, so the chart starts when the engine first recorded a pair.
  - **Keeper (`keeper.ts`):**
    - Executes each request with the first fresh package signed after it.
    - Liquidates with the contract's own math (`positionAt` in `shared.ts`, which the site uses too).
    - Executes take-profits and stop-losses.
    - Backs off 20 s after a failure.
    - **Gas headroom (2026-10-17, `keeperGas`):** each transaction is sent with 30% + 20,000 gas over the estimate. Only the gas used is paid.
      - Before, it went out with exactly the estimate. A close or liquidation estimated in the second its market's borrow fee was last brought up to date (`_accrue` writes nothing) ran out of gas when mined a second later (two more storage writes, 8,309 gas).
      - On Arc testnet that cost a failed transaction and a 20 s backoff.
  - **Trades (`events.ts`):** the contract's events.
  - **Routes:** `GET /v1/perps/status|prices|candles|state|trades`.
- **Deployment, by the engine itself (`deploy.ts`):**
  - **The keeper wallet:** made on the engine, its key encrypted under `BOT_WALLET_SECRET` (setting `perps-keeper`).
  - **Gas:** once that wallet holds 0.3+ testnet USDC (from Circle's faucet), the engine deploys:
    - tUSDC;
    - the oracle with RedStone's 5 signers;
    - the futures contract (owner `0x414B…c3dA`, fee wallet `0x2742…86Bb`, keeper itself);
    - and it deposits 1,000,000 tUSDC as the pool's first liquidity.
  - **Records:** each step is saved (setting `perps-testnet`). `/v1/perps/status` shows the addresses, or what's missing (`waiting`).
  - **Testnet only:** it refuses any other chain.
  - **Overrides:**
    - `PERPS_AUTODEPLOY=off`;
    - `PERPS_ADDRESS` (+ `PERPS_ORACLE`, `PERPS_USDC`, `PERPS_BLOCK`) to use contracts deployed elsewhere;
    - `PERPS_OWNER`;
    - `PERPS_RPC`.
- **The site (`pages/FuturesPage.tsx`, `lib/perps.ts`):**
  - **Prices and chart:** the oracle's prices and the chart for all 8 pairs, with BTC/ETH/SOL tradable.
    - **Same chart as spot (owner's request, 2026-10-03):** `PriceChart` with a candle source (`ChartSource`: the engine's oracle candles, reloaded every 10 s; timeframes 1m–1D; no volume, so no volume bars or VWAP). Each new signed price is a live tick, so the line's end glides and pulses as on coin pages. Line/Candles, the legend, indicators, %/log/auto, screenshot and fullscreen all work as on spot.
  - **Orders:** market and limit orders, 1–10×, optional TP/SL, max price move 0.5/1/2%.
  - **Tabs:** positions (live P&L, liquidation price, TP/SL editing, close), orders (cancel), history, the liquidity pool (deposit, withdraw; 15-minute cooldown).
  - **Live feed:** the latest trades by everyone.
  - **Wallets:** the trading wallet signs on testnet with no pop-ups. A connected wallet is switched to Arc testnet (`arcTestnet` in `wagmi.ts`).
  - **Order button:** walks the trader through what's missing: connect, gas from Circle's faucet, then "Get 1,000 test USDC".
  - **Approvals are exact:** an open approves its margin and two keeper fees (its own and its close's).
- **Owner step:** send testnet USDC from faucet.circle.com (Arc Testnet) to the keeper address in `GET /v1/perps/status`. Everything else is automatic. Top it up when `waiting` says it's low.
- **Checked:**
  - `forge test --match-contract SensePerpsTest`.
  - `bun test engine/test/perps.test.ts`.
  - `bun test engine/test/perpsE2e.test.ts` (anvil; skipped in CI, which has no anvil).
    - **Flaky until 2026-10-17** (6/6, 2/6 and 5/6 on a Windows machine), for three reasons:
      - **Requests in the second of the last price.** Block times are whole seconds, and the contract takes a price signed at or after the request's second. A request made in the same second as the test's last price was rightly filled at that price, not at the move published next (a close paid 98.38 USDC where ~148 was expected). Each request now waits until anvil's pending block is stamped after the last price (`pastLastPrice`).
      - **The keeper's gas** (above). A test now pins anvil's clock so the estimate falls in the accrual second and the liquidation lands in the next one. With the headroom removed it fails every run.
      - **A cached block number.** viem caches `getBlockNumber` for half a second on Arc's chain, so the events test's two quick `poll()`s could stop a block short of the last trade. It now polls until that block is read. In the engine this only delays an event by one poll: the cursor never skips a block.
    - Then 15 runs in a row passed.
  - In a browser, against a local chain standing in for Arc testnet, with the real keeper and real RedStone prices (`engine/scripts/perps-standin.ts` explains the setup): the engine deployed and seeded by itself; then faucet, a market long filled in ~15 s, a take-profit, a short closed by hand, a pool deposit, and a limit order cancelled. Also a 375px phone with no sideways scroll.
- **Before mainnet:** the audit (`contracts/AUDIT-SensePerps.md`), RedStone's terms for production use, and real USDC (deploy without `SenseTestUSDC`).

## The Terminal: most active first, live holders (2026-10-03)

Owner: "the coins on the spot market seem not active, holder numbers aren't correct, the terminal doesn't blink; rank tokens to the top by their activity".
- **Why it looked dead:** the Terminal sorted by 24h volume, so yesterday's pump-and-dumps (down ~50%, $2.5K caps) held the top rows while the coins trading now sat below the fold. Trades were arriving (the badge counted 200+ a minute) and flashing rows, but rarely the visible ones.
- **Most active first:** `GET /v1/tokens/active?limit=` (`MarketEngine.active`, `TokenState.activity` over the one-minute ring) ranks coins with a trade in the last hour by 2 × trades in 15 minutes + trades in the hour + one point per $100 of the hour's volume (`ActiveToken`). The Terminal polls it every 15s, its default sort is "Sort: most active", each live trade adds 2 until the next poll, and the order is re-taken every 5 seconds (not on every flash, which made rows unreadable). Coins trading now that the list lacks are added from their launch. Rows and phone cards show 🔥 with the count when a coin has 5+ trades in 15 minutes.
- **Holders:** the browser reads the holder index from Supabase (`arcdex_holder_scans`, `arcdex_holder_balances`), but the engine had been writing it to its own Postgres since the site's functions moved there: counts froze on 2026-10-02 and newer coins showed "—". With `SUPABASE_SECRET_KEY` set, the engine writes the index to Supabase again (`siteApi.ts`: `supabaseHolders` when `adminReady`), and every minute brings the 30 most active coins' counts up to date (`hotTokens`), so they're right in the Terminal before anyone opens a coin.
- Tests: `engine/test/activeTokens.test.ts`.

## ARCSENSE on Netlify (2026-10-03)

The owner's new site, www.arcsense.site, is hosted on Netlify and serves only the app's files (`netlify.toml`): no function runs there.
- **Data and writes come from the engine:** besides the read functions above, `/api/session`, `/api/social`, `/api/upload` and `/api/index-trades` run on the engine too (`siteApi.ts` `WRITES`: the request passes through with its headers and body, never cached). They need on Railway what they needed on Vercel: `ARCDEX_SESSION_SECRET` (sign-in), and Supabase's secret key for social writes and uploads. Without them they answer 503 and the site shows its empty states. Card deposits (`/api/onramp`) run there too since 2026-10-18 ("Card deposits served by the engine").
- **The engine allows ARCSENSE's domains in code** (`ARCSENSE_ORIGINS` in `engine/src/config.ts`: arcsense.site, www.arcsense.site, arcsense-app.netlify.app), whatever `WS_ALLOWED_ORIGINS` lists on Railway.
- **Build settings** live in `netlify.toml` (Bun, `dist`, the public `VITE_*` values). `VITE_WC_PROJECT_ID` (WalletConnect) is still missing, from cloud.reown.com; without it, phone wallets by QR code aren't offered. `/api/*` is a plain 404 on Netlify, so the site's fallback fails fast.
- **arcdex.online → www.arcsense.site (owner, 2026-10-04; until then "no redirect"):** `netlify.toml` sends `arcdex.online/*` and `www.arcdex.online/*` (http and https) to the same path on arcsense.site with a 301 (the primary domain: www.arcsense.site itself redirects there, so this saves a hop).
  - **Why Netlify:** arcdex.online's DNS is at Namecheap and points at Vercel, which answers `402 DEPLOYMENT_DISABLED` (the account is blocked), so a redirect can't be deployed there. Vercel also sent HSTS for two years, so browsers that visited will only use HTTPS: the redirect needs a real certificate.
  - **Owner steps:**
    1. In Netlify, `arcsense-app` → Domain management → add `arcdex.online` and `www.arcdex.online` as domain aliases.
    2. At Namecheap (arcdex.online → Advanced DNS), replace Vercel's records:
       - `A` `@` → `75.2.60.5`;
       - `CNAME` `www` → `arcsense-app.netlify.app`.
    3. Netlify then issues the certificate by itself, and the rules take effect.
  - **Done by the owner on 2026-10-04:** both names resolve to Netlify (checked through Google's and Namecheap's DNS). Until Netlify issued the arcdex.online certificate, https answered with Netlify's generic `*.netlify.app` certificate, and http went to https on the same host first.

## Security baseline and the trade switch (2026-10-15)

The build pack's Phase 0 (`docs/REPO_MAP.md`: the repo map, gaps against the pack, security findings and the owner's
decisions D1–D5), then the security baseline it called for first.

- **Security headers (`netlify.toml` `[[headers]]`):** a Content-Security-Policy whose `script-src` allows the site's
  own files and two hashed inline pieces of `index.html` (the theme script; the fonts' `onload`, via `'unsafe-hashes'`),
  no framing, HSTS, nosniff, Referrer-Policy, Permissions-Policy. `connect-src` still allows any https/wss host (the
  app's many RPCs, and the ones a visitor picks in RPC settings).
  - Checked in Chromium on 17 pages with no violations; an injected inline script, a foreign script and an inline handler
    are refused.
  - `bun scripts/check-csp.ts` fails when an inline script or handler in the HTML no longer matches its hash: update the
    hash in `netlify.toml` whenever `index.html`'s inline code changes.
- **CI (`.github/workflows/ci.yml`):** on every pull request and push to main, the site typecheck and build, the header
  check, the engine typecheck and tests, and gitleaks over the files and the new commits (`.gitleaks.toml` allows only
  addresses, event topics, Anvil's published test keys and the Supabase anon key). `bun run check` runs the same locally
  (`scripts/check.sh`; it pointed to a missing file before). `scripts/compass-deploy.ts` is left out of the typecheck: it
  imports Arc Studio's `@circlefin/compass-chains`, which isn't on npm.
- **The trade switch (the pack's kill switch):** trading off everywhere or on one venue (`arc`, `robinhood`, `solana`,
  `bnb`, `starknet`, `hyperliquid`, `ethereum`, `arbitrum`).
  - **Engine (`engine/src/site/tradeSwitch.ts`):** `GET /v1/trading/status` (public, `no-store`) and `POST
    /v1/trading/control` `{scope, on, reason, at, signature}`. The signature is an admin wallet's
    (`ADMIN_EVM_ADDRESSES`, else `BOT_OWNER_ADDRESS`; `ControlVerifier.verifyAnyOf`) over `tradeSwitchMessage`
    (`api/_marketProtocol.ts`: names the site, the change, the reason and the time), valid 5 minutes and once. A reason
    is required. The change applies at once, then is saved (`arcdex_bot_settings`, key `trade-switch`) and written to
    `arcdex_admin_audit`; if the database is down it still applies and the answer says it wasn't saved.
    `GLOBAL_KILL_SWITCH=true` / `KILL_SWITCH_VENUES` keep trading off whatever a wallet signs.
  - **Audit (`arcdex_admin_audit`):** append-only. Triggers refuse every update, delete and truncate, whoever runs
    them (checked on Postgres 16). Only accepted changes are recorded; refusals are logged and counted
    (`trade_switch_refused`).
  - **Site (`src/arcdex/lib/tradeSwitch.ts`):** `assertTradingOn(venue)` runs before anything is signed in every trade
    path:
    - the Arc swap widget (router, Universal Router and curve routes) and the launchpad's widget, quick buy and launch
      (checked before the $3 fee);
    - Relay (Solana, BNB Chain; not gas top-ups), Across (Robinhood Chain; not gas top-ups) and four.meme;
    - Hyperliquid (new positions only: reduce-only orders that close one always go through) and AVNU (Starknet).
  - **What isn't a trade:** withdrawals, transfers, the bridge and closing positions keep working.
  - **Reading the status:** read again when over 30s old; an open page polls every 30s. When the engine can't be
    reached, the last state read decides; with nothing read, trades go ahead, so trading doesn't depend on the engine.
  - **Banner (`components/TradePausedBar.tsx`):** on every page while anything is off, with where and why.
  - **`/admin` (`pages/AdminPage.tsx`, not linked):** each venue's state, turn off or on with a reason, signed by the
    trading wallet or a connected wallet, and the recent changes.
  - Every new string is in all six dictionaries.
- **Checked:**
  - In Chromium, against a stand-in engine running the real switch: no banner while on; Solana off showed its banner
    and `/admin` tile; "everything off" reached an already-open page in 28s; both back on cleared it; `/admin` at 390px
    with no sideways scroll; no CSP violations.
  - Tests: `engine/test/tradeSwitch.test.ts` (14: the request, the message, admins from env, per-venue and global off,
    a stranger's, replayed, old and altered signatures refused, a restart, the env switches, a failing database, the
    HTTP routes; the audit triggers and persistence with `PG_TEST_URL`) and `bun scripts/test-trade-switch.ts`. With the
    site gate ignoring "everything off", 6 checks fail.
- **Owner setup (Railway, arcdex-engine):** optionally `ADMIN_EVM_ADDRESSES` (comma-separated). Until it's set, the
  owner wallet (`BOT_OWNER_ADDRESS`) is the admin.

## Fees: 0.5% on spot, the fee wallet from env (2026-10-15)

The owner's decisions D2 ("0.5% everywhere" on spot) and D4 (keep `0x2742…86Bb` for now, but the fee recipient and the
admins in environment variables, so a move to a multisig is a setting) in `docs/REPO_MAP.md`.

- **Off Arc, in the site's code (live on the next deploy):** Relay's app fee (Solana, BNB Chain, and the Solana-wallet
  account) and Across's (Robinhood Chain) are `SPOT_FEE_BPS` = 50 in `lib/platform.ts`. Before, those widgets copied the
  Arc swap router's `feeBps` (2%, `?? 200` while unread). Deposits and withdrawals through Relay stay 0.5% (the bridge's).
- **On Arc, on-chain (needs the owners):** ArcDexSwapRouter and ArcDexCurveRouter were deployed at 2% (their constructor
  sets it) and only their owner can lower it: `setFeeBps(50)`. The swap widget, the Universal Router routes (they read
  the swap router's fee) and the curve routes follow the chain, so nothing else changes.
  - **`/admin` → Fees (`lib/routerFees.ts`):** each router's fee, referral share, owner and fee wallet, read from the
    chain; "Set to 0.5%" for the router's owner, signed by the trading wallet or a connected wallet. The change is
    refused before signing for a wallet that isn't the owner (it says whose it is) or a fee over the router's 2% cap, and
    is simulated as that wallet first. The swap router's owner is the deploy wallet `0x414B…C3dA`; the curve router's
    is the wallet that deployed it from `/deploy/curve-router`.
  - From a terminal instead: `cast send <router> "setFeeBps(uint256)" 50 --rpc-url https://rpc.mainnet.arc.io --interactive`
    (it asks for the key; never put it in the command).
  - `/routes` shows the Arc rows' fee as read from the routers, so it says 2% until the owners sign.
- **Starknet:** 0.5% by default once `VITE_STARKNET_FEE_RECIPIENT` (a Starknet address) is set; `VITE_STARKNET_FEE_BPS`
  still overrides it. Without a recipient there's no fee (ARCDEX's fee wallet is an EVM address).
- **Not changed:** ArcLaunchpad's 1% and 40% of creator tax are fixed in its contract; the $3 launch fee; the bridge's
  0.5% ($0.05–$50); Hyperliquid's builder fee (perps, not spot); four.meme curve trades (no ARCDEX fee); a new curve
  router deployed from `/deploy/curve-router` still starts at 2% (the contract's constructor) and is then set from `/admin`.
- **The fee wallet (D4):**
  - **Site:** `VITE_FEE_RECIPIENT_EVM` on Netlify (`FEE_WALLET` in `lib/platform.ts`): Relay and Across app fees, the
    bridge fee, the $3 launch fee, Hyperliquid's builder address, a new curve router's fee wallet, and the fee-wallet
    views. The Across edge function reads the same variable, so the proxy accepts the new recipient.
  - **Engine:** `FEE_RECIPIENT_EVM` on Railway (`engine/src/feeWallet.ts`): the live bots' 15% profit fee and the
    $ARCDEX program's fee wallet, and a new futures deployment's.
  - Unset or not an address, both keep `0x2742…86Bb`, so a typo never sends fees elsewhere (the engine logs a warning).
  - **Set both to the same wallet.** The Arc routers' own fee wallet is on-chain: their owner changes it with
    `setFeeWallet` (`/admin` flags a router whose fee wallet isn't the site's).
  - **Before moving it to a multisig:** Relay pays app fees out on a claim signed by the recipient, and Hyperliquid
    needs the builder address to sign and hold $100 in its perps account; check both work from the new wallet. A new
    builder address also means traders approve it again.
  - Admins were already in env: `ADMIN_EVM_ADDRESSES` (the trade switch, above).
- **Checked:**
  - In Chromium with Arc's RPC answered in the page (Multicall3 included): `/admin` → Fees at 1280px and 390px, with
    both routers at 2%, "Set to 0.5%" disabled for a wallet that isn't the owner (the tooltip names it), every venue's
    fee, the fee wallet, no sideways scroll and no page errors. `/routes`: the Arc rows at the routers' 2%, Relay and
    Across at 0.5%.
  - Tests: `bun scripts/test-fees.ts` (in CI: the level, `/routes`, the fee wallet from env, the owner control's
    refusals), `bun scripts/test-robinhood.ts` (the Across proxy follows the fee wallet), `engine/test/feeWallet.test.ts`.
- **Roadmap:** Phase 1's "Swap fee cut from 2% to 1%" now reads 0.5%, in every language.

## Phase 1: your wallets on every chain, and safer withdrawals (2026-10-15)

The build pack's Phase 1 (`06_BUILD_PLAN_AND_ACCEPTANCE.md`), the parts that don't wait on Privy. Status against its
acceptance list: `docs/REPO_MAP.md` §8.

- **Feature flags (`lib/flags.ts`):** `flag(name)` reads `VITE_FLAG_<NAME>` (`on` / `off`), else the default: `withdrawLimits` on, `walletsCard` on, `privy` off. A flag change takes effect on the next build.
- **Your wallets (Portfolio, `components/WalletsCard.tsx`):**
  - The EVM address with Copy, marked as the same address on Arc, Ethereum, Arbitrum, BNB Chain and Robinhood Chain.
  - The Solana address (the trading wallet's, or the connected Solana wallet's).
  - A tile per chain with what's held there:
    - Arc's cash shows at once, and its coins join once priced;
    - Ethereum and Arbitrum (D3) are read here (`lib/chainBalances.ts`): ETH and USDC by plain JSON-RPC from public nodes, the next node on failure, 6 seconds each. ETH is priced from Robinhood Chain's WETH/USDG pool.
    - BNB Chain, Robinhood Chain, Solana and Hyperliquid come from Portfolio's own sections.
  - Ethereum and Arbitrum count in Portfolio's total.
  - Amounts stay in base units (bigint) until shown. Arc's native balance (18 decimals) and its USDC ERC-20 (6) are the same money (`arcUsdcSame`).
  - The wallet's security notices.
- **Withdrawals (`lib/withdrawPolicy.ts`, `components/WithdrawGuard.tsx`, `components/CashModals.tsx`):**
  - **Checks as you type:** an address that isn't 0x + 40 hex, the zero address, the wallet itself, or a token's contract (USDC's, or the coin being sent) is refused. A contract address gets a warning. The amount must be above zero and no more than the wallet holds.
  - **A review step:** what leaves, its worth, the full address, the network, and whether the address funded the wallet, was paid before, or is new. Then the passcode and Confirm.
  - **Limits, wherever the passcode is asked** (the trading wallet sending anywhere but a wallet that funded it):
    - a new address takes at most $250 (all new addresses together) until 24 hours after it's saved or first paid. "Save this address" starts its 24 hours.
    - at most $2,500 a day leaves for such addresses.
    - The numbers are `WITHDRAW_POLICY`.
  - **Where the limits apply:** withdraw, sending a coin, Send cash, the bridge's Send from Arc, Solana and cross-chain sales paid elsewhere, and funding a live bot. A refusal says when the money can go, or how (in parts; back to the funding wallet, which has no limit).
  - **The record:** kept in this browser, signed by the trading wallet's key (an edited one is dropped), and merged with the wallet's USDC sends read from Arc's logs. Clearing the browser doesn't reset the limits for what Arc's recent logs still hold.
  - **Notices:** each send and each saved address writes a notice (and a system notification when allowed): "If this wasn't you, move your funds back to the wallet that funded it."
  - **What they can't do:** the limits are client-side. They slow down someone with an unlocked browser; they can't stop the key's owner, who can export the key. Enforcing them against the owner needs Privy's policies or a contract wallet.
  - `VITE_FLAG_WITHDRAW_LIMITS=off` turns the limits off; the checks and the review step stay.
- **Privy sign-in and its hosted export behind step-up (D1):** done on 2026-10-16, see "Privy: sign in with email or a social account" below.
- **Tests:**
  - `bun scripts/test-withdraw-policy.ts`: new addresses, the daily limit, sends read from logs in both decimals and counted once, the signed record, address checks, flags.
  - `bun scripts/test-chain-balances.ts`: the requests, the next node, base units, dollars, Arc's two decimals.
  - Both are in CI.
- **Checked in Chromium** (local dev, every chain's RPC stubbed in the page; Arc is out of the sandbox's reach), at 1280px and 390px:
  - the card's addresses and tiles;
  - each address check;
  - $300 to a new address refused before signing, with Confirm off;
  - Save address, then $200 allowed with the passcode;
  - the notice on the card;
  - no sideways scroll and no page errors.
- Every new string is in all six dictionaries (50).

## Phase 2: Solana through Jupiter, shared guardrails, the fee ledger (2026-10-15)

The build pack's Phase 2 (`06_BUILD_PLAN_AND_ACCEPTANCE.md`), the parts that can be built and checked from the
sandbox. Status against its acceptance list: `docs/REPO_MAP.md` §9.

- **Solana swaps through Jupiter (`lib/jupiter.ts`, `netlify/edge-functions/jupiter.ts`):** SOL or Solana USDC for a
  coin, or back, through Jupiter's Swap API V2 (`/order`, then `/execute`), with ARCDEX's 0.5% as Jupiter's referral
  fee, paid in the swap itself. Checked against Jupiter's OpenAPI spec and referral docs in `jup-ag/docs` (Jupiter's
  own sites are out of the sandbox's reach).
  - **The proxy** (`/jup/swap/v2/*`) holds `JUPITER_API_KEY` (a Netlify secret, never in the page). It passes only
    the site's own pages' requests:
    - orders with whitelisted parameters, ARCDEX's referral account (`VITE_JUP_REFERRAL_ACCOUNT`) at 50–255 bps, and no
      receiver or payer;
    - executions that are exactly a signed transaction and its request id.
  - **Before signing (`checkJupOrder`, `txProblem`, `simProblem`):**
    - the order: the mints and amount asked for, the taker, a minimum within the slippage ceiling, no one else's
      referral account, and the fee as shown;
    - the transaction: the taker signs; the fee payer is the taker, or the payer Jupiter named; ARCDEX's referral
      token account is in it when its fee applies; no approval or authority change on the taker's tokens;
    - a simulation on Solana: the input goes down by at most the amount, the output up by at least the minimum, and
      the trader spends at most 0.01 SOL more.
  - **Sending:** `/execute` is retried with the same signed transaction (up to 4 tries on 429, 5xx or a lost
    connection), never signed again. Jupiter runs the same request once.
  - **The fee:** Jupiter keeps 20% of a referral fee. A mint whose referral token account doesn't exist yet falls back
    to Jupiter's own fee, and the form says "None on this trade".
  - **Relay instead** when the site has no key, Jupiter is throttled or down, the proxy answers with something that
    isn't JSON (local dev), or `VITE_FLAG_JUPITER=off`. After such an answer Relay quotes for 5 minutes. USDC on Arc
    in or out still goes through Relay.
- **`lib/execution.ts`:** the `ExecutionProvider` interface (quote → checks → simulate → sign → submit), with the
  providers and their fees listed. Solana swaps pick their provider there.
- **Guardrails (`lib/guardrails.ts`):** the price-impact limits, a 15% slippage ceiling, the minimum received, a
  $25,000 size cap and the drift check before signing, in one place. Applied to Jupiter, Relay, Across, and Arc's swap,
  curve and quick-buy paths.
- **The fee ledger (`engine/src/fees`):** every fee the engine reads on-chain, in `arcdex_fee_ledger`. Amounts are
  exact decimal strings in the token's units.
  - **Append-only:** triggers refuse updates, deletes and truncates; a row seen again (same id) is ignored.
  - **Arc:** USDC that ARCDEX's contracts paid the fee wallet in someone else's transaction (the swap and curve
    routers, the Universal Router, the launchpad, Across's handler), from the $ARCDEX program's scan (`onFeeLogs`).
    One row per transaction and paying contract. A transfer logged twice (USDC's 6 decimals and the native logger's
    18) counts once, and the fee wallet's own trades are left out.
  - **Relay:** what Relay's balance for the fee wallet grew by is `accrued`, what it fell by `claimed`; the balance
    first seen is `opening`.
  - **Jupiter (`fees/jupiterWatch.ts`):** the referral account's token accounts, every 10 minutes: each transaction
    into one is `received`, each out `claimed`.
  - **Reconciliation, nightly after 00:30 UTC (`fees/service.ts`):**
    - Arc: the blocks since the last run, scanned again on their own (the archive-aware log scan), against the
      ledger's rows, to the unit;
    - Relay and Jupiter: each balance against opening + received − claimed.
    - Each result is kept in `arcdex_fee_reconciliations` (append-only). A mismatch is logged, counted
      (`fee_reconcile_mismatch`) and posted to `ALERT_WEBHOOK_URL` when set.
  - **Read it:** `GET /v1/fees/summary` and `/v1/fees/ledger?limit=&source=` (public: every row is on-chain data), and
    `/admin` → Fee ledger.
- **`/admin` → Fees** lists Solana swaps through Jupiter, on once `VITE_JUP_REFERRAL_ACCOUNT` is set.
- **`/routes`:** a "Solana swaps" route (Jupiter, Relay while Jupiter isn't on), and Jupiter's health through the
  proxy.
- **Not built:**
  - Ethereum and Arbitrum spot (D3): Relay's contracts on those chains couldn't be checked from the sandbox.
  - Jito: Jupiter's `/execute` sends the transaction itself.
  - A real funded trade through Jupiter (the owner's first, once the key is set).
- **Tests:**
  - `bun scripts/test-jupiter.ts` (in CI): orders and transactions, real mainnet referral token accounts, tampered
    orders and transactions refused, simulation, `/execute` retries, the proxy and the provider choice.
  - `engine/test/feeLedger.test.ts`: exact amounts, each transfer once, Relay and Jupiter rows, reconciliation (equal,
    short, extra, held balances), the nightly run, alerts; the Postgres table's triggers with `PG_TEST_URL`.
  - `engine/test/coinProgram.test.ts`: the program's scan feeding the ledger.
- **Checked in Chromium** (local dev, the engine, GeckoTerminal and Jupiter stubbed in the page), at 1280px and 390px:
  - `/admin` → Fee ledger: totals by source, a mismatch named, the latest rows.
  - A Solana coin page quoting 0.05 SOL through Jupiter: route "Jupiter · iris", platform fee 0.5% in SOL, ARCDEX's
    referral account at 50 bps in the request.
  - No sideways scroll and no page errors.
- Every new string is in all six dictionaries (69, and one reworded).
- **Owner steps:**
  1. Netlify (`arcsense-app`): `JUPITER_API_KEY` (from developers.jup.ag, marked secret) and
     `VITE_JUP_REFERRAL_ACCOUNT` (ARCDEX's referral account from referral.jup.ag, with token accounts for SOL and USDC
     at least). Redeploy.
  2. Railway (arcdex-engine): `JUP_REFERRAL_ACCOUNT` (the same account), and optionally `ALERT_WEBHOOK_URL`.
  3. Jupiter's referral fees build up in those token accounts; claim them from referral.jup.ag.

## Phase 4: the admin panel and the fee sweeper (2026-10-16)

The build pack's Phase 4 (`06_BUILD_PLAN_AND_ACCEPTANCE.md`). Status against its acceptance list: `docs/REPO_MAP.md`
§10. `/admin` stays unlinked.

- **Sign-in (`engine/src/admin/auth.ts`, `src/arcdex/lib/adminSession.ts`):** an admin wallet signs an EIP-4361 message
  that the engine builds: this site, the wallet, a single-use nonce, an expiry 5 minutes out.
  - **Replay:** a nonce is spent on its first use, whether the signature checks out or not.
  - **Allowlist:** `ADMIN_EVM_ADDRESSES`, else `BOT_OWNER_ADDRESS`.
  - **Domain:** both requests must come from the same allowed site (its Origin), and the page refuses to sign a
    message that names another site or wallet.
  - **Limits:** 10 nonces a minute per IP.
  - **Sessions:** last `ADMIN_SESSION_TTL_MINUTES` (30). They're kept in this tab only (sessionStorage) and sent as
    `Authorization: Bearer`, so no cookie and no CSRF. The engine keeps them in memory as hashes, so a restart signs
    every admin out. "Sign out every admin" ends them all.
  - **Recorded:** sign-ins and sign-outs go in the audit log with IP and device, and a sign-in is posted to
    `ALERT_WEBHOOK_URL`.
  - Contract wallets can sign in too (ERC-1271/6492, checked on Arc).
- **The routes (`engine/src/admin/api.ts`):**
  - `POST /v1/admin/auth/nonce|verify|logout|logout-all`.
  - `GET /v1/admin/me|live|fees|trades|audit`.
  - `POST /v1/admin/sweep` (`/v1/admin/fees/claim` is a real run).
  - `POST /v1/admin/flags`, and `GET /v1/flags` (public).
  - Everything under `/v1/admin` needs the session, except signing in. Reads change nothing.
  - A change (a real sweep, a flag) also needs the admin's signature of exactly that change: the second confirmation
    04 asks for. The kill switch (`/v1/trading/control`) needs no session, so it works in an emergency.
- **Live sessions:** online now (pages that beat in the last 75s), visitors today and in all, and open WebSocket
  connections. Also where people are on the site, admins signed in (IP, device), bots running and live, and the switch.
  - Each heartbeat now carries the section of the site (`sectionOf` in `lib/traffic.ts`: Trenches, coin pages,
    Futures…); nothing else about the visitor.
- **The fee sweeper (`engine/src/admin/sweeper.ts`):** fees are paid to the fee wallet inside each trade. The sweeper
  lists what still sits elsewhere:
  - fees live bots owe, when their transfer didn't go through: the engine sends them;
  - Relay's balance for the fee wallet, and Jupiter's referral token accounts: the owner claims those with that
    wallet's key, which the engine never holds.
  - **Runs:** daily after `SWEEPER_CRON` (03:00 UTC), and from `/admin` → Fees. Items under `SWEEPER_MIN_USD` ($10)
    are listed and left alone. A dry run acts on nothing, and its totals equal a real run's on the same state (the
    same plan function).
  - **Idempotent:** once a real run of a UTC day goes through, another that day is a no-op. A partial or failed run can
    go again, and an owed fee is cleared when it's sent, so nothing goes twice.
  - **Pauses:** "everything off" on the trade switch, or `SWEEPER=off`.
  - **Recorded:** every run in `arcdex_sweep_runs` (append-only), real runs in the audit log, and a real run's report,
    a failure or a pause to `ALERT_WEBHOOK_URL`.
- **Trades:** ARCDEX's router trades from Supabase's `arcdex_trades` (100 newest, and the last 24 hours' count,
  volume and fees). Without Supabase's key on the engine, the fee ledger's rows stand in.
- **Audit log:** the append-only `arcdex_admin_audit`: sign-ins, sign-outs, the trade switch, flags and sweeps.
- **Runtime flags (`engine/src/admin/flags.ts`, `src/arcdex/lib/flags.ts`):** `/admin` → Flags turns a feature on or off
  for everyone without a deploy. Kept in the engine's settings (`feature-flags`), and audited.
  - **Which wins:** a flag set on Netlify (`VITE_FLAG_…`) still wins. A protective flag (`withdrawLimits`) can only be
    turned on there, never off: loosening a protection takes a deploy, so a stolen admin session can't.
  - **On the site:** pages read the flags when the app starts and every 5 minutes, and keep them for the next visit (a
    day at most). The admin's own browser follows a change at once.
  - The flag list is `SITE_FLAGS` in `api/_marketProtocol.ts`.
- **`/admin`:** a sign-in bar (sign with the trading wallet or a connected one), then tabs: Overview, Fees (the routers'
  fee, the ledger, the sweeper), Trades, Audit log, Flags, and Kill switch. Kill switch and the routers' fee work
  without signing in.
- **Tests:**
  - `engine/test/admin.test.ts`, 26 tests (and 1 more with `PG_TEST_URL`):
    - sign-in: the message, replay, expiry, the allowlist, another key, another site, the nonce limit, sessions
      ending, the audit;
    - flags: a signed change, the protective rule, a stranger, another admin's session, a replay, a tampered change;
    - the sweeper: dry equals real, the same-day no-op, failures, pauses, the threshold, the daily run;
    - the routes (two admins: a real sweep is signed by the one signed in), and the sweep table's triggers.
    - 14 of 14 planted bugs failed it.
  - `scripts/test-withdraw-policy.ts`: runtime flags (followed, a build-time pin wins, protective flags never turned
    off from the panel).
- **Checked in Chromium** against `engine/scripts/admin-standin.ts` (the engine's own admin code in memory), with an
  in-page test wallet signing with Anvil's published test key, at 1280px and 390px:
  - the panel locked before sign-in, then signing in;
  - Overview, a dry run then a real one ($12.50 sent, $42.50 to claim), and a second real run the same day a no-op;
  - the protective flag's Off disabled, Jupiter toggled and followed in that browser at once;
  - Trades, the audit log with each action, Kill switch, and signing out;
  - no sideways scroll and no page errors.
- Every new string is in all six dictionaries (82).
- **Owner steps (Railway, arcdex-engine):**
  - `ADMIN_EVM_ADDRESSES`: the admin wallets, a hardware wallet preferably.
  - `ALERT_WEBHOOK_URL`: a Slack or Discord webhook, for sign-in, sweep and mismatch alerts.
  - Optionally `SWEEPER_MIN_USD` and `SWEEPER_CRON`.
  - Then redeploy (Deploy latest commit).

## Phase 5: safety above Buy, referral rebates in the ledger, alerts by push (2026-10-16)

The build pack's Phase 5 (`06_BUILD_PLAN_AND_ACCEPTANCE.md`). Status against its acceptance list: `docs/REPO_MAP.md` §11.
Trending and new pairs were already the Trenches.

- **A safety rating above Buy (`lib/buyRisk.tsx`):** every trade form shows the coin's rating right above its Buy
  button, on desktop and in the phone's trade sheet.
  - **Which forms:** Arc's swap and curve widgets, Solana, BNB Chain, Robinhood Chain, and paying from a Solana wallet.
  - **Where the rating comes from:** each coin page (and the Swap page, for the coin picked) gives it with
    `<BuyRiskProvider>`, rated as the Trenches rate it: `arcSafety` with the engine's scan, `solSafety`, `bscSafety`,
    `rhSafety`. A Robinhood stock name Robinhood didn't issue is Danger.
  - **Danger:** the buy waits for a tick ("I understand this coin is rated Danger and I could lose everything I put
    in"); the button is disabled and the submit refuses until then. Selling is never held up.
  - **Other cases:** $ARCDEX shows "Official". A form no page rated says so ("Not rated here"). Starknet labels the token
    bought as on AVNU's verified list. GeckoTerminal's honeypot flag now rates Danger (it was Risky).
  - **Portfolio:** its Sell sheets (Arc, Solana, BNB Chain, Robinhood Chain) are sell-only now, so there's no buy path
    there without the coin's rating.
  - Behind the protective flag `buyRisk` (only `VITE_FLAG_BUY_RISK=off` and a deploy turn it off).
- **Referral rebates in the fee ledger (`engine/src/fees/referrals.ts`):** the Arc routers pay a trader's referrer their
  share of the fee inside the trade (`ReferralPaid`).
  - **Recording:** each one is a ledger row (`arc-referral`, status `rebate`) with the trader, the whole fee (from the
    trade's `Swapped`) and the share in force at that block (1500 from the constructors, then `ReferralShareUpdated`).
    Read every minute from block 22,548,761 on.
  - **Nightly check (after 00:40 UTC),** from a scan of its own, each rebate against:
    - the routers' events, one to one;
    - the transfer that paid the referrer;
    - the share of the fee (exact on the swap router; one unit on the curve router, which cuts both from 18 decimals);
    - the referrer the router holds for that trader (`referrerOf`, read then: bindings never change);
    - the fee wallet's receipt for the same trade.
    Results go to `arcdex_fee_reconciliations` (source `referral`); a mismatch alerts.
  - **Elsewhere in the ledger:** the Arc fee reconciliation now ignores rebate rows, and per-source totals round once
    (row-by-row rounding drifted). `/admin` → Fees shows rebates and how far they're read; `/v1/fees/summary` has
    `rebates` (exact USDC) and `rebatesScannedTo`.
  - **Off Arc:** there's no referral share to record: Relay's, Across's and Jupiter's fees have none (Jupiter's smallest
    referral fee is ARCDEX's whole 0.5%).
- **Alerts by web push (`engine/src/alerts`, `lib/push.ts`, `public/sw.js`):** alerts reach a phone or desktop with every
  ARCDEX tab closed.
  - **Web push with no library:** VAPID (RFC 8292) and aes128gcm encryption (RFC 8291). It matches RFC 8291's own
    example byte for byte; the reference `web-push`/`http_ece` decrypt it and verify its tokens. Only the browsers' push
    services are called (FCM, Mozilla, Apple, Windows), so a subscription can't point the engine at any other host.
  - **What can be watched:**
    - Hyperliquid price alerts: the ones set on `/futures` are mirrored to the engine while push is on, in the visitor's
      language;
    - Arc coin price levels;
    - Arc whale trades (a single trade of at least an amount, any side, buys or sells).
    A price alert fires once; a whale alert at most once a minute. Arc alerts are checked on every streamed trade;
    Hyperliquid's mids every 2 seconds while an alert waits on them.
  - **Delivery time:** each delivery's time from the trigger (the trade's block, or the mid's read) to the push service
    accepting it is kept: `GET /v1/push/stats` gives p50, p95 and the share within 10 seconds, never a subscription.
  - **Subscriptions:** by id and a secret token (only its hash is stored), from the site's own pages only, ten new ones
    an hour per address, 50 alerts each. Gone endpoints are dropped, and so is one that fails 10 times. A push service
    asking to wait gets one retry. Kept in `arcdex_push_subs`.
  - **Routes:** `GET /v1/push/key|stats`; `POST /v1/push/subscribe|alerts|state|unsubscribe|test`.
  - **The site:**
    - a 🔔 on Arc coin pages opens the alerts dialog (price level with ± chips, whale size and side);
    - the futures alert dialog has the same "Get alerts with ARCDEX closed" switch, with Send a test and Turn off;
    - the service worker shows notifications and opens the page an alert names. It caches nothing and answers no
      requests; Netlify serves it no-cache.
  - **The flag:** `pushAlerts` (on; `/admin` can turn it off). `PUSH=off` on Railway stops the engine's side.
- **Checked:**
  - **Tests (in CI):**
    - `scripts/test-buy-risk.tsx`: 9 of 9 planted bugs caught.
    - `scripts/test-push.ts`: every alert the page builds is one the engine takes.
    - `engine/test/referrals.test.ts`: 15 of 15 planted bugs caught; Postgres columns checked.
    - `engine/test/pushAlerts.test.ts`: 20 of 20 planted bugs caught; Postgres checked.
  - **In Chromium** (full Chromium in its new headless mode: the headless shell reports notifications as denied),
    against `engine/scripts/push-standin.ts` (the engine's server and alert code in memory):
    - the label above Buy; turning alerts on (the service worker registered, the subscription with the engine);
    - setting a price and a whale alert;
    - trades that shouldn't and should fire them; each push decrypted with the browser's own key;
    - delivered to the real service worker through Chromium's DevTools protocol: both notifications shown, each opening
      its coin page, and the open tab marking the alert reached;
    - a Hyperliquid alert set on `/futures` pushed 0.8–2.3 s after the move;
    - 390px with no sideways scroll, no page errors.
  - **Not checked:** a real push service (FCM and the others are out of the sandbox's reach) and a real phone.
- **Every new string is in all six dictionaries** (39).
- **Owner steps (Railway, arcdex-engine), optional:** `VAPID_PUBLIC_KEY` / `VAPID_PRIVATE_KEY` (from
  `npx web-push generate-vapid-keys`) and `VAPID_SUBJECT`. Without them the engine makes a pair and keeps it in its
  database. Then Deploy latest commit.

## Privy: sign in with email or a social account (2026-10-16)

The build pack's Phase 1 (decision D1). The owner set `VITE_PRIVY_APP_ID` on Netlify, and the admin wallets (`ADMIN_EVM_ADDRESSES`) on Railway, on 2026-10-16. Status against the pack: `docs/REPO_MAP.md` §8.

- **What it is:** "Email or social account" at the top of Connect Wallet (`components/ConnectWallet.tsx`).
  - Privy signs the person in and makes an EVM wallet and a Solana wallet for the account (`createOnLogin: 'all-users'`).
  - Their keys stay with Privy: ARCDEX's code never sees one.
- **Loaded only when used (`privy/PrivyHost.tsx`, `privy/PrivyRoot.tsx`):**
  - Privy's SDK (`@privy-io/react-auth`, pinned) is 1.3 MB (370 KB gzipped) in its own chunk.
  - It's fetched when someone picks the option, or when this browser was signed in before: `arcdex:privy:v1`, or wagmi's last connector being `privy` (`initPrivy`, called from `lib/reconnect.ts`).
  - Other visitors load none of it. The app's own files grew about 6 KB gzipped.
- **The EVM wallet is the connected wallet:**
  - wagmi's connector `privy` (`wagmi.ts`) is an injected connector over the wallet's EIP-1193 provider. PrivyRoot connects it after a sign-in.
  - Trade forms, Portfolio, withdrawals and the bridge then use it as they use MetaMask. Privy confirms each transaction in its own window.
  - Arc is Privy's default chain, and every chain in wagmi's config is in its `supportedChains`.
  - Another account signing in on the same tab reconnects, so the app never trades from the one before.
- **The Solana wallet** signs wherever a Solana wallet app would (`lib/solanaWallet.ts` `setPrivySolana`) when no app is connected. It's shown as "Privy", and signs versioned transactions only.
- **Step-up (`privy/stepUp.ts`; 04: "step-up auth for export and withdraw"):**
  - **With two-step verification on** (Manage account → Two-step verification, Privy's own enrollment): Privy asks for the code before every export, and before every send to an address that isn't the account's own.
  - **Without it:** the account must have signed in on this tab within 5 minutes for an export, or 15 minutes for a send.
    - The sign-in time is kept in memory only, so a reload or another tab needs a fresh sign-in.
    - "Sign in again" signs out and back in through Privy. The withdraw window then comes back on its first step.
  - **Sends to the account's own EVM or Solana address** need neither.
  - **Where:** the withdraw guard (`components/WithdrawGuard.tsx`, `privyStep`) covers every send it already covers, and the bridge's "Send from Arc" for this wallet too.
  - **What it can't do:**
    - The sign-in time is checked in the page. It stops someone who finds the site open, not someone using the browser's developer tools; two-step verification is enforced by Privy.
    - The withdraw limits (`lib/withdrawPolicy.ts`) apply to the trading wallet only, since their ledger is signed by its key.
- **Export (Manage account → Export keys):** Privy's own window for each key (`useExportWallet`), after the step-up.
- **Account menu:** "✉ <email>" in the header, Export keys, and Sign out, which also disconnects the wallet from the app.
- **Flag `privy`:** on by default, but offered only with `VITE_PRIVY_APP_ID` set: lowercase letters and digits, anything else keeps it off. /admin → Flags turns it off without a deploy.
- **CSP:** Turnstile (`https://challenges.cloudflare.com`) is in `script-src`, for Privy's bot check. Privy's frames were already allowed (`frame-src https:`).
- **Bug found by the browser check:** signing out left the wallet connected in the app, because Privy's provider was dropped before wagmi could disconnect through it. Now wagmi disconnects first, and drops the connection itself if it can't.
- **Checked:**
  - `bun scripts/test-privy.tsx` (in CI): the step-up rules, the sign-in and export calls, the Solana signer, the wagmi connector, the withdraw guard rendered, and the source. The source checks: Privy's SDK is imported only by PrivyRoot, lazily; the connect window; the bridge; the CSP; the pinned version. 12 of 12 planted bugs failed it.
  - In Chromium, 23 checks against a stand-in for Privy's SDK (`scripts/privy-mock`, run with `scripts/vite.privy-mock.config.ts`), with Arc's RPC answered in the page. Privy's servers are out of the sandbox's reach.
    - A first visit loads none of Privy's code.
    - After signing in, the wallet connects in about 0.4 s, and both addresses show on Portfolio within a second of a reload.
    - After a reload, a send elsewhere is held for the step-up. After "Sign in again" it goes to Privy's wallet as `USDC.transfer(that address, $1)`.
    - Export is refused after a reload; with two-step verification on, Privy's code comes first, then its export window, for each key.
    - Sign out, a cancelled sign-in, the flag off, and 390px with no sideways scroll.
  - Not checked: Privy's real servers, a real sign-in, a real transaction.
- **Owner steps:**
  1. In the Privy dashboard (dashboard.privy.io → the app):
     - allowed origins `https://arcsense.site`, `https://www.arcsense.site`, `https://arcdex.online` and `http://localhost:5173`;
     - the login methods to offer (email, Google, X, Apple…);
     - embedded wallets for Ethereum and Solana;
     - MFA methods (authenticator app, passkey), so users can turn on two-step verification.
  2. The App ID is already in Netlify. A deploy builds it in: merging to `main` does.
  3. On Railway, the admin wallets take effect once the service redeploys: Railway does that by itself after a variable changes, and on every merge to `main`.
  4. Try a sign-in and a $1 withdrawal on arcsense.site.
- Every new string is in all six dictionaries (31).

## Phase 3, first part: the page shows at once on phones (2026-10-16)

The build pack's Phase 3 asks for Lighthouse performance 85+ on a mid-range mobile profile. Status against its other tasks: `docs/REPO_MAP.md` §12.

- **Measured first:** Lighthouse 12 (mobile: simulated slow 4G and a 4× slower CPU) on the production build, served locally, with outside hosts unreachable.
  - Before: home 70, Portfolio 74.
  - Nothing showed until the app's code had loaded and run: first paint at about 3 s.
- **The app shell (`index.html`):** the top bar is drawn by the HTML itself, plus the Trenches frame (coin strip, chain chips, lane tabs and lanes) on their paths. The app replaces it when it starts.
  - It copies the app's own layout from `terminal.css`: the same heights, colours and breakpoints, in light and dark.
  - The theme script also sets:
    - `data-boot="tr"` on the Trenches' paths;
    - `data-boot-c`, the chain whose chip is marked (the path's, else the last picked, `arcdex:chain`);
    - `data-boot-en` when the app will be in English (stored language, else the browser's, as `lib/i18n.ts` picks it). Other languages get the frame without English labels.
  - Its hash in the CSP changed with it (`scripts/check-csp.ts`).
- **Less code before the first page:**
  - The account menu's Deposit, Withdraw and Support windows load when opened. They used to bring the Solana cross-chain form, Jupiter, Relay and the withdraw code (about 60 KB) into every first load.
  - The trading-wallet sheet and the share card (profit notifications) load the same way.
  - `enableAlertNotifications` moved to `lib/notify.ts`, so the account menu no longer loads the discovery panel for one function.
- **The logo:** a 48 px copy (`public/arcdex-mark-48.png`, 3.5 KB) for the top bar and the status bar. The 256 px original (40 KB) stays for the landing page and link previews.
- **The coin strip on phones:** the contract-address pill was squeezed and its text ran into "Price".
  - The pill no longer shrinks.
  - Under 440 px the burned figure is left out (it's on `/burn`), and under 360 px the price too.
  - Checked at 320, 360, 390, 412 and 768 px: no overlap, nothing cut off.
- **After:**
  - Home 84–86 over three runs (median 85).
  - Portfolio 78; a coin page 70.
  - First paint 0.9 s everywhere.
  - Home now loads 341 KB of JavaScript (it was about 400 KB).
- **What's left:**
  - LCP is the app's own first render, about 4 s on that profile. Most of it is the wallet libraries (viem, wagmi, react-query) every page starts with.
  - Rendering before them would mean loading wagmi after the first page: a bigger change, for later.
  - Coin pages wait on their chart and data.
- **Tests:**
  - `bun scripts/test-app-shell.ts` (in CI): the boot script on every Trenches path and the others, chains, languages and blocked storage, and the frame's labels, chains, heights and breakpoints against the app's own source.
  - The Privy browser check (23 checks) was run again after the windows became lazy: all passed.

## Phase 3, second part: one-field Buy/Sell with a Details drawer (2026-10-16)

The build pack's "single-field Buy/Sell, collapsed Details drawer". The owner chose to do it on coin pages and keep the Trenches and futures as they are ("proceed with your recommendations", 2026-10-16).

- **What a form shows:** Buy / Sell, the one amount field with its presets, what the trade gets, the safety rating and the button.
- **The drawer (`components/TradeDetails.tsx`):** "Details ▾" with a short hint while closed ("0.5% fee · 3% slippage", "0.5% fee · Relay"). Inside: the route, minimum received, fees, creator tax, slippage, when it arrives, which wallet trades, and the form's note.
  - Collapsed by default. Open or closed is one setting for every form, kept in this browser (`arcdex:trade-details`).
- **Never in the drawer:** a price impact from 5% or a total cost from 6% (`HOT`, in amber, red at the confirm limit), a snipe tax, the ticks that confirm them, the safety rating, errors, and the notes that say why a coin can't be bought.
- **Forms:** Arc (`ArgusSwapWidget`, curves included), ARCDEX's launchpad (`CurveSwapWidget`), Solana, BNB Chain, Robinhood Chain, and paying from a Solana wallet (`SolanaCross`). The futures order panel and the Starknet page are unchanged.
- **Tests:** `bun scripts/test-trade-details.tsx` (in CI): the drawer closed, open and remembered; in each form, one amount field, what the trade gets outside, the route, fees and slippage inside, and the warnings, ticks and rating outside. Hiding the high-impact row, or moving "You receive" into the drawer, each fails it.
- **Checked in Chromium** (every form mounted with the app's providers, other hosts refused), at 1280px and 390px:
  - each form with one field and Details collapsed;
  - opening one opens them all, and it's remembered after a reload;
  - no sideways scroll.
- Every new string is in all six dictionaries (4).

## Phase 6: verified PnL, the wash-trade filter, comments and moderation (2026-10-16)

The build pack's Phase 6 (`06_BUILD_PLAN_AND_ACCEPTANCE.md`): "PnL on profiles matches an independent on-chain recomputation; wash-trade test wallets are filtered; reports and mutes work", and its test matrix's "XSS on user content". Status against its tasks: `docs/REPO_MAP.md` §13. Profiles, follows, the feed, theses on charts and share links were already there.

- **The trade book (`engine/src/social/book.ts`):** every `Swapped` event of ARCDEX's Arc routers, read from the chain every minute, 50 blocks behind the head.
  - **Routers:** ArcDexSwapRouter v1 and v2, and ArcDexCurveRouter, from block 22,548,761 (`SOCIAL_ROUTERS` in `api/_socialProtocol.ts`).
  - **Stored:** in the engine's Postgres, `arcdex_social_trades`, append-only (triggers refuse updates and deletes). Also kept in memory for the boards.
  - **Sources:** never the Supabase index, and nothing a browser sends.
- **Verified PnL (`engine/src/social/pnl.ts`, `PNL_METHOD`):**
  - **Method:** average cost per coin, in chain order. A buy costs the USDC it paid, fee included. A sale realizes the USDC it received less the average cost of what it sold.
  - **Tokens with no cost here:** tokens sold beyond what was bought through ARCDEX (sent in from elsewhere) are "unmatched". Their proceeds aren't profit.
  - **Units:** every amount is a micro-USDC integer.
  - **Windows:** a window (24H, 7D, 30D, All) counts the sales in it, against costs from any time before them.
- **The wash-trade filter (`engine/src/social/wash.ts`, numbers in `WASH`):** over the last 30 days of router trades.
  - **Round trips:** a coin bought and sold back within 5 minutes, tokens within 10% and USDC within 5%. A wallet is flagged with 5+ of them making half or more of its volume.
  - **Mirrors:** two wallets trading the same coin in opposite directions within 3 blocks, tokens within 10%. Flagged at 3+.
  - **What a flag does:** the wallet is left out of every board, and the board lists it with the reason and the PnL it would have claimed. Its profile says so. It's left out of the site's points list too.
  - **Board minimum (`BOARD_MIN`):** 3 trades and 1 sale with a cost.
- **Nightly check, after 00:50 UTC:**
  - **What it does:** the blocks recorded since the last check are scanned again on their own and compared with the book, trade by trade, to the unit (missing, extra, changed).
  - **On a mismatch:** it's logged, counted and posted to `ALERT_WEBHOOK_URL`. `checkedTo` advances only to blocks that matched.
  - **The Supabase index:** where it can be read, `arcdex_trades` is compared over the same range. The profile's swaps and positions lists still come from it.
- **Comments, reports, mutes, moderation (`engine/src/social/moderation.ts`):**
  - **Comments:** on a thesis (its thread) or a coin, by a signed-in wallet (the site's wallet session).
    - Plain text, cleaned of control, direction and zero-width characters (`cleanText`).
    - 280 characters at most, 30 a day, one every 10 seconds. An author can delete their own.
  - **Reports:** a comment, thesis or profile, once per wallet, 20 a day, with a reason. A comment or thesis that 3 different wallets report is hidden until an admin looks. The author's and banned wallets' reports don't count.
  - **Mutes:** a wallet hides another's theses, comments and feed items for itself (1,000 at most). Kept on the engine, with a copy in the browser (`lib/mutes.ts`).
  - **Admins (`/admin` → Reports):** hide, restore, dismiss, ban and unban.
    - Each is signed (`moderationMessage`) by the admin signed in, and audited.
    - A restored or dismissed item isn't hidden by reports again.
  - **Banned wallets:** can't comment or report, and what they posted is hidden. `/api/social` (on the engine) refuses their theses, profile, clan and transfer-note writes (`setSocialGuard`).
  - **Storage:** rows in the engine's Postgres (`arcdex_social_comments`, `_reports`, `_mutes`); the moderation state is the setting `social-moderation`. Theses stay in Supabase, and the site leaves out the ones hidden here.
- **Routes (`engine/src/social/api.ts`):**
  - Reads: `GET /v1/social/board?period=`, `/trader/:address`, `/flags`, `/checks`, `/comments?target=`, `/counts?targets=`, `/moderation`, `/me`.
  - Writes: `POST /v1/social/comment`, `/comment/delete`, `/report`, `/mute`. Each needs the site's own origin and a wallet session.
  - Admin: `GET /v1/admin/reports`, `POST /v1/admin/moderate`.
  - `SOCIAL=off` on Railway stops all of it.
- **The site:**
  - **Leaderboard:** the verified board first, with a Win rate column. A footnote reads "Verified on-chain", with the last block read and the wallets the filter left out.
  - **Profiles:** "✓ Verified on-chain" and the rank beside the PnL. The period numbers and the chart come from the book. A flagged wallet carries its note.
  - **Where comments are:** a Comments tab on coin pages, and a 💬 thread under each thesis. Shown as text, never HTML.
  - **The ⋯ menu:** on comments, theses and profiles: Report, Mute this wallet, Delete (your own).
  - **Fallback:** without the engine, the old Supabase numbers show.
  - **Flag:** `comments` (on; `/admin` can turn it off).
- **The independent check (`scripts/verify-pnl.ts`):**
  - **What's its own:** a scan (plain JSON-RPC, and every slice must answer), a decoder (viem's, on the event as the contracts declare it), and exact fractions.
  - **What it compares:** the engine's numbers for each window. Counts and volume must match exactly. Realized PnL and unmatched proceeds must be within the engine's rounding (2 micro-USDC a sale) and to the cent.
  - **Running it:** `bun scripts/verify-pnl.ts` checks the 10 best traders of the all-time board; `--top N` or addresses check others. It exits 1 on any mismatch.
- **Fixed on the way:**
  - **A reload signed some wallets out (`lib/reconnect.ts`):** with `reconnectOnMount={false}`, wagmi's provider clears every connection while it first renders. The app started its own reconnect before that, so a wallet that answers at once was reconnected and then wiped. It now starts from an effect inside the provider (`<ReconnectLastWallet />`).
  - **The profile's Share, 𝕏 and Send cash buttons** were white on white in the light theme.
- **Tests:**
  - `engine/test/social.test.ts` (30, with Postgres when `PG_TEST_URL` is set) covers:
    - decoding;
    - PnL against an independent exact computation on 300 random histories;
    - unmatched tokens and windows;
    - wash test wallets (a farmer, mirrored twins) left out while honest scalpers stay;
    - the book across a restart, and the nightly check;
    - comments, reports and auto-hide, mutes, signed moderation and the audit, the routes;
    - the tables' append-only triggers.
  - `bun scripts/test-social.tsx` (in CI) covers:
    - the independent check against the engine, on the same events: 600 windows agree, and it catches a cent off or a missing trade;
    - comment markup escaped, with no raw HTML in any social component;
    - a banned wallet refused by `/api/social`;
    - the flag.
  - `bun scripts/test-reconnect.tsx` (in CI): wagmi's clearing, the reconnect order, and both entry files.
- **Checked:**
  - **In Chromium,** against `engine/scripts/social-standin.ts` (the engine's social and admin code in memory, seeded with honest traders, a farmer and mirrored twins), with an in-page test wallet, at 1280px and 390px:
    - the board, the wash list, a twin's note and Alice's verified profile;
    - mute, report and unmute;
    - a coin's comments with `<img onerror>` shown as text (no alert), posting, reporting a comment, and a thesis thread;
    - `/admin` → Reports: hiding the scam comment, then gone from the coin page;
    - no sideways scroll.
  - **verify-pnl end to end,** against a stand-in Arc RPC (9k-block slices, 429s) and the engine's boards over the same 190 events: every number matched, and a cent off exited 1.
- **Not in the book:**
  - Arc trades through Uniswap's Universal Router (native-USDC pools): they carry no ARCDEX event.
  - Trades on other chains (Relay, Across, Jupiter, AVNU) and Hyperliquid.
  - Clan boards and points still come from Supabase. Points leave out flagged wallets.
- **Owner steps:**
  1. Once the engine has read the routers' history (`GET /v1/social/board` shows `scannedTo`), run `bun scripts/verify-pnl.ts` from a machine that reaches Arc. It should end "Every number matches the chain."
  2. Railway: the Dockerfile copies `api/_socialProtocol.ts`, and the service's Watch Paths (`/api/**`) already cover it.

## Phase 7: copy trading from engine-held copy wallets (2026-10-16)

The build pack's Phase 7 (`06_BUILD_PLAN_AND_ACCEPTANCE.md`). Custody, asked and chosen by the owner ("proceed with your recommendations", 2026-10-16): **engine-held copy wallets**. Status against the pack: `docs/REPO_MAP.md` §14.

- **Switched off the same day (owner, 2026-10-16: "I don't want ARCDEX to hold users' copy trade wallets"):** `main.ts` gives the copy engine no vault, so no copy wallet can be made or opened, whatever the flag says; `/copy` says copying isn't available. The rest below (leaders, rules, the screen, caps, the stop switch, fees) stays for a non-custodial design to reuse.

- **Off until the owner turns it on:** the `copyTrading` flag (`/admin` → Flags; off by default on the site and the engine). `COPY=off` on Railway stops it whatever the flag says.
- **The copy wallet (`engine/src/copy/engine.ts`):** one per follower (a wallet signed in on the site).
  - **Made only after the terms are signed:** the follower's wallet signs the six risk notices (`COPY_TERMS` in `api/_copyProtocol.ts`): copied losses, slippage and skips, custody, withdrawals, fees, no advice. Valid 5 minutes. A new terms version asks again and keeps the wallet.
  - **Custody:** its key is made on the engine and encrypted under `BOT_WALLET_SECRET` (`WalletVault`, as live bots'). The engine holds what followers deposit, and the page says so first.
  - **Money in:** USDC on Arc to its address. The page's Fund sends it from the trading wallet (with its passcode rule and withdraw limits) or a connected wallet.
  - **Money out:** signed by the follower's wallet (`copyWithdrawMessage`, 5 minutes, once), only to that wallet or one that funded the copy wallet (`bot/funders.ts`). Fees owed are sent first, and $0.05 stays for gas.
- **Leaders:** wallets on the verified board (Phase 6) with 10+ trades over 3+ days, 3+ sales with a cost here and no wash-trading flag (`LEADER_MIN`, `copy/rules.ts` `leaderVerdict`). Checked when a rule is made and before every copied buy. Copy wallets can't be leaders.
- **Rules (`copy/rules.ts` `parseRule`), one per leader, 10 at most:**
  - the most per trade, $1–$500;
  - a slippage cap, 0.5–15% (3% by default);
  - safety: skip Danger (default), or Safe coins only;
  - on or paused.
- **Copying (`CopyEngine.onLeaderTrade`):**
  - **The feed:** the chain stream also subscribes to ARCDEX's routers' `Swapped` events (`main.ts`), decoded as the trade book does. They're copied before the batch is parsed. A trade seen over 60 s after its block (a restart, a lag) isn't copied (`COPY.staleMs`).
  - **Once per trade, for every follower:** the leader's standing and the coin's rating are asked once. Then each follower's copy runs in its own queue, in an order that changes with every trade.
  - **Buys, through the bot executor (`trading/live.ts`):** Uniswap's Universal Router, the coin's v4 USDC pool, the pre-flight round trip first.
    - **Size:** the leader's own size (what reached the pool), at most the rule's most and what the wallet can spend after a $0.30 gas reserve, fees owed and the fee on this copy. Copies under $1 aren't made.
    - **Crowd:** all followers of one leader trade together buy at most 2% of the pool (`COPY.crowdPoolShare`).
    - **Price:** the leader's price less the rule's cap is the swap's on-chain minimum (`buyFloor`, the executor's `floor`). A quote under it is refused before anything is signed.
  - **Sales:** the share of the follower's lot of that coin (bought through this leader's copies) that the leader sold of its own holding, read at the trade's block. The whole lot when the leader sold out (1% or less left) or its balance can't be read. Coins from elsewhere are never sold.
  - **Safety (`copy/rules.ts` `screen`):** the scanner's report (the full scan for "Safe only") and the rug guard. Danger and unrated coins are skipped, and Risky ones under "Safe only". A coin the scanner doesn't track can't be rated, so it isn't copied. The pre-flight's round trip over 20% skips it too.
  - **Stops:** the follower's stop switch, a rule paused or deleted, the flag and `COPY=off`, and for buys ARCDEX's trade switch (sales still follow the leader out). Each is asked before a copy starts and again right before every transaction is signed (`SendGuard` in `trading/live.ts`), so a stop halts copies already under way.
  - **Recorded:** every copy, filled, skipped or failed, with why, its transaction, and its time from the leader's block to its receipt (target 30 s, `COPY.windowMs`). `/v1/copy/status` and `/admin` show the share within it, p50 and p95, and one outside it is logged.
- **Fees:** every copy owes the swap router's `feeBps` (read from the chain every 10 minutes, so 0.5% once the owners set it) on what it spent or received. Sent to the fee wallet once $0.25 is owed (every minute) and before any withdrawal. Recorded in the fee ledger as `arc-copy` (left out of the Arc reconciliation: they're the copy wallets' own transfers).
- **Storage:** `arcdex_copy_wallets`, `arcdex_copy_rules` and `arcdex_copy_executions` (append-only, like the fee ledger), in the engine's Postgres.
- **Routes (`copy/api.ts`):**
  - Public: `GET /v1/copy/status|leaders`.
  - Signed in (the site's wallet session): `GET /v1/copy/me|destinations`; `POST /v1/copy/open|rules|rules/delete|stop|withdraw`. Writes come from the site's own origins only.
  - Admin: `GET /v1/admin/copy`.
- **The site:** `/copy` (`pages/CopyPage.tsx`, `/copy/<leader>` opens with that leader in the form).
  - The risk notices first, then: open the wallet, the wallet (USDC, fees owed and paid, coins held, Fund, Withdraw, **Stop all copying**), the leaders you follow, your copies with every skip and why, and the leaders you can copy.
  - Linked from the drawer, the phones' More sheet and a **Copy** button on trader profiles, all while the flag is on.
  - `/admin` → Copy trading: wallets, rules, copies, the share within 30 s, fees, the latest copies.
- **Tests:**
  - `engine/test/copy.test.ts` (33, Postgres with `PG_TEST_URL`): the rules and screen, the wallet and terms, every cap, safety skips, the stop switch before and during a copy (stop, delete, pause, flag), the trade switch, proportional sales, fees and the ledger, withdrawals, a restart, the routes.
  - `engine/test/preflight.test.ts`: the executor's floor and its guard before simulating and before signing.
- **Checked in Chromium** against `engine/scripts/copy-standin.ts` (the engine's copy, social-board and admin code in memory, a simulated executor), with an in-page test wallet, at 1280px and 390px:
  - signing in and opening the wallet (the button waits for the tick);
  - following Alice, a buy copied at the rule's $25 about 4 s after her, a Danger coin skipped;
  - stop before a trade, and stop pressed while a copy was filling (nothing bought);
  - her sale of half her holding copied as half the lot;
  - a $10 withdrawal (the fee owed paid first), `/admin` → Copy trading;
  - no sideways scroll.
- **Not checked:** a real copy on mainnet (nothing is copied until the flag is on).
- **Every new string is in all six dictionaries** (87).
- **Owner steps:**
  1. Read the terms on `/copy` (they say ARCDEX is the custodian of copy wallets) and take advice on offering custodial copy trading where your users are.
  2. When ready: `/admin` → Flags → copyTrading on. Try it with a small amount first. `COPY=off` on Railway stops it at once.
  3. `BOT_WALLET_SECRET` must already be set on Railway (it is, for live bots); without it copy wallets can't be made.

## Autotrade paused (2026-10-03)

Owner: the platform becomes ARCSENSE (spot and futures trading), and "the auto trade functionality will have to be paused for now".
- **The switch:** `AUTOTRADE_PAUSED` (`engine/src/config.ts` `autotradePaused`), on by default; `AUTOTRADE_PAUSED=off` on Railway resumes Autotrade.
- **Paused:** no bot opens a new trade, paper or live: visitors' bots (`PaperAccounts.onSignal`, skip key `autotrade-paused`, "not traded: Autotrade is paused for now") and the owner's bot wallet (`Bot` `forLive`).
- **Still running:** trades already open are managed and sold as before, withdrawals work, and signals, the scanner and the engine's own paper book keep running.
- **Site:** `GET /v1/bot/stats` `routing.autotradePaused`; the Autotrade page shows "⏸ Autotrade is paused" (all seven languages).
- Tests: `engine/test/autotradePause.test.ts`.

## ARCDEX Algo: the 24/7 futures agent (2026-10-10)

Owner: "Algo trade in this app is what will make this app have more users; let's introduce it again", with a brief for a 24/7 agent. The brief: a slow BRAIN (Claude Opus 5.5) and a fast REFLEX, a typed decision on every candle, a deterministic state engine, a hard risk layer, and a nightly self-review. Full design, measurements, market read and "What could I be wrong about?": **`engine/ALGO_AGENT.md`**.

- **What:** `engine/src/algo`. It trades BTC, ETH and SOL perpetuals on ARCDEX's futures contract at RedStone's signed prices, in paper mode (the default) or on Arc testnet with test USDC. Never real money.
- **Every candle:** the state engine (`state.ts`) builds one causal snapshot of about 55 tokens. The reflex (`reflex.ts`) returns regime, direction, toxic flow and setup quality 0–3. The calibration (`calibration.ts`, `labels.ts`) gives the confidence: isotonic, on triple-barrier labels thinned to one per 15 minutes.
- **Gates (`policy.ts`):** quality ≥ 2, confidence > 0.80, risk state safe, no toxic flow or crisis, calibrated, and positive expectation after fees. Size is quarter Kelly, capped at 2% risk, at most 3× leverage.
- **Risk (`risk.ts`, code only):** a 15% drawdown trips the kill switch and closes everything; a 5% daily loss stops new trades until the next UTC day; at most 3 positions, one per market; no order on a price older than 45 seconds.
- **Crises and escalations:** a crisis closes by code. A confidence under 0.60, a flipped direction or a volatility spike escalates to the brain (`brain.ts`), which can only hold or close; without it, the code closes.
- **Nightly review (`review.ts`, 04:30 UTC):** fills, misses, out-of-sample Brier and ECE. The brain may propose bounded tuning changes; each ships only if a replay (`replay.ts`) shows it does better. Gates and limits never change there.
- **Testnet execution (`executor.ts`):** exact approvals and `requestOpen` with the take-profit and stop on-chain. The keeper fills it; the contract's own P&L is booked. The keeper wallet funds the agent wallet (gas, and minted tUSDC).
- **Start-up:** it replays the stored candles (up to 3 days) through the same core. That calibrates the reflex at once, and the page shows the replay as a measurement.
- **Not done as briefed:**
  - **AgenKit isn't installed:** it couldn't be found, and it would get the repo and keys.
  - **Jev isn't called:** no docs or key. The `Reflex` interface and `DECISION_JSON_SCHEMA` (`GET /v1/algo/schema`) are ready for it.
  - **No self-modifying code:** only bounded, replay-tested tuning.
  - **No automated fundamental or macro research:** there's no licensed data source, and the venue trades only BTC, ETH and SOL.
- **API:** `GET /v1/algo/status|decisions|trades|reviews|schema`. `POST /v1/algo/control` takes the owner's signed kill switch, re-arm, paper/testnet mode, reset, and gate changes within `GATE_BOUNDS` (`algoControlMessage` in `api/_algoProtocol.ts`).
- **Settings (Railway, arcdex-engine):**
  - `ALGO=off` stops it.
  - `ANTHROPIC_API_KEY` connects the brain: about a review a day and at most 24 escalations a day, with `fallbacks: "default"`.
  - The Dockerfile copies `api/_algoProtocol.ts`; the service's Watch Paths (`/api/**`) cover it.
- **Site:** `/autotrade` is now ARCDEX Algo (`pages/AlgoPage.tsx`; `AutotradeSoon.tsx` is gone).
  - It shows each market's live decision (regime, direction, quality, confidence against the 0.80 line, and every gate check with the snapshot), equity, trades with testnet transaction links, every decision, the reliability diagram, the replay, the nightly reviews and the owner's signed controls.
  - Owners of the old Autotrade bots keep "Manage and withdraw". Every new string is in all six dictionaries.
- **Measured:**
  - A random walk gets 0 trades over 7 and 14 days (no false edge).
  - Synthetic 6-hour trends end in profit after fees.
  - Real markets aren't measured yet: Arc and RedStone were out of the sandbox's reach. Expect few trades.
- **Tests:** `bun test engine/test/algoCore.test.ts engine/test/algoAgent.test.ts`, 34 tests; each of 8 planted bugs failed one.
- **Checked in a browser** against a stand-in engine running the real agent on synthetic markets: 1280px and 375px, no errors, no sideways scroll.
- **Paper exploration (2026-10-18, owner: "find a way to make Algo also work; let Algo take positions on paper"):**
  - **Why it never traded:** the gates need a calibrated confidence above 0.80 and a positive expected edge.
    - Calibration needs 300 labeled decisions; production had 178 after about a week (one label per market and family every 15 minutes, each needing its 4-hour horizon).
    - The engine's own replay had already shown the 0.80 bar is rarely reached.
  - **What changed:** a second lane, paper only (`explore` in `algo/config.ts`, `planExplore` in `algo/policy.ts`).
    - **When it opens:** a setup that passes every structural check but not the statistical ones (calibration, confidence, edge). The structural checks are a direction, no crisis or high volatility, clean flow, setup quality 2+, a safe risk state, and a target at least 2× the costs.
    - **Size:** it risks 0.5% of the book (`riskPct`), at most 3×.
    - **Spacing:** one market waits 30 minutes after its last exploration closed (`cooldownMin`).
    - **Unchanged risk rules:** the risk layer's limits (one position per market, 3 open, the daily loss, the 15% drawdown kill switch) apply as before.
    - **Exits:** an exploration isn't closed for its low (uncalibrated) confidence; a flipped direction, high volatility or a crisis still close it.
  - **Never on testnet:** a testnet book trades only the gated lane. The replay, and so the nightly review's tuning, measures the gated lane only.
  - **Recorded apart:** trades carry `lane` (`gated` or `explore`; older rows count as gated). `GET /v1/algo/status` has `explore` (on, risk, each lane's record), and `waiting` no longer says "no trades until then" while it explores.
  - **The page (`pages/AlgoPage.tsx`):**
    - an "Exploring on paper" banner with each lane's record;
    - an Exploring tag on its trades;
    - "Opened a trade (exploring)" in the decisions;
    - open positions listed with the closed ones.
  - **The switch:** `ALGO_EXPLORE=off` on Railway turns it off.
  - **Measured on the last 19 hours of production's own prices (2026-10-18):**
    - 8 paper trades on ETH and SOL. BTC's 0.30% target didn't clear 2× its 0.17% costs.
    - 1 of 6 closed won: −$169 on $10,000 (−1.7%), each loss near its $50 cap, $48 in fees.
    - Not an edge: exploration gives the book positions and records while the calibration builds; it says nothing about profit.
  - **Tests:** `engine/test/algoCore.test.ts` covers:
    - the lane's sizing, and every structural refusal;
    - an uncalibrated paper book opening explorations that aren't closed for low confidence, with the cooldown;
    - none on testnet or with it off;
    - the replay staying gated.

    `algoAgent.test.ts` checks each lane by its own rules. The engine suite: 894 pass.
  - Every new string is in all six dictionaries (7).

## The signal engine — `engine/src/quant` (2026-10-02)

A 100-point meme-coin signal engine built into the market engine, beside the existing bot (which it doesn't change). Full design, formulas, strategies, risk controls, measurements, environment and the steps before live: **`engine/SIGNAL_ENGINE.md`**.
- **What it does:** every coin of the scored launchpads (`SIG_LAUNCHPADS`, Argus by default) is scored on flow 20, momentum 15, volume 15, liquidity 15, smart money 10, holders 10, safety 10 and regime 5 (`quant/score.ts`). Three strategies (`early_momentum`, `breakout`, `smart_money`) say what kind of setup it is. A trade needs the score, safety (`quant/safety.ts` over the existing scanner and rug guard), exhaustion, distribution, the expected value after costs and the risk limits to agree.
- **Positions:** sell 20% at +12%, 25% at +25% and 25% at +50%, then trail the rest. Volatility stops, break-even after the first target, and exits when liquidity, distribution, momentum or time say so.
- **Reused, not duplicated:** the trade stream (an `EngineObserver`), the scanner (`Bot.reportCached` / `report`), the rug guard, the bot wallet's executor (shared, one nonce sequence), the Postgres store (new `arcdex_sig_*` tables, created on start; `engine/sql/20261002000000_signal_engine.sql`) and the owner's signed controls (`ControlVerifier.verifyText`, `api/_quantProtocol.ts`).
- **Paper only by default.** Live orders need all of these (`quant/risk.ts liveGate`):
  - `SIG_LIVE_ALLOWED=1` on Railway;
  - the owner's signed `{"risk":{"liveEnabled":true}}`;
  - a walk-forward run with 30+ out-of-sample trades and a profit factor of 1.2+;
  - the paper book over 2+ days and 30+ trades passing the same bars.

  None of that was done on 2026-10-02.
- **Validation:** `quant/backtest.ts` replays recorded trades through the same engine (a test checks for no look-ahead). `quant/walkforward.ts` chooses on training windows, checks on validation and reports untouched test windows. The engine re-runs it on the last 48h every 12h on a worker thread (`quant/validator.ts`). CLI: `bun engine/scripts/quant-backtest.ts --tapes <dir> [--walkforward]`, or `--api <engine url> --hours 48`.
- **Measured on 3.6 days of Argus trades (190 coins):**
  - Scores clustered at 55–68. The bar to trade is 60 (`gates.minSignalScore`), not the 75 of the "trade candidate" band.
  - Walk-forward out of sample: 23 trades, 39% won, profit factor 1.26, +7.4% a trade. That average rests on one +85% trade, and two of three folds lost. Inconclusive.
- **API:** `GET /v1/quant/status|signals|radar|positions|wallets|events|validations|dataset`, `POST /v1/quant/control` (signed settings patch, kill switch, validate now). Site: /autotrade → **Signal engine** tab (`components/SignalEngine.tsx`), every string in all six dictionaries.
- **Tests:** `engine/test/quantCore.test.ts`, `quantTrading.test.ts`, `quantEngine.test.ts` (55 tests). The store's SQL was run against PGlite (schema, batched upserts, the dataset join).
- **Railway:** the Dockerfile copies `api/_quantProtocol.ts`, and `railway.toml` watches it. Railway's own service settings (Watch Paths) should get it too, or a change to that file alone won't redeploy the engine.

## Starknet: swaps through AVNU (2026-10-12)

The build pack's Phase 2, "Starknet native". `/starknet` (`pages/StarknetPage.tsx`, code in `src/arcdex/starknet/`), in More, the drawer and the sitemap.
- **Verified first, as the pack asks** (docs.avnu.fi and live answers, 2026-10-12):
  - **AVNU's API is v3:** quotes at `/swap/v3/quotes`, calls at `/swap/v3/build`.
  - **The Exchange is `0x0427…3b0f`**, the only contract a swap may approve or call (`AVNU_EXCHANGE`).
  - **The integrator fee must be sent in hex.** The live API refuses "100" ("integratorFees must start with 0x"), though its docs show "30".
  - **The wallet API** (starknet-io/types-js `wallet-api`): `wallet_requestAccounts`, `wallet_requestChainId`, `wallet_switchStarknetChain`, `wallet_addInvokeTransaction`.
- **Testnet first, where it can be:** AVNU's Sepolia API has no liquidity sources and no tokens (`/swap/v3/sources` and `/v1/starknet/tokens` both empty).
  - So swaps are quoted on mainnet, and **sending them is off until the owner sets `VITE_STARKNET_SWAPS=on`**. Quotes, routes and balances still show.
  - **"Check your wallet on testnet"** signs a 0 STRK transfer to yourself on Sepolia and follows it to its receipt: the pack's "signed testnet transaction". It works with the switch off.
- **No starknet.js:** wallets are the injected `window.starknet_*` objects (Ready/Argent X, Braavos) speaking the wallet API.
  - Reads are plain JSON-RPC (`starknet/rpc.ts`) to PublicNode, then dRPC, then ZAN (Lava, Blast and Nethermind's free RPC are discontinued). All three allow browser origins.
  - Selectors are Starknet's keccak through viem (`starknet/felt.ts`), checked against their well-known values.
- **Checked before the wallet sees anything (`starknet/avnu.ts`):**
  - **The quote:** the chain, both tokens, the amount, the fee asked for, routes adding up to the whole amount.
  - **The build:** at most two calls.
    - The approval: exactly the amount, on the sell token, to the Exchange.
    - Then the Exchange's `multi_route_swap`: the tokens and amounts as quoted, a minimum within the slippage chosen, the trader as beneficiary, the fee rate and recipient as configured.
  - **Price impact** (AVNU's, in bps, negative a loss): 50%+ is refused and 15%+ needs a tick.
  - **Right before signing:** a fresh quote. It stops if it pays 3% less than the one shown.
  - **After signing:** the receipt is polled every 2 seconds for up to 3 minutes, with Voyager links.
- **What the page shows:** amounts, rate, minimum received, price impact, slippage (0.5/1/2%), the route ("JediSwap → Ekubo 100%": a multi-hop route is its first hop with the next ones nested), AVNU's 0.1%, ARCDEX's fee, the network fee, the quote's age, the approval and both token addresses.
- **Tokens:** AVNU's verified list (76), busiest first. A "verified" token whose ticker has control characters in it is left out.
- **ARCDEX's fee:** none by default. ARCDEX's fee wallet is an EVM address, which Starknet can't pay.
  - With `VITE_STARKNET_FEE_RECIPIENT` (a Starknet address) and `VITE_STARKNET_FEE_BPS` (1–200) set, it's AVNU's integrator fee, paid on-chain in the swap.
- **`/routes`:** a Starknet group, with AVNU and Starknet's RPC in the health checks. "Starknet" left the not-supported list; moving money to or from Starknet replaced it.
- **Tests:**
  - `bun scripts/test-starknet.ts`, offline on real answers (`scripts/fixtures/avnu.json`, from `bun scripts/capture-avnu.ts`).
    - It covers selectors and u256, quotes and builds passing, and 8 tampered quotes and 20 tampered builds refused, among them an extra call slipped in before the swap and a hidden fee rate.
    - It also covers the price-impact rule and the wallet API calls. 16 of 16 planted bugs failed it.
  - `bun scripts/check-avnu.ts`, live on mainnet with nothing sent:
    - It finds an account holding STRK and quotes and builds 10 STRK → ETH for it, both through the checks.
    - It simulates the exact transaction from that account (`starknet_simulateTransactions`, signature and fee skipped): it pays exactly 10 STRK and receives at least the minimum.
    - A minimum the route can't meet is refused by AVNU's contract. It passed on a single-hop and a multi-hop route.
- **Checked in the browser** (local dev):
  - Live quotes and their details; the token picker; a 375px phone with no sideways scroll; `/routes`.
  - With swaps switched on locally and a test wallet injected (it presents a real funded mainnet account and simulates instead of signing): connecting, on-chain balances, and Swap.
    - Swap ran a fresh quote and the checked build, then `wallet_addInvokeTransaction` with the approval and the swap.
    - The test wallet's mainnet simulation of exactly those calls succeeded.
- **Not done:** a real signed transaction (the owner's first, with their wallet: the Sepolia check first); bridging to or from Starknet; AVNU's DCA and paymaster (the pack: only after review).
- **Owner steps:**
  1. With a Starknet wallet, run "Send a 0 STRK test transaction" on `/starknet` (Sepolia STRK from faucet.starknet.io).
  2. When ready, set `VITE_STARKNET_SWAPS=on` in Netlify (`arcsense-app`) and redeploy. Try a small swap first.
  3. Optionally, a Starknet address for ARCDEX's fee (`VITE_STARKNET_FEE_RECIPIENT`, `VITE_STARKNET_FEE_BPS`).
- Every new string is in all six dictionaries (59).

## After a deploy: pages left open, and pages that fail (2026-10-12)

The build pack's production-readiness phase.
- **Why:** Netlify deploys are atomic, so a new build's code files have new names and the old ones are gone. A page left open asked for the old name the first time someone opened a part of the app it hadn't loaded yet. Netlify's catch-all rewrite answers that with the HTML page, the import failed, and with no error boundary the whole app went blank.
- **Now (`lib/chunkReload.ts`):** such a failure reloads the page once, which loads the new version.
  - It's caught three ways: Vite's `vite:preloadError`, the entry imports in `main.tsx`, and the page boundary below.
  - At most one reload in 30 seconds, so a file that's really missing can't loop.
- **The page boundary (`components/PageErrorBoundary.tsx`):** wraps the app's pages (reset when the path changes) and the price-alert watcher (silently).
  - A page that throws shows what happened, with Reload and Go to Markets; the rest of the app keeps working.
  - A missing file within the 30 seconds says "ARCDEX was just updated".
- **Checked** on the production build (`vite preview`, the `arcdex-build-preview` launch config, now run through bun):
  - With the Routes page's file removed, opening Routes from Markets reloaded once, then showed the panel.
  - With the file back, Reload opened the page.
- **Tests:** `bun scripts/test-chunk-reload.ts`: each browser's wording of the failure, and ordinary errors left alone.
- Every new string is in all six dictionaries (7).

## The trading terminal, in motion.gift's layout (2026-10-12)

Owner: "a trading terminal like motion.gift, with all the features that we have; remove the features that don't fit the new direction; the design and the UI resembling motion.gift, plus data and RPC fast for all chains and assets; motion has no prediction or futures market: that is our advantage." motion.gift was toured in Chrome (read-only) for its layout, palette and behaviour.

- **Where things are now:**
  - `/` opens the Trenches on the chain last picked; `/arc`, `/robinhood`, `/solana` and `/bnb` open a chain's (`lib/router.ts`). `/app`, `/markets` and `/trenches` open the last chain, and `/launchpad` opens Arc's. The old home page is at `/about` (`src/main.tsx`).
  - **Removed:** the Markets pages (`pages/Terminal.tsx`, `RobinhoodMarkets.tsx`, `SolanaMarkets.tsx`, `BscMarkets.tsx`), `CoinBoard`, `MobileHome`, `FoundOnArc`, `Rails` (the side panels and ticker bar) and `SpotPanels`.
  - **Out of the menus:** Feed, the spot leaderboard, Autotrade and the launchpad. Their pages still open by link, and the account menu keeps Profile, Transfers, Rewards and Clans.
- **Theme (`lib/theme.ts`, the palettes at the top of `arcdex.css`, `terminal.css`):**
  - motion's light palette by default (page `#f3f4f0`, white panels, ink `#0d1410`, green `#0a8f4f`) and its dark one (`#0a0f0c`, mint `#00ec97`), in Geist.
  - The moon button switches. The choice is kept (`arcdex:theme`) and set before the page paints (inline script in `index.html`); charts follow (`lib/chartStyle.ts` `chartTheme`).
  - Text on the accent is `--on-accent` (white on light, dark on mint), on amber `--on-amber`. White text on the dark theme's mint is unreadable, so buttons in the trade forms, share bars and leaderboard use them.
- **Top bar (`components/NavBar.tsx`):** Trenches · Futures · Predict · Portfolio · Swap · Bridge, with Futures and Predict in green (what motion doesn't have). Then the search ("Search name or CA", `/` to focus), the chain menu (chains, Starknet, RPC settings with its speed test), the alerts bell and Log in.
- **Status bar (`components/StatusBar.tsx`):** Positions, Alerts, Watchlist and Explorer, then BTC, ETH, SOL and BNB perpetuals and $ARCDEX, live. Then the chain's RPC: its answer time, Fast / OK / Slow, and the node in use (a click opens RPC settings). Then frames per second, Routes and About.
- **The Trenches (`pages/Trenches.tsx`, `lib/trenches.ts`, `components/TrenchLane.tsx`, `TrenchRow.tsx`, `TrenchModals.tsx`):**
  - The bar: chain tabs (ARC, HOOD, SOL, BNB), the quick-buy amount, Arc's slippage (1 / 3 / 5 / 10%), Watchlist, live status (trades a minute, block or slot), $ARCDEX's price, Customize, % MC and the count.
  - **Lanes:** New (under an hour, newest first); Almost bonded (near bond closest first, then the rest on their curve); Migrated (off the curve or launched into a pool, youngest first). Each lane has its own quick-buy preset (P1–P3), a beep for new coins, and filters: keywords in and out, launchpads, market cap, liquidity, trades, age and bonding %, for one lane or all.
  - **Rows, as motion's:**
    - left: the picture in a ring that fills along the curve;
    - middle: ticker, name, copy, star, then the tags (Official, OG, Duplicate, quote, BC %, migrated, launchpad), then age, X link and search;
    - right: volume, market cap (or % of the curve), liquidity, trades and the buy/sell bar;
    - underneath: holders (or wallets trading), the safety rating, the 1h and 24h moves, the launcher's record, and the quick-buy button.
    - Rows flash on trades, and a lane holds still under the mouse.
  - **Customize:** metrics size, image shape, bonding ring, button size, pause on hover, MC or % in Almost bonded, Arc's slippage, Fresh launches in New, and the listing rules (Hide them / Show everything).
  - **Phones:** one lane at a time behind tabs, and a tab bar (Trenches, Futures, Predict, Portfolio, More).
- **The listing rules still decide what shows (`shownInLanes` in `lib/trenches.ts`):** $15K of market cap and not rugged, then the safety standard; $ARCDEX always.
  - **For the owner to confirm:** "Fresh launches in New" (on by default) shows coins under an hour old in New below $15K, unless rugged or rated Danger. Every launch starts under $15K, so without it New was empty. It's a switch in Customize.
  - The note above the lanes counts every coin left out, which is exactly what "Show everything" brings back (269 on Arc when checked). Before, coins under $15K weren't counted, though the note named them.
- **Quick buy:** a row's button opens the coin page with the form filled in (the amount, and on Arc the slippage). The trader still presses Buy, and every check runs as before: simulation, exact approvals, the price guard.
  - motion's Fast / Turbo / Eco speeds aren't copied. Arc's blocks were measured about 2% full, so paying more gas buys no speed; the presets set slippage instead.
- **Coin pages (`components/TokenLayout.tsx`):** every chain's coin page on desktop, in motion's layout.
  - Left: the header (picture, ticker, tags, links, market cap, price, liquidity, 24h volume, holders, top 10, supply, pools), the chart, and the trades and holders tabs.
  - Right: the 5M / 1H / 6H / 24H moves, the day's flow (volume, buys, sells, buy share), the trade form and the coin's checks.
  - Phones keep each page's own layout.
  - On Arc, when GeckoTerminal lists no pool for a coin, the engine's numbers fill the header, refreshed every 15s.
- **RPC (`lib/rpcSettings.ts`, `components/RpcSettings.tsx`):** each chain's reads (balances, quotes, simulations) go through its nodes in order.
  - **Nodes:**
    - Arc: the dedicated node, Blockdaemon, Arc's public RPC, Beam, dRPC.
    - Robinhood Chain: its own RPC, then PublicNode.
    - Solana: PublicNode.
    - BNB Chain: PublicNode, then BNB Chain's own.
  - **Failover:** a node that throttles, errors or times out is skipped for 30 seconds and the next answers the same request. A revert is an answer and is never asked of another node. The dedicated Arc node keeps its own rules (`lib/rpc.ts`).
  - **RPC settings (chain menu):** each node's latency, call time and distance from the head, measured from this browser (Test all), and Use first. Up to two nodes of your own: HTTPS, from a known provider only, because a node can lie about balances and simulations.
  - **Not changed:** transactions are sent as before (a fallback could send one twice), and the live trade feeds keep their tested endpoints.
  - The status bar reads the head every 3 seconds from the first node that isn't the dedicated one (paid by the call).
- **Futures P&L cards (`components/FuturesShare.tsx`, `renderFuturesCard` in `lib/shareCard.ts`):** Share on every futures position, live or paper. The card shows the market, side, leverage, ROE, entry, mark and P&L, and PAPER TRADING on paper ones. The share bar reads on both themes.
- **Tests:**
  - `bun scripts/test-trenches.ts`: the listing rules, lanes, filters, settings and numbers. 14 of 14 planted bugs failed it.
  - `bun scripts/test-rpc-settings.ts`: which nodes can be added, their order, failover (viem reads and plain JSON-RPC), reverts and the speed test. 12 of 12 planted bugs failed it.
  - Updated for the new routes: `test-robinhood`, `test-solana`, `test-bsc`.
  - `test-launchpads` now expects the list build's order since 2026-10-05 ("Arc's top coins read second"). It was already failing on the commit before this one.
- **Checked in Chrome** (local dev against the live engine):
  - Arc's and Solana's Trenches in both themes.
  - A quick buy from Arc's Trenches, opening the form with $5 and 3%.
  - Arc, Robinhood Chain and Solana coin pages.
  - Futures, predictions, portfolio, swap and bridge in the light theme.
  - A paper position's share card in both themes; the test position was closed and the paper account reset after.
  - 375px phones with no sideways scroll.
  - The production build loads.
- **Every new string is in all six dictionaries** (111).
- **Not done yet:**
  - motion's wallet Tracker.
  - The older coin pages (`CurveTokenPage` for ARCDEX's own launchpad coins, `TokenPage`) keep the previous look.
  - Paper trading and price alerts still live in one browser.

## Alchemy RPC, fastest node first, and Railway deploys (2026-10-12)

Owner: "I have provided you with Alchemy endpoints for the chains we support, to be faster"; "Railway is not deploying".
- **Alchemy through the site (`netlify/edge-functions/rpc.ts`, `/rpc/<chain>`):** Arc, Robinhood Chain, BNB Chain, Solana and Starknet (spec 0.10; Alchemy's 0.8 path answers 503).
  - The key is a Netlify secret, `ALCHEMY_API_KEY`, never in the page or the repo. **Owner step:** add it in Netlify (`arcsense-app` → environment variables, secret) and redeploy. Until then the function answers 503 `x-arcdex-rpc: unconfigured` and pages read through the public nodes, as before.
  - Only the site's own pages, and only read and simulation methods (plus Solana's `sendTransaction`). No EVM sends and no `eth_getLogs` (Alchemy's free plan serves 10-block ranges); the page skips Alchemy for those.
  - Local dev: `ALCHEMY_API_KEY` and `VITE_ALCHEMY=on` in `.env.development.local` (gitignored); `vite.config.ts` proxies `/rpc`.
- **Fastest first (`lib/rpcSettings.ts`):** each browser measures every node of a chain (a head read, every 2 minutes while the chain is in use) and reads through the fastest one that is up to date. A node that hasn't answered yet is never first, so Alchemy leads only once it has answered. Pinning, own nodes and failover are unchanged.
  - The status bar shows the real time of reads through the node in use. Its block number never polls the paid nodes.
  - Measured from the owner's region (2026-10-12, median of 7): Alchemy 175 ms vs 225 (Robinhood Chain), 155 vs 230 (BNB Chain), 159 vs 230 (Solana); on Arc, Arc's public RPC was faster (195 vs 239). Starknet's Alchemy node answered in 0.7–2 s, so it is Starknet's last fallback.
  - Found by the new test and fixed: when every node was stepping aside, the one that answered stayed marked as failing.
- **Railway:** the engine's last deploy was 2026-10-06. The service's Watch Paths held five file names joined by commas in one entry, plus `railway.tom`. Now `/engine/**`, `/api/**`, `/railway.toml`. The latest commit was deployed from the dashboard and is healthy.
  - GitHub pushes didn't reach Railway on 2026-10-12. They do again: since 2026-10-15 GitHub's deployment records show Railway deploying every merge to `main` (`railway-app[bot]`, environment `arcdex / production`). A variable changed on Railway redeploys the service too.
- **Tests:** `bun scripts/test-rpc-settings.ts` (ordering, Alchemy's methods, unconfigured, failover, the edge function: same-origin, methods, batches, size, the key never echoed).

## The chart, framed by the coin's own trading (2026-10-16)

Owner: "the chart for my app is messy". Seen on the live spot page: $ARCDEX (a few trades a day) opened on 15s bars, the chart library squeezed out the hours with no bar, and the time axis jumped (4:45, 18:52, 18:50, 5, 6, 10…) under a jagged line.
- **Opening timeframe (`lib/chartFrame.ts` `pickOpenRes`):** the finest of 15s, 1m, 5m, 15m, 1H, 4H whose last 120 bars hold 40+ of the coin's trades (about one every three bars), else 4H. Picked from the trades the page has read; for 8 seconds after a coin opens the pick may only get finer (older trades still arriving), then it holds. A timeframe someone picks holds while the coin is open. This replaces "every coin opens on 15s" (round 8): busy coins still open on 15s.
- **Even time (`fillGaps`):** every bar between trades is drawn flat at the last close (no volume), up to the current bar, which a clock adds as time passes. At most ~3,000–3,500 bars, the window moving in 500-bar steps so the first bar moves rarely (a moving first bar would redraw the chart on every new bar).
- **Market cap first** (as fomo and GMGN), wherever the coin has a supply; Price is one click.
- **The overlay checkboxes** (Trades, My swaps, Thesis, Friends only, Min size) moved into a ⚙ menu beside Indicators.
- **Checked** in the production build against the live engine: FTR (766 trades a day) opened on 1m with an even 15-minute axis; $ARCDEX on 4H with its whole history since launch.
- **Tests:** `bun scripts/test-chart-frame.ts` (in CI).
- **Low-cap coins, every chain (2026-10-17, owner: "on coins that have low market cap the chart, either line or candles, is messy; fix it for all in Trenches").** What was found, coin by coin:
  - **Arc (ELON):** one bar near $0 squashed the price axis, so the line ran flat along the top.
  - **Any young coin:** under 40 trades opened on 4H (`pickOpenRes`), so a coin minutes old drew one or two huge candles. Candle view drew a flat dash for every bar no one traded in.
  - **Robinhood Chain (Pons coins):** GeckoTerminal names native ETH `0xeeee…eeee`, which the page couldn't price or size. So it never read the curve, and the chart sat on two 15-minute bars. The reader didn't know a Pons curve's events either.
  - **Solana and BNB Chain (coins GeckoTerminal doesn't list yet):** the header read "?", and Solana trades had no dollar price whenever GeckoTerminal's SOL price was throttled, so the chart stayed empty.
- **What changed:**
  - **Bad prints (`cleanCandles` in `lib/chartFrame.ts`):** a bar more than 5× off both bars beside it (`SPIKE_X`), while they agree with each other, is drawn at the bar before it. The bar after it opens there. Up to 3 leading bars more than 100× off the series' median (`LEAD_X`: a pool's opening tick) are dropped. Wicks past 3× the body are cut (`WICK_X`). A real pump or rug moves the bars after it too, so it stays, and the last bar is never touched.
  - **Opening timeframe:** a young coin (every trade read inside the window) needs 5 trades (`OPEN_MIN_YOUNG`) and one every three bars since its first. With the coin's launch time (`PriceChart` `launchedAt`, from the Solana, BNB Chain and Robinhood pages), the finest timeframe whose 120 bars hold its whole life will do: a coin 2 minutes old with one trade opens on 15s, one 20 hours old on 15m. Busy coins still open on 15s.
  - **Candles leave empty slots:** a bar no one traded in (`Candle.fill`, from `fillGaps`) is drawn as whitespace in candle view; the line still runs through it, and time stays even.
  - **Pons curves (`api/rhSwaps.ts`):** `PONS_BUY` / `PONS_SELL` on the curve's address, decoded as the engine does (the trader is the maker). `0xeeee…eeee` is ETH. A curve opened before GeckoTerminal lists it is known by its `realQuoteReserve()` answer (`rhIsPonsCurve`) and read against ETH.
  - **Solana's SOL price:** Hyperliquid's SOL mid when GeckoTerminal doesn't answer (`solUsd`). A pool GeckoTerminal doesn't list is read as SOL-quoted; a wrong guess reads no trades.
  - **Coins GeckoTerminal doesn't list (Solana, BNB Chain):** the page takes the engine's launch record, the Trenches row it came from (`trenchLaunch` in `api/trenchFeed.ts`, the chain's snapshot at most every 15s). That gives the name, launchpad, curve, market cap and supply.
- **Checked in Chrome** (local dev against the live engine): ELON on Arc (line and candles, no squashed axis); OILCEO, a Pons coin on Robinhood Chain (15s, live, every curve trade seconds old, where it had two 15m bars); LMAO on Solana and FTA on BNB Chain, minutes old (named, curve progress, a 15s chart from launch).
- **Tests:** `test-chart-frame.ts` (bad prints, young coins, launch times, empty slots), `test-robinhood.ts` (a recorded Pons buy and sale decoded).

## Buying from Ethereum, Base or Arbitrum, no Arc needed (2026-10-16)

Owner: "the limitation of having to be on Arc to trade". A trader holding USDC or ETH on Ethereum, Base or Arbitrum buys a coin on Arc, BNB Chain or Robinhood Chain in one signature on the chain the money is on; the coin lands at the same address on the coin's chain in about a second. No bridge first, no switching the wallet to Arc.
- **Route (`lib/relayQuote.ts` side `xevm`, `lib/payChains.ts`):** Relay. Its depository is the same contract at the same address (`0x4cd0…bc31`) on Ethereum, Base, Arbitrum and Arc (same code size on all four, checked 2026-10-16). USDC: an approval of exactly the amount to it, then `depositErc20(trader, USDC, amount, id)`. ETH: `depositNative(trader, id)` with exactly the amount. With no gas on the coin's chain, $0.50 of it is added (Relay's top-up), as for Solana wallets.
- **Checks (a quote is refused unless it's exactly the trade asked for):** a pay chain and its own USDC or ETH, a coin chain ARCDEX trades, the trader as sender and recipient, the coin and amount, Relay's depository only, the deposit word by word (depositor, token, amount; ETH's value exactly the amount), an exact approval, ARCDEX's fee, no gas top-up not asked for, Relay's order paying only the trader. The price guard values ETH from Robinhood Chain's WETH/USDG pool (else Relay's own value), the coin at its market price. The call is simulated from the trader before signing. The trade switch's venue is the coin's chain.
- **Fee:** ARCDEX's 0.5% as Relay's app fee (`SPOT_FEE_BPS`), accruing at Relay for the fee wallet with the other Relay fees. Measured: $5 of Base USDC → $ARCDEX, Relay ~$0.04 and ARCDEX $0.025, about 1 second.
- **Where (`components/PayFromChain.tsx`):** "⇄ Pay from Ethereum, Base or Arbitrum" above the Solana card on Arc, BNB Chain and Robinhood Chain coin pages (in the phone sheet on Buy only) and the Swap page. It opens by itself when the wallet has under $1 of USDC on Arc, and picks the chain and currency the wallet holds most of. Before a wallet connects it quotes for a placeholder address that is never paid. The signing helpers (`lib/across.ts`) and `runRelayEvm` now take these chains; a wallet is switched to the pay chain by wagmi (all three are in its config).
- **Selling back (2026-10-17, `xevmout`):** the card's Sell side sells the coin where it is and pays USDC or ETH to the same address on Base, Arbitrum or Ethereum.
  - **The trade:** one signature on the coin's chain: an approval of exactly the amount to Relay's approval proxy (`RELAY_EVM.approvalProxy`), then the trade through it.
  - **Checks:** a pay-out chain and its own USDC or ETH, the trader as sender and recipient, the coin and amount, the call naming the trader, ARCDEX's fee, and Relay's order paying only the trader. The price guard values the coin at its market price against what comes out. The sale needs a little of the coin chain's gas; the form says so when there's none.
  - **The phone's Sell sheet** shows the card opened on Sell.
  - **Measured 2026-10-17:** 1,000,000 $ARCDEX → 5.11 USDC on Base, or 0.00211 ETH on Arbitrum, in about 2 seconds (4.3% price impact in $ARCDEX's thin pool).
- **Tests:** `bun scripts/test-xevm.ts` (in CI), on real quotes recorded by `bun scripts/capture-relay-xevm.ts` (quotes only): every route passing both ways, 24 tampered buys and 17 tampered sales refused; planting a missing depositor or token check fails it. `test-xsol`, `test-solana`, `test-bsc` and `test-robinhood` still pass.

## Faster buys: approval and swap back to back (2026-10-16)

Owner: "trading speed". A trading-wallet buy through ArcDexSwapRouter used to wait for its approval: the receipt, then until the node showed the allowance, and only then simulate and send the swap.
- **Now (`lib/fastBuy.ts`, `ArgusSwapWidget` submit):** the swap is simulated, and its gas measured, as though the approval had already landed, with a read-only override of Arc USDC's allowance. Then the approval and the swap are signed and sent back to back, and both receipts are awaited together.
  - **The slot:** Arc's USDC keeps allowances in Circle's FiatToken layout, `allowed` at base slot 10. It was found by reading overrides back on mainnet; Arc's nodes accept overrides on `eth_call` and `eth_estimateGas`.
  - **The second transaction** carries its own gas (the measured gas plus 30%), fees and chain id, so viem asks the node nothing it can't answer yet. Its nonce comes from the trading wallet's own count (`walletNonces`: one past the last broadcast).
- **Unchanged:** the approval is still exactly the amount, the swap still carries its minimum received, and the price-impact hold now runs before anything is signed. If the approval somehow failed, the swap would revert for want of allowance and cost only its gas.
- **Where:** trading-wallet buys paid in USDC through the router. External wallets confirm each transaction themselves, and sales, curves and native-USDC pools keep their own paths.
- **Tests:**
  - `bun scripts/test-fast-buy.ts` (in CI): the slot; the trading wallet's real client against a stand-in node still reporting the old count, giving consecutive nonces with nothing estimated or filled for the swap.
  - `bun scripts/check-fast-buy.ts` (live, nothing sent): a $1 $ARCDEX buy from an address that never approved the router is refused without the override and goes through with it (gas measured). One unit short is refused.

## Trenches: GMGN's 1h window, fomo's latest thesis (2026-10-16)

Owner: "adjust GMGN's UI and functionalities without changing our UX; combine with fomo's best features".
- **1h | 24h (GMGN's window), in the Trenches bar, Arc only for now:** each row's volume, trade count and buy/sell bar over the last hour or the day (`TrenchSettings.window`, 24h by default).
  - **Where the hour comes from:** the engine's activity feed (`/v1/tokens/active`, `vol1h`, `buys1h`, `sells1h`; `useArcMarket` `hourOf`), now asked for 300 coins, its most.
  - **A coin missing from the feed:** when the feed came back shorter than asked, every coin that traded in the hour is in it, so the missing coin shows zeros. When it's full, the missing coin shows dashes, never the day's numbers under the 1h label.
  - **Other chains:** their lists carry 24h numbers only, so they stay on 24h.
- **Latest thesis (fomo's column) (`lib/latestTheses.ts`):** a quiet line under any coin someone wrote a thesis on. It shows the newest thesis, its author and age, read once a minute for the whole page.
  - **What's left out:** moderation-hidden theses and banned wallets (`getTheses`), and wallets this trader muted.
  - **Layout:** an implicit third grid row under the middle and right columns, the full width on phones.
- **Tests:** `bun scripts/test-trenches.ts` (the default window, the newest thesis per coin).
- **Checked** in the production build against the live engine: UBI read $18 and 4 trades on 1h against $26.6K and 387 on 24h; ARGUS's thesis line sits under its row with nothing overlapping; a 390px phone with no sideways scroll.

## The wallet tracker (2026-10-16/17, GMGN's wallet tracking)

Owner: "adjust GMGN's UI and functionalities in our app". Follow any wallet on Arc, Robinhood Chain, Solana or BNB Chain and see its buys and sells as they happen.
- **The engine (`engine/src/trench/walletWatch.ts`, the `wallet` channel in `api/_marketProtocol.ts`, types in `api/_trenchProtocol.ts`):**
  - **What it sees:** every trade the Trenches' books read passes through `TrenchBook.onAnyTrade`. That covers Arc's whole stream, Solana's pump.fun and PumpSwap, four.meme and the listed PancakeSwap pools on BNB Chain, and the listed pools on Robinhood Chain.
  - **Topics:** one per wallet. An EVM address is one topic for Arc, Robinhood Chain and BNB Chain together (`wallet:evm:<lower>`); a Solana address keeps its case (`wallet:sol:<base58>`).
  - **When it works:** a trade goes out as `WTRADE` only while someone is subscribed (`wants(topic)`). A watched wallet's last 100 trades are kept from the first time it's watched (a subscription or a page view) until a day without watchers, 5,000 wallets at most.
  - **`GET /v1/wallet/<address>` (`WalletView`):** the wallet's record on each chain from the smart-wallet book (closed trades, share won, realized P&L, coins, open positions, smart or not) and its kept trades. For an EVM address it adds Arc's stored trades (`HistoryStore.walletTrades`, served by the `(wallet, ts)` index; the last 72 hours), named from the engine's launch records (`TrenchService.arcCoin`).
  - **Measured live (2026-10-17):** Solana trades by followed wallets arrived 8–16 seconds after they happened (the Solana feed's own delay).
- **The site:**
  - **`/tracker` and `/tracker/<address>` (`pages/TrackerPage.tsx`):** follow by address with a label, 50 wallets at most, kept in this browser (`lib/walletTracker.ts`, `arcdex:tracked:v1`).
    - Each wallet shows its record per chain, with copy, rename, alerts and remove.
    - The feed shows every followed wallet's trades, newest first, filtered by side, size or one wallet; a trade opens its coin's page on its chain.
    - A linked wallet not followed yet is shown with a Track button. The chain's smart wallets are suggested.
  - **Alerts (`components/WalletAlertWatcher.tsx`):** while ARCDEX is open on any page, a trade by a wallet with alerts on shows a notice. A system notification is added when the tab is hidden and notifications are allowed.
  - **By web push, with ARCDEX closed (2026-10-17):** once alerts by push are on in this browser (the 🔔 dialogs, `lib/push.ts`), every followed wallet with alerts on is handed to the engine as a `wallet` alert (`walletServerAlert`, mirrored by `components/PushSync.tsx`).
    - **The engine side (`engine/src/alerts/service.ts`):** the push service tells the wallet tracker which wallets it wants (`wantsWallet`). The tracker then keeps their trades and hands each one over (`onWalletTrade`, wired in `main.ts`), as it does for a page subscribed to the wallet.
    - **The notification:** the page's words in the visitor's language, with {side}, {usd}, {coin} and {chain} filled in by the engine. It opens the wallet's tracker page. At most one every 10 seconds per wallet (`PUSH.walletCooldownMs`), so a bot trading every second doesn't flood a phone.
    - **No doubles:** with push on, the page leaves the system notification to the engine.
    - **Tests:** `engine/test/pushAlerts.test.ts` (the alert's checks, firing on every chain with its words, size, side and the 10 seconds, the tracker handing over a wallet only an alert wants) and `scripts/test-push.ts` (the page's wallet alerts accepted by the engine, the longest ids an address makes).
  - **Track buttons:** on every trade in the Trenches' smart-money lane, and on trader profiles.
  - **Links:** Tracker in the top bar, Wallets in the status bar, and the phone's More sheet and drawer.
- **The engine refuses messages past 20 a second per connection (`WS_MAX_MSGS_PER_SEC`).** Subscribing to 57 wallets at once had 37 refused, and nothing retried them. The site's socket (`api/marketStream.ts`) now sends at most 15 a second (`SEND_RATE`), queueing the rest, reconnects included: 49 subscriptions, 49 accepted.
- **Tests:**
  - `engine/test/walletWatch.test.ts`: topics, the channel, keeping and pushing only watched wallets, the cap, idle cleanup, the service's view and Arc coin names. The engine suite: 809 pass.
  - `bun scripts/test-wallet-tracker.ts` (in CI): addresses, following and the limit, matching a trade to its wallet, coin pages, routes.
- **Checked** in the production build against the live engine:
  - a linked Arc wallet's 51 stored trades and its record;
  - following it and a Solana smart wallet, whose trades were kept from then on;
  - Track from the smart-money lane, with a notice two seconds later on another page;
  - a 390px phone with no sideways scroll.

## Menus: Admin in admins' browsers, Feed and Clans back (2026-10-17)

Owner: "I can't see admin features, copy trade and all that the previous build did".
- **Admin:** a 🛡 Admin link in the account menu and the drawer, shown only in a browser where an admin wallet has signed in to `/admin` before (`isKnownAdmin` in `lib/adminSession.ts`: up to 5 addresses in `arcdex:admin-wallets`), or is signed in now. It's a convenience, not a gate: `/admin` still needs the admin's signature, and visitors never see the link.
- **Feed and Clans** are back in the account menu, the drawer, the phone's More sheet and the status bar, beside the wallet tracker.
- **Desktop More menu (owner: "copy trade button not seen; some buttons are seen on phone but not on desktop"):**
  - **One list (`lib/navItems.ts` `useMoreItems`)** fills both the phone's More sheet and a More menu in the desktop top bar (`NavBar.tsx`). So a page added to one shows on both.
    - **What's in it:** Copy trading (with its flag), Swap, Bridge, Starknet, ARCDEX Algo, Top futures traders, Wallet tracker, Feed, Clans, $ARCDEX burn and Supported routes; Admin for admins.
  - **The top bar** also has a Copy link while copying's flag is on.
  - **Narrow screens:** the link strip used to scroll sideways with no scrollbar, so Bridge (and at 920px Swap too) sat out of sight. Now Swap and Bridge drop out at 1360px and Tracker at 1100px (`fold`). All three are in More.
  - **Checked** at 1440, 1280, 1100, 1000 and 920px: no link cut off, More always there, no sideways scroll.

## Copy trading from the user's own wallet (2026-10-17)

Owner: "copy trade" is missing; asked how it should work, the owner chose **from the user's own wallet**, non-custodial. It replaces the engine-held copy wallets of Phase 7 (switched off on 2026-10-16: "I don't want ARCDEX to hold users' copy trade wallets"); `pages/CopyPage.tsx` is gone, and `/copy` opens the new page. Nothing here promises a profit.

- **How it works:** while ARCDEX is open in a tab, the built-in trading wallet (it signs locally, with no pop-ups) copies the Arc trades of the wallets it follows, under the follower's rules. The money never leaves the follower's own wallet, and ARCDEX holds nothing. With every ARCDEX tab closed, nothing is copied.
  - **The feed:** the wallet tracker's live channel (`lib/walletTracker.ts` `onWalletTrades`). Each trade now carries its pool (`WalletTradeWire.p`, from `FeedTrade.pool` in `engine/src/trench/book.ts`), so a copy trades in the same pool as the leader.
  - **The runner (`components/CopyRunner.tsx`):** mounted in `App.tsx` while copying is on. Trades are copied one at a time. One tab copies at a time (a lease in `arcdex:copy:lease`, renewed every 2s), so two open tabs never copy a trade twice. A notice shows each filled or failed copy; skips go to the log only.
  - **Only for the trading wallet:** an external wallet would ask its owner to confirm every copy.
- **A buy (`lib/copyTrade.ts` `copyBuy`):**
  - **Size (`planBuy`):** a fixed amount, or the leader's own size up to the rule's most ($1–$500). Never past the day's budget (default $50, at most $5,000, counted from 00:00 UTC), or what the wallet can spend after a $0.30 gas reserve. Under $1, skipped.
  - **Fresh:** a leader's trade over a minute old when it reaches the browser isn't copied.
  - **Rating:** as the Trenches rate the coin (`ratingOf`): the engine's scan where it has one (`/v1/safety`, waited on up to ~6s), else the coin's market data (`tokenRisk` from this browser's market list, else the engine's live numbers). Danger never; "Safe coins only" skips Risky; a coin with neither isn't copied.
  - **Route:** the leader's pool. Through ArcDexSwapRouter for v4 and v3 pools against USDC or ARGUS, exactly as the swap widget calls it (`lib/routerCalls.ts`, now shared). Through Uniswap's Universal Router for a native-USDC v4 pool, with ARCDEX's fee and the referrer's share as `submitNative` pays them (`sharesFor`; no approval: the USDC goes in as value). Coins on a launchpad's curve aren't copied yet.
  - **Before signing:** the trade switch (`assertTradingOn('arc')`). The exact swap is simulated (router routes as though the exact approval had landed, `lib/fastBuy.ts`). Its price, ARCDEX's fee aside, must be no worse than the leader's by more than the rule's slippage (`priceAllows`, 0.5–15%, 3% by default). The minimum received is set from the simulation. `stillOn` (the flag, the master switch, the rule) is asked again before each transaction.
  - **Sending:** an approval of exactly the amount and the swap, back to back, as the fast buy does.
  - **A dry pool:** a pool with no liquidity at its price is a skip, not a failure (`dryPool`: the V4Quoter's `NotEnoughLiquidity` inside `UnexpectedRevertBytes`). On 2026-10-17, 11 of the 22 most active Arc coins were such pools: their only position had just been withdrawn.
- **A sale (`copySell`):** when a leader sells, the same share of the coins copied from that leader is sold (`sellAmount`: the share of its holding it sold, read from the chain; all of them once it has 1% or less left). Coins that came from elsewhere are never sold. Router sales approve exactly the amount; native-pool sales go through Permit2 (exact amounts, 30 minutes). "Copy sells" can be turned off per leader.
- **Kept in this browser:** the settings (`arcdex:copy:v1`, `lib/copySettings.ts`, small so the app's shell can read it), the coins copied per leader (`arcdex:copy-lots:v1:<wallet>`) and the log of the last 200 copies, skips and failures, with why (`arcdex:copy-log:v1:<wallet>`). Reasons are kept as English keys with their numbers apart (`whyVars`), so the log reads in the viewer's language.
- **The page (`pages/CopyTradePage.tsx`, `/copy`, `/copy/<leader>`):**
  - Start or stop all copying, with the daily budget and what it has spent today.
  - The risks, to read and tick once before the first start: losses are copied too, copies come later at another price, the wallet signs by itself, only Arc pools for now, no advice.
  - Leaders: add an Arc wallet (it's followed in the wallet tracker too), up to 20, each with its size, slippage, coin safety, copy sells and pause. Suggestions come from followed wallets and Arc's smart wallets.
  - The coins copied, and the activity log with explorer links.
  - Linked from trader profiles (Copy), the drawer and the phone's More sheet.
- **The flag `walletCopy`** (on; `/admin` → Flags turns it off for everyone). The old `copyTrading` flag stays for the engine's switched-off copy wallets.
- **Tests:**
  - `bun scripts/test-copy-trade.ts` (in CI, offline, 40 checks): sizing and the budget, the safety and fee-aware price checks, proportional sales, the dry-pool revert (recorded from mainnet), the rules' bounds, storage.
  - `VITE_ARCDEX_WS_URL=wss://arcdex-engine-production.up.railway.app/ws bun scripts/check-copy-trade.ts` (live, nothing sent): recent real buys from the engine, each routed, rated and simulated as a $1 copy from an address holding USDC. On 2026-10-17:
    - 19 coins routed and rated, 12 simulated;
    - router copies came within 0–1.2% of the leader's price, fee aside;
    - MAGA was copied through the Universal Router at 1.1%;
    - FAZE, AF, SOLD and STULTUS, the deepest native-USDC pools, simulated through Universal Router 2.1.2.
  - `engine/test/walletWatch.test.ts`: the pool on each pushed trade.
- **Checked in the production build** against the live engine, with a throwaway, unfunded trading wallet and the six busiest Arc wallets as leaders:
  - their real trades reached the copier 0.3–0.9 s after they happened;
  - buys were skipped ("not enough USDC"), and sales of coins never copied were skipped too; nothing was sent;
  - an invalid address was refused, and Arc's smart wallets were suggested;
  - typed amounts were saved within bounds when the field was left;
  - the reasons read in French;
  - a reload left the wallet locked: "Copying is paused until your trading wallet is unlocked", with Stop still there;
  - Stop worked, the phone's More sheet links the page, and a 390px phone had no sideways scroll.
  - **Found and fixed on the way:**
    - Coins the engine has no launch record for arrive without a ticker; it's now read from the coin's contract.
    - Number fields clamped on every keystroke (typing 0.5 jumped to the floor).
- **Not checked:** a real funded copy (the owner's first).

## Against GMGN and fomo: landing, Privy log-in, one menu, analytics, Robinhood launches (2026-10-17)

Owner: "compare GMGN and fomo, implement the best; our latency is slow, Robinhood coins especially; an analytics page (users logged in, trading, volume, fees) and an admin to monitor the money; from our URL a landing page, Log in to Privy, the wallet made, then trade; remove repeated buttons". The comparison, the measurements from the owner's connection in Dar es Salaam and the owner's next steps: `docs/COMPETITORS-2026-10-17.md`.

- **The first screen (`lib/returning.ts`, `src/main.tsx`, `index.html`'s boot script):**
  - `/` is the landing page for a visitor who has never signed in here, and the Trenches for one who has (the key `arcdex:returning`, set by `App.tsx` whenever a wallet is in use, cleared on Sign out / Disconnect). A returning trader's `/` becomes `/trenches` before the app starts. `/about` is always the landing page.
  - The boot script sets `data-boot="ld"` for the landing page, which hides the app frame. Its CSP hash changed with it.
  - `pageToPath({ name: 'terminal' })` is `/trenches` now (was `/`).
- **Log in (`ConnectWallet.tsx` `logIn`, `openConnectModal`):** every "Log in" and "Connect wallet" prompt opens Privy's sign-in directly. The wallet-app list (`openWalletChooser`) opens only where Privy isn't on or couldn't be reached; a sign-in the person closed does nothing.
  - **The landing page:** "Log in" in its top bar, "Log in and start trading" in the hero and the closing section (`/trenches?login=1`), "Explore markets" (`/trenches`), and a quiet "Use MetaMask, Phantom or another wallet app instead" (`/trenches?connect=wallet`). `App.tsx` reads both, takes them out of the address bar and opens the right window.
  - **After a first sign-in in this browser** (`arcdex:welcomed`) the deposit window opens titled "Fund your wallet", with "✓ Your wallet is ready" (`DepositModal` `welcome`, the `OPEN_DEPOSIT` event).
- **Every page in one place (`lib/navItems.ts`):**
  - Top bar: Trenches, Futures, Predict, Portfolio, Swap, Bridge (`PRIMARY`), then More (`MORE_ITEMS`: Copy trading with its flag, Wallet tracker, Top futures traders, Feed, Clans, ARCDEX Algo, Starknet, $ARCDEX burn, Supported routes). Swap and Bridge show in More only once their links drop out (≤1360px, `fold-wide-in`).
  - Phones: the tab bar and its More sheet (`allPages`); the ☰ drawer is for 768–900px only, from the same list. The burger is hidden on phones.
  - Account menu: profile, account, settings, withdraw, transfers, rewards, Admin (admins' browsers), support, sign out. Portfolio, Feed, Clans and Language left it; the Settings window's Language tab too (the top bar's EN is the one picker). The logged-out language select beside Log in is gone.
  - Network menu: the chains only (Starknet moved to More; RPC settings open from the status line's speed, and More on phones).
  - Status line: Explorer, the live prices, the RPC speed, FPS and About. Its Positions, Alerts, Watchlist, Wallets, Feed, Clans and Routes links are gone (each has its place above).
- **Caching (`netlify.toml`):** `/assets/*` is `public, max-age=31536000, immutable` (it was `max-age=0, must-revalidate`, so every visit asked for every file again). A missing `/assets/*` file is a 404, not the app's HTML, so a page left open across a deploy reloads at once.
- **Analytics (`engine/src/analytics.ts`, `/admin` → Analytics, the panel's first tab):**
  - **Sign-ins:** the site sends each wallet in use once per page load (`lib/analytics.ts` `reportSignin`: Privy, wallet app, trading wallet or Solana wallet). `POST /v1/analytics/signin`; 30 new wallets an hour per IP. Stored in `arcdex_users`.
  - **Trades:** every trade form reports its trade after it goes through (`reportTrade`: chain, venue, side, dollars, ARCDEX's fee, transaction). Arc's swap, curve and Universal Router routes, the launchpad, Solana (Jupiter and Relay), BNB Chain (Relay and four.meme), Robinhood Chain (Across), paying with SOL, paying from Ethereum/Base/Arbitrum, and copy trades. `POST /v1/analytics/trade`; 240 an hour per IP; stored in `arcdex_site_trades`.
  - **Checked on the chain:** every 15 seconds, pending trades are looked up on their own chain (`verifyTrade`: an EVM receipt that succeeded and was sent by that wallet; a Solana transaction without error, signed by it). Only those count. Not found in 20 minutes: unverifiable. Hyperliquid and Starknet aren't looked up.
  - **ARCDEX's router trades** come from the trade book (Phase 6), read from the chain; a trade both sent and read counts once.
  - **Fees** are the fee ledger's (received or accrued). **Visitors** are the traffic counter's.
  - **`GET /v1/admin/analytics?days=`** (admin session): users (total, new, active, by sign-in kind), traders, trades and volume (today, 7 and 30 days, by chain and venue), fees (by source), the funnel (visitors → signed in → traded), the checks, a day-by-day series, top traders and the latest trades. The view (`components/AdminAnalytics.tsx`) shows them with bars per day and reloads every minute. `ANALYTICS=off` stops it.
  - Tests: `engine/test/analytics.test.ts`.
- **Robinhood Chain launches from the chain (`engine/src/trench/hoodLaunches.ts`, `hood.ts`):** before, new Robinhood coins reached the Trenches only from the list, read about every 6 minutes: the New lane showed coins 5–16 minutes old while GMGN's showed 46 s. Now the Robinhood feed's one-second poll also reads:
  - **Pons:** its launcher `0x7ed5…ec7e` logs each launch (coin, curve, creator, the 4.2 ETH graduation threshold); about 25 an hour. Each curve's buys and sales (`PONS_BUY`, `PONS_SELL`) are read too, for coins launched while watching and for the list's `pons-v2` curves (which never ticked before). Progress is the curve's ETH against its threshold, read from `realQuoteReserve()` at most every 5 s.
  - **Clanker and Bankr:** a v4 pool initialized with Clanker's hook `0x48b8…e8cc` or Bankr's `0x4e34…a544` against ETH, WETH or USDG, for a coin minted in that transaction or in the last ~10 minutes (Bankr's hook also opens pools for old coins: 480 of 488 seen). The opening price from the pool's starting price only when it gives a launch-sized market cap; otherwise the first trade sets it.
  - Each launch shows at once (`TLAUNCH`, named from the coin's contract), and its pool or curve joins the trades read for two hours; the list carries it after.
  - Traced on mainnet first (scripts kept outside the repo). `bun engine/scripts/check-hood-launches.ts [minutesBack] [seconds]` runs the reader live, nothing sent: 9 launches in 8 minutes (Pons and Bankr) when checked.
  - Tests: `engine/test/hoodLaunches.test.ts` (recorded events).
- **Checked:** the engine suite (870 pass), every site test script, both typechecks. In Chrome on local dev: the landing page at `/`, its Log in links, `/trenches?login=1` cleaning the address and opening sign-in (the wallet list locally, where Privy's id isn't set), the top bar, More and the status line. Not checked: Privy's real window, a real sign-in, and the Analytics tab with real data (it needs an admin's signature).
- **Every new string is in all six dictionaries** (37).

## DexScreener first, launch badges, Trending now, Across-style forms, fomo's landing (2026-10-17)

Owner: "the analytics page is not showing; redesign the landing page simple, like fomo's; is GeckoTerminal a must, it lags everything; every launchpad coin should show its launchpad icon, dev sold, bundlers, snipers, web and X; Swap and Bridge like Across's form, with chain icons; replace the smart-wallet column with what's trending on fomo".

- **Analytics:** the tab works. It shows only after an admin wallet signs in at `/admin`, and the engine refuses any wallet not in `ADMIN_EVM_ADDRESSES` (Railway). The refusal now names the wallet and says where to add it. The Admin link stays hidden from visitors (it appears in a browser where an admin has signed in).
- **Coin data from DexScreener (`lib/dexData.ts`, `lib/useDexData.ts`):** DexScreener's tokens endpoint answers any origin, 30 coins a call, 300 calls a minute per visitor (the page allows itself 200), in ~0.2s; GeckoTerminal's free API gives one address about 30 a minute. DexScreener ids: `arc`, `robinhood`, `solana`, `bsc`.
  - **Trenches:** the coins the lanes show are read every 10s. Each row takes DexScreener's market cap, liquidity, volume, trades and changes (except on Arc, where the engine reads every swap, and launches under 10 minutes old), and always its logo, website, X, Telegram and last hour (`withDs`). So the 1h window works on every chain now.
  - **Coin pages (Solana, BNB Chain, Robinhood Chain):** the header opens from DexScreener (`dsOne`, `dsAsRow`, venue ids mapped to the lists' launchpads), and GeckoTerminal's full answer replaces it. A coin neither lists yet takes the engine's launch record (`trenchLaunch`), also when GeckoTerminal errors.
  - **Charts don't wait on GeckoTerminal:** they draw from the trades already loaded (the chain's, else every GeckoTerminal trade), and GeckoTerminal's candles only fill in before the first of them.
  - **Not covered by DexScreener:** candles (no public OHLCV API) and coins it hasn't indexed (a Pons curve, a launch seconds old). Those keep GeckoTerminal, the engine and the chain.
- **Launch badges (`engine/src/trench/book.ts` `EARLY`, `TrenchCoinWire.bn/sn/dv`):** for coins the engine saw launch, it counts:
  - bundlers: wallets other than the creator buying within a second of the launch;
  - snipers: within 15 seconds;
  - dev sold: the share of the creator's own buy it has sold; null when the creator isn't known.
  - The rows show them as DS / DH, a layers icon and a crosshair, with tooltips in words. Coins seen only through the lists carry none.
  - **Launchpad icons (`lib/launchpadIcon.ts`):** each launchpad's site favicon through Google's favicon service, on the coin's picture; the coloured letter stays until it loads, or when the site isn't known.
  - A hidden lazy image is never fetched, so the icons (and chain logos) load invisibly, then show.
- **Trending now (`components/TrenchTrendLane.tsx`), replacing Smart money:**
  - **What it shows:** the engine's busiest listed coins on all four chains (`/api/trending`), ranked by buys in the last hour from DexScreener, every 15s. All chains or the one on screen. Buy opens the coin's page (its chain may differ, so its own form asks the amount).
  - **Why not fomo's own list:** fomo's Trending is Mobula's pulse feed (`POST mobula-api.fomo.family/api/2/pulse`, model `trending`, sorted by fees paid, Arc and Robinhood Chain included). It needs a fomo user's sign-in, and Mobula's own API refuses it on the free plan.
  - **Smart wallets:** the engine still measures them for the wallet tracker; the lane and the top bar's count are gone.
- **Solana trades from their own events (`api/solSwaps.ts` `swapsFromEvents`, `parseSolSwaps`):** pump.fun's TradeEvent and PumpSwap's Buy/SellEvent, as the engine decodes them; one trade per event.
  - **Why:** balance changes netted a transaction's swaps together. On ALLOX, volume bots buy and sell in one transaction, and their "trades" read at 6× and 0.03× the market. The line zigzagged and the header's price jumped.
  - **A PumpSwap pool's base can be SOL** (ALLOX's is): the coin side is told from the event's reserves against the pool's vaults in the same transaction.
  - **Without events:** a pool that holds its own token accounts and didn't move wasn't traded (an arbitrage bot naming it). The signer's side is kept only for venues whose vaults sit under an authority.
  - **On every chain (`lib/candles.ts` `cleanTicks`):** a trade more than 1.6× off the median of the trades just before it and of those just after it is left off the chart and the header's live price; a real move agrees with the side it moved to.
- **Swap and Bridge, as Across lays them out (`arcdex.css`, the last block; `components/Chains.tsx`):**
  - One centred column with a big title.
  - From and To cards, each with a large amount and a token pill (`TokenChainLabel`: the token's icon with its chain's logo, "on {chain}") that opens the network picker.
  - A round flip button between them, the details card, and one wide button. The side panels sit under the form.
  - Chain logos come from DefiLlama's icon CDN (`chainLogoUrl`), Arc and Robinhood Chain included, with the coloured mark as fallback.
- **Landing (`landing/Landing.tsx`, `landing/landing.css`, rebuilt):** fomo's shape, always dark.
  - **Hero:** a night sky and a planet's edge drawn in CSS, the giant "arcdex" wordmark, "where memecoins meet futures.", Start trading / Explore markets, the wallet-app link and $ARCDEX's contract.
  - **Then:** a live terminal of what's trending (where fomo shows a screenshot), six cards (live launches, trending, safety, futures and predictions, email log-in, every chain), the closing call with the visitor count, and a small footer.
  - Still no chain named in words (chain logos only).
  - The old landing parts (`CoinLive`, `CoinProgram`, `LiveBots`, `ProfitToasts`) are gone; the burn page keeps $ARCDEX's ledger.
  - The first paint is dark (`index.html`).
- **Checked:**
  - **Tests:** `bun scripts/test-dex-data.ts` (in CI: coins from pairs, batching, cache, budget, refusals, rows, the Trending rank, icons); `test-solana.ts` (real ALLOX transactions, `fixtures/sol-allox.json` from `scripts/capture-sol-events.ts`); `test-chart-frame.ts` (far-off trades); `engine/test/trench.test.ts` (bundlers, snipers, dev sold).
  - **In the built-in browser (local dev against the live engine):**
    - the landing at 1280px and 375px;
    - Solana's Trenches: 110 rows, every launchpad icon loaded, links from DexScreener, Trending ranked by buys;
    - Swap and Bridge, with the network picker's logos;
    - ALLOX's chart in a tight band at its real $10.4M;
    - no sideways scroll at 375px.
  - **Not checked live:** the engine's new counts (they show once it deploys).
- **Every new string is in all six dictionaries** (51).

## Admin by email, a DexScreener chart, Trenches badges in full, anti-MEV with Jito (2026-10-17)

Owner: "make the analytics page available on the app; allow the user with email … to be admin; make the app chart like DexScreener's; the Trenches token info (X, web, bundle, sniper) visually seen, and resize the Trenches to accommodate it; anti-MEV mode with Jito to stop sandwich bots".

- **Analytics in the app:** `/analytics` opens the admin panel on its Analytics tab (`Page` `{ name: 'admin', tab: 'analytics' }`). The account menu shows Analytics and Admin to admins (`useAdminHint` in `lib/adminSession.ts`): a wallet that signed in as admin in this browser, or a Privy account under an admin email. The links are a convenience; the engine still asks for the admin sign-in.
- **Admin by email (`engine/src/admin/privyIdentity.ts`):** someone signed in with Privy under an admin email signs in to `/admin` with that account's own wallet.
  - **The page** (`AdminPage`, `privyIdentityFor` in `privy/state.ts`): signing with the Privy wallet sends Privy's identity token (`getIdentityToken`) with the signed sign-in message. The Privy wallet is the default signer when it's connected.
  - **The engine** checks the token against Privy's published keys for ARCDEX's app (`PRIVY_APP_ID`, default the site's public id `cmvac094l010r0gjyoqr36ooe`), its issuer, audience and expiry. Its linked accounts must include an admin email (email login, Google, Apple) and the wallet that signed. A token alone isn't a sign-in, nor a wallet alone.
  - **Admin emails:** `ADMIN_EMAILS` on Railway (comma-separated), plus the owner's, kept in code only as a SHA-256 hash (the repo is public; the page has the same hash, for the menu links).
  - **What an email admin can do:** everything a wallet admin can: its session's wallet signs flags, the sweeper, moderation and the kill switch (`emailAdminWallets`, added to `verifyAdmin` in `main.ts`). The session ends if the email leaves the list. Sign-ins are audited with `by: 'email'`.
  - **Owner step:** in Privy's dashboard, turn on identity tokens ("Return user data in an identity token"). Without them `getIdentityToken` returns nothing and only `ADMIN_EVM_ADDRESSES` wallets can sign in.
  - Tests: `engine/test/privyAdmin.test.ts` (a real ES256 token: an admin email signs in with its own wallet; refused for another email, another wallet, no token, a forged signature, another key, app or issuer, an expired token; the session ending when the email leaves the list; the keys read once an hour).
- **The chart, DexScreener's (`lib/chartStyle.ts`, `components/PriceChart.tsx`):**
  - Candles by default (Line is one click), in TradingView's colours (`#26a69a` / `#ef5350`, its dark and light palettes) with volume bars along the bottom; the candles keep clear of them (`scaleMargins`), and the axis shows no labels under zero.
  - TradingView's legend: coin · timeframe · Price or MCap, then O / H / L / C of the bar under the crosshair (or the latest), its change, and its volume.
  - A free crosshair with dashed lines; a flat toolbar of text buttons; the chart 440px tall on desktop (was 340).
  - **A coin with few bars** draws them at most 12px wide against the right edge (`MAX_FIT_SPACING` in `lib/chartMotion.ts`): before, two 15s bars filled the whole chart.
- **Trenches rows with everything visible (`components/TrenchRow.tsx`, `terminal.css`):**
  - The badges have a line of their own that wraps instead of cutting off: holders, safety, 1h and 24h moves, dev (holds / sold N%), bundlers, snipers, the launcher's record. Coins the engine didn't see launch show "Dev ?", "Bundlers ?" and "Snipers ?" with why.
  - The socials have a labelled line beside Buy: the website's domain, the X handle, TG, or "No socials", and a search for the contract on X.
  - The three main lanes take the width; Trending is narrower (at least 240px). Phones wrap the badges too.
- **Anti-MEV on Solana with Jito (`lib/jito.ts`, `lib/relay.ts`):** on by default (Settings → Trading → "Anti-MEV (Solana and BNB Chain)", with a Low / Normal / Fast tip: 0.00001, 0.00005, 0.0002 SOL).
  - **What it does:** a Solana transaction ARCDEX builds and sends itself (Relay's sales, SOL/USDC swaps and cross-chain buys paid from Solana) gets a tip to one of Jito's tip accounts as its last instruction. It goes to Jito's block engine as a bundle only (`bundleOnly=true`), never to a public node, so bots can't place trades around it, and a bundle that would fail lands nothing. A busy engine (429) hands it to the next region.
  - **If it doesn't land:** Jito refusing it, or not landing it within 90 seconds (its blockhash has expired by then), says nothing was spent and suggests a higher tip or turning anti-MEV off.
  - **Jupiter's swaps** are sent by Jupiter's `/execute`, which lands them itself with its own Jito tips; the form says so.
  - **What it can't do:** a trade is bundled only when the slot's leader runs Jito (most stake, not all), and a validator with its own private mempool still sees what it's given. BNB Chain is covered for the trading wallet by a private RPC ("Anti-MEV on BNB Chain" below); other EVM chains aren't.
  - Jito's block engine answers browsers (CORS); its tip-floor feed doesn't, so the tip is a setting.
  - The trade form's Details say which protection the trade has ("MEV protection": Jito bundle with its tip, Jupiter, or Off).
  - Tests: `bun scripts/test-jito.ts` (in CI): the tip and its account, the transfer's encoding, bundle-only sends, the next engine on 429, a refusal not retried. `--live` sent a tipped transaction from an unfunded throwaway key to Jito's real block engine: accepted, with its signature back.
- **Checked in the built-in browser** (local dev against the live engine): Solana's Trenches at 1440px and 375px (no sideways scroll, badges and socials on every row), ALLOX's chart (candles, volume, O/H/L/C), `/analytics`. Not checked: a real Privy sign-in with identity tokens, a real Jito-sent trade.
- **Every new string is in all six dictionaries** (21).

## Anti-MEV on BNB Chain: the trading wallet sends through a private RPC (2026-10-17)

The same setting as Jito's (Settings → Trading → "🛡 Anti-MEV (Solana and BNB Chain)", `prefs.antiMev`, on by default) now covers BNB Chain, where sandwich bots watch the public mempool.

- **Where (`lib/bscPrivate.ts`, `lib/bsc.ts` `bscWallet`):** the trading wallet's BNB Chain transport sends `eth_sendRawTransaction` to a private RPC while anti-MEV is on. That covers every trading-wallet transaction signed on BNB Chain: four.meme curve buys and sales (and their exact approvals), Relay sales and BNB/USDT swaps there, and gas top-ups' sales. Reads, gas estimates, simulations and nonces stay on the BNB Chain nodes in RPC settings.
- **The private RPCs, in order:**
  - 48 Club's privacy RPC, `https://rpc.48.club`: into the Puissant builder's private mempool, included without being broadcast publicly (docs.48.club).
  - bloXroute's BSC Protect RPC, `https://bsc.rpc.blxrbdn.com`: its private relay straight to block proposers, out of the public mempool until confirmed (docs.bloxroute.com).
  - Not used: PancakeSwap's MEV Guard (`bscrpc.pancakeswap.finance`), BlockRazor and Merkle also answered, but their docs couldn't be read to confirm what they do with a transaction.
- **The rule, so nothing is spent twice or leaks:**
  - The same signed bytes each time (one hash, one nonce): at most one copy can be mined. Nothing is re-signed.
  - Busy (429), down (5xx), no answer, or an answer that isn't JSON-RPC: the next private RPC gets those same bytes.
  - A refusal of the transaction itself (no funds, a bad nonce, too little gas) stops there; another node would refuse it too. "Already known" counts as sent. An RPC answering another transaction's hash is refused.
  - **Never the public node from here.** With both private RPCs out, the trade stops with "The private RPCs didn't confirm they took the transaction (…). Try again (it can't go through twice), or turn anti-MEV off…".
  - A send is recorded (`recordBroadcasts`) so the next transaction takes the next nonce, though the public node can't see a private transaction in its pool. An unconfirmed send isn't recorded: a retry signs the same nonce, so if the first copy did land, the retry can't.
  - After a reload, a private transaction still pending isn't remembered: the next one may take its nonce, and only one of the two can land.
- **The trade form (`components/BscTrade.tsx`):** Details has "MEV protection" whenever the trade is signed on BNB Chain (a curve trade, a swap there, or any sale): "Private RPC · 48 Club → bloXroute" (green), "Off (Settings → Trading)", or, for an external wallet, "Not covered: your wallet app sends it through its own RPC".
- **Not covered:** external wallets (MetaMask and others) send through their own RPC; a trader can set a private RPC in the wallet itself. The builder that receives a transaction still sees it; the private RPCs promise only to keep it out of the public mempool until it's mined. bloXroute documents a rate limit (3 transactions a second on its protect RPCs).
- **Verified live (2026-10-17, nothing funded):**
  - Both answer CORS preflights from `https://arcsense.site` and `http://localhost:5173` (`Access-Control-Allow-Origin: *`, `content-type` allowed) and report chain id 56.
  - Both take `eth_sendRawTransaction` and validate it like a node: a transaction signed by a throwaway, unfunded key was refused "insufficient funds for gas * price + value" (about 0.3 s each).
  - The same from a real browser on arcsense.site, under its live CSP.
  - bloXroute refused one connection in one of three runs, which the fallback order covers.
- **Not checked:** a real funded trade through either RPC (the owner's first).
- **Tests:** `bun scripts/test-bsc-private.ts` (in CI, fetch stubbed): the order, the same bytes on 429, 5xx, lost connections and non-JSON answers, refusals not retried, "already known", "nonce too low" not taken as sent, every RPC out never falling back to the public node, a wrong hash refused; a viem wallet client over the transport sending only the raw transaction privately (and through the public node with the setting off); the form's three states. `--live` runs the checks above against both RPCs.
- Every new string is in all six dictionaries (5; the setting's two strings replaced).

## Every coin on every chain, Trending first (2026-10-17)

Owner: "the trending panel always on the left before New; let Trending show coins for all chains; most coins don't show up on all chains, like the most successful ones: if there is a limit, remove it; show all coins just like DexScreener, based on user selection; find out why users don't trade; analytics page should be public".

- **Established coins on every chain (`api/_launchpads.ts` `isEstablishedRow`):** Solana (`listedSol`), BNB Chain (`listedBsc`, and the engine's `bscmarket.ts` keeps their pools) and Robinhood Chain (`isListed`) list a coin proven by its own trading on any DEX, beside launchpad coins: Arc's `ESTABLISHED` rule ($25K liquidity, $100K market cap, 3+ days old, 25+ trades a day; never a stablecoin).
  - This relaxes the launchpad-only rule of 2026-10-04 for proven coins on every chain, as 2026-10-05 did for Arc. The safety ratings and the listing standard still apply.
  - The rounds read each chain's busiest and trending pools on every DEX: Solana `/pools` pages 1–3 and `/trending_pools`; BNB Chain `/pools` pages 1–2 and `/trending_pools`; Robinhood Chain `/trending_pools`. That's about 3 more minutes per full round on the engine's budget.
  - Only four.meme's own coins are asked about on four.meme's contract.
- **No cap on a lane (`components/TrenchLane.tsx`, `PAGE_ROWS`):** a lane draws 60 rows, and the next 60 when its end scrolls into view ("Show N more" too). It used to stop at 60 (`MAX_ROWS`).
- **A sort on every lane (`LaneSort`, `sortLane`, `TrenchSettings.laneSort` per chain and lane):** the lane's own order (New newest, Almost bonded by progress), newest, 24h volume, market cap, trending (24h volume and trades, `api/trending.ts`'s score) or top gainers. **Migrated opens by volume** (it was youngest first), so the most traded coins lead.
- **Trending (`components/TrenchTrendLane.tsx`):** the first lane, on the left (desktop columns, the phone's first and default tab, and the boot frame in `index.html`). Always every chain: the All chains / one chain switch is gone. Up to 240 coins (`rankTrending`'s limit was 30), 60 a chain read from DexScreener.
- **Analytics** was asked for in the same message; it shipped first in "Analytics for everyone" (below), so this change adds none of its own.
- **Why people don't trade:** `docs/WHY-NO-TRADERS-2026-10-17.md`. Read live: 685 visitors since 2026-10-01 (52 that day), 13 wallets ever traded through the Arc routers, under $0.01 of router fees, and the Arc routers still at 2%. The causes, most likely: no audience yet, coins people came for missing (fixed here), the 2% Arc fee, funding friction (no card on-ramp, no WalletConnect QR), and trust.
- **Tests:**
  - `scripts/test-trenches.ts`: sorting, the default orders, no cap.
  - `test-solana.ts`, `test-bsc.ts`, `test-robinhood.ts`: established coins listed, young plain-DEX coins not, the new paths.
  - `test-dex-parity.ts`: up to 240 trending coins.
- Every new string is in all six dictionaries (5).

## Analytics for everyone (2026-10-17)

Owner: "what is hindering me to see the analytics page as a normal user; put it there for everyone to see the number of users, wallets, volume traded, fees collected and others".

- **Why it was hidden:** the only analytics view was the admin panel's tab, behind an admin wallet's (or admin email's) sign-in.
- **Now `/analytics` (also `/stats`) is everyone's page (`pages/StatsPage.tsx`), "Analytics" in the top bar and the phone's More sheet (`PRIMARY` in `lib/navItems.ts`):** users (wallets used on the site, and how they sign in), traders, volume, trades and fees collected (today, 7 days, all), online now and visitors today, the day-by-day charts, volume by chain, fees by source, and the latest trades. Read again every 30 seconds.
- **The engine (`GET /v1/stats?days=1|7|30|90`, `publicStats` in `engine/src/analytics.ts`):** the admin report's totals and series with no wallet address, transaction hash, check counts, funnel or top traders. Worked out at most every 30 seconds per window, cached publicly for 30.
- **The view is shared:** `components/AdminAnalytics.tsx` with `pub` reads `/v1/stats`; without it, the admin's full `/v1/admin/analytics`. The admin panel keeps its Analytics tab at `/admin`; the account menu's admin-only Analytics link is gone (the top bar has it for everyone).
- **Checked:** `engine/test/analytics.test.ts` (the public view has the same totals and none of the wallets or transactions), both typechecks, and in the built-in browser the top-bar link, the page at 1440px and 375px (no sideways scroll), with the engine's answer stood in for until it deploys.
- **Every new string is in all six dictionaries** (6).

## Practice predictions, papertrade.xyz's way (2026-10-17)

Owner: "take a look at papertrade.xyz and make the same thing for us on prediction markets". papertrade.xyz was toured in Chrome (read-only, its site, docs and exchange).
- **What papertrade is:** a real-money exchange on Hyperliquid, not paper trading. Each trade is a synthetic bet against a pool at Hyperliquid's mid: no order book, no slippage, no funding, up to 1000×. The pool starts at $0 and fills from traders' losses. A win the pool can't pay waits in a first-in, first-out queue (the "Martingaler" design), and losers get its PAPER token, which earns the fees. Asked which version, the owner chose **practice first, real later**.
- **Practice now (`/predict`, a Practice | Live switch, Practice by default while live trading is off; `arcdex:predict-mode`):** every Hyperliquid prediction market, with $10,000 of virtual USDC. No wallet is needed.
  - **Trading:** one tap buys a side at its mid, with no slippage and no fee (papertrade's rules, and the ones a real pool would use). The amount is $1 at the least, with $10–$500, ½ and Max chips. A sale is 25%, 50% or all, at the mid. "Pays if right" is shown.
  - **Settlement:** a position is held until sold or settled. Hyperliquid's own `settledOutcome` (found 2026-10-17; it answers null while a market is live) gives `settleFraction`: each contract of the first side gets it, of the second side 1 − it.
  - **The page:** an account bar (balance, cash, in positions, P&L, win rate, the name shown on the leaderboard, Reset to $1K / $10K / $100K), and papertrade's ticker of everyone's latest fills. Then Positions, History, and a Leaderboard (24H / 7D / all time): top traders by realized P&L with 3+ closed trades, and the best trades, the top three rows tinted gold, silver and bronze.
  - **Marked PRACTICE** on the switch, the bar, the panel, the trade form and the page's footnote.
- **On the engine, so the leaderboard can't be written from a browser (`engine/src/practice/predict.ts`, shared rules in `api/_practiceProtocol.ts`):**
  - **Accounts:** reached with a random key kept in the browser (`arcdex:practice-key`); only its SHA-256 is stored (`arcdex_practice_accounts`).
  - **Fills:** every fill is at the mid the engine reads from Hyperliquid (`allMids`, at most 1.5s old), the complement of the other side when one side has no book. Buys need:
    - the market in the latest `outcomeMeta`, and not past its end (the same fields the page reads, checked against all 345 recorded markets);
    - a mid between 1¢ and 99¢.
  - **Limits (`PRACTICE`):** 50 open positions, 120 orders a minute per account, 5 new accounts an hour per IP, the last 300 closed trades kept.
  - **Settlement:** every 30 seconds, held outcomes that left `outcomeMeta` or passed their end are asked about, each at most once a minute.
  - **Routes:**
    - `POST /v1/practice/predict/accounts` (the key, once);
    - `GET|POST /v1/practice/predict/account` (`X-Practice-Key`; buy, sell, reset, rename);
    - `GET /v1/practice/predict/board?period=` (public; names only).
    - Writes come from the site's own origins only. `PRACTICE=off` on Railway stops it.
- **Real later:** built on Arc testnet with test USDC ("The testnet prediction pool", below); no mainnet before an independent audit and legal advice.
- **Checked:**
  - `engine/test/predictPractice.test.ts` (10): fills at the mid, the complement, every limit, sales, settlement both ways and once, a split result, the leaderboard (windows, 3 trades, no keys), names, resets, a restart, the routes (origin, key, CORS).
  - `bun scripts/test-predict-practice.ts` (in CI): the engine's end time equals the page's for all 345 recorded markets, names, prices.
  - The practice book against Hyperliquid's live API: $25 of a ZEC market bought and sold at its 50.3¢ mid.
  - In the built-in browser, against `engine/scripts/practice-standin.ts` (the engine's own practice code in memory with live Hyperliquid data; other routes passed to production):
    - start, a $100 Yes buy ("Bought 145 Yes at 69¢") and its sale at 66¢ (−$4.08);
    - History and the ticker;
    - 375px with no sideways scroll, with the account kept after a reload.
  - The engine suite: 889 pass.
- **Every new string is in all six dictionaries** (47, the engine's error messages included).

## The testnet prediction pool, papertrade.xyz's way (2026-10-18)

The "real later" half of the owner's choice for predictions ("practice first, real later"): papertrade's pool for Hyperliquid's prediction markets, on **Arc testnet only, with test USDC**. No mainnet and no real money until an independent audit and legal advice. Audit scope, trust and open questions: **`contracts/AUDIT-ArcdexPredictPool.md`**.

- **The contract (`contracts/ArcdexPredictPool.sol`; `ArcdexPredictPool` 21.5 KB, `ArcdexPredictToken` tPOOL 2.4 KB):**
  - **Trades.** A trader deposits test USDC into a pool balance, then buys or sells a side of an outcome at Hyperliquid's mid, against the pool, with no slippage. Each contract of side 0 pays `settleFraction`, of side 1 pays 1 − it.
  - **Two steps, as SensePerps:** `requestBuy` / `requestSell`, then `execute` with a price the engine signed strictly after the request's second, at most 20 s old, within 60 s. After 60 s the trader can cancel for a refund.
    - Refused fills refund, never revert: no price (the engine signs 0), the trader's limit, buys outside 1–99¢, the open-interest cap (10,000 contracts a side by default), a paused, halted or settling market.
  - **The Martingaler pool:**
    - It starts at $0 and fills only from losses; nobody deposits into it.
    - The trader's own money always comes back at once; only a profit waits.
    - A profit the pool's free cash can't pay waits in a FIFO queue. While anything is queued, new losses are earmarked for it (`sideBucket`) and harvested in order.
    - Fees: 2% of a win and 2% of the pool's gain on a loss, only while nothing is queued; half to stakers, half to the fee wallet.
  - **tPOOL** is minted from losses: 100 per $1 while the pool's tracked P&L is under $2M, then decaying as papertrade's curve. It can't be transferred (only staked) until the owner turns transfers on, one way. Staked tPOOL earns the stakers' fees, plus the pool's gain past $5M.
  - **Settlement:** the engine signs Hyperliquid's `settledOutcome`, and anyone submits it. It pays after `settleDelay` (10 minutes), during which the owner (`0x414B…c3dA`) can cancel a wrong one; a cancelled settlement can't be replayed. Payouts (`redeem`, `redeemMany`) can be called by anyone.
  - **The engine's key is trusted** for every price and settlement (EIP-712, domain "ARCDEX Predict" v1). Changing the signer waits 2 days.
- **The engine (`engine/src/predictpool`, `PREDICT_POOL=off` stops it):**
  - **Keeper wallet:** `predict-pool-keeper`, made on the engine, its key encrypted under `BOT_WALLET_SECRET`. It signs prices and settlements and sends the keeper's transactions. Its gas comes from the futures keeper (0.5 testnet USDC whenever it's under 0.15).
  - **Deployment:** the engine deploys the pool by itself on the futures' test USDC (setting `predict-pool-testnet`), owner `0x414B…c3dA`, fee wallet `0x2742…86Bb`, and checks its code and signer. `PREDICT_POOL_AUTODEPLOY=off` and `PREDICT_POOL_ADDRESS` (+ `PREDICT_POOL_BLOCK`) as for futures. Testnet only: any other chain is refused.
  - **The keeper (`keeper.ts`, every second):**
    - reads the pool's events;
    - prices each request with the mid the practice book reads (`PredictPractice.tradeableMid`: listed, not past its end), at the latest block's time (the clock the contract checks), or "no price";
    - proposes settlements (`settlementOf`) and pays out holders after the delay;
    - withdraws the fee wallet's fees, harvests the queue, pushes the excess.
    - It reads the block number uncached: viem keeps it for half a block, and a quick second poll missed new requests.
  - **Routes:** `GET /v1/predict/pool/status|state|fills?account=`.
- **The site (`/predict`, a third mode, "Testnet pool", between Practice and Live; `components/PredictPool.tsx`, `lib/predictPool.ts`):**
  - **The account bar:** pool balance and wallet, in positions, waiting in the queue, tPOOL (held and staked), rewards. Also Get 1,000 test USDC (the futures' faucet), Deposit (an exact approval, then the deposit), Withdraw, Stake / Unstake / Claim, the pool's cash, queue and P&L, and a gas note with Circle's faucet.
  - **The trade panel:** one tap to request at the mid shown, 3% worst price, then the keeper's fill or refund in words.
  - **Tabs:** Positions (Collect after settlement), Requests (Cancel after the timeout), History, and The pool (cash, earmark, queue, P&L, mint rate, the next in the queue, the rules).
  - A ticker of everyone's fills. Everything is marked TESTNET (blue where practice is amber).
  - Trades are signed by the trading wallet with no pop-up, or a connected wallet put on Arc testnet (`sendTestnet`, now for any contract's ABI).
- **Checked:**
  - `forge test --match-contract ArcdexPredictPoolTest`: 41 tests (fuzz: the books balance after every step). 19 of 20 planted bugs failed at least one; the 20th is an equivalent guard (audit file, item 4).
  - `bun test engine/test/predictPool.test.ts` (7); `engine/test/predictPoolE2e.test.ts` (5, anvil): deploy, a fill at the mid, a queued win paid by a later loss, a refund, a settlement paid after its delay. 3 runs in a row passed.
  - In the browser pane, against `engine/scripts/predict-pool-standin.ts`: anvil as Arc testnet with 1-second blocks, live Hyperliquid mids, and the engine's own service, which made its keeper, got gas, deployed the pool and ran the keeper. A throwaway trading wallet then:
    - took the faucet, deposited $500;
    - bought $100 Yes (260 at 38.5¢) and $50 No ("Bought 83.86 No at 60¢");
    - sold the No for +$0.10, which waited in the queue (Queue 1, $0.10, pool P&L −$0.10);
    - saw History, The pool, the ticker, and a 375px phone with no sideways scroll.
  - A layout bug found on the way: `.pr-bar > div` stacked the bar's pop-ups (practice's Reset and name too); fixed.
- **Build:** after changing the contract, `forge build && node scripts/gen-predict-pool-build.mjs` (`--check` to verify) writes `engine/src/predictpool/abi.ts` and `build.ts`. Built with Foundry 1.8.3 (solc 0.8.28, as pinned).
- **Every new string is in all six dictionaries** (71).
- **Owner steps (testnet):** none to start. Once merged, Railway deploys the engine, and it deploys the pool once futures' test USDC exists. Watch proposed settlements: `GET /v1/predict/pool/state` and the explorer; cancel a wrong one with `cancelSettlement(outcome)` from `0x414B…c3dA` within 10 minutes.

## Quick trading for platform wallets, sign out on phones (2026-10-18)

Owner: "I can't sign out of my wallet on the phone, the sign out button is hidden, the card is too big; I want a quick buy and sell that doesn't require many approvals or sign-in messages; so long as the wallet was created by the platform, let those approvals be automatic"; and the "Your wallet is on another network" bar.

- **No confirmation windows for Privy's own wallets (`privy/PrivyRoot.tsx`, `embeddedWallets.showWalletUIs: false`):** the EVM and Solana wallets Privy makes for an email or social sign-in sign approvals, trades and sign-in messages at once, as the trading wallet does. Wallet apps (MetaMask, Phantom…) still confirm every request in their own window.
  - **Still guarded:** sends to an address that isn't the account's own pass the withdraw guard's step-up (two-step verification, or a recent sign-in; `privy/stepUp.ts`), and exporting a key keeps Privy's own window.
  - **What it means:** anything running in the page can now sign with that wallet without a prompt, the same trust the trading wallet has always had. The CSP keeps foreign scripts out.
- **No "another network" bar for Privy's wallet (`components/WalletPrompt.tsx` `NetworkGuard`):** every Arc send puts the wallet on Arc first (`sendArc` → `ensureArc`), and Privy's wallet switches without asking. It isn't switched back by the bar itself, because a payment from Base or a sale on BNB Chain moves it on purpose, mid-trade.
- **The account sheet on phones (`components/AccountMenu.tsx`, `.acct-menu` in `arcdex.css`):** its last row (Sign out, Lock trading wallet or Disconnect) sat under the tab bar. The sheet is compact (70% of the screen, 9px rows), clears the tab bar, and has the sign-out button at its top beside the account's name. Desktop keeps it at the bottom.
- **Not changed:** an approval and its trade are still two transactions for Privy's wallet, sent one after the other (the trading wallet's back-to-back fast buy, `lib/fastBuy.ts`, needs its own nonce count).
- **Fixed on the way:** `engine/test/coinProgram.test.ts` read Relay's live fee balance for the real fee wallet, which started accruing real fees and broke the test (PR #46's CI). It's stubbed now.
- **Tests:** `scripts/test-privy.tsx` (no confirmation window, no network bar for Privy's wallet). **Checked** in the browser at 375px with a throwaway trading wallet: the sheet opens with Lock trading wallet at the top and every row above the tab bar.
- **Not checked:** a real Privy sign-in and trade (Privy's servers are out of the sandbox's reach).

## BTC 5m and 15m predictions: research for an autotrader (2026-10-31)

Owner: "make me a better auto trading engine for prediction markets specifically for BTC 15min and 5min on my predict page", built on what successful traders and bots do, with "a strategy that can guarantee scalping on Polymarket for 70% and above", and a recommendation on which approach to take. Research and measurements only; nothing that trades was built. Everything is in **`docs/PREDICT-BTC-AUTOTRADE-2026-10.md`**.
- **Measured (offline, no market touched):**
  - `bun scripts/research-btc-updown.ts <bitstamp 1-minute csv>`: 22 months of BTC minutes (github.com/ff137/bitstamp-btcusd-minute-data). Calling a window from its start is a coin flip (best rule 51.7%); the volatility-scaled fair value is calibrated inside the window.
  - `scripts/research-polymarket-books.mjs`: every BTC 5m and 15m order book and trade on 2026-06-15 (the Marketlens free sample), replayed. It needs `hyparquet`, which isn't an app dependency (its header says how). Taking quotes the fair value beat by 12¢ was positive after Polymarket's fees at ≤1 s of latency and gone at 3 s; late favourites and naive market making weren't worth it.
- **Recommendation:** fair value first, shown on `/predict`; a fee-aware "sniper" lane and a TWAP lock-in lane, paper-traded against the live book for two weeks before the owner's own small wallet goes live; market making later. No guaranteed win rate: the doc explains why.
- **Polymarket facts that shape the build:** settlement on the Chainlink BTC/USD 60-second TWAP since 2026-08-07; taker fee 0.07·p·(1−p) per share, makers free with a 20% rebate; a 150 ms taker delay; servers in London; orders are geoblocked by the sender's IP, and **the US and the UK are close-only**, so live orders can't leave from Railway's US regions.
- **Decisions waiting for the owner:** the approach, whose money (custody and legal), where the bot runs, and the live trial's budget (doc, section 10).

## The BTC Up/Down autotrader, on paper against Polymarket's live books (2026-11-01)

Owner: "make this autotrade feature on Polymarket LIVE and working; a very intelligent trading engine that makes sure every position taken becomes profitable; on our prediction market". Asked, the owner chose: **each user's own wallet** for real money (non-custodial), **Railway moved to EU West** (Polymarket refuses orders sent from the US), and **paper on the live books first**. Told plainly: no engine can make every position profitable; this one loses some by design and is judged on profit after fees over hundreds of windows. `/predict` showed Hyperliquid's markets only; Polymarket is new here.

- **The engine (`engine/src/updown`, shared types in `api/_updownProtocol.ts`, `UPDOWN=off` stops it):**
  - **Markets (`markets.ts`):** the current and next BTC 5m and 15m windows from Gamma (`/events?slug=btc-updown-<5m|15m>-<start>`): Up and Down tokens, tick, minimum order, fee schedule (`crypto_fees_v2`, rate 0.07, taker only), TWAP length. Anything unrecognised isn't traded.
  - **Price to beat and result:** Polymarket's `polymarket.com/api/crypto/crypto-price` (`variant` `fiveminute` / `fifteen`, found 2026-11-01). An unknown variant answers a live spot price with a close price; the real answer has `closePrice: null` until `completed`, so only that is taken (`parsePrice`). Up wins at or above the open.
  - **Books:** Polymarket's market WebSocket (`book` snapshots, `price_change` updates), reconnected with the new token list as windows roll. The message delay is measured (~630 ms from Tanzania).
  - **The Chainlink estimate (`feeds.ts`):** Polymarket's own Chainlink stream moved to PolyBolt and needs CLOB credentials, so the engine uses Coinbase's BTC-USD ticker and Binance's BTCUSDT trades. Each source's basis is learned from Polymarket itself: a new window's price to beat is the 60 s Chainlink TWAP before its start. Measured: Coinbase +3 bp, Binance −17 bp (USDT). A source trades only after 2 observations. Binance refuses US IPs; Coinbase carries on alone there.
  - **Fair value (`fair.ts`):** P(Up) under the TWAP rules: σ²·((τ − 60) + 20) with more than a minute left; inside the last minute the observed part of the average and σ²·(τ/60)²·τ/3; plus the basis error; a unit-variance Student-t(4).
  - **Aligned with the market (`UpdownService.alignTick`):** in calm moments (BTC flat for 10 s, the book tight, a mid between 15% and 85%, 90 s+ left) the engine learns the shift that makes its model equal the market's mid, and applies it. **Why:** the first live trades had BTC $9 under the open, the market at 17% Up and the raw model at 45%; it bought Up six times down to 5¢ ($150) before the day's loss stop. The market sees Chainlink's own price; a few bp of basis error looked like a 28¢ edge.
  - **The strategy (`strategy.ts`):** lane A (the sniper) after the first 20 s and before the last minute: asks between 15¢ and 85¢ only, bought when the model beats ask + fee by 10¢ (15¢ between 40¢ and 60¢), **and only a gap that just opened**: the market agreed with the model (within 7¢) 8 seconds earlier (`RULES.lagSec`, `agreeLag`). Lane B (TWAP lock-in) in the last minute: at least 97% and 2¢ under it after the fee, the market within 10¢. Asks under 5¢ or over 98¢ aren't taken. No order on a stale price, a quiet book (15 s), exchanges 10 bp apart, before the price to beat or volatility (60 s) are known.
  - **The paper book (`paper.ts`):** $1,000 virtual. Each order fills after the measured book lag + Polymarket's 150 ms taker delay, fill-and-kill against the book as it is then (fees included in the dollars); nothing left at the price is "missed". $25 an order (0.2 Kelly), $100 a window, a 15 s cooldown, and a $150 daily loss stop counting open positions as lost. Held to Polymarket's result. The model and the market's mid are Brier-scored on the same snapshots every 10 s. Kept in the bot settings (`updown-paper`).
  - **Measured live (2026-11-01, local runs from Tanzania against Polymarket's real windows, paper):**
  - Before the market alignment: 6 trades, all buying Up as the market fell to 5¢ on a basis error; the 5m window settled −$75 and the day's loss stop ($150) ended it. Brier on 36 snapshots: model 0.139, market 0.094.
  - After it (25 minutes, 5 windows): the engine sat out every gap the market already had (20–35¢ apart on 5m windows), and made one trade, Up at 6¢ on a 20% model with 134 s left, lost (−$25). Lane A was then limited to 15–85¢. Brier on 154 snapshots: model 0.057, market 0.042: the market is still the better forecaster, as the research found. The market-implied shift moved between −9 and +3 bp within minutes.
  - **What that means:** real edges are rare and small, and nothing here proves one yet. The two weeks of paper are the test; the readiness bar won't pass on a model the market beats.
- **Readiness for real money (`UPDOWN_READY`):** 14 days, 300 windows traded, both weeks positive after fees, and the model scoring at least as well as the market. Until then nothing is offered for real money.
  - **Routes:** `GET /v1/updown/status` (windows, feeds, stats, readiness, rules) and `/v1/updown/trades`.
- **The site (`/predict` → BTC 5m · 15m, `components/UpDownPanel.tsx`):** a fourth mode beside Practice, Testnet pool and Live. The autotrader's explanation and readiness checklist; its paper balance, P&L after fees, trades, win rate, fees, missed orders and Brier against the market; each live window (countdown, price to beat, the engine's BTC, model against market, Up/Down asks, the best edge after fees, why it isn't trading, a link to Polymarket); the next windows; the trades table; the feeds. Every new string is in all six dictionaries (60).
- **Not built yet (the owner's choices, once the paper record clears the bar):** real orders from each user's own wallet (signed in the browser with Polymarket's CLOB V2 client, collateral pUSD on Polygon; orders checked by the sending IP), and moving Railway to EU West (owner step, Railway → arcdex-engine → Settings → Region).
- **Tests:** `engine/test/updown.test.ts` (22): the t(4) CDF, fair values and the last-minute lock-in, basis learning, the recorded Gamma market and book messages (`engine/test/fixtures/polymarket-updown.json`), the price-to-beat fallback refused, both lanes and their refusals, fill-and-kill, sizing, settlement, the caps and loss stop, Brier, readiness, and the service end to end with fake feeds (align, a sudden move against a stale book traded after the delay and settled; a gap the market already had refused).
- **Run it locally:** `bun engine/scripts/updown-live.ts [minutes]` prints what it sees every 15 s; `bun engine/scripts/updown-standin.ts` serves `/v1/updown/*` on :8099 for the site (`VITE_ARCDEX_API_URL=http://localhost:8099`).
- **Scalping exits (2026-11-01, owner: "research the best strategy that works on making profitable trades on Polymarket and let the autotrade take positions and scalp profits").** Nothing here promises a profit.
  - **What profitable traders do** (research doc §6; refreshed 2026-11-01): latency sniping was stopped by Polymarket's taker fee and 150 ms delay; complete sets (Up + Down under $1) earn 0.2–0.6% of volume with leg risk (one builder netted $2 on 176 trades); market makers profit mostly from the rebate; "70%+ win rate" late-favourite bots mostly lose. The engine keeps its fair-value entries and now manages each position after the buy.
  - **Measured first** (`scripts/research-polymarket-scalp.mjs`, every BTC 5m/15m book and trade of 2026-06-15, 374 markets): lane A's own entries, each closed by one exit rule, so the rules compare on the same fills, with orders landing 250 ms and 1 s after the decision and the taker fee on sales too.
    - **15m:** selling once the bid, after the fee, pays the model's value made **35–38% of the stake** (250 ms / 1 s) against 12–18% held to the result, won about 80% of trades, halved the swing per trade, and was positive in both halves of the day (held: −21% in one).
    - **5m:** holding made 22–26%; selling at the model's value only 15–16%. Selling only into a 5¢ overpayment made 23–24% with a third less swing.
    - **Fixed profit targets** (+3¢, +5¢, +10¢ at the bid) made 6–24%, and **resting maker asks** 8–19%: worse than both. A **stop** once the model says the side is worth 15¢ under its cost added a little everywhere.
    - One day, before the 60-second TWAP settlement and the taker delay; the live paper record is the check.
  - **The rule (`strategy.ts` `exitDecision`, `RULES.overpay`, `RULES.stop`):** every beat (250 ms) each open position is sold at the bid once the bid nets the model's value (15m) or the model's value + 5¢ (5m), down to the lowest level that still does (`floor`); or cut once the model says it's worth 15¢ under its cost (down to 3¢ under the bid). Not in a window's last 3 s. The sale lands after the same delay as a buy, fill-and-kill against the bids as they then are (`sellFak`, fee per share); a partial sale leaves the rest open, and under Polymarket's minimum it's tried again next beat.
  - **The paper book (`paper.ts` `sell`):** `sold`, `proceeds`, `exitFee`, `exitAt`, `exit` (`scalp`/`stop`) on each trade (absent on older rows). Sold out, it closes with its P&L and frees its share of the window's cap; whatever's left settles at the result. Fees and the day's loss stop include sales; `stats.exits` counts them.
  - **Site:** "Sold early (scalps / stops)", "scalp"/"stop" on each closed trade with why, "part sold" on open ones, and the exit rule in the footer. Every new string is in all six dictionaries (7).
  - **Tests:** `engine/test/updown.test.ts` (exits, the sale fill, partial and full sales, a 15m position scalped end to end in the service); the engine suite: 941 pass. Checked in the browser against the stand-in (`UPDOWN_SEED=<file>` starts it from a saved paper book) at 1280px and 375px.
- **It learns from its record (2026-11-01, owner: "the bot doesn't seem to be making profits, and I don't like the way it is behaving; let it learn from its losses and record trade logs in order for it to self learn and improve").** `engine/src/updown/learn.ts`. Nothing here promises a profit: it makes the bot trade only where its own record says it can.
  - **What the first day showed** (production's paper book, 45 trades 07:06–13:16 UTC, recorded as `engine/test/fixtures/updown-trades-2026-11-01.json`):
    - 20 won, −$112.66 after $36.89 of fees.
    - On the trades it took, the model expected 26.3 wins, the market's prices 19.2, and it won 20: the market was right, and the model was overconfident wherever it disagreed.
    - On all 3,333 scored snapshots the market also forecast better (Brier 0.158 against 0.165).
    - Edges under 12¢ lost 66% a trade (3 of 16 won); trades with 2–4 minutes left lost 52% (7 of 24).
    - None of the trades had been sold early: the scalping exits (PR #51) weren't deployed yet.
  - **Trust in the model (`Learner.weight`, `blend`):** the chance it trades on is the market's mid moved toward the raw model by a learned weight `w`, per window length and for mid-window against the last minute.
    - `w` is the least-squares fit of the results on each resolved window's 10-second snapshots (`observe`), recent windows weighted more (`LEARN.decay`). Snapshots where the two agree within 2¢ are left out.
    - It starts at 0.5, worth 600 snapshots (`LEARN.prior`, `priorN`). Each closed trade from before seeds it as 10 snapshots, once (`seed`).
    - That chance sets edges, sizes and exits. Lane A's "the gap just opened" check and lane B's agreement check still use the raw model.
    - Window cards show both, "Model" (raw) and "Trades on".
    - On the first day's trades the weight fell to 38% on 5-minute windows mid-window, and rose to 57% on 15-minute ones.
  - **Kinds of trade it skips (`PATTERNS`, `review`, every 30 s and after each resolved window):** 20 kinds: window length, lane, underdog or favourite, price band, edge band, the model 25¢+ from the price, time left, and three combinations. Direction (Up or Down) isn't one: that's the day's regime.
    - **Skipped when** over the last 7 days a kind has 15+ trades, lost money, lost 15%+ of its stake a trade, at least two standard errors under zero, and 15 points worse than its other trades (5+ of them).
    - **Shadow trades:** a skipped kind's orders are filled and settled on paper as shadow trades (`UpdownTrade.shadow`), at most 2 a window a side. They sit outside the balance, the caps, the loss stop and the record.
    - **Let back in** once those trades stop losing (average over −5% a trade, or under one standard error from zero).
    - On the first day's trades it skips edges under 12¢, 2–4 minutes left, and 5-minute windows with 2–4 minutes left.
  - **The trade log:**
    - Every trade keeps what it knew when it bought: `raw` (the model before the learned trust), `market` (the Up mid) and `awayBp` (BTC from the price to beat). It also keeps the side's highest and lowest bid while held (`hi`, `lo`).
    - Once closed, its lesson in words (`lessonOf`): overconfidence, up before reversing, a last-minute move, a scalp, a stop, or a skipped trade that would have won or lost. Closed trades without one get it when the engine loads.
    - The 5,000 newest stay in the `updown-paper` setting with the learner's state (`learn`).
    - `GET /v1/updown/status` has `learn` (`UpdownLearnView`), `stats.shadow` and `stats.brier.used`. The readiness bar scores the chance it trades on, once it has 300 snapshots.
  - **Site (`UpDownPanel.tsx`):**
    - "What it has learned from its trades": the trust per window length and part, the kinds of trade with their record (skipped ones marked), and the learning journal.
    - A Lesson column on every trade, shadow trades marked "skipped", and "Download the trade log (CSV)" (the newest 500, every field).
    - Every new string is in all six dictionaries (53).
  - **Tests:** `engine/test/updownLearn.test.ts`: trust up and down, uninformative snapshots, the first day's seed, skipping and letting back in, old trades, shadow trades in the book, lessons. In `updown.test.ts`, a skipped kind traded end to end as a shadow trade. The engine suite: 955 pass.
  - **Checked** in the browser against the stand-in seeded with the first day's trades (`UPDOWN_SEED`), at 1280px and 375px (no sideways scroll).
- **Kraken and Bitstamp feeds (2026-11-01).** Binance refuses US IPs, so on Railway (US West) the Chainlink estimate rested on Coinbase alone. `feeds.ts` now also streams Kraken's (`ws.kraken.com/v2`, ticker on every best bid/ask change) and Bitstamp's (`order_book_btcusd`) BTC/USD top of book, using the mid. Both serve the US, and both are among the exchanges Chainlink's BTC/USD feed aggregates; measured from Tanzania, about 1 and 6 updates a second. Each source's basis is learned as before. A book feed's last mid counts for 10 s (`SPOT.freshMsBook`): it sends nothing while the best prices hold still. Test: `updown.test.ts`.
- **Live autotrade with real money, for $50 and $100 accounts (2026-11-03, owner: "make it trade small capital like 50 and 100 and be smart not to burn the account and enable LIVE AUTOTRADE with real money; check the bot status up to now; if there is anything to improve, do it").** Nothing here promises a profit.
  - **The record it was built on** (production's paper book, 2026-11-01 to 11-03):
    - 85 trades, 43 won, +$488.58 after $78.58 of fees on $1,000.
    - Since the learning update: 40 trades, +$632; still +$340 without its three best.
    - Most of the profit came from cheap underdogs (15–30¢) that won, often several in one BTC move, so the trades aren't independent.
    - The market still forecasts a little better than the model (Brier 0.194 against 0.195).
    - 74 orders found nothing left after the 0.2 s delay.
  - **Exits checked:** on the 28 positions sold early, selling lost $51.11 where holding to the result would have lost $233.60, so the scalps and stops stay.
  - **How it works (owner's earlier choice: each user's own wallet; Polymarket refuses orders from the engine's US IP):**
    - **The engine decides.** `UpdownService` publishes each buy it makes (never a kind it learned to skip) and each scalp or stop of a side it signalled on the new `updown` channel (`UpdownSignal`, message `UDSIG`, `api/_updownProtocol.ts`). It places no real order.
    - **The user's browser trades** (`components/UpdownLiveRunner.tsx`, mounted while live is on): Polymarket's own SDK, `@polymarket/client` pinned to 0.16.0 (`lib/polyLive.ts`, loaded only when used). The unlocked trading wallet trades as a plain wallet (Polymarket's "EOA" account), holding pUSD on Polygon itself, and signs every order without a pop-up. The SDK makes its API credentials from one signature, kept in memory.
    - **Orders:** fill-and-kill at the engine's price (a buy's `maxPrice`, a sale's `minPrice`); nothing rests on the book. Sales follow the engine's sell signals for that token. After a window ends, the result comes from the engine (`GET /v1/updown/result?slug=`, kept a day; Polymarket's own endpoint doesn't serve browsers) and winning shares are redeemed on-chain (in POL), retried until they go through.
    - **One tab trades** (a lease renewed every 2 s). Nothing trades while every ARCDEX tab is closed.
  - **What keeps a small account alive (`LIVE_RULES`, `lib/updownLive.ts` `liveBuy`, `liveCheck`):**
    - an order is a quarter of Kelly, at most 6% of the capital ($3 on $50, $6 on $100), and at least Polymarket's 5-share minimum (so a $50 account skips asks over 60¢);
    - at most 12% of the capital in one window and 2 positions open;
    - no new order for the rest of the UTC day once the day lost 15% (open positions counted as lost);
    - a one-hour pause after 4 losses in a row;
    - stopped for good, until the user starts again, once the account is 30% under where it started;
    - a signal over 2 s old when it arrives isn't traded;
    - ARCDEX's trade switch has a `polymarket` venue (`/admin`): it stops new buys; sales and redemptions go on. The `updownLive` flag turns the whole thing off for everyone.
  - **The engine's live-speed paper book (`UpdownService.sim`, `status.liveSim`):** $100 on exactly these rules, filled 900 ms later than the main paper book (`LIVE_RULES.extraDelayMs`), about what an order from a browser far from London adds. It's the honest preview of what a live account gets; the card shows it.
  - **The card (`components/UpdownLiveCard.tsx`, /predict → BTC 5m · 15m):** the live-speed record, the rules, the wallet on Polygon (pUSD, POL, USDC.e), Polymarket's location check (its `/api/geoblock`, from the browser), funding (Polymarket's deposit addresses: USDC from Base, Arbitrum, Polygon, Ethereum or Solana arrives as pUSD; about 1 POL for gas), trading approvals (Set up, in POL), $50 or $100, the risks to accept, Start/Stop, and the live record and log. Reading the card makes no credentials (approvals are read through the SDK's public client).
  - **Not done:** withdrawing pUSD from the card (`polyUnwrap` exists, not wired to a button: the wallet's key can be exported); session keys (Polymarket's scoped, trade-only keys, the safer design, need a builder API key Polymarket approves by email); a funded order (auto mode refused even an unfunded test order).
  - **Owner steps:**
    1. Run `bun scripts/check-polymarket-live.ts` from Tanzania. A throwaway, unfunded key signs in, reads balance and approvals, and places a $1 order Polymarket must refuse for want of funds. It should end `PASS`.
    2. Fund a trading wallet with $50: USDC to the deposit address the card gives, and about 1 POL. Set up the approvals, then start.
    3. Take legal advice on offering automated real-money trading on Polymarket to your users.
  - **Tests:** `scripts/test-updown-live.ts` (every rule; in CI). `engine/test/updown.test.ts` (33): signals published and refused for skipped kinds, the live-speed book filling 900 ms later, sizes, the drawdown stop and the streak pause.
  - **Checked in the browser** against the stand-in, with a throwaway local trading wallet: balances read from Polygon, "Polymarket accepts orders from your country (TZ)", approvals not set, Start disabled until funded; 375px with no sideways scroll.

## Phones: picking a chain (2026-11-03)

Owner: "users can not change to other networks on mobile phones, it sticks to arc; make mobile experience much better".
- **Why:**
  - **Every page but the Trenches:** the top bar's network button was hidden on phones (`.tm-net` in the 767px block of `terminal.css`), so there was no way to change chain.
  - **On the Trenches:** the bar's small menu closed on any window `resize`. Phones fire one whenever the address bar slides in or out, so a tap could close the menu before the pick landed.
- **Now (`components/ChainSheet.tsx`):** phones pick the chain from a bottom sheet with a large row per chain (logo, name, gas coin, ✓ on the current one). It closes only on a tap outside, Back or Esc.
  - The top bar's network button shows on phones again (the chain's logo) and opens the sheet on every page. The Trenches bar keeps its own labelled button, so the top bar leaves its button out there.
  - A pick closes the sheet, waits for its history entry to go (`afterSheetClose`), then opens that chain's Trenches.
  - Desktop keeps the dropdown.
- **Tests:** `bun scripts/test-chain-sheet.tsx` (in CI).
- **Checked in the browser at 375px:**
  - Arc → Solana from the Trenches bar;
  - Solana → Robinhood Chain from Portfolio's top bar;
  - no sideways scroll on 15 main pages;
  - the desktop dropdown still switching.
- **Not checked:** a real phone's touch events (the browser pane sends mouse clicks).

## Hosting — Netlify and Railway (Vercel removed 2026-10-16)

**Every commit to `main` deploys the site to Netlify (`arcsense-app`, www.arcsense.site; arcdex.online redirects there) and, when engine or `api/` files change, the engine to Railway (`arcdex-engine`).**

- **Vercel is gone (owner, 2026-10-16: "Remove vercel").** Vercel project `app` was disconnected from GitHub (`vercel git disconnect`), so commits no longer get a failing Vercel check. `vercel.json` and `.vercel/` were removed from the repo. The account had been blocked since 2026-10-03 (402), which is why every commit showed Vercel ✗.
- The `api/` functions run on the engine (`/api/*`, "The site's read functions run on the engine"); Netlify serves only the built files and its edge functions (`netlify/edge-functions`).
- **Env vars:** the site's `VITE_*` values are in `netlify.toml` or Netlify's environment (secrets such as `ALCHEMY_API_KEY`, `JUPITER_API_KEY`, `ACROSS_API_KEY`); the engine's are on Railway. A new `VITE_*` var takes effect on the next build.

## What This App Does

## Tech Stack

- Frontend: React 18, Vite, TypeScript, Tailwind CSS
- Web3: wagmi v2, viem v2, ConnectKit
- Contracts: Solidity 0.8.28 + Foundry. Sources in `contracts/`, unit tests in `contracts/test/*.t.sol`. Build with `bun run contracts:build` (`forge build`), test with `bun run contracts:test` (`forge test`).
- Wallet: wagmi connectors with ARCDEX's own connect modal (`src/arcdex/components/ConnectWallet.tsx`; ConnectKit was removed 2026-09-25, it was ~40% of the app's JS). Browser wallets announce themselves (EIP-6963); WalletConnect (QR / mobile) and Coinbase Wallet load their SDKs only when picked, and only the last-used wallet is reconnected on load (`lib/reconnect.ts`). Connector ids match ConnectKit's, so earlier sessions reconnect.
- Chain: Arc Testnet (Chain ID: 5042002, imported from `viem/chains`)
- Token: USDC (6 decimals) (Address: 0x3600000000000000000000000000000000000000, Chain: Arc Testnet)
- Toasts: Sonner

## Key Files

- `src/App.tsx` - Main application logic
- `src/components/` - UI components
- `src/config.ts` - wagmi config (chains, connectors, transports)

## To Run

```bash
bun install
bun run dev
```

<!-- BEGIN:convex-agent-rules -->

## This is NOT the Convex you know

<!-- prettier-ignore -->
This version of Convex may differ from your training data: APIs, conventions and
recommended components may all have changed. Before writing any Convex code,
read `node_modules/convex/docs/what-to-use-when.md` first, then the relevant
guide in `node_modules/convex/docs/`. They match the installed version.

<!-- prettier-ignore -->
If your user has no Convex account, `npx convex dev` runs a backend on this
machine only. To put the app online without an account, follow
`node_modules/convex/docs/auth.md`.

`npx convex dev` adds this block back if it's removed, so commit it with your
work.

<!-- To turn this off, run npx convex ai-files disable. -->
<!-- END:convex-agent-rules -->
