// Words and dates the tournament's pages share.
export const day = (at: number) => new Date(at).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', timeZone: 'UTC' })
/** The tournament's days. It ends as a Monday begins, so its last day is the Sunday before. */
export const days = (from: number, to: number) => `${day(from)} to ${day(to - 1)}`
export const signed = (n: number) => `${n > 0 ? '+' : n < 0 ? '−' : ''}${Math.abs(n).toFixed(1)}%`
export const TOURNAMENT_LINK = 'https://arcsense.site/agents/tournament'
export const timeLeft = (ms: number) => {
  const m = Math.max(0, Math.ceil(ms / 60_000)), d = Math.floor(m / 1440), h = Math.floor((m % 1440) / 60)
  return d ? `${d}d ${h}h` : h ? `${h}h ${m % 60}m` : `${m}m`
}
