'use node'
// Talks to MetaApi and cTrader for brokers.ts. Every time, before anything else, it asks whether the account is still a
// demo. If it isn't, the account is forgotten and nothing is placed on it.
import { createCipheriv, createDecipheriv, randomBytes } from 'node:crypto'
import { v } from 'convex/values'
import { TRADED } from '../src/core/daily'
import { internal } from './_generated/api'
import type { Doc, Id } from './_generated/dataModel'
import { internalAction, type ActionCtx } from './_generated/server'
import { accountProblem, Broken, masked, near, pickSymbol, unitsFor, unitUsd, type Hands, type Held } from './lib/broker'
import { appWorks, ctrader, demoAccounts, tokens, type App, type Tokens } from './lib/ctrader'
import { forget, lookAt, loginLink, makeAccount, metaapi, tokenWorks } from './lib/metaapi'

const MIN = 60_000, DAY = 86_400_000
const env = (name: string) => { const x = process.env[name]?.trim(); if (!x) throw new Error(`${name} isn’t set`); return x }
const app = (): App => ({ id: env('CTRADER_CLIENT_ID'), secret: env('CTRADER_CLIENT_SECRET') })
const words = (e: unknown) => (e instanceof Broken ? e.message : 'Something went wrong on our side. We’ll try again in a few minutes.')

/** cTrader's keys are kept locked. The account's own id is part of the lock, so one can't be moved to another account. */
export function lock(text: string, id: string): string {
  const iv = randomBytes(12), c = createCipheriv('aes-256-gcm', Buffer.from(env('BROKER_KEY'), 'hex'), iv)
  c.setAAD(Buffer.from(id))
  return Buffer.concat([iv, c.update(text, 'utf8'), c.final(), c.getAuthTag()]).toString('base64')
}
export function unlock(kept: string, id: string): string {
  const b = Buffer.from(kept, 'base64'), d = createDecipheriv('aes-256-gcm', Buffer.from(env('BROKER_KEY'), 'hex'), b.subarray(0, 12))
  d.setAAD(Buffer.from(id)); d.setAuthTag(b.subarray(-16))
  return Buffer.concat([d.update(b.subarray(12, -16)), d.final()]).toString('utf8')
}
const keep = (ctx: ActionCtx, id: Id<'brokers'>, t: Tokens): Promise<boolean> => ctx.runMutation(internal.brokers.keys, { id, access: lock(t.access, id), refresh: lock(t.refresh, id), until: t.until })

/** For us, after setting keys: npx convex run brokerHands:keysWork --prod. It says which work, never what they are. */
export const keysWork = internalAction({
  args: {},
  handler: async () => {
    const has = (n: string) => !!process.env[n]?.trim()
    return {
      metaapi: has('METAAPI_TOKEN') ? await tokenWorks(env('METAAPI_TOKEN')) : 'not set',
      ctrader: has('CTRADER_CLIENT_ID') && has('CTRADER_CLIENT_SECRET') ? await appWorks(app()) : 'not set',
      lock: /^[0-9a-f]{64}$/i.test(process.env.BROKER_KEY?.trim() ?? '') ? unlock(lock('ok', 'a'), 'a') === 'ok' ? 'works' : 'broken' : 'not set',
    }
  },
})

// ── Making a connection ──────────────────────────────────────────────

