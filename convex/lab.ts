// The strategy lab on the server: the 8-page "AI Trading Desk" plan, run on Convex timers around the clock, with paper
// money only. Nothing in here can place a real order: there is no key, no wallet and no exchange account anywhere in it.
// convex/labRun.ts finds and tests ideas (pages 02 to 05). This file keeps the records (page 01), the paper account
// (pages 06 and 07), the night shift (page 08) and the owner's controls.
//
// The owner decides on /lab, signed in to the account named in LAB_OWNER, or from Convex's dashboard or a terminal
// (`npx convex run lab:approve '{"key":"…"}'`). The limits are in src/core/lab/risk and nothing here edits them.
import { v } from 'convex/values'
import { hlCandles, hlMids, hlPost, hlSpread, fetchSeries, HOUR, SCOPES, UNIVERSE, type Series } from '../src/core/lab/data'
import { MISSING } from '../src/core/lab/families'
import { freshPaper, manage, noteSpread, open, proposals, settle, wall, type Closed, type PaperState } from '../src/core/lab/paper'
import { ideasLeft, isCopy, parseKey } from '../src/core/lab/pipeline'
import { cardOf, dailySummary, decisions, freshCounts, morningBrief, review as judge, sundayIdeas, titleOf, type Counts } from '../src/core/lab/shift'
import { internal } from './_generated/api'
import { internalAction, internalMutation, internalQuery, mutation, query, type MutationCtx, type QueryCtx } from './_generated/server'

const TRADES_KEPT = 600, JOURNAL_KEPT = 200, SHADOWS_KEPT = 40
/** The day the price history in public/history was built. */
const HISTORY_BUILT = Date.UTC(2027, 0, 1)

// ── Page 01: the records ─────────────────────────────────────────────

const readState = async (ctx: QueryCtx) => {
  const doc = await ctx.db.query('labState').first()
  return { doc, paper: doc ? (JSON.parse(doc.paper) as PaperState) : freshPaper(), counts: { ...freshCounts(), ...(doc ? JSON.parse(doc.counts) : {}) } as Counts, rev: doc?.rev ?? 0 }
}
async function writeState(ctx: MutationCtx, s: Awaited<ReturnType<typeof readState>>, scan?: string) {
  const row = { paper: JSON.stringify(s.paper), counts: JSON.stringify(s.counts), rev: s.rev + 1, at: Date.now(), ...(scan ? { scan } : {}) }
  if (s.doc) await ctx.db.patch(s.doc._id, row)
  else await ctx.db.insert('labState', row)
}
const note = (ctx: MutationCtx, kind: string, text: string) => ctx.db.insert('labJournal', { kind, text, at: Date.now() })
const byKey = (ctx: QueryCtx, key: string) => ctx.db.query('labIdeas').withIndex('by_key', q => q.eq('key', key)).first()
const byStatus = (ctx: QueryCtx, status: 'inbox' | 'graveyard' | 'winner' | 'live' | 'paused', n = 100) => ctx.db.query('labIdeas').withIndex('by_status', q => q.eq('status', status)).order('desc').take(n)
const utcDay = (t: number) => Math.floor(t / (24 * HOUR))

export const scanInput = internalQuery({
  args: {},
  handler: async ctx => {
    const all = await ctx.db.query('labIdeas').take(2000), { paper } = await readState(ctx)
    return {
      stop: !!paper.stop, known: all.map(i => i.key), pending: all.filter(i => i.status === 'inbox').map(i => i.family),
      today: all.filter(i => i.source === 'scan' && i.added !== undefined && utcDay(i.added) === utcDay(Date.now())).length,
    }
  },
})

export const testInput = internalQuery({
  args: { sunday: v.boolean() },
  handler: async (ctx, { sunday }) => {
    const { paper, counts } = await readState(ctx), inbox = await byStatus(ctx, 'inbox', 50)
    return { stop: !!paper.stop, keys: inbox.filter(i => (i.source === 'sunday') === sunday).map(i => i.key).slice(-8), opened: counts.final + counts.winner }
  },
})

