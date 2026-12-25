// Share links: arcsense.site/claim?ref=<wallet>. Whoever shared one gets part of our fee when someone claims through it,
// inside the claim itself (lib/claim.ts).
import { useEffect, useState } from 'react'
import { FEE_WALLET } from '../../../convex/lib/claim'
import { isAddress } from '../../../convex/lib/market'
import { canReceive } from './claim'

const STORE = 'solsense:sharer', KEPT = 30 * 86_400_000
const SITE = 'https://arcsense.site/claim'

/** What sharers are paid is small, so it's shown to more places than other amounts. */
export const paid = (lamports: number) => `${(lamports / 1e9).toFixed(lamports < 1e7 ? 6 : 4)} SOL`

/** A wallet's own link. The fee wallet's has no ref: there's nothing to split. */
export const linkOf = (wallet?: string) => (wallet && wallet !== FEE_WALLET ? `${SITE}?ref=${wallet}` : SITE)

/** Whose link brought this browser here: the one in the address bar, or the last one opened within 30 days. */
export function sharerFrom(search: string, stored: string | null, now: number): string | null {
  const ref = new URLSearchParams(search).get('ref')?.trim()
  if (ref && isAddress(ref)) return ref === FEE_WALLET ? null : ref
  try {
    const s = JSON.parse(stored ?? 'null') as { address?: unknown; at?: unknown } | null
    return s && typeof s.address === 'string' && isAddress(s.address) && s.address !== FEE_WALLET && typeof s.at === 'number' && now - s.at < KEPT ? s.address : null
  } catch { return null }
}

/** The sharer to pay when `claimer` claims: nobody for their own link, or when Solana can't deliver to that wallet. */
export function useSharer(claimer?: string): string | undefined {
  const [from] = useState(() => {
    let stored: string | null = null
    try { stored = localStorage.getItem(STORE) } catch { /* private browsing: the address bar still works */ }
    return sharerFrom(location.search, stored, Date.now())
  })
  const [able, setAble] = useState(true)
  useEffect(() => {
    if (!from) return
    if (new URLSearchParams(location.search).get('ref')?.trim() === from) {
      try { localStorage.setItem(STORE, JSON.stringify({ address: from, at: Date.now() })) } catch { /* as above */ }
    }
    // The claim asks again before it's built, so not knowing yet does no harm.
    canReceive(from).then(setAble, e => console.warn('the sharer’s wallet wasn’t read', e))
  }, [from])
  return from && able && from !== claimer ? from : undefined
}