/** MT4 and MT5: a place at MetaApi, and the page where its owner types the login. */
export const make = internalAction({
  args: { id: v.id('brokers') },
  handler: async (ctx, { id }): Promise<void> => {
    const row: Doc<'brokers'> | null = await ctx.runMutation(internal.brokers.one, { id })
    if (row?.status !== 'making' || !row.server) return
    let made: { id: string; link: string } | null = null
    try {
      made = await makeAccount(env('METAAPI_TOKEN'), { platform: row.platform === 'mt4' ? 'mt4' : 'mt5', server: row.server, name: `SOLSENSE ${id.slice(-6)}` })
      if (await ctx.runMutation(internal.brokers.moved, { id, from: 'making', change: { status: 'login', remote: made.id, link: made.link } })) { await ctx.scheduler.runAfter(30_000, internal.brokerHands.wait, { id, n: 0 }); return }
      await ctx.scheduler.runAfter(0, internal.brokerHands.drop, { remote: made.id, tries: 0 }) // They disconnected while it was being made.
    } catch (e) { await ctx.runMutation(internal.brokers.end, { id, why: words(e) }) }
  },
})
/** Looks every 30 seconds for half an hour, so the page moves on soon after someone types their login. After that, the five-minute watch does. */
export const wait = internalAction({
  args: { id: v.id('brokers'), n: v.number() },
  handler: async (ctx, { id, n }): Promise<void> => {
    await ctx.runAction(internal.brokerHands.work, { id })
    const row: Doc<'brokers'> | null = await ctx.runMutation(internal.brokers.one, { id })
    if ((row?.status === 'login' || row?.status === 'checking') && n < 60) await ctx.scheduler.runAfter(30_000, internal.brokerHands.wait, { id, n: n + 1 })
  },
})
/** cTrader: swaps the minute-long code for keys, and finds the demo accounts that were shared. */
export const welcome = internalAction({
  args: { id: v.id('brokers'), code: v.string() },
  handler: async (ctx, { id, code }): Promise<void> => {
    try {
      const t = await tokens(app(), { code, back: process.env.CTRADER_REDIRECT?.trim() || 'https://arcsense.site/brokers' })
      if (!await keep(ctx, id, t)) return
      const { demos, real } = await demoAccounts(app(), t.access)
      if (!demos.length) { await ctx.runMutation(internal.brokers.end, { id, why: real ? 'You only shared real-money accounts. Connect again and tick a demo one. We’ve placed nothing and forgotten the rest.' : 'You didn’t share an account. Connect again and tick a demo one.' }); return }
      if (demos.length > 1) { await ctx.runMutation(internal.brokers.moved, { id, from: 'checking', change: { status: 'choose', choices: demos.slice(0, 20).map(d => ({ id: d.id, login: masked(d.login), broker: d.broker })) } }); return }
      if (await ctx.runMutation(internal.brokers.moved, { id, from: 'checking', change: { remote: demos[0].id } })) await ctx.scheduler.runAfter(0, internal.brokerHands.work, { id })
    } catch (e) { await ctx.runMutation(internal.brokers.end, { id, why: words(e) }) }
  },
})
/** Has MetaApi delete an account and its login, trying again for a day if it doesn't answer. */
export const drop = internalAction({
  args: { remote: v.string(), tries: v.number() },
  handler: async (ctx, { remote, tries }): Promise<void> => {
    if (await forget(env('METAAPI_TOKEN'), remote).catch(() => false)) return
    if (tries < 24) await ctx.scheduler.runAfter(Math.min(60, 2 ** tries) * MIN, internal.brokerHands.drop, { remote, tries: tries + 1 })
    else console.error('brokers: MetaApi still has an account it was asked to delete', remote.slice(0, 8))
  },
})

// ── Looking after one ────────────────────────────────────────────────

/** Opens the line, or says how far the login has got. */
async function reach(ctx: ActionCtx, row: Doc<'brokers'>): Promise<{ hands: Hands } | { waiting: string | undefined; link?: string }> {
  if (row.kind === 'mt') {
    const token = env('METAAPI_TOKEN'), s = await lookAt(token, row.remote!)
    if (s.step === 'gone') throw new Broken('This connection is gone from MetaApi. Connect again.', true)
    if (s.step === 'login') return { waiting: undefined }
    if (s.step === 'refused') return { waiting: 'Your broker didn’t accept that login. Open the login page again and check the number, the password and the server.', ...(row.status === 'login' ? { link: await loginLink(token, row.remote!) } : {}) }
    if (s.step === 'starting') return { waiting: row.status === 'on' ? 'We’ve lost touch with your broker and are trying again.' : 'Your login is in. Reaching your broker, which can take a few minutes…' }
    return { hands: metaapi(token, row.remote!, s.region) }
  }
  let access = unlock(row.access!, row._id)
  if ((row.until ?? 0) < Date.now() + 5 * DAY) { const t = await tokens(app(), { refresh: unlock(row.refresh!, row._id) }); if (!await keep(ctx, row._id, t)) throw new Error('gone meanwhile'); access = t.access }
  return { hands: await ctrader(app(), access, row.remote!) }
}

