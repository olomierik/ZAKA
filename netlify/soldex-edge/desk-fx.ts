// Same-origin prices for the terminal. Yahoo refuses many browser calls; this asks with a normal User-Agent.
//   ?board=1            the latest price of every pair on the terminal, and its change since the day before
//   ?pair=EURUSD&days=1 two years of days; &frame=5m, 15m or 1h for shorter candles; neither: today's minutes
/** Yahoo's name for each pair, where it isn't the pair with "=X" after it. */
const NAMES: Record<string, string> = { XAUUSD: 'GC=F', XAGUSD: 'SI=F' }
const FOREX = ['EURUSD', 'GBPUSD', 'USDJPY', 'AUDUSD', 'NZDUSD', 'USDCAD', 'USDCHF', 'EURGBP', 'EURJPY', 'GBPJPY', 'AUDJPY', 'CADJPY', 'EURCHF', 'EURAUD', 'USDMXN', 'USDZAR']
const COINS = ['BTC', 'ETH', 'SOL', 'BNB', 'XRP', 'DOGE', 'ADA', 'LTC', 'BCH', 'LINK', 'DOT', 'AAVE']
for (const c of COINS) NAMES[c + 'USD'] = c + '-USD'
const PAIRS = [...FOREX, 'XAUUSD', 'XAGUSD', ...COINS.map(c => c + 'USD')]
const STOCKS = new Set(['NVDA', 'TSLA', 'AAPL', 'SPY', 'MSFT', 'AMZN', 'META', 'QQQ', 'COIN', 'PYPL'])
const nameOf = (pair: string) => (STOCKS.has(pair) ? pair : NAMES[pair] ?? `${pair}=X`)
const FRAMES: Record<string, string> = { '5m': 'interval=5m&range=5d', '15m': 'interval=15m&range=1mo', '1h': 'interval=60m&range=6mo', days: 'interval=1d&range=2y', today: 'interval=1m&range=1d' }

/** Kept by the browser only. Netlify's own cache mustn't keep these: for an edge function it keeps one answer per path and ignores the question, so charts got the price list (27 December 2026). `x-desk` says what the answer is for, and the pages check it. */
const headers = (seconds: number, what: string) => ({ 'content-type': 'application/json', 'cache-control': `private, max-age=${seconds}`, 'x-desk': what })
const no = (status: number, error: string) => new Response(JSON.stringify({ error }), { status, headers: { 'content-type': 'application/json', 'cache-control': 'no-store' } })
const ask = async (path: string) => {
  for (const host of ['query1', 'query2']) {
    const r = await fetch(`https://${host}.finance.yahoo.com${path}`, { headers: { accept: 'application/json', 'user-agent': 'Mozilla/5.0 SOLSENSE desk' }, signal: AbortSignal.timeout(8_000) }).catch(() => null)
    if (r?.ok) return r
  }
  throw new Error('Yahoo didn’t answer')
}

type Spark = { timestamp?: number[]; close?: (number | null)[]; fulldayPrice?: number; fulldayChangePercent?: number }
/** [price, percent since the day before, when it last traded] for each pair that answered. */
async function board(): Promise<Record<string, [number, number, number]>> {
  const parts: string[][] = []
  for (let i = 0; i < PAIRS.length; i += 15) parts.push(PAIRS.slice(i, i + 15))
  const got = await Promise.all(parts.map(async p => (await ask(`/v8/finance/spark?symbols=${p.map(x => encodeURIComponent(nameOf(x))).join(',')}&range=5d&interval=1d`)).json().catch(() => ({})) as Promise<Record<string, Spark>>).map(x => x.catch(() => ({}) as Record<string, Spark>)))
  const all = Object.assign({}, ...got) as Record<string, Spark>
  return Object.fromEntries(PAIRS.flatMap(p => {
    const s = all[nameOf(p)], closes = (s?.close ?? []).filter((x): x is number => typeof x === 'number' && x > 0), price = s?.fulldayPrice && s.fulldayPrice > 0 ? s.fulldayPrice : closes[closes.length - 1], at = s?.timestamp?.[s.timestamp.length - 1]
    if (!price || !at) return []
    const change = typeof s!.fulldayChangePercent === 'number' ? s!.fulldayChangePercent : closes.length > 1 ? (price / closes[closes.length - 2] - 1) * 100 : 0
    return [[p, [price, change, at * 1000]]]
  }))
}

export default async (req: Request) => {
  const q = new URL(req.url).searchParams
  try {
    if (q.get('board') === '1') {
      const prices = await board()
      return Object.keys(prices).length ? new Response(JSON.stringify(prices), { headers: headers(15, 'board') }) : no(502, 'no prices')
    }
    const pair = (q.get('pair') ?? 'EURUSD').toUpperCase().replace('/', '')
    if (!PAIRS.includes(pair) && !STOCKS.has(pair)) return no(400, 'unknown pair')
    const frame = q.get('days') === '1' ? 'days' : q.get('frame') ?? 'today'
    if (!Object.keys(FRAMES).includes(frame)) return no(400, 'unknown frame')
    return new Response(await (await ask(`/v8/finance/chart/${encodeURIComponent(nameOf(pair))}?${FRAMES[frame]}`)).text(), { headers: headers(15, `${pair} ${frame}`) })
  } catch { return no(502, 'fx upstream failed') }
}

export const config = { path: '/desk/fx' }
