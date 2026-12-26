// The SOLSENSE standard: what a newly launched coin has to show, on every chain, and how its report is judged.
// One set of rules, read from here by the checker, the published page (/check/standard) and the tests, so what we say and
// what we do can't drift apart. No network in here.
//
// It says what was found, never that a coin is safe. On 15 October 2026's pump.fun launches no set of warning signs
// picked out the coins that held up (reports, 25 December 2026), so every checked coin is recorded with what happened to it
// (convex/check.ts), and a rule changes only when that record says so. Change a number here: raise VERSION.

// 2 (26 December 2026): circular trading only fails a coin when 100 or more trades were read. On 38 it had failed one that the
//   last 300 only warned about.
export const VERSION = 2

export const CHAINS = ['solana', 'ethereum', 'base', 'bsc', 'arbitrum', 'robinhood'] as const
export type Chain = (typeof CHAINS)[number]
export const CHAIN_NAMES: Record<Chain, string> = { solana: 'Solana', ethereum: 'Ethereum', base: 'Base', bsc: 'BNB Chain', arbitrum: 'Arbitrum', robinhood: 'Robinhood Chain' }
export const isChain = (s: string): s is Chain => (CHAINS as readonly string[]).includes(s)

export const AREAS = ['sell', 'rules', 'holders', 'launch', 'trading', 'real'] as const
export type Area = (typeof AREAS)[number]
export const AREA_NAMES: Record<Area, string> = {
  sell: 'Can you sell it?', rules: 'Can someone change the rules?', holders: 'Who holds it?',
  launch: 'How did it launch?', trading: 'Is the trading real?', real: 'Is it the real one?',
}

/** Who has a power over the coin: nobody, a contract (it may be a lock, a vote or a mask), or a person with a key. */
export type Hand = 'nobody' | 'contract' | 'person'
/** What the readers found (lib/checkSol.ts, lib/checkEvm.ts). Shares are percent of all coins. Left out or null: not known. */
export type Facts = {
  chain: Chain; address: string; name: string; symbol: string; icon?: string; dex: string; pair: string
  price: number; marketCap: number; /** Dollars in its pool. Null: the market list didn't say. */ liquidity: number | null; createdAt: number; launchpad?: string
  buys24: number; sells24: number
  /** When it was read. */
  at: number
  links: { label: string; url: string }[]
  /** Sales by real holders, tried on a copy of the chain. `lost`: percent that never reached the pool. */
  sale: { tried: number; worked: number; lost: number | null } | null
  /** Percent a trade costs in the coin's own taxes. */
  tax: { buy: number; sell: number } | null
  powers: { more?: Hand; block?: Hand; code?: Hand; tax?: Hand; take?: Hand }
  /** Percent of the pool's money nobody can take out. */
  lp: { fixed: number; how: 'launchpad' | 'burned' | 'locked' | 'contract' | 'open'; /** How many people put money in, and the biggest part one of them can take out. */ from?: number; most?: number } | null
  /** `boxed`: in contracts that aren't its pool and that we can't explain. */
  holders: { count: number; top1: number; top10: number; creator: number | null; boxed: number | null } | null
  launch: {
    /** Wallets besides the creator that bought in the very first block, and what they got. */
    first: number; firstShare: number; creatorShare: number
    /** Wallets tied to the creator or to each other, creator included, and what they hold now. */
    linked: number; linkedShare: number | null
    /** What its creator's own wallet holds now, read from the chain just now. */
    creatorNow?: number
    /** Everyone who bought before it graduated, when all of it could be read. */
    buyers: number | null; seconds: number | null
  } | null
  recent: { trades: number; buyers: number; sellers: number; wash: number; top3: number; minutes: number } | null
  copy: { name: string; symbol: string; chain: string; address: string; marketCap: number; sameName: boolean } | null
  /** Coins its creator has launched, this one included. */
  made: number | null
  /** What other checkers say, as sentences. Null when none answered. */
  others: string[] | null
}

export type State = 'ok' | 'warn' | 'bad' | 'unknown'
export type Check = { id: string; area: Area; state: State; text: string }
type Rule = {
  id: string; area: Area
  /** What the standard asks for, as published. */
  asks: string
  /** When it only warns, and when it fails. */
  warns?: string; fails?: string
  judge: (f: Facts) => { state: State; text: string } | null
}