const verdictArg = v.object({ key: v.string(), family: v.string(), scope: v.string(), stage: v.string(), passed: v.boolean(), why: v.string(), opened: v.boolean(), stats: v.string() })

/** Files verdicts: the graveyard, or `winner` to wait for the owner. Whatever is out of the inbox is never judged again. */
async function file(ctx: MutationCtx, counts: Counts, verdicts: { key: string; family: string; scope: string; stage: string; passed: boolean; why: string; stats: string }[]) {
  const at = Date.now()
  for (const x of verdicts) {
    const have = await byKey(ctx, x.key)
    if (have && have.status !== 'inbox') continue
    const row = { key: x.key, family: x.family, scope: x.scope, status: x.passed ? ('winner' as const) : ('graveyard' as const), stage: x.stage, why: x.why, stats: x.stats, at }
    if (have) await ctx.db.patch(have._id, row)
    else await ctx.db.insert('labIdeas', { ...row, source: 'scan' })
    counts.tested++
    counts[x.stage as Exclude<keyof Counts, 'tested'>]++
    if (x.passed) await note(ctx, 'winner', `${titleOf(x.key)} passed every gate and waits for your approval. ${x.why}`)
  }
}

export const record = internalMutation({
  args: { verdicts: v.array(verdictArg) },
  handler: async (ctx, { verdicts }) => {
    const s = await readState(ctx)
    await file(ctx, s.counts, verdicts)
    await writeState(ctx, s)
  },
})

export const recordScan = internalMutation({
  args: { text: v.string(), buried: v.array(verdictArg), idea: v.optional(v.object({ key: v.string(), why: v.string(), card: v.string(), stats: v.string() })) },
  handler: async (ctx, { text, buried, idea }) => {
    const s = await readState(ctx), at = Date.now()
    await file(ctx, s.counts, buried)
    if (idea && !(await byKey(ctx, idea.key))) { const c = parseKey(idea.key)!; await ctx.db.insert('labIdeas', { ...idea, family: c.family, scope: c.scope, status: 'inbox', source: 'scan', at, added: at }) }
    await writeState(ctx, s, JSON.stringify({ at, text }))
  },
})

// ── Pages 06 and 07: the paper account, every 10 minutes ─────────────

export const paperInput = internalQuery({
  args: {},
  handler: async ctx => { const s = await readState(ctx); return { paper: s.paper, rev: s.rev, live: (await byStatus(ctx, 'live')).map(i => i.key) } },
})

