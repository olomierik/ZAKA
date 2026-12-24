import { LogOut, Wallet as WalletIcon, X } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import { short } from '../lib/format'
import { broken, onPhone, phantomLink, refused, useWallet } from '../lib/wallet'
import { Address } from './Bits'

export function WalletButton() {
  const { signer, icon, choose } = useWallet()
  return signer ? (
    <button className="btn small wallet-on" onClick={() => choose(true)} aria-label={`Wallet ${short(signer.address)}`}><img src={icon} alt="" width={16} height={16} /> <span>{short(signer.address)}</span></button>
  ) : (
    <button className="btn small primary" onClick={() => choose(true)}><WalletIcon size={15} /> <span>Connect<i> wallet</i></span></button>
  )
}

export function WalletWindow() {
  const { wallets, signer, name, choosing, choose, connect, disconnect } = useWallet()
  const box = useRef<HTMLDialogElement>(null)
  const [busy, setBusy] = useState('')
  const [error, setError] = useState('')
  useEffect(() => {
    if (choosing) { setError(''); box.current?.showModal() } else box.current?.close()
  }, [choosing])

  const pick = async (wallet: string) => {
    setBusy(wallet)
    setError('')
    try { await connect(wallet); choose(false) }
    catch (e) {
      console.warn('wallet not connected', wallet, e)
      setError(refused(e) ? 'You closed the wallet’s window. Pick it again to connect.'
        : broken(e) ? `${wallet} reported a fault of its own. Close and reopen your browser, unlock ${wallet}, and try again. If it still fails, pick another wallet.`
        : `${wallet} didn’t connect. Open it, check it’s unlocked, and try again.`)
    }
    finally { setBusy('') }
  }

  return (
    <dialog ref={box} className="window" aria-labelledby="wallet-h" onClose={() => choose(false)} onClick={e => { if (e.target === e.currentTarget) choose(false) }}>
      <div className="window-body">
        <header><h2 id="wallet-h">{signer ? 'Your wallet' : 'Connect a wallet'}</h2><button className="icon-btn" aria-label="Close" onClick={() => choose(false)}><X size={17} /></button></header>
        {signer ? (
          <>
            <p>Connected with {name}.</p>
            <Address value={signer.address} full />
            <button className="btn wide" onClick={() => { disconnect(); choose(false) }}><LogOut size={15} /> Disconnect</button>
          </>
        ) : (
          <>
            {wallets.map(w => (
              <button key={w.name} className="btn wide wallet-pick" disabled={!!busy} onClick={() => pick(w.name)}><img src={w.icon} alt="" width={22} height={22} /> {busy === w.name ? `Waiting for ${w.name}…` : w.name}</button>
            ))}
            {!wallets.length && (onPhone() ? (
              <><p>On a phone, open SOLSENSE inside your wallet app’s browser.</p><a className="btn primary wide" href={phantomLink()}>Open in Phantom</a></>
            ) : (
              <><p>There’s no Solana wallet in this browser. Install one, then reload this page.</p><div className="row"><a className="btn" href="https://phantom.app/download" target="_blank" rel="noopener noreferrer">Phantom</a><a className="btn" href="https://solflare.com/download" target="_blank" rel="noopener noreferrer">Solflare</a><a className="btn" href="https://backpack.app/download" target="_blank" rel="noopener noreferrer">Backpack</a></div></>
            ))}
            {error && <p className="problem" role="alert">{error}</p>}
            <p className="fine">Connecting shares your address only. Every trade still needs your approval in the wallet.</p>
          </>
        )}
      </div>
    </dialog>
  )
}