const pc = (n: number) => `${n > 0 && n < 1 ? n.toFixed(1) : Math.round(n)}%`
const usd = (n: number) => `$${n >= 1e9 ? (n / 1e9).toFixed(1) + 'B' : n >= 1e6 ? (n / 1e6).toFixed(1) + 'M' : n >= 1e4 ? Math.round(n / 1e3) + 'K' : Math.round(n).toLocaleString('en-US')}`
const many = (n: number, one: string, more = one + 's') => `${n.toLocaleString('en-US')} ${n === 1 ? one : more}`
/** `n` against two lines: past `warn` is a warning, past `bad` fails. */
const over = (n: number, warn: number, bad: number): State => (n > bad ? 'bad' : n > warn ? 'warn' : 'ok')
const held = (h: Hand | undefined, no: string, can: string): { state: State; text: string } | null =>
  h === undefined ? { state: 'unknown', text: `We couldn’t tell whether ${can}` }
    : h === 'nobody' ? { state: 'ok', text: no }
    : h === 'contract' ? { state: 'warn', text: `A contract still controls this: ${can}` }
    : { state: 'bad', text: `One person can do this at any time: ${can}` }

export const LINES = {
  tax: [5, 15], liquidity: [10_000, 1_000], top1: [10, 30], top10: [30, 60], creator: [5, 20], first: [5, 20], grab: [10, 30], linked: [5, 15], fewBuyers: 5,
  quick: 60, wash: [50, 80], top3: 75, boxed: 20, made: [3, 20], lpFixed: 80, trades: 20, sure: 100, copy: 5, young: 30,
} as const
const L = LINES

/** A coin's code can answer anything when asked who holds what. Shares past all of it give that away. */
/** New enough that how it launched still decides what happens to it. An age nobody knows counts as new. */
const young = (f: Facts) => !f.createdAt || f.at - f.createdAt < L.young * 86_400_000
const faked = (f: Facts) => !!f.holders && Math.max(f.holders.top1, f.holders.top10, f.holders.boxed ?? 0) > 105