export const paper = internalAction({
  args: {},
  handler: async (ctx): Promise<string> => {
    const { paper: s, rev, live } = await ctx.runQuery(internal.lab.paperInput, {})
    const post = hlPost(), now = Date.now(), hour = Math.floor(now / HOUR)
    // The usual spread has to be known before the first trade, so it's read every 4 hours from the start.
    const spreadDue = hour % 4 === 0 && !s.spreads.BTC?.some(([h]) => h === hour), held = [...new Set([...s.open, ...s.shadows].map(p => p.coin))]
    if (!live.length && !held.length && !spreadDue) return 'nothing to do'
    let mids: Record<string, number>
    try { mids = hlMids(await post({ type: 'allMids' })) } catch (e) { return `no prices: ${String(e).slice(0, 80)}` }
    const spreadOf = async (coin: string) => { try { const b = hlSpread(await post({ type: 'l2Book', coin })); return b && (b.ask - b.bid) / ((b.ask + b.bid) / 2) } catch { return null } }
    if (spreadDue) for (const coin of UNIVERSE) { const x = await spreadOf(coin); if (x !== null) noteSpread(s, coin, x, now) }

    // Exits first, and always: they work whether or not the STOP flag is up.
    const candles: Record<string, ReturnType<typeof hlCandles>> = {}
    for (const coin of held) {
      const from = Math.min(...[...s.open, ...s.shadows].filter(p => p.coin === coin).map(p => p.openAt)) - 5 * 60_000
      try { candles[coin] = hlCandles(await post({ type: 'candleSnapshot', req: { coin, interval: '5m', startTime: from, endTime: now } })) } catch { /* next time */ }
    }
    const closed: Closed[] = manage(s, candles, mids, now)
    const stopped = settle(s, mids, now)

    // Every signal of an approved strategy on a candle since the last one dealt with. Late ones are expired, not taken.
    const hourClose = hour * HOUR
    let opened = 0, skipped = 0
    if (live.length && hourClose > s.lastBar) {
      const coins = [...new Set(live.flatMap(k => { const c = parseKey(k); return c ? SCOPES[c.scope] : [] }))], data: Series[] = []
      try { for (const c of coins) data.push(await fetchSeries(post, c, 320, now, 150)) } catch (e) { console.warn('lab: prices missing', String(e).slice(0, 100)) }
      if (data.length === coins.length && data.every(d => d.bars[d.bars.length - 1]?.t + HOUR === hourClose)) {
        s.lastBar = hourClose
        for (const p of proposals(live, data, hourClose - HOUR)) {
          const spread = await spreadOf(p.coin)
          let at = Date.now()
          try { mids = hlMids(await post({ type: 'allMids' })); at = Date.now() } catch { at = now } // the wall refuses a price over 60 seconds old
          const answer = wall(s, p, mids[p.coin] ?? 0, at, spread, Date.now(), mids)
          open(s, p, mids[p.coin] ?? 0, Date.now(), answer)
          if (answer.ok) opened++
          else skipped++
        }
      }
    }
    if (s.shadows.length > SHADOWS_KEPT) s.shadows = s.shadows.slice(-SHADOWS_KEPT)
    const slim = closed.map(c => ({ key: c.key, coin: c.coin, side: c.side, taken: c.taken, skip: c.skip, entry: c.entry, exit: c.exit, why: c.why, pnl: c.pnl, pct: c.pct, openAt: c.openAt, at: c.closeAt }))
    const saved = await ctx.runMutation(internal.lab.savePaper, { paper: JSON.stringify(s), rev, closed: slim, stopped: stopped ?? undefined })
    return saved ? `${closed.length} closed, ${opened} opened, ${skipped} skipped${stopped ? `, STOP: ${stopped}` : ''}` : 'something else changed the account meanwhile; the next run does this again'
  },
})

const closedArg = v.object({ key: v.string(), coin: v.string(), side: v.number(), taken: v.boolean(), skip: v.optional(v.string()), entry: v.number(), exit: v.number(), why: v.string(), pnl: v.number(), pct: v.number(), openAt: v.number(), at: v.number() })

/** The account and its fills, saved together or not at all, so a restart never doubles or loses one. */
export const savePaper = internalMutation({
  args: { paper: v.string(), rev: v.number(), closed: v.array(closedArg), stopped: v.optional(v.string()) },
  handler: async (ctx, { paper, rev, closed, stopped }) => {
    const s = await readState(ctx)
    if (s.rev !== rev) return false
    await writeState(ctx, { ...s, paper: JSON.parse(paper) })
    for (const c of closed) await ctx.db.insert('labTrades', c)
    if (stopped) await note(ctx, 'stop', `STOP flag raised: ${stopped}. No new trades until you clear it. Open trades keep their stops and exits.`)
    return true
  },
})

/** Hourly. It trades nothing: it pauses a strategy when its last 20 closed trades went wrong, and keeps the evidence. */
export const review = internalMutation({
  args: {},
  handler: async ctx => {
    for (const row of await byStatus(ctx, 'live')) {
      const since = row.reviewed ?? 0, trades = await ctx.db.query('labTrades').withIndex('by_key', q => q.eq('key', row.key).gt('at', since)).take(400)
      const r = judge(row.key, trades, since)
      if (!r) continue
      await ctx.db.patch(row._id, { reviewed: r.upTo, ...(r.pause ? { status: 'paused' as const, why: `Paused by the review: ${r.evidence}.`, at: Date.now() } : {}) })
      await note(ctx, 'review', `${titleOf(row.key)}: ${r.evidence}. ${r.pause ? 'Paused; you can start it again.' : 'It keeps trading.'}`)
    }
  },
})

// ── Page 08: the night shift, in Dar es Salaam's time ────────────────

