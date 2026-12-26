// The agents' characters. The five of the crew each have a body made for their job; the ones people make are put together
// from the same parts, picked by a number, so an agent always looks the same.
import type { ReactNode } from 'react'

export type Who = 'scout' | 'guard' | 'analyst' | 'risk' | 'trader'
export const CREW: { who: Who; name: string; role: string; job: string; never: string }[] = [
  { who: 'scout', name: 'Iris', role: 'Scout', job: 'Finds the busiest graduated coins', never: 'Never picks a coin to buy' },
  { who: 'guard', name: 'Bastion', role: 'Guard', job: 'Refuses the dangerous ones', never: 'Never lets one through for a high score' },
  { who: 'analyst', name: 'Sigma', role: 'Analyst', job: 'Scores what’s left out of 100', never: 'Never decides how much to spend' },
  { who: 'risk', name: 'Keel', role: 'Risk Manager', job: 'Sets the size, or says no', never: 'Never goes past an agent’s limits' },
  { who: 'trader', name: 'Volt', role: 'Trader', job: 'Buys, watches and sells', never: 'Never buys without the Risk Manager’s yes' },
]

/** The seven on the desk, in the order a trade passes through them. */
export const SEVEN: { face: Who | 'regime' | 'allocator'; name: string; job: string }[] = [
  { face: 'scout', name: 'Ingest', job: 'Reads the prices' }, { face: 'guard', name: 'Safety Guard', job: 'Refuses what isn’t safe' },
  { face: 'regime', name: 'Regime', job: 'Says what mood it’s in' }, { face: 'analyst', name: 'Strategy', job: 'Looks for a trade' },
  { face: 'risk', name: 'Risk', job: 'Sets the size, or says no' }, { face: 'trader', name: 'Execution', job: 'Buys and sells' },
  { face: 'allocator', name: 'Allocator', job: 'Backs what’s been working' },
]

const Frame = ({ size, busy, tone, children }: { size: number; busy?: boolean; tone: string; children: ReactNode }) => (
  <svg className={`bot ${busy ? 'busy' : ''}`} style={{ '--bot': tone } as React.CSSProperties} width={size} height={size} viewBox="0 0 120 120" fill="none" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
    {children}
  </svg>
)
const shell = { fill: 'var(--raise)', stroke: 'var(--line-2)', strokeWidth: 3 }
const lit = { stroke: 'var(--bot)', strokeWidth: 4 }

/** One of the crew. `busy` while it's doing something real. */
export function Bot({ who, size = 112, busy }: { who: Who | 'regime' | 'allocator'; size?: number; busy?: boolean }) {
  if (who === 'scout') return (
    <Frame size={size} busy={busy} tone="#5bb8ff">
      {/* One great eye, and a dish that sweeps. */}
      <path d="M60 26V14" {...shell} /><g className="bot-dish"><path d="M44 16a18 10 0 0 0 32 0" {...lit} /></g>
      <circle cx="60" cy="64" r="36" {...shell} />
      <circle cx="60" cy="64" r="24" fill="var(--bg)" stroke="var(--bot)" strokeWidth="3" />
      <g className="bot-look"><circle cx="60" cy="64" r="11" fill="var(--bot)" /><circle cx="64" cy="60" r="3.5" fill="#fff" /></g>
      <path className="bot-sweep" d="M60 64L82 54A24 24 0 0 1 83.500 68Z" fill="var(--bot)" opacity=".28" />
      <path d="M38 104h44" {...shell} />
    </Frame>
  )
  if (who === 'guard') return (
    <Frame size={size} busy={busy} tone="#b79bff">
      {/* A shield with a slit to look through, and a gate that drops. */}
      <path d="M60 12L100 26V58c0 26-17 41-40 50C37 99 20 84 20 58V26Z" {...shell} />
      <path d="M60 24L89 34V58c0 19-12 30-29 38" stroke="var(--line-2)" strokeWidth="2" />
      <rect x="34" y="44" width="52" height="15" rx="7" fill="var(--bg)" stroke="var(--bot)" strokeWidth="3" />
      <g className="bot-look"><circle cx="50" cy="51.500" r="3.800" fill="var(--bot)" /><circle cx="70" cy="51.500" r="3.800" fill="var(--bot)" /></g>
      <g className="bot-gate"><path d="M46 70v14M60 70v18M74 70v14" {...lit} /></g>
    </Frame>
  )
  if (who === 'analyst') return (
    <Frame size={size} busy={busy} tone="#ffc53d">
      {/* A screen for a face, drawing what it thinks. */}
      <path d="M40 98l-6 10M80 98l6 10" {...shell} />
      <rect x="16" y="22" width="88" height="76" rx="10" {...shell} />
      <rect x="25" y="31" width="70" height="58" rx="4" fill="var(--bg)" />
      <circle cx="46" cy="46" r="4" fill="var(--bot)" /><circle cx="74" cy="46" r="4" fill="var(--bot)" />
      <path className="bot-draw" d="M32 76l12-8 10 6 12-15 9 7 13-12" pathLength="1" {...lit} />
    </Frame>
  )
  if (who === 'regime') return (
    <Frame size={size} busy={busy} tone="#6fd8d0">
      {/* A barometer: a round glass with the weather in it. */}
      <circle cx="60" cy="58" r="44" {...shell} /><circle cx="60" cy="58" r="33" fill="var(--bg)" />
      <circle cx="49" cy="50" r="4" fill="var(--bot)" /><circle cx="71" cy="50" r="4" fill="var(--bot)" />
      <path className="bot-draw" d="M34 68q8.500-10 17 0t17 0 17 0" pathLength="1" {...lit} />
      <path d="M44 108h32" {...shell} />
    </Frame>
  )
  if (who === 'allocator') return (
    <Frame size={size} busy={busy} tone="#a9d65c">
      {/* A pair of scales that never quite rests. */}
      <circle cx="60" cy="30" r="17" {...shell} /><circle cx="54" cy="29" r="3.500" fill="var(--bot)" /><circle cx="66" cy="29" r="3.500" fill="var(--bot)" />
      <path d="M60 47v53M40 102h40" {...shell} />
      <g className="bot-needle"><path d="M24 60L96 56" {...lit} /><path d="M12 80a12 9 0 0 0 24 0ZM84 76a12 9 0 0 0 24 0Z" fill="var(--bot)" /><path d="M24 60v18M96 56v18" stroke="var(--bot)" strokeWidth="2" /></g>
    </Frame>
  )
  if (who === 'risk') return (
    <Frame size={size} busy={busy} tone="#ff9d6b">
      {/* A gauge: the needle is its mind. */}
      <path d="M14 78a46 46 0 0 1 92 0v16a8 8 0 0 1-8 8H22a8 8 0 0 1-8-8Z" {...shell} />
      <path d="M28 76a32 32 0 0 1 64 0" stroke="var(--line-2)" strokeWidth="7" />
      <path d="M28 76a32 32 0 0 1 16-27.700" stroke="var(--bot)" strokeWidth="7" />
      <g className="bot-needle"><path d="M60 76L42 57" {...lit} /></g><circle cx="60" cy="76" r="6" fill="var(--bot)" />
      <path d="M46 91h28" stroke="var(--mute)" strokeWidth="4" />
    </Frame>
  )
  return (
    <Frame size={size} busy={busy} tone="#ff7fb0">
      {/* Built for speed: a visor and a bolt. */}
      <path d="M60 10l42 25v50L60 110 18 85V35Z" {...shell} />
      <path d="M32 46h56l-6 15H38Z" fill="var(--bg)" stroke="var(--bot)" strokeWidth="3" />
      <g className="bot-look"><path d="M46 53h9M65 53h9" stroke="var(--bot)" strokeWidth="4.500" /></g>
      <path className="bot-bolt" d="M64 66L50 83h10l-4 15 15-19H61Z" fill="var(--bot)" />
    </Frame>
  )
}

