import { useAction } from 'convex/react'
import { SlidersHorizontal } from 'lucide-react'
import { useEffect, useMemo, useState } from 'react'
import { Link, NavLink, useSearchParams } from 'react-router-dom'
import { api } from '../../../convex/_generated/api'
import { CoinTable, TableWait } from '../components/CoinTable'
import { age } from '../lib/format'
import { useBoard, useNow, usePoll, useTitle } from '../lib/hooks'
import { FRAMES, launchpadsOf, NO_FILTERS, screen, VIEWS, viewSort, type Filters, type Frame, type Sort, type View } from '../lib/screen'
import { useWatchlist } from '../lib/session'
import { loadLaunchpads, loadStocks, replayScreen, type ScreenRow } from '../lib/deskFeeds'

export function Freshness({ at }: { at?: number }) {
  const now = useNow(1_000)
  if (!at) return null
  const late = now - at > 180_000
  return <span className={'fresh' + (late ? ' late' : '')}>{late ? 'Delayed, last update' : 'Updated'} {age(at, now)} ago</span>
}

function FramePicker({ frame, onPick }: { frame: Frame; onPick: (f: Frame) => void }) {
  return (
    <div className="seg" role="group" aria-label="Period for trades and volume">
      {FRAMES.map(f => <button key={f.id} aria-pressed={f.id === frame} onClick={() => onPick(f.id)}>{f.label}</button>)}
    </div>
  )
}

const Chains = () => (
  <nav className="chains" aria-label="Chain"><NavLink to="/screener" end>Solana</NavLink><NavLink to="/screener/robinhood">Robinhood Chain</NavLink></nav>
)

const CHOICES: { key: Exclude<keyof Filters, 'launchpad'>; label: string; options: [number, string][] }[] = [
  { key: 'liquidity', label: 'Liquidity', options: [[0, 'Any'], [10_000, '$10K or more'], [50_000, '$50K or more'], [250_000, '$250K or more']] },
  { key: 'volume', label: 'Volume', options: [[0, 'Any'], [10_000, '$10K or more'], [100_000, '$100K or more'], [1_000_000, '$1M or more']] },
  { key: 'maxAgeHours', label: 'Age', options: [[0, 'Any'], [1, 'Under 1 hour'], [24, 'Under 1 day'], [168, 'Under 1 week']] },
]

export function Screener() {
  const [params, setParams] = useSearchParams()
  const view: View = (Object.keys(VIEWS) as View[]).find(v => v === params.get('view')) ?? 'trending'
  const frame: Frame = FRAMES.find(f => f.id === params.get('frame'))?.id ?? 'h24'
  // A column click overrides the view's own order until the view or period changes.
  const [custom, setCustom] = useState<Sort | null>(null)
  const [filters, setFilters] = useState(NO_FILTERS)
  const [showFilters, setShowFilters] = useState(false)
  const sort = custom ?? viewSort(view, frame)
  const board = useBoard()
  const rows = useMemo(() => screen(board?.rows ?? [], sort, frame, filters), [board, sort.key, sort.dir, frame, filters])
  const pads = useMemo(() => launchpadsOf(board?.rows ?? []), [board])
  const used = Object.values(filters).filter(Boolean).length
  useTitle(`${VIEWS[view].label} on Solana | SOLSENSE`)

  const pick = (next: { view?: View; frame?: Frame }) => {
    setCustom(null)
    setParams({ view: next.view ?? view, frame: next.frame ?? frame }, { replace: true })
  }

  return (
    <main className="screener">
      <h1 className="sr">Solana coin screener</h1>
      <Chains />
      <div className="toolbar">
        <div className="tabs" role="group" aria-label="Lists">
          {(Object.keys(VIEWS) as View[]).map(v => <button key={v} aria-pressed={v === view} onClick={() => pick({ view: v })}>{VIEWS[v].label}</button>)}
        </div>
        <FramePicker frame={frame} onPick={f => pick({ frame: f })} />
        <button className="btn small" aria-expanded={showFilters} onClick={() => setShowFilters(s => !s)}><SlidersHorizontal size={14} /> Filters{used ? ` (${used})` : ''}</button>
        <Freshness at={board?.updatedAt} />
      </div>
      {showFilters && (
        <div className="filters">
          <label>Launchpad
            <select value={filters.launchpad} onChange={e => setFilters(f => ({ ...f, launchpad: e.target.value }))}>
              <option value="">Any</option>
              {pads.map(p => <option key={p}>{p}</option>)}
            </select>
          </label>
          {CHOICES.map(c => (
            <label key={c.key}>{c.label}
              <select value={filters[c.key]} onChange={e => setFilters(f => ({ ...f, [c.key]: Number(e.target.value) }))}>
                {c.options.map(([v, text]) => <option key={v} value={v}>{text}</option>)}
              </select>
            </label>
          ))}
          {used > 0 && <button className="link" onClick={() => setFilters(NO_FILTERS)}>Clear filters</button>}
        </div>
      )}
      {!board ? <TableWait /> : rows.length ? (
        <CoinTable rows={rows} frame={frame} sort={sort} onSort={setCustom} label={`${VIEWS[view].label} Solana coins`} />
      ) : (
        <div className="empty"><h2>No coins pass these filters</h2><button className="btn" onClick={() => setFilters(NO_FILTERS)}>Clear filters</button></div>
      )}
    </main>
  )
}

