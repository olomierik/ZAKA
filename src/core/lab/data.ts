// The strategy lab's prices: Hyperliquid's hourly candles and hourly funding, for a few perpetual markets. Public data,
// no key. Pure parsing here plus one fetch helper that takes its own `post`, so tests and the server share it.

export type Bar = { t: number; o: number; h: number; l: number; c: number; v: number }

/** One market's hourly history, lined up: funding[i] is the rate paid for bar i's hour (NaN when Hyperliquid has none). */
export type Series = {
  coin: string
  bars: Bar[]
  funding: number[]
  /** 14-hour average true range, in price. NaN for the first 14 bars. */
  atr: number[]
  /** 20-hour average volume (the bars before, not the bar itself). */
  volAvg: number[]
}

export const HOUR = 3_600_000
export const HL_INFO = 'https://api.hyperliquid.xyz/info'
/** Hyperliquid serves the newest 5,000 candles of each interval: about 208 days of hours. */
export const MAX_BARS = 5000

/** The markets the lab looks at. Majors are deep; the rest cost more to trade and move harder. */
export const UNIVERSE = ['BTC', 'ETH', 'SOL', 'XRP', 'DOGE', 'HYPE', 'BNB', 'AVAX'] as const
export type Coin = (typeof UNIVERSE)[number]
export const MAJORS: readonly string[] = ['BTC', 'ETH', 'SOL']
export const SCOPES = { all: [...UNIVERSE] as string[], majors: [...MAJORS], alts: UNIVERSE.filter(c => !MAJORS.includes(c)) as string[] } as const
export type Scope = keyof typeof SCOPES

const num = (x: unknown) => (typeof x === 'number' ? x : typeof x === 'string' ? Number(x) : NaN)

/** Hyperliquid's candleSnapshot answer: [{ t, T, s, i, o, c, h, l, v, n }] with prices as strings. */
export function hlCandles(raw: unknown): Bar[] {
  if (!Array.isArray(raw)) return []
  const out: Bar[] = []
  for (const r of raw as Record<string, unknown>[]) {
    const b = { t: num(r?.t), o: num(r?.o), h: num(r?.h), l: num(r?.l), c: num(r?.c), v: num(r?.v) }
    if ([b.t, b.o, b.h, b.l, b.c].every(Number.isFinite) && b.o > 0 && b.c > 0 && b.h >= b.l) out.push({ ...b, v: Number.isFinite(b.v) ? b.v : 0 })
  }
  return out.sort((a, b) => a.t - b.t).filter((b, i, l) => i === 0 || b.t !== l[i - 1].t)
}

/** Hyperliquid's fundingHistory answer: [{ coin, fundingRate, premium, time }]. */
export function hlFunding(raw: unknown): { t: number; rate: number }[] {
  if (!Array.isArray(raw)) return []
  return (raw as Record<string, unknown>[])
    .map(r => ({ t: num(r?.time), rate: num(r?.fundingRate) }))
    .filter(x => Number.isFinite(x.t) && Number.isFinite(x.rate) && Math.abs(x.rate) < 0.05)
    .sort((a, b) => a.t - b.t)
}

export function makeSeries(coin: string, bars: Bar[], funding: { t: number; rate: number }[]): Series {
  const byHour = new Map<number, number>()
  for (const f of funding) byHour.set(Math.floor(f.t / HOUR) * HOUR, f.rate)
  const atr: number[] = [], volAvg: number[] = [], tr: number[] = []
  let vSum = 0
  for (let i = 0; i < bars.length; i++) {
    const b = bars[i], pc = i ? bars[i - 1].c : b.o
    tr.push(Math.max(b.h - b.l, Math.abs(b.h - pc), Math.abs(b.l - pc)))
    atr.push(i >= 14 ? tr.slice(i - 13, i + 1).reduce((a, x) => a + x, 0) / 14 : NaN)
    volAvg.push(i >= 20 ? vSum / 20 : NaN)
    vSum += b.v
    if (i >= 20) vSum -= bars[i - 20].v
  }
  // Funding for an hour is settled at its end, so bar i (the hour starting at t) is paid at t + 1h.
  return { coin, bars, funding: bars.map(b => byHour.get(b.t + HOUR) ?? byHour.get(b.t) ?? NaN), atr, volAvg }
}

/** The first `n` bars of a series, as if it were read then. Used to check no rule looks ahead. */
export function cut(s: Series, n: number): Series {
  return { coin: s.coin, bars: s.bars.slice(0, n), funding: s.funding.slice(0, n), atr: s.atr.slice(0, n), volAvg: s.volAvg.slice(0, n) }
}

export type Post = (body: unknown) => Promise<unknown>
export const hlPost = (fetchFn: typeof fetch = fetch, backoffMs = 4_000): Post => async body => {
  // Hyperliquid answers 429 when a burst weighs too much; wait and ask again, a few times, doubling the wait.
  for (let attempt = 0; ; attempt++) {
    const r = await fetchFn(HL_INFO, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body), signal: AbortSignal.timeout(15_000) })
    if (r.ok) return r.json()
    if ((r.status !== 429 && r.status < 500) || attempt >= 4) throw new Error(`Hyperliquid answered ${r.status}`)
    await new Promise(res => setTimeout(res, backoffMs * 2 ** attempt))
  }
}

