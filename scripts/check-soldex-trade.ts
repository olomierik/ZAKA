// Live: real buys and sells through SOLDEX's own code, up to the signature. The signer always refuses, so nothing is
// ever signed or sent. Public wallets that just traded the coin stand in for a trader.
//   bun scripts/check-soldex-trade.ts [mint …]
import { SOL_MINT } from '../convex/lib/market'
import { balances, readMint } from '../src/soldex/lib/chain'
import { getOrder, swap, type Ask, type Signer } from '../src/soldex/lib/swap'

const pause = (ms: number) => new Promise(r => setTimeout(r, ms))
const json = async (u: string) => { const r = await fetch(u); if (!r.ok) throw new Error(`${new URL(u).hostname} answered ${r.status}`); return await r.json() as any }
class Stop extends Error {}
const refusing = (address: string): Signer => ({ address, sign: async () => { throw new Stop() } })

let mints = process.argv.slice(2)
if (!mints.length) {
  const [curves, meteora, pumpswap] = await Promise.all(['pumpfun', 'meteoradbc', 'pumpswap'].map(q => json(`https://api.dexscreener.com/latest/dex/search?q=${q}`)))
  const busiest = (d: any) => d.pairs.filter((p: any) => p.chainId === 'solana').sort((a: any, b: any) => (b.volume?.m5 ?? 0) - (a.volume?.m5 ?? 0))[0].baseToken.address as string
  mints = [curves, meteora, pumpswap].map(busiest)
}
let fails = 0
for (const mint of mints) {
  try {
    const pair = (await json(`https://api.dexscreener.com/tokens/v1/solana/${mint}`)).sort((a: any, b: any) => (b.volume?.h1 ?? 0) - (a.volume?.h1 ?? 0))[0]
    const { decimals } = await readMint(mint)
    const trades = (await json(`https://api.geckoterminal.com/api/v2/networks/solana/pools/${pair.pairAddress}/trades`)).data as any[]
    const wallets = [...new Set(trades.map(t => t.attributes.tx_from_address as string))].slice(0, 25)
    let buyer = '', seller = '', held = 0n
    for (const w of wallets) {
      const b = await balances(w, mint)
      if (!buyer && b.sol > 60_000_000n) buyer = w
      if (!seller && b.coin > 0n && b.sol > 10_000_000n) { seller = w; held = b.coin }
      if (buyer && seller) break
    }
    console.log(`${pair.baseToken.symbol} on ${pair.dexId} (${decimals} decimals)`)
    const run = async (label: string, who: string, ask: Omit<Ask, 'taker'>) => {
      if (!who) { console.log(`  – ${label}: no recent trader had the balance for it`); return }
      await pause(5_000) // Jupiter's keyless limit
      const steps: string[] = []
      try {
        const shown = await getOrder({ ...ask, taker: null })
        await swap(refusing(who), ask, shown, s => steps.push(s))
        fails++; console.log(`  ✗ ${label}: went past a signer that refuses`)
      } catch (e) {
        const ok = e instanceof Stop && steps.join() === 'checking,signing'
        if (!ok) fails++
        console.log(ok ? `  ✓ ${label}: quoted, checked and simulated on Solana; stopped at the signature` : `  ✗ ${label}: ${(e as Error).message} (${steps.join()})`)
      }
    }
    await run('buy with 0.01 SOL', buyer, { inputMint: SOL_MINT, outputMint: mint, amount: 10_000_000n, slippageBps: null })
    await run('sell what a trader holds', seller, { inputMint: mint, outputMint: SOL_MINT, amount: held, slippageBps: 1000 })
  } catch (e) { fails++; console.log(`  ✗ ${mint}: ${(e as Error).message}`) }
}
console.log(fails ? `\n${fails} failed` : '\nall passed; nothing was signed or sent')
process.exit(fails ? 1 : 0)
