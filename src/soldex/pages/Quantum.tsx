// The quantum-safe key: make it, back it up, link it to the wallet on Solana, sign with it, and check anyone's.
import { useAction, useQuery } from 'convex/react'
import { Check, Download, ExternalLink, Search } from 'lucide-react'
import { useCallback, useEffect, useRef, useState } from 'react'
import { api } from '../../../convex/_generated/api'
import { isAddress } from '../../../convex/lib/market'
import type { QuantumKey } from '../../../convex/lib/quantum'
import { openAccount, refused, signInBy, useAccount } from '../lib/account'
import { age, short } from '../lib/format'
import { useCopy, useNow, useTitle } from '../lib/hooks'
import { backupOf, checkProof, link, LINK_FEE, makeKey, QuantumError, readBackup, sign, type Checked, type Key, type Step } from '../lib/quantum'

const STEPS: Record<Step, string> = { checking: 'Checking with Solana…', signing: 'Approve in your wallet…', sending: 'Linking on Solana…' }
const words = (e: unknown, other: string) => (e instanceof QuantumError ? e.message : other)
const save = (name: string, text: string) => {
  const url = URL.createObjectURL(new Blob([text], { type: 'text/plain' })), a = document.createElement('a')
  a.href = url
  a.download = name
  a.click()
  setTimeout(() => URL.revokeObjectURL(url), 5_000)
}
const Tx = ({ signature }: { signature: string }) => <a className="link" href={`https://solscan.io/tx/${signature}`} target="_blank" rel="noopener noreferrer">See it on Solscan <ExternalLink size={12} /></a>

export function Quantum() {
  useTitle('Quantum-safe key | SOLSENSE Wallet')
  const wallets = useQuery(api.quantum.count, {})
  return (
    <main className="finder quantum">
      <header>
        <h1>A quantum-safe key for your wallet</h1>
        <p>Powerful quantum computers could one day forge the signatures Solana wallets use today. Make a second key built to resist them, and link it to your wallet on Solana now.</p>
        {!!wallets && <p className="fine">{wallets.toLocaleString('en-US')} {wallets === 1 ? 'wallet has' : 'wallets have'} linked one here.</p>}
      </header>
      <Make />
      <section className="quantum-truth">
        <h2>What it does today</h2>
        <ul>
          <li><b>It does:</b> prove, on Solana’s public record, that this key was yours on this date, and sign messages that a quantum computer shouldn’t be able to forge.</li>
          <li><b>It doesn’t protect your coins yet.</b> Your wallet’s ordinary key still controls them. Only Solana itself can change that.</li>
          <li><b>What’s coming:</b> Solana’s developers aim to let wallets register keys like this by 31 March 2027. Yours follows the format they’ve published. If that changes, you may need to register again.</li>
        </ul>
      </section>
      <SignOne />
      <CheckOne />
      <LookUp />
      <section className="finder-how">
        <h2>How it works</h2>
        <dl>
          <div><dt>The key</dt><dd>ML-DSA-44, a signature the US standards institute NIST approved for the quantum age. Your browser makes it from 32 random bytes. They never leave your device, and ArcSense can’t recover them.</dd></div>
          <div><dt>What goes on Solana</dt><dd>A short code computed from your key and your wallet’s address, in a memo your wallet signs. It costs about {(LINK_FEE / 1e9).toFixed(6)} SOL in network fees. ArcSense charges nothing.</dd></div>
          <div><dt>What to know</dt><dd>The signature code is open source and gives NIST’s published answers in our tests, but nobody independent has audited it or this page. Your newest link counts.</dd></div>
        </dl>
      </section>
    </main>
  )
}

