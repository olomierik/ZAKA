// The account corner and the account window. Signing in, wallet approvals and key export happen in Privy's own windows.
import { KeyRound, LogOut, Plus, UserRound, X } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import { addWallet, exportKey, openAccount, pickWallet, reconnect, refused, signIn, signOut, useAccount, wasSignedIn } from '../lib/account'
import { short } from '../lib/format'
import { Address } from './Bits'

export function AccountButton() {
  const { ready, failed, signedIn, wallet, asked } = useAccount()
  // Someone who was signed in last time sees a pause here, not an offer to sign in again.
  if (!ready && !failed && !asked && wasSignedIn()) return <span className="account-wait" aria-hidden />
  if (!signedIn) return <button className="btn small primary" disabled={asked} onClick={signIn}><UserRound size={15} /> <span>{asked ? 'Opening…' : 'Sign in'}</span></button>
  return wallet
    ? <button className="btn small wallet-on" onClick={() => openAccount(true)} aria-label={`Account, wallet ${short(wallet.address)}`}><img src={wallet.icon} alt="" width={16} height={16} /> <span>{short(wallet.address)}</span></button>
    : <button className="btn small" onClick={() => openAccount(true)}><UserRound size={15} /> <span>Account</span></button>
}

export function AccountWindow() {
  const { signedIn, email, wallets, wallet, open } = useAccount()
  const box = useRef<HTMLDialogElement>(null)
  const [error, setError] = useState('')
  useEffect(() => {
    if (open) { setError(''); box.current?.showModal() } else box.current?.close()
  }, [open])

  const takeKey = async (address: string) => {
    setError('')
    // Privy's window can't draw over an open dialog, so this one closes first.
    try { await exportKey(address, () => openAccount(false)) }
    catch (e) { if (!refused(e)) { console.warn('key not exported', e); setError(e instanceof Error ? e.message : 'The key wasn’t exported. Try again.') } }
  }

  return (
    <dialog ref={box} className="window" aria-labelledby="account-h" onClose={() => openAccount(false)} onClick={e => { if (e.target === e.currentTarget) openAccount(false) }}>
      <div className="window-body">
        <header><h2 id="account-h">{signedIn ? 'Your account' : 'Sign-in didn’t load'}</h2><button className="icon-btn" aria-label="Close" onClick={() => openAccount(false)}><X size={17} /></button></header>
        {!signedIn ? (
          <>
            <p>Check your connection, turn off any ad blocker for this site, and load the page again.</p>
            <button className="btn primary wide" onClick={() => location.reload()}>Load again</button>
          </>
        ) : (
          <>
            {email && <p>Signed in as {email}.</p>}
            {wallet ? (
              <>
                {wallets.length > 1 && (
                  <div className="wallet-list" role="group" aria-label="Wallet to trade with">
                    {wallets.map(w => <button key={w.address} className="btn wide wallet-pick" aria-pressed={w.address === wallet.address} onClick={() => pickWallet(w.address)}><img src={w.icon} alt="" width={22} height={22} /> <span>{w.name}</span> <small>{short(w.address)}</small></button>)}
                  </div>
                )}
                <p>{wallet.made ? 'To start trading, send SOL to your wallet’s address on the Solana network:' : `Trading with ${wallet.name}:`}</p>
                <Address value={wallet.address} full />
                {wallet.made && (
                  <>
                    <button className="btn wide" onClick={() => takeKey(wallet.address)}><KeyRound size={15} /> Export private key</button>
                    <p className="fine">The key lets you use this wallet in Phantom or another app, and keep a backup. Anyone who has it can take your coins, and SOLSENSE never sees it.</p>
                  </>
                )}
              </>
            ) : (
              <>
                <p>Your wallet isn’t connected. Unlock it, then connect it again.</p>
                <button className="btn primary wide" onClick={reconnect}>Connect your wallet</button>
              </>
            )}
            <button className="btn wide" onClick={addWallet}><Plus size={15} /> Add another wallet</button>
            <button className="btn wide" onClick={() => signOut().catch(e => console.warn('sign-out failed', e))}><LogOut size={15} /> Sign out</button>
            {error && <p className="problem" role="alert">{error}</p>}
          </>
        )}
      </div>
    </dialog>
  )
}
