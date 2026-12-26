// Checks on a coin, read by the visitor's own browser from Solana and Jupiter: what its creator can still do, who holds
// it, and how many coins its creator has launched before.
import { Check, TriangleAlert } from 'lucide-react'
import { readCurves } from '../../../api/_solCore'
import type { Detail } from '../../../convex/lib/market'
import { curveName } from '../../../convex/lib/launch'
import { Link } from 'react-router-dom'
import type { Mint } from '../lib/chain'
import { compact } from '../lib/format'
import { usePoll } from '../lib/hooks'
import { dangers } from './Trade'

export type Audit = { holders: number; top: number | null; launches: number | null; creatorShare: number | null }

export function toAudit(raw: unknown, mint: string): Audit | null {
  const t = (Array.isArray(raw) ? raw : []).find(x => (x as { id?: string })?.id === mint) as { holderCount?: number; audit?: Record<string, unknown> } | undefined
  if (!t) return null
  const n = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) ? v : null)
  return { holders: n(t.holderCount) ?? 0, top: n(t.audit?.topHoldersPercentage), launches: n(t.audit?.devMints), creatorShare: n(t.audit?.devBalancePercentage) }
}

/** One line per check: true passes, false is a warning. */
export function checksOf(m: Mint | undefined, a: Audit | null | undefined): { ok: boolean; text: string }[] {
  const out: { ok: boolean; text: string }[] = []
  if (m) {
    const bad = dangers(m)
    bad.forEach(d => out.push({ ok: false, text: d.charAt(0).toUpperCase() + d.slice(1) }))
    if (!bad.length) out.push({ ok: true, text: 'Its creator can’t freeze or take your coins' })
    out.push(m.mintAuthority ? { ok: false, text: 'Its creator can still make more coins' } : { ok: true, text: 'No more coins can be made' })
    if (m.risky.includes('transfer-fee')) out.push({ ok: false, text: 'Its creator can charge a fee on every transfer' })
    if (m.risky.includes('transfer-hook')) out.push({ ok: false, text: 'Every transfer runs extra code its creator chose' })
  }
  if (a) {
    if (a.top !== null) out.push({ ok: a.top < 30, text: `The largest holders have ${a.top.toFixed(0)}%` })
    if (a.creatorShare !== null && a.creatorShare >= 5) out.push({ ok: false, text: `Its creator holds ${a.creatorShare.toFixed(0)}%` })
    if (a.launches !== null && a.launches > 0) out.push({ ok: a.launches < 5, text: a.launches === 1 ? 'Its creator’s first coin' : `Its creator has launched ${compact(a.launches)} coins` })
  }
  return out
}

export function Safety({ t, mint, mintError }: { t: Detail; mint: Mint | undefined; mintError: boolean }) {
  const audit = usePoll(t.mint, async () => {
    const res = await fetch(`https://api.jup.ag/tokens/v2/search?query=${t.mint}`, { signal: AbortSignal.timeout(10_000) })
    if (!res.ok) throw new Error(`Jupiter answered ${res.status}`)
    return toAudit(await res.json(), t.mint)
  }, 60_000)
  const checks = checksOf(mint, audit.data)
  return (
    <section className="panel" aria-labelledby="safety-h">
      <h2 id="safety-h">Safety checks</h2>
      {checks.length > 0 && <ul className="checks">{checks.map(c => <li key={c.text} className={c.ok ? '' : 'bad'}>{c.ok ? <Check size={15} className="up" aria-label="Passed" /> : <TriangleAlert size={15} aria-label="Warning" />}{c.text}</li>)}</ul>}
      {!checks.length && <p className="fine">{mintError && audit.error ? 'The checks didn’t load, so treat this coin as unchecked.' : 'Checking this coin…'}</p>}
      {!!audit.data?.holders && <dl className="facts"><div><dt>Holders</dt><dd>{compact(audit.data.holders)}</dd></div></dl>}
      <Link className="btn small wide" to={`/check/solana/${t.mint}`}>Run the full coin check</Link>
      <p className="fine">Passing these checks doesn’t make a coin safe. Its price can still go to zero.</p>
    </section>
  )
}

/** How far a coin still on its launch curve is from graduating, read from Solana. */
export function CurveBar({ t }: { t: Detail }) {
  const on = !!curveName(t.dex) && !!t.pair
  const { data } = usePoll(`curve:${on ? t.pair : ''}`, async () => (on ? (await readCurves([{ address: t.mint, pool: t.pair }], ['https://solana-rpc.publicnode.com'], new Map())).get(t.mint) ?? null : null), 15_000)
  if (!on || !data) return null
  return (
    <div className="curve">
      <span>{data.graduated ? 'Graduated: moving to its new pool' : 'On its launch curve'}</span><b>{data.progress.toFixed(1)}%</b>
      <progress max={100} value={data.progress} aria-label="Progress to graduating" />
    </div>
  )
}
