/* eslint-disable */
/**
 * Generated `api` utility.
 *
 * THIS CODE IS AUTOMATICALLY GENERATED.
 *
 * To regenerate, run `npx convex dev`.
 * @module
 */

import type * as crons from "../crons.js";
import type * as launches from "../launches.js";
import type * as lib_claim from "../lib/claim.js";
import type * as lib_launch from "../lib/launch.js";
import type * as lib_market from "../lib/market.js";
import type * as market from "../market.js";
import type * as settings from "../settings.js";
import type * as wallet from "../wallet.js";
import type * as watchlist from "../watchlist.js";

import type {
  ApiFromModules,
  FilterApi,
  FunctionReference,
} from "convex/server";

declare const fullApi: ApiFromModules<{
  crons: typeof crons;
  launches: typeof launches;
  "lib/claim": typeof lib_claim;
  "lib/launch": typeof lib_launch;
  "lib/market": typeof lib_market;
  market: typeof market;
  settings: typeof settings;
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
