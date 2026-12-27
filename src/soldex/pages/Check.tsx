// The coin checker: paste a coin from any chain we read, get its report, judged by SOLSENSE's own standard
// (convex/lib/standard.ts). The standard's page is written from the same rules the reports use.
import { useAction, useMutation, useQuery } from 'convex/react'
import { ArrowRight, Check as Tick, CircleHelp, ExternalLink, RefreshCw, Search as SearchIcon, TriangleAlert, X } from 'lucide-react'
import { useEffect, useRef, useState, type FormEvent } from 'react'
import { Link, useNavigate, useParams } from 'react-router-dom'
import { api } from '../../../convex/_generated/api'
import type { Match } from '../../../convex/lib/checkMarket'
import { AREA_NAMES, AREAS, CHAIN_NAMES, CHAINS, isChain, judge, LINES, RULES, VERDICTS, VERSION, type Chain, type Facts, type State, type Verdict } from '../../../convex/lib/standard'
import { Address, Icon } from '../components/Bits'
import { age, dexName, price, usd } from '../lib/format'
import { useNow, useTitle } from '../lib/hooks'

const EXPLORERS: Record<Chain, [string, string]> = {
  solana: ['Solscan', 'https://solscan.io/token/'], ethereum: ['Etherscan', 'https://etherscan.io/token/'], base: ['BaseScan', 'https://basescan.org/token/'],
  bsc: ['BscScan', 'https://bscscan.com/token/'], arbitrum: ['Arbiscan', 'https://arbiscan.io/token/'], robinhood: ['Blockscout', 'https://robinhoodchain.blockscout.com/token/'],
}
const WORDS: Record<State, string> = { bad: 'Broken', warn: 'Warning', ok: 'Met', unknown: 'Not known' }
const Sign = ({ state }: { state: State }) =>
  state === 'ok' ? <Tick size={16} aria-label={WORDS.ok} /> : state === 'bad' ? <X size={16} aria-label={WORDS.bad} /> : state === 'warn' ? <TriangleAlert size={16} aria-label={WORDS.warn} /> : <CircleHelp size={16} aria-label={WORDS.unknown} />

/** Finds a coin from an address, a link or a name, on every chain at once. */
function Finder({ start = '' }: { start?: string }) {
  const find = useAction(api.check.find)
  const navigate = useNavigate()
  const [q, setQ] = useState(start)
  const [found, setFound] = useState<{ q: string; list: Match[]; error?: boolean } | null>(null)
  const text = q.trim()
  useEffect(() => {
    if (text.length < 2) return
    let live = true
    const timer = setTimeout(() => find({ q: text }).then(list => { if (live) setFound({ q: text, list }) }, () => { if (live) setFound({ q: text, list: [], error: true }) }), 350)
    return () => { live = false; clearTimeout(timer) }
  }, [text, find])
  const waiting = found?.q !== text, list = text.length < 2 ? [] : found?.list ?? []
  const go = (e: FormEvent) => { e.preventDefault(); if (!waiting && list[0]) navigate(`/check/${list[0].chain}/${list[0].address}`) }
  return (
    <form className="check-find" onSubmit={go} role="search">
      <label htmlFor="check-q">Coin address, link or name</label>
      <div className="check-box">
        <SearchIcon size={18} aria-hidden />
        <input id="check-q" value={q} onChange={e => setQ(e.target.value)} placeholder="Paste or type a coin" spellCheck={false} autoComplete="off" />
        <button className="btn primary" disabled={waiting || !list.length}>Check it</button>
      </div>
      <div role="status" aria-live="polite">
        {text.length >= 2 && (waiting ? <p className="fine">Looking on every chain…</p>
          : found?.error ? <p className="fine">The search didn’t answer. Try again in a moment.</p>
            : !list.length && <p className="fine">We found no coin for that on the chains we check. If it’s new, try again in a minute or two.</p>)}
      </div>
      {!waiting && list.length > 0 && (
        <ul className="check-matches">
          {list.map(m => (
            <li key={m.chain + m.address}>
              <Link to={`/check/${m.chain}/${m.address}`}>
                <Icon src={m.icon} symbol={m.symbol || '?'} />
                <span><b>{m.symbol || 'New coin'}</b><small>{m.name || m.address}</small></span>
                <span><b>{CHAIN_NAMES[m.chain]}</b><small>{m.liquidity > 0 ? `${usd(m.liquidity)} in its pool` : m.marketCap > 0 ? `${usd(m.marketCap)} market cap` : 'Not on the market lists yet'}</small></span>
              </Link>
            </li>
          ))}
        </ul>
      )}
    </form>
  )
}

