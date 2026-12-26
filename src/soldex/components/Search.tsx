import { useAction } from 'convex/react'
import { Search as SearchIcon, X } from 'lucide-react'
import { useEffect, useId, useRef, useState, type KeyboardEvent } from 'react'
import { useNavigate } from 'react-router-dom'
import { api } from '../../../convex/_generated/api'
import type { Row } from '../../../convex/lib/market'
import { price, usd } from '../lib/format'
import { Change, Icon } from './Bits'

/** Any Solana coin by name, symbol or address. "/" focuses it from anywhere. */
export function Search({ hero }: { hero?: boolean }) {
  const search = useAction(api.market.search)
  const navigate = useNavigate()
  const id = useId()
  const input = useRef<HTMLInputElement>(null)
  const [q, setQ] = useState('')
  const [open, setOpen] = useState(false)
  const [at, setAt] = useState(0)
  const [found, setFound] = useState<{ q: string; rows: Row[]; error?: boolean } | null>(null)
  const text = q.trim()

  useEffect(() => {
    if (text.length < 2) return
    let live = true
    const timer = setTimeout(() => {
      search({ q: text }).then(
        rows => { if (live) { setFound({ q: text, rows }); setAt(0) } },
        () => { if (live) setFound({ q: text, rows: [], error: true }) },
      )
    }, 220)
    return () => { live = false; clearTimeout(timer) }
  }, [text, search])

  useEffect(() => {
    const key = (e: globalThis.KeyboardEvent) => {
      const el = e.target as HTMLElement
      if (e.key !== '/' || e.ctrlKey || e.metaKey || e.altKey || el.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(el.tagName)) return
      e.preventDefault()
      input.current?.focus()
    }
    window.addEventListener('keydown', key)
    return () => window.removeEventListener('keydown', key)
  }, [])

  const rows = text.length >= 2 && found ? found.rows : []
  const waiting = found?.q !== text
  const go = (r: Row) => { setOpen(false); setQ(''); input.current?.blur(); navigate(`/token/${r.mint}`) }
  const keys = (e: KeyboardEvent) => {
    if (e.key === 'Escape') { setOpen(false); input.current?.blur() }
    if (e.key === 'ArrowDown' && rows.length) { e.preventDefault(); setAt(a => (a + 1) % rows.length) }
    if (e.key === 'ArrowUp' && rows.length) { e.preventDefault(); setAt(a => (a - 1 + rows.length) % rows.length) }
    // Not while results for older text are still showing: Enter would open the wrong coin.
    if (e.key === 'Enter' && rows[at] && !waiting) go(rows[at])
  }
  const showing = open && text.length >= 2

  return (
    <div className={'search' + (hero ? ' hero-search' : '')} onBlur={e => { if (!e.currentTarget.contains(e.relatedTarget)) setOpen(false) }}>
      <SearchIcon size={16} aria-hidden />
      <input
        ref={input} value={q} placeholder="Search a coin or paste an address" spellCheck={false} autoComplete="off"
        role="combobox" aria-label="Search Robinhood Chain coins" aria-expanded={showing} aria-controls={id} aria-activedescendant={showing && rows[at] ? `${id}-${at}` : undefined}
        onChange={e => { setQ(e.target.value); setOpen(true) }} onFocus={() => setOpen(true)} onKeyDown={keys}
      />
      {q ? <button className="icon-btn" aria-label="Clear search" onClick={() => { setQ(''); input.current?.focus() }}><X size={15} /></button> : <kbd>/</kbd>}
      {showing && (
        <div className="results" id={id} role="listbox" aria-label="Coins" aria-busy={waiting}>
          {rows.map((r, i) => (
            <div key={r.mint} id={`${id}-${i}`} role="option" aria-selected={i === at} className="result" onMouseEnter={() => setAt(i)} onMouseDown={e => e.preventDefault()} onClick={() => go(r)}>
              <Icon src={r.icon} symbol={r.symbol} />
              <span className="result-name"><b>{r.symbol}</b><small>{r.name}</small></span>
              <span className="result-num"><b>{price(r.price)}</b><small>{usd(r.liquidity)} liquidity</small></span>
              <span className="result-change"><Change n={r.change.h24} /></span>
            </div>
          ))}
          {!rows.length && <p className="note">{waiting ? 'Searching…' : found?.error ? 'Search didn’t answer. Try again in a moment.' : `No Solana coin matches “${text}”.`}</p>}
        </div>
      )}
    </div>
  )
}
