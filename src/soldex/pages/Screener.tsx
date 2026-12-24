import { useAction } from 'convex/react'
import { SlidersHorizontal } from 'lucide-react'
import { useMemo, useState } from 'react'
import { Link, useSearchParams } from 'react-router-dom'
import { api } from '../../../convex/_generated/api'
import { CoinTable, TableWait } from '../components/CoinTable'
import { age } from '../lib/format'
import { useBoard, useNow, usePoll, useTitle } from '../lib/hooks'
import { FRAMES, launchpadsOf, NO_FILTERS, screen, VIEWS, viewSort, type Filters, type Frame, type Sort, type View } from '../lib/screen'
import { canSignIn, useWatchlist } from '../lib/session'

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
        <span className="fresh">{synced ? 'Saved to your account' : canSignIn ? 'Saved in this browser. Sign in to keep it everywhere.' : 'Saved in this browser'}</span>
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
