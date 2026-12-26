// Bots from outside: what one may ask for, the limits on its money, and who may trade along. Offline: nothing is sent.
// The whole way through, on the test copy: scripts/try-soldex-bot.ts.
//   bun scripts/test-soldex-bots.ts
import { alone, END_WORDS, hold, LIMITS, OWN, safeSettings, sizeOf, STRATEGIES, type Purse, type Settings } from '../convex/lib/agents'
import { DEFAULTS } from '../convex/lib/agentsSettings'
import { bearer, BOT_INSTRUCTIONS, BOT_TOOLS, PATHS, readBotWish } from '../convex/lib/bots'
import { fingerprint, SECRET } from '../convex/lib/connector'
import { answer } from '../convex/lib/mcp'

let fails = 0
const check = (ok: boolean, msg: string) => { if (!ok) fails++; console.log(ok ? '  ✓' : '  ✗', msg) }
const COIN = 'DezXAZ8z7PnrnRJjz3wXBoRgixCa6xjnB7YaB1pPB263', MIN = 60_000

console.log('what a bot may ask for')
{
  const bad = (t: string, a: Record<string, unknown>) => 'problem' in readBotWish(t, a), w = (t: string, a: Record<string, unknown>) => { const r = readBotWish(t, a); return 'problem' in r ? null : r }
  check(w('buy', { coin: COIN })?.percent === OWN.percent && w('buy', { coin: COIN, percent: 5 })?.percent === 5 && w('sell', { coin: COIN })?.coin === COIN, 'a coin and a share of the wallet are read, with a share when it says none')
  check(['BONK', '', 5, null, '0x' + 'a'.repeat(40), COIN + 'x'.repeat(30)].every(coin => bad('buy', { coin })) && bad('buy', {}) && bad('sell', {}), 'a name, a number, nothing or another chain’s address isn’t a coin')
  check([0, 1, 6, 31, 100, -5, 12.5, NaN, '20', true].every(percent => bad('buy', { coin: COIN, percent })), 'a share outside 2 to 5, in parts, or not a number is refused')
  check(bad('buy', { coin: COIN, sol: 5 }) && bad('my_wallet', { agent: 'x' }) && bad('sell', { coin: COIN, percent: 10 }), 'anything it doesn’t know is said, not ignored')
  check(BOT_TOOLS.every(t => t.description.length > 30 && t.inputSchema.additionalProperties === false) && !BOT_TOOLS.some(t => /withdraw|send|live|delete|agent/.test(t.name)), 'five tools, and none reaches real money or another agent')
  check(new Set(Object.values(PATHS).map(p => p.tool)).size === BOT_TOOLS.length && Object.values(PATHS).every(p => BOT_TOOLS.some(t => t.name === p.tool)), 'every tool has its web address')
  check(Object.values(PATHS).every(p => !p.asks || BOT_TOOLS.find(t => t.name === p.tool)!.annotations.readOnlyHint), 'and what a plain GET can reach only reads')
  check(/PRETEND/.test(BOT_INSTRUCTIONS) && /strangers/.test(BOT_INSTRUCTIONS) && BOT_INSTRUCTIONS.includes(`${OWN.soon / 1000} seconds`), 'an AI is told it’s pretend, that names are strangers’ words, and when orders fill')
}
console.log('its key')
{
  const key = 'a'.repeat(43)
  check(bearer(`Bearer ${key}`) === key && bearer(`bearer ${key}`) === key && SECRET.test(key), 'is read from its header')
  check([null, '', key, `Basic ${key}`, `Bearer ${key}x`, `Bearer ${key.slice(1)}`, `Bearer ${key} ${key}`, `Bearer ${'é'.repeat(43)}`].every(h => bearer(h) === ''), 'and nothing else passes for one')
  check(await fingerprint(key) !== await fingerprint(key.slice(1) + 'b') && !(await fingerprint(key)).includes(key), 'only its fingerprint is ever kept')
}
console.log('the limits on its money')
{
  const now = 1_800_000_000_000, own: Settings = { ...DEFAULTS.own, size: LIMITS.size[1], maxOpen: LIMITS.maxOpen[1] }
  const purse = (more: Partial<Purse> = {}): Purse => ({ cash: 1, worth: 1, peak: 1, dayStart: 1, day: '', open: [], losses: 0, lastLossAt: 0, recent: [], ...more })
  check(hold(purse(), own, COIN, now) === null, 'nothing stands in the way of a first buy')
  check(!!hold(purse({ open: [{ mint: COIN }] }), own, COIN, now) && !!hold(purse({ open: Array.from({ length: 5 }, (_, i) => ({ mint: String(i) })) }), own, COIN, now), 'not the same coin twice, nor a sixth one')
  check(!!hold(purse({ worth: 0.7 }), own, COIN, now) && !!hold(purse({ worth: 0.85, peak: 0.9 }), own, COIN, now), 'not when it’s 30% under its best, or lost 15% today')
  const again = (minutes: number, s = own) => hold(purse({ recent: [{ mint: COIN, at: now - minutes * MIN }] }), s, COIN, now)
  check(!!again(4) && again(6) === null && !!again(6, { ...DEFAULTS.trend }), 'the same coin again after 5 minutes. Our own agents still wait 4 hours')
  const rest = purse({ losses: 6, lastLossAt: now - MIN })
  check(hold(rest, own, COIN, now) === null && !!hold(rest, DEFAULTS.trend, COIN, now), 'it isn’t sent to rest after losses, as ours are')
  check(sizeOf(purse(), { ...own, size: 5 }, 1e9, 100) <= 0.05 && sizeOf(purse(), { ...own, size: 5 }, 10_000, 100) <= 0.05 && sizeOf(purse({ cash: 0.02 }), own, 1e9, 100) < 0.02, 'never more than 5%, what the pool can take, or what it has')
  check(own.size <= LIMITS.size[1] && own.maxOpen <= LIMITS.maxOpen[1] && safeSettings(DEFAULTS.own).strategy === 'own', 'and nothing in its settings goes past the limits')
}
console.log('who may trade along')
check(!!alone('own') && !!alone('random') && STRATEGIES.every(s => alone(s) === null) && !(STRATEGIES as readonly string[]).includes('own'), 'nobody copies or follows an outside bot, and it isn’t a strategy people can pick')
check(/bot/.test(END_WORDS.asked), 'a sale it asked for is called that')
console.log('for AI apps')
{
  const called: string[] = [], server = { info: { name: 'x', title: 'x', version: '1' }, instructions: BOT_INSTRUCTIONS, tools: BOT_TOOLS, call: async (tool: string) => { called.push(tool); return { text: 'ok' } } }
  const send = (name: string) => answer({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: {} } }, () => null, server) as Promise<{ body: any }>
  check(!!(await send('make_agent')).body.error && !!(await send('list_my_agents')).body.error && !called.length, 'a bot’s key doesn’t open its owner’s tools')
  check((await send('my_wallet')).body.result?.isError === false && called.join() === 'my_wallet', 'and its own work')
}
console.log(fails ? `\n${fails} FAILED` : '\nall good')
process.exit(fails ? 1 : 0)
