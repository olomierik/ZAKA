# SOLSENSE: setup, launch and the move from Railway and Supabase

**Renamed on 2026-12-24:** SOLDEX became SOLSENSE, and its coin will be SENSE. Folders, commands, browser storage keys, the
Convex project and this file keep the old name, so nobody loses a saved watchlist. The logo files are in `brand/`.

SOLSENSE is a forex terminal where seven agents trade pretend money (since 2026-12-27; before that, a Solana coin screener). The page is in `src/soldex`, the backend is Convex functions in `convex`, and
sign-in and wallets are Privy. It uses no Railway service and no Supabase project.

**Staying inside Convex's free plan (2026-12-27):** it was over on one thing only, database reading and writing (1.03 of 1 GB, 24 to 27 December). It counts every byte of every document read or written, across the live site and the test copy together, and starts again each month.
- **What used it:** the Screener's and Launchpads' lists, read and written whole every 30 to 45 seconds while a page was open, mostly on the test copy. Not the retired Solana agents: they only cost calls.
- **Now:** the lists are packed to half the size (`convex/lib/packed.ts`), refreshed at most every 3 minutes, and read once a refresh instead of three times. The 15-minute book keeps only its newest day (`KEPT`, `TRADES` in `fast.ts`), and the quarter dealt with is a small `leases` row (`fast-quarter`). Retired timers are gone from `crons.ts`.
- **The test copy** refreshes its lists every 15 minutes (`LIST_MINUTES` in its Convex environment).
- **To see what uses it:** `npx convex logs --prod --jsonl --success --history 5000` has `usageStats` for every run. Convex's own page is Team settings, Usage, Database I/O, Group by: Function.
- **Watch next:** each call from an MT5 robot costs about 9 KB, so one robot left on all month is about 275 MB. Make that smaller before opening the robot to everybody.

**The forex terminal (owner, 2026-12-27: "concentrate on forex pairs only… I want the Agents to be seen on the terminal"; and "see how the indicators works and signals to buy and sell"):**
- **The page:** `/agents` (`pages/Terminal.tsx`, `terminal.css`; a pair is `?pair=EUR/USD`). Pairs on the left, the chart in the middle, the seven agents on the right, each saying what it makes of the pair on screen. Then what makes them buy, and under it the person's own pretend money (`AllDay.tsx`).
- **Pairs (`src/core/terminal.ts` `PAIRS`):** 16 currency pairs, gold and silver, and 12 crypto pairs that forex brokers offer. They're the ones the agents already traded, with the same rules. No stocks, indexes or oil on the page; the agents still trade those in the public record and the older practice accounts.
- **What the agents say (`brief`):** worked out in the browser from the desk's own rules, as if the candle still going ended now. It never decides a trade.
- **Signals (`signalsOf`, `gaugesOf`):** green and red arrows are where the rules would have bought and sold. `scripts/test-soldex-terminal.ts` checks they match the agents' engine day for day. White "Bought" and "Sold" are trades the agents really made.
- **Prices:** `/desk/fx` (`netlify/soldex-edge/desk-fx.ts`), which asks Yahoo: `?board=1` for every pair at once, `?pair=…&days=1` or `&frame=15m|1h` for candles. Convex isn't used for them. Don't let Netlify's cache keep the answers: for an edge function it ignores the question, so every pair got whatever was asked first (it was live like that for about ten minutes on 2026-12-27). Each answer says what it's for (`x-desk`), and the pages and `desk.ts` refuse prices for anything else. The dev server runs the same file.
- **The main pairs in practice accounts:** EUR/USD, GBP/USD, USD/JPY and gold trade in the daily record (`desk.ts`), and those trades are now kept in `practiceFills` too. What the record holds of them is in `deskNow.holding`.
- **Tested on forex and crypto alone** (present rules, broker costs, $10,000 from 2022 to 2026): 3 main currency pairs $9,976; all 16 $9,831; gold and silver $12,353; Bitcoin and Ether $13,985; everything on the terminal $13,558, with a worst fall of 22%. In 2026 alone, everything on the terminal: $8,895. So there's no proven profit, and on currencies nothing at all.
- **Taken off:** both screeners, launchpads, coin pages, the watchlist, and the wallet's Coins, Receive and Swap pages. Old links open the terminal (`GONE` in `main.tsx`), and the files are still there. Send, Bridge out and Back up stay, reached from the account window, so nobody loses the way to their own money.

**The seven agents (owner, 2026-12-26):** the desk in `src/core` is the product. **The Agents page is one simple page (owner, 2026-12-27: "make this whole agentic trading page simple and working"):**
- Under the terminal (`components/AllDay.tsx`): one button starts $1,000 of pretend money in every pair; then it shows what it's worth, a line, what's held and why, and finished trades. The amount and markets are behind "Change the amount or markets".
- It says when the agents really last looked, and says they're late after 40 minutes without a look.
- `/agents/record` (`pages/Record.tsx`): every practice trade, the slower public record, what it must pass before real money, and the tests on past prices.
- `/simulation` is only for people who already had a once-a-day account, or whom LIVE is open to. Everybody else is sent to `/agents`.
- **Hidden, not deleted:** the old desk with its chart, floor and formulas at `/desk`, and copy vaults at `/copy`. Nothing links to them. The MT5 robot is at `/brokers`.
- Keep it this simple: a new feature goes behind a link, not on the page.
- Known limit: an account is worked out from the newest 2,000 practice trades (about two months), so before then old trades have to be summed up on the server.
The Solana agents, make-your-own, copying an agent, the tournament, outside bots and the AI connector have no page any more: those addresses open `/agents`.
Their backend and records are still in `convex`. `npx convex run agents:power '{"on":false}' --prod` stops the minute's work, and `{"on":true}` starts it again.
`/agents/crew` (linked from the wallet menu for people with a trading wallet) lists a person's old agents and lets them take their money out.

- **How a day works (`src/core/daily.ts`):** the desk looks at finished days only and trades at the next day's opening price. `runDays` does a whole stretch in one go;
  `advance` takes a kept book through only the days it hasn't dealt with, and gives the same trades.
- **On the server (`convex/desk.ts`):** every 10 minutes `tick` reads the 14 markets' prices (Coinbase; Yahoo, with `/desk/fx?days=1` as a spare). When a market opens for a new day,
  `take` deals with it in the public record (`deskRecord`, from `SINCE`, 27 December 2026) and `people` in each person's simulation, 40 at a time.
  - The long histories (`deskBars`) are read only when a market opens, to stay inside Convex's free database bandwidth. `deskNow` is the small one that changes every tick.
  - `npx convex logs` names a market that didn't answer. A market that was away is caught up when it returns, at the opening prices it missed.
  - The desk page reads the record from here. It works the book out itself only while the server has none.
- **People's own simulations (`/simulation`, `sims`):** one each, for signed-in people: $100 to $100,000 of pretend money and any of crypto, US stocks, and forex and gold. Pausing stops buying only.
  It takes a market from its next opening after it began, never at a price from before. The LIVE side of the switch only shows what has to happen first; nothing in `desk.ts` can reach a wallet or a broker.
