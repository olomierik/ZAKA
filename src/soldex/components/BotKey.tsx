// The key to one outside bot's pretend wallet: shown once, ready to copy, with working examples for a program and for an AI app.
import { useMutation } from 'convex/react'
import { Check, Copy, KeyRound } from 'lucide-react'
import { useState } from 'react'
import { api } from '../../../convex/_generated/api'
import type { Id } from '../../../convex/_generated/dataModel'
import { newBotKey, type BotKey as Key } from '../lib/connect'
import { useCopy } from '../lib/hooks'

export function CopyBox({ value, label = 'Copy', block }: { value: string; label?: string; block?: boolean }) {
  const { copied, copy } = useCopy()
  return (
    <div className={'connect-url' + (block ? ' code' : '')}>
      {block ? <pre tabIndex={0}><code>{value}</code></pre> : <code>{value}</code>}
      <button className={block ? 'btn small' : 'btn primary'} onClick={() => copy(value)}>{copied ? <Check size={16} /> : <Copy size={16} />}<span role="status">{copied ? 'Copied' : label}</span></button>
    </div>
  )
}

/** A key nobody can see again once this page is gone. */
export function ShownKey({ made }: { made: Key }) {
  return (
    <div className="bot-key">
      <h3>For a program</h3>
      <CopyBox value={made.key} label="Copy key" />
      <h3>For an AI app, like Claude or ChatGPT</h3>
      <CopyBox value={made.link} label="Copy link" />
      <p><b>Copy what you need now, because it’s only shown once.</b> Treat it like a password: anyone who has it can trade this pretend wallet. It can’t reach anything else.</p>
    </div>
  )
}

/** On the bot's own page, for its owner. */
export function NewKey({ id }: { id: Id<'agents'> }) {
  const change = useMutation(api.bots.newKey)
  const [made, setMade] = useState<Key | null>(null)
  const [sure, setSure] = useState(false)
  const [busy, setBusy] = useState(false)
  const [problem, setProblem] = useState('')
  const make = async () => {
    setBusy(true)
    setProblem('')
    try {
      const key = await newBotKey(), r = await change({ id, hash: key.hash })
      if (r.problem) setProblem(r.problem)
      else { setMade(key); setSure(false) }
    } catch (e) { console.error('key not changed', e); setProblem('That didn’t work. Check your connection and try again.') }
    finally { setBusy(false) }
  }
  return (
    <div className="bot-new-key">
      {made ? <ShownKey made={made} /> : sure ? (
        <div className="connect-sure" role="group" aria-label="Are you sure?">
          <p>The key your bot uses now will stop working. Its wallet and record stay.</p>
          <button className="btn primary small" disabled={busy} onClick={() => void make()}>{busy ? 'Making it…' : 'Make a new key'}</button>
          <button className="btn small" disabled={busy} onClick={() => setSure(false)}>Keep the old one</button>
        </div>
      ) : <button className="btn small" onClick={() => setSure(true)}><KeyRound size={15} />Lost its key?</button>}
      {problem && <p className="problem" role="alert">{problem}</p>}
    </div>
  )
}