// ── Two and a half years of hours ────────────────────────────────────
// Page 05 wants 2+ years. Hyperliquid serves 208 days, so scripts/build-lab-history.ts makes one small file a market:
// Binance's public archive for the older hours, Hyperliquid for the newest. The site serves them from /history/, and the
// server adds the hours since.

/** What one /history/<coin>.bin holds: hourly rows from `start`, no gaps, six float32 columns (o h l c v funding). */
export type HistoryIndex = { built: string; source: string; coins: Record<string, { start: number; hours: number }> }

export function pack(bars: Bar[], funding: number[]): Float32Array {
  const n = bars.length, out = new Float32Array(n * 6)
  for (let i = 0; i < n; i++) { const b = bars[i]; out[i] = b.o; out[n + i] = b.h; out[2 * n + i] = b.l; out[3 * n + i] = b.c; out[4 * n + i] = b.v; out[5 * n + i] = funding[i] }
  return out
}
export function unpack(buf: ArrayBuffer, start: number, hours: number): { bars: Bar[]; funding: { t: number; rate: number }[] } {
  const a = new Float32Array(buf), n = hours
  if (a.length !== n * 6) throw new Error(`history file has ${a.length} numbers, not ${n * 6}`)
  const bars: Bar[] = [], funding: { t: number; rate: number }[] = []
  for (let i = 0; i < n; i++) {
    const t = start + i * HOUR
    bars.push({ t, o: a[i], h: a[n + i], l: a[2 * n + i], c: a[3 * n + i], v: a[4 * n + i] })
    if (Number.isFinite(a[5 * n + i])) funding.push({ t: t + HOUR, rate: a[5 * n + i] })
  }
  return { bars, funding }
}

/** The long history of one market: the site's file, then Hyperliquid's hours since the file ends. */
export async function fetchLong(post: Post, get: (path: string) => Promise<Response>, idx: HistoryIndex, coin: string, now = Date.now(), pauseMs = 0): Promise<Series> {
  const at = idx.coins[coin]
  if (!at) throw new Error(`no history file for ${coin}`)
  const r = await get(`/history/${coin}.bin`)
  if (!r.ok) throw new Error(`history file ${coin}: ${r.status}`)
  const old = unpack(await r.arrayBuffer(), at.start, at.hours), end = at.start + at.hours * HOUR
  const tail = await fetchRaw(post, coin, end, now, pauseMs)
  if (tail.bars.length && tail.bars[0].t > end) throw new Error(`the history file of ${coin} is too old: rebuild it with scripts/build-lab-history.ts`)
  return makeSeries(coin, [...old.bars, ...tail.bars.filter(b => b.t >= end)], [...old.funding, ...tail.funding])
}

const wait = (ms: number) => new Promise(r => setTimeout(r, ms))

/** One market's finished candles and its funding between two times. Funding comes 500 entries a call, so it's read in pages. */
export async function fetchRaw(post: Post, coin: string, from: number, now: number, pauseMs = 0): Promise<{ bars: Bar[]; funding: { t: number; rate: number }[] }> {
  const bars = hlCandles(await post({ type: 'candleSnapshot', req: { coin, interval: '1h', startTime: from, endTime: now } }))
  const funding: { t: number; rate: number }[] = []
  let start = from
  for (let page = 0; page < 20 && start < now; page++) {
    if (pauseMs) await wait(pauseMs)
    const got = hlFunding(await post({ type: 'fundingHistory', coin, startTime: start, endTime: now }))
    if (!got.length) break
    funding.push(...got)
    const last = got[got.length - 1].t
    if (last <= start || got.length < 450) break
    start = last + 1
  }
  // Drop the candle still forming: every rule works on finished hours only.
  return { bars: bars.filter(b => b.t + HOUR <= now), funding }
}
export async function fetchSeries(post: Post, coin: string, hours: number, now = Date.now(), pauseMs = 0): Promise<Series> {
  const r = await fetchRaw(post, coin, now - hours * HOUR, now, pauseMs)
  return makeSeries(coin, r.bars, r.funding)
}

/** Live mids for every coin, from allMids. */
export function hlMids(raw: unknown): Record<string, number> {
  const out: Record<string, number> = {}
  if (raw && typeof raw === 'object') for (const [k, v] of Object.entries(raw as Record<string, unknown>)) { const n = num(v); if (n > 0) out[k] = n }
  return out
}

/** Best bid and ask from l2Book, for the spread check. */
export function hlSpread(raw: unknown): { bid: number; ask: number } | null {
  const lv = (raw as { levels?: { px: string }[][] })?.levels
  const bid = num(lv?.[0]?.[0]?.px), ask = num(lv?.[1]?.[0]?.px)
  return bid > 0 && ask >= bid ? { bid, ask } : null
}

/** Hyperliquid's base taker fee, and a slippage guess per market (one side). The lab triples slippage in tests. */
export const FEE = 0.00045
export const slipOf = (coin: string) => (coin === 'BTC' || coin === 'ETH' ? 0.0001 : MAJORS.includes(coin) ? 0.0002 : 0.0004)
