// A book of pretend trades, and the line of what it's been worth. The desk and people's own simulations both use them.
import { useState } from 'react'
import { lineOf, RULE_NAME, ruleOf } from '../../core'
import type { ClosedTrade, MarketKind, Position, Quote } from '../../core/types'

/** Finished trades listed. */
const SHOWN = 24
const MARKET_NAME: Record<MarketKind, string> = { major: 'Crypto', forex: 'Forex and gold', stock: 'US stocks', launchpad: 'New coins' }

export const day = (t: number) => new Date(t).toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' })
export function money(n: number) {
  const sign = n > 0 ? '+' : ''
  return `${sign}${n.toFixed(2)}`
}

const cash = (n: number) => `${n < 0 ? '-' : '+'}$${Math.abs(n).toFixed(2)}`
export function fmtPx(n: number) {
  if (!(n > 0)) return '—'
  return n >= 100 ? n.toFixed(2) : n >= 1 ? n.toFixed(4) : n.toPrecision(4)
}

export function PaperBook({ book, quotes, marks, start }: {
  book: { cash: number; equity: number; positions: Position[]; closed: ClosedTrade[] }
  quotes: Quote[]
  marks: Record<string, number>
  start: number
}) {
  const [tab, onTab] = useState<'all' | 'open' | 'closed'>('all')
  const closed = [...book.closed].reverse().slice(0, SHOWN)
  return (
    <section className="mission-paper" aria-label="Trades">
      <div className="mission-paper-head">
        <div>
          <h2>Trades</h2>
          <p>Pretend money, at real prices. Started with ${start.toLocaleString('en-US')}. Results are after trading costs and overnight fees.</p>
        </div>
        <div className="seg" role="group" aria-label="Which trades">
          {([['all', 'All'], ['open', 'Held now'], ['closed', 'Finished']] as const).map(([id, label]) => (
            <button key={id} type="button" aria-pressed={tab === id} onClick={() => onTab(id)}>{label}</button>
          ))}
        </div>
      </div>
      {tab !== 'closed' && (
        <>
          <h3>Held now</h3>
          {book.positions.length ? (
            <div className="mission-table-wrap">
              <table className="mission-table">
                <thead><tr><th>What</th><th>Market</th><th>Why it bought</th><th>Put in</th><th>Bought at</th><th>Now</th><th>Sells when</th><th>Result so far</th></tr></thead>
                <tbody>
                  {book.positions.map(p => {
                    const px = marks[p.symbol] ?? p.entry
                    const pnl = p.qty * px - p.cost
                    const pct = p.cost ? (pnl / p.cost) * 100 : 0
                    const bars = quotes.find(q => q.symbol === p.symbol)?.bars, line = bars ? lineOf(p, bars) : null
                    return (
                      <tr key={p.id}>
                        <td>{p.symbol}</td><td>{MARKET_NAME[p.market]}</td><td>{RULE_NAME[ruleOf(p)]}</td>
                        <td>${p.cost.toFixed(2)}</td><td>{fmtPx(p.entry)}</td><td>{fmtPx(px)}</td>
                        <td>{line ? `${line.what.replace('Sells if a day', 'A day').replace('Sells once a day', 'A day')} ${fmtPx(line.price)}` : '—'}</td>
                        <td className={pnl >= 0 ? 'up' : 'down'}>{cash(pnl)} ({money(pct)}%)</td>
                      </tr>
                    )
                  })}
                </tbody>
              </table>
            </div>
          ) : <p className="note">Nothing is held right now. The agents look again when the next day opens.</p>}
        </>
      )}
      {tab !== 'open' && (
        <>
          <h3>Finished{book.closed.length > SHOWN ? `, the newest ${SHOWN}` : ''}</h3>
          {closed.length ? (
            <div className="mission-table-wrap">
              <table className="mission-table">
                <thead><tr><th>Sold</th><th>What</th><th>Market</th><th>Why it bought</th><th>Bought → sold at</th><th>Put in</th><th>Result</th><th>Why it sold</th></tr></thead>
                <tbody>
                  {closed.map((t, i) => (
                    <tr key={`${t.symbol}-${t.at}-${i}`}>
                      <td>{day(t.at)}</td>
                      <td>{t.symbol}</td><td>{MARKET_NAME[t.market]}</td><td>{RULE_NAME[ruleOf(t)]}</td>
                      <td>{fmtPx(t.entry)} → {fmtPx(t.exit)}</td>
                      <td>${t.size.toFixed(2)}</td>
                      <td className={t.pnl >= 0 ? 'up' : 'down'}>{cash(t.pnl)} ({money(t.pct)}%)</td>
                      <td>{t.reason}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ) : <p className="note">No trade has finished yet.</p>}
        </>
      )}
    </section>
  )
}

/** The agents against buying at random, and a line at what they began with. */
export function EquityChart({ desk, luck }: { desk: number[]; luck: number[] }) {
  const w = 560, h = 160
  const all = [...desk, ...luck]
  const min = Math.min(...all), span = Math.max(...all) - min || 1
  const y = (v: number) => h - ((v - min) / span) * (h - 8) - 4
  const path = (xs: number[]) => xs.map((v, i) => `${i ? 'L' : 'M'}${(i / Math.max(1, xs.length - 1)) * w},${y(v)}`).join(' ')
  const say = (xs: number[]) => '$' + xs[xs.length - 1].toLocaleString('en-US', { maximumFractionDigits: 2 })
  return (
    <svg className="mission-eq" viewBox={`0 0 ${w} ${h}`} preserveAspectRatio="none" role="img" aria-label={`Began with $${desk[0].toLocaleString('en-US')}. The agents: ${say(desk)}. Buying at random: ${say(luck)}.`}>
      <line x1={0} x2={w} y1={y(desk[0])} y2={y(desk[0])} className="from" />
      <path d={path(luck)} className="luck" />
      <path d={path(desk)} className="desk" />
    </svg>
  )
}
