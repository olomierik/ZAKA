# Strategy lab: market research, 1 January 2027

**No idea passed.** 110 distinct ideas ran through the plan's own gates on 2.5 years of real hourly prices, and all 110 were buried. So nothing trades, even on paper, until something passes and the owner approves it. Nothing here promises a profit.

## What was tested

- **Markets:** BTC, ETH, SOL, XRP, DOGE, HYPE, BNB and AVAX perpetuals, together, as the three majors, or as the other five.
- **Prices:** 21,943 hours, 1 July 2024 to 1 January 2027 (HYPE from 30 May 2025). Older hours are Binance's public archive; the newest 5,000 are Hyperliquid's. Where both have the hour, they are 0.01% to 0.05% apart.
- **Costs:** 0.045% a side, slippage by coin, and funding. Slippage is 3 times normal from page 05 on.
- **Rules:** the plan's, pages 02 to 05. The numbers are `GATE` in `src/core/lab/pipeline.ts`.

## Where the 110 ideas stopped

| Step | Buried there |
|---|---|
| 02 Scored under 9 of 12 | 55 |
| 02 Napkin test: under 12 of the last 20 events, or no better than ordinary hours | 43 |
| 04 Lost after fees, or no better than its fake twins or BTC | 11 |
| 05 Backtest on the first 75% | 1 |
| 05 The hidden 25% | 0 reached it |
| Passed | **0** |

The closest was paying attention to **the hour before funding** (over 50% a year, 2 hours before, held 4): +3.1%, profit factor 1.54, all three periods positive. It had 45 trades in the first 75% and needs 90, so it may be luck. More history could settle it.

**All 705 settings,** the retuned copies included, were run once for this report: 0 passed. Two opened the hidden 25%, both "funding changes sides" on BTC, ETH and SOL:

| Settings | First 75% | Hidden 25% |
|---|---|---|
| 4 days, hold 12h | +8.1%, profit factor 1.29 | −0.8% |
| 7 days, hold 24h | +8.3%, profit factor 1.31 | +0.3%, profit factor 1.02 |

That is what the hidden data is for: both looked good until it. It also means this report has already looked at the hidden months for those two, so a pass by a close relative of them should be trusted less.

## What the sources say

- **Funding:** extreme funding goes with crowded positions, but how well it predicts returns changes over time ([arXiv 2212.06888](https://arxiv.org/abs/2212.06888)). Here, fading it lost to its fake twins.
- **Time of day:** published work finds the US afternoon and evening hours behaved differently ("The crypto world trades at tea time", Review of Quantitative Finance and Accounting, 2025; Quantpedia on overnight sessions). None of the hours held up here after fees.
- **Token unlocks:** [Keyrock](https://keyrock.com/from-locked-to-liquidity-what-16000-token-unlocks-teach-us/) studied over 16,000 unlocks; about 90% pushed prices down, starting about a month ahead. It is the best lead not tested: the lab has no dependable free calendar with the dates as they were known then.

## What the lab can't see

Token unlocks, index rebalances and a liquidation feed (page 03 asks for them) have no free, dependable source that was found. The lab lists them as missing rather than guess. Coins that were delisted aren't in the history either: the eight markets were picked because they trade now, which flatters any result.

Run it again: `bun scripts/research-lab.ts` (`--all` for every setting).
