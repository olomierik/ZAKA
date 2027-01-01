// The strategy lab, page by page: no peeking ahead or at the hidden 25%, random prices find nothing, a planted edge is
// found, every risk limit blocks what it should, and the night shift keeps its rules. Run: bun scripts/test-lab.ts
import { cut, fetchLong, HOUR, makeSeries, pack, unpack, UNIVERSE, type Bar, type Series } from '../src/core/lab/data'
import { FAMILIES, familyById, signals } from '../src/core/lab/families'
import { allCandidates, evaluate, eventOf, GATE, isCopy, keyOf, parseKey, pick, scoreIdea, untried, type Candidate } from '../src/core/lab/pipeline'
import { dayKey, freshPaper, idOf, manage, noteSpread, open, proposals, settle, usualSpread, wall, WALL, weekKey, type PaperState, type Proposal } from '../src/core/lab/paper'
import { oneAtATime, perf, simulate } from '../src/core/lab/sim'
import { cardOf, dailySummary, decisions, freshCounts, morningBrief, past, review, sundayIdeas } from '../src/core/lab/shift'

let bad = 0
const check = (ok: boolean, what: string) => { console.log(ok ? '  ok ' : 'FAIL ', what); if (!ok) bad++ }
const T0 = Date.UTC(2026, 4, 1)

function rng(seed: number) { let s = seed >>> 0 || 1; return () => (s = (s * 1664525 + 1013904223) >>> 0) / 2 ** 32 }
/** Random-walk hours with random funding. `edge` plants a drift against crowded funding, as the fade family expects. */
function market(coin: string, seed: number, n = 18_000, edge = 0): Series {
  const r = rng(seed), bars: Bar[] = [], funding: { t: number; rate: number }[] = []
  let c = 100 + seed, f = 0.0000125
  const hist: number[] = []
  for (let i = 0; i < n; i++) {
    f = f * 0.85 + (r() - 0.5) * 0.00006 + 0.0000125 * 0.15
    hist.push(f); if (hist.length > 24) hist.shift()
    const crowd = (hist.reduce((a, x) => a + x, 0) / hist.length) * 24 * 365 * 100 // yearly %, the last day's average
    const drift = edge * (crowd > 30 ? -1 : crowd < -30 ? 1 : 0)
    const o = c, move = (r() - 0.5) * 0.012 + drift
    c = o * (1 + move)
    bars.push({ t: T0 + i * HOUR, o, h: Math.max(o, c) * (1 + r() * 0.003), l: Math.min(o, c) * (1 - r() * 0.003), c, v: 100 + r() * 100 })
    funding.push({ t: T0 + (i + 1) * HOUR, rate: f })
  }
  return makeSeries(coin, bars, funding)
}

const noise = UNIVERSE.map((c, k) => market(c, 11 + k))

// 1. No rule looks ahead: deciding with the future cut off gives the same answer.
for (const f of FAMILIES) {
  const p = f.params.map(x => x.values[0]), s = noise[0], sig = signals(f, s, p)
  const fired = [...sig.keys()].filter(i => sig[i]).slice(0, 40)
  check(fired.every(i => f.signal(cut(s, i + 1), i, p) === sig[i]), `${f.id}: same decision with the future hidden (${fired.length} signals checked)`)
}

// 2. Backtest mechanics: enters at the next open, one trade at a time, costs cost money.
{
  const s = noise[0], sig = new Int8Array(s.bars.length); sig[300] = 1; sig[301] = 1
  const t = simulate(s, sig, { stopAtr: 100, targetAtr: 100, hold: 5 }, { from: 0, to: s.bars.length })
  check(t.length === 1 && t[0].entry === s.bars[301].o && t[0].exit === s.bars[305].c, 'enters at the next open, exits after the hold, one trade at a time')
  check(t[0].net < t[0].gross, 'fees and slippage come off every trade')
  const d = simulate(s, sig, { stopAtr: 100, targetAtr: 100, hold: 5 }, { from: 0, to: s.bars.length, delay: 1 })
  check(d[0].entry === s.bars[302].o, 'a one-candle delay enters one bar later')
}

