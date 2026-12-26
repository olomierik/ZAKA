import { defineSchema, defineTable } from 'convex/server'
import { v } from 'convex/values'

export const windows = v.object({ m5: v.number(), h1: v.number(), h6: v.number(), h24: v.number() })

const rowFields = {
  mint: v.string(),
  pair: v.string(),
  dex: v.string(),
  name: v.string(),
  symbol: v.string(),
  quote: v.string(),
  icon: v.optional(v.string()),
  price: v.number(),
  change: windows,
  volume: windows,
  buys: windows,
  sells: windows,
  liquidity: v.number(),
  marketCap: v.number(),
  createdAt: v.number(),
  boosts: v.number(),
}
export const row = v.object({ ...rowFields, launchpad: v.optional(v.string()) })
export const launchRow = v.object({
  ...rowFields,
  launchpad: v.string(),
  stage: v.union(v.literal('new'), v.literal('final'), v.literal('graduated')),
  progress: v.optional(v.number()),
  graduatedAt: v.optional(v.number()),
  holders: v.optional(v.number()),
})
/** Where a coin came from. `launchpad` is empty for a coin from none. */
export const origin = v.object({ mint: v.string(), launchpad: v.string(), graduatedAt: v.number(), holders: v.number(), icon: v.optional(v.string()) })

const strategy = v.union(v.literal('momentum'), v.literal('rebound'), v.literal('trend'), v.literal('scalp'), v.literal('random'), v.literal('own'))
/** An agent's settings (lib/agents.ts). */
export const agentSettings = v.object({ strategy, take: v.number(), stop: v.number(), trail: v.number(), hold: v.number(), minScore: v.number(), size: v.number(), maxOpen: v.number() })
/** A scored coin, on its way from the Analyst to the Risk Manager. Prices are in SOL. */
export const signalFields = {
  mint: v.string(), pair: v.string(), symbol: v.string(), icon: v.optional(v.string()), strategy, score: v.number(), why: v.string(),
  price: v.number(), liquidity: v.number(), marketCap: v.number(),
  /** The coin at the signal, for tuning the rules later: percent over 5 minutes and an hour, the hour's trading against the pool, its size. */
  facts: v.optional(v.object({ m5: v.number(), h1: v.number(), turn: v.number(), cap: v.number(), pool: v.number(), age: v.number() })),
}
/** The market's mood (lib/agentsReport.ts). */
export const agentMood = v.object({ mood: v.union(v.literal('calm'), v.literal('lively'), v.literal('nervous'), v.literal('falling')), up: v.number(), move: v.number(), middle: v.number() })
export const agentFit = v.object({ strategy, steps: v.array(v.number()), best: v.optional(v.number()), last: v.optional(v.object({ mint: v.string(), symbol: v.string(), score: v.number(), at: v.number() })) })
const { icon: _i, liquidity: _l, marketCap: _m, ...callFields } = signalFields

const deskMarket = v.union(v.literal('major'), v.literal('stock'), v.literal('forex'))
/** Someone's demo account at their broker (brokers.ts). `remote` is its id at MetaApi or cTrader; `access` and `refresh` are cTrader's keys, locked. */
export const brokerFields = {
  owner: v.string(), kind: v.union(v.literal('mt'), v.literal('ct')),
  status: v.union(v.literal('making'), v.literal('login'), v.literal('choose'), v.literal('checking'), v.literal('on'), v.literal('ended'), v.literal('off')),
  live: v.boolean(), problem: v.optional(v.string()), platform: v.optional(v.string()), server: v.optional(v.string()), remote: v.optional(v.string()), link: v.optional(v.string()),
  choices: v.optional(v.array(v.object({ id: v.string(), login: v.string(), broker: v.string() }))),
  access: v.optional(v.string()), refresh: v.optional(v.string()), until: v.optional(v.number()),
  name: v.optional(v.string()), login: v.optional(v.string()), balance: v.optional(v.number()), equity: v.optional(v.number()),
  markets: v.array(deskMarket), offered: v.optional(v.array(v.object({ symbol: v.string(), name: v.string(), least: v.number(), fits: v.boolean() }))), checked: v.optional(v.number()),
  resting: v.boolean(), agreed: v.number(), starts: v.array(v.number()), began: v.optional(v.number()), busy: v.number(), at: v.number(),
}
/** One of the agents' trades on one of those accounts. `left`: still open there when its owner disconnected. */
export const orderFields = {
  broker: v.id('brokers'), fill: v.string(), symbol: v.string(), market: deskMarket, share: v.number(), tag: v.string(),
  state: v.union(v.literal('ready'), v.literal('sent'), v.literal('open'), v.literal('selling'), v.literal('closed'), v.literal('missed'), v.literal('gone'), v.literal('left')),
  sell: v.boolean(), tries: v.number(), units: v.optional(v.number()), sentAt: v.optional(v.number()), lost: v.optional(v.number()), position: v.optional(v.string()), price: v.optional(v.number()),
  profit: v.optional(v.number()), pnl: v.optional(v.number()), why: v.optional(v.string()), opened: v.optional(v.number()), closed: v.optional(v.number()),
}