const Badge = ({ verdict }: { verdict: Verdict }) => <span className={'verdict ' + verdict}>{VERDICTS[verdict]}</span>

export function Check() {
  useTitle('Check a coin before you buy | SOLSENSE')
  const recent = useQuery(api.check.recent, {})
  const now = useNow(10_000)
  return (
    <main className="check">
      <header>
        <h1>Check a coin before you buy it</h1>
        <p>We read the coin straight from its blockchain: whether holders can really sell, who can change the rules, who holds it, how it launched, and whether its trading is real. It’s free, and you don’t need to sign in.</p>
      </header>
      <Finder />
      <p className="fine check-chains">Works on {CHAINS.map(c => CHAIN_NAMES[c]).join(', ').replace(/, ([^,]*)$/, ' and $1')}.</p>
      <section aria-labelledby="six">
        <h2 id="six">Six questions, the same for every coin</h2>
        <ol className="check-six">{AREAS.map(a => <li key={a}>{AREA_NAMES[a]}</li>)}</ol>
        <p><Link className="link" to="/check/standard">Read the SOLSENSE standard</Link>: every rule, and the exact line where a coin fails it.</p>
      </section>
      <Track />
      {!!recent?.length && (
        <section aria-labelledby="latest">
          <h2 id="latest">Checked lately</h2>
          <ul className="check-matches">
            {recent.map(r => (
              <li key={r.chain + r.address}>
                <Link to={`/check/${r.chain}/${r.address}`}>
                  <Icon src={r.icon} symbol={r.symbol || '?'} />
                  <span><b>{r.symbol || 'New coin'}</b><small>{CHAIN_NAMES[r.chain]} · {age(r.doneAt, now)} ago</small></span>
                  <Badge verdict={r.verdict} />
                </Link>
              </li>
            ))}
          </ul>
        </section>
      )}
    </main>
  )
}

/** How many coins a verdict needs behind it before we show how it did. */
const ENOUGH = 30
/** How the standard has done: what a day did to the coins of each verdict. */
function Track() {
  const rows = useQuery(api.check.record, {})
  if (!rows) return null
  const coins = rows.reduce((a, r) => a + r.coins, 0), shown = (['meets', 'warns', 'fails'] as const).flatMap(v => rows.filter(r => r.verdict === v && r.measured >= ENOUGH))
  return (
    <section aria-labelledby="track">
      <h2 id="track">How often we’re right</h2>
      <p>We keep every coin’s first check and look again after 1, 6 and 24 hours. {coins ? `${coins.toLocaleString('en-US')} ${coins === 1 ? 'coin is' : 'coins are'} on the record so far.` : 'The record starts with the first coin.'}</p>
      {shown.length ? (
        <table className="check-track">
          <thead><tr><th scope="col">Our verdict</th><th scope="col">Coins</th><th scope="col">Lost 80% or more in a day</th><th scope="col">Up after a day</th></tr></thead>
          <tbody>{shown.map(r => <tr key={r.verdict}><th scope="row">{VERDICTS[r.verdict]}</th><td>{r.measured}</td><td>{Math.round((r.crashed / r.measured) * 100)}%</td><td>{Math.round((r.up / r.measured) * 100)}%</td></tr>)}</tbody>
        </table>
      ) : <p className="fine">Results appear here once a verdict has {ENOUGH} coins with a full day behind them. Fewer would only show luck.</p>}
    </section>
  )
}

