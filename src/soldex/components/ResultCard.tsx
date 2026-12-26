// An agent's tournament result as a picture to share. It shows losses as plainly as gains, says the money is pretend, and
// puts luck's result beside it.
import { Download, Share2 } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import { nth, type Row } from '../../../convex/lib/tournament'
import { STRATEGY_NAMES } from '../../../convex/lib/agents'
import { agentCard } from '../lib/shareCard'
import { days, signed, TOURNAMENT_LINK } from '../lib/tournament'
import { Face } from './AgentFace'

export type Result = { row: Row; from: number; to: number; done: boolean; luck?: number; placed: number }
export function ResultCard({ result: { row, from, to, done, luck, placed } }: { result: Result }) {
  const face = useRef<HTMLSpanElement>(null)
  const [card, setCard] = useState<{ url: string; file: File } | null>(null)
  const place = row.place ? `${nth(row.place)} of ${placed}${done ? '' : ' so far'}` : done ? 'No place' : 'No place yet'
  const facts = [place, `${row.trades} trade${row.trades === 1 ? '' : 's'}`, STRATEGY_NAMES[row.strategy]].join(', ')
  const key = JSON.stringify([row.name, row.face, row.percent, facts, luck, from, to])
  useEffect(() => {
    let live = true, url = ''
    const svg = face.current?.querySelector('svg')
    agentCard({ name: row.name, face: svg ? svg.outerHTML : '', percent: signed(row.percent), up: row.percent > 0 ? true : row.percent < 0 ? false : null, facts, days: days(from, to), luck: luck === undefined ? null : signed(luck) })
      .then(b => { if (live) { url = URL.createObjectURL(b); setCard({ url, file: new File([b], 'solsense-tournament.png', { type: 'image/png' }) }) } }, e => console.warn('no picture', e))
    return () => { live = false; if (url) URL.revokeObjectURL(url) }
  }, [key])
  const words = `My trading agent ${row.name} ${done ? 'finished' : 'is'} ${row.percent > 0 ? 'up' : row.percent < 0 ? 'down' : 'at'} ${Math.abs(row.percent).toFixed(1)}% in the ArcSense tournament${row.place ? `, ${nth(row.place)} of ${placed}` : ''}. Pretend money, real Solana prices. Think yours would do better?`
  const canShare = !!card && !!navigator.canShare?.({ files: [card.file] })
  return (
    <div className="result-card">
      <span ref={face} hidden><Face n={row.face} size={300} /></span>
      {card ? <img src={card.url} width={1200} height={630} alt={`${row.name}: ${signed(row.percent)}. ${facts}. ${days(from, to)}. Pretend money.`} /> : <span className="result-wait" role="status">Drawing your card…</span>}
      <div className="share">
        {canShare && <button className="btn primary" onClick={() => navigator.share({ files: [card.file], text: `${words} ${TOURNAMENT_LINK}` }).catch(() => {})}><Share2 size={16} />Share card</button>}
        {card && <a className={canShare ? 'btn' : 'btn primary'} href={card.url} download="solsense-tournament.png"><Download size={16} />Save card</a>}
        <a className="btn" href={`https://x.com/intent/post?text=${encodeURIComponent(words)}&url=${encodeURIComponent(TOURNAMENT_LINK)}`} target="_blank" rel="noopener noreferrer">Post on X</a>
      </div>
      <p className="fine">X can’t take the picture from here. Save the card first, then add it to your post.</p>
    </div>
  )
}