const TONES = ['#5bb8ff', '#b79bff', '#ffc53d', '#ff9d6b', '#ff7fb0', '#6fd8d0']
const HEADS = [
  <circle key="h" cx="60" cy="62" r="42" {...shell} />,
  <rect key="h" x="20" y="24" width="80" height="78" rx="16" {...shell} />,
  <path key="h" d="M60 16l40 23v46L60 108 20 85V39Z" {...shell} />,
  <path key="h" d="M24 44a36 30 0 0 1 72 0v42a14 14 0 0 1-14 14H38a14 14 0 0 1-14-14Z" {...shell} />,
]
const EYES = [
  <g key="e"><circle cx="46" cy="58" r="7" fill="var(--bot)" /><circle cx="74" cy="58" r="7" fill="var(--bot)" /></g>,
  <path key="e" d="M38 58h44" stroke="var(--bot)" strokeWidth="10" />,
  <g key="e"><circle cx="60" cy="58" r="14" fill="var(--bg)" stroke="var(--bot)" strokeWidth="4" /><circle cx="60" cy="58" r="6" fill="var(--bot)" /></g>,
  <path key="e" d="M39 61l7-7 7 7M67 61l7-7 7 7" {...lit} />,
  <g key="e"><rect x="38" y="52" width="14" height="12" rx="2" fill="var(--bot)" /><rect x="68" y="52" width="14" height="12" rx="2" fill="var(--bot)" /></g>,
]
const MOUTHS = [<path key="m" d="M48 82h24" {...lit} />, <path key="m" d="M46 80q14 11 28 0" {...lit} />, <path key="m" d="M46 84l7-6 7 6 7-6 7 6" {...lit} />, <path key="m" d="M52 78v8M60 78v8M68 78v8" {...lit} />]
const TOPS = [<path key="t" d="M60 20V8" {...lit} />, <path key="t" d="M42 24L36 10M78 24l6-14" {...lit} />, <path key="t" d="M50 14h20" {...lit} />, null]

/** An agent somebody made. 1,000 looks at most, one for each number. */
export function Face({ n, size = 44, busy }: { n: number; size?: number; busy?: boolean }) {
  const pick = <T,>(list: T[], by: number) => list[Math.floor(n / by) % list.length]
  return <Frame size={size} busy={busy} tone={pick(TONES, 1)}>{pick(TOPS, 7)}{pick(HEADS, 3)}<g className="bot-look">{pick(EYES, 5)}</g>{pick(MOUTHS, 11)}</Frame>
}
