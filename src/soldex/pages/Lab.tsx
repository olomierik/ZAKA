// The strategy lab: the bot that looks for trading strategies around the clock (convex/lab.ts), with paper money only.
// The page follows the plan's eight pages by number. Nothing on it can place a real order.
import { useMutation, useQuery } from 'convex/react'
import { useState } from 'react'
import { api } from '../../../convex/_generated/api'
import { WALL } from '../../core/lab/paper'
import { GATE } from '../../core/lab/pipeline'
import { past, PER_DAY, REVIEW_EVERY, titleOf, type Card } from '../../core/lab/shift'
import { age } from '../lib/format'
import { useNow, useTitle } from '../lib/hooks'

const usd = (x: number) => `${x < 0 ? '−' : ''}$${Math.abs(x).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`
const pct = (x: number) => `${x > 0 ? '+' : ''}${x.toFixed(2)}%`
const limit = (x: number) => `${+(x * 100).toFixed(2)}%`

type Idea = { key: string; stage?: string; why: string; card?: string; stats?: string; at: number; source: string }
type Act = (what: 'approve' | 'pause' | 'clearStop', key?: string) => void

function IdeaList({ rows, empty, now, action }: { rows: Idea[]; empty: string; now: number; action?: { label: string; run: (key: string) => void } }) {
  if (!rows.length) return <p className="note">{empty}</p>
  return (
    <ul className="stats-claims">
      {rows.map(r => {
        const c = r.card ? (JSON.parse(r.card) as Card) : null, st = r.stats ? (JSON.parse(r.stats) as { lead?: number; red?: number }) : null
        return (
          <li key={r.key}>
            <b>{titleOf(r.key)}</b>
            <span>{r.why}</span>
            {c && <span>Why it repeats: {c.why} Lasts {c.lasts}. Proved wrong if: {c.wrong} {c.seen[0].toUpperCase() + c.seen.slice(1)}.</span>}
            <span>{st?.lead !== undefined && `lead ${st.lead}, red team ${st.red} of 12 · `}{r.stage && `stopped at: ${r.stage} · `}{age(r.at, now)} ago</span>
            {action && <button className="btn" onClick={() => action.run(r.key)}>{action.label}</button>}
          </li>
        )
      })}
    </ul>
  )
}

