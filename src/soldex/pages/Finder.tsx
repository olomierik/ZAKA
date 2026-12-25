// SOL Finder: how much SOL a wallet can claim back from its coin accounts. Anyone can check any address; claiming needs
// that wallet connected (lib/claim.ts does the checking and sending).
import { useAction, useQuery } from 'convex/react'
import { Check, Copy, Download, ExternalLink, Search, Share2 } from 'lucide-react'
import { useCallback, useEffect, useRef, useState } from 'react'
import { api } from '../../../convex/_generated/api'
import type { Found } from '../../../convex/lib/claim'
import { isAddress, SOL_MINT } from '../../../convex/lib/market'
import { openAccount, refused, signInBy, useAccount } from '../lib/account'
import { accounts } from '../lib/chain'
import { BUYBACK_PERCENT, canReceive, claim, ClaimError, endOf, FEE_PERCENT, FEE_WALLET, NO_SOL, outcome, rounds, SHARER_PERCENT, without, type Progress, type Result } from '../lib/claim'
import { detailFirst } from '../lib/direct'
import { compact, short, usd } from '../lib/format'
import { useCopy, usePoll, useTitle } from '../lib/hooks'
import { foundCard } from '../lib/shareCard'
import { linkOf, paid, useSharer } from '../lib/sharer'
import { useDid, useTried } from '../lib/visit'

const sol = (lamports: number) => (lamports / 1e9).toFixed(lamports >= 1e10 ? 2 : 4)