export default defineSchema({
  // The whole screener is one document, so every visitor shares one cached read of it.
  boards: defineTable({ key: v.string(), rows: v.array(row), updatedAt: v.number() }).index('by_key', ['key']),
  // The three launchpad lists, one document.
  launches: defineTable({ rows: v.array(launchRow), updatedAt: v.number() }),
  origins: defineTable({ mint: v.string(), launchpad: v.string(), graduatedAt: v.number(), holders: v.number(), icon: v.optional(v.string()), at: v.number() })
    .index('by_mint', ['mint'])
    .index('by_at', ['at']),
  // When a refresh last started, and how many upstream calls this minute has used. Kept out of `boards` so that taking
  // a lease doesn't re-send the board to everyone.
  leases: defineTable({ key: v.string(), at: v.number(), count: v.number() }).index('by_key', ['key']),
  // Short-lived upstream answers (candles, trades, a coin's page), as JSON.
  cache: defineTable({ key: v.string(), json: v.string(), expiresAt: v.number() })
    .index('by_key', ['key'])
    .index('by_expiry', ['expiresAt']),
  watchlist: defineTable({ userId: v.string(), mint: v.string() })
    .index('by_user', ['userId'])
    .index('by_user_mint', ['userId', 'mint']),
  settings: defineTable({ key: v.string(), value: v.string() }).index('by_key', ['key']),
  // The seven agents (convex/desk.ts). `bars` is each market's finished days and today's open, as JSON; `deskNow` the latest prices, and the newest day kept.
  deskBars: defineTable({ market: v.string(), symbol: v.string(), bars: v.string() }).index('by_symbol', ['symbol']),
  deskNow: defineTable({ prices: v.record(v.string(), v.number()), traded: v.record(v.string(), v.number()), last: v.record(v.string(), v.number()), at: v.number() }),
  // The public record: one book, kept as JSON by src/core/daily.ts.
  deskRecord: defineTable({ state: v.string(), at: v.number() }),
  // People's own simulations: the same agents, with their amount and their markets. One each.
  sims: defineTable({
    owner: v.string(), start: v.number(), markets: v.array(v.union(v.literal('major'), v.literal('stock'), v.literal('forex'))),
    resting: v.boolean(), state: v.string(), at: v.number(), restarts: v.number(),
  }).index('by_owner', ['owner']),
  brokers: defineTable(brokerFields).index('by_owner', ['owner']).index('by_status', ['status']).index('by_kind_live', ['kind', 'live']),
  brokerOrders: defineTable(orderFields).index('by_broker', ['broker']).index('by_broker_state', ['broker', 'state']).index('by_broker_symbol', ['broker', 'symbol']).index('by_broker_fill', ['broker', 'fill']),
  // The coin checker (check.ts): each coin's newest report. `facts` is lib/standard.ts's Facts, as JSON.
  checks: defineTable({
    chain: v.string(), address: v.string(), state: v.union(v.literal('reading'), v.literal('done'), v.literal('none'), v.literal('failed')),
    step: v.string(), at: v.number(), doneAt: v.optional(v.number()), facts: v.optional(v.string()), verdict: v.optional(v.string()), version: v.optional(v.number()),
    name: v.optional(v.string()), symbol: v.optional(v.string()), icon: v.optional(v.string()), marketCap: v.optional(v.number()),
  }).index('by_coin', ['chain', 'address']).index('by_state_done', ['state', 'doneAt']),
  // What became of every coin, from its first check under each version of the standard. Kept for good: it's how we know
  // whether the standard works. `after`: percent since the check, by hours; `pool`: dollars left in its pool, when known.
  checkRecords: defineTable({
    chain: v.string(), address: v.string(), symbol: v.string(), version: v.number(), verdict: v.string(), bad: v.array(v.string()), warn: v.array(v.string()), facts: v.string(),
    at: v.number(), age: v.number(), price: v.number(), marketCap: v.number(), liquidity: v.optional(v.number()), auto: v.boolean(),
    next: v.optional(v.number()), after: v.array(v.object({ hours: v.number(), percent: v.number(), pool: v.optional(v.number()) })),
  }).index('by_coin', ['chain', 'address', 'version']).index('by_next', ['next']).index('by_at', ['at']),
  checkTotals: defineTable({ version: v.number(), verdict: v.string(), coins: v.number(), measured: v.number(), crashed: v.number(), up: v.number() }).index('by_version', ['version', 'verdict']),
  // The analytics page (stats.ts). A visitor is a random number from one browser, with the last day it came.
  visitors: defineTable({ key: v.string(), day: v.string(), checked: v.boolean(), pressed: v.boolean() }).index('by_key', ['key']),
  days: defineTable({ day: v.string(), visitors: v.number(), claims: v.number(), lamports: v.number() }).index('by_day', ['day']),
  // How pressing Claim went, by day and wallet app. Kept for ourselves: read it with `convex data tries`.
  tries: defineTable({ day: v.string(), app: v.string(), end: v.string(), count: v.number() }).index('by_day_app_end', ['day', 'app', 'end']),
  // One document. `own` numbers are the fee wallet's own claims, kept out of the others.
  totals: defineTable({
    visitors: v.number(), checked: v.number(), pressed: v.number(), claims: v.number(), wallets: v.number(), lamports: v.number(), fees: v.number(),
    ownClaims: v.number(), ownLamports: v.number(), since: v.number(), readAt: v.number(),
    // Claims that came through a share link, and what the people who shared them were paid.
    sharedClaims: v.optional(v.number()), shared: v.optional(v.number()),
  }),
  // Quantum keys wallets have linked, copied from Solana.
  quantumKeys: defineTable({ wallet: v.string(), root: v.string(), signature: v.string(), at: v.number() }).index('by_wallet_at', ['wallet', 'at']).index('by_signature', ['signature']),
  // What each share link has earned.
  sharers: defineTable({ wallet: v.string(), claims: v.number(), lamports: v.number() }).index('by_wallet', ['wallet']),
  // The trading agents (agents.ts). Every wallet here is pretend SOL. `owner` is 'house' for SOLSENSE's own.
  agents: defineTable({
    owner: v.string(), name: v.string(), nameKey: v.optional(v.string()), face: v.number(), settings: agentSettings, previous: v.optional(agentSettings), learns: v.boolean(), version: v.number(),
    running: v.boolean(), stopped: v.optional(v.string()),
    cash: v.number(), worth: v.number(), peak: v.number(), day: v.string(), dayStart: v.number(), losses: v.number(), lastLossAt: v.number(),
    trades: v.number(), won: v.number(), profit: v.number(), fees: v.number(),
    // What it began with, in SOL (10 when absent), and how far it is from that, in percent.
    start: v.optional(v.number()), gain: v.optional(v.number()),
    // The most losses it has had in a row. Absent until its next trade ends, for agents from before this was kept.
    worst: v.optional(v.number()),
    // How many people's wallets copy it now.
    copiers: v.optional(v.number()),
    // How many trading wallets follow it with real money.
    lives: v.optional(v.number()),
    // For a bot from outside: how many its owner had made by then, deleted ones too. For it and pure luck: every finished trade's percent, added up.
    nth: v.optional(v.number()), sum: v.optional(v.number()),
    // Why Risk Manager said no today, and a change to its rules that waits for its owner's yes (only when it doesn't learn by itself).
    no: v.optional(v.array(v.object({ why: v.string(), n: v.number() }))),
    // How the wallet did the day before.
    before: v.optional(v.object({ day: v.string(), percent: v.number(), no: v.number() })),
    idea: v.optional(v.object({ at: v.number(), settings: agentSettings, note: v.string(), version: v.number() })),
    recent: v.array(v.object({ mint: v.string(), at: v.number() })), notes: v.array(v.object({ at: v.number(), text: v.string() })), createdAt: v.number(),
  }).index('by_owner', ['owner']).index('by_running', ['running']).index('by_gain', ['gain']).index('by_name', ['nameKey']).index('by_strategy', ['settings.strategy', 'gain']),
  // Copies of an agent (copies.ts): a person's own pretend wallet, and its share of each trade the agent made.
  agentCopies: defineTable({
    owner: v.string(), agent: v.id('agents'), name: v.string(), face: v.number(), running: v.boolean(), stopped: v.optional(v.string()),
    start: v.number(), cash: v.number(), worth: v.number(), peak: v.number(), trades: v.number(), won: v.number(), profit: v.number(), fees: v.number(), createdAt: v.number(),
  }).index('by_owner_agent', ['owner', 'agent']).index('by_agent_running', ['agent', 'running']),
  agentCopyTrades: defineTable({
    copy: v.id('agentCopies'), trade: v.id('agentTrades'), mint: v.string(), symbol: v.string(), icon: v.optional(v.string()), state: v.union(v.literal('open'), v.literal('closed')),
    at: v.number(), closedAt: v.optional(v.number()), sol: v.number(), units: v.number(), paid: v.number(), price: v.number(), cost: v.number(),
    ended: v.optional(v.union(v.literal('take'), v.literal('stop'), v.literal('trail'), v.literal('time'), v.literal('pool'))),
    got: v.optional(v.number()), fee: v.optional(v.number()), profit: v.optional(v.number()), percent: v.optional(v.number()),
  }).index('by_copy_state', ['copy', 'state']).index('by_trade_state', ['trade', 'state']),
  // Real money (live.ts, liveTrader.ts). A purse is a person's own trading wallet at Privy: SOLSENSE may trade from it
  // while its owner allows that, and only as `policy` says. `ready` is set once Privy has shown the rules hold.
  purses: defineTable({ owner: v.string(), address: v.string(), walletId: v.string(), policy: v.string(), ready: v.boolean(), checkedAt: v.number(), createdAt: v.number() }).index('by_owner', ['owner']),
  // A budget from that wallet that follows one agent, the owner's own or somebody else's. In SOL, except in `liveTrades`.
  agentLives: defineTable({
    owner: v.string(), purse: v.id('purses'), agent: v.id('agents'), name: v.string(), face: v.number(), running: v.boolean(), stopped: v.optional(v.string()),
    start: v.number(), cash: v.number(), peak: v.number(), day: v.string(), dayStart: v.number(), losses: v.number(), lastLossAt: v.number(),
    trades: v.number(), won: v.number(), profit: v.number(), fees: v.number(), agreedAt: v.number(), createdAt: v.number(),
    // Coins this budget bought lately, so the rebuy cooldown survives a restart. Absent on budgets from before this was kept.
    recent: v.optional(v.array(v.object({ mint: v.string(), at: v.number() }))),
  }).index('by_owner_agent', ['owner', 'agent']).index('by_agent_running', ['agent', 'running']).index('by_running', ['running']),
  // One real trade. It's worked on when `next` has passed. Amounts that end in a comment are lamports, read from Solana.
  liveTrades: defineTable({
    live: v.id('agentLives'), purse: v.id('purses'), trade: v.id('agentTrades'), mint: v.string(), symbol: v.string(), icon: v.optional(v.string()),
    // 'last' is closing the coin's account and paying the fee.
    state: v.union(v.literal('buying'), v.literal('open'), v.literal('selling'), v.literal('last'), v.literal('closed'), v.literal('skipped')),
    at: v.number(), closedAt: v.optional(v.number()), next: v.number(), tries: v.number(),
    /** SOL put in, and the agent's price then. */
    sol: v.number(), price: v.number(),
    // A signed transaction on its way. Nothing else is signed for this trade until Solana says how it ended.
    sent: v.optional(v.object({ signature: v.string(), until: v.number(), at: v.number(), kind: v.union(v.literal('buy'), v.literal('sell'), v.literal('last')) })),
    units: v.optional(v.string()), spent: v.optional(v.number()), got: v.optional(v.number()), back: v.optional(v.number()), fee: v.optional(v.number()), kept: v.optional(v.number()), percent: v.optional(v.number()),
    buy: v.optional(v.string()), sell: v.optional(v.string()), last: v.optional(v.string()),
    ended: v.optional(v.string()), note: v.optional(v.string()),
  }).index('by_live_at', ['live', 'at']).index('by_state_next', ['state', 'next']).index('by_live_state', ['live', 'state']).index('by_trade', ['trade']),
  agentCurves: defineTable({ agent: v.id('agents'), points: v.array(v.object({ at: v.number(), worth: v.number() })) }).index('by_agent', ['agent']),
  agentTrades: defineTable({
    agent: v.id('agents'), mint: v.string(), symbol: v.string(), icon: v.optional(v.string()), strategy, score: v.number(), why: v.string(),
    // A minute passes between deciding and filling, both ways: 'buying' and 'selling' are that minute.
    state: v.union(v.literal('buying'), v.literal('open'), v.literal('selling'), v.literal('closed')),
    at: v.number(), openedAt: v.optional(v.number()), closedAt: v.optional(v.number()), seenAt: v.number(),
    signalPrice: v.number(), sol: v.number(), units: v.number(), paid: v.number(), best: v.number(), price: v.number(), liquidity: v.number(), marketCap: v.number(), poolThen: v.optional(v.number()),
    // Percent it would make if sold now, after costs, and the most it has been.
    up: v.optional(v.number()), high: v.optional(v.number()),
    // The last price looked wrong (`strange`): it's believed if it's still there a minute later.
    odd: v.optional(v.boolean()),
    // A bot from outside gave this order, then. It fills at a price read well after it (OWN.soon).
    askedAt: v.optional(v.number()),
    ended: v.optional(v.union(v.literal('take'), v.literal('stop'), v.literal('trail'), v.literal('time'), v.literal('pool'), v.literal('asked'))),
    got: v.optional(v.number()), profit: v.optional(v.number()), fee: v.optional(v.number()), percent: v.optional(v.number()),
  }).index('by_state', ['state']).index('by_agent_at', ['agent', 'at']).index('by_agent_state', ['agent', 'state']),
  // Every signal, traded or not, with what the coin did in the hours after: what the agents learn from.
  agentCalls: defineTable({ ...callFields, mood: v.optional(agentMood), cost: v.number(), rules: v.optional(agentSettings), at: v.number(), done: v.boolean(), tries: v.optional(v.number()), path: v.optional(v.array(v.number())) })
    .index('by_done_at', ['done', 'at']).index('by_mint_strategy_at', ['mint', 'strategy', 'at']).index('by_strategy_done_at', ['strategy', 'done', 'at']),
  // Each strategy's record on live prices: what every signal made under the rules in force when it came. `luck` is the
  // same for a random coin bought at the same minute and sold by the same rules.
  agentProof: defineTable({
    strategy, since: v.number(), percents: v.array(v.number()), recent: v.array(v.object({ mint: v.string(), at: v.number() })),
    luck: v.optional(v.object({ percents: v.array(v.number()), recent: v.array(v.object({ mint: v.string(), at: v.number() })) })),
  }).index('by_strategy', ['strategy']),
  // The weekly tournament (tournament.ts). `rows` are the standings when they were last counted.
  tournaments: defineTable({
    from: v.number(), to: v.number(), done: v.boolean(), players: v.number(), at: v.number(),
    rows: v.array(v.object({
      agent: v.id('agents'), name: v.string(), face: v.number(), strategy, percent: v.number(), trades: v.number(), won: v.number(), running: v.boolean(),
      house: v.optional(v.boolean()), gone: v.optional(v.boolean()), place: v.optional(v.number()),
    })),
  }).index('by_from', ['from']),
  // One agent a person each time, with what it had when it entered. `stay`: it goes into the next one too.
  tournamentEntries: defineTable({ tournament: v.id('tournaments'), owner: v.string(), agent: v.id('agents'), at: v.number(), worth: v.number(), trades: v.number(), won: v.number(), stay: v.boolean() })
    .index('by_tournament', ['tournament']).index('by_owner_tournament', ['owner', 'tournament']),
  // A person's private link for their own AI (connector.ts), one each. Only the link's fingerprint is kept, with this
  // minute's requests, this hour's changes, and the last few things it did.
  aiLinks: defineTable({
    owner: v.string(), hash: v.string(), createdAt: v.number(), usedAt: v.optional(v.number()), minute: v.number(), calls: v.number(), hour: v.number(), changes: v.number(),
    did: v.array(v.object({ at: v.number(), text: v.string() })),
  }).index('by_owner', ['owner']).index('by_hash', ['hash']),
  // Bots from outside (bots.ts): the fingerprint of each one's key, how much it has asked for, and its orders that didn't fill.
  botKeys: defineTable({
    owner: v.string(), agent: v.id('agents'), hash: v.string(), createdAt: v.number(), usedAt: v.optional(v.number()),
    minute: v.number(), calls: v.number(), hour: v.number(), orders: v.number(), checks: v.number(),
    skipped: v.array(v.object({ at: v.number(), mint: v.string(), symbol: v.string(), why: v.string() })),
    // Its finished trades in percent, oldest first, and Sense Luck's count and sum when it began.
    percents: v.array(v.number()), luckThen: v.object({ agent: v.optional(v.id('agents')), trades: v.number(), sum: v.number() }),
  }).index('by_agent', ['agent']).index('by_hash', ['hash']),
  botMakers: defineTable({ owner: v.string(), made: v.number(), day: v.string(), today: v.number() }).index('by_owner', ['owner']),
  agentLog: defineTable({
    at: v.number(), who: v.union(v.literal('scout'), v.literal('guard'), v.literal('analyst'), v.literal('risk'), v.literal('trader')), text: v.string(),
    mint: v.optional(v.string()), symbol: v.optional(v.string()), icon: v.optional(v.string()), agent: v.optional(v.string()), tone: v.optional(v.union(v.literal('up'), v.literal('down'))),
  }).index('by_at', ['at']),
  // One document each: the crew's numbers, and what it remembers from a minute ago.
  agentCrew: defineTable({
    at: v.number(), day: v.string(), solUsd: v.number(), watching: v.number(), refusedNow: v.number(), fees: v.number(), since: v.number(),
    today: v.object({ looks: v.number(), refused: v.number(), signals: v.number(), vetoes: v.number(), buys: v.number(), sells: v.number() }),
    // For each strategy: how many coins were left after each of its rules this minute, the best score, and the last coin that fit.
    fits: v.optional(v.array(agentFit)),
    mood: v.optional(agentMood),
  }),
  agentMemory: defineTable({
    coins: v.array(v.string()), seen: v.array(v.object({ mint: v.string(), why: v.string() })),
    // Coins a signal was given for, whose price is kept until then.
    follow: v.optional(v.array(v.object({ mint: v.string(), until: v.number() }))),
  }),
  // What the followed coins cost each minute, in SOL, for a few hours: how signals turned out is read from here.
  agentPrices: defineTable({ at: v.number(), prices: v.record(v.string(), v.number()) }).index('by_at', ['at']),
  claims: defineTable({ signature: v.string(), wallet: v.string(), lamports: v.number(), fee: v.number(), accounts: v.number(), at: v.number(), own: v.boolean(), sharer: v.optional(v.string()), shared: v.optional(v.number()) })
    .index('by_signature', ['signature'])
    .index('by_wallet', ['wallet'])
    .index('by_own_at', ['own', 'at']),
})
