import { Check, Copy, Star } from 'lucide-react'
import { useState } from 'react'
import { percent, short, tone } from '../lib/format'
import { useCopy } from '../lib/hooks'
import { useWatchlist } from '../lib/session'

/** The mark: an S made of a signal wave, with a sun in each curve. The same drawing as brand/solsense-mark.svg. */
export function Mark({ size = 26 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="116 116 792 792" fill="var(--sun)" aria-hidden>
      <g transform="translate(512 512) rotate(-45) scale(-1.05 1.05)">
        <path d="M-419 0A236 236 0 0 1 53 0A130 130 0 0 0 313 0H419A236 236 0 0 1 -53 0A130 130 0 0 0 -313 0Z" />
        <circle cx="-183" r="72" />
        <circle cx="183" r="72" />
      </g>
    </svg>
  )
}

export function Icon({ src, symbol, size = 28 }: { src?: string; symbol: string; size?: number }) {
  const [bad, setBad] = useState('')
  const style = { width: size, height: size }
  if (!src || bad === src) return <span className="coin-icon blank" style={style} aria-hidden>{symbol.slice(0, 1).toUpperCase()}</span>
  return <img className="coin-icon" style={style} src={src} alt="" loading="lazy" referrerPolicy="no-referrer" onError={() => setBad(src)} />
}

export const Change = ({ n }: { n: number }) => <span className={tone(n)}>{percent(n)}</span>

export function StarButton({ mint, name }: { mint: string; name: string }) {
  const { has, toggle } = useWatchlist()
  const on = has(mint)
  return (
    <button
      className={'star' + (on ? ' on' : '')}
      aria-pressed={on}
      aria-label={on ? `Remove ${name} from your watchlist` : `Add ${name} to your watchlist`}
      onClick={e => { e.stopPropagation(); toggle(mint) }}
    >
      <Star size={16} fill={on ? 'currentColor' : 'none'} />
    </button>
  )
}

export function Address({ value, full }: { value: string; full?: boolean }) {
  const { copied, copy } = useCopy()
  return (
    <button className="address" onClick={() => copy(value)} title={value}>
      <span>{full ? value : short(value)}</span>
      {copied ? <Check size={14} className="up" /> : <Copy size={14} />}
      <span className="sr" role="status">{copied ? 'Copied' : 'Copy address'}</span>
    </button>
  )
}

/** Buys against sells, as one split bar. */
export function Pressure({ buys, sells }: { buys: number; sells: number }) {
  const total = buys + sells
  if (!total) return <span className="pressure" aria-hidden />
  return <span className="pressure" aria-hidden><i style={{ width: `${(buys / total) * 100}%` }} /></span>
}
