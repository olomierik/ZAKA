// Same-origin candles: today's minutes, or two years of days with ?days=1. Yahoo refuses many browser calls; this function asks with a normal User-Agent.
const PAIRS = new Set(['EURUSD', 'GBPUSD', 'USDJPY', 'XAUUSD'])
const STOCKS = new Set(['NVDA', 'TSLA', 'AAPL', 'SPY', 'MSFT', 'AMZN', 'META', 'QQQ', 'COIN', 'PYPL'])

export default async (req: Request) => {
  const url = new URL(req.url)
  const pair = (url.searchParams.get('pair') ?? 'EURUSD').toUpperCase().replace('/', '')
  if (!PAIRS.has(pair) && !STOCKS.has(pair)) return new Response(JSON.stringify({ error: 'unknown pair' }), { status: 400, headers: { 'content-type': 'application/json' } })
  const yahoo = STOCKS.has(pair) ? pair : pair === 'XAUUSD' ? 'GC=F' : `${pair}=X`
  const days = url.searchParams.get('days') === '1'
  try {
    const res = await fetch(`https://query1.finance.yahoo.com/v8/finance/chart/${yahoo}?${days ? 'interval=1d&range=2y' : 'interval=1m&range=1d'}`, {
      headers: { accept: 'application/json', 'user-agent': 'Mozilla/5.0 SOLSENSE desk' },
      signal: AbortSignal.timeout(8_000),
    })
    const body = await res.text()
    return new Response(body, { status: res.ok ? 200 : 502, headers: { 'content-type': 'application/json', 'cache-control': days ? 'public, max-age=60' : 'public, max-age=15' } })
  } catch {
    return new Response(JSON.stringify({ error: 'fx upstream failed' }), { status: 502, headers: { 'content-type': 'application/json' } })
  }
}

export const config = { path: '/desk/fx' }
