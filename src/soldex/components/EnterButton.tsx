import { useMutation } from 'convex/react'
import { useState } from 'react'
import { api } from '../../../convex/_generated/api'
import type { Id } from '../../../convex/_generated/dataModel'

/** Enters an agent, here and on its own page. */
export function EnterButton({ id, name, label = 'Enter' }: { id: Id<'agents'>; name: string; label?: string }) {
  const enter = useMutation(api.tournament.enter)
  const [busy, setBusy] = useState(false)
  const [problem, setProblem] = useState('')
  const go = async () => {
    setBusy(true)
    setProblem('')
    try { setProblem((await enter({ agent: id })).problem ?? '') }
    catch (e) { console.error('not entered', e); setProblem('It wasn’t entered. Check your connection and try again.') }
    finally { setBusy(false) }
  }
  return <><button className="btn primary small" disabled={busy} onClick={go} aria-label={`Enter ${name} in the tournament`}>{busy ? 'Entering…' : label}</button>{problem && <p className="problem" role="alert">{problem}</p>}</>
}