const STEPS = [['market', 'Finding its pool'], ['rules', 'Reading its rules and its holders'], ['launch', 'Going back to its launch'], ['sales', 'Trying real holders’ sales on a copy of the chain']] as const

export function CheckReport() {
  const p = useParams(), chain = isChain(p.chain ?? '') ? (p.chain as Chain) : null, address = p.address ?? ''
  const start = useMutation(api.check.start)
  const r = useQuery(api.check.report, chain ? { chain, address } : 'skip')
  const now = useNow(5_000)
  const [asked, setAsked] = useState<'ok' | 'busy' | 'bad' | 'lost' | null>(null)
  const ask = (again: boolean) => { if (chain) { setAsked(null); start({ chain, address, again }).then(setAsked, () => setAsked('lost')) } }
  const first = useRef('')
  useEffect(() => { if (first.current !== `${chain}${address}`) { first.current = `${chain}${address}`; ask(false) } })
  const facts = r && 'facts' in r ? r.facts : null
  useTitle(`${facts?.symbol ? `${facts.symbol} check` : 'Coin check'} | SOLSENSE`)

  const reading = !!r && r.state === 'reading' && now - r.at < 120_000
  if (!chain || asked === 'bad' || r?.state === 'bad') return <Nothing title="That isn’t a coin address"><p>Paste the coin’s address or a link to its page, and we’ll find its chain.</p></Nothing>
  if (r?.state === 'none') return <Nothing title="We couldn’t find this coin"><p>No market we know trades it on {CHAIN_NAMES[chain]}, or the address belongs to something else. If it launched in the last minutes, try again soon.</p><button className="btn" onClick={() => ask(true)}><RefreshCw size={15} /> Try again</button></Nothing>
  if (!facts) {
    if (asked === 'busy' || asked === 'lost' || r?.state === 'failed' || (r?.state === 'reading' && !reading)) return (
      <Nothing title={asked === 'busy' ? 'Too many checks right now' : 'The check didn’t finish'}><p>{asked === 'busy' ? 'Give it a minute, then try again.' : 'A blockchain or a price list didn’t answer in time. That says nothing about the coin.'}</p><button className="btn primary" onClick={() => ask(true)}><RefreshCw size={15} /> Try again</button></Nothing>
    )
    const at = STEPS.findIndex(([id]) => id === (r && 'step' in r ? r.step : 'market'))
    return (
      <main className="check" aria-busy="true">
        <header><h1>Checking this coin</h1><p className="check-address">{address}</p></header>
        <ol className="check-steps" role="status">{STEPS.map(([id, text], i) => <li key={id} className={i < at ? 'done' : i === at ? 'now' : ''}>{i < at ? <Tick size={16} aria-label="Done" /> : <i aria-hidden />}{text}</li>)}</ol>
        <p className="fine">This takes about 10 to 40 seconds. Nothing is bought or sold.</p>
      </main>
    )
  }
  return <Report f={facts} at={r && 'doneAt' in r ? r.doneAt ?? 0 : 0} now={now} reading={reading} late={asked === 'busy'} again={() => ask(true)} />
}

function Nothing({ title, children }: { title: string; children: React.ReactNode }) {
  return <main className="check"><header><h1>{title}</h1>{children}</header><Finder /></main>
}