// 3. Pages 04 and 05: the hidden 25% isn't read before the final run, and a real planted edge gets through.
{
  const c: Candidate = { family: 'funding-fade', params: [24, 30, 24], scope: 'majors' }
  const planted = ['BTC', 'ETH', 'SOL'].map((coin, k) => market(coin, 50 + k, 18_000, 0.0012))
  const v1 = evaluate(c, planted), from = 13_500
  const wild = planted.map(s => { const bars = s.bars.map((b, i) => (i >= from ? { ...b, o: b.o * 1.5, h: b.h * 1.6, l: b.l * 1.4, c: b.c * 1.5 } : b)); return makeSeries(s.coin, bars, s.bars.map((b, i) => ({ t: b.t + HOUR, rate: s.funding[i] }))) })
  const v2 = evaluate(c, wild), seen = (v: typeof v1) => JSON.stringify([v.lead, v.red, v.napkin, v.lab, v.inSample])
  check(seen(v1) === seen(v2) && !!v1.inSample, 'scores, napkin, twins and the first-75% backtest never see the hidden 25%')
  check(v1.passed && v1.final!.n >= GATE.holdTrades && v1.inSample!.n + v1.final!.n >= GATE.totalTrades, `a real planted edge is found (${v1.stage}: ${v1.why})`)
  check(v1.final!.delayed > 0 && v1.final!.withoutBest3 > 0, 'the late entry and the run without its 3 best trades are made in the final run')
  const strict = evaluate(c, planted, 1000)
  check(strict.final!.luckNeeds > v1.final!.luckNeeds, 'each earlier look at the hidden data raises the bar for luck')
  const young = [planted[0], planted[1], { ...makeSeries('SOL', planted[2].bars.slice(-4000), []), coin: 'SOL' }]
  const yv = evaluate(c, young)
  check(!!yv.lead && yv.lead.events > 0, 'a market listed after the cut is left out, and the others are judged as before')
}

// 4. Random prices: nothing passes, however many ideas are tried.
{
  const cands = allCandidates()
  check(cands.length > 400 && new Set(cands.map(keyOf)).size === cands.length, `${cands.length} distinct settings`)
  check(cands.every(c => c.params.length <= 3), 'every strategy has at most 3 settings')
  const tried = cands.filter((_, k) => k % 3 === 0).map(c => evaluate(c, noise))
  check(tried.every(v => !v.passed), `random prices: 0 of ${tried.length} tried pass (${tried.filter(v => v.passed).map(w => w.key).join(' ') || 'none'})`)
  check(tried.filter(v => v.stage === 'score').every(v => Math.min(v.lead!.total, v.red!.total) < 9) && tried.filter(v => v.stage !== 'score').every(v => v.lead!.total >= 9 && v.red!.total >= 9), 'page 02: the lower of the two scores decides, and it needs 9')
  check(tried.filter(v => ['lab', 'backtest', 'final'].includes(v.stage)).every(v => v.napkin!.right >= 12 && v.napkin!.median > 0 && v.napkin!.median > v.napkin!.ordinary), 'page 02: nothing gets past the napkin test under 12 of 20')
  const s = scoreIdea(tried[0].candidate, noise)!
  check(s.lead.total === tried[0].lead!.total && (s.fail === null) === (tried[0].stage !== 'score'), 'the scanner scores an idea as its test does')
}

// 5. Pages 01 and 03: copies, the order ideas come in, cards and events.
{
  const c = (k: string) => parseKey(k)!
  check(isCopy(c('breakout|24,12,1|all'), c('breakout|24,12,1|alts')), 'the same settings on other coins are a copy')
  const f = familyById('funding-fade')!.params.map(p => p.values)
  check(isCopy(c(`funding-fade|${f[0][0]},${f[1][0]},${f[2][0]}|all`), c(`funding-fade|${f[0][1]},${f[1][0]},${f[2][0]}|alts`)), 'one setting moved one step is a copy')
  check(!isCopy(c(`funding-fade|${f[0][0]},${f[1][0]},${f[2][0]}|all`), c(`funding-fade|${f[0][1]},${f[1][1]},${f[2][0]}|all`)), 'two steps away is a new idea')
  const known: Candidate[] = []
  for (let n = 1; ; n++) { const x = pick(untried(known), known, n); if (!x) break; known.push(x) }
  check(known.length > 50 && known.every((a, i) => known.slice(0, i).every(b => !isCopy(a, b))), `${known.length} ideas in the lab that aren’t copies of each other`)
  check(parseKey('nonsense|1|all') === null && parseKey('breakout|24,12,1|moon') === null, 'unknown ideas are refused')
  const now = noise[0].bars[noise[0].bars.length - 1].t + HOUR + 5 * 60_000, evs = allCandidates().flatMap(x => { const e = eventOf(x, noise, now); return e ? [{ x, e }] : [] })
  check(evs.length > 0 && evs.every(({ e }) => (e.ahead ? e.at > now && e.at <= now + 24 * HOUR : e.at <= now && e.at > now - 2 * HOUR - 6 * 60_000)), 'the scanner only takes what is due in 24 hours or fired in the last 2')
  const card = cardOf(evs[0].x, evs[0].e, 'test')
  check(FAMILIES.every(x => x.cause.length > 20 && x.wrong.length > 20) && Object.values(card).every(Boolean), 'every idea has a full card')
}