export const RULES: Rule[] = [
  // ── Can you sell it? ──
  {
    id: 'sale', area: 'sell', asks: 'Real holders can sell. We take wallets that bought it and try their sale on a copy of the chain; nothing is sent.',
    fails: 'half or more of those sales are refused',
    judge: f => !f.sale || !f.sale.tried ? { state: 'unknown', text: 'We couldn’t try a sale' }
      : f.sale.worked * 2 <= f.sale.tried ? { state: 'bad', text: `${f.sale.tried - f.sale.worked} of ${many(f.sale.tried, 'holder')} we tried couldn’t sell` }
      : f.sale.worked < f.sale.tried ? { state: 'warn', text: `${f.sale.worked} of ${many(f.sale.tried, 'holder')} we tried could sell` }
      : { state: 'ok', text: f.sale.tried === 1 ? 'A real holder’s sale went through in our test' : `All ${f.sale.tried} holders we tried could sell` },
  },
  {
    id: 'sellers', area: 'sell', asks: 'People are selling, not only buying.', warns: 'under 1 in 20 trades of the day is a sale, with 40 or more trades', fails: 'the same, and holders couldn’t sell in our test',
    judge: f => {
      const n = f.buys24 + f.sells24
      if (n < 40) return null
      return f.sells24 / n < 0.05 ? { state: f.sale?.worked ? 'warn' : 'bad', text: `Only ${f.sells24} of today’s ${n.toLocaleString('en-US')} trades were sales` } : { state: 'ok', text: `${f.sells24.toLocaleString('en-US')} sales went through in the last day` }
    },
  },
  {
    id: 'tax', area: 'sell', asks: 'Its own taxes take little.', warns: `a sale loses over ${L.tax[0]}%`, fails: `a sale loses over ${L.tax[1]}%`,
    judge: f => {
      const t = Math.max(f.tax?.sell ?? 0, f.sale?.lost ?? 0)
      if (!f.tax && (f.sale?.lost ?? null) === null) return null
      return { state: over(t, L.tax[0], L.tax[1]), text: t < 0.5 ? 'No tax on selling' : `Selling costs ${pc(t)} in the coin’s own tax` }
    },
  },
  {
    id: 'liquidity', area: 'sell', asks: 'There’s enough money in its pool to sell into.', warns: `under ${usd(L.liquidity[0])}`, fails: `under ${usd(L.liquidity[1])}`,
    judge: f => f.liquidity === null ? { state: 'unknown', text: 'We couldn’t read how much money is in its pool' }
      : ({ state: f.liquidity < L.liquidity[1] ? 'bad' : f.liquidity < L.liquidity[0] ? 'warn' : 'ok', text: f.liquidity >= 1 ? `${usd(f.liquidity)} in its pool` : 'No money in its pool' }),
  },
  // ── Can someone change the rules? ──
  { id: 'more', area: 'rules', asks: 'Nobody can make more coins.', warns: 'a contract can', fails: 'a person can', judge: f => held(f.powers.more, 'Nobody can make more coins', 'more coins can be made') },
  { id: 'block', area: 'rules', asks: 'Nobody can freeze coins, block wallets or pause trading.', warns: 'a contract can', fails: 'a person can', judge: f => held(f.powers.block, 'Nobody can freeze your coins or stop trading', 'your coins can be frozen or trading stopped') },
  { id: 'take', area: 'rules', asks: 'Nobody can take coins out of your wallet.', warns: 'a contract can', fails: 'a person can', judge: f => f.powers.take === undefined ? null : held(f.powers.take, 'Nobody can take coins from your wallet', 'coins can be taken from your wallet') },
  { id: 'code', area: 'rules', asks: 'Its code can’t be replaced, and it runs no extra code.', warns: 'a contract can', fails: 'a person can', judge: f => f.powers.code === undefined ? null : held(f.powers.code, 'Its code can’t be changed', 'its code can be replaced') },
  { id: 'taxes', area: 'rules', asks: 'Its taxes can’t be raised.', warns: 'someone can raise them', judge: f => { if (f.powers.tax === undefined) return null; const h = held(f.powers.tax, 'Its taxes can’t be raised', 'its taxes can be raised')!; return h.state === 'bad' ? { ...h, state: 'warn' } : h } },
  {
    id: 'lp', area: 'rules', asks: `At least ${L.lpFixed}% of the pool’s money is locked for good or for a time, or it comes from 30 people or more with no one able to take out half.`, warns: 'neither',
    judge: f => !f.lp ? { state: 'unknown', text: 'We couldn’t tell whether the pool’s money can be taken out' }
      : f.lp.how === 'launchpad' ? { state: 'ok', text: `The pool’s money is locked by ${f.launchpad || 'its launchpad'}` }
      : f.lp.how === 'contract' ? { state: 'unknown', text: 'A contract holds the pool’s money, and we can’t tell whether it can let it go' }
      : f.lp.fixed >= L.lpFixed ? { state: 'ok', text: `${pc(f.lp.fixed)} of the pool’s money is ${f.lp.how === 'burned' ? 'locked for good' : 'locked'}` }
      : (f.lp.from ?? 0) >= 30 && (f.lp.most ?? 100) < 50 ? { state: 'ok', text: `The pool’s money comes from ${f.lp.from!.toLocaleString('en-US')} people` }
      : { state: 'warn', text: f.lp.fixed < 1 ? 'Whoever put the money in its pool can take it out' : `Only ${pc(f.lp.fixed)} of the pool’s money is locked` },
  },
  // ── Who holds it? ──
  {
    id: 'top1', area: 'holders', asks: 'No single wallet can crash it.', warns: `one holds over ${L.top1[0]}%`, fails: `one holds over ${L.top1[1]}%, or wallets show more coins than exist`,
    judge: f => !f.holders ? { state: 'unknown', text: 'We couldn’t read who holds it' } : faked(f) ? { state: 'bad', text: 'Its wallets show more coins than exist, so its numbers are faked' } : { state: over(f.holders.top1, L.top1[0], L.top1[1]), text: `The biggest wallet holds ${pc(f.holders.top1)}` },
  },
  {
    id: 'top10', area: 'holders', asks: 'The ten biggest wallets hold little, pools and locks left out.', warns: `over ${L.top10[0]}%`, fails: `over ${L.top10[1]}%`,
    judge: f => !f.holders || faked(f) ? null : { state: over(f.holders.top10, L.top10[0], L.top10[1]), text: `The ten biggest wallets hold ${pc(f.holders.top10)}` },
  },
  {
    id: 'boxed', area: 'holders', asks: 'Coins aren’t tucked away in contracts nobody explains.', warns: `over ${L.boxed}% is, besides the pool and known locks`,
    judge: f => !f.holders || faked(f) || f.holders.boxed === null || f.holders.boxed <= L.boxed ? null : { state: 'warn', text: `${pc(f.holders.boxed)} sits in contracts we can’t explain` },
  },
  {
    id: 'creator', area: 'holders', asks: 'Its creator keeps little.', warns: `over ${L.creator[0]}%`, fails: `over ${L.creator[1]}%`,
    judge: f => !f.holders || faked(f) || f.holders.creator === null ? null : { state: over(f.holders.creator, L.creator[0], L.creator[1]), text: f.holders.creator < 0.05 ? 'Its creator holds none' : `Its creator holds ${pc(f.holders.creator)}` },
  },
  // ── How did it launch? ──
  {
    id: 'first', area: 'launch', asks: 'Nobody grabbed it before the public could.', warns: `other wallets took over ${L.first[0]}% in the first block`, fails: `over ${L.first[1]}%`,
    judge: f => !f.launch ? { state: 'unknown', text: 'We couldn’t read back to its launch' }
      : { state: over(f.launch.firstShare, L.first[0], L.first[1]), text: f.launch.firstShare < 0.05 ? 'Nobody but its creator bought in the first block' : `${many(f.launch.first, 'other wallet')} bought ${pc(f.launch.firstShare)} of all coins in the first block` },
  },
  {
    id: 'grab', area: 'launch', asks: 'Its creator took little of it at launch.', warns: `they took over ${L.grab[0]}% in the first block`, fails: `over ${L.grab[1]}%`,
    judge: f => {
      if (!f.launch || f.launch.creatorShare < 0.05) return null
      const now = f.launch.creatorNow ?? f.holders?.creator ?? null, gone = now !== null && now < f.launch.creatorShare / 4
      return { state: over(f.launch.creatorShare, L.grab[0], L.grab[1]), text: `Its creator took ${pc(f.launch.creatorShare)} of all coins at launch${f.launch.creatorShare > 1 && gone ? `, and has ${now < 0.05 ? 'none' : 'few'} of them left` : ''}` }
    },
  },
  {
    id: 'linked', area: 'launch', asks: 'Its creator isn’t hiding coins in other wallets.', warns: `linked wallets hold over ${L.linked[0]}%`, fails: `over ${L.linked[1]}%`,
    judge: f => !f.launch || f.launch.linkedShare === null ? null
      : f.launch.linked <= 1 ? { state: over(f.launch.linkedShare, L.linked[0], L.linked[1]), text: 'We found no wallets linked to its creator' }
      : { state: over(f.launch.linkedShare, L.linked[0], L.linked[1]), text: `${f.launch.linked} wallets from its launch look linked. ${f.launch.linkedShare < 0.05 ? 'They hold none now' : `They hold ${pc(f.launch.linkedShare)} now`}` },
  },
  {
    id: 'filled', area: 'launch', asks: 'Many people bought it before it graduated.', fails: `${L.fewBuyers} wallets or fewer did`, warns: `it took under a minute`,
    judge: f => {
      if (!f.launch || f.launch.seconds === null) return null
      if (f.launch.buyers !== null && f.launch.buyers <= L.fewBuyers) return { state: 'bad', text: f.launch.buyers ? `Only ${many(f.launch.buyers, 'wallet')} bought it before it graduated` : 'Nobody but its creator bought it before it graduated' }
      return f.launch.seconds < L.quick ? { state: 'warn', text: `It graduated in ${many(Math.max(1, Math.round(f.launch.seconds)), 'second')}` } : { state: 'ok', text: `It took ${f.launch.seconds < 5400 ? many(Math.round(f.launch.seconds / 60), 'minute') : many(Math.round(f.launch.seconds / 3600), 'hour')} to graduate` }
    },
  },
  // ── Is the trading real? ──
  {
    id: 'wash', area: 'trading', asks: 'Wallets aren’t trading with themselves.', warns: `over ${L.wash[0]}% of recent trading is the same wallets buying and selling`, fails: `over ${L.wash[1]}% of ${L.sure} trades or more, on a coin under ${L.young} days old. On older, bigger coins that’s mostly bots evening out prices`,
    judge: f => !f.recent || f.recent.trades < L.trades ? { state: 'unknown', text: 'Too few recent trades to tell' }
      : { state: over(f.recent.wash, L.wash[0], f.recent.trades >= L.sure && f.createdAt && young(f) ? L.wash[1] : 100), text: `${pc(f.recent.wash)} of recent trading is the same wallets buying and selling` },
  },
  {
    id: 'top3', area: 'trading', asks: 'Trading is spread over many wallets.', warns: `three wallets make over ${L.top3}% of it`,
    judge: f => !f.recent || f.recent.trades < L.trades * 2 ? null : { state: f.recent.top3 > L.top3 ? 'warn' : 'ok', text: `Three wallets make ${pc(f.recent.top3)} of recent trading` },
  },
  // ── Is it the real one? ──
  {
    id: 'copy', area: 'real', asks: 'It isn’t copying a bigger coin.', warns: 'an older coin with the same ticker is 5 times bigger', fails: 'that coin has the same name too, on the same chain. On another chain it may be the real one, moved over by a bridge',
    judge: f => !f.copy ? { state: 'ok', text: 'No much bigger coin uses this ticker' }
      : { state: f.copy.sameName && f.copy.chain === f.chain ? 'bad' : 'warn', text: f.copy.sameName ? `A much bigger coin has this name and ticker: ${usd(f.copy.marketCap)} on ${CHAIN_NAMES[f.copy.chain as Chain] ?? f.copy.chain}${f.copy.chain === f.chain ? '' : '. This one is either a bridged version or a copy'}` : `A much bigger coin uses the ticker ${f.copy.symbol}: ${f.copy.name}, ${usd(f.copy.marketCap)}` },
  },
  {
    id: 'made', area: 'real', asks: 'Its creator doesn’t make coins in bulk.', warns: `${L.made[0]} or more coins`, fails: `${L.made[1]} or more`,
    judge: f => f.made === null ? null : { state: f.made >= L.made[1] ? 'bad' : f.made >= L.made[0] ? 'warn' : 'ok', text: f.made <= 1 ? 'Its creator’s first coin' : `Its creator has launched ${many(f.made, 'coin')}` },
  },
]