const rowsOf = (rows: { key: string; status: string; stage?: string; why: string; at: number }[]) => rows.map(({ key, status, stage, why, at }) => ({ key, status, stage, why, at }))

export const summary = internalMutation({
  args: {},
  handler: async ctx => {
    const { paper: s } = await readState(ctx), dayAgo = Date.now() - 24 * HOUR
    const trades = await ctx.db.query('labTrades').withIndex('by_at', q => q.gte('at', dayAgo)).take(500)
    const buried = await ctx.db.query('labIdeas').withIndex('by_status', q => q.eq('status', 'graveyard').gte('at', dayAgo)).take(200)
    const winners = (await byStatus(ctx, 'winner')).filter(i => i.at >= dayAgo), live = await byStatus(ctx, 'live')
    await note(ctx, 'summary', dailySummary({ equity: s.equity, before: s.equity - trades.filter(t => t.taken).reduce((a, t) => a + t.pnl, 0), trades, buried: rowsOf(buried), winners: winners.map(i => i.key), stop: s.stop?.why ?? null, live: live.length }))
    // Once a day, the oldest trades and notes go, so every read stays small.
    for (const o of (await ctx.db.query('labTrades').withIndex('by_at').order('desc').collect()).slice(TRADES_KEPT)) await ctx.db.delete(o._id)
    for (const o of (await ctx.db.query('labJournal').withIndex('by_at').order('desc').collect()).slice(JOURNAL_KEPT)) await ctx.db.delete(o._id)
  },
})

export const ideas = internalMutation({
  args: {},
  handler: async ctx => {
    if ((await readState(ctx)).paper.stop) return note(ctx, 'ideas', 'The STOP flag is up, so no new ideas this week.')
    const at = Date.now(), list = sundayIdeas(rowsOf(await ctx.db.query('labIdeas').take(2000)), Math.floor(at / HOUR))
    for (const { candidate: c, why } of list) await ctx.db.insert('labIdeas', { key: `${c.family}|${c.params.join(',')}|${c.scope}`, family: c.family, scope: c.scope, status: 'inbox', why, source: 'sunday', card: JSON.stringify(cardOf(c, null, 'Sunday’s gaps in the logs')), at, added: at })
    return note(ctx, 'ideas', list.length ? `${list.length} ideas for the week. ${list.map((i, k) => `${k + 1}. ${titleOf(`${i.candidate.family}|${i.candidate.params.join(',')}|${i.candidate.scope}`)}. ${i.why}`).join(' ')} The red team takes them at 04:00.` : 'No idea is left that isn’t a copy of a buried one. The lab needs new behaviors.')
  },
})

async function pendingDecisions(ctx: QueryCtx, s: PaperState) {
  return decisions({ stop: s.stop?.why ?? null, winners: rowsOf(await byStatus(ctx, 'winner')), paused: rowsOf(await byStatus(ctx, 'paused')), historyDays: (Date.now() - HISTORY_BUILT) / (24 * HOUR) })
}

export const brief = internalMutation({
  args: {},
  handler: async ctx => {
    const { paper: s, counts } = await readState(ctx), all = await ctx.db.query('labIdeas').take(2000), live = all.filter(i => i.status === 'live')
    const left = ideasLeft(all.flatMap(i => { const c = parseKey(i.key); return c ? [c] : [] }))
    await note(ctx, 'brief', morningBrief({ equity: s.equity, peak: s.peak, open: s.open.length, counts, live: live.map(i => i.key), waiting: all.filter(i => i.status === 'inbox').length, left, decisions: await pendingDecisions(ctx, s) }))
  },
})

// ── The owner's controls ─────────────────────────────────────────────

