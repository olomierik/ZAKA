// The official coin's address: the one the backend holds, once it's a Robinhood Chain address, else the one in the code.
import { useQuery } from 'convex/react'
import { api } from '../../../convex/_generated/api'
import { TOKEN } from '../../core/tokenConfig'

/** Undefined while it loads, null until the coin is launched. The retired Solana coin's address is never returned. */
export function useOfficial(): string | null | undefined {
  const held = useQuery(api.settings.officialToken, {})
  if (TOKEN.officialCa) return TOKEN.officialCa
  return held === undefined ? undefined : held && /^0x[a-fA-F0-9]{40}$/.test(held) ? held : null
}
