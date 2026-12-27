// Gold by the hour (src/core/gold.ts): the agents' small pretend account, from $50, that trades gold on three timeframes and
// compounds. Its prices are Yahoo's gold futures, ten minutes late, so it deals with each candle a little after it finished; the
// trades are at the prices the rules set, with a broker's gap taken off. Nothing real ever follows it. MT5 demo robots run the
// same rules on their own broker's prices, and take each rule's trust from here (robot.ts).
import { v } from 'convex/values'
import { yahooBars } from '../src/core/feeds'
import { catchUp, COST, LATE, openBook, PLAYS, SEED, trust, type Book, type Play } from '../src/core/gold'
import { forexOpen } from '../src/core/terminal'
import type { Bar } from '../src/core/types'
import { internal } from './_generated/api'
import { internalAction, internalMutation, query, type QueryCtx } from './_generated/server'

const NAME = 'GC=F', HOUR = 3_600_000
const ask = async (what: string): Promise<Bar[]> => {
  for (const host of ['query1', 'query2']) {
    const r = await fetch(`https://${host}.finance.yahoo.com/v8/finance/chart/${encodeURIComponent(NAME)}?${what}`, { headers: { accept: 'application/json', 'user-agent': 'Mozilla/5.0 SOLSENSE desk' }, signal: AbortSignal.timeout(12_000) }).catch(() => null)
    const got = r?.ok ? yahooBars(await r.json().catch(() => null), NAME) : null
    if (got?.bars.length) return got.bars
  }
  throw new Error('Yahoo didn’t answer for gold')
}
const slim = (b: Bar[]) => JSON.stringify(b.map(x => [x.t, x.o, x.h, x.l, x.c]))
const back = (s: string) => (JSON.parse(s) as number[][]).map(([t, o, h, l, c]): Bar => ({ t, o, h, l, c, v: 0 }))

export const tick = internalAction({
  args: {},
  handler: async (ctx): Promise<string> => {
    const now = Date.now()
    if (!forexOpen(now).open && !forexOpen(now - HOUR).open) return 'gold is shut'
    // Two days are plenty between looks. Five cover a long break, so nothing that finished meanwhile is skipped.
    const [five, hours] = await Promise.all([ask('interval=5m&range=5d'), ask('interval=60m&range=3mo')])
    return await ctx.runMutation(internal.gold.take, { five: slim(five), hours: slim(hours) })
  },
})

export const take = internalMutation({
  args: { five: v.string(), hours: v.string() },
  handler: async (ctx, { five, hours }): Promise<string> => {
    const now = Date.now(), row = await ctx.db.query('goldDesk').first(), book: Book = row ? JSON.parse(row.state) : openBook(now, undefined, SEED), before = book.count.n, open = book.open.length
    const n = catchUp(book, back(five), back(hours), now - LATE)
    if (!n && row) return 'nothing new'
    const doc = { state: JSON.stringify(book), at: now }
    if (row) await ctx.db.patch(row._id, doc); else await ctx.db.insert('goldDesk', doc)
    return `${n} candles, ${book.count.n - before} finished, ${book.open.length} open${open === book.open.length ? '' : ' (changed)'}`
  },
})

const bookOf = async (ctx: QueryCtx): Promise<{ book: Book; at: number } | null> => { const r = await ctx.db.query('goldDesk').first(); return r ? { book: JSON.parse(r.state), at: r.at } : null }
/** How far each rule is trusted now, 1 or less. */
export const trusts = async (ctx: QueryCtx): Promise<Record<Play, number>> => { const past = (await bookOf(ctx))?.book.past ?? SEED; return Object.fromEntries(PLAYS.map(p => [p, trust(past[p])])) as Record<Play, number> }

export const now = query({
  args: {},
  handler: async ctx => {
    const got = await bookOf(ctx)
    if (!got) return null
    const { book: b, at } = got
    return {
      at, start: b.start, since: b.since, equity: b.equity, fall: b.fall, count: b.count, small: b.small, gap: COST.gap,
      open: b.open.map(({ play, side, at, price, stop, target, ounces }) => ({ play, side, at, price, stop, target, ounces })), done: b.done.slice(-20).reverse(),
      rules: PLAYS.map(p => ({ play: p, trust: trust(b.past[p]), sum: b.past[p].reduce((s, r) => s + r, 0), n: b.past[p].length })),
    }
  },
})
