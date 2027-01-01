/* eslint-disable */
/**
 * Generated `api` utility.
 *
 * THIS CODE IS AUTOMATICALLY GENERATED.
 *
 * To regenerate, run `npx convex dev`.
 * @module
 */

import type * as agents from "../agents.js";
import type * as bots from "../bots.js";
import type * as bridge from "../bridge.js";
import type * as check from "../check.js";
import type * as coinTrader from "../coinTrader.js";
import type * as coins from "../coins.js";
import type * as connector from "../connector.js";
import type * as copies from "../copies.js";
import type * as crons from "../crons.js";
import type * as desk from "../desk.js";
import type * as fast from "../fast.js";
import type * as gold from "../gold.js";
import type * as http from "../http.js";
import type * as lab from "../lab.js";
import type * as labRun from "../labRun.js";
import type * as launches from "../launches.js";
import type * as lib_agents from "../lib/agents.js";
import type * as lib_agentsFeed from "../lib/agentsFeed.js";
import type * as lib_agentsReport from "../lib/agentsReport.js";
import type * as lib_agentsSettings from "../lib/agentsSettings.js";
import type * as lib_bots from "../lib/bots.js";
import type * as lib_checkEvm from "../lib/checkEvm.js";
import type * as lib_checkMarket from "../lib/checkMarket.js";
import type * as lib_checkSol from "../lib/checkSol.js";
import type * as lib_claim from "../lib/claim.js";
import type * as lib_coins from "../lib/coins.js";
import type * as lib_connector from "../lib/connector.js";
import type * as lib_launch from "../lib/launch.js";
import type * as lib_live from "../lib/live.js";
import type * as lib_market from "../lib/market.js";
import type * as lib_mcp from "../lib/mcp.js";
import type * as lib_packed from "../lib/packed.js";
import type * as lib_plan from "../lib/plan.js";
import type * as lib_quantum from "../lib/quantum.js";
import type * as lib_robot from "../lib/robot.js";
import type * as lib_scalper from "../lib/scalper.js";
import type * as lib_standard from "../lib/standard.js";
import type * as lib_stats from "../lib/stats.js";
import type * as lib_tournament from "../lib/tournament.js";
import type * as live from "../live.js";
import type * as liveTrader from "../liveTrader.js";
import type * as market from "../market.js";
import type * as plan from "../plan.js";
import type * as practice from "../practice.js";
import type * as quantum from "../quantum.js";
import type * as real from "../real.js";
import type * as robot from "../robot.js";
import type * as scalper from "../scalper.js";
import type * as settings from "../settings.js";
import type * as stats from "../stats.js";
import type * as tournament from "../tournament.js";
import type * as wallet from "../wallet.js";
import type * as watchlist from "../watchlist.js";
import type * as wide from "../wide.js";

import type {
  ApiFromModules,
  FilterApi,
  FunctionReference,
} from "convex/server";

declare const fullApi: ApiFromModules<{
  agents: typeof agents;
  bots: typeof bots;
  bridge: typeof bridge;
  check: typeof check;
  coinTrader: typeof coinTrader;
  coins: typeof coins;
  connector: typeof connector;
  copies: typeof copies;
  crons: typeof crons;
  desk: typeof desk;
  fast: typeof fast;
  gold: typeof gold;
  http: typeof http;
  lab: typeof lab;
  labRun: typeof labRun;
  launches: typeof launches;
  "lib/agents": typeof lib_agents;
  "lib/agentsFeed": typeof lib_agentsFeed;
  "lib/agentsReport": typeof lib_agentsReport;
  "lib/agentsSettings": typeof lib_agentsSettings;
  "lib/bots": typeof lib_bots;
  "lib/checkEvm": typeof lib_checkEvm;
  "lib/checkMarket": typeof lib_checkMarket;
  "lib/checkSol": typeof lib_checkSol;
  "lib/claim": typeof lib_claim;
  "lib/coins": typeof lib_coins;
  "lib/connector": typeof lib_connector;
  "lib/launch": typeof lib_launch;
  "lib/live": typeof lib_live;
  "lib/market": typeof lib_market;
  "lib/mcp": typeof lib_mcp;
  "lib/packed": typeof lib_packed;
  "lib/plan": typeof lib_plan;
  "lib/quantum": typeof lib_quantum;
  "lib/robot": typeof lib_robot;
  "lib/scalper": typeof lib_scalper;
  "lib/standard": typeof lib_standard;
  "lib/stats": typeof lib_stats;
  "lib/tournament": typeof lib_tournament;
  live: typeof live;
  liveTrader: typeof liveTrader;
  market: typeof market;
  plan: typeof plan;
  practice: typeof practice;
  quantum: typeof quantum;
  real: typeof real;
  robot: typeof robot;
  scalper: typeof scalper;
  settings: typeof settings;
  stats: typeof stats;
  tournament: typeof tournament;
  wallet: typeof wallet;
  watchlist: typeof watchlist;
  wide: typeof wide;
}>;

/**
 * A utility for referencing Convex functions in your app's public API.
 *
 * Usage:
 * ```js
 * const myFunctionReference = api.myModule.myFunction;
 * ```
 */
export declare const api: FilterApi<
  typeof fullApi,
  FunctionReference<any, "public">
>;

/**
 * A utility for referencing Convex functions in your app's internal API.
 *
 * Usage:
 * ```js
 * const myFunctionReference = internal.myModule.myFunction;
 * ```
 */
export declare const internal: FilterApi<
  typeof fullApi,
  FunctionReference<any, "internal">
>;

export declare const components: {};
