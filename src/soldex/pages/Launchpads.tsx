import { memo, useMemo, useState } from 'react'
import { Link, useSearchParams } from 'react-router-dom'
import type { LaunchRow, Stage } from '../../../convex/lib/launch'
import { Icon, Pressure, StarButton } from '../components/Bits'
import { age, compact, usd } from '../lib/format'
import { useLaunches, useNow, useTitle } from '../lib/hooks'
import { launchpadsOf } from '../lib/screen'
import { Freshness } from './Screener'

const LISTS: { stage: Stage; title: string; about: string; none: string }[] = [
  { stage: 'new', title: 'New', about: 'Just launched, newest first', none: 'No new launches here yet.' },
  { stage: 'final', title: 'About to graduate', about: 'At least halfway to a full pool', none: 'No coin here is close to graduating right now.' },
  { stage: 'graduated', title: 'Graduated', about: 'Moved to an open pool in the last 3 days', none: 'No recent graduates here.' },
]

const Card = memo(function Card({ r, now }: { r: LaunchRow; now: number }) {
  return (
    <li className="launch">
      <Link to={`/token/${r.mint}`}>
        <Icon src={r.icon} symbol={r.symbol} size={40} />
        <span className="coin-names">
          <span><b>{r.symbol}</b><i>{r.launchpad}</i></span>
          <small>{r.name}</small>
        </span>
        <span className="launch-cap"><b>{usd(r.marketCap)}</b><small>{age(r.stage === 'graduated' ? r.graduatedAt ?? r.createdAt : r.createdAt, now)} ago</small></span>
        <span className="launch-facts">
          <span>{usd(r.volume.h1)} <small>volume, 1h</small></span>
          {r.holders ? <span>{compact(r.holders)} <small>holders</small></span> : <span>{compact(r.buys.h1 + r.sells.h1)} <small>trades, 1h</small></span>}
        </span>
        {r.stage !== 'graduated' && r.progress !== undefined ? (
          <span className="launch-bar"><progress max={100} value={r.progress} aria-label="Progress to graduating" /><b>{r.progress.toFixed(0)}%</b></span>
        ) : <Pressure buys={r.buys.h1} sells={r.sells.h1} />}
      </Link>
      <StarButton mint={r.mint} name={r.name} />
    </li>
  )
})

export function Launchpads() {
  useTitle('Launchpad coins on Solana | ArcSense')
  const board = useLaunches()
  const now = useNow(5_000)
  const [params, setParams] = useSearchParams()
  const [shown, setShown] = useState<Stage>('new')
  const pads = useMemo(() => launchpadsOf(board?.rows ?? []), [board])
  const pad = params.get('from') ?? ''
  const rows = useMemo(() => {
    const list = (board?.rows ?? []).filter(r => !pad || r.launchpad === pad)
    const value = (r: LaunchRow) => (r.stage === 'final' ? r.progress ?? 0 : r.stage === 'graduated' ? r.graduatedAt ?? 0 : r.createdAt)
    return list.sort((a, b) => value(b) - value(a))
  }, [board, pad])

  return (
    <main className="launchpads">
      <div className="toolbar">
        <h1>Launchpads</h1>
        <div className="tabs" role="group" aria-label="Launchpad">
          <button aria-pressed={!pad} onClick={() => setParams({}, { replace: true })}>All</button>
          {/* A picked launchpad stays pickable while it has no coins. */}
          {[...pads, ...(pad && !pads.includes(pad) ? [pad] : [])].map(p => <button key={p} aria-pressed={p === pad} onClick={() => setParams({ from: p }, { replace: true })}>{p}</button>)}
        </div>
        <Freshness at={board?.updatedAt} />
      </div>
      <div className="seg stage-pick" role="group" aria-label="List">
        {LISTS.map(l => <button key={l.stage} aria-pressed={shown === l.stage} onClick={() => setShown(l.stage)}>{l.title}</button>)}
      </div>
      <div className="lanes">
        {LISTS.map(l => {
          const mine = rows.filter(r => r.stage === l.stage)
          return (
            <section key={l.stage} className={shown === l.stage ? 'lane on' : 'lane'} aria-labelledby={`lane-${l.stage}`}>
              <header><h2 id={`lane-${l.stage}`}>{l.title}</h2><p>{l.about}</p></header>
              {!board ? <p className="note" role="status">{board === null ? 'Reading the launchpads for the first time…' : 'Loading launches…'}</p>
                : mine.length ? <ul>{mine.map(r => <Card key={r.mint} r={r} now={now} />)}</ul>
                : <p className="note">{l.none}</p>}
            </section>
          )
        })}
      </div>
    </main>
  )
}
