// Backing up a wallet ArcSense made for someone (Privy keeps its key), and getting back into it. The key itself only ever
// shows in Privy's own window.
import { Check, KeyRound, MailCheck, Plus } from 'lucide-react'
import { useState } from 'react'
import { Address } from '../components/Bits'
import { addWallet, canExport, exportKey, openAccount, refused, signIn, signInAgain, useAccount } from '../lib/account'
import { useNow, useTitle } from '../lib/hooks'

export function Backup() {
  useTitle('Back up your wallet | SOLSENSE Wallet')
  const { signedIn, restoring, email, wallets } = useAccount()
  // Looked at again as time passes, so the button locks itself when the five minutes are over.
  useNow(5_000)
  const fresh = canExport()
  const [busy, setBusy] = useState(false)
  const [problem, setProblem] = useState('')
  const [done, setDone] = useState(false)
  const act = async (work: () => Promise<void>, after?: () => void) => {
    setBusy(true)
    setProblem('')
    try { await work(); after?.() }
    catch (e) { if (!refused(e)) { console.warn('backup step failed', e); setProblem(e instanceof Error && e.message ? e.message : 'That didn’t work. Try again.') } }
    finally { setBusy(false) }
  }
  if (restoring) return <main className="coin coin-wait" role="status" aria-label="Loading your wallet"><span /><span /></main>
  if (!signedIn) {
    return (
      <main className="empty">
        <h1>Get back into your wallet</h1>
        <p>Sign in with the same email you used before. Your wallet and coins come back with it, on any phone or computer.</p>
        <button className="btn primary" onClick={signIn}>Sign in</button>
        {problem && <p className="problem" role="alert">{problem}</p>}
      </main>
    )
  }
  // An app wallet appears a moment after sign-in; a person's own only once it's unlocked.
  if (!wallets.length) {
    return (
      <main className="empty">
        <h1>Loading your wallet</h1>
        <p role="status">This takes a few seconds. If you use Phantom or another wallet of your own, unlock it and connect it from your account.</p>
        <button className="btn" onClick={() => openAccount(true)}>See your account</button>
      </main>
    )
  }
  const made = wallets.filter(w => w.made)
  if (!made.length) {
    return (
      <main className="empty">
        <h1>Your wallet keeps its own backup</h1>
        <p>You use your own wallet here, so its private key and recovery phrase are in that wallet’s app, such as Phantom or Solflare. ArcSense never has them.</p>
        <button className="btn" onClick={() => openAccount(true)}>See your account</button>
      </main>
    )
  }
  return (
    <main className="backup">
      <h1>Back up your wallet</h1>
      <p>Your private key is the one thing that opens this wallet without ArcSense. Save it somewhere safe, and you can always reach your coins.</p>
      {made.map(w => (
        <section key={w.address} className="backup-key" aria-label="Private key">
          {made.length > 1 && <h2>{w.name}</h2>}
          <Address value={w.address} full />
          {fresh ? (
            <>
              <button className="btn primary" disabled={busy} onClick={() => act(() => exportKey(w.address), () => setDone(true))}><KeyRound size={16} /> {busy ? 'Opening…' : 'Show my private key'}</button>
              <p className="fine">A window opens where you can copy it. This button works for five minutes after you sign in.</p>
            </>
          ) : (
            <>
              <button className="btn primary" disabled={busy} onClick={() => act(signInAgain)}><MailCheck size={16} /> {busy ? 'One moment…' : 'Confirm it’s you'}</button>
              <p className="fine">{email ? <>We’ll sign you out and send a code to <b>{email}</b>. Enter it, and you can copy your key.</> : 'We’ll sign you out and ask you to sign in again. Then you can copy your key.'}</p>
            </>
          )}
          {problem && <p className="problem" role="alert">{problem}</p>}
          {done && <p className="backup-done" role="status"><Check size={16} /> If you copied it, save it on paper or in a password manager, then copy something else so it isn’t left on your clipboard.</p>}
        </section>
      ))}
      <p className="backup-warn">Anyone with this key can take everything in the wallet. Never send it to anyone or type it into a website. ArcSense will never ask for it.</p>
      <h2>Getting your wallet back</h2>
      <dl className="backup-ways">
        <div><dt>You lost your phone or cleared your browser</dt><dd>Sign in here with {email ? <b>{email}</b> : 'the same account'}. Nothing else is needed.</dd></div>
        <div><dt>You want it in Phantom or Solflare</dt><dd>In that app, add a wallet, choose to import a private key, and paste it. It’s the same wallet, with the same coins.</dd></div>
        <div>
          <dt>You lost your email</dt>
          <dd>Only your saved key can open the wallet, unless you added another way in. You can add one now: connect a wallet you already have, and signing in with it opens this account too.</dd>
          <button className="btn small" onClick={addWallet}><Plus size={15} /> Add another way in</button>
        </div>
      </dl>
    </main>
  )
}