const HOOD_FILTERS = ['All', 'PONS', 'Stock Coins', 'Flap', 'Doppler', 'Flywheel'] as const

export function HoodScreener() {
  useTitle('Robinhood Chain screener | SOLSENSE')
  const [filter, setFilter] = useState<(typeof HOOD_FILTERS)[number]>('All')
  const [rows, setRows] = useState<ScreenRow[]>([])
  const [feed, setFeed] = useState<'live' | 'replay'>('replay')
  const [at, setAt] = useState(0)

  useEffect(() => {
    let gone = false
    const pull = async () => {
      const hist = new Map()
      const launch = await loadLaunchpads(hist)
      const stocks = await loadStocks(hist)
      if (gone) return
      const liveRows = launch.rows.length ? launch.rows : replayScreen()
      const stockRows: ScreenRow[] = (stocks.quotes.length ? stocks.quotes : []).map(q => ({
        mint: q.mint ?? q.symbol, symbol: q.symbol, dex: 'stock', chain: 'robinhood', launchpad: 'Stock Coins',
        price: q.price, liquidity: q.liquidity, volume: q.volume, buys: q.buys, sells: q.sells,
        buys5: q.buys5 ?? 0, sells5: q.sells5 ?? 0, buyers5: q.buyers5 ?? 0,
        change5: q.change5, change60: q.change60, ageMin: q.ageMin, stage: 'pool', explorer: '', feed: q.feed ?? 'live',
      }))
      const replayStocks: ScreenRow[] = ['NVDA', 'TSLA', 'AAPL', 'SPY'].map((symbol, i) => ({
        mint: symbol, symbol, dex: 'stock', chain: 'robinhood', launchpad: 'Stock Coins',
        price: [140, 250, 220, 580][i], liquidity: 4_000_000, volume: 100_000, buys: 20, sells: 18,
        buys5: 4, sells5: 3, buyers5: 4, change5: 0.1, change60: 0.8, ageMin: 9_000, stage: 'pool', explorer: '', feed: 'replay',
      }))
      setRows([...liveRows, ...(stockRows.length ? stockRows : replayStocks)])
      setFeed(launch.status.mode === 'live' || stocks.status.mode === 'live' ? 'live' : 'replay')
      setAt(Date.now())
    }
    pull().catch(() => { if (!gone) { setRows(replayScreen()); setFeed('replay'); setAt(Date.now()) } })
    const id = window.setInterval(() => { void pull() }, 20_000)
    return () => { gone = true; clearInterval(id) }
  }, [])

  const shown = rows.filter(r => {
    if (filter === 'All') return true
    if (filter === 'Stock Coins') return r.launchpad === 'Stock Coins' || ['NVDA', 'TSLA', 'AAPL', 'SPY', 'MSFT', 'AMZN', 'META', 'QQQ'].includes(r.symbol)
    if (filter === 'PONS') return r.launchpad === 'PONS' || /pons/i.test(r.symbol) || /pons/i.test(r.dex)
    return r.launchpad === filter
  })

  return (
    <main className="screener">
      <Chains />
      <h1>Robinhood Chain and stock coins</h1>
      <p className="note">PONS, Flap, Doppler, Flywheel and tokenized stock coins. {!at ? '' : feed === 'live' ? 'Live prices.' : 'Replay prices.'} Inspect opens the coin on the desk chart.</p>
      <div className="toolbar">
        <div className="tabs" role="group" aria-label="Launchpad">
          {HOOD_FILTERS.map(v => <button key={v} type="button" aria-pressed={v === filter} onClick={() => setFilter(v)}>{v}</button>)}
        </div>
        <Freshness at={at || undefined} />
      </div>
      {shown.length ? (
        <div className="mission-table-wrap">
          <table className="sheet">
            <thead><tr><th>Coin</th><th>Price</th><th>24h</th><th>Volume</th><th>Liquidity</th><th>Launchpad</th><th>Status</th><th></th></tr></thead>
            <tbody>
              {shown.map(r => {
                const pair = r.launchpad === 'Stock Coins' ? r.symbol : `${r.symbol}/ETH`
                return (
                  <tr key={`${r.mint}-${r.symbol}`}>
                    <td>{r.symbol}{r.feed === 'replay' ? ' · Replay' : ''}</td>
                    <td>{r.price >= 1 ? r.price.toFixed(2) : r.price.toPrecision(4)}</td>
                    <td className={r.change60 >= 0 ? 'up' : 'down'}>{r.change60 >= 0 ? '+' : ''}{r.change60.toFixed(2)}%</td>
                    <td>${Math.round(r.volume).toLocaleString('en-US')}</td>
                    <td>${Math.round(r.liquidity).toLocaleString('en-US')}</td>
                    <td>{r.launchpad}</td>
                    <td>{r.stage === 'bonding' ? 'Bonding curve' : r.stage === 'graduated' ? 'Graduated' : 'Pool'}</td>
                    <td>
                      {r.explorer ? <a className="link" href={r.explorer} target="_blank" rel="noopener noreferrer">Blockscout</a> : null}
                      {' '}
                      <Link className="link" to={`/desk?pair=${encodeURIComponent(pair)}`}>Inspect on Desk</Link>
                    </td>
                  </tr>
                )
              })}
            </tbody>
          </table>
        </div>
      ) : at ? <p className="note">No coins in this filter yet.</p> : <TableWait />}
    </main>
  )
}

