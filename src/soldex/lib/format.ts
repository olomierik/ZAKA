const SUB = '₀₁₂₃₄₅₆₇₈₉'

/** Prices from $90,000 to $0.0₅431: a run of zeros after the point is counted in small digits. */
export function price(n: number): string {
  if (!Number.isFinite(n) || n <= 0) return '–'
  if (n >= 1000) return '$' + n.toLocaleString('en-US', { maximumFractionDigits: 0 })
  if (n >= 1) return '$' + n.toFixed(2)
  if (n >= 0.01) return '$' + n.toFixed(4)
  const [mantissa, exp] = n.toExponential(3).split('e')
  const zeros = -Number(exp) - 1
  const digits = mantissa.replace('.', '').replace(/0+$/, '').padEnd(3, '0')
  if (zeros < 4) return '$0.' + '0'.repeat(zeros) + digits
  return '$0.0' + [...String(zeros)].map(d => SUB[Number(d)]).join('') + digits
}

export function compact(n: number): string {
  if (!Number.isFinite(n)) return '–'
  const a = Math.abs(n)
  for (const [size, unit] of [[1e9, 'B'], [1e6, 'M'], [1e3, 'K']] as const) {
    // 999,960 is 1M, not 1000K.
    if (a >= size * 0.9995) {
      const v = n / size
      return v.toFixed(Math.abs(v) >= 99.95 ? 0 : Math.abs(v) >= 9.995 ? 1 : 2) + unit
    }
  }
  return a >= 10 || Number.isInteger(n) ? n.toFixed(0) : n.toFixed(2)
}

export const usd = (n: number) => (n > 0 ? '$' + compact(n) : '–')

export function percent(n: number): string {
  if (!Number.isFinite(n)) return '–'
  const a = Math.abs(n)
  // Past 100,000% the exact figure says nothing more.
  if (a >= 100_000) return n > 0 ? '>99,999%' : '<−99,999%'
  const text = a >= 1000 ? a.toLocaleString('en-US', { maximumFractionDigits: 0 }) : a >= 100 ? a.toFixed(0) : a.toFixed(a >= 10 ? 1 : 2)
  return (n > 0 ? '+' : n < 0 ? '−' : '') + text + '%'
}

export const tone = (n: number) => (n > 0 ? 'up' : n < 0 ? 'down' : 'flat')

export function age(since: number, now = Date.now()): string {
  if (!since) return '–'
  const s = Math.max(0, Math.floor((now - since) / 1000))
  if (s < 60) return s + 's'
  if (s < 3600) return Math.floor(s / 60) + 'm'
  if (s < 86400) return Math.floor(s / 3600) + 'h'
  if (s < 86400 * 365) return Math.floor(s / 86400) + 'd'
  return Math.floor(s / 86400 / 365) + 'y'
}

export const short = (address: string) => address.slice(0, 4) + '…' + address.slice(-4)

const DEXES: Record<string, string> = {
  pumpswap: 'PumpSwap', pumpfun: 'Pump.fun', raydium: 'Raydium', meteora: 'Meteora', meteoradbc: 'Meteora DBC', orca: 'Orca', launchlab: 'LaunchLab',
  'raydium-launchlab': 'LaunchLab', 'letsbonk-fun': 'LetsBonk', stonkfun: 'StonkFun', 'boop-fun': 'Boop', bags: 'Bags',
}
export const dexName = (id: string) => DEXES[id] ?? id.charAt(0).toUpperCase() + id.slice(1)
