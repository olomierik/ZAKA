// Linking a person's own AI to their agents: the private link, how to add it to their app, and what the AI did with it.
import { useMutation, useQuery } from 'convex/react'
import { Check, Copy, Link2, Power, RefreshCw } from 'lucide-react'
import { useRef, useState } from 'react'
import { Link } from 'react-router-dom'
import { api } from '../../../convex/_generated/api'
import { PER_PERSON } from '../../../convex/lib/agents'
import { signIn, useAccount } from '../lib/account'
import { newLink } from '../lib/connect'
import { age } from '../lib/format'
import { useCopy, useNow, useTitle } from '../lib/hooks'

const APPS = {
  Claude: {
    steps: <>
      <li>Open <a href="https://claude.ai/customize/connectors" target="_blank" rel="noreferrer">Connectors</a> in Claude, on the web or in the desktop app.</li>
      <li>Press <b>Add</b>, then <b>Add custom connector</b>.</li>
      <li>Paste your link as the server URL and press <b>Continue</b>.</li>
      <li>Name it SOLSENSE. If it asks how to sign in, pick <b>No sign-in</b>. Press <b>Add</b>.</li>
    </>,
    note: 'Claude’s free plan allows one custom connector.',
  },
  ChatGPT: {
    steps: <>
      <li>Open <a href="https://chatgpt.com/plugins" target="_blank" rel="noreferrer">Plugins</a> in ChatGPT on the web.</li>
      <li>Press the plus button, then <b>Add custom MCP server</b>.</li>
      <li>Name it SOLSENSE, paste your link as the <b>Server URL</b>, and pick <b>No authentication</b>.</li>
      <li>Read ChatGPT’s warning and accept it, then press <b>Create as a plugin</b> and install it.</li>
      <li>In a chat, type @ and pick SOLSENSE.</li>
    </>,
    note: 'Some ChatGPT plans don’t have this.',
  },
  'Another app': {
    steps: <>
      <li>Find where your app adds a remote MCP server or connector.</li>
      <li>Paste your link as its address, with no sign-in. The transport is Streamable HTTP.</li>
    </>,
    note: 'In Claude Code: claude mcp add --transport http solsense, then your link.',
  },
} as const

export function Connect() {
  useTitle('Connect your AI | SOLSENSE')
  const { signedIn, synced } = useAccount()
  const now = useQuery(api.connector.mine, synced ? {} : 'skip')
  // A dropped connection shows what was there before, so a link that's only shown once doesn't vanish before it's copied.
  const last = useRef<typeof now>(undefined)
  if (!signedIn) last.current = undefined
  else if (now !== undefined) last.current = now
  const link = last.current
  return (
    <main className="connect">
      <header>
        <h1>Let your own AI run your agents</h1>
        <p>Ask Claude or ChatGPT to make a trading agent, see how it’s doing, or change its rules. It works in the chat you already use, and every agent trades <b>pretend money</b> at real prices.</p>
      </header>
      {!signedIn ? <section className="connect-link"><h2>Start with a private link</h2><p>Sign in, and you’ll get a link that joins your AI to your agents.</p><button className="btn primary" onClick={signIn}>Sign in to get your link</button></section>
        : link === undefined ? <section className="connect-link"><p className="note" role="status">Looking for your link…</p></section>
          : <Mine link={link} />}
      <Apps />
      <section className="connect-can" aria-labelledby="can">
        <h2 id="can">What your AI can do</h2>
        <ul className="can">
          <li>Make up to {PER_PERSON} agents, all with pretend money</li>
          <li>Check their trades and results, next to buying at random</li>
          <li>Change their rules, and stop or start them</li>
          <li>Read the tournament’s standings</li>
        </ul>
        <h3>What it can’t do</h3>
        <ul className="cannot">
          <li>Use real money, or see or reach any wallet</li>
          <li>Go LIVE, or change an agent that real money follows</li>
          <li>Delete an agent, or enter it in the tournament</li>
        </ul>
        <p>Want it to pick the coins itself? <Link to="/agents/bots">Give it a bot’s wallet instead</Link>.</p>
        <p className="fine">Your AI can get things wrong, and none of our strategies is proven to make money. What you type goes to the company that runs your AI, along with your agents’ results when it asks for them.</p>
      </section>
    </main>
  )
}

