// The account corner, the first sign-in window and the account window. Privy does the signing in itself, wallet approvals
// and key export, in its own windows.
import { ArrowUpRight, Bot, KeyRound, LogOut, Mail, Plus, UserRound, Wallet, X } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import { Link } from 'react-router-dom'
import { addWallet, openAccount, pickWallet, reconnect, signIn, signInBy, signOut, stopSigning, useAccount } from '../lib/account'
import { short } from '../lib/format'
import { Address, Mark } from './Bits'

/** Shows at once, while Privy is still downloading. Whatever is chosen here is handed to Privy, which finishes it. */
export function SignInWindow() {
  const { signing, failed } = useAccount()
  const box = useRef<HTMLDialogElement>(null)
  const [email, setEmail] = useState('')
  const [slow, setSlow] = useState(false)
  const waiting = signing === 'waiting'
  useEffect(() => {
    if (signing) { if (!box.current?.open) box.current?.showModal() } else box.current?.close()
  }, [signing])
  useEffect(() => {
    setSlow(false)
    if (!waiting) return
    const timer = setTimeout(() => setSlow(true), 12_000)
    return () => clearTimeout(timer)
  }, [waiting])
  return (
    <dialog ref={box} className="window sign-in" aria-labelledby="sign-in-h" onClose={stopSigning} onClick={e => { if (e.target === e.currentTarget) stopSigning() }}>
      <div className="window-body">
        <button className="icon-btn" aria-label="Close" onClick={stopSigning}><X size={17} /></button>
        <Mark size={56} />
        <h2 id="sign-in-h">Sign in to SOLSENSE</h2>
        {failed ? (
          <>
            <p role="alert">Sign-in didn’t load. Check your connection, turn off any ad blocker for this site, and load the page again.</p>
            <button className="btn primary wide" onClick={() => location.reload()}>Load again</button>
          </>
        ) : waiting ? (
          <p role="status" className="sign-in-wait"><i aria-hidden /> {slow ? 'Your connection is slow. Still opening secure sign-in…' : 'Opening secure sign-in…'}</p>
        ) : (
          <>
            <p>New to Solana? Use your email and we’ll make you a wallet.</p>
            <form onSubmit={e => { e.preventDefault(); signInBy({ by: 'email', email: email.trim() }) }}>
              <label><Mail size={17} aria-hidden /><span className="sr">Email</span><input type="email" required autoComplete="email" placeholder="your@email.com" value={email} onChange={e => setEmail(e.target.value)} /></label>
              <button className="btn primary wide">Continue with email</button>
            </form>
            <button className="btn wide" onClick={() => signInBy({ by: 'wallet' })}><Wallet size={16} /> Continue with a wallet</button>
            <p className="fine">By signing in you agree to the <Link to="/terms" onClick={stopSigning}>Terms</Link> and <Link to="/privacy" onClick={stopSigning}>Privacy policy</Link>. Sign-in is protected by Privy.</p>
          </>
        )}
      </div>
    </dialog>
  )
}

export function AccountButton() {
  const { signedIn, wallet, restoring } = useAccount()
  // Someone who was signed in last time sees a pause here, not an offer to sign in again.
  if (restoring) return <span className="account-wait" role="status" aria-label="Loading your account" />
  if (!signedIn) {
    return (
      <>
        <button className="btn small" onClick={signIn}>Sign in</button>
        <button className="btn small primary" onClick={() => signInBy({ by: 'wallet' })}><Wallet size={15} /> <span>Connect<i> wallet</i></span></button>
      </>
    )
  }
  return wallet
    ? <button className="btn small wallet-on" onClick={() => openAccount(true)} aria-label={`Account, wallet ${short(wallet.address)}`}><img src={wallet.icon} alt="" width={16} height={16} /> <span>{short(wallet.address)}</span></button>
    : <button className="btn small" onClick={() => openAccount(true)}><UserRound size={15} /> <span>Account</span></button>
}

export function AccountWindow() {
  const { signedIn, email, wallets, wallet, open } = useAccount()
  const box = useRef<HTMLDialogElement>(null)
  useEffect(() => {
    if (open && signedIn) { if (!box.current?.open) box.current?.showModal() } else box.current?.close()
  }, [open, signedIn])

  return (
    <dialog ref={box} className="window" aria-labelledby="account-h" onClose={() => openAccount(false)} onClick={e => { if (e.target === e.currentTarget) openAccount(false) }}>
      <div className="window-body">
        <header><h2 id="account-h">Your account</h2><button className="icon-btn" aria-label="Close" onClick={() => openAccount(false)}><X size={17} /></button></header>
        {signedIn && (
          <>
            {email && <p>Signed in as {email}.</p>}
            {wallet ? (
              <>
                {wallets.filter(w => !w.trading).length > 1 && (
                  <div className="wallet-list" role="group" aria-label="Wallet to trade with">
                    {wallets.filter(w => !w.trading).map(w => <button key={w.address} className="btn wide wallet-pick" aria-pressed={w.address === wallet.address} onClick={() => pickWallet(w.address)}><img src={w.icon} alt="" width={22} height={22} /> <span>{w.name}</span> <small>{short(w.address)}</small></button>)}
                  </div>
                )}
                <p>{wallet.made ? 'To start trading, send SOL to your wallet’s address on the Solana network:' : `Trading with ${wallet.name}:`}</p>
                <Address value={wallet.address} full />
                <Link className="btn primary wide" to="/withdraw" onClick={() => openAccount(false)}><ArrowUpRight size={16} /> Send</Link>
                {wallets.some(w => w.trading) && <Link className="btn wide" to="/agents/crew" onClick={() => openAccount(false)}><Bot size={15} /> Agents’ trading wallet</Link>}
                {wallets.some(w => w.made) && <Link className="btn wide" to="/wallet/backup" onClick={() => openAccount(false)}><KeyRound size={15} /> Back up or export key</Link>}
              </>
            ) : (
              <>
                <p>Your wallet isn’t connected. Unlock it, then connect it again.</p>
                <button className="btn primary wide" onClick={reconnect}>Connect your wallet</button>
              </>
            )}
            <button className="btn wide" onClick={addWallet}><Plus size={15} /> Add another wallet</button>
            <button className="btn wide" onClick={() => signOut().catch(e => console.warn('sign-out failed', e))}><LogOut size={15} /> Sign out</button>
          </>
        )}
      </div>
    </dialog>
  )
}