export function Watchlist() {
  useTitle('Watchlist | SOLSENSE')
  const { mints, synced } = useWatchlist()
  const board = useBoard()
  const load = useAction(api.market.tokens)
  const [frame, setFrame] = useState<Frame>('h24')
  const [sort, setSort] = useState<Sort>({ key: 'volume', dir: 'desc' })
  const onBoard = useMemo(() => new Map((board?.rows ?? []).map(r => [r.mint, r])), [board])
  // The board already has most starred coins; only the others are asked for.
  const missing = useMemo(() => (board === undefined ? [] : mints.filter(m => !onBoard.has(m)).sort()), [board, mints, onBoard])
  const extra = usePoll(missing.join(','), async () => {
    const groups: string[][] = []
    for (let i = 0; i < missing.length; i += 30) groups.push(missing.slice(i, i + 30))
    return (await Promise.all(groups.map(g => load({ mints: g })))).flat()
  }, 45_000)
  const rows = useMemo(() => {
    const more = new Map((extra.data ?? []).map(r => [r.mint, r]))
    return screen(mints.flatMap(m => onBoard.get(m) ?? more.get(m) ?? []), sort, frame, NO_FILTERS)
  }, [mints, onBoard, extra.data, sort, frame])

  return (
    <main className="screener">
      <div className="toolbar">
        <h1>Watchlist</h1>
        <FramePicker frame={frame} onPick={setFrame} />
        <span className="fresh">{synced ? 'Saved to your account' : 'Saved in this browser. Sign in to keep it everywhere.'}</span>
      </div>
      {!mints.length ? (
        <div className="empty"><h2>Star a coin to follow it here</h2><p>Use the star beside any coin, or press S on a selected row.</p><Link className="btn primary" to="/screener">Find coins</Link></div>
      ) : rows.length ? (
        <CoinTable rows={rows} frame={frame} sort={sort} onSort={setSort} label="Your watchlist" />
      ) : extra.error ? (
        <div className="empty"><h2>Your coins didn’t load</h2><button className="btn" onClick={extra.retry}>Try again</button></div>
      ) : board === undefined || !extra.data ? <TableWait rows={5} /> : (
        <div className="empty"><h2>None of your coins has a trading pool right now</h2><p>They stay on your list and appear again if trading resumes.</p></div>
      )}
    </main>
  )
}
