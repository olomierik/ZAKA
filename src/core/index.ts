export { openDesk, quotesFor, nextReplay, step, tape } from './engine'
export { DAY, SHOWN, SINCE, NIGHTS, SIZE, TESTED, usualNights, TRADED, addDays, advance, asOf, currencyDays, daysOf, openDays, pack, unpack, dayChart, look, testDays, WARMUP, RULE_NAME, leave, lineOf, oneADay, putIn, quoteDay, read as readRule, ruleOf, rulesFor, runDays, scoreOf, shares, strategyOf } from './daily'
export type { ChartModel, ChartTrade, DayDesk, History, Reading, Rule, Step } from './daily'
export { guard } from './guard'
export { detect } from './regime'
export { protections, sizeOf, exitOf, planOf, RISK } from './risk'
export { weigh, judge, observe, freshArm, walkForward } from './allocator'
export { proofGate } from './proof'
export { ADAPTERS, BROKERS } from './adapters'
export { sharpe, sortino, profitFactor, expectancy, kelly, maxDrawdown } from './math'
export { coinbaseTicker, coinbaseBars, coinbaseFx, frankfurterFx, goldSpot, dexPairs, geckoPairs, jupiterSafety, factsSafety, scenarioQuote, applyTick, quoteFromBars, launchpadOf, pairSafety, isStockSymbol } from './feeds'
export { TOKEN, TOKEN_UTILITY, explorerToken } from './tokenConfig'
export { runWalkForward, metricsOf, curveOf } from './walkforward'
export { STRATEGY_LABEL, FIT, propose } from './strategies'
export { ema, emaSeries, atr, vwap, bollinger, donchian, sessionRange } from './indicators'
export {
  REPLAY_BARS, FOREX_PAIRS, CRYPTO_PAIRS, STOCK_PAIRS, LAUNCH_PAIRS, MEME_PAIRS,
  marketOf, regimeWord, replayBars, indicatorSeries, runAgentReplay, explainFill, deskChart,
} from './replay'
export type { IndicatorSeries, ReplayResult, ReplayTrade, ReplaySummary, TradeStep, ReplayOpen } from './replay'
export {
  BROKER_STORE, BROKER_KINDS, BROKER_DEFS, SERVER_PRESETS, DEFAULT_RISK,
  emptyBrokers, brokerDef, defaultPlatform, serverChoices, maskAccount, maskSecret,
  validateBroker, testBroker, clampRisk, proofPassed, routeDecision, saveConnection,
  setRouting, setRisk, removeConnection, leaksSecret, loadBrokers, saveBrokers,
} from './brokers'
export type { BrokerKind, BrokerEnv, BrokerPlatform, BrokerDef, BrokerRisk, BrokerConnection, BrokerState, BrokerDraft } from './brokers'
export {
  VAULTS, VAULT_IDS, ALLOC, COPY_STORE, DESK_CASH,
  emptyCopy, startFollow, pauseFollow, resumeFollow, stopFollow, resetCopy,
  mirrorDesk, seedOpen, settleHwm, vaultStats, liveCopyReady, drawdownOf, portfolioOf,
  loadCopy, saveCopy, clearCopy, clampAlloc, clampDrawdown,
} from './copytrade'
export type { VaultId, VaultDef, CopyState, CopyAccount, CopyFill, FeeEvent, VaultStats } from './copytrade'
export type { CoordinationEvent, Quote, MarketKind, FeedStatus, Scenario, Metrics, Role, StrategyId, ClosedTrade, Position, DeskFill } from './types'