// 6. Page 06: a test for every case the wall blocks.
{
  const now = Date.UTC(2026, 6, 15, 12, 1), K = { fade: 'funding-fade|24,30,24|all', break: 'breakout|24,12,1|all', drift: 'hour-drift|0,1,1|all', streak: keyOf(allCandidates().find(c => c.family === 'streak' && c.scope === 'all')!), round: keyOf(allCandidates().find(c => c.family === 'round-level' && c.scope === 'all')!) }
  const prop = (coin: string, key: string = K.fade): Proposal => ({ key, family: key.split('|')[0], coin, side: 1, atr: 1, barClose: now - 60_000 })
  const fresh = (): PaperState => { const s = freshPaper(now); for (const c of UNIVERSE) for (let k = 0; k < 10; k++) noteSpread(s, c, 0.0002, now - k * 4 * HOUR); return s }
  const mids = Object.fromEntries(UNIVERSE.map(c => [c, 100]))
  const ask = (s: PaperState, p: Proposal, o: { price?: number; at?: number; spread?: number | null } = {}) => wall(s, p, o.price ?? 100, o.at ?? now, o.spread === undefined ? 0.0002 : o.spread, now, mids)
  const blocked = (a: ReturnType<typeof wall>, re: RegExp, what: string) => check(!a.ok && re.test(a.why), `${what} (${a.ok ? 'taken!' : a.why})`)

  const s = fresh(), a = ask(s, prop('BTC'))
  check(a.ok && Math.abs(a.riskUsd - 50) < 0.01, `risks 0.5% of the account, costs included (${a.ok ? a.riskUsd.toFixed(2) : a.why})`)
  check(a.ok && a.notional <= s.equity, 'no leverage')
  open(s, prop('BTC'), 100, now, a)
  blocked(ask(s, prop('BTC')), /duplicate/, 'the same signal twice')
  blocked(ask(s, { ...prop('BTC', K.break) }), /already in BTC/, 'a second trade on the same coin')
  blocked(ask(s, prop('ETH')), /this behavior/, 'two strategies trading the same behavior')
  blocked(ask(s, prop('ETH', 'funding-fade|72,60,48|alts')), /this behavior/, 'the same behavior under other settings')
  open(s, prop('ETH', K.break), 100, now, ask(s, prop('ETH', K.break)))
  open(s, prop('SOL', K.drift), 100, now, ask(s, prop('SOL', K.drift)))
  check(s.open.length === 3, 'three behaviors fit')
  blocked(ask(s, prop('XRP', K.streak)), /1\.5%/, 'a fourth full-size trade, past 1.5% in all')
  const four = fresh(); for (const [i, coin] of ['BTC', 'ETH', 'SOL', 'XRP'].entries()) four.open.push({ ...s.open[0], id: `x${i}`, coin, family: `f${i}`, riskUsd: 1, notional: 10 })
  blocked(ask(four, prop('DOGE')), /4 trades/, 'a fifth trade')
  const full = fresh(); full.open.push({ ...s.open[0], id: 'big', coin: 'ETH', family: 'other', riskUsd: 1, notional: 9_900 })
  blocked(ask(full, prop('BTC')), /leverage/, 'more in the market than the account holds')
  blocked(ask(fresh(), prop('BTC'), { at: now - 61_000 }), /60 seconds/, 'a price over 60 seconds old')
  blocked(ask(fresh(), { ...prop('BTC'), barClose: now - 11 * 60_000 }), /expired/, 'a late signal')
  check(ask(fresh(), prop('BTC'), { spread: 0.0006 }).ok, 'a spread of 3 times its usual still passes')
  blocked(ask(fresh(), prop('BTC'), { spread: 0.00061 }), /3 times/, 'a spread over 3 times its usual')
  blocked(ask(fresh(), prop('BTC'), { spread: null }), /spread/, 'an unknown spread')
  blocked(ask(freshPaper(now), prop('BTC')), /spread/, 'no spread history yet')
  const day = fresh(); day.equity = 9_899
  blocked(ask(day, prop('BTC')), /today/, 'down 1% today')
  const week = fresh(); week.equity = week.dayStart = 9_749; week.peak = 9_749
  blocked(ask(week, prop('BTC')), /this week/, 'down 2.5% this week')
  const dd = fresh(); dd.peak = 10_000; dd.equity = 9_500
  check(settle(dd, mids, now) !== null && settle(dd, mids, now) === null, '5% under the peak raises the STOP flag, once')
  blocked(ask(dd, prop('BTC')), /STOP/, 'anything new while the STOP flag is up')
  const roll = fresh(); roll.equity = 9_880; settle(roll, mids, now + 24 * HOUR)
  check(roll.day === dayKey(now + 24 * HOUR) && roll.dayStart === 9_880 && roll.weekStart === 10_000 && ask(roll, prop('BTC')).ok, 'the day’s lock ends at midnight UTC; the week keeps counting')
  check(weekKey(Date.UTC(2026, 6, 19, 23)) === '2026-07-13' && weekKey(Date.UTC(2026, 6, 20)) === '2026-07-20', 'weeks start on Monday')
  const old = fresh(); noteSpread(old, 'BTC', 0.0002, now + 8 * 24 * HOUR)
  check(old.spreads.BTC.length === 1 && usualSpread(old, 'BTC', now + 8 * 24 * HOUR) === null, 'spread readings are forgotten after 7 days')

  // Page 07: restart, imaginary trades, and exits that work under the STOP flag.
  const sk = ask(s, prop('DOGE', K.round)), saved = () => JSON.stringify(s)
  open(s, prop('DOGE', K.round), 100, now, sk)
  check(!sk.ok && s.shadows.length === 1 && s.open.length === 3, 'a skipped signal becomes an imaginary trade, outside the account')
  const again = JSON.parse(saved()) as PaperState
  check(open(again, prop('BTC'), 100, now, { ok: true, notional: 1, riskUsd: 1 }) === null && again.open.length === 3 && again.open[0].id === idOf(prop('BTC')), 'after a restart the same signal can’t open twice')
  s.stop = { at: now, why: 'test' }
  const eq0 = s.equity, crash = { BTC: [{ t: now + 60_000, o: 100, h: 100, l: 80, c: 82, v: 1 }], DOGE: [{ t: now + 60_000, o: 100, h: 100, l: 80, c: 82, v: 1 }] }
  const closed = manage(s, crash, { ...mids, BTC: 82, DOGE: 82 }, now + 10 * 60_000), real = closed.find(c => c.taken)!
  check(closed.length === 2 && closed.every(c => c.why === 'stop'), 'stops work while the STOP flag is up, for real and imaginary trades')
  check(Math.abs(s.equity - (eq0 + real.pnl + real.notional * 0.00045)) < 1e-6 && Math.abs(real.pnl + 50) < 1.5, `a stopped trade loses its 0.5% (${real.pnl.toFixed(2)})`)
}