export function Lab() {
  useTitle('Strategy lab | SOLSENSE')
  const r = useQuery(api.lab.view, {}), decide = useMutation(api.lab.decide), now = useNow()
  const [said, setSaid] = useState('')
  const act: Act = (what, key) => { setSaid('…'); decide({ do: what, key }).then(setSaid, () => setSaid('That didn’t work, and nothing changed. Check that you are signed in to the owner’s account.')) }
  const button = (label: string, what: 'approve' | 'pause') => (r?.mine ? { label, run: (key: string) => act(what, key) } : undefined)
  const scan = r?.scan ? (JSON.parse(r.scan) as { at: number; text: string }) : null

  return (
    <main className="stats">
      <header>
        <h1>Strategy lab</h1>
        <p>A bot that looks for trading strategies 24 hours a day on BTC, ETH, SOL, XRP, DOGE, HYPE, BNB and AVAX. Most ideas fail, and it says why. <b>Paper money only: it places no real orders.</b></p>
      </header>
      {r === undefined && <p className="note" role="status">Loading the lab…</p>}
      {r && (
        <>
          <dl className="stats-main">
            <div><dt>Paper account</dt><dd>{usd(r.paper.equity)}</dd><dd className="stats-sub">started with {usd(WALL.start)}</dd></div>
            <div><dt>Ideas tested</dt><dd>{r.counts.tested}</dd><dd className="stats-sub">{r.counts.winner} passed every gate</dd></div>
            <div><dt>Trading on paper</dt><dd>{r.live.length}</dd><dd className="stats-sub">{r.paper.open.length} {r.paper.open.length === 1 ? 'trade' : 'trades'} open</dd></div>
          </dl>

          {(r.decisions.length > 0 || said || r.me) && (
            <section>
              <h2>Decisions for the owner</h2>
              <ul className="stats-claims">
                {r.decisions.map((d, i) => <li key={i}><b>{i + 1}. {d.text}</b>{r.mine && d.do !== 'addHistory' && <button className="btn" onClick={() => act(d.do as 'approve' | 'clearStop', d.key)}>{d.do === 'clearStop' ? 'Clear the STOP flag' : 'Approve for paper trading'}</button>}</li>)}
              </ul>
              {said && <p className="note" role="status">{said}</p>}
              {r.me && <p className="note">No owner is set yet, so nobody can approve from this page. If you run SOLSENSE, set LAB_OWNER in Convex to your account: <code style={{ overflowWrap: 'anywhere' }}>{r.me}</code></p>}
            </section>
          )}

          <section>
            <h2>01 · The records</h2>
            <p className="note">Every idea has a card: the behavior, why it would repeat, the trigger, how long it lasts and what would prove it wrong. Buried ideas and their copies are never tried again.</p>
            <h3>Graveyard</h3>
            <IdeaList rows={r.graveyard} empty="Nothing has been tested yet." now={now} />
          </section>

          <section>
            <h2>02 · Two scores and the napkin test</h2>
            <ol className="stats-steps">
              <li><span>Ideas tested</span><b>{r.counts.tested}</b></li>
              <li><span>Scored {GATE.score} of 12 or more by both the lead and the red team</span><b>{past(r.counts, 'score')}</b></li>
              <li><span>Napkin test: at least {GATE.napkinRight} of the last {GATE.napkinEvents} events moved as predicted</span><b>{past(r.counts, 'napkin')}</b></li>
              <li><span>04 · Beat fake twins 24 hours early and late, and the same trades on BTC</span><b>{past(r.counts, 'lab')}</b></li>
              <li><span>05 · Backtest on the first 75%: {GATE.periodsPositive} of {GATE.periods} periods positive, profit factor {GATE.pf}, worst fall {GATE.dd}%</span><b>{past(r.counts, 'backtest')}</b></li>
              <li><span>05 · The hidden 25%, opened once, with {GATE.slipX}× slippage, a late entry and no best {GATE.bestRemoved} trades</span><b>{r.counts.winner}</b></li>
            </ol>
          </section>

          <section>
            <h2>03 · Market scanner</h2>
            <p className="note">Every 2 hours, up to {PER_DAY} new ideas a day. {scan ? `Last scan ${age(scan.at, now)} ago: ${scan.text}` : 'The first scan hasn’t run yet.'}</p>
            <h3>Inbox</h3>
            <IdeaList rows={r.inbox} empty="Empty." now={now} />
            <h3>What it can’t see yet</h3>
            <ul className="stats-claims">{r.missing.map(m => <li key={m.what}><b>{m.what}</b><span>{m.why}</span></li>)}</ul>
          </section>

          <section>
            <h2>06 · Risk wall</h2>
            {r.paper.stop && <p className="note" role="alert"><b>The STOP flag is up:</b> {r.paper.stop.why}. Nothing new opens until the owner clears it.</p>}
            <ol className="stats-steps">
              <li><span>At risk in one trade, and in one behavior</span><b>{limit(WALL.riskPerTrade)}</b></li>
              <li><span>At risk in all open trades together (at most {WALL.maxOpen})</span><b>{limit(WALL.allOpen)}</b></li>
              <li><span>Loss in a day that locks new trades</span><b>{limit(WALL.dailyLoss)}</b></li>
              <li><span>Loss in a week that locks new trades</span><b>{limit(WALL.weeklyLoss)}</b></li>
              <li><span>Fall from the peak that raises the STOP flag</span><b>{limit(WALL.drawdown)}</b></li>
              <li><span>Widest spread allowed, against its usual</span><b>{WALL.spreadX}×</b></li>
            </ol>
          </section>

          <section>
            <h2>07 · Paper trading</h2>
            <p className="note">Only strategies the owner approved. After every {REVIEW_EVERY} closed trades, one that was right less than half the time and lost money is paused. Skipped signals are followed as imaginary trades.</p>
            {!!r.winners.length && <><h3>Waiting for approval</h3><IdeaList rows={r.winners} empty="" now={now} action={button('Approve for paper trading', 'approve')} /></>}
            <IdeaList rows={r.live} empty="No strategy has passed every gate and been approved yet, so nothing trades." now={now} action={button('Pause', 'pause')} />
            {!!r.paused.length && <><h3>Paused</h3><IdeaList rows={r.paused} empty="" now={now} action={button('Start again', 'approve')} /></>}
            {[...r.paper.open, ...r.paper.shadows].length > 0 && (
              <><h3>Open now</h3><ul className="stats-claims">
                {[...r.paper.open, ...r.paper.shadows].map(p => <li key={p.id}><b>{p.side > 0 ? 'Long' : 'Short'} {p.coin} {p.taken ? usd(p.notional) : '(skipped)'}</b><span>{titleOf(p.key)}{p.skip ? ` · ${p.skip}` : ''}</span><span>opened {age(p.openAt, now)} ago</span></li>)}
              </ul></>
            )}
            {r.trades.length > 0 && (
              <table>
                <thead><tr><th scope="col">Closed trade</th><th scope="col">Kind</th><th scope="col">Move</th><th scope="col">Result</th></tr></thead>
                <tbody>{r.trades.map(t => <tr key={t._id}><th scope="row">{t.side > 0 ? 'Long' : 'Short'} {t.coin} · {t.why}</th><td>{t.taken ? 'paper' : 'skipped'}</td><td>{pct(t.pct)}</td><td>{usd(t.pnl)}</td></tr>)}</tbody>
              </table>
            )}
          </section>

          <section>
            <h2>08 · Night shift</h2>
            <p className="note">In Dar es Salaam: 01:00 the day summarized, Sunday 02:00 three new ideas, Sunday 04:00 the red team, 07:00 the brief.</p>
            {r.journal.length ? <ul className="stats-claims">{r.journal.map(j => <li key={j._id}><b>{j.kind}</b><span>{j.text}</span><span>{age(j.at, now)} ago</span></li>)}</ul> : <p className="note">The first notes come after the first night.</p>}
          </section>
        </>
      )}
    </main>
  )
}
