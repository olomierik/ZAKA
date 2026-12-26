// Records what two chains really answered about two coins, for scripts/test-soldex-check.ts to replay: a trap on BNB Chain
// whose holders can't sell, and a small coin on Robinhood Chain read from its very first transfer. Reads only.
//   bun scripts/capture-soldex-check.ts
import { writeFileSync } from 'node:fs'
import { asker } from '../convex/check'
import { NETS, readEvm, type EvmChain } from '../convex/lib/checkEvm'
import { poolOf } from '../convex/lib/checkMarket'

const COINS: [string, EvmChain, string][] = [['trap', 'bsc', '0x63b39d2307d4407a64c0afaa595d75071a059832'], ['small', 'robinhood', '0x018d0f167d178704eae3cee27a87be096bd5277f']]
const json = async (u: string) => { const r = await fetch(u, { signal: AbortSignal.timeout(12_000) }); if (!r.ok) throw new Error(`${new URL(u).hostname} answered ${r.status}`); return r.json() }
const out: Record<string, unknown> = {}
for (const [name, chain, token] of COINS) {
  const answers: Record<string, unknown> = {}, node = asker(NETS[chain].rpcs, Date.now() + 60_000)
  const keep = async (key: string, work: Promise<unknown>) => { try { return (answers[key] = await work) } catch (e) { answers[key] = { failed: e instanceof Error ? e.message.slice(0, 120) : 'unknown' }; throw e } }
  const pool = poolOf(await json(`https://api.dexscreener.com/tokens/v1/${chain}/${token}`), chain, token)!
  const read = await readEvm((m, p) => keep(JSON.stringify([m, p]), node(m, p)) as never, u => keep(u, json(u)), chain, token, pool, () => {}, p => keep('trades', json(`https://api.geckoterminal.com/api/v2/networks/${NETS[chain].gecko}/pools/${p}/trades`)))
  out[name] = { chain, token, pool, answers }
  console.log(name, JSON.stringify(read).slice(0, 700))
}
writeFileSync('scripts/fixtures/check-evm.json', JSON.stringify(out))
