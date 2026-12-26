/** Live workbook chrome: the ticker, formula bar and sheet tabs read this. */
export type DeskHud = {
  symbol: string
  price: number
  change: number
  equity: number
  gatePassed: boolean
  agents: number
  formula: string
}

const empty: DeskHud = {
  symbol: 'BTC/USD',
  price: 0,
  change: 0,
  equity: 10_000,
  gatePassed: false,
  agents: 7,
  formula: 'Size = Equity × min(25%, 0.5% / daily range) · ProofGate = [PF ≥ 1.2 ∧ DD < 20% ∧ Δ_luck > 0]',
}

let hud: DeskHud = empty
const listeners = new Set<() => void>()

export function getDeskHud() { return hud }

export function setDeskHud(next: Partial<DeskHud>) {
  hud = { ...hud, ...next }
  for (const fn of listeners) fn()
}

export function subscribeDeskHud(fn: () => void) {
  listeners.add(fn)
  return () => { listeners.delete(fn) }
}

export const DESK_FORMULA = empty.formula