function Make() {
  const { wallet, signedIn } = useAccount()
  const keysOf = useAction(api.quantum.keysOf)
  const mine = wallet?.address ?? '', now = useNow()
  const [linked, setLinked] = useState<QuantumKey[] | null>(null)
  const [key, setKey] = useState<Key | null>(null)
  const [saved, setSaved] = useState(false), [sure, setSure] = useState(false)
  const [busy, setBusy] = useState<Step | 'making' | null>(null)
  const [problem, setProblem] = useState(''), [done, setDone] = useState('')
  const { copied, copy } = useCopy()
  const running = useRef(false)

  const look = useCallback(async () => { if (mine) setLinked(await keysOf({ address: mine })) }, [mine, keysOf])
  useEffect(() => { setLinked(null); setKey(null); setDone(''); setProblem(''); look().catch(e => console.warn('linked keys not read', e)) }, [look])
  // An unlinked key exists only on this page.
  useEffect(() => {
    if (!key || done) return
    const ask = (e: BeforeUnloadEvent) => e.preventDefault()
    addEventListener('beforeunload', ask)
    return () => removeEventListener('beforeunload', ask)
  }, [key, done])

  const make = async () => {
    setProblem(''); setDone(''); setSaved(false); setSure(false); setBusy('making')
    try { setKey(await makeKey(mine)) } catch (e) { console.warn('no key', e); setProblem(words(e, 'This browser couldn’t make the key. Update it, or try another one.')) } finally { setBusy(null) }
  }
  const go = async () => {
    if (!wallet || !key || running.current) return
    running.current = true
    setProblem('')
    try {
      setDone(await link(wallet, key, setBusy))
      // Solana's nodes can take a few seconds to list it.
      for (const wait of [3_000, 6_000, 12_000]) setTimeout(() => { look().catch(() => {}) }, wait)
    } catch (e) {
      console.warn('not linked', e)
      setProblem(refused(e) ? 'You turned it down in your wallet. Nothing was sent.' : words(e, 'It stopped before your wallet or Solana finished. Look below before trying again.'))
    } finally { running.current = false; setBusy(null) }
  }

  if (!mine) return <section className="found"><p>Connect the wallet you want to link a key to.</p><button className="btn primary" onClick={() => (signedIn ? openAccount(true) : signInBy({ by: 'wallet' }))}>Connect wallet</button></section>
  const newest = linked?.[0]
  return (
    <section className="found" aria-label="Your quantum-safe key">
      {newest && !key && <p className="quantum-on"><Check size={18} className="up" /> <span>{short(mine)} linked a quantum-safe key {age(newest.at, now)} ago. <Tx signature={newest.signature} /></span></p>}
      {done ? (
        <>
          <p className="quantum-on"><Check size={18} className="up" /> <span>Your key is linked to {short(mine)} on Solana. <Tx signature={done} /></span></p>
          <p className="fine">Keep the backup safe. Without it, the link can’t be used.</p>
        </>
      ) : !key ? (
        <>
          {!newest && <p>This makes a new key for {short(mine)}. You’ll save a backup, then link it with one approval.</p>}
          <button className={newest ? 'btn' : 'btn primary wide'} disabled={!!busy} onClick={make}>{busy ? 'Making your key…' : newest ? 'Replace it with a new key' : 'Make my key'}</button>
        </>
      ) : (
        <ol className="quantum-steps">
          <li>
            <h3>Save your backup</h3>
            <p>This is the only copy. If you lose it, nobody can bring it back. Anyone who gets it can sign as your key.</p>
            <div className="share">
              <button className="btn primary" onClick={() => { save(`quantum-key-${mine.slice(0, 6)}.txt`, backupOf(key)); setSaved(true) }}><Download size={16} /> Download backup</button>
              <button className="btn" onClick={() => { copy(backupOf(key)); setSaved(true) }}>{copied ? 'Copied' : 'Copy it instead'}</button>
            </div>
            <label className="quantum-sure"><input type="checkbox" checked={sure} disabled={!saved || !!busy} onChange={e => setSure(e.target.checked)} /> I’ve saved the backup and opened it to check</label>
          </li>
          <li>
            <h3>Link it to {short(mine)}</h3>
            <p>Your wallet signs a memo. No coins move, and it costs about {(LINK_FEE / 1e9).toFixed(6)} SOL in network fees.</p>
            <button className="btn primary wide" disabled={!sure || !!busy} onClick={go}>{busy && busy !== 'making' ? STEPS[busy] : 'Link my key on Solana'}</button>
          </li>
        </ol>
      )}
      {problem && <p className="problem" role="alert">{problem}</p>}
    </section>
  )
}

function SignOne() {
  const [key, setKey] = useState<Key | null>(null), [text, setText] = useState(''), [proof, setProof] = useState(''), [problem, setProblem] = useState('')
  const { copied, copy } = useCopy()
  const open = async (file?: File) => {
    if (!file) return
    setProblem(''); setProof('')
    try { setKey(await readBackup(await file.text())) } catch (e) { setKey(null); setProblem(words(e, 'That file couldn’t be read.')) }
  }
  return (
    <section className="finder-share">
      <h2>Sign a message with your key</h2>
      <p>Prove something came from you, such as a new address or an announcement. Open your backup first; it stays in your browser.</p>
      <label className="field"><span>Your backup file</span><input type="file" accept=".txt,text/plain" onChange={e => void open(e.target.files?.[0])} /></label>
      {key && (
        <>
          <label className="field"><span>Message from {short(key.wallet)}</span><textarea rows={3} value={text} onChange={e => { setText(e.target.value); setProof('') }} /></label>
          <button className="btn primary" disabled={!text.trim()} onClick={() => sign(key, text).then(p => { setProof(p); setProblem('') }, e => setProblem(words(e, 'It couldn’t be signed. Try again.')))}>Sign</button>
        </>
      )}
      {proof && (
        <>
          <p>Signed. The signature is 2,420 bytes, against 64 for an ordinary Solana one, so send it as a file.</p>
          <div className="share"><button className="btn primary" onClick={() => save('signed-message.json', proof)}><Download size={16} /> Download</button><button className="btn" onClick={() => copy(proof)}>{copied ? 'Copied' : 'Copy'}</button></div>
        </>
      )}
      {problem && <p className="problem" role="alert">{problem}</p>}
    </section>
  )
}