// 7. Proposals only on the newest finished hour, and only for the strategy's markets.
{
  const key = 'hour-drift|0,1,1|majors', s = noise.map(x => cut(x, 4001))
  const lastClose = s[0].bars[4000].t + HOUR
  const props = proposals([key], s, lastClose - 1)
  const h = new Date(lastClose).getUTCHours()
  check(props.every(p => ['BTC', 'ETH', 'SOL'].includes(p.coin)), 'only the strategy’s markets')
  check(h === 0 ? props.length === 3 : props.length === 0, 'fires only at its hour')
  check(proposals([key], s, lastClose + 1).length === 0, 'an hour already dealt with isn’t dealt with again')
}

// 8. Pages 07 and 08: the review and the night shift.
{
  const mk = (n: number, good: number, win: number, loss: number, taken = true) => Array.from({ length: n }, (_, i) => ({ key: 'a', taken, pnl: i < good ? win : -loss, pct: i < good ? 1 : -1, at: i + 1 }))
  check(review('a', mk(19, 0, 1, 1), 0) === null, 'review: waits for 20 closed trades')
  check(review('a', mk(20, 9, 1, 1), 0)!.pause, 'review: 9 of 20 right and losing money is paused')
  check(!review('a', mk(20, 9, 5, 1), 0)!.pause, 'review: 9 of 20 right but making money keeps trading')
  check(!review('a', mk(20, 10, 1, 5), 0)!.pause, 'review: half right keeps trading, even at a loss')
  check(review('a', mk(40, 0, 1, 1, false), 0) === null, 'review: imaginary trades never pause a strategy')
  check(review('a', mk(39, 0, 1, 1), 20) === null && review('a', mk(40, 0, 1, 1), 20)!.upTo === 40, 'review: each 20 trades are judged once')

  const row = (c: Candidate, k: number) => ({ key: keyOf(c), status: 'graveyard', stage: k % 2 ? 'lab' : 'score', why: 'It failed.', at: T0 })
  const tried: Candidate[] = []
  for (let n = 1; n <= 30; n++) tried.push(pick(untried(tried), tried, n)!)
  const ideas = sundayIdeas(tried.map(row), 7)
  check(ideas.length === 3 && new Set(ideas.map(i => i.candidate.family)).size === 3, 'Sunday: exactly three ideas, of three behaviors')
  check(ideas.every(i => tried.every(t => !isCopy(i.candidate, t))), 'Sunday: none is a copy of a buried idea')
  check(ideas.every(i => /graveyard; the closest was .*It failed\./.test(i.why)), 'Sunday: each cites the records behind it')
  const waiting = tried.map(row).map(r => (r.key.startsWith(ideas[0].candidate.family) ? { ...r, status: 'inbox' } : r))
  check(sundayIdeas(waiting, 7).every(i => i.candidate.family !== ideas[0].candidate.family), 'Sunday: one pending idea a behavior')
  check(sundayIdeas(allCandidates().map(row), 7).length === 0, 'Sunday: nothing proposed once everything was tried')

  const win = { key: 'breakout|24,12,1|all', status: 'winner', why: 'w', at: T0 }
  const d = decisions({ stop: 'down 5%', winners: [win, win, win], paused: [win] })
  check(d.length === 3 && d[0].do === 'clearStop', 'brief: at most 3 decisions, the STOP flag first')
  const counts = { ...freshCounts(), tested: 10, score: 4, napkin: 3, lab: 2, backtest: 1 }
  check(past(counts, 'score') === 6 && past(counts, 'lab') === 1 && past(counts, 'final') === 0, 'counts: how many got past each step')
  const brief = morningBrief({ equity: 9_900, peak: 10_000, open: 0, counts, live: [], waiting: 0, left: 5, decisions: [] })
  check(brief.includes('nothing trades') && brief.includes('1.0% under its peak') && brief.includes('Nothing needs your decision'), 'brief says plainly when nothing trades')
  check(dailySummary({ equity: 10_000, before: 10_000, trades: [], buried: [], winners: [], stop: 'down 5%', live: 0 }).includes('STOP flag is up'), 'summary mentions the STOP flag')
}

