import { ArrowDown, ArrowUp } from 'lucide-react'
import { memo, useEffect, useRef, useState } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import type { Row } from '../../../convex/lib/market'
import { age, compact, dexName, price, usd } from '../lib/format'
import { useFlash, useNow } from '../lib/hooks'
import type { Frame, Sort, SortKey } from '../lib/screen'
import { useWatchlist } from '../lib/session'
import { Change, Icon, Pressure, StarButton } from './Bits'

const COLUMNS: { key: SortKey; label: string; cls?: string }[] = [
  { key: 'price', label: 'Price' },
  { key: 'age', label: 'Age', cls: 'c-age' },
  { key: 'txns', label: 'Trades', cls: 'c-txns' },
  { key: 'volume', label: 'Volume', cls: 'c-vol' },
  { key: 'm5', label: '5m', cls: 'c-m5' },
  { key: 'h1', label: '1h', cls: 'c-h1' },
  { key: 'h6', label: '6h', cls: 'c-h6' },
  { key: 'h24', label: '24h' },
  { key: 'liquidity', label: 'Liquidity', cls: 'c-liq' },
  { key: 'marketCap', label: 'Market cap', cls: 'c-cap' },
]

type RowProps = { r: Row; rank: number; frame: Frame; now: number; active: boolean; onOpen: (mint: string) => void }
const CoinRow = memo(function CoinRow({ r, rank, frame, now, active, onOpen }: RowProps) {
  const flash = useFlash(r.price)
  return (
    <tr className={active ? 'active' : undefined} data-active={active || undefined} onClick={() => onOpen(r.mint)}>
      <td className="c-rank">{rank}</td>
      <td className="c-star"><StarButton mint={r.mint} name={r.name} /></td>
      <th scope="row" className="c-coin">
        <Link to={`/token/${r.mint}`} onClick={e => e.stopPropagation()}>
          <Icon src={r.icon} symbol={r.symbol} />
          <span className="coin-names">
            <span><b>{r.symbol}</b><i>/{r.quote}</i>{r.boosts > 0 && <em title="Someone paid DexScreener to promote this coin. It doesn’t change its rank here.">Boosted</em>}</span>
            <small>{r.name} <span className="dex">{r.launchpad && r.launchpad !== dexName(r.dex) ? `${r.launchpad} · ` : ''}{dexName(r.dex)}</span></small>
          </span>
        </Link>
      </th>
      <td><span className={'price ' + flash}>{price(r.price)}</span></td>
      <td className="c-age">{age(r.createdAt, now)}</td>
      <td className="c-txns"><span>{compact(r.buys[frame] + r.sells[frame])}</span><Pressure buys={r.buys[frame]} sells={r.sells[frame]} /></td>
      <td className="c-vol">{usd(r.volume[frame])}</td>
      <td className="c-m5"><Change n={r.change.m5} /></td>
      <td className="c-h1"><Change n={r.change.h1} /></td>
      <td className="c-h6"><Change n={r.change.h6} /></td>
      <td><Change n={r.change.h24} /></td>
      <td className="c-liq">{usd(r.liquidity)}</td>
      <td className="c-cap">{usd(r.marketCap)}</td>
    </tr>
  )
})

export function CoinTable({ rows, frame, sort, onSort, label }: { rows: Row[]; frame: Frame; sort: Sort; onSort: (s: Sort) => void; label: string }) {
  const navigate = useNavigate()
  const { toggle } = useWatchlist()
  const now = useNow(10_000)
  const [active, setActive] = useState<string | null>(null)
  const body = useRef<HTMLTableSectionElement>(null)
  const open = useRef((mint: string) => navigate(`/token/${mint}`)).current

  // j/k or the arrows move through the list, Enter opens, s stars.
  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      const el = e.target as HTMLElement
      if (e.ctrlKey || e.metaKey || e.altKey || /^(INPUT|TEXTAREA|SELECT)$/.test(el.tagName)) return
      const i = rows.findIndex(r => r.mint === active)
      const step = e.key === 'j' || e.key === 'ArrowDown' ? 1 : e.key === 'k' || e.key === 'ArrowUp' ? -1 : 0
      if (step && rows.length) {
        e.preventDefault()
        setActive(rows[Math.max(0, Math.min(rows.length - 1, i + step))].mint)
        requestAnimationFrame(() => body.current?.querySelector('[data-active]')?.scrollIntoView({ block: 'nearest' }))
      } else if (i >= 0 && e.key === 'Enter' && !el.closest('a,button')) open(rows[i].mint)
      else if (i >= 0 && e.key === 's') toggle(rows[i].mint)
      else if (e.key === 'Escape') setActive(null)
    }
    window.addEventListener('keydown', key)
    return () => window.removeEventListener('keydown', key)
  }, [rows, active, toggle, open])

  return (
    <div className="table-wrap">
      <table className="coins">
        <caption className="sr">{label}</caption>
        <thead>
          <tr>
            <th className="c-rank" scope="col">#</th>
            <th className="c-star" scope="col"><span className="sr">Watchlist</span></th>
            <th className="c-coin" scope="col">Coin</th>
            {COLUMNS.map(c => {
              const on = sort.key === c.key
              // Age reads best youngest first; everything else largest first.
              const first = c.key === 'age' ? 'asc' : 'desc'
              const next = on ? (sort.dir === 'desc' ? 'asc' : 'desc') : first
              return (
                <th key={c.key} scope="col" className={c.cls} aria-sort={on ? (sort.dir === 'desc' ? 'descending' : 'ascending') : undefined}>
                  <button className={on ? 'on' : undefined} onClick={() => onSort({ key: c.key, dir: next })}>
                    {on && (sort.dir === 'desc' ? <ArrowDown size={12} /> : <ArrowUp size={12} />)}{c.label}
                  </button>
                </th>
              )
            })}
          </tr>
        </thead>
        <tbody ref={body}>
          {rows.map((r, i) => <CoinRow key={r.mint} r={r} rank={i + 1} frame={frame} now={now} active={r.mint === active} onOpen={open} />)}
        </tbody>
      </table>
    </div>
  )
}

export function TableWait({ rows = 14 }: { rows?: number }) {
  return <div className="table-wait" role="status" aria-label="Loading coins">{Array.from({ length: rows }, (_, i) => <span key={i} style={{ animationDelay: `${i * 60}ms` }} />)}</div>
}