export const work = internalAction({
  args: { id: v.id('brokers') },
  handler: async (ctx, { id }): Promise<void> => {
    const job: { row: Doc<'brokers'>; orders: Doc<'brokerOrders'>[]; prices: Record<string, number>; busy: number } | null = await ctx.runMutation(internal.brokers.claim, { id })
    if (!job) return
    const { row, orders, prices, busy } = job
    const tell = (change: Partial<Doc<'brokers'>>, problem?: string, more = false) => ctx.runMutation(internal.brokers.report, { id, busy, change, problem, keep: more })
    let hands: Hands | null = null
    try {
      const got = await reach(ctx, row)
      if ('waiting' in got) { await tell(got.link ? { link: got.link } : {}, got.waiting); return }
      hands = got.hands
      const a = await hands.account(), no = accountProblem(a)
      if (no) { await ctx.runMutation(internal.brokers.end, { id, why: no.why }); return }
      const about = { name: a.broker, login: masked(a.login), balance: a.balance, equity: a.equity }
      if (row.status !== 'on') {
        const offered = await marketsOf(hands, prices, a.equity)
        if (!offered.length) { await ctx.runMutation(internal.brokers.end, { id, why: 'This broker doesn’t offer any of the 14 markets the agents trade.' }); return }
        await tell({ ...about, status: 'on', link: undefined, offered, checked: Date.now(), began: Date.now() })
        return
      }
      await deal(ctx, hands, orders, { row, busy, equity: a.equity, prices })
      const now = await hands.account()
      const offered = Date.now() - (row.checked ?? 0) > 7 * DAY ? { offered: await marketsOf(hands, prices, now.equity), checked: Date.now() } : {}
      await tell({ balance: now.balance, equity: now.equity, ...offered })
    } catch (e) {
      if (e instanceof Broken && e.gone) await ctx.runMutation(internal.brokers.end, { id, why: e.message })
      else { if (!(e instanceof Broken)) console.error('brokers: work failed', id, String(e).slice(0, 160)); await tell({}, words(e)) }
    } finally { hands?.close() }
  },
})

/** Which of the 14 markets this broker has, its name for each, and the smallest trade it takes, in dollars. */
async function marketsOf(hands: Hands, prices: Record<string, number>, equity: number) {
  const names = await hands.symbols(), out: { symbol: string; name: string; least: number; fits: boolean }[] = []
  for (const { symbol } of TRADED) {
    const name = pickSymbol(symbol, names)
    if (!name || !prices[symbol]) continue
    const s = await hands.spec(name).catch(() => null)
    if (!s?.open || !Number.isFinite(s.min)) continue
    const least = Math.ceil(s.min * unitUsd(symbol, prices[symbol]) * 100) / 100
    out.push({ symbol, name, least, fits: least <= equity * 0.25 })
  }
  return out
}