export function Finder() {
  useTitle('SOL Finder: claim back SOL from your wallet | SOLSENSE')
  const { wallet, signedIn } = useAccount()
  const look = useAction(api.wallet.claimable), token = useAction(api.market.token)
  const price = usePoll('sol-usd', async () => (await detailFirst(token({ mint: SOL_MINT }), SOL_MINT))?.price ?? 0, 60_000).data ?? 0
  const [text, setText] = useState('')
  const [checked, setChecked] = useState<{ address: string; found?: Found; error?: string } | null>(null)
  const [progress, setProgress] = useState<Progress | null>(null)
  const [result, setResult] = useState<(Result & { note?: string }) | null>(null)
  // Smaller requests, for a wallet that refused the usual ones.
  const [small, setSmall] = useState(false), [stuck, setStuck] = useState(false)
  const latest = useRef('')
  const did = useDid(), tried = useTried()
  // Set at once: the button only goes grey on the next redraw, and a second tap can come before it.
  const busy = useRef(false)

  const check = useCallback(async (raw: string) => {
    const address = raw.trim()
    latest.current = address
    setResult(null)
    if (!isAddress(address)) { setChecked({ address, error: 'That isn’t a Solana address. Check that all of it was copied.' }); return }
    setChecked({ address })
    try {
      const found = await look({ address })
      if (found) did('checked')
      if (latest.current === address) setChecked(found ? { address, found: without(found) } : { address, error: 'That isn’t a Solana address.' })
    } catch (e) {
      console.warn('wallet not checked', e)
      if (latest.current === address) setChecked({ address, error: 'Solana didn’t answer for this wallet. Wait a moment, then try again.' })
    }
  }, [look, did])

  // A connected wallet is checked by itself, once.
  const mine = wallet?.address ?? ''
  useEffect(() => { if (mine) { setText(mine); void check(mine) } }, [mine, check])

  // Every claim needs a little SOL first. A wallet with none is told before it presses anything.
  const [noSol, setNoSol] = useState(false)
  useEffect(() => {
    setNoSol(false)
    if (!mine || !checked?.found) return
    let live = true
    accounts([mine]).then(([a]) => { if (live) setNoSol(!a?.lamports) }, () => {})
    return () => { live = false }
  }, [mine, checked])

  const found = checked?.found
  const sharer = useSharer(checked?.address)
  const { gets, fee } = found ? outcome(found.claims, checked.address, small, !!sharer) : { gets: 0, fee: 0 }
  const money = (lamports: number) => (price > 0 ? usd((lamports / 1e9) * price) : null)
  const approvals = found ? rounds(found.claims, !!wallet?.signAll, small, !!sharer).length : 0

  const go = async () => {
    if (!wallet || !found || !checked || busy.current) return
    busy.current = true
    did('pressed')
    tried('started', wallet)
    setProgress({ step: 'checking', done: 0, of: approvals, lamports: 0 })
    const before = result
    setResult(null)
    setStuck(false)
    const { ended, ...r } = await claim(wallet, found.claims, setProgress, small, sharer)
    busy.current = false
    tried(endOf({ ...r, ended }, refused), wallet)
    setChecked({ address: checked.address, found: without(found) })
    if (ended) console.warn('claim stopped', ended)
    const note = ended ? (refused(ended) ? (r.lamports ? 'You stopped there. The rest is still yours to claim, below.' : 'You turned it down in your wallet. Nothing was claimed.') : ended instanceof ClaimError ? ended.message : 'Your wallet or Solana stopped it before it finished. You can claim the rest below.')
      : r.failed ? 'Solana turned the last request down, so we stopped there. Only a tiny network fee was spent on it. You can try again below.' : undefined
    setStuck(!!ended && !(ended instanceof ClaimError) && !small && !wallet.signAll)
    setProgress(null)
    setResult({ ...r, note, lamports: r.lamports + (before?.lamports ?? 0), fee: r.fee + (before?.fee ?? 0), signatures: [...r.signatures, ...(before?.signatures ?? [])] })
    // What's left, once Solana's nodes have caught up.
    if (r.signatures.length) setTimeout(() => { look({ address: checked.address }).then(f => { if (f && latest.current === checked.address) setChecked({ address: checked.address, found: without(f) }) }, () => {}) }, 7_000)
  }

  return (
    <main className="finder">
      <header>
        <h1>Find the SOL stuck in your wallet</h1>
        <p>Every coin you buy leaves a small SOL deposit in your wallet. Check how much you can claim back. Checking is free. If you claim, the fee is {FEE_PERCENT}%.</p>
      </header>
      <form className="finder-form" onSubmit={e => { e.preventDefault(); void check(text) }}>
        <label><Search size={17} aria-hidden /><span className="sr">Solana address</span><input value={text} spellCheck={false} autoComplete="off" autoCapitalize="off" placeholder="Paste any Solana address" disabled={!!progress} onChange={e => setText(e.target.value)} /></label>
        <button className="btn primary" disabled={!text.trim() || !!progress || (!!checked && !checked.found && !checked.error)}>Check</button>
      </form>
      {!mine && <p className="note">Or <button className="link" onClick={() => (signedIn ? openAccount(true) : signInBy({ by: 'wallet' }))}>connect your wallet</button> to check it and claim.</p>}

      {sharer && mine !== FEE_WALLET && <p className="note">You’re using {short(sharer)}’s link, so half of our fee goes to them. You pay the same either way.</p>}

      <div aria-live="polite">
        {checked?.error && <p className="problem">{checked.error}</p>}
        {checked && !checked.found && !checked.error && <p className="finder-wait" role="status"><i aria-hidden /> Reading {short(checked.address)}’s coin accounts…</p>}
        {result && result.lamports > 0 && <Claimed lamports={result.lamports} fee={result.fee} usd={money(result.lamports)} signature={result.signatures[0]} link={linkOf(mine)} />}
        {result?.note && <p className="problem">{result.note}</p>}
        {stuck && <p className="note">Did your wallet refuse it, or fail to show what it does? <button className="link" onClick={() => { setSmall(true); setStuck(false) }}>Use smaller requests</button>, which are easier for a wallet to check. If it still warns you, don’t approve it.</p>}
        {result && result.unsure.length > 0 && <p className="problem">Solana hasn’t confirmed {result.unsure.length === 1 ? 'one part' : `${result.unsure.length} parts`} yet, and {result.unsure.length === 1 ? 'it' : 'they'} may still go through. <a className="link" href={`https://solscan.io/tx/${result.unsure[0]}`} target="_blank" rel="noopener noreferrer">Look it up</a> before you claim again.</p>}
        {found && !(result && result.lamports > 0 && gets <= 0) && (gets > 0 ? (
          <section className="found" aria-label="What this wallet can claim">
            <p>{result?.lamports ? 'Still to claim' : `${short(checked.address)} would get`}</p>
            <strong>{sol(gets)} SOL</strong>
            {money(gets) && <p>about {money(gets)}, after all fees</p>}
            <dl className="facts">
              {found.empty.count > 0 && <div><dt>{compact(found.empty.count)} empty coin {found.empty.count === 1 ? 'account' : 'accounts'}, to close</dt><dd>{sol(found.empty.lamports)} SOL</dd></div>}
              {found.spare.count > 0 && <div><dt>Extra deposit on {compact(found.spare.count)} {found.spare.count === 1 ? 'coin' : 'coins'} you keep</dt><dd>{sol(found.spare.lamports)} SOL</dd></div>}
              <div><dt>The fee{fee > 0 && `, ${FEE_PERCENT}%`}</dt><dd>{fee > 0 ? `−${sol(fee)} SOL` : 'None: this is the wallet our fees go to'}</dd></div>
            </dl>
            {mine === checked.address ? (
              <>
                {noSol && !progress && <p className="problem">{NO_SOL}</p>}
                <button className="btn primary wide" disabled={!!progress} onClick={go}>{progress ? { checking: 'Checking with Solana…', signing: 'Approve in your wallet…', sending: 'Arriving in your wallet…' }[progress.step] + (progress.of > 1 ? ` (${progress.done + 1} of ${progress.of})` : '') : `Claim ${sol(gets)} SOL`}</button>
                {progress && progress.of > 1 && <p className="fine">{progress.lamports > 0 ? `${sol(progress.lamports)} SOL is back in your wallet so far. ` : ''}To stop, turn down the next request. What you’ve approved stays claimed.</p>}
                {found.empty.count + found.spare.count > found.claims.length && <p className="fine">That’s the first {found.claims.length.toLocaleString('en-US')}, the largest. Check again afterwards for the rest.</p>}
                {approvals > 1 && !progress && <p className="fine">{wallet?.signAll ? 'This takes a minute or two. Keep this page open.' : `Your wallet will ask you to approve ${approvals} times, one after another, about ${sol(gets / approvals)} SOL each. You can stop whenever you like.`}</p>}
              </>
            ) : mine ? <p className="fine">To claim, connect the wallet {short(checked.address)}. You’re using {short(mine)}.</p>
              : <button className="btn primary wide" onClick={() => signInBy({ by: 'wallet' })}>Connect this wallet to claim</button>}
          </section>
        ) : <p className="finder-none">Nothing to claim in {short(checked.address)}. {found.accounts ? 'Its coin accounts hold only the deposit Solana needs.' : 'It has no coin accounts.'}</p>)}
      </div>

      <Sharing mine={mine} connect={() => (signedIn ? openAccount(true) : signInBy({ by: 'wallet' }))} />

      <section className="finder-how">
        <h2>Where it comes from</h2>
        <dl>
          <div><dt>Empty accounts</dt><dd>When you sell all of a coin, its account stays open and keeps the deposit. Closing it returns everything. If you buy that coin again, a new deposit of about 0.0008 SOL is taken.</dd></div>
          <div><dt>Coins you still hold</dt><dd>Solana cut the deposit in September and December 2026. Accounts opened before then hold more than they need, and the extra can come out without touching your coins.</dd></div>
          <div><dt>The fee</dt><dd>{FEE_PERCENT}% of what you claim, taken inside each claim, so there’s nothing to pay if there’s nothing to claim. If you came through someone’s link, half of it goes to their wallet. {BUYBACK_PERCENT}% of what SOLSENSE keeps goes to buying SENSE, our token, and burning it. Your wallet will show our part going to <a className="link" href={`https://solscan.io/account/${FEE_WALLET}`} target="_blank" rel="noopener noreferrer">{short(FEE_WALLET)}</a>.</dd></div>
          <div><dt>How it stays safe</dt><dd>The SOL goes to your own wallet, and only the fee leaves it. Each claim is tried out on Solana first, and Solana won’t close an account that still has coins in it. Nobody needs your recovery phrase for this, and SOLSENSE will never ask for it.</dd></div>
        </dl>
      </section>
    </main>
  )
}