const LEAD: Record<Exclude<Verdict, 'fails'>, string> = {
  warns: 'Nothing is broken outright, but look at these before you buy.',
  meets: 'It meets every rule we could check. Its price can still go to zero.',
  open: 'We found nothing wrong, but couldn’t answer the questions that matter most.',
}
function Report({ f, at, now, reading, late, again }: { f: Facts; at: number; now: number; reading: boolean; late: boolean; again: () => void }) {
  const j = judge(f), [explorer, to] = EXPLORERS[f.chain]
  const order: State[] = ['bad', 'warn', 'ok', 'unknown'], counts: [State, number][] = [['bad', j.bad], ['warn', j.warn], ['ok', j.ok], ['unknown', j.unknown]]
  const worst = j.checks.filter(c => c.state === 'bad' || c.state === 'warn').sort((a, b) => order.indexOf(a.state) - order.indexOf(b.state))
  return (
    <main className="check report">
      <aside>
        <div className="report-coin">
          <Icon src={f.icon} symbol={f.symbol || '?'} size={44} />
          <div><h1>{f.symbol || 'New coin'}</h1><p>{f.name}</p></div>
        </div>
        <Address value={f.address} />
        <dl className="facts">
          <div><dt>Chain</dt><dd>{CHAIN_NAMES[f.chain]}</dd></div>
          {(f.launchpad || f.dex) && <div><dt>{f.launchpad ? 'Launchpad' : 'Trades on'}</dt><dd>{f.launchpad || dexName(f.dex)}</dd></div>}
          <div><dt>Price</dt><dd>{price(f.price)}</dd></div>
          <div><dt>Market cap</dt><dd>{usd(f.marketCap)}</dd></div>
          <div><dt>In its pool</dt><dd>{f.liquidity === null ? 'Not known' : usd(f.liquidity)}</dd></div>
          {!!f.holders?.count && <div><dt>Holders</dt><dd>{f.holders.count.toLocaleString('en-US')}</dd></div>}
          <div><dt>Age</dt><dd>{f.createdAt ? age(f.createdAt, now) : 'Not known'}</dd></div>
        </dl>
        <div className="report-links">
          {f.chain === 'solana' && f.pair && <a className="btn small" href={`https://dexscreener.com/solana/${f.address}`} target="_blank" rel="noopener noreferrer">See its chart <ExternalLink size={14} /></a>}
          <a className="link" href={to + f.address} target="_blank" rel="noreferrer">{explorer} <ExternalLink size={13} /></a>
        </div>
        {f.links.length > 0 && <p className="fine">Links its creator gave, which we haven’t checked: {f.links.map((l, i) => <span key={l.url + i}>{i ? ', ' : ''}<a className="link" href={l.url} target="_blank" rel="noreferrer nofollow">{l.label}</a></span>)}</p>}
      </aside>
      <div className="report-body">
        <section className={'report-verdict ' + j.verdict} aria-labelledby="verdict">
          <h2 id="verdict">{VERDICTS[j.verdict]}</h2>
          <p>{j.verdict === 'fails' ? `It breaks ${j.bad === 1 ? 'one rule' : `${j.bad} rules`} of our standard.` : LEAD[j.verdict]}</p>
          <div className="report-strip" aria-hidden>{[...j.checks].sort((a, b) => order.indexOf(a.state) - order.indexOf(b.state)).map(c => <i key={c.id} className={'is-' + c.state} />)}</div>
          <ul className="report-counts">{counts.filter(([, n]) => n).map(([s, n]) => <li key={s}><b>{n}</b> {s === 'bad' ? 'broken' : s === 'warn' ? (n === 1 ? 'warning' : 'warnings') : s === 'ok' ? 'met' : 'not known'}</li>)}</ul>
          {worst.length > 0 && <ul className="report-worst">{worst.slice(0, 5).map(c => <li key={c.id} className={'is-' + c.state}><Sign state={c.state} />{c.text}</li>)}</ul>}
        </section>
        {AREAS.map(a => {
          const mine = j.checks.filter(c => c.area === a)
          return mine.length > 0 && (
            <section key={a} aria-labelledby={'area-' + a}>
              <h3 id={'area-' + a}>{AREA_NAMES[a]}</h3>
              <ul className="report-checks">{mine.map(c => <li key={c.id} className={'is-' + c.state}><Sign state={c.state} />{c.text}</li>)}</ul>
            </section>
          )
        })}
        {f.others !== null && (
          <section aria-labelledby="others">
            <h3 id="others">What other checkers say</h3>
            {f.others.length ? <ul className="report-checks">{f.others.map(o => <li key={o} className="is-warn"><TriangleAlert size={16} aria-hidden />{o}</li>)}</ul> : <p>They found nothing to warn about.</p>}
            {f.others.some(o => /can’t be sold/.test(o)) && !!f.sale?.worked && <p className="fine">In our own test, {f.sale.worked} of {f.sale.tried} real holders could sell. Checkers disagree sometimes, and some call coins traps by mistake.</p>}
          </section>
        )}
        <footer>
          <p className="fine" role="status">{reading ? 'Checking it again. This is the last report.' : late ? 'Too many checks right now. Give it a minute, then try again.' : at ? `Checked ${age(at, now)} ago against version ${j.version} of our standard.` : ''}</p>
          <button className="btn small" onClick={again} disabled={reading || now - at < 30_000}><RefreshCw size={14} className={reading ? 'spin' : ''} /> Check again</button>
          <p className="fine">A report says what we could see at one moment. It isn’t advice, and it can miss things: a coin that meets every rule can still lose all its value. <Link className="link" to="/check/standard">How we judge</Link></p>
        </footer>
      </div>
    </main>
  )
}

