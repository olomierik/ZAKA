// Counting visitors for the analytics page: a random number per browser, and nothing else about it.
import { useMutation } from 'convex/react'
import { useCallback, useEffect } from 'react'
import { api } from '../../../convex/_generated/api'
import type { End } from './claim'
import { firstData } from './hooks'

const ID = 'solsense:visitor', DAY = 'solsense:visited'

/** This browser's number. Null when it can't be kept, or when the browser asks not to be tracked. */
function visitor(): string | null {
  const nav = navigator as Navigator & { globalPrivacyControl?: boolean }
  if (nav.globalPrivacyControl || nav.doNotTrack === '1' || nav.webdriver) return null
  // The live site, or the development server, which has a backend of its own.
  if (!/(^|\.)arcsense\.site$/.test(location.hostname) && !import.meta.env.DEV) return null
  try {
    let id = localStorage.getItem(ID)
    if (!id) { id = crypto.randomUUID(); localStorage.setItem(ID, id) }
    return localStorage.getItem(ID) === id ? id : null
  } catch { return null }
}

/** Counts this browser once a day, after the page has its first prices. */
export function useVisit() {
  const visit = useMutation(api.stats.visit)
  useEffect(() => {
    void firstData.then(() => {
      const id = visitor(), today = new Date().toISOString().slice(0, 10)
      if (!id || localStorage.getItem(DAY) === today) return
      visit({ id }).then(() => { try { localStorage.setItem(DAY, today) } catch { /* counted again next time; the server knows it */ } }, e => console.warn('visit not counted', e))
    })
  }, [visit])
}

/** Marks that this browser checked a wallet or pressed Claim. The wallet isn't sent. */
export function useDid() {
  const visit = useMutation(api.stats.visit)
  return useCallback((did: 'checked' | 'pressed') => {
    const id = visitor()
    if (id) visit({ id, did }).catch(e => console.warn('not counted', e))
  }, [visit])
}

/** Counts how pressing Claim went, and in which wallet app, so we can see what stops people. The wallet's address isn't sent. */
export function useTried() {
  const tried = useMutation(api.stats.tried)
  return useCallback((end: 'started' | End, wallet: { name: string; made: boolean }) => {
    const id = visitor()
    if (id) tried({ id, end, app: wallet.made ? 'solsense' : wallet.name }).catch(e => console.warn('not counted', e))
  }, [tried])
}
