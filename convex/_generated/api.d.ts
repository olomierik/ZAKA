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
import type * as brokerHands from "../brokerHands.js";
import type * as brokers from "../brokers.js";
import type * as check from "../check.js";
import type * as connector from "../connector.js";
import type * as copies from "../copies.js";
import type * as crons from "../crons.js";
import type * as desk from "../desk.js";
import type * as http from "../http.js";
import type * as launches from "../launches.js";
import type * as lib_agents from "../lib/agents.js";
import type * as lib_agentsFeed from "../lib/agentsFeed.js";
import type * as lib_agentsReport from "../lib/agentsReport.js";
import type * as lib_agentsSettings from "../lib/agentsSettings.js";
import type * as lib_bots from "../lib/bots.js";
import type * as lib_broker from "../lib/broker.js";
import type * as lib_checkEvm from "../lib/checkEvm.js";
import type * as lib_checkMarket from "../lib/checkMarket.js";
import type * as lib_checkSol from "../lib/checkSol.js";
import type * as lib_claim from "../lib/claim.js";
import type * as lib_connector from "../lib/connector.js";
import type * as lib_ctrader from "../lib/ctrader.js";
import type * as lib_launch from "../lib/launch.js";
import type * as lib_live from "../lib/live.js";
import type * as lib_market from "../lib/market.js";
import type * as lib_mcp from "../lib/mcp.js";
import type * as lib_metaapi from "../lib/metaapi.js";
import type * as lib_quantum from "../lib/quantum.js";
import type * as lib_standard from "../lib/standard.js";
import type * as lib_stats from "../lib/stats.js";
import type * as lib_tournament from "../lib/tournament.js";
import type * as live from "../live.js";
import type * as liveTrader from "../liveTrader.js";
import type * as market from "../market.js";
import type * as quantum from "../quantum.js";
import type * as settings from "../settings.js";
import type * as stats from "../stats.js";
import type * as tournament from "../tournament.js";
import type * as wallet from "../wallet.js";
import type * as watchlist from "../watchlist.js";

import type {
  ApiFromModules,
  FilterApi,
  FunctionReference,
} from "convex/server";

declare const fullApi: ApiFromModules<{
  agents: typeof agents;
  bots: typeof bots;
  bridge: typeof bridge;
  brokerHands: typeof brokerHands;
  brokers: typeof brokers;
  check: typeof check;
  connector: typeof connector;
  copies: typeof copies;
  crons: typeof crons;
  desk: typeof desk;
  http: typeof http;
  launches: typeof launches;
  "lib/agents": typeof lib_agents;
  "lib/agentsFeed": typeof lib_agentsFeed;
  "lib/agentsReport": typeof lib_agentsReport;
  "lib/agentsSettings": typeof lib_agentsSettings;
  "lib/bots": typeof lib_bots;
  "lib/broker": typeof lib_broker;
  "lib/checkEvm": typeof lib_checkEvm;
  "lib/checkMarket": typeof lib_checkMarket;
  "lib/checkSol": typeof lib_checkSol;
  "lib/claim": typeof lib_claim;
  "lib/connector": typeof lib_connector;
  "lib/ctrader": typeof lib_ctrader;
  "lib/launch": typeof lib_launch;
  "lib/live": typeof lib_live;
  "lib/market": typeof lib_market;
  "lib/mcp": typeof lib_mcp;
  "lib/metaapi": typeof lib_metaapi;
  "lib/quantum": typeof lib_quantum;
  "lib/standard": typeof lib_standard;
  "lib/stats": typeof lib_stats;
  "lib/tournament": typeof lib_tournament;
  live: typeof live;
  liveTrader: typeof liveTrader;
  market: typeof market;
  quantum: typeof quantum;
  settings: typeof settings;
  stats: typeof stats;
  tournament: typeof tournament;
  wallet: typeof wallet;
  watchlist: typeof watchlist;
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
