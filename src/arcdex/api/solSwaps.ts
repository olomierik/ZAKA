// The reader moved to api/_solSwaps.ts, which SOLSENSE uses too (2026-12-24). This keeps ARCDEX's imports working.
import { loadSolSwaps, watchSolSwaps, type SolPoolMeta } from '../../../api/_solSwaps'
import type { ChainFeed } from '../lib/useChainTrades'

export * from '../../../api/_solSwaps'

/** The pool as a feed for the coin page (lib/useChainTrades.ts). */
export function solFeed(m: SolPoolMeta): ChainFeed<string | null> {
  return {
    key: `sol:${m.pool}:${m.mint}:${m.quoteMint}`,
    load: () => loadSolSwaps(m).then(r => ({ swaps: r.swaps, cursor: r.newest })),
    watch: (newest, known, onSwaps) => watchSolSwaps(m, newest, known, onSwaps),
  }
}
