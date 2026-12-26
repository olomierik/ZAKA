// Copy-trade vaults: follow the seven-agent desk on paper, with a high-water-mark performance fee.
import { useMemo, useState } from 'react'
import { Link } from 'react-router-dom'
import {
  ALLOC, VAULTS, clampAlloc, clampDrawdown, drawdownOf, liveCopyReady, pauseFollow, portfolioOf,
  resetCopy, resumeFollow, seedOpen, startFollow, stopFollow, vaultStats,
  type CopyState, type VaultId,
} from '../../core'
import type { ClosedTrade, DeskFill, Position, Quote } from '../../core/types'

const money = (n: number) => `${n < 0 ? '-' : ''}$${Math.abs(n).toFixed(2)}`
const signed = (n: number) => `${n > 0 ? '+' : ''}${money(n)}`

export function CopyVaults({
  copy, onCopy,   fills, closed, luck, equity, steps, proof, positions, quotes, deskCash,
}: {
  copy: CopyState
  onCopy: (next: CopyState) => void
  fills: DeskFill[]
  closed: ClosedTrade[]
  luck: ClosedTrade[]
  equity: number[]
  steps: number
  proof: { pnls: number[]; luck: number[]; equity: number[] }
  positions: Position[]
  quotes: Quote[]
  deskCash: number
}) {
  const live = liveCopyReady(proof.pnls, proof.luck, proof.equity)
  const port = portfolioOf(copy)
  const [alloc, setAlloc] = useState<Record<VaultId, number>>({ conservative: 5_000, balanced: 5_000, pons: 5_000 })
  const [caps, setCaps] = useState<Record<VaultId, number>>({ conservative: 8, balanced: 12, pons: 15 })
  const stats = useMemo(() => Object.fromEntries(VAULTS.map(v => [v.id, vaultStats(v, closed, luck, equity, steps)])), [closed, luck, equity, steps])

  const follow = (id: VaultId) => {
    const started = startFollow(copy, id, alloc[id], caps[id], fills.map(f => f.id))
    onCopy(seedOpen(started, id, positions, quotes, steps, deskCash))
  }

  return (
    <div className="copy-vaults">
      <section className="copy-intro">
        <div>
          <p className="mission-kicker">Paper copy · high-water mark</p>
          <h2>Copy a vault in one click</h2>
          <p>Each vault follows the same seven-agent desk. It trades about twice a week. Your copy buys and sells in proportion the next time you open this page, at the price it is then, with the same costs. A performance fee is charged only when your equity makes a new high. A few trades prove nothing: the desk has to finish 300 and beat luck before live copying opens.</p>
        </div>
        <p className="copy-pro"><Link className="link" to="/desk">Live chart and floor</Link> · <Link className="link" to="/brokers">Broker hub</Link></p>
      </section>

      <ul className="copy-cards">
        {VAULTS.map(v => {
          const mine = copy.accounts.find(a => a.vault === v.id)
          const s = stats[v.id]
          return (
            <li key={v.id} className="copy-card">
              <header>
                <h3>{v.name}</h3>
                <span className={live ? 'copy-badge live' : 'copy-badge'}>{live ? 'Paper' : 'Paper only'}</span>
              </header>
              <p>{v.blurb}</p>
              <dl>
                <div><dt>Markets</dt><dd>{v.marketLabel}</dd></div>
                <div><dt>Strategy mix</dt><dd>{v.strategies}</dd></div>
                <div><dt>Finished trades</dt><dd>{closed.filter(t => v.markets.includes(t.market)).length}</dd></div>
                <div><dt>Expectancy</dt><dd>{s.expectancy.toFixed(2)}</dd></div>
                <div><dt>Sharpe</dt><dd>{s.sharpe.toFixed(2)}</dd></div>
                <div><dt>Vs Sense Luck</dt><dd>{s.luckDelta.toFixed(2)}</dd></div>
                <div><dt>Performance fee</dt><dd>{Math.round(v.feeRate * 100)}%</dd></div>
                <div><dt>Default drawdown stop</dt><dd>{v.maxDrawdown}%</dd></div>
              </dl>
              {v.id === 'pons' ? <p className="note">Opens once a strategy for these coins has been tested.</p> : mine && mine.status !== 'stopped' ? (
                <p className="copy-on">Following · {mine.status === 'paused' ? 'paused' : 'on'} · {money(mine.allocation)}</p>
              ) : (
                <form className="copy-form" onSubmit={e => { e.preventDefault(); follow(v.id) }}>
                  <label>Allocation ($)
                    <input type="number" min={ALLOC.min} max={ALLOC.max} step={100} value={alloc[v.id]} onChange={e => setAlloc(a => ({ ...a, [v.id]: clampAlloc(Number(e.target.value)) }))} />
                  </label>
                  <label>Max drawdown (%)
                    <input type="number" min={3} max={40} step={0.5} value={caps[v.id]} onChange={e => setCaps(c => ({ ...c, [v.id]: clampDrawdown(Number(e.target.value), v.maxDrawdown) }))} />
                  </label>
                  <button type="submit" className="btn primary">Copy Vault (Paper)</button>
                </form>
              )}
            </li>
          )
        })}
      </ul>

      <section className="copy-port" aria-label="My copy-trade portfolio">
        <div className="mission-paper-head">
          <div>
            <h2>My copy-trade portfolio</h2>
            <p>Gross PnL is before the performance fee. User net PnL is what remains after the high-water-mark cut.</p>
          </div>
          <button type="button" className="btn small" onClick={() => onCopy(resetCopy())}>Reset paper copy account</button>
        </div>
        <dl className="mission-paper-stats">
          <div><dt>Total copied capital</dt><dd>{money(port.capital)}</dd></div>
          <div><dt>Gross PnL</dt><dd className={port.grossPnl >= 0 ? 'up' : 'down'}>{signed(port.grossPnl)}</dd></div>
          <div><dt>Platform performance fee</dt><dd>{money(port.fees)}</dd></div>
          <div><dt>User net PnL</dt><dd className={port.netPnl >= 0 ? 'up' : 'down'}>{signed(port.netPnl)}</dd></div>
        </dl>
        {!copy.accounts.length && <p className="note">No vault is being copied yet. Choose an allocation and press Copy Vault (Paper).</p>}
        <ul className="copy-follows">
          {copy.accounts.map(a => {
            const v = VAULTS.find(x => x.id === a.vault)!
            const dd = drawdownOf(a)
            return (
              <li key={a.vault}>
                <header>
                  <b>{v.name}</b>
                  <span className={`copy-badge ${a.status}`}>{a.status === 'following' ? 'Following' : a.status === 'paused' ? 'Paused' : 'Stopped'}</span>
                </header>
                {a.pauseReason && <p className="mission-lock">{a.pauseReason}</p>}
                <dl>
                  <div><dt>High-water mark</dt><dd>{money(a.highWaterMark)}</dd></div>
                  <div><dt>Gross equity</dt><dd>{money(a.grossEquity)}</dd></div>
                  <div><dt>Net equity</dt><dd>{money(a.netEquity)}</dd></div>
                  <div><dt>Fee paid</dt><dd>{money(a.totalFeesPaid)}</dd></div>
                </dl>
                <div className="copy-dd" aria-label={`Drawdown ${dd.toFixed(1)}% of ${a.maxDrawdown}% cap`}>
                  <i style={{ width: `${Math.min(100, (dd / Math.max(1, a.maxDrawdown)) * 100)}%` }} />
                  <span>{dd.toFixed(1)}% of {a.maxDrawdown}% cap</span>
                </div>
                <div className="mission-bar">
                  {a.status === 'following' && <button type="button" className="btn small" onClick={() => onCopy(pauseFollow(copy, a.vault, 'Paused by you. No new fills are copied.'))}>Pause</button>}
                  {a.status === 'paused' && <button type="button" className="btn small" onClick={() => onCopy(resumeFollow(copy, a.vault))}>Reset / resume</button>}
                  {a.status !== 'stopped' && <button type="button" className="btn small" onClick={() => onCopy(stopFollow(copy, a.vault))}>Stop</button>}
                  {a.status === 'stopped' && <button type="button" className="btn small" onClick={() => follow(a.vault)}>Copy again</button>}
                </div>
              </li>
            )
          })}
        </ul>
      </section>

      <section>
        <h2>Mirrored fills</h2>
        {copy.mirrored.length ? (
          <div className="mission-table-wrap">
            <table className="mission-table">
              <thead><tr><th>Step</th><th>Vault</th><th>Symbol</th><th>Side</th><th>Size</th><th>Price</th><th>Fee</th><th>Slip</th><th>PnL</th></tr></thead>
              <tbody>
                {[...copy.mirrored].reverse().slice(0, 24).map(f => (
                  <tr key={f.id}>
                    <td>{f.step}</td><td>{VAULTS.find(v => v.id === f.vault)?.name}</td><td>{f.symbol}</td><td>{f.side}</td>
                    <td>{money(f.notional)}</td><td>{f.price >= 100 ? f.price.toFixed(2) : f.price.toPrecision(4)}</td>
                    <td>{f.fee.toFixed(2)}</td><td>{f.slipBps.toFixed(1)} bp</td>
                    <td className={f.pnl >= 0 ? 'up' : 'down'}>{f.side === 'sell' ? signed(f.pnl) : '—'}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : <p className="note">Mirrored fills appear here as the desk trades.</p>}
      </section>

      <section>
        <h2>Performance fee ledger</h2>
        {copy.ledger.length ? (
          <div className="mission-table-wrap">
            <table className="mission-table">
              <thead><tr><th>Step</th><th>Vault</th><th>Gross gain</th><th>Previous HWM</th><th>New HWM</th><th>Fee rate</th><th>Platform fee</th><th>Your net gain</th></tr></thead>
              <tbody>
                {[...copy.ledger].reverse().slice(0, 24).map((e, i) => (
                  <tr key={`${e.vault}-${e.step}-${i}`}>
                    <td>{e.step}</td><td>{VAULTS.find(v => v.id === e.vault)?.name}</td><td>{money(e.grossGain)}</td>
                    <td>{money(e.previousHWM)}</td><td>{money(e.newHWM)}</td><td>{Math.round(e.feeRate * 100)}%</td>
                    <td>{money(e.platformFee)}</td><td>{money(e.userNetGain)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : <p className="note">A fee is written here only when a vault’s equity closes above its high-water mark.</p>}
      </section>

      <section className="copy-live">
        <h2>Live copy</h2>
        <p>Live copy-trading is non-custodial. Funds stay in your own Robinhood Chain wallet or exchange account. SOLSENSE never holds your coins or keys.</p>
        <p className="note">SOLSENSE ($SENSE) launches on PONS. After the Proof Gate, the coin can discount performance fees, open Pro agent slots, and unlock vault access.</p>
        <p className="note">{live ? 'Live copy can be considered after you connect your own account.' : 'Paper copy is open now. Live copy waits on the desk proof gate.'}</p>
      </section>
    </div>
  )
}
