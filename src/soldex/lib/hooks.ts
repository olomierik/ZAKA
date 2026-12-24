import { useMutation, useQuery } from 'convex/react'
import { useCallback, useEffect, useRef, useState } from 'react'
import { api } from '../../../convex/_generated/api'

/** The live board. While this page is on screen it asks for refreshes; the server decides when one is due. */
export function useBoard() {
  const board = useQuery(api.market.board, {})
  useTouch(useMutation(api.market.touch))
  return board
}
/** The launchpad lists, kept live the same way. */
export function useLaunches() {
  const board = useQuery(api.launches.board, {})
  useTouch(useMutation(api.launches.touch))
  return board
}
function useTouch(touch: (args: Record<string, never>) => Promise<unknown>) {
  useEffect(() => {
    const ask = () => { if (!document.hidden) touch({}).catch(e => console.warn('refresh not started', e)) }
    ask()
    const timer = setInterval(ask, 15_000)
    document.addEventListener('visibilitychange', ask)
    return () => { clearInterval(timer); document.removeEventListener('visibilitychange', ask) }
  }, [touch])
}

/** The time, ticking, for ages and "updated 12s ago". */
export function useNow(every = 5_000) {
  const [now, setNow] = useState(Date.now)
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), every)
    return () => clearInterval(timer)
  }, [every])
  return now
}

/**
 * Loads now and again every `every` ms while the page is on screen. A new `key` starts over with no data; a failed
 * reload keeps what was there and sets `error`.
 */
export function usePoll<T>(key: string, load: () => Promise<T>, every: number) {
  const [state, setState] = useState<{ key: string; data?: T; error?: boolean }>({ key })
  const latest = useRef(load)
  latest.current = load
  const [attempt, setAttempt] = useState(0)
  useEffect(() => {
    let live = true
    let busy = false
    let loaded = false
    let soon: ReturnType<typeof setTimeout> | undefined
    const run = async () => {
      if (busy || document.hidden) return
      busy = true
      try {
        const data = await latest.current()
        loaded = true
        if (live) setState({ key, data })
      } catch (e) {
        console.warn('load failed:', key, e)
        if (live) setState(s => ({ key, data: s.key === key ? s.data : undefined, error: true }))
        // With nothing on screen yet, don't wait the whole interval to try again.
        if (live && !loaded) soon = setTimeout(run, Math.min(every, 20_000))
      } finally {
        busy = false
      }
    }
    void run()
    const timer = setInterval(run, every)
    document.addEventListener('visibilitychange', run)
    return () => { live = false; clearInterval(timer); clearTimeout(soon); document.removeEventListener('visibilitychange', run) }
  }, [key, every, attempt])
  const retry = useCallback(() => setAttempt(a => a + 1), [])
  const mine = state.key === key
  return { data: mine ? state.data : undefined, error: mine && !!state.error, retry }
}

export function useTitle(title: string) {
  useEffect(() => { document.title = title }, [title])
}

/** 'up' or 'down' for a moment after a number changes. */
export function useFlash(value: number): string {
  const last = useRef(value)
  const [flash, setFlash] = useState('')
  useEffect(() => {
    if (value === last.current) return
    setFlash(value > last.current ? 'flash-up' : 'flash-down')
    last.current = value
    const timer = setTimeout(() => setFlash(''), 900)
    return () => clearTimeout(timer)
  }, [value])
  return flash
}

export function useCopy() {
  const [copied, setCopied] = useState(false)
  useEffect(() => {
    if (!copied) return
    const timer = setTimeout(() => setCopied(false), 1500)
    return () => clearTimeout(timer)
  }, [copied])
  const copy = useCallback((text: string) => { navigator.clipboard.writeText(text).then(() => setCopied(true), () => {}) }, [])
  return { copied, copy }
}