async function doApprove(ctx: MutationCtx, key: string) {
  const row = await byKey(ctx, key)
  if (!row || (row.status !== 'winner' && row.status !== 'paused')) return 'Only a strategy that passed every gate, or a paused one, can be approved.'
  await ctx.db.patch(row._id, { status: 'live', at: Date.now(), reviewed: Date.now() })
  await note(ctx, 'owner', `You approved ${titleOf(key)} to trade on paper.`)
  return 'Approved.'
}
async function doPause(ctx: MutationCtx, key: string) {
  const row = await byKey(ctx, key)
  if (row?.status !== 'live') return 'It isn’t trading.'
  await ctx.db.patch(row._id, { status: 'paused', why: 'Paused by you.', at: Date.now() })
  await note(ctx, 'owner', `You paused ${titleOf(key)}.`)
  return 'Paused.'
}
async function doClearStop(ctx: MutationCtx) {
  const s = await readState(ctx)
  if (!s.paper.stop) return 'There is no STOP flag.'
  s.paper.stop = null
  s.paper.peak = s.paper.equity // the 5% counts again from here
  await writeState(ctx, s)
  await note(ctx, 'owner', 'You cleared the STOP flag.')
  return 'Cleared.'
}
export const approve = internalMutation({ args: { key: v.string() }, handler: (ctx, { key }) => doApprove(ctx, key) })
export const pause = internalMutation({ args: { key: v.string() }, handler: (ctx, { key }) => doPause(ctx, key) })
export const clearStop = internalMutation({ args: {}, handler: doClearStop })

/** Adds an idea to the inbox: `{"key":"family|settings|markets","why":"…"}`. Refused if it, or a copy, was ever tried. */
export const addIdea = internalMutation({
  args: { key: v.string(), why: v.string() },
  handler: async (ctx, { key, why }) => {
    const c = parseKey(key)
    if (!c) return 'Unknown idea: use family|settings|all, majors or alts.'
    const copy = (await ctx.db.query('labIdeas').take(2000)).find(i => { const k = parseKey(i.key); return k && isCopy(c, k) })
    if (copy) return `That is a copy of ${titleOf(copy.key)} (${copy.status}).`
    const at = Date.now()
    await ctx.db.insert('labIdeas', { key, family: c.family, scope: c.scope, status: 'inbox', why, source: 'owner', card: JSON.stringify(cardOf(c, null, 'the owner')), at, added: at })
    return 'Added to the inbox.'
  },
})

/** The same three controls from the page, for the one account named in LAB_OWNER. */
export const decide = mutation({
  args: { do: v.union(v.literal('approve'), v.literal('pause'), v.literal('clearStop')), key: v.optional(v.string()) },
  handler: async (ctx, a) => {
    const user = await ctx.auth.getUserIdentity()
    if (!user || !process.env.LAB_OWNER || user.tokenIdentifier !== process.env.LAB_OWNER) throw new Error('Only the owner can do this.')
    return a.do === 'clearStop' ? doClearStop(ctx) : a.do === 'approve' ? doApprove(ctx, a.key ?? '') : doPause(ctx, a.key ?? '')
  },
})

// ── The page ─────────────────────────────────────────────────────────

export const view = query({
  args: {},
  handler: async ctx => {
    const s = await readState(ctx), user = await ctx.auth.getUserIdentity(), owner = process.env.LAB_OWNER
    const [live, winners, paused, inbox, graveyard] = await Promise.all([byStatus(ctx, 'live'), byStatus(ctx, 'winner'), byStatus(ctx, 'paused'), byStatus(ctx, 'inbox', 20), byStatus(ctx, 'graveyard', 30)])
    const slim = (i: (typeof live)[number]) => ({ key: i.key, stage: i.stage, why: i.why, card: i.card, stats: i.stats, at: i.at, source: i.source })
    const { spreads: _, ...paper } = s.paper
    return {
      started: !!s.doc, paper, counts: s.counts, scan: s.doc?.scan ?? null,
      live: live.map(slim), winners: winners.map(slim), paused: paused.map(slim), inbox: inbox.map(slim), graveyard: graveyard.map(slim),
      trades: await ctx.db.query('labTrades').withIndex('by_at').order('desc').take(40),
      journal: await ctx.db.query('labJournal').withIndex('by_at').order('desc').take(12),
      decisions: await pendingDecisions(ctx, s.paper), missing: MISSING,
      /** Your own account's name here, only while no owner is set, so it can be copied into LAB_OWNER. */
      me: user && !owner ? user.tokenIdentifier : null, mine: !!user && !!owner && user.tokenIdentifier === owner,
    }
  },
})