/** A wallet's own link, and what it has earned. */
function Sharing({ mine, connect }: { mine: string; connect: () => void }) {
  const earned = useQuery(api.stats.earned, mine ? { address: mine } : 'skip')
  const { copied, copy } = useCopy()
  const [able, setAble] = useState(true)
  useEffect(() => { setAble(true); if (mine) canReceive(mine).then(setAble, () => {}) }, [mine])
  // This page loads after the address changes, so the shell can't scroll to it.
  const here = useRef<HTMLElement>(null)
  useEffect(() => { if (location.hash === '#share') here.current?.scrollIntoView() }, [])
  const link = linkOf(mine)
  const words = `SOL Finder shows the SOL you can claim back from old coin accounts. Checking is free. If you claim through my link, I get ${SHARER_PERCENT}% of it.`
  return (
    <section className="finder-share" id="share" ref={here}>
      <h2>Share it and earn {SHARER_PERCENT}%</h2>
      <p>When someone claims through your link, half of our fee goes to your wallet, in the same transaction. If they claim 0.1 SOL, you get 0.0025. They pay the same as without your link.</p>
      {!mine ? <button className="btn" onClick={connect}>Connect a wallet to get your link</button>
        : mine === FEE_WALLET ? <p className="fine">This is the wallet our fees go to, so it already gets the whole fee. Connect another wallet to get a link.</p> : (
          <>
            <button className="address" onClick={() => copy(link)}><span>{link.replace('https://', '')}</span>{copied ? <Check size={14} className="up" /> : <Copy size={14} />}<span className="sr" role="status">{copied ? 'Copied' : 'Copy your link'}</span></button>
            <div className="share">
              <button className="btn primary" onClick={() => copy(link)}>{copied ? 'Copied' : 'Copy link'}</button>
              <a className="btn" href={`https://x.com/intent/post?text=${encodeURIComponent(words)}&url=${encodeURIComponent(link)}`} target="_blank" rel="noopener noreferrer">Post on X</a>
            </div>
            {!able && <p className="problem">Put a little SOL in this wallet first. Solana won’t deliver small amounts to an empty one, so your link can’t pay you yet.</p>}
            <p className="fine">{earned && earned.claims > 0 ? `Your link has earned ${paid(earned.lamports)} from ${earned.claims.toLocaleString('en-US')} ${earned.claims === 1 ? 'claim' : 'claims'}.` : 'Your link hasn’t earned anything yet.'} New claims show here within a few minutes.</p>
          </>
        )}
    </section>
  )
}

