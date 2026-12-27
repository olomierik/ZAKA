// How the agents have done, losses included: the trades people follow on /agents, then the slower public record that decides
// when real money may open.
import { useQuery } from 'convex/react'
import { useMemo } from 'react'
import { api } from '../../../convex/_generated/api'
import { asOf, scoreOf, SINCE, TESTED } from '../../core'
import { practiceOf, type PracticeGroup } from '../../core/follow'
import { Finished, Line } from '../components/AllDay'
import { Checks } from '../components/Checks'
import { day, EquityChart, PaperBook } from '../components/PaperBook'
import { useTitle } from '../lib/hooks'

const START = 10_000, ALL: PracticeGroup[] = ['coin', 'index', 'oil', 'silver', 'currency']
const dollars = (n: number) => '$' + n.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })
const tone = (n: number) => (n < 0 ? 'down' : n > 0 ? 'up' : '')

export function Record() {
  useTitle('How the agents have done | SOLSENSE')
  const story = useQuery(api.practice.story, {}), kept = useQuery(api.desk.record, {}), now = useQuery(api.desk.prices, {})
  const p = useMemo(() => (story?.fills.length ? practiceOf({ start: START, began: story.since, groups: ALL, joined: [] }, story.fills, story.prices, Date.now()) : null), [story])
  const desk = useMemo(() => (kept ? asOf(kept, now?.prices ?? {}) : null), [kept, now]), score = desk && scoreOf(desk)
  return (
    <main className="sim easy">
      <header className="desk-head">
        <h1>How the agents have done</h1>
        <p>Every trade is with pretend money at real prices. Losses are here too.</p>
      </header>
      <section className="easy-part" aria-labelledby="busy-h">
        <h2 id="busy-h">The trades you follow</h2>
        {story === undefined ? <p className="note" role="status">Reading their trades…</p> : !p || !story ? <p className="note">No trades yet.</p> : (
          <>
            <p>$10,000 following every trade since {new Date(story.since).toLocaleDateString('en-GB', { day: 'numeric', month: 'long' })} would be <b>{dollars(p.worth)}</b> now, <span className={tone(p.made)}>{p.made > 0 ? '+' : ''}{(p.made / START * 100).toFixed(2)}%</span>. {p.done.length ? `${p.done.filter(d => d.made > 0).length} of ${p.done.length} finished trades won.` : 'No trade has finished yet.'}</p>
            <Line values={p.line} />
            <Finished done={p.done} />
          </>
        )}
        <p className="fine">In tests on past prices this pace lost money: Bitcoin and Ether about 5% in 90 days, the other markets about 15% in 2026.</p>
      </section>
      <section className="easy-part" aria-labelledby="slow-h">
        <h2 id="slow-h">Their slower record</h2>
        <p>The agents also keep a second $10,000, trading Bitcoin, Ether, gold, currencies and US stocks about twice a week. It began on {day(SINCE)}, and it decides when real money may open.</p>
        {desk && score ? (
          <>
            <p>It’s worth <b>{dollars(desk.book.equity)}</b>. {score.trades ? `${score.wins} of ${score.trades} finished trades won.` : desk.fills.length ? 'No trade has finished yet.' : 'It hasn’t found a trade yet.'}</p>
            {desk.fills.length > 0 && <><EquityChart desk={desk.equity} luck={desk.luckEquity} /><p className="sim-key"><span><i className="k-desk" /> The agents</span><span><i className="k-luck" /> Buying at random</span></p><PaperBook book={desk.book} quotes={[]} marks={desk.marks} start={desk.startCash} /></>}
            <h3>Before real money opens</h3>
            <Checks desk={desk} />
          </>
        ) : <p className="note" role="status">Reading the record…</p>}
        <h3>On past prices</h3>
        <ul className="easy-list">{TESTED.map(t => <li key={t.when}><div><b>{t.when}</b><span>{t.note}. Buying at random: ${t.luck.toLocaleString('en-US')}</span></div><div><b className={tone(t.end - START)}>${t.end.toLocaleString('en-US')}</b><span>from $10,000</span></div></li>)}</ul>
        <p className="fine">By market, $10,000 from 2022 to 2026 became $9,831 on the 16 currency pairs alone, $12,353 on gold and silver, and $13,985 on Bitcoin and Ether.</p>
        <p className="fine">2026 is the fair test, and they lost a little in it. Costs and overnight fees are counted. Past results don’t promise future ones.</p>
      </section>
    </main>
  )
}
