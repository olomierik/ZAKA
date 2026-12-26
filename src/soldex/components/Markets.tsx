// The home page's board: every market on SOLSENSE, with its latest real prices. A price that isn't real is never shown.
import { useEffect, useRef, useState } from 'react'
import { Link } from 'react-router-dom'
import type { Bar, Quote } from '../../core/types'
import { isClosed, loadForex, loadLaunchpads, loadMajors, loadStocks } from '../lib/deskFeeds'
import { price } from '../lib/format'
import type { Row } from '../../../convex/lib/market'
import { Change } from './Bits'

type Cell = { name: string; price: string; to: string; change?: number; bars?: number[]; closed?: boolean }
type Kind = 'major' | 'forex' | 'stock' | 'launchpad'

const LOAD = { major: loadMajors, forex: loadForex, stock: loadStocks, launchpad: loadLaunchpads }
const EVERY = 30_000

function useDesk() {
  const hist = useRef(new Map<string, Bar[]>())
  const [got, setGot] = useState<Partial<Record<Kind, Cell[]>>>({})
  useEffect(() => {
    let gone = false
    const cell = (kind: Kind) => (q: Quote): Cell => ({
      closed: isClosed(q), name: q.symbol === 'XAU/USD' ? 'Gold' : kind === 'forex' ? q.symbol : q.symbol.replace(/\/(USD|ETH)$/, ''), price: kind === 'forex' && q.price < 20 ? q.price.toFixed(4) : kind === 'forex' && q.price < 1000 ? q.price.toFixed(2) : price(q.price), to: `/desk?pair=${encodeURIComponent(q.symbol)}`,
      ...(kind === 'launchpad' ? { change: q.change60 } : q.bars.length >= 20 ? { bars: q.bars.slice(-60).map(b => b.c) } : {}),
    })
    const pull = () => (Object.keys(LOAD) as Kind[]).forEach(kind => {
      if (document.hidden) return
      LOAD[kind](hist.current).then(r => {
        if (gone) return
        const cells = r.quotes.filter(q => q.feed === 'live' && q.market === kind && q.symbol !== 'USD/JPY').slice(0, 3).map(cell(kind))
        setGot(g => (cells.length || !g[kind] ? { ...g, [kind]: cells } : g))
      }).catch(() => { if (!gone) setGot(g => (g[kind] ? g : { ...g, [kind]: [] })) })
    })
    pull()
    const timer = setInterval(pull, EVERY)
    return () => { gone = true; clearInterval(timer) }
  }, [])
  return got
}

function Spark({ values }: { values: number[] }) {
  const min = Math.min(...values), span = Math.max(...values) - min || 1
  const d = values.map((v, i) => `${i ? 'L' : 'M'}${((i / (values.length - 1)) * 60).toFixed(1)},${(17 - ((v - min) / span) * 16).toFixed(1)}`).join('')
  return <svg className={values[values.length - 1] >= values[0] ? 'up' : 'down'} viewBox="0 0 60 18" aria-hidden><path d={d} fill="none" stroke="currentColor" strokeWidth="1.5" /></svg>
}

export function Markets({ solana }: { solana: Row[] | undefined }) {
  const desk = useDesk()
  const lines: { name: string; what: string; to: string; cells: Cell[] | undefined }[] = [
    { name: 'Crypto majors', what: 'On the desk, paper', to: '/desk', cells: desk.major },
    { name: 'Forex and gold', what: 'On the desk, paper', to: '/desk', cells: desk.forex },
    { name: 'Stock coins', what: 'On the desk, paper', to: '/screener/robinhood', cells: desk.stock },
    { name: 'Robinhood Chain', what: 'Watched, not traded yet', to: '/screener/robinhood', cells: desk.launchpad },
    { name: 'Solana', what: 'Browse and trade', to: '/screener', cells: solana?.slice(0, 3).map(r => ({ name: r.symbol, price: price(r.price), to: `/token/${r.mint}`, change: r.change.h24 })) },
  ]
  return (
    <ul className="markets" aria-label="Markets on SOLSENSE">
      {lines.map(l => (
        <li key={l.name}>
          <Link className="market-name" to={l.to}><b>{l.name}</b><small>{l.cells?.length && l.cells.every(c => c.closed) ? 'Closed right now' : l.what}</small></Link>
          {l.cells?.length ? (
            <div className="market-cells">{l.cells.map(c => (
              <Link key={c.to} to={c.to}><small>{c.name}</small><b>{c.price}</b>{c.bars ? <Spark values={c.bars} /> : c.change != null && <Change n={c.change} />}</Link>
            ))}</div>
          ) : <p className="market-wait" role="status">{l.cells ? 'Prices aren’t answering right now' : 'Reading prices…'}</p>}
        </li>
      ))}
    </ul>
  )
}