/** `fails`: something in the standard is broken. `warns`: warning signs. `meets`: every rule we could check is met.
 *  `open`: nothing is wrong, but the questions that matter most have no answer. */
export type Verdict = 'fails' | 'warns' | 'meets' | 'open'
/** A coin can't meet the standard while one of these has no answer. Nor can a young one whose launch we couldn't read. */
export const MUST = ['sale', 'more', 'block', 'top1'] as const
export type Judged = { version: number; verdict: Verdict; checks: Check[]; bad: number; warn: number; ok: number; unknown: number }

export function judge(f: Facts): Judged {
  const checks = RULES.flatMap(r => { const j = r.judge(f); return j ? [{ id: r.id, area: r.area, ...j }] : [] })
  const n = (s: State) => checks.filter(c => c.state === s).length
  const bad = n('bad'), warn = n('warn'), missing = [...MUST, ...(young(f) ? ['first'] : [])].some(id => checks.find(c => c.id === id)?.state === 'unknown')
  return { version: VERSION, verdict: bad ? 'fails' : warn ? 'warns' : missing ? 'open' : 'meets', checks, bad, warn, ok: n('ok'), unknown: n('unknown') }
}

export const VERDICTS: Record<Verdict, string> = {
  fails: 'Doesn’t meet our standard', warns: 'Has warning signs', meets: 'Meets our standard', open: 'Not enough to judge',
}
