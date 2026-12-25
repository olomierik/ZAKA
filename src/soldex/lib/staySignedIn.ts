// Keeps Convex signed in for as long as Privy is. Convex gives up for good the first time there's no token, and a computer
// that has just woken asks before its network is back. So this asks Privy again until it has one, and only then goes back
// to Convex, which holds up every live price while it waits for a token.
type Token = () => Promise<string | null | undefined>
type Convex = { setAuth: (fetch: Token, onChange: (signedIn: boolean) => void) => void }
type Page = Pick<EventTarget, 'addEventListener' | 'removeEventListener'>

export const FIRST = 1_000
export const LONGEST = 60_000

export function staySignedIn(convex: Convex, token: Token, report: (signedIn: boolean) => void, page: { window: Page; document: Page } = { window, document }): () => void {
  let over = false, tries = 0, timer: ReturnType<typeof setTimeout> | undefined, waiting = false
  // A token that can't be fetched is no token. Thrown on, it would leave Convex's connection stopped.
  const fetch: Token = () => token().catch(() => null)
  const start = () => convex.setAuth(fetch, signedIn => {
    if (over) return
    report(signedIn)
    if (signedIn) tries = 0
    else again()
  })
  const again = () => {
    clearTimeout(timer)
    waiting = true
    timer = setTimeout(ask, Math.min(LONGEST, FIRST * 2 ** tries++))
  }
  const ask = async () => {
    waiting = false
    const got = await fetch()
    if (over || waiting) return
    if (got) start()
    else again()
  }
  /** The network or the tab came back: no need to wait any longer. */
  const now = () => { if (waiting) { clearTimeout(timer); tries = 0; void ask() } }
  page.window.addEventListener('online', now)
  page.document.addEventListener('visibilitychange', now)
  start()
  return () => {
    over = true
    clearTimeout(timer)
    page.window.removeEventListener('online', now)
    page.document.removeEventListener('visibilitychange', now)
  }
}