/** Orders: first what became of the last ones, then sales, then new buys. */
async function deal(ctx: ActionCtx, hands: Hands, orders: Doc<'brokerOrders'>[], o: { row: Doc<'brokers'>; busy: number; equity: number; prices: Record<string, number> }) {
  if (!orders.length) return
  const became = (order: Id<'brokerOrders'>, change: Partial<Doc<'brokerOrders'>>, again = false) => ctx.runMutation(internal.brokers.became, { order, change, again })
  const held = (await hands.held()).filter(p => p.ours && p.buy)
  const find = (x: Doc<'brokerOrders'>): Held | undefined => held.find(p => p.tag === x.tag) ?? held.find(p => !!x.position && p.id === x.position)
  for (const x of orders.filter(x => x.state !== 'ready')) {
    const p = find(x)
    if (x.state === 'sent') {
      if (p) await became(x._id, { state: 'open', position: p.id, units: p.units, price: p.price, opened: p.at || Date.now(), profit: p.profit, why: undefined })
      // It isn't there. A broker can be slow to show a trade, so it gets ten minutes before we say it never happened. It's never sent again.
      else if (Date.now() - (x.sentAt ?? 0) > 10 * MIN) await became(x._id, { state: 'missed', why: 'your broker never confirmed it' })
      if (!p || !x.sell) continue
    }
    // Missing once could be a slow answer. Missing again minutes later means it's closed: by our sale if we'd sent one, else by someone else.
    if (!p) { await became(x._id, !x.lost ? { lost: Date.now() } : Date.now() - x.lost < 4 * MIN ? {} : x.state === 'selling' && x.tries > 1 ? { state: 'closed', pnl: x.profit, why: undefined } : { state: 'gone', why: 'closed at your broker, not by the agents', pnl: x.profit }); continue }
    if (x.lost) await became(x._id, { lost: undefined })
    if (x.state === 'open' && !x.sell) { if (Math.abs(p.profit - (x.profit ?? 0)) > 0.005) await became(x._id, { profit: p.profit }); continue }
    const r = await hands.sell(p, Math.min(p.units, x.units ?? p.units))
    if (r.ok) await became(x._id, { state: 'closed', pnl: r.pnl ?? p.profit, position: p.id, why: undefined })
    else await became(x._id, { state: 'selling', position: p.id, profit: p.profit, tries: x.tries + 1, why: `Selling, but ${r.why}. We’ll try again.` })
  }
  let sent = false
  for (const x of orders.filter(x => x.state === 'ready')) {
    const name = o.row.offered?.find(m => m.symbol === x.symbol)?.name, ours = o.prices[x.symbol]
    if (o.row.resting) { await became(x._id, { state: 'missed', why: 'you’d paused buying' }); continue }
    if (!name || !ours) { await became(x._id, { state: 'missed', why: 'your broker doesn’t offer it' }); continue }
    const [spec, price] = [await hands.spec(name), await hands.price(name)]
    if (!spec.open || !price) { if (Date.now() - x._creationTime > 60 * MIN) await became(x._id, { state: 'missed', why: 'the market was closed at your broker' }); continue }
    if (!near(ours, price.ask)) { await became(x._id, { state: 'missed', why: 'your broker’s price was too far from ours' }); continue }
    const usd = x.share * o.equity, units = unitsFor(usd, x.symbol, price.ask, spec)
    if (!units) { await became(x._id, { state: 'missed', why: `the smallest trade your broker takes is $${Math.ceil(spec.min * unitUsd(x.symbol, price.ask)).toLocaleString('en-US')}, and the agents wanted $${Math.round(usd).toLocaleString('en-US')}` }); continue }
    if (!await ctx.runMutation(internal.brokers.sending, { order: x._id, busy: o.busy, units })) continue
    const r = await hands.buy(name, units, x.tag)
    sent ||= r.ok
    if (r.ok) await became(x._id, { ...(r.id && r.price ? { state: 'open' as const, opened: Date.now() } : {}), ...(r.id ? { position: r.id } : {}), ...(r.price ? { price: r.price } : {}) })
    else if (r.sure) await became(x._id, { state: 'missed', why: r.why }, r.again)
  }
  // MetaApi doesn't give the price it bought at, so look once more for anything that was only just sent.
  if (o.row.kind === 'mt' && sent) await ctx.scheduler.runAfter(20_000, internal.brokerHands.work, { id: o.row._id })
}