// 9. The history files: packed and read back the same, and a file too old to join is refused.
{
  const s = noise[0], n = 1000, buf = pack(s.bars.slice(0, n), s.funding.slice(0, n)).buffer as ArrayBuffer, back = unpack(buf, T0, n)
  check(back.bars.every((b, i) => b.t === s.bars[i].t && Math.abs(b.c / s.bars[i].c - 1) < 1e-6), 'history files read back the same prices')
  const idx = { built: '', source: '', coins: { BTC: { start: T0, hours: n } } }, hl = (from: number) => async (b: unknown) => ((b as { type: string }).type === 'candleSnapshot' ? s.bars.slice(from, from + 50).map(x => ({ ...x })) : [])
  const joined = await fetchLong(hl(n), async () => new Response(buf), idx, 'BTC', T0 + (n + 50) * HOUR)
  check(joined.bars.length === n + 50 && joined.bars.every((b, i) => b.t === T0 + i * HOUR), 'the server adds the hours since, without a gap')
  check(await fetchLong(hl(n + 10), async () => new Response(buf), idx, 'BTC', T0 + (n + 70) * HOUR).then(() => false, () => true), 'a file too old to join up is refused')
  const sim = simulate(s, signals(FAMILIES[0], s, FAMILIES[0].params.map(p => p.values[0])), { stopAtr: 2, targetAtr: 3, hold: 8 }, { from: 0, to: n }), one = oneAtATime([...sim, ...sim])
  check(one.every((t, i) => i === 0 || t.at >= one[i - 1].exitAt), 'the backtest holds one trade of a behavior at a time, as the wall does')
}

const p = perf([])
check(p.n === 0 && p.total === 0, 'an empty book is flat')
console.log(bad ? `\n${bad} failed` : '\nall passed')
process.exit(bad ? 1 : 0)