export function Standard() {
  useTitle('The SOLSENSE standard | SOLSENSE')
  return (
    <main className="check standard">
      <header>
        <h1>The SOLSENSE standard</h1>
        <p>What a newly launched coin has to show, on every chain we read. Every report on this site is judged by exactly these rules, and nobody can pay to change a result.</p>
        <Link className="btn primary" to="/check">Check a coin <ArrowRight size={16} /></Link>
      </header>
      {AREAS.map(a => (
        <section key={a} aria-labelledby={'rule-' + a}>
          <h2 id={'rule-' + a}>{AREA_NAMES[a]}</h2>
          <ul className="standard-rules">
            {RULES.filter(r => r.area === a).map(r => (
              <li key={r.id}>
                <p>{r.asks}</p>
                {(r.warns || r.fails) && <dl>{r.warns && <div className="is-warn"><dt>Warning</dt><dd>{r.warns}</dd></div>}{r.fails && <div className="is-bad"><dt>Broken</dt><dd>{r.fails}</dd></div>}</dl>}
              </li>
            ))}
          </ul>
        </section>
      ))}
      <section aria-labelledby="verdicts">
        <h2 id="verdicts">The four verdicts</h2>
        <dl className="standard-verdicts">
          <div><dt><Badge verdict="meets" /></dt><dd>Every rule we could check is met, and none of the most important ones is missing: selling, making more coins, freezing, the biggest wallet and, for a coin under {LINES.young} days old, how it launched.</dd></div>
          <div><dt><Badge verdict="warns" /></dt><dd>Nothing is broken, but at least one warning is there.</dd></div>
          <div><dt><Badge verdict="fails" /></dt><dd>At least one rule is broken.</dd></div>
          <div><dt><Badge verdict="open" /></dt><dd>Nothing is wrong, but one of the most important rules couldn’t be checked.</dd></div>
        </dl>
      </section>
      <section aria-labelledby="limits">
        <h2 id="limits">What it can’t tell you</h2>
        <p>Whether a coin will go up. In our own study of one day’s launches on pump.fun, no set of warning signs picked out the coins that held up. So we record what becomes of every coin we check, publish it, and change a rule only when that record says it should.</p>
        <p>Some answers need help. For coins on Ethereum-type chains, holders of older coins and some locks come from GoPlus. On Solana, the creator and the number of holders come from Jupiter. When we can’t read something, the report says so instead of guessing.</p>
        <p className="fine">Version {VERSION}, 26 December 2026.</p>
      </section>
    </main>
  )
}