type Link = { createdAt: number; usedAt?: number; did: { at: number; text: string }[] }
function Mine({ link }: { link: Link | null }) {
  const on = useMutation(api.connector.on), off = useMutation(api.connector.off)
  const now = useNow(10_000)
  const [fresh, setFresh] = useState('')
  const [asking, setAsking] = useState<'' | 'new' | 'off'>('')
  const [busy, setBusy] = useState(false)
  const [problem, setProblem] = useState('')
  const act = async (work: () => Promise<void>) => {
    setBusy(true)
    setProblem('')
    try { await work(); setAsking('') }
    catch (e) { console.error('link not changed', e); setProblem('That didn’t work. Check your connection and try again.') }
    finally { setBusy(false) }
  }
  const make = () => act(async () => { const { link: url, hash } = await newLink(); await on({ hash }); setFresh(url) })
  const stop = () => act(async () => { await off({}); setFresh('') })
  return (
    <section className="connect-link" aria-labelledby="link">
      {fresh && link ? (
        <>
          <h2 id="link">Your link is ready</h2>
          <Copied value={fresh} />
          <p><b>Copy it now, because it’s only shown once.</b> Treat it like a password: anyone who has it can make and change your pretend agents.</p>
        </>
      ) : link ? (
        <>
          <h2 id="link">Your link is on</h2>
          <p>{link.usedAt ? `Your AI last used it ${age(link.usedAt, now)} ago.` : 'Your AI hasn’t used it yet.'} We can’t show it again. If you’ve lost it, make a new one.</p>
        </>
      ) : (
        <>
          <h2 id="link">Start with a private link</h2>
          <p>It joins your AI to your agents. You can switch it off whenever you like.</p>
          <button className="btn primary" disabled={busy} onClick={make}><Link2 size={16} />{busy ? 'Making it…' : 'Make my link'}</button>
        </>
      )}
      {link && (asking ? (
        <div className="connect-sure" role="group" aria-label="Are you sure?">
          <p>{asking === 'new' ? 'The link you have now will stop working.' : 'Your AI won’t reach your agents any more. The agents themselves carry on.'}</p>
          <button className="btn primary small" disabled={busy} onClick={asking === 'new' ? make : stop}>{asking === 'new' ? 'Make a new link' : 'Switch it off'}</button>
          <button className="btn small" disabled={busy} onClick={() => setAsking('')}>Keep it</button>
        </div>
      ) : (
        <div className="connect-do">
          <button className="btn small" onClick={() => setAsking('new')}><RefreshCw size={15} />New link</button>
          <button className="btn small" onClick={() => setAsking('off')}><Power size={15} />Switch off</button>
        </div>
      ))}
      {problem && <p className="problem" role="alert">{problem}</p>}
      {!!link?.did.length && <><h3>What your AI did</h3><ul className="connect-did">{link.did.map(d => <li key={d.at + d.text}><span>{d.text}</span><small>{age(d.at, now)} ago</small></li>)}</ul><Link to="/agents/crew#make">See your agents</Link></>}
    </section>
  )
}

function Copied({ value }: { value: string }) {
  const { copied, copy } = useCopy()
  return (
    <div className="connect-url">
      <code>{value}</code>
      <button className="btn primary" onClick={() => copy(value)}>{copied ? <Check size={16} /> : <Copy size={16} />}<span role="status">{copied ? 'Copied' : 'Copy link'}</span></button>
    </div>
  )
}

function Apps() {
  const [app, setApp] = useState<keyof typeof APPS>('Claude')
  return (
    <section className="connect-apps" aria-labelledby="add">
      <h2 id="add">Add it to your AI</h2>
      <div className="tabs" role="group" aria-label="Your AI">{(Object.keys(APPS) as (keyof typeof APPS)[]).map(a => <button key={a} className={a === app ? 'on' : ''} aria-pressed={a === app} onClick={() => setApp(a)}>{a}</button>)}</div>
      <ol>{APPS[app].steps}</ol>
      <p className="fine">{APPS[app].note}</p>
      <h3>Then try asking</h3>
      <ul className="connect-say">
        <li>“Show me the SOLSENSE strategies and how each has really done.”</li>
        <li>“Make me an agent called Night Owl that buys dips, with $10.”</li>
        <li>“How is Night Owl doing, and is it beating luck?”</li>
      </ul>
    </section>
  )
}
