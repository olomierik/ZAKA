export { openDesk, quotesFor, nextReplay, step, tape } from './engine'
export { guard } from './guard'
export { detect } from './regime'
export { protections, sizeOf, exitOf, planOf, RISK } from './risk'
export { weigh, judge, observe, freshArm, walkForward } from './allocator'
export { proofGate } from './proof'
export { ADAPTERS, BROKERS } from './adapters'
export { sharpe, sortino, profitFactor, expectancy, kelly, maxDrawdown } from './math'
export { coinbaseTicker, coinbaseBars, coinbaseFx, frankfurterFx, goldSpot, dexPairs, jupiterSafety, factsSafety, scenarioQuote, applyTick, quoteFromBars } from './feeds'
export { runWalkForward, metricsOf, curveOf } from './walkforward'
export { STRATEGY_LABEL, FIT, propose } from './strategies'
export {
  VAULTS, VAULT_IDS, ALLOC, COPY_STORE, DESK_CASH,
  emptyCopy, startFollow, pauseFollow, resumeFollow, stopFollow, resetCopy,
  mirrorDesk, seedOpen, settleHwm, vaultStats, liveCopyReady, drawdownOf, portfolioOf,
  loadCopy, saveCopy, clearCopy, clampAlloc, clampDrawdown,
} from './copytrade'
export type { VaultId, VaultDef, CopyState, CopyAccount, CopyFill, FeeEvent, VaultStats } from './copytrade'
export type { CoordinationEvent, Quote, MarketKind, FeedStatus, Scenario, Metrics, Role, StrategyId, ClosedTrade, Position, DeskFill } from './types'
