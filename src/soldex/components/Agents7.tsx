// The seven agents on the terminal: each says what it makes of the pair on screen, in the order a trade passes through them.
import { useEffect, useState } from 'react'
import type { Brief } from '../../core/terminal'
import { Bot, SEVEN } from './AgentFace'

const STEP = 330
const still = () => matchMedia('(prefers-reduced-motion: reduce)').matches

export function Agents7({ symbol, brief, problem }: { symbol: string; brief: Brief | null; problem?: string }) {
  // They answer one after another when a pair is opened, not each time a price moves.
  const [turn, setTurn] = useState(0), ready = !!brief
  useEffect(() => {
    if (!ready) { setTurn(-1); return }
    if (still()) { setTurn(7); return }
    let n = 0
    setTurn(0)
    const timer = setInterval(() => { setTurn(++n); if (n >= 7) clearInterval(timer) }, STEP)
    return () => clearInterval(timer)
  }, [symbol, ready])
  const done = !!brief && turn >= 7
  return (
    <>
      <ol className="term-seven">
        {SEVEN.map((a, k) => {
          const said = brief && k <= turn ? brief.said[k] : null
          return (
            <li key={a.name} className={`${said ? said.state : 'waiting'}${k === turn || done && k === brief!.by ? ' on' : ''}`}>
              <Bot who={a.face} size={46} busy={k === turn} />
              <div><b>{a.name}</b><small>{a.job}</small><p>{said ? said.text : '…'}</p></div>
            </li>
          )
        })}
      </ol>
      <p className={`term-verdict ${done ? brief!.tone : ''}`} role="status">{problem ?? (done ? brief!.verdict : 'The agents are looking…')}</p>
    </>
  )
}
