// Broker connections: pick a broker, test Demo / Practice first, and never save the secret.
import { useEffect, useMemo, useState } from 'react'
import { Link } from 'react-router-dom'
import {
  BROKER_DEFS, DEFAULT_RISK, brokerDef, defaultPlatform, emptyBrokers, loadBrokers, removeConnection,
  routeDecision, saveBrokers, saveConnection, serverChoices, setRisk, setRouting, testBroker,
  type BrokerEnv, type BrokerKind, type BrokerPlatform, type BrokerState,
} from '../../core'

export function BrokerHub({ proofOk, compact }: { proofOk: boolean; compact?: boolean }) {
  const [state, setState] = useState<BrokerState>(() => loadBrokers())
  const [kind, setKind] = useState<BrokerKind>('robinhood')
  const def = brokerDef(kind)
  const [platform, setPlatform] = useState<BrokerPlatform>(defaultPlatform('robinhood'))
  const [env, setEnv] = useState<BrokerEnv>('demo')
  const servers = useMemo(() => serverChoices(kind, platform, env), [kind, platform, env])
  const [server, setServer] = useState(servers[0] ?? '')
  const [accountId, setAccountId] = useState('')
  const [secret, setSecret] = useState('')
  const [note, setNote] = useState('')
  const [maxLot, setMaxLot] = useState(DEFAULT_RISK.maxLot)
  const [loss, setLoss] = useState(DEFAULT_RISK.maxDailyLossPct)
  const [pairs, setPairs] = useState(DEFAULT_RISK.pairs.join(', '))
  const [pause, setPause] = useState(true)

  useEffect(() => { saveBrokers(state) }, [state])
  useEffect(() => {
    const next = defaultPlatform(kind)
    setPlatform(next)
    setServer(serverChoices(kind, next, env)[0] ?? '')
  }, [kind])
  useEffect(() => { setServer(serverChoices(kind, platform, env)[0] ?? '') }, [platform, env, kind])

  const draft = () => ({
    kind, env, platform, server, accountId, secret,
    risk: { maxLot, maxDailyLossPct: loss, pairs: pairs.split(',').map(s => s.trim()).filter(Boolean), pauseOnDrawdown: pause },
  })

  const test = () => {
    const result = testBroker(draft())
    setNote(result.why)
  }

  const save = () => {
    const result = testBroker(draft())
    const saved = saveConnection(state, draft(), result)
    setNote(saved.why === 'Saved without the API secret or password.' ? `${result.why} ${saved.why}` : saved.why)
    if (saved.connection) setState(saved.state)
    setSecret('')
  }

  return (
    <section className={`broker-hub${compact ? ' compact' : ''}`} aria-label="Broker connections">
      <div className="agent-chart-head">
        <div>
          <p className="mission-kicker">Non-custodial · Demo first</p>
          <h2>Broker connections</h2>
          <p>Connect a Robinhood Chain EVM wallet (chain 4663, Uniswap v4, 0x, KyberSwap, PONS), Coinbase Advanced, Kraken, Binance, Exness, IC Markets, Pepperstone, XM, Deriv, FXCM, OANDA, Interactive Brokers, or any MT4/MT5 server. Demo / Practice is the default. Live API keys and MT passwords belong in an encrypted server vault. This page never writes them to localStorage, and SOLSENSE never holds your funds.</p>
        </div>
        {!compact && <Link className="link" to="/">Back to the desk</Link>}
        {compact && <Link className="link" to="/brokers">Open the broker hub</Link>}
      </div>

      <div className="broker-pick" role="listbox" aria-label="Broker">
        {BROKER_DEFS.map(b => (
          <button key={b.kind} type="button" role="option" aria-selected={kind === b.kind} className={b.featured ? 'featured' : ''} onClick={() => setKind(b.kind)}>
            <b>{b.name}</b>
            <small>{b.group === 'forex' ? 'Forex' : b.group === 'robinhood' ? 'Robinhood Chain' : 'Crypto'} · {b.platforms.map(p => p.toUpperCase()).join(' / ')}</small>
          </button>
        ))}
      </div>

      <form className="broker-form" onSubmit={e => { e.preventDefault(); save() }}>
        <label>Environment
          <select aria-label="Broker environment" value={env} onChange={e => setEnv(e.target.value as BrokerEnv)}>
            <option value="demo">{def.demoLabel}</option>
            <option value="live">{def.liveLabel}</option>
          </select>
        </label>
        <label>Platform
          <select aria-label="Broker platform" value={platform} onChange={e => setPlatform(e.target.value as BrokerPlatform)}>
            {def.platforms.map(p => <option key={p} value={p}>{p.toUpperCase()}</option>)}
          </select>
        </label>
        {(platform === 'mt4' || platform === 'mt5' || platform === 'ctrader') && (
          <label>Server
            {servers.length ? (
              <select aria-label="Broker server" value={servers.includes(server) ? server : servers[0]} onChange={e => setServer(e.target.value)}>
                {servers.map(s => <option key={s}>{s}</option>)}
              </select>
            ) : (
              <input aria-label="Custom broker server" value={server} onChange={e => setServer(e.target.value)} placeholder="Your broker’s server name" />
            )}
          </label>
        )}
        <label>{kind === 'robinhood' ? 'Wallet address' : 'Account id or MT login'}
          <input value={accountId} onChange={e => setAccountId(e.target.value)} autoComplete="off" />
        </label>
        {kind !== 'robinhood' && (
          <label>API token or password
            <input type="password" value={secret} onChange={e => setSecret(e.target.value)} autoComplete="off" />
          </label>
        )}
        <label>Max lot / position
          <input type="number" min={0.01} max={50} step={0.01} value={maxLot} onChange={e => setMaxLot(Number(e.target.value))} />
        </label>
        <label>Max daily loss %
          <input type="number" min={0.5} max={20} step={0.5} value={loss} onChange={e => setLoss(Number(e.target.value))} />
        </label>
        <label>Allowed pairs
          <input value={pairs} onChange={e => setPairs(e.target.value)} />
        </label>
        <label className="broker-check"><input type="checkbox" checked={pause} onChange={e => setPause(e.target.checked)} /> Pause on drawdown</label>
        <div className="mission-bar">
          <button type="button" className="btn small" onClick={test}>Test connection</button>
          <button type="submit" className="btn primary">Save connection</button>
        </div>
      </form>
      <p className="note">{def.needs}. {env === 'demo' ? `${def.demoLabel} is selected.` : `${def.liveLabel} is selected. Live routing stays off until the desk proof gate passes.`}</p>
      {note && <p className="mission-lock" role="status">{note}</p>}

      <ul className="broker-saved">
        {state.connections.map(c => {
          const demo = routeDecision(c, 'demo', proofOk)
          const live = routeDecision({ ...c, liveRouting: true, env: 'live' }, 'live', proofOk)
          return (
            <li key={c.id}>
              <header><b>{c.label}</b><span>{c.accountHint}{c.server ? ` · ${c.server}` : ''}</span></header>
              <p>{c.lastTest ? `${c.lastTest.mode === 'simulated' ? 'Simulated' : 'Live'} test: ${c.lastTest.why}` : 'Not tested yet.'}</p>
              <p>Risk: {c.risk.maxLot} lot · {c.risk.maxDailyLossPct}% daily loss · {c.risk.pairs.join(', ')}{c.risk.pauseOnDrawdown ? ' · pauses on drawdown' : ''}</p>
              <div className="mission-bar">
                <button type="button" className="btn small" onClick={() => setState(setRouting(state, c.id, { demoRouting: !c.demoRouting }, proofOk))}>{c.demoRouting ? 'Demo routing on' : 'Enable demo routing'}</button>
                <button type="button" className="btn small" disabled={!proofOk || c.env !== 'live'} onClick={() => setState(setRouting(state, c.id, { liveRouting: !c.liveRouting }, proofOk))}>{proofOk ? (c.liveRouting ? 'Live routing on' : 'Enable live routing') : 'Live routing off'}</button>
                <button type="button" className="btn small" onClick={() => setState(removeConnection(state, c.id))}>Remove</button>
              </div>
              <p className="note">{c.demoRouting ? demo.why : 'Demo routing is off.'} {proofOk ? live.why : 'Live routing is off.'}</p>
              <label>Max lot
                <input type="number" min={0.01} max={50} step={0.01} defaultValue={c.risk.maxLot} onBlur={e => setState(setRisk(state, c.id, { ...c.risk, maxLot: Number(e.target.value) }))} />
              </label>
            </li>
          )
        })}
      </ul>
      {!state.connections.length && <p className="note">No broker is saved in this browser yet.</p>}
    </section>
  )
}

export function resetBrokerMemory() { return emptyBrokers() }