function CheckOne() {
  const keysOf = useAction(api.quantum.keysOf)
  const [text, setText] = useState(''), [busy, setBusy] = useState(false), [problem, setProblem] = useState('')
  const [result, setResult] = useState<{ checked: Checked; linked: 'newest' | 'older' | 'no' } | null>(null)
  const check = async (raw: string) => {
    setProblem(''); setResult(null); setBusy(true)
    try {
      const checked = await checkProof(raw)
      const keys = checked.ok ? await keysOf({ address: checked.wallet }) : []
      setResult({ checked, linked: keys[0]?.root === checked.root ? 'newest' : keys.some(k => k.root === checked.root) ? 'older' : 'no' })
    } catch (e) { setProblem(words(e, 'Solana didn’t answer, so the wallet’s link couldn’t be checked. Try again.')) } finally { setBusy(false) }
  }
  return (
    <section className="finder-share">
      <h2>Check a signed message</h2>
      <label className="field"><span>Paste it, or open the file</span><textarea rows={3} spellCheck={false} value={text} onChange={e => { setText(e.target.value); setResult(null) }} /></label>
      <label className="field"><span className="sr">Signed message file</span><input type="file" accept=".json,application/json,text/plain" onChange={e => { const f = e.target.files?.[0]; if (f) f.text().then(t => { setText(t); void check(t) }, () => setProblem('That file couldn’t be read.')) }} /></label>
      <button className="btn" disabled={!text.trim() || busy} onClick={() => check(text)}>{busy ? 'Checking…' : 'Check'}</button>
      <div aria-live="polite">
        {problem && <p className="problem">{problem}</p>}
        {result && (!result.checked.ok ? <p className="problem">This signature is not valid. The message, wallet or key was changed after signing.</p>
          : result.linked === 'no' ? <p className="problem">The signature fits this key, but {short(result.checked.wallet)} never linked the key on Solana. Don’t treat it as that wallet’s message.</p>
          : (
            <>
              <p className={result.linked === 'newest' ? 'success' : 'problem'}>{result.linked === 'newest' ? `Valid. Signed with the key ${short(result.checked.wallet)} linked on Solana.` : `Signed with a key ${short(result.checked.wallet)} has since replaced.`}</p>
              <p className="to-address"><span>From wallet</span><code>{result.checked.wallet}</code></p>
              <blockquote>{result.checked.message}</blockquote>
            </>
          ))}
      </div>
    </section>
  )
}

function LookUp() {
  const keysOf = useAction(api.quantum.keysOf), now = useNow()
  const [text, setText] = useState(''), [state, setState] = useState<{ address: string; keys?: QuantumKey[]; error?: string } | null>(null)
  const look = async () => {
    const address = text.trim()
    if (!isAddress(address)) { setState({ address, error: 'That isn’t a Solana address. Check that all of it was copied.' }); return }
    setState({ address })
    try { setState({ address, keys: await keysOf({ address }) }) } catch { setState({ address, error: 'Solana didn’t answer. Wait a moment, then try again.' }) }
  }
  return (
    <section className="finder-share">
      <h2>Look up any wallet</h2>
      <form className="finder-form" onSubmit={e => { e.preventDefault(); void look() }}>
        <label><Search size={17} aria-hidden /><span className="sr">Solana address</span><input value={text} spellCheck={false} autoComplete="off" autoCapitalize="off" placeholder="Paste a Solana address" onChange={e => setText(e.target.value)} /></label>
        <button className="btn" disabled={!text.trim() || (!!state && !state.keys && !state.error)}>Look up</button>
      </form>
      <div aria-live="polite">
        {state?.error && <p className="problem">{state.error}</p>}
        {state && !state.keys && !state.error && <p role="status">Reading Solana…</p>}
        {state?.keys && (state.keys.length ? <p className="quantum-on"><Check size={18} className="up" /> <span>{short(state.address)} linked a quantum-safe key {age(state.keys[0].at, now)} ago. <Tx signature={state.keys[0].signature} /></span></p> : <p>{short(state.address)} hasn’t linked one here.</p>)}
      </div>
    </section>
  )
}