- Tests: `bun scripts/test-soldex-desk.ts` runs all of it against a database in memory, with late, missing and changed prices.
- **The seven agents' strategies (chosen 2026-12-26):**

  | Rule | Markets | Buys | Sells |
  |---|---|---|---|
  | 30-day trend | BTC, ETH | a day closes above its 30-day average and above 30 days ago | when either stops being true |
  | Sharp drop | BTC, ETH, forex, gold | 3 ordinary days (ATR 14) under the 10-day high, above the 200-day average | over the 10-day average (20 for forex), or after 30 days |
  | Short dip | the 8 stocks | 2-day RSI under 10, above the 100-day average | over the 5-day average, or after 20 days |

  - Size: a quarter of the book at most, less in wilder markets (0.5% ÷ the average daily range). No borrowing. Buying stops after a 20% fall. There is no stop-loss: one Bitcoin trade in 2026 lost 37%.
  - **How they were chosen:** the old minute-by-minute rules lost to their own costs on real prices. 45 slower rules were tried on 1-hour, 4-hour and daily prices, with costs of 0.27% (crypto),
    0.31% (stocks), 0.04% (forex) and 0.30% (gold) there and back. Nothing on 1-hour or 4-hour prices beat simply holding. These daily ones did, on our markets to the end of 2025 and on
    29 other coins and 22 plain funds they weren't tuned on. Then they were fixed, and 2026 was opened once.
  - **Overnight fees (retested 2026-12-26):** a broker charges on the whole trade for each night it's held. Shares: the US interest rate plus 2.5% a year (Pepperstone's cost document, June 2026).
    Gold about 5%, EUR/USD 2.6%, GBP/USD 1.4% (IC Markets' nightly figures). Crypto at a broker: 16% (IG), 20% (IC Markets), 22.5% (Pepperstone); in a wallet, nothing.
    `usualNights` in `daily.ts` charges today's rates in the public record, the simulations and every chart test, with crypto counted as held in a wallet. Update `NIGHTS` when interest rates move.
  - **Results after all of that, $10,000 each time (agents / luck's middle result of 60 tries with the same fees / deepest fall):** 2018 to 2024 $46,538 / $14,991 / 14.4%. 2025 $11,624 / $9,803 / 6.2%.
    **2026, unseen: $9,879 / $8,982 / 9.7%**, better than 51 of 60 lucky books, which isn't proof. With crypto at a broker too, at 20%: $37,789, $11,336 and $9,578.
  - **One market at a time, after fees (2018 to 2024 / 2025 / 2026):** crypto in a wallet $36,592 / $11,113 / $9,763. Shares $13,221 / $10,183 / $9,870. Gold $10,891 / $10,288 / $10,115, on only 3 to 7 trades a year.
    **Forex pairs alone $9,711 / $10,113 / $10,071 on 4 or 5 trades a year, and worse than most lucky books in the years the rules were chosen on: there's no sign of an edge there.** Don't sell the agents as a forex product.
    BTC and ETH fell 44% and 47% in 2026.
  - Don't re-tune on 2026: it's been seen now. The public record is the next fair test. The stocks are today's winners, which flatters the early years.
- **Robinhood Chain coins** go past the Guard but aren't traded, because there are no past prices to test on. The Robinhood Chain copy vault is closed for the same reason.
- **Copy vaults** take the desk's new trades when the visitor's page next sees them, at the price then.
- Tests: `bun scripts/test-daily.ts` (no peeking ahead, one record, costs, sizes, limits). The older minute engine (`engine.ts` `step`, `strategies.ts`, `replay.ts`) is only used by `test-core.ts` now.
- **Not proven:** see the proof gate in `src/core/proof.ts` (300 trades, 1.2 profit factor, 20% drawdown, better than luck).

| File | What |
|---|---|
| `convex/market.ts` | The board (one shared document, refreshed at most every 3 minutes while someone has it open), coin pages, search, candles and trades |
| `convex/lib/market.ts` | Reading market data and ranking coins; tested by `bun scripts/test-soldex.ts` |
| `convex/launches.ts`, `convex/lib/launch.ts` | The launchpad lists (New, About to graduate, Graduated) and which launchpad each coin came from |
| `convex/wallet.ts` | What a wallet holds, for the portfolio page |
| `src/soldex/lib/swap.ts` | Trading: quotes, the checks before signing, and sending |
| `src/soldex/lib/account.ts`, `src/soldex/lib/PrivyRoot.tsx` | Who is signed in and which wallet trades; Privy's code, loaded beside the page |
| `convex/watchlist.ts` | Signed-in people's watchlists |
| `convex/settings.ts` | The official token's address |
| `convex/auth.config.ts` | Which Privy app may sign people in |

Data comes from DexScreener's, GeckoTerminal's and Jupiter's public APIs, and from Solana itself.

## Live trades

A coin page reads its pool's trades straight from Solana, in the visitor's browser, through PublicNode's free RPC
(`src/soldex/lib/live.ts`, with the reader in `api/_solSwaps.ts`). New trades show a few seconds after they
land and move the header price and the chart's newest candles.

- **GeckoTerminal** still gives older trades and chart history, which an RPC can't practically provide. If it doesn't
  answer, the live trades make the chart by themselves.
- Pools priced in SOL or USDC are read. Others (ZEC, USDT…) stay on GeckoTerminal, and so does a pool whose trades
  disagree with the coin's market price by 2 times or more.
- Reads ask for transaction version 1: most Solana transactions use it now, and asking for 0 returns an error for each.
- A faster RPC (Alchemy, Helius) would replace the address in `lib/chain.ts` and `api/_solCore.ts`, and its host must be
  allowed in `netlify.toml`.

## SOL Finder

`/claim` shows how much SOL a wallet can take back from its coin accounts, and claims it (`pages/Finder.tsx`,
`lib/claim.ts`; the sums are in `convex/lib/claim.ts`). Anyone can check any address; claiming needs that wallet connected.

- **Empty accounts** are closed for their whole deposit. **Accounts with coins** give back only what they hold over
  today's deposit (`WithdrawExcessLamports`), and stay open. Solana has cut the deposit three times since September 2026
  (SIMD-0437), with two more cuts planned, each of which frees more.
- **Left alone:** wrapped SOL, and closing any account that is frozen, that someone else may close, or that holds back
  fees or a private balance.
- **The fee:** 5% of each transaction (20% until 25 December 2026, when the owner lowered it), sent by a transfer at its end to `FEE_WALLET` (`lib/claim.ts`). That wallet pays none.
  80% of every fee (4% of a claim) goes to buying and burning SENSE, the owner's decision on 2026-12-24 (it was half).
  **That is done by hand by the owner; nothing in the code buys or burns.** The wallet also gets other SOL, so the claims are what to add up.
- **Share links** (`/claim?ref=<wallet>`, `lib/sharer.ts`; the owner's decision on 2026-12-25): half the fee, 2.5% of the claim, goes to
  the wallet in the link, by a second transfer in the same transaction. The claimer pays 5% either way and is told whose link
  it is. The last link opened counts for 30 days. Nobody is paid for their own link, and the fee wallet's has none.
  A wallet that holds no SOL can't be sent a small amount (the whole claim would fail), so `canReceive` checks first and
  the fee stays whole. Those claims take 11 accounts or 9 surpluses, so they're no larger than the ones Phantom accepts.
  `stats.earned` says what a link has earned, read from Solana with the other claims.
- **Before signing:** each transaction is tried out on Solana, and the wallet must gain the SOL promised. An account
  Solana won't let go is dropped and the rest tried again.
- A transaction closes 12 accounts or takes 10 surpluses, never both. Wallets that ask their owner get one transaction per
  approval, one after another; the wallets SOLSENSE makes sign 5 at a time. A check returns the 1,000 largest.
- **Phantom warned that the first claim was unsafe (2026-12-24)** and it was not signed. Claims then filled about 1,100 of
  a transaction's 1,232 bytes; Phantom's docs say not to come near the limit and to state the data limit, so both changed.
  Then single transactions landed (Phantom adds a check per account, 618 bytes became 880), but its approvals of 5 at once
  never did, so those are gone. If it still warns, the site's owner sends Phantom's review form (docs.phantom.com, "Domain and transaction warnings").
- **One claim at a time.** A second tap used to start a second claim beside the first, so every request came twice and
  Phantom blocked the used-up one (2026-12-24). Now one runs per wallet and browser, each request waits for the last to
  arrive, and an account signed for is never offered again.
- **Try claims out with a wallet's own checks in them.** Phantom's load another program, so a data limit that was fine for our
  transaction alone made 63 real ones fail (2026-12-24). It's now 10 MB.
- **When a wallet refuses:** the page offers smaller requests (4 accounts, or 3 surpluses). No setting can stop a wallet
  from blocking a site it doesn't trust; that takes the wallet maker's own review.
- **It needs `HELIUS_API_KEY` in Convex.** The free nodes refused 17 of 25 lookups on 2026-12-24. The portfolio and
  Withdraw use the same lookup.
- The share picture is drawn in the browser (`lib/shareCard.ts`).
- Tests: `bun scripts/test-soldex-claim.ts`. On 2026-12-24, claims for real wallets were tried out on mainnet and all
  worked where the wallet had SOL for the fee. The first real claims landed the same day, 10 accounts each.

## SENSE Wallet and quantum keys

The pages for the signed-in wallet share a row of tabs (`components/WalletTabs.tsx`): Coins (`/portfolio`), Receive
(`/wallet/receive`), Send (`/withdraw`), Swap (`/wallet/swap`, the coin page's own trade box), Bridge (`/wallet/bridge`) and Quantum key (`/quantum`).

- **The key** (`lib/quantum.ts`): ML-DSA-44 from 32 random bytes, made in the browser with `@noble/post-quantum`. The backup is
  the only copy. The root follows Solana's planned registry (github.com/solana-program/pq-key-registry, docs/PROTOCOL.md v1,
  read on 2026-12-25) as an imported key, with ML-DSA-44 alone in the key set.
- **Linking** is one memo, `solsense-pq:v1:<root>`, signed and paid for by the wallet. `convex/quantum.ts` reads the memos back.
  The newest one counts. Nobody can link a key to a wallet they can't sign for.
- **It protects no coins.** Say so wherever it's mentioned. Don't call it the first either: Dirac published memo-linked keys
  on 2026-12-06, and Squads and Blueshift have used quantum-safe signatures on Solana before.
- **What would protect coins** is a program that also asks for the quantum-safe signature before it pays out. That needs its
  own program, and an independent audit before it holds anyone's money.
- Tests: `bun scripts/test-soldex-quantum.ts`, with NIST's published keys.

### Bridge

`/wallet/bridge`: out of Solana. SOLSENSE adds no fee.

**USDC to Base, Ethereum or Arbitrum goes through Circle** (`lib/cctp.ts`, CCTP v2 with its forwarding service). It needs no
key and nobody's float: the USDC is burned on Solana and Circle issues it over there.

- The burn itself names the network, the address and the most Circle may keep (its share, about 0.01%, plus delivery: about
  $0.05 to Base, $0.07 to Arbitrum, $0.50 to $0.90 to Ethereum on 2026-12-25). Circle's contracts enforce all three.
- Circle's program writes each transfer to a fresh account, which signs after the wallet does. Its rent, about 0.0015 SOL, is
  the wallet's. Circle lets it be claimed back after some days; that isn't built.
- Circle's docs don't say outright that delivery works *from* Solana, but its fee service prices it and real transfers show it
  (425PWpfg… on 2026-12-25). BNB Chain isn't one of Circle's networks.
- Nobody else has to finish a transfer, but anyone may: `destination_caller` is left empty.

**Everything else goes through Relay** (`lib/bridge.ts`), once its key is saved: SOL, other coins, and BNB Chain. One deposit
on Solana, and Relay pays the address on the other side.

- A quote is refused unless its order pays exactly the address, network and coin asked for, makes no calls, refunds only the
  person, and the deposit is for that order and amount. The deposit is then tried out on Solana.
- The cost is worked out from our own prices (ETH and BNB by their Wormhole coins on Solana): over 3% has to be agreed to,
  over 30% is stopped.
- **It needs `RELAY_API_KEY` in Convex**, from dashboard.relay.link. Without it only Circle's USDC routes show. Relay has limited
  quotes without a key since 2026-12-11, and shuts the old versions on 2027-02-23, so `convex/bridge.ts` uses `/quote/v3`.
  Its answers were built from Relay's docs; check a real one when the key arrives.
- **Into Solana isn't built yet:** Relay's deposit addresses need the key too.
- Tests: `bun scripts/test-soldex-bridge.ts`: Circle's bytes and accounts against a real transfer, a whole transfer on a
  pretend network, and Relay's recorded answers with 33 tampered ones.

## Withdrawing

`/withdraw` sends SOL or a coin to any Solana wallet (`pages/Withdraw.tsx`, `lib/withdraw.ts`). It's linked from the account
window and the portfolio.

- **Before signing:** the address must be a wallet (not a coin, a pool or a program), the whole address is shown for
  review, and a trial run on Solana must take exactly the amount and deliver it.
- **Wallets Privy made** sign without a pop-up, so they need a sign-in from the last 15 minutes. Other wallets approve
  each transfer themselves.
- **Sending:** the same signed bytes are sent again until Solana confirms, so a transfer can't happen twice.
- **SOLSENSE takes no fee.** The network costs about 0.00002 SOL, and about 0.0008 SOL more when the other wallet has
  never held that coin.
- Tests: `bun run test:soldex`. On 2026-12-24 transfers of SOL, BONK, WIF and a Token-2022 coin were tried out on mainnet
  from real holders' addresses without sending. A real withdrawal hasn't been made yet.

## Trading

People buy and sell on each coin's page with their own wallet. Jupiter builds the trade, their wallet signs it, Jupiter
sends it. SOLSENSE never holds coins or keys. The visitor's browser talks to Jupiter directly, so each visitor has their own
free allowance and no key is needed.

Before the wallet is asked to sign, SOLSENSE checks that:

- the quote is for the coins, amount and wallet on screen, with a fee of at most 1% and a minimum within 15% of the price;
- the transaction gives nobody permission over the wallet's coins;
- a trial run on Solana takes no more than the amount (plus 0.01 SOL for fees) and delivers at least the minimum.

A price 15% or more off the market, or a coin whose creator can freeze or take coins, needs a tick first. 50% off is refused.

**Fees:** SOLSENSE takes none today. Jupiter keeps 0.1% (0.5% on coins under a day old). To earn 0.5% on trades, make a referral
account at referral.jup.ag with token accounts for SOL and USDC, and set `VITE_JUP_REFERRAL_ACCOUNT` in Netlify. Jupiter
keeps a fifth of it.

**Tests:** `bun scripts/test-soldex-trade.ts` (offline: tampered quotes and transactions refused) and
`bun scripts/check-soldex-trade.ts` (live: real buys and sells up to the signature, which the script always refuses).

## Launchpads

| Launchpad | Coins on their curve come from | Progress to graduating |
|---|---|---|
| Pump.fun, Meteora, Bags | DexScreener, every 30 seconds | read from the curve on Solana (Pump.fun, Meteora) |
| LaunchLab, LetsBonk | GeckoTerminal, one launchpad per refresh | read from the curve on Solana |
| StonkFun, Moonshot, Heaven, Boop, Moonit | GeckoTerminal, one launchpad per refresh | not read |
| Any of them, seconds after launch | Jupiter's list of newest coins | once DexScreener has the pool |

Graduates come from the same sources and Jupiter's trending lists. "About to graduate" means at least 50% of the way, $2K of
market cap and $100 traded in the last hour. The lists are refreshed only while someone has the Launchpads page open.
GeckoTerminal refuses Convex often, so its launchpads fill in slowly until `COINGECKO_API_KEY` is set.

## Run it on this computer

Two terminals. The first runs the backend, the second the page at http://localhost:5173.

```powershell
npx convex dev
```

```powershell
bun run dev
```

`.env.local` holds `VITE_CONVEX_URL` (written by Convex). Use `localhost`, not `127.0.0.1`: Privy allows only that name.

## Sign-in and wallets (Privy)

Since 2026-12-24, Privy does both: one **Sign in** button, by email or with a Solana wallet. It opens by itself once for
someone who arrives on the landing page, and never on other pages.

- **Staying signed in (`src/soldex/lib/staySignedIn.ts`):** Convex gives up for good after one missing token, for example when a computer wakes without internet. This asks
  Privy again until there is one, at once when the page or the connection comes back. Test: `bun scripts/test-soldex-signin.ts`.
- **A wallet for people without one:** signing in by email makes a Solana wallet. Privy keeps its key; SOLSENSE never sees
  it. Trades from it are meant to need no pop-up, but the Privy app's own setting can still ask. To move coins out, people
  use Withdraw, or export the key.
- **Backup (/wallet/backup, `pages/Backup.tsx`):** shows the key in Privy's own window, within five minutes of signing in.
  Someone with an older session presses **Confirm it's you**: it signs them out and asks Privy for the same email again
  (`signInAgain`). Until 2026-12-25 the export button was in the account window, refused older sessions with a message at the
  very bottom, and said nothing when Privy's window failed. The page also says how to get back in, and links another wallet
  as a second way in, for someone who loses their email.
- **Settings are in Privy's dashboard,** app SOLSENSE, `cmy1c5s7k011v0hjyoz2px0nf`, in the owner's `privex` team (made on 2026-12-24;
  ARCDEX's app was under another Privy login): sign-in methods, allowed
  sites and the app's name. Solana wallet sign-in must be on there, or Privy refuses every wallet with a 403. A new domain
  must be added to its allowed sites.
- **Speed:** Privy's code is large and its own window waits for a secure frame, about 10 seconds in all on a 2 Mbps phone
  line. So SOLSENSE's own sign-in window shows at once (`SignInWindow`) and hands the email or wallet choice to Privy when
  it's ready. Privy starts downloading only after the page's first prices (`firstData` in `lib/hooks.ts`).
- **Convex** accepts Privy's sessions through `convex/auth.config.ts`. Watchlists saved under Clerk accounts don't carry over.
- **Netlify:** the build needs more memory, and two public keys inside Privy's code are listed as not secret
  (`netlify.toml`). `bun scripts/test-privy.tsx` fails if a Privy update changes them.

## The official token

Set it, with no deploy needed (add `--prod` for the live site; an empty address takes it down):

```powershell
npx convex run settings:setOfficialToken '{\"mint\":\"TOKEN_ADDRESS\"}'
```

The old Solana coin had no holders and is removed. SOLSENSE’s official coin is SOLSENSE (`$SENSE`) and will launch on PONS on Robinhood Chain (chain 4663). Until that `0x` address is set in `src/core/tokenConfig.ts`, the desk shows `SOLSENSE ($SENSE) · Launching on PONS (Robinhood Chain 4663)` and does not list a contract.

## Launch

1. **Convex:** done on 2026-12-24. The project is `soldex` in the `godvil-consult` team, with the backend on its
   development deployment, `intent-puffin-826`. The production deployment is empty until the first launch.
2. **Convex variables,** on the production deployment: `COINGECKO_API_KEY` (optional). `CLERK_FRONTEND_API_URL` is no
   longer read.
3. **Clerk, no longer used:** it did sign-in for part of 2026-12-24, before Privy. Its app still exists, and so do its DNS
   records; both can go once Privy has run live for a while. For going back:
   - These records are in Netlify's DNS for arcsense.site:

     | Type | Name | Value |
     |---|---|---|
     | CNAME | `clerk` | `frontend-api.clerk.services` |
     | CNAME | `accounts` | `accounts.clerk.services` |
     | CNAME | `clkmail` | `mail.3wov4odjid6f.clerk.services` |
     | CNAME | `clk._domainkey` | `dkim1.3wov4odjid6f.clerk.services` |
     | CNAME | `clk2._domainkey` | `dkim2.3wov4odjid6f.clerk.services` |
     | TXT | `_dmarc` | `v=DMARC1; p=none;` |
   - Its GitHub app belongs to the `olomierik` GitHub account. Its Google keys are from the Google Cloud project
     `soldex-518706`, whose app is published; Google confirmed that arcsense.site is ours on 2026-12-24 (the
     `google-site-verification` TXT record in Netlify's DNS).
   - `/privacy` and `/terms` (`src/soldex/pages/Legal.tsx`) describe what the code stores and which services it
     contacts. Change them when that changes. They haven't been checked by a lawyer.
4. **Netlify variables:** `CONVEX_DEPLOY_KEY` (secret, from the Convex production deployment). `VITE_CLERK_PUBLISHABLE_KEY`
   is no longer read.
   - Previews of pull requests and branches don't get the deploy key, on purpose: it would let an unapproved change reach
     the live backend. They build the pages only and read the test copy's backend (`netlify.toml`).
5. Merge to `main`. **Netlify then replaces the site now at arcsense.site with SOLSENSE.**

## Every old key, and where it goes

Names only: values stay in Railway, Supabase and Netlify until the owner moves them. In the Convex dashboard, Settings →
Environment Variables accepts several `NAME=value` lines pasted at once.

### Moves to Convex

| Key | Why |
|---|---|
| `JUPITER_API_KEY` | Optional: launchpad names and new coins get Jupiter's own rate limit (it was a Netlify secret) |
| `HELIUS_API_KEY` | What a wallet holds, for SOL Finder, the portfolio and Withdraw. Save it on both the test and the live deployment: `npx convex env set HELIUS_API_KEY`, then again with `--prod`. It asks for the key, so it never shows in a command |
| `COINGECKO_API_KEY` | Charts and trades get their own rate limit. Optional since live trades come from Solana: it only makes chart history more reliable. The free limit is a handful of calls a minute, and Convex's cloud shares its address with other apps, so it was refused on the first try (2026-12-24). Visitors' browsers then ask GeckoTerminal themselves, which softens it but doesn't replace the key |

### Replaced: nothing to move

| Old key | Replaced by |
|---|---|
| `DATABASE_URL`, `REDIS_URL`, `REDIS_PUBSUB` | Convex's own database and live updates |
| `SUPABASE_URL`, `SUPABASE_SECRET_KEY`, `SUPABASE_SERVICE_ROLE_KEY`, `SUPABASE_ANON_KEY`, `VITE_SUPABASE_*` | Convex |
| `ARCDEX_SESSION_SECRET`, `AUTH_SECRET`, `JWT_SECRET`, `PRIVY_APP_ID`, `VITE_PRIVY_APP_ID` | Privy; its public app id is in the code |
| `WS_ALLOWED_ORIGINS`, `TRUST_PROXY`, `LOG_LEVEL`, `METRICS_TOKEN`, `ENGINE_ROLE`, `PORT`, `SITE_*`, `VITE_ARCDEX_WS_URL` | Convex runs the servers |

### Only for features SOLSENSE doesn't have

Copying a secret nothing reads only adds a place it can leak from. Move these if the feature is ever rebuilt.

| Feature | Keys |
|---|---|
| Card deposits | `MOONPAY_*`, `CIRCLE_*`, `ENTITY_SECRET`, `ONRAMP_*` |
| The old fee ledger | `JUP_REFERRAL_ACCOUNT` (`VITE_JUP_REFERRAL_ACCOUNT` is used: see Trading) |
| Email and push alerts | `RESEND_API_KEY`, `MAIL_FROM`, `VAPID_*`, `PUSH`, `ALERT_WEBHOOK_URL` |
| Admin panel, trade switch, fee sweeper | `ADMIN_*`, `GLOBAL_KILL_SWITCH`, `KILL_SWITCH_VENUES`, `FEE_RECIPIENT_EVM`, `SWEEPER*` |
| AI futures agent | `ANTHROPIC_API_KEY`, `ALGO`, `ALGO_EXPLORE` |
| Bots, copy trading, signals, practice, prediction pool, Arc futures | `BOT_*`, `AUTOTRADE_PAUSED`, `COPY`, `TIERS_*`, `SIG_*`, `SIGNALS_LAUNCHPAD_ONLY`, `PRACTICE`, `PREDICT_POOL*`, `UPDOWN`, `PERPS*`, `TRENCH*` |
| Other chains | `ARC_*`, `VITE_ARC*`, `ACROSS_*`, `ALCHEMY_API_KEY`, `VITE_HL_*`, `VITE_STARKNET_*` |

### Railway: stopped, being retired

Checked 2026-12-24: the owner is leaving Railway. All three services (engine, Postgres, Redis) are stopped over an unpaid
invoice; the Postgres and Redis volumes are still there. The engine has 15 variables, and SOLSENSE reads none of them:
`ADMIN_EVM_ADDRESSES`, `ARCDEX_SESSION_SECRET`, `BOT_LIVE_GRADES`, `BOT_LIVE_SIGNALS`, `BOT_PAPER_SIGNALS`,
`BOT_WALLET_SECRET`, `CIRCLE_ONRAMP_API_KEY`, `DATABASE_URL`, `LOG_LEVEL`, `REDIS_URL`, `RESEND_API_KEY`,
`SIGNALS_LAUNCHPAD_ONLY`, `SUPABASE_SECRET_KEY`, `TRUST_PROXY`, `WS_ALLOWED_ORIGINS`. `COINGECKO_API_KEY` isn't among them:
get it from CoinGecko's developer dashboard.

**Bot and copy-trading wallets:** their private keys are in the Railway Postgres, encrypted with `BOT_WALLET_SECRET`. The
owner confirmed on 2026-12-24 that all of them are empty (their word; not checked on-chain, because the addresses are in
the stopped database). So neither has to be kept for SOLSENSE, and the Railway project can be deleted. That is permanent: it
also removes the old app's trade records, fee ledger, comments and analytics.

**Supabase** is separate. Export whatever should be kept (profiles, posts, clans) before deleting it: none of it has been
copied into Convex.
## Not carried over from ARCDEX

Futures, predictions, the bridge, bots, copy trading, clans, the feed, alerts, other chains and
languages. Their code is still in the repository (`src/arcdex`, `engine`, `api`) but the site no longer builds it.

## Analytics

`/analytics` (public, linked in the footer) shows visitors, SOL Finder use and claims. `convex/stats.ts` keeps the numbers.

- **Visitors:** each browser makes a random number (`src/soldex/lib/visit.ts`) and sends it once a day, and when it first checks a wallet or presses Claim. No wallet, name or IP address is stored with it. Browsers sending Do Not Track or Global Privacy Control are not counted. `NEW_PER_MINUTE` limits how fast a script could raise the count.
- **Claims:** a cron reads the fee wallet's transactions from Solana every 5 minutes. `convex/lib/stats.ts` decides what is a claim: the fee has to match what came out. The fee wallet's own claims are kept apart and shown separately.
- **How claims end:** `stats.tried` counts each press of Claim by day, wallet app and outcome (`started`, `claimed`, `refused`, `no-sol`, `nothing`, `checks`, `wallet`, `failed`, `unsure`), with no browser number or wallet. It isn't on the public page: read it with `npx convex data tries --prod`. More `started` than the rest together means pages closed or wallets that never answered. Added on 2026-12-25, after a visitor pressed Claim and nothing said why it stopped.
- **Tests:** `scripts/test-soldex-stats.ts`, part of `bun run test:soldex`.
- The privacy page describes this. Change them together.

## Strategy lab (`/lab`, 2027-01-01)

eric's 8-page "AI Trading Desk" plan, run on Convex timers around the clock. **Paper money only:** it has no key, wallet or exchange account, so it can't place a real order. First results: [LAB-RESEARCH-2027-01.md](LAB-RESEARCH-2027-01.md) (110 ideas, none passed).

| Page | Where | What |
|---|---|---|
| 01 Records | `convex/lab.ts` (`labIdeas`), `.claude/` | a card for every idea; buried ideas and their copies (`isCopy`) never come back; the latest 25% of history is hidden |
| 02 Lead and red team | `src/core/lab/pipeline.ts` | two scores of 12, the lower counts, 9 to go on; napkin test 12 of 20 |
| 03 Scanner | `convex/labRun.ts` `scan`, `families.ts` | every 2 hours; 13 behaviors; up to 4 ideas a day, one pending a behavior; prices over 10 minutes old are skipped |
| 04 Lab | `evaluate` | fake twins 24 hours early and late, and the same trades on BTC |
| 05 Gates | `evaluate`, `GATE` | 2 of 3 periods, profit factor 1.2, 8% worst fall, 120 trades (30 hidden), 3× slippage, a late entry, without the best 3, and a luck test that tightens with every look at the hidden data |
| 06 Risk wall | `src/core/lab/risk/wall.ts` | `WALL`; Claude may not edit this folder or clear the STOP flag (`.claude/settings.json`, `.claude/hooks/guard.mjs`) |
| 07 Paper trading | `convex/lab.ts` `paper`, `review` | every 10 minutes; approved strategies only; skipped signals followed as imaginary trades; reviewed hourly, judged every 20 closed trades |
| 08 Night shift | `src/core/lab/shift.ts` | Dar es Salaam: 01:00 summary, Sunday 02:00 three ideas, Sunday 04:00 red team, 07:00 brief |

- **Changed from the plan, and why:** records are Convex tables, not files, because the site has no disk that lasts. The scanner and both scores are code, not Claude, so nothing costs money to run. The luck test is an addition.
- **The owner's controls:** the buttons on `/lab` work for one account, named in Convex's `LAB_OWNER` (Dashboard → Settings → Environment variables). Signed in with no owner set, the page shows the account's own name to paste there. Without it: `npx convex run --prod lab:approve '{"key":"…"}'`, `lab:pause`, `lab:clearStop`, `lab:addIdea`.
- **History:** `public/history` (4 MB), built by `bun scripts/build-lab-history.ts`; the server adds the hours since from Hyperliquid, which keeps 208 days. Rebuild it within about 6 months (the brief asks), and update `HISTORY_BUILT` in `convex/lab.ts`.
- **It runs out:** about 110 distinct ideas, a month at 4 a day. After that it needs new behaviors in `families.ts` (`.claude/agents/researcher.md` is for that).
- **Tests:** `bun scripts/test-lab.ts` (in `test:soldex`): no peeking ahead or at the hidden data, random prices pass nothing, a planted edge passes, a test for every case the wall blocks, restarts, duplicates, stale prices, STOP.

## The coin checker (/check)

Free: anyone pastes a coin from Solana, Ethereum, Base, BNB Chain, Arbitrum or Robinhood Chain and gets a report. It's the first step of SENSE Certified (a $10 certificate, not built yet).

- **The standard: `convex/lib/standard.ts`.** Every rule, its lines (`LINES`), its published words and how it's judged, in one list. The report, `/check/standard` and the tests all read it. Change a number or a rule: raise `VERSION`, so the record of the old one stays apart, and change the date on the page.
  - Verdicts: any broken rule = "Doesn't meet our standard"; any warning = "Has warning signs"; one of `MUST` without an answer, or the launch of a coin under 30 days old, = "Not enough to judge"; else "Meets our standard". Never the word "safe".
- **Solana: `checkSol.ts`.**
  - The mint's powers; the biggest wallets (people are told from pools and programs by the ed25519 curve).
  - The launch: back through the curve's or first pool's history to the transaction that first filled it. Who bought in that block, what the creator took (inside the launch transaction too), and which early wallets one hidden wallet paid for. Busy payers (1,000 transactions in 3 days) are exchanges and link nobody.
  - Three recent buyers' sales: Jupiter builds each, `simulateTransaction` runs it, nobody signs.
  - Jupiter and GeckoTerminal answer "too many requests" to Convex's shared servers now and then: each is asked again, then the launchpad comes from our own `origins` table or the coin's address, and trades from Solana (40 at most, too few to fail a coin for circular trading).
  - Older than 12,000 transactions on its curve, or part of the first block missing: "couldn't read back to its launch".
- **Ethereum-type chains: `checkEvm.ts`.**
  - The contract's code (`engine/src/intel/bytecode.ts`), its owner, upgrade slots.
  - Up to 5 holders each sell half of what they have, in one `eth_simulateV1`: through the chain's main v2 exchange when the pool is one of its, else an approval and the move into the pool as Permit2 makes it.
  - Trades from transfer logs, contracts (bots) left out; GeckoTerminal's list when there are under 40.
  - Young coins' holders are counted from every transfer, and only believed when they add up to the supply. Older ones' come from GoPlus, as do some locks.
  - The time a block takes is measured on every check: Base's had changed.
  - Not read here: linked wallets, and on BNB Chain the launch of a coin older than about 35 minutes: no free node there gives older transfers. Young BNB coins therefore mostly end at "Not enough to judge" at best.
- **Other checkers** (GoPlus, honeypot.is) are shown as opinions. GoPlus saying "can't be sold" counts only when our own test couldn't run. honeypot.is never counts: on 26 December 2026 it called KEYCAT, AIOT and others traps while thousands of people sold them.
- **`convex/check.ts`:** `find`, `start` (20 a minute for everyone; a report under 3 minutes old is reused), `run` (70 seconds at most), `report`. Solana checks use `HELIUS_API_KEY` for at most 150 checks a day, about 30 calls each, then public nodes, which are slow and refuse a lot. The test copy has no key, so launches often aren't read there.
- **The record:** a coin's first check under each version goes in `checkRecords` with its price after 1, 6 and 24 hours (`follow`, every 10 minutes); `checkTotals` adds them up, and the page shows a verdict's results from 30 coins on. "Crashed" is 80% down in a day, or a pool emptied.
- **Checking coins by ourselves** (`sample`, every 30 minutes: one new Solana graduate, one new coin from another chain) builds the record without waiting for visitors. Off until `npx convex run check:setSampling '{"on":true}' --prod`.
- **Tests:** `bun scripts/test-soldex-check.ts` (nothing is asked of any network; two coins recorded by `scripts/capture-soldex-check.ts`). 16 planted bugs were all caught.

## Mission control (/agents)

`/agents` is the seven-agent desk: Ingest, Safety Guard, Regime, Strategy, Risk, Execution and Allocator, as plain rules with no AI service. How it trades and how it tested is under "The seven agents" at the top of this file.

The desk chart (`src/soldex/components/AgentChart.tsx`) draws the last 200 days with TradingView `lightweight-charts`, the averages the rules use, and a marker on each trade with what all seven agents said. "Test the last 200 days" runs the same agents on that market alone, with a $10,000 book of its own.

**The MT5 robot (`/brokers`, `convex/robot.ts`, `convex/lib/robot.ts`, `public/robot/SOLSENSE.mq5`; demo accounts only, built 2026-12-26):** a person installs a small Expert Advisor in their own MetaTrader 5, and each trade in the agents' public record is placed there too, as the same share of that account. The owner chose this over broker APIs: no password, broker agreement or middleman (MetaApi and cTrader connections were removed the same day, never used).

- **How it works:** about once a minute the EA posts plain text to `arcsense.site/ea` (Netlify passes it to Convex), with its owner's key in a header: how the account stands, the prices of our markets, its open and finished trades, and refusals. The answer says when to call next, what to show, and any `BUY` or `SELL`. Everything worth deciding is decided on the server, so the agents can change without a new download. `OLDEST` in `lib/robot.ts` stops old versions buying when the EA itself must change.
- **Shut until opened.** `npx convex run robot:open '{"to":"<tokenIdentifier>"}' --prod` opens it for one person, `"on"` for everyone, and `"off"` stops new robots and every new buy (open trades are still sold).
- **Keys:** the page makes the key and shows it once; only its fingerprint is kept. One key a person, one MT5 account a key (a fingerprint of its number and server), one computer at a time. A stolen key can show someone the agents' trades; it can't reach the account. Subscriptions should gate `may` in `hello`, which stops buys and never sales.
- **Never twice:** a buy is marked sent before the EA hears of it and is handed out once, and the EA writes its tag down in MT5 before sending it. A lost answer is a missed trade. Clear, passing refusals (a closed market) are tried again for an hour. Sales are asked for until the position is gone.
- **Never real money:** the EA has demo-only built in, with no setting for it, and the server refuses anything else. The EA also refuses one trade bigger than 31% of the account, and only closes trades with its own number and tag.
- **Left alone:** trades the person made, buys over 3 hours old, prices over 3% from ours, sizes under the broker's smallest trade. Dollar accounts only. No borrowing. While MT5 is closed nothing is sold; the page says so.
- **Paying for it (`convex/plan.ts`, `convex/lib/plan.ts`, `src/soldex/components/Subscription.tsx`; owner's choices, 2026-12-26):** $29 in USDC for 30 days, after 14 free days that start at the robot's first call. The desk, results and simulation stay free.
  - **Off until switched on**, and the robot is free meanwhile: `npx convex run plan:open '{"to":"on"}' --prod`. `plan:give '{"to":"<tokenIdentifier>","days":30}'` gives someone days.
  - **How a payment is recognised:** each order has a marker, a random address nobody owns, carried read-only by the USDC transfer to the fee wallet. Our server looks the marker up on Solana and counts what our wallet really gained. The page only says "look now". One transfer pays one order.
  - **Nobody loses a payment:** orders are looked for at 2 and 12 minutes, and every 4 hours for 3 days, page open or not.
  - **When days end** the robot buys nothing new; what's held is still sold. Nothing renews by itself.
  - Tests: `bun scripts/test-soldex-plan.ts` (`--live` also tries the real transfer out on Solana, unsigned and unsent).
- **The practice pace (`convex/fast.ts`, 2026-12-26), demo accounts only:** the seven agents on Bitcoin and Ether every 15 minutes, with their daily rules read on 15-minute bars. Asked for so there are trades to watch in MT5; the daily agents trade about once a week.
  - **It loses money:** on the 90 days to 26 December 2026, 281 trades (3.1 a day), 29% won, about -4% at 0.02% a side. At 5 minutes, an hour and one minute it lost too. Never show it as the agents' results.
  - It has its own book (`fastDesk`), and the public record never hears of it. Shares, forex and gold still come from the daily agents.
  - Put a robot on it: `npx convex run robot:pace '{"owner":"<tokenIdentifier>","fast":true}'`; `false` puts it back. What it holds from the other pace is sold. Real-money robots are refused.
  - Coinbase's prices as each quarter opens, asked for again every 4 seconds until they're in. The robot is told to call every 4 seconds for a quarter's first minute, so a trade is in MT5 within seconds of the agents deciding. A buy more than 12 minutes old is left alone. Like the daily book, it stops buying once it's 20% down.
- **More markets, for practice accounts (`convex/wide.ts`, `src/core/wide.ts`, 2026-12-26):** 22 markets once a day, on robots that are on the practice pace: 10 coins, US500, USTEC, US30, US and UK oil, silver, AUD/USD, NZD/USD, USD/CAD, USD/CHF, USD/MXN and USD/ZAR. A book of its own (`wideDesk`), never the public record, never a real account.
  - **How the rules were chosen:** six well-known rules and holding, on 41 markets, on prices up to the end of 2021. The best for each group was then checked once on 2022 to 2026, with a broker's nightly fees: coins on the 30-day trend +16% a year (steadiness 0.41, with losses in 2022, 2025 and 2026); indexes on the short dip +1.9% (0.29); silver and metals on the trend +0.8% (0.04); oil and gas on the dip 0%; currencies on the sharp drop -0.8%. **Only coins and indexes made anything on both halves worth the name.** The rest trade because the owner asked to see them.
  - **All together, by the real engine, 2022 to 2026:** $10,000 to $12,891, random buying $7,836. By year from $10,000: $8,685, $14,046, $11,031, $9,896, $8,906. It stopped buying once, at 20% down. The coins are ones that still exist today, which flatters them. 2022 to 2026 has been seen now: don't tune on it.
  - Each trade is 0.4 of the usual size, a tenth of the account at most, or the broker's smallest trade up to 15%. Prices are Yahoo's, looked for twice an hour until each market's new day is in. The first day is joined at the price of that moment. Exness shuts most coins at weekends, so a trade waits up to 54 hours for its market to open, unless the agents sell first.
  - **At Exness (26 December 2026) five of the ten coins are dead listings with old prices:** AAVE, DOGE, ADA, LINK and DOT. Such trades are dropped (`FROZEN`). SOL, BNB, XRP, LTC and BCH had live prices but were shut that Saturday, with weekend spreads of 0.4% to 8%.
  - **Robot version 3 (2026-12-26)** adds 14 markets that aren't priced in dollars, for robots from version 3 only: DE30, FR40, STOXX50, UK100, JP225, AUS200, HK50, EUR/JPY, GBP/JPY, AUD/JPY, CAD/JPY, EUR/GBP, EUR/CHF and EUR/AUD. It works out a lot's dollars from the broker's own step value, and the server refuses it when that's more than 5% from our exchange rate. It also says which markets the broker lists but won't sell, and watches 80 markets instead of 40.
  - **They made the tests worse:** all 36 together, 2022 to 2026, $10,000 to $11,907 (random $7,523), against $12,891 with the first 22. All ten indexes alone lost 4.7%, where the three American ones made 2.3%. They're there because the owner asked.
  - **Found while checking it at Exness:** versions 1 and 2 counted a lot of shares or of a US index as its contract size alone (NVDA $100, not $14,249), because Exness gives those a base currency of USD. The server's sizes were right, but the robot's own ceilings (`PART`, `RealMoney`) were far too loose for them. Fixed in version 3. **Version 2 must not be used with real money.**
  - Exness let nobody buy the ten extra coins on 26 December 2026 (a Saturday). Only Bitcoin and Ether.
  - A chart keeps running the old robot after a new file is put in place: it has to be dragged on again.
  - The robot only buys, so falling markets are sat out.
- **All-day practice in the app (`convex/practice.ts`, `src/core/follow.ts`, `components/AllDay.tsx`, under My simulation, 2026-12-26):** anybody signed in follows the two practice books with pretend money, no MT5 needed. The once-a-day simulation is still there, one press away.
  - Shut until `npx convex run practice:open '{"to":"on"}' --prod`; `"off"` stops new accounts, and the practice books too unless an MT5 demo uses them. Accounts already open still show.
  - **An account is only how it began** (amount, markets, what the agents held then). The agents' trades go into `practiceFills` once, and the page works each account out from them (`practiceOf`). So it costs the same for one person or a thousand.
  - Somebody who starts joins what the agents hold, at a price at most 45 minutes old. 15-minute trades pay 0.03% each way, about what Exness charges; the rest pay the engine's costs and a broker's nightly fees.
  - The practice books start again after their 20% stop, once they've sold everything.
  - The page says plainly that this pace lost money in our tests. Keep it that way.
  - Tests: `bun scripts/test-soldex-practice.ts`.
- **Real money behind the seven agents (built 2026-12-26, shut):** two switches in `convex/real.ts`, `mt5` and `crypto`: `npx convex run real:open '{"what":"mt5","to":"<tokenIdentifier>"}' --prod`, or `"off"`.
  - **`"on"` (everyone) is refused until the public record passes the Proof Gate** (`src/core/proof.ts`: 300 finished trades and four more checks), because the site promises exactly that. It's checked again at every buy. One account can be let in to try first.
  - **MT5, real accounts:** the owner says yes on the page and picks a loss limit (10, 20 or 30%), then types `RealMoney` in the robot's inputs: the most dollars the agents may hold. Sizes come from that amount less what they've lost. At the loss limit everything is sold and it stops until its owner starts it again. "Stop and sell everything" does the same.
    - Robot version 2 holds to `RealMoney` by itself, whatever the server says, and leaves a stop 25% under each real buy at the broker for when the computer is off. On past trades (2018 to 2026) 7 of 790 fell that far: the stop would have helped in 4 and hurt in 3.
    - A robot set up for a demo never trades a real account, and the other way round.
  - **Crypto, LIVE (`convex/coins.ts`, `coinTrader.ts`, `lib/coins.ts`, `components/CoinLive.tsx`, under My simulation):** Bitcoin (cbBTC) and Ether (Wormhole ETH) bought with the person's own USDC in their own Privy trading wallet. The wallet's rules only allow swaps through Jupiter. $50 to $5,000, loss limit checked every 5 minutes.
    - Every swap is compared with the agents' own price (2% for a buy; a sale allows more each time it fails), tried out on Solana, written down before it's sent, and booked only from Solana's record.
    - The one subscription covers both. There's no share of profits.
  - Tests: `test-soldex-robot.ts` and `test-soldex-coins.ts` (`--live` has the real Jupiter build each swap and tries it out, unsigned). No real trade has been made yet.
- **Building it:** MetaEditor (part of MT5) turns `SOLSENSE.mq5` into `SOLSENSE.ex5`, which goes beside it in `public/robot`: `MetaEditor64.exe /compile:<file.mq5> /include:<the MT5 data folder's MQL5> /log:<file>`. Put both files' fingerprints in `built.txt` (the test checks them, so an old build can't ship). Built 2026-12-26 with 0 errors and 0 warnings. Tried the same day in the owner's MT5 on an Exness demo account (hedging), against the test copy with a build that calls it: connected, found 12 of 14 markets (no SPY or QQQ there), bought 0.02 BTC 34 seconds after the order and sold it, with the same price and result on both sides, and waited quietly on EUR/USD while forex was closed. Not tried yet: a netting account, another broker, a forex or share fill, MT5 closing mid-trade.
- Tests: `bun scripts/test-soldex-robot.ts`, the real server against a pretend MetaTrader. `src/core/brokers.ts` is left from the old form, and only `test-core.ts` uses it.

Copy vaults (`/copy` and `/agents/copy`; `src/core/copytrade.ts`) follow that same desk on paper. Three vaults: Majors + Forex Conservative (10% performance fee, 8% default drawdown stop), Multi-Market Balanced (15%, 12%), and Solana High-Beta (20%, 15%). A follower picks an allocation from $500 to $100,000 and a max-drawdown cap. Desk fills that match the vault are mirrored in proportion, with the same fee and slippage model. The performance fee is charged only when realized equity makes a new high-water mark; a drawdown and a recovery back to the old high are not charged again. Breaching the cap pauses copying, with Reset / resume. State stays in this browser (`solsense:copytrade:v1`). Live copy is non-custodial and stays locked until the proof gate passes. Tests: `bun scripts/test-core.ts`.

## Gold by the hour (2026-12-27)

The owner asked for gold strategies from X and GitHub, read on several timeframes, that can start at $50, compound and improve themselves. **Pretend money and MT5 demo accounts only.** It isn't proven to make money, and nothing may say it is.

- **Rules (`src/core/gold.ts`), traded together, both ways:**
  - *New York open:* the range from 9:00 to 9:30 in New York, followed out until 13:30. Target twice the stop.
  - *Asian range:* 0:00 to 7:00 UTC, followed out until 16:00, only the way the hourly chart is going (its 200-hour average).
  - *Four-hour trend:* past the highest or lowest of the last 20 four-hour candles, with a stop four usual candles behind.
  - Day trades are out by 16:45 in New York. A range missing over a tenth of its candles isn't believed.
- **Size:** 1% of the account at the stop, so it compounds. At most 4% when the broker's smallest trade is bigger, at most five times the account in gold, none after losing 4% in a day, none when the spread is over a tenth of the stop.
- **Learning:** a rule that lost over its own last 30 trades drops to a quarter of its size until they make money again (`trust`). It changes sizes, never the rules.
- **How they were chosen:** nine ideas from X (@rackscrypto_, @ZenomTrader, @xauusdglobalcom, @GTlaurin, @TheH0n3stTrader, @dee_fvg, @QuantifiedStrat) and GitHub (datxbt/xauusd-research-ORB, ilahuerta-IA/backtrader-pullback-window-xauusd, MT5-Automation-Labs/mt5-gold-scalper-ea), ideas only, no code copied, settings picked on 2020–23, checked on 2024 to July 2025, then once on all of 2026. Spread $0.20 to $0.25 an ounce (Exness showed $0.20).
  - The sweep-and-reverse lost with every setting before 2026 and in 2026; the z-score scalp lost with every setting in both earlier periods.
  - From $50 at a cent account's sizes: 2021 $60, 2022 $68, 2023 $78, 2024 $72, 2025 to July $51, 2026 $60 (worst fall 18%). The first three are the years the settings were picked on.
  - All of 2026's gain came from January to March. April to December lost about $9. Yahoo's last 58 days: $50 to $46.
  - By itself the Asian range made money in all three periods. The New York open and the trend lost in 2026.
- **$50 needs a cent account.** On an ordinary one the smallest gold trade is an ounce, and in 2026 the middle stop was $27. Forced to take those trades, 59% to 82% of $50 accounts were wiped out within six months. Exness's cent accounts are real money only and count in cents, and the robot takes neither yet.
- **Server (`convex/gold.ts`):** one row, `goldDesk`, looked at every 15 minutes while gold is open. Yahoo's gold futures run ten minutes late, so a candle is dealt with 15 minutes after it ends. It starts at $50 with the trust 2026 taught it (`SEED`).
- **Page:** XAU/USD on the terminal (`components/Gold.tsx`), with today's levels on the chart. `/desk/fx` has `frame=5m`.
- **MT5 robot, version 4:** the same rules on the broker's own candles, checked every second, with the stop at the broker. Its gold trades carry their own number (7072027).
  - The server only says `GOLD|name|risk|trust|trust|trust` with each answer, or `GOLDOUT` to close them. Unheard for 15 minutes, it opens nothing.
  - Off until its owner turns it on at `/brokers`. Never on a real account: the server doesn't say it, and the robot refuses.
  - For our own demo: `npx convex run robot:goldFor '{"owner":"…","on":true}'`.
- **Tests:** `bun scripts/test-soldex-gold.ts` runs the robot's own MQL5 gold code against a pretend broker and compares it with the engine. On real 2026 prices it made 362 of the engine's 364 trades, and about 4R less over each five months, because it pays the spread at the stop.

## Trading agents (retired from the site on 2026-12-26)

Five agents work a shared line once a minute (`convex/crons.ts` → `agents.run`): Scout (Jupiter's busiest graduated pump.fun
coins), Guard (`refuse`), Analyst (`score`), Risk Manager (`hold`, `sizeOf`) and Trader (`shouldEnd`). SOLSENSE's
wallets, one a strategy and one that's pure luck, and the agents people make (3 each, 100 running) all go through it, always with pretend SOL. Real
money only follows these trades, in code of its own: see "Live trading" below.

- **One set of rules:** `convex/lib/agents.ts` has no network in it and is what runs live, in the backtest and in the tests.
  `LIMITS` can't be passed by a person or by learning.
- **Fills are a minute late on purpose:** the crew looks once a minute, so orders fill at the next minute's price, and a buy is
  dropped when the price has moved more than `DRIFT`. Costs are PumpSwap's own fee for the coin's size, the trade's push on the
  pool and the network fee. The platform's 5% comes off each winning trade.
- **10% means 10%:** targets and stops are measured on what a trade would really bring back (`upOf`): pool fees, push and network
  fee included. SOLSENSE's 5% comes off after.
- **$10 wallets:** agents start with 10, 50 or 100 pretend dollars of SOL (`STARTS`, `agents.start`), 20% a trade. Results and the
  ranking are in percent (`agents.gain`). Agents from before that have no `start` and began with 10 SOL.
- **Copying (`convex/copies.ts`):** anyone can copy an agent into their own pretend wallet of 10, 50 or 100 dollars. When the
  agent's buy fills or it sells, `agents.tick` schedules `copies.opened` / `copies.closed`, and every copy makes the same trade
  at that price, with the same share of its own money. All copies together put in at most 1% of the pool (`CROWD`) and pay for the
  push of everyone's order. 5% of each winning trade's profit is kept (`settle`), nothing of a loss. A copy down 30% from its best
  stops; stopping never sells, it only takes no new trades; when an agent is deleted its copies sell and stop. Five copies a
  person, 300 an agent. Pretend like the rest.
- **Learning:** every signal is kept, traded or not, with the coin's next three hours (`readCalls`). Daily, `review` looks at every running agent and tries other
  stops, holds and scores on the older 60% of them and keeps one only if it also wins on the newer 40%. It never changes the
  target or the size. An agent with learning off keeps its rules: the change waits on its page (`agents.idea`) for its owner's yes or no (`decide`).
- **Proof meter:** `agentProof` keeps what every signal made under the house rules in force when it came, and `proof()` checks it
  against `PASS`: 300 trades, 28 days, a profit after costs, factor 1.2, no loss without the best 5%, drop under 20%. Six out of
  six is what the pages call proven. The owner chose on 25 December 2026 to open live trading before any strategy is, so the pages
  say plainly that none is proven, and what each lost in the test.
- **Pure luck (`random`, "Sense Luck"):** the yardstick. Each signal that counts is matched, in the same minute, with a coin drawn at
  random from everything Guard let through. Sense Luck trades those coins with middling exits (`DEFAULTS.random`), and `agentProof.luck`
  keeps what each would have made under the rules of the strategy it was matched with. The pages show the two side by side (`Versus`)
  and call nothing better than luck before both have 300 trades. It isn't in `STRATEGIES`, and can't be made, copied or followed LIVE.
- **What it's waiting for:** `RULES` lists each strategy's conditions in words, and `score` uses the same list. Every minute
  `funnel` counts the coins left after each one (`agentCrew.fits`), and the agent's page shows them after the agent's own limits (`hold`).
- **Backtest:** `bun scripts/backtest-agents.ts <folder> [--search]`. Settings are chosen on one half of the coins, judged on the
  other. Result of 25 December 2026 with a 10% target, on 21.8 million trades of 15 October: **none passes** (momentum −4.6% a
  trade, steady trend −2.1%, dip rebound in coins of a million dollars or more +1.6% and +1.5% on the two halves, but on 128 trades in
  all, and the floor was picked after seeing both; floors from 1 to 4 million were all ahead on both). Entries at random reached +10% within an hour about 13% of the time and lost 3.4% on average. A search of about 278,000 combinations of conditions found none that clearly held on other coins.
  Buying after a pump was the worst thing found. `RECORD` in `agentsSettings.ts` is what the page shows: update it after a new test.
- **Quick scalp (`scalp`):** the rule for quick 10 to 20% profits. It buys a coin worth 3 million dollars or more (`SCALP`, score 60 up) that's down 3 to 15%
  in the hour while a tenth of its pool or more was traded, and sells at +15%, -25% or after three hours. On 15 October: 32 trades in both
  halves, 59% won, +4.7% a trade (+3.0% and +6.9%). It came out of a search of that same day, and 17 October had two such dips, so it's a
  lead for the live simulation, not proof. Tight stops (8 to 12%) and holds under an hour made it lose: these coins often dip further first.
  Coins of 1 to 3 million score 40 to 59 and lost: -1.2% a trade over 44 on 15 October, -9.7% over 5 on 25 December, a day the strict
  rule had no trade at all. Their signals are kept for tuning; an agent only trades them when its lowest score is set under 60.
  On fast-rising or small coins every quick exit lost, also when watched all the time instead of once a minute.
- **Slower strategies: tested 25 December 2026, none added.** Hourly Binance and Bybit prices of 30 bigger Solana coins since 2023 (delisted ones
  too; 28 without SOL and one that was never big enough), a coin counting only while it was 30 days old and traded 5 million dollars a day. 22 rules (breakouts, rises, dips above the long average,
  crashes that turn) with SOL's own trend as a filter, on dollar prices and on prices in SOL: 152 in all, each with the best of 108 ways to sell.
  Settings were picked up to March 2025 and judged after it. Counted in SOL, 27 were ahead on the first part, 10 on the second, and one on both, at +0.0%.
  - **Buying a 30% weekly crash as it turns** looked good in dollars (+1.7% and +2.3% a trade), and lost in SOL (-0.9% and -1.5%): the gain was
    SOL's own bounce. No way of selling it made SOL in both parts. A wallet that puts 20% in each trade lost in dollars as well, because a crash
    gives many signals at once and the first ones are the worst.
  - **Test in SOL.** The wallets are SOL, so a result in dollars says little.
  - **Holding only above the 20 to 200-day average** lost less than holding SOL since April 2025 (8 to 18% against 51%). It still lost.
- **Reading results:** the crew keeps the price of every coin it gave a signal for, each minute for three hours, in SOL (`agentPrices`,
  `agentMemory.follow`). `readSeen` turns those into each signal's path every half hour (`seenPath`): the prices agents really trade at.
  A signal with a hole in them is asked of GeckoTerminal after 5 hours (`readCalls`): one question for all of a coin's signals (`together`), 4 seconds
  apart, and a refusal stops the round without counting against a signal. Before 25 December 2026 everything came from there, a refusal
  counted as a try, and most signals were given up on. `npx convex run agents:askAgain` puts those back in line.
- **Daily report (`convex/lib/agentsReport.ts`, `reportOf`):** each agent's page says in plain sentences how its day went (UTC), what its losses had in common,
  what Risk Manager refused most (`agents.no`) and the one thing its owner has to decide. Written from its own records, no AI. The connector's `check_agent` gives the same.
- **The market's mood (`moodOf`):** calm, lively, nervous or falling hard, from how far the middle coin moved in the hour. Scout says it, and each signal keeps it
  (`agentCalls.mood`) so it can be judged later. **Nothing trades on it.** Tested 25 December 2026 on hourly prices of the bigger coins since 2023, picking the rules each quarter from the past only:
  switching strategy with the mood lost 2.36% a trade over 456 trades, keeping one strategy lost 1.53% over 270. Not buying while SOL falls hard
  helped in one half and hurt in the other. One day of pump.fun trades can't show it either: the mood hardly changed that day.
- **When things break (`agents.tick`):** `bun scripts/test-soldex-crew.ts` runs the crew's real minute on a database in memory and breaks it on purpose.
  - **A price past belief** (`strange`: over 3 times up in a minute, or down by two thirds with the pool's money still there) is looked at once more before anything is sold at it.
  - **After an outage** a coin without a price isn't written off for the time nobody looked, a buy older than `LATE` minutes is dropped and its money returned, and a missed stop sells at today's price.
  - **A minute that comes late** (prices over 90 seconds old, or older than the last look) is left out.
- **Track record:** an agent's page shows how long it has run, finished trades, versions, its worst run of losses (`agents.worst`) and the run to
  expect in 100 trades (`streakIn`). The share that wins comes from its own trades after 30, else its strategy's live signals, else `RECORD`.
- **Weekly tournament (`convex/tournament.ts`, `lib/tournament.ts`, `/agents/tournament`):** a person enters one agent and it's measured from that moment, in percent.
  Pretend money, free, no prize. `tournament:count` runs every 5 minutes: it keeps the standings in `tournaments.rows`, closes one that's over and starts
  the next, which ends as a Monday begins (UTC) and lasts at least 4 days. Agents whose owner leaves "enter it in the next one" on go in again by themselves.
  - **Places** need 5 finished trades (`PLACE`). SOLSENSE's own agents are listed without a place, and Sense Luck is drawn as a line.
  - **One try each:** the entry stays when its agent is deleted, so nobody can make agents until one is lucky. A person with several sign-ins still could.
  - **Card:** `agentCard` in `src/soldex/lib/shareCard.ts`, drawn in the browser. It shows losses too, luck's result and that the money is pretend.
  - Tests: `bun scripts/test-soldex-tournament.ts`.
- **A person's own AI (`convex/connector.ts`, `lib/connector.ts`, `lib/mcp.ts`, page `/agents/connect`):** Claude, ChatGPT or any app that takes a remote MCP server can make, check, change, stop and start its owner's agents. Pretend money only.
  - **The link:** `arcsense.site/mcp?key=…`, passed on by Netlify to Convex's `/mcp` (`convex/http.ts`). The browser makes the key and sends only its fingerprint, so it's shown once. One link a person; a new one ends the old one. The key is a query parameter because Convex writes every request's path into its logs.
  - **What it can't do:** delete an agent, enter the tournament, go LIVE, reach a wallet, or change an agent that real money follows (`lives`). It goes through the same `make` and `alter` as the page, so the same limits hold. A rule out of range is refused, not clamped.
  - **Limits:** 30 requests a minute and 20 changes an hour a link, messages up to 20,000 letters, and other sites' pages are refused (`mayCall`).
  - **Coin names** are cut to 12 letters and numbers (`tame`), since anyone can name a coin as an order to an AI.
  - **Protocol:** 2026-07-28 (every request stands alone, headers must match the message) and the older ones with a handshake (2025-11-25, 2025-06-18, 2025-03-26). No sessions.
  - **Tests:** `bun scripts/test-soldex-connector.ts`. On 25 December 2026 the official clients for both versions (`@modelcontextprotocol/client` 2.6.0, `@modelcontextprotocol/sdk` 1.32.3) ran every tool against the test copy.
- **Outside bots (`convex/bots.ts`, `lib/bots.ts`, page `/agents/bots`):** anyone's own program or AI trades one pretend wallet and gets a
  public record next to Sense Luck. The bot picks the coins and says when to sell. Everything else is the agents' own: a bot is an `agents`
  row with the strategy `own`, filled by the same `tick` at the same prices, costs and limits.
  - **Two ways in, five tools:** `arcsense.site/bot/wallet|coins|check|buy|sell` with `Authorization: Bearer <key>` (Netlify passes it to Convex),
    or `arcsense.site/mcp?key=<key>` for AI apps, where `connector.ts` tells a bot's key from a person's link. The browser makes the key and
    only its fingerprint is kept (`botKeys`). It reaches that one wallet.
  - **Orders wait 60 seconds or more (`OWN.soon`, `agentTrades.askedAt`):** they fill at the first price read at least that long after them.
    DexScreener was measured up to 34 seconds behind the chain on 26 December 2026, so a bot could otherwise trade at prices it knew were old.
  - **What's different from our agents (`OWN`):** no stops or targets, no rest after losses, the same coin again after 5 minutes, and a coin
    is sold after 48 hours. The size, 5 coins, 15% day and 30% drop limits are everyone's (`hold`).
  - **Limits:** 30 requests a minute, 60 buys and 6 coin checks an hour, 5 new bots a day, and shared caps so bots can't use up the price
    readings or the coin checks people need. Bots count towards a person's 3 agents and the 100 that may run.
  - **Honest records:** the six checks run on its own trades (`recordOf`). Luck is Sense Luck's average trade since the bot began
    (`agents.sum`, `botKeys.luckThen`). The page shows how many bots its owner has made, deleted ones too (`botMakers`).
  - **Never:** nobody can copy a bot or follow it with real money (`alone`), and there's no free text from bots anywhere people can read.
  - **Tests:** `bun scripts/test-soldex-bots.ts` offline; `bun scripts/try-soldex-bot.ts make|cheat|trade|mcp|remove` runs a real bot on the
    test copy (`agents:power` on first).
- **Retuning an agent:** `npx convex run agents:retune '{"id":"…","settings":{…},"note":"…"}' --prod` gives a running agent new rules,
  inside the limits, with a note on its page. It refuses while real money follows the agent.
- **Signals' facts:** `agentCalls.facts` keeps what the coin looked like at each signal, for tuning rules on live results.
- **Still advised before many people use real money:** a strategy that `passes()` on days it hasn't seen, legal advice on trading for
  others and taking a share of profits, and an outside security review of live trading.
- **Start and stop:** `npx convex run agents:open --prod` makes any SOLSENSE wallet that's missing (`'{"only":"random"}'` just the one); with `'{"fresh":true}'` it
  deletes them, their trades and the proof record, and starts over. `npx convex run agents:power '{"on":false}' --prod`
  pauses everything within a minute, and `true` starts it again.
- **Tests:** `bun scripts/test-soldex-agents.ts`.

### Live trading

The Simulation / LIVE switch on an agent's page. LIVE is a real budget (`agentLives`) that follows one agent, the person's own or
somebody else's: when the agent's pretend buy fills, or it decides to sell, the same is done with real SOL.

- **Whose money:** each person has one trading wallet at Privy (`purses`), separate from their everyday wallet and theirs to export or
  empty. They add SOLSENSE's key to it as a signer and can take that back. Nothing is pooled and SOLSENSE never holds it.
- **What the key can do (`policyOf` in `convex/lib/live.ts`):** a rule set at Privy for each wallet. SOL may only go to the wallet's own
  wrapping account or to the fee wallet; coins only move through Jupiter. `liveTrader.confirm` proves it before anything starts: a
  payment to a stranger must be refused. What it can't rule out: someone with SOLSENSE's Privy keys could still make bad swaps.
- **A trade (`convex/liveTrader.ts`):** Jupiter's order, checked (`swapProblem`: one signer, one swap, no SOL or coins to anyone else),
  tried out on Solana, signed by Privy, sent by Jupiter. `live.leaving` writes the signature down before it's sent, and nothing else is
  signed for that trade until Solana says how it ended, so nothing is bought or sold twice. Amounts are read from Solana's record.
- **The fee:** 5% of what a trade made after every cost, sent from the trading wallet to `FEE_WALLET` in the transaction that also closes
  the coin's account. If it doesn't land it's tried again. Nothing on a loss.
- **Limits:** $10, $50 or $100 an agent, 3 agents a wallet, 40 followed at once by everybody (`EVERYBODY`), trades of 0.02 SOL or more, the
  same daily and 30% stops. If prices stop for 15 minutes, everything open is sold.
- **Keys (Convex, production):** `PRIVY_APP_SECRET` (Privy, App settings), `PRIVY_SIGNER_ID` and `PRIVY_SIGNER_KEY` (Privy, Wallets,
  Authorization keys: the key quorum's id, and its private key, which Privy shows once), and optionally `JUPITER_API_KEY`
  (developers.jup.ag), without which Jupiter allows about one order every two seconds.
- **The switch:** `npx convex run live:turn '{"to":"on"}' --prod`, `"off"` (no new buys at once; what's open is still sold), or one
  account's token identifier to try it alone first. It refuses until the three keys are set.
- **Tests:** `bun scripts/test-soldex-live.ts` runs whole trades against stand-ins for Privy, Jupiter and Solana, lost answers and
  tampered orders included. No real trade has been made by the tests.

## The look, the menu and the name (2026-12-26)

The owner wants the night-blue design, the full menu and the name SOLSENSE. Updates 56 to 62 had replaced them with a parchment workbook and the name ArcSense; this puts them back and keeps what those updates added.
- `/` is the home page, `/agents` the simple Agents page, `/screener` the Solana screener.
- The old desk is at `/desk`, copy vaults at `/copy`, brokers at `/brokers`, each with a way back to `/agents` (`components/AgentTabs.tsx`). Robinhood Chain and stock coins are at `/screener/robinhood`.
- `lib/official.ts` returns the official coin only once it's a Robinhood Chain address, so the retired Solana coin is never shown as ours.

**The home page** says what SOLSENSE is now: the agentic trading platform, not a Solana screener (owner, 2026-12-26). `components/Markets.tsx` shows the latest real prices in each market the agents work in. `components/AtWork.tsx` replays the desk's own engine over a market's last 200 real minutes (`lib/atWork.ts`), with the chart filling in and the coin passing between the five agents. It refuses a market with fewer than 200 real minutes or one that's hardly moving, because `runAgentReplay` would fill the gap with invented prices. Test: `bun scripts/test-at-work.ts`.

## Gold scalper (`mt5/SOLSENSE-gold-scalper.mq5`, `/scalper`)

A second Expert Advisor, separate from the SOLSENSE robot, for **demo accounts only**. It finds and places its own gold trades.

- **Strategies** (`convex/lib/scalper.ts` holds their names, defaults and limits):
  - on by default: a dip in the hourly trend (M1, 07:00-20:00 UTC) and a night burst (M5, 23:00-07:00 UTC);
  - off by default: a night breakout (M5), a slow pullback (M15) and a fast scalp (M1), which lost in every test.
- **Trades:** one signal opens up to four, with one stop and take profits at 1, 1.5, 2 and 3 times the stop. One set at a time.
- **Moving stop** (on by default, switch on `/scalper`): once a minute, past 0.7 of the first stop in profit the stop goes to the entry (plus 0.1), past 1.5 it locks 0.75, past 2.5 it locks 1.5. In the test on the two default strategies, winners rose from 48% to 64% and full losses fell from 44% to 35%, but total profit was about 30% lower than with a still stop; every moving rule tried earned less.
- **Size:** 2% of the account at the stop, so it compounds. If only the smallest trade fits, it is taken when it risks at most 15%. A $50 standard account is very exposed; a cent account fits.
- **With the site:** `/scalper` makes the key; the robot calls `/scalper-ea` every 20 seconds (`convex/scalper.ts`), sends its state and finished trades, and takes its settings. Without a key it uses its Inputs.
- **Evidence:** chosen on Binance XAUUSDT 1-minute prices, December 2025 to November 2026 (not a broker's), spread 0.25: thousands of settings, picked on December-July and checked on August-November. A $50 cent account with the two default strategies went to $85-$154 over August-November, depending on how strict the dip is, with falls of about a quarter. A standard $50 account lost more than half at times. This is a small sample after a wide search: treat it as unproven.
- **Building it:** `.github/workflows/mt5-compile.yml` compiles `mt5/*.mq5` with MetaEditor on a push to a `claude/` branch and commits the `.ex5`. Copy both files to `public/robot` (the test checks they match). Compiled with 0 errors and 0 warnings; **not yet run in a terminal**.
- **Test:** `bun scripts/test-soldex-scalper.ts`.

