/** Somebody's all-day practice account. Nothing of it is kept but how it began: what it holds and has made is worked out from
 *  the agents' practice trades since then (convex/practice.ts), so a thousand accounts cost no more to run than one. */

export type PracticeGroup = 'coin' | 'index' | 'oil' | 'silver' | 'currency'
/** One of the agents' practice trades. `price` has its costs in it. `share`: how much of the account went in. `night`: what holding costs a year. */
export type PracticeFill = { id: string; symbol: string; group: PracticeGroup; side: 'buy' | 'sell'; price: number; share: number; night: number; at: number; why: string }
/** What the agents already held when it began, bought at the price of that moment. */
export type Joined = Omit<PracticeFill, 'id' | 'side' | 'at'>
export type Held = { id: string; symbol: string; group: PracticeGroup; qty: number; entry: number; put: number; at: number; night: number; why: string; joined: boolean; /** Now. */ price: number; worth: number; made: number }
export type Done = Pick<Held, 'id' | 'symbol' | 'group' | 'entry' | 'put' | 'made' | 'joined'> & { exit: number; from: number; at: number; why: string }
export type Practice = { cash: number; worth: number; made: number; held: Held[]; done: Done[]; /** What it was worth at the start, after each finished trade, and now. */ line: number[] }

const YEAR = 360 * 86_400_000
/** What a position is worth at a price, less what holding it has cost. */
const value = (h: Pick<Held, 'qty' | 'put' | 'at' | 'night'>, price: number, now: number) => Math.max(0, h.qty * price - h.put * h.night * Math.max(0, now - h.at) / YEAR)

export function practiceOf(a: { start: number; began: number; groups: string[]; joined: Joined[] }, fills: PracticeFill[], prices: Record<string, number>, now: number): Practice {
  let cash = a.start
  const held = new Map<string, Held>(), done: Done[] = [], line = [a.start]
  // What's held counts at what was put in, so an account comes out the same whenever it's worked out.
  const size = () => cash + [...held.values()].reduce((s, h) => s + h.put, 0)
  const buy = (f: Joined, id: string, at: number, joined: boolean) => {
    if (!a.groups.includes(f.group) || held.has(f.symbol) || !(f.price > 0) || !(f.share > 0)) return
    const put = Math.min(size() * Math.min(f.share, 0.3), cash)
    if (put < a.start * 0.005) return
    cash -= put
    held.set(f.symbol, { id, symbol: f.symbol, group: f.group, qty: put / f.price, entry: f.price, put, at, night: f.night, why: f.why, joined, price: f.price, worth: put, made: 0 })
  }
  for (const j of a.joined) buy(j, 'join ' + j.symbol, a.began, true)
  for (const f of [...fills].sort((x, y) => x.at - y.at || (x.side === y.side ? 0 : x.side === 'sell' ? -1 : 1))) {
    if (f.at < a.began) continue
    if (f.side === 'buy') { buy(f, f.id, f.at, false); continue }
    const h = held.get(f.symbol)
    if (!h || !(f.price > 0)) continue
    const got = value(h, f.price, f.at)
    cash += got; held.delete(f.symbol); line.push(size())
    done.push({ id: f.id, symbol: h.symbol, group: h.group, entry: h.entry, put: h.put, made: got - h.put, joined: h.joined, exit: f.price, from: h.at, at: f.at, why: f.why })
  }
  const open = [...held.values()].map(h => { const price = prices[h.symbol] > 0 ? prices[h.symbol] : h.entry, worth = value(h, price, now); return { ...h, price, worth, made: worth - h.put } })
  const worth = cash + open.reduce((s, h) => s + h.worth, 0)
  return { cash, worth, made: worth - a.start, held: open, done, line: [...line, worth] }
}
