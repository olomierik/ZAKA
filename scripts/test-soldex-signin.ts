// Staying signed in when a computer wakes before its network does, offline. Waits run 100 times faster than on the site.
//   bun scripts/test-soldex-signin.ts
import { FIRST, LONGEST, staySignedIn } from '../src/soldex/lib/staySignedIn'

let fails = 0
const check = (ok: boolean, msg: string) => { if (!ok) fails++; console.log(ok ? '  ✓' : '  ✗', msg) }
const later = setTimeout, waits: number[] = []
globalThis.setTimeout = ((f: () => void, ms = 0) => { waits.push(ms); return later(f, ms / 100) }) as unknown as typeof setTimeout
const last = <T>(l: T[]) => l[l.length - 1]
const pause = (ms: number) => new Promise(r => later(r, ms))

/** Like Convex: asks once, and gives up when there's no token. */
function setting(answer: () => Promise<string | null>) {
  let given = 0, asked = 0, onChange = (_: boolean) => {}
  const said: boolean[] = [], w = new EventTarget(), d = new EventTarget()
  const convex = { setAuth: (fetch: () => Promise<string | null | undefined>, change: (s: boolean) => void) => { given++; onChange = change; void fetch().then(t => change(!!t)) } }
  waits.length = 0
  const end = staySignedIn(convex, () => { asked++; return answer() }, s => said.push(s), { window: w, document: d })
  return { said, w, d, end, drop: () => onChange(false), given: () => given, asked: () => asked }
}

console.log('staying signed in')
{
  const t = setting(async () => 'a'); await pause(20)
  check(t.said.join() === 'true' && t.given() === 1 && !waits.length, 'with a token it’s asked for once, and nothing waits')
  t.end()
}
{
  let net = true; const t = setting(async () => (net ? 'a' : null)); await pause(20)
  net = false; t.drop(); await pause(80); const lost = last(t.said), given = t.given()
  check(lost === false && given === 1 && t.asked() > 2, 'without a network it keeps asking Privy, and leaves Convex’s live prices alone')
  net = true; await pause(200)
  check(last(t.said) === true && t.given() === 2, 'and signs in again by itself once it can')
  net = false; t.drop(); await pause(5); check(last(waits) === FIRST, 'the next time it starts quickly again')
  t.end()
}
{
  const t = setting(async () => { throw new Error('offline') }); await pause(700)
  check(t.said.join() === 'false' && waits.slice(0, 4).join() === [1, 2, 4, 8].map(n => n * FIRST).join() && Math.max(...waits) <= LONGEST, 'an error is no token either, and it asks less and less often')
  const n = t.asked(); t.end(); await pause(700); check(t.asked() === n, 'signing out stops it')
}
{
  let net = false; const t = setting(async () => (net ? 'a' : null)); await pause(700)
  net = true; const n = t.asked(); t.w.dispatchEvent(new Event('online')); t.d.dispatchEvent(new Event('visibilitychange')); await pause(10)
  check(last(t.said) === true && t.asked() === n + 2, 'the network or the tab coming back is used at once, and only once')
  t.d.dispatchEvent(new Event('visibilitychange')); await pause(10); check(t.given() === 2, 'coming back to the tab while signed in does nothing')
  t.end()
}

console.log(fails ? `\n${fails} failed` : '\nAll passed')
process.exit(fails ? 1 : 0)