function Claimed({ lamports, fee, usd: worth, signature, link }: { lamports: number; fee: number; usd: string | null; signature?: string; link: string }) {
  const [card, setCard] = useState<{ url: string; file: File } | null>(null)
  const amount = sol(lamports)
  useEffect(() => {
    let live = true, url = ''
    foundCard(amount, worth).then(b => { if (live) { url = URL.createObjectURL(b); setCard({ url, file: new File([b], 'sol-found.png', { type: 'image/png' }) }) } }, e => console.warn('no picture', e))
    return () => { live = false; if (url) URL.revokeObjectURL(url) }
    // The picture keeps the price it was made with.
  }, [amount])
  const words = `I found ${amount} SOL stuck in my wallet. Check yours${link.includes('?ref=') ? ` (I get ${SHARER_PERCENT}% if you claim through my link)` : ''}:`
  const canShare = !!card && !!navigator.canShare?.({ files: [card.file] })
  return (
    <section className="found claimed" aria-label="Claimed">
      <p>Back in your wallet</p>
      <strong>{amount} SOL</strong>
      {fee > 0 && <p>after the fee of {sol(fee)} SOL</p>}
      {signature && <p><a className="link" href={`https://solscan.io/tx/${signature}`} target="_blank" rel="noopener noreferrer">See it on Solscan <ExternalLink size={12} /></a></p>}
      {card && <img src={card.url} width={1200} height={630} alt={`A picture saying: I found ${amount} SOL in my wallet`} />}
      <div className="share">
        {canShare && <button className="btn primary" onClick={() => navigator.share({ files: [card.file], text: `${words} ${link}` }).catch(() => {})}><Share2 size={16} /> Share</button>}
        <a className="btn" href={`https://x.com/intent/post?text=${encodeURIComponent(words)}&url=${encodeURIComponent(link)}`} target="_blank" rel="noopener noreferrer">Post on X</a>
        {card && <a className="btn" href={card.url} download="sol-found.png"><Download size={16} /> Save picture</a>}
      </div>
    </section>
  )
}
