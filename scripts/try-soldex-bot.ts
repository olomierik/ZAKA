// A real little bot on the test copy: it makes a wallet, trades it through the door the way anyone's program would, and then
// tries to cheat. Pretend money, the test backend only. Needs the agents awake there: npx convex run agents:power '{"on":true}'
//   bun scripts/try-soldex-bot.ts make           two bots with fresh keys, kept in this computer’s temporary folder
//   bun scripts/try-soldex-bot.ts cheat          what must be refused, about 20 seconds
//   bun scripts/try-soldex-bot.ts trade          buys two coins, waits for them to fill, sells one, about 6 minutes
//   bun scripts/try-soldex-bot.ts mcp            the same tools the way an AI app calls them
//   bun scripts/try-soldex-bot.ts remove         deletes both
import { spawnSync } from 'node:child_process'
import { existsSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fingerprint } from '../convex/lib/connector'

const FILE = join(tmpdir(), 'soldex-test-bots.json'), SITE = process.env.BOT_SITE ?? 'https://intent-puffin-826.convex.site'
const who = JSON.stringify({ subject: 'bot-tester', issuer: 'https://test.invalid', tokenIdentifier: 'https://test.invalid|bot-tester' })
const run = (fn: string, args: object, identity = who) => {
  const r = spawnSync(process.platform === 'win32' ? 'node.exe' : 'node', ['node_modules/convex/bin/main.js', 'run', '--identity', identity, fn, JSON.stringify(args)], { encoding: 'utf8' })
  try { return JSON.parse(r.stdout) } catch { return r.status === 0 ? null : { failed: (r.stderr || r.stdout).slice(0, 300) } }
}
const newKey = () => btoa(String.fromCharCode(...crypto.getRandomValues(new Uint8Array(32)))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')
type Bot = { id: string; name: string; key: string }
const bots: Bot[] = existsSync(FILE) ? JSON.parse(readFileSync(FILE, 'utf8')) : []
const call = async (key: string, path: string, body?: unknown, more: RequestInit = {}) => {
  const res = await fetch(`${SITE}/bot/${path}`, { method: body === undefined ? 'GET' : 'POST', headers: { ...(key ? { Authorization: `Bearer ${key}` } : {}), ...(body === undefined ? {} : { 'Content-Type': 'application/json' }) }, ...(body === undefined ? {} : { body: typeof body === 'string' ? body : JSON.stringify(body) }), ...more })
  return { status: res.status, json: (await res.json().catch(() => null)) as any }
}
let fails = 0
const check = (ok: boolean, msg: string, got?: unknown) => { if (!ok) fails++; console.log(ok ? '  ✓' : '  ✗', msg, ok ? '' : JSON.stringify(got).slice(0, 300)) }
const wait = (ms: number) => new Promise(r => setTimeout(r, ms))
const what = process.argv[2]

if (what === 'make') {
  for (const name of ['Door Tester', 'Door Friend']) {
    const key = newKey(), r = run('bots:create', { name, face: 7, usd: 100, hash: await fingerprint(key) })
    console.log(name, r)
    if (r?.id) bots.push({ id: r.id, name, key })
  }
  writeFileSync(FILE, JSON.stringify(bots))
}
if (what === 'remove') { for (const b of bots) console.log(b.name, run('agents:remove', { id: b.id })); rmSync(FILE, { force: true }) }
if (what === 'cheat') {
  const [a, b] = bots, bonk = 'DezXAZ8z7PnrnRJjz3wXBoRgixCa6xjnB7YaB1pPB263'
  const [list, none, bad, wrong, get, post, coinName, extra, half, big, much, page, odd, up, proto, json, arr] = await Promise.all([
    call(a.key, 'coins'), call('', 'wallet'), call(newKey(), 'wallet'), call(a.key.slice(1), 'wallet'), call(a.key, 'buy'), call(a.key, 'wallet', {}), call(a.key, 'buy', { coin: 'BONK' }), call(a.key, 'buy', { coin: bonk, sol: 5 }), call(a.key, 'buy', { coin: bonk, percent: 12.5 }),
    call(a.key, 'buy', { coin: bonk, percent: 100 }), call(a.key, 'buy', 'x'.repeat(30_000)), call(a.key, 'wallet', undefined, { headers: { Authorization: `Bearer ${a.key}`, Origin: 'https://evil.example' } }), call(a.key, 'nothing'), call(a.key, '../mcp'), call(a.key, '__proto__'), call(a.key, 'buy', '{nope'), call(a.key, 'buy', '[1]'),
  ])
  check(list.status === 200 && list.json.coins.length > 5 && list.json.coins.every((c: any) => c.pool_usd >= 10_000 && c.price_usd > 0), 'the coins it may buy', list)
  check(none.status === 401 && bad.status === 401 && wrong.status === 401, 'no key, somebody else’s guess and a cut-off key are all turned away', [none, bad, wrong])
  check(get.status === 405 && post.status === 200, 'buying needs POST; reading takes either', [get, post])
  check([coinName, extra, half, big, json, arr].every(r => r.status === 400), 'a name for a coin, an unknown field, half a percent, all of the wallet and nonsense are refused', [coinName, extra, half, big, json, arr])
  check(much.status === 413 && page.status === 403 && odd.status === 404 && up.status !== 200 && proto.status === 404, 'too long, from a web page, and addresses that aren’t there', [much, page, odd, up, proto])
  const [notPump, junk, notHeld] = await Promise.all([call(a.key, 'buy', { coin: bonk }), call(a.key, 'buy', { coin: '11111111111111111111111111111111' }), call(a.key, 'sell', { coin: bonk })])
  check(notPump.status === 409 && junk.status === 409, 'a coin from elsewhere, or none at all, can’t be bought', [notPump, junk])
  check(notHeld.status === 409, 'nor sold when it isn’t held', notHeld)
  // Somebody else's bot, and other ways in.
  const stranger = JSON.stringify({ subject: 'x', issuer: 'https://test.invalid', tokenIdentifier: 'https://test.invalid|stranger' })
  check(!!run('bots:newKey', { id: a.id, hash: await fingerprint(newKey()) }, stranger)?.problem, 'a stranger can’t take over a bot by making a new key')
  check(!!run('bots:create', { name: 'Third Door', face: 1, usd: 100, hash: await fingerprint(a.key) })?.problem, 'one key can’t open two wallets')
  const set = { strategy: 'own', take: 10, stop: 10, trail: 0, hold: 60, minScore: 50, size: 20, maxOpen: 4 }
  check(!!run('agents:create', { name: 'Sneaky', face: 1, settings: set, learns: false, usd: 10 })?.problem && !!run('agents:change', { id: a.id, settings: { ...set, strategy: 'scalp' } })?.failed, 'a bot can’t be made without a key, or turned into one of our agents')
  check(!!run('copies:start', { agent: a.id, usd: 10 }, stranger)?.problem, 'nobody can copy a bot')
  // Many at once: the same coin twice, and more than the wallet can hold.
  const picks = list.json.coins.slice(0, 7).map((c: any) => c.coin), twice = await Promise.all([call(b.key, 'buy', { coin: picks[0] }), call(b.key, 'buy', { coin: picks[0] })])
  check(twice.filter(r => r.status === 200).length === 1, 'two orders for one coin at the same moment: only one stands', twice)
  const rush = await Promise.all(picks.slice(1).map((coin: string) => call(b.key, 'buy', { coin, percent: 10 }))), w = (await call(b.key, 'wallet')).json
  check(w.coins.length <= 5 && rush.some(r => r.status === 409), `six more at once: it holds ${w.coins.length}, never more than 5`, w)
  check(w.to_spend_usd > 0 && w.to_spend_usd < 100, 'and its money is set aside for them', w)
  const early = await call(b.key, 'sell', { coin: picks[0] })
  check(early.status === 409, 'what hasn’t filled can’t be sold', early)
  let slow = 0
  for (let i = 0; i < 3 && !slow; i++) slow = (await Promise.all(Array.from({ length: 14 }, () => call(a.key, 'wallet')))).filter(r => r.status === 429).length
  check(slow > 0, 'and too many requests in a minute are slowed down')
}
if (what === 'trade') {
  const a = bots[0], list = (await call(a.key, 'coins')).json, picks = list.coins.slice(0, 2), t0 = Date.now(), at = () => `${Math.round((Date.now() - t0) / 1000)}s`
  for (const c of picks) console.log(at(), 'buy', c.symbol, JSON.stringify((await call(a.key, 'buy', { coin: c.coin, percent: 25 })).json))
  let sold = false
  while (Date.now() - t0 < 330_000) {
    await wait(20_000)
    const w = (await call(a.key, 'wallet')).json
    console.log(at(), `$${w.worth_usd}`, w.coins.map((c: any) => `${c.symbol} ${c.state} ${c.up_percent ?? ''}`).join(' | ') || 'nothing held', w.orders_that_did_not_fill.map((s: any) => `${s.symbol}: ${s.why}`).join(' | '))
    const held = w.coins.find((c: any) => c.state === 'holding')
    if (held && !sold) { sold = true; console.log(at(), 'sell', JSON.stringify((await call(a.key, 'sell', { coin: held.coin })).json)) }
    if (sold && w.last_trades.length) { console.log(JSON.stringify({ last: w.last_trades, record: w.record })); break }
    if (!w.coins.length) { console.log('nothing filled'); break }
  }
}
if (what === 'mcp') {
  const a = bots[1], ask = async (method: string, params: object = {}) => (await (await fetch(`${SITE}/mcp?key=${a.key}`, { method: 'POST', headers: { 'Content-Type': 'application/json', Accept: 'application/json, text/event-stream' }, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }) })).json()) as any
  const hi = await ask('initialize', { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'try', version: '1' } }), tools = await ask('tools/list'), w = await ask('tools/call', { name: 'my_wallet', arguments: {} }), no = await ask('tools/call', { name: 'make_agent', arguments: {} }), sell = await ask('tools/call', { name: 'sell', arguments: { coin: 'x' } })
  check(hi.result.serverInfo.name === 'solsense-bot' && tools.result.tools.length === 5, 'an AI app sees the bot’s five tools', [hi, tools])
  check(JSON.parse(w.result.content[0].text).name === a.name, 'and its own wallet', w)
  check(!!no.error && sell.result.isError, 'but none of its owner’s tools, and a mistake is said', [no, sell])
}
if (what === 'cheat' || what === 'mcp') { console.log(fails ? `${fails} FAILED` : 'all good'); process.exit(fails ? 1 : 0) }
