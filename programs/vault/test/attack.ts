// Runs the compiled vault in a local Solana (litesvm) and tries to steal from it. No network, no real coins.
//   cargo build-sbf && bun test/attack.ts target/deploy/solsense_vault.so      (Linux; .github/workflows/vault.yml)
import { Buffer } from 'buffer'
import { ComputeBudgetProgram, Keypair, PublicKey, TransactionMessage, VersionedTransaction, type TransactionInstruction } from '@solana/web3.js'
import { FailedTransactionMetadata, LiteSVM as Newest } from 'litesvm'
import { actIx, createIx, KEYS, newVaultKey, readVault, SPENDS, vaultAddress, type Action, type VaultKey } from '../../../src/soldex/lib/vault'

/** The newest litesvm takes plain addresses and bytes; this keeps the tests in web3.js's words. */
class LiteSVM {
  private s = new Newest() as any
  addProgramFromFile(id: PublicKey, path: string) { this.s.addProgramFromFile(id.toBase58(), path) }
  getClock() { return this.s.getClock() }
  setClock(c: unknown) { this.s.setClock(c) }
  airdrop(to: PublicKey, n: bigint) { const r = this.s.airdrop(to.toBase58(), n); if (!r || r instanceof FailedTransactionMetadata) throw new Error('no test coins: ' + r) }
  getBalance(at: PublicKey): bigint | null { return this.s.getBalance(at.toBase58()) }
  expireBlockhash() { this.s.expireBlockhash() }
  latestBlockhash(): string { return this.s.latestBlockhash() }
  minimumBalanceForRentExemption(n: bigint): bigint { return this.s.minimumBalanceForRentExemption(n) }
  sendTransaction(tx: VersionedTransaction) { return this.s.sendTransaction({ messageBytes: tx.message.serialize(), signatures: Object.fromEntries(tx.signatures.map((x, i) => [tx.message.staticAccountKeys[i].toBase58(), x])) }) }
  getAccount(at: PublicKey): { data: Uint8Array; lamports: bigint; owner: PublicKey } | null { const a = this.s.getAccount(at.toBase58()); return a?.exists ? { data: Uint8Array.from(a.data), lamports: a.lamports, owner: new PublicKey(a.programAddress) } : null }
  setAccount(at: PublicKey, a: { data: Uint8Array; lamports: bigint | number; owner: PublicKey }) { this.s.setAccount({ address: at.toBase58(), data: Uint8Array.from(a.data), lamports: BigInt(a.lamports), programAddress: a.owner.toBase58(), executable: false, space: BigInt(a.data.length) }) }
}

let fails = 0
const check = (ok: boolean, msg: string, more = '') => { if (!ok) fails++; console.log(ok ? '  ✓' : '  ✗', msg, ok ? '' : more) }

const program = Keypair.generate().publicKey, svm = new LiteSVM()
svm.addProgramFromFile(program, process.argv[2])
const NOW = 1_800_000_000, clock = svm.getClock()
clock.unixTimestamp = BigInt(NOW)
svm.setClock(clock)
const person = () => { const k = Keypair.generate(); svm.airdrop(k.publicKey, 100_000_000_000n); return k }
const me = person(), thief = person(), SOL = 1_000_000_000n
const balance = (k: PublicKey) => svm.getBalance(k) ?? 0n

type Ran = { ok: boolean; why: string; units: bigint; size: number }
function run(ixs: TransactionInstruction[], payer = thief): Ran {
  svm.expireBlockhash()
  const tx = new VersionedTransaction(new TransactionMessage({ payerKey: payer.publicKey, recentBlockhash: svm.latestBlockhash(), instructions: [ComputeBudgetProgram.setComputeUnitLimit({ units: 1_400_000 }), ...ixs] }).compileToV0Message())
  tx.sign([payer])
  const size = tx.serialize().length, r = svm.sendTransaction(tx)
  return r instanceof FailedTransactionMetadata ? { ok: false, why: String(r.err()) + ' ' + r.meta().logs().slice(-2).join(' | '), units: r.meta().computeUnitsConsumed(), size } : { ok: true, why: '', units: r.computeUnitsConsumed(), size }
}
const error = (r: Ran, code: number) => !r.ok && (r.why.includes(`0x${code.toString(16)}`) || r.why.includes(String(code)))
const W = { signature: 100, used: 101, expired: 102, onlyChange: 103, sameKey: 104, tooMuch: 105, made: 106, self: 107 }
const until = NOW + 600

async function make(funds: bigint): Promise<{ key: VaultKey; at: PublicKey }> {
  const key = newVaultKey(), at = await vaultAddress(program, key.publicKey)
  if (funds) svm.airdrop(at, funds)
  const r = run([await createIx(program, me.publicKey, key.publicKey)], me)
  if (!r.ok) throw new Error('a vault couldn’t be made: ' + r.why)
  return { key, at }
}
const state = (at: PublicKey) => readVault(svm.getAccount(at)?.data)
let worst = 0n, largest = 0
const seen = (r: Ran) => { if (r.units > worst) worst = r.units; if (r.size > largest) largest = r.size; return r }

console.log('making a vault')
const a = await make(5n * SOL)
check(state(a.at)?.next === 0 && balance(a.at) === 5n * SOL, 'coins sent before it was made stay in it')
check(error(run([await createIx(program, thief.publicKey, a.key.publicKey)]), W.made), 'it can’t be made again, which would restart its keys')
{ const ix = await createIx(program, thief.publicKey, newVaultKey().publicKey); ix.keys[1].pubkey = Keypair.generate().publicKey; const r = run([ix]); check(!r.ok && /seeds do not result/i.test(r.why), 'nor at another address', r.why) }

console.log('sending SOL')
const friend = Keypair.generate().publicKey
const send: Action = { what: 'sol', to: friend, amount: SOL, until }
const first = await actIx(program, a.at, a.key, 0, send)
{
  // Every part a thief could change, one at a time, on a genuine signed transfer.
  const swap = (f: (ix: TransactionInstruction) => void) => { const ix = { ...first, keys: first.keys.map(k => ({ ...k })), data: Buffer.from(first.data) } as TransactionInstruction; f(ix); return run([ix]) }
  check(error(swap(ix => { ix.keys[1].pubkey = thief.publicKey }), W.signature), 'a thief can’t change who’s paid')
  check(error(swap(ix => { ix.data.writeBigUInt64LE(2n * SOL, 3) }), W.signature), 'or how much')
  check(error(swap(ix => { ix.data.writeBigInt64LE(BigInt(until + 9999), 11) }), W.signature), 'or until when')
  check(error(swap(ix => { ix.data[2] = 1 }), W.signature), 'or the one-time key’s number')
  let bent = 0
  for (let i = 0; i < 40; i++) if (error(swap(ix => { ix.data[19 + Math.floor((i * 767) / 39)] ^= 1 << (i % 8) }), W.signature)) bent++
  check(bent === 40, 'or one bit of the signature, in 40 places', String(bent))
  check(!swap(ix => { ix.data = ix.data.subarray(0, -1) }).ok && !swap(ix => { ix.data = Buffer.concat([ix.data, Buffer.alloc(1)]) }).ok && !swap(ix => { ix.data = Buffer.alloc(0) }).ok, 'or its length')
  check(!swap(ix => { ix.data[1] = 1 }).ok && !swap(ix => { ix.data[1] = 2 }).ok && !swap(ix => { ix.data[1] = 9 }).ok, 'or what it does')
  check(balance(a.at) === 5n * SOL && state(a.at)?.next === 0, 'and after all that, nothing has moved')
}
{
  const r = seen(run([first]))
  check(r.ok && balance(friend) === SOL && balance(a.at) === 4n * SOL && state(a.at)?.next === 1, 'the genuine one works, whoever pays its fee', r.why)
  check(error(run([first]), W.used), 'once: the same signature is refused the second time')
}
{
  const r = seen(run([await actIx(program, a.at, a.key, 6, { ...send, amount: 5n })]))
  check(r.ok && state(a.at)?.next === 7, 'numbers can be skipped', r.why)
  check(error(run([await actIx(program, a.at, a.key, 3, send)]), W.used), 'and a skipped one is dead for good')
  check(error(run([await actIx(program, a.at, a.key, 8, { ...send, until: NOW - 1 })]), W.expired), 'an old transfer can’t surface later')
}
{
  const b = await make(3n * SOL)
  check(error(run([await actIx(program, b.at, a.key, 9, send)]), W.signature), 'another vault’s key opens nothing')
  const moved = await actIx(program, a.at, a.key, 9, send)
  moved.keys[0].pubkey = b.at
  check(error(run([moved]), W.signature), 'and a signature for one vault does nothing to another')
  const fake = Keypair.generate().publicKey, real = svm.getAccount(b.at)!
  svm.setAccount(fake, { ...real, owner: thief.publicKey })
  const f = await actIx(program, fake, b.key, 0, send)
  check(!run([f]).ok, 'nor does an account that only looks like a vault')
}
{
  const left = balance(a.at), floor = svm.minimumBalanceForRentExemption(96n)
  check(error(run([await actIx(program, a.at, a.key, 10, { ...send, amount: left })]), W.tooMuch) && error(run([await actIx(program, a.at, a.key, 11, { ...send, amount: left - floor + 1n })]), W.tooMuch), 'it can’t be emptied so far that Solana would remove it')
  check(error(run([await actIx(program, a.at, a.key, 12, { ...send, amount: 2n ** 64n - 1n })]), W.tooMuch) && error(run([await actIx(program, a.at, a.key, 13, { ...send, to: a.at })]), W.self), 'huge amounts and sending to itself are refused')
  const r = seen(run([await actIx(program, a.at, a.key, 14, { ...send, amount: left - floor })]))
  check(r.ok && balance(a.at) === floor, 'everything above that can leave', r.why)
}

console.log('sending coins')
for (const [name, owner] of [['ordinary', 'TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA'], ['Token-2022', 'TokenzQdBNbLqP5VEhdkAS6EPFLC1PHnBqCXEpPxuEb']] as const) {
  const token = new PublicKey(owner), v = await make(SOL), mint = Keypair.generate().publicKey, other = Keypair.generate().publicKey, source = Keypair.generate().publicKey, to = Keypair.generate().publicKey, theirs = Keypair.generate().publicKey
  const put = (at: PublicKey, data: Buffer, by = token) => svm.setAccount(at, { lamports: 10_000_000, data, owner: by })
  const mintData = Buffer.alloc(82); mintData.writeBigUInt64LE(1_000_000n, 36); mintData[44] = 6; mintData[45] = 1
  const holding = (m: PublicKey, who: PublicKey, n: bigint) => { const d = Buffer.alloc(165); d.set(m.toBytes(), 0); d.set(who.toBytes(), 32); d.writeBigUInt64LE(n, 64); d[108] = 1; return d }
  put(mint, mintData); put(other, mintData); put(source, holding(mint, v.at, 900n)); put(to, holding(mint, friend, 0n)); put(theirs, holding(mint, thief.publicKey, 0n))
  const held = (at: PublicKey) => Buffer.from(svm.getAccount(at)!.data).readBigUInt64LE(64)
  const act: Action = { what: 'token', source, to, mint, program: token, amount: 400n, until }, ix = await actIx(program, v.at, v.key, 0, act)
  const bad = (f: (x: TransactionInstruction) => void) => { const x = { ...ix, keys: ix.keys.map(k => ({ ...k })), data: Buffer.from(ix.data) } as TransactionInstruction; f(x); return run([x]) }
  check(error(bad(x => { x.keys[2].pubkey = theirs }), W.signature) && error(bad(x => { x.keys[3].pubkey = other }), W.signature) && error(bad(x => { x.data.writeBigUInt64LE(900n, 3) }), W.signature), `${name}: a thief can’t change who’s paid, the coin or the amount`)
  check(!bad(x => { x.keys[4].pubkey = program }).ok && !bad(x => { x.keys[4].pubkey = thief.publicKey }).ok, `${name}: or slip in another token program`)
  const r = seen(run([ix]))
  check(r.ok && held(source) === 500n && held(to) === 400n && state(v.at)?.next === 1, `${name}: the genuine one works`, r.why)
  check(!run([await actIx(program, v.at, v.key, 1, { ...act, amount: 501n })]).ok && state(v.at)?.next === 1 && held(source) === 500n, `${name}: more than it holds is refused, and nothing changes`)
  check(error(run([await actIx(program, v.at, v.key, 1, { ...act, to: source })]), W.self), `${name}: sending it to where it already is is refused`)
  // Even a signature its owner was tricked into: a made-up coin whose "token program" is somebody else's program.
  const trap = Keypair.generate().publicKey
  put(trap, mintData, program)
  const tricked = run([await actIx(program, v.at, v.key, 1, { ...act, mint: trap, program })])
  check(!tricked.ok && /incorrect program id/i.test(tricked.why), `${name}: a made-up coin can’t bring its own program`, tricked.why)
  // Signed for the right accounts, but the account it's taken from is somebody else's.
  const notOurs = await actIx(program, v.at, v.key, 1, { ...act, source: theirs, amount: 0n })
  check(!run([notOurs]).ok && state(v.at)?.next === 1, `${name}: it can’t reach into another person’s account`)
}

console.log('changing the key')
{
  const v = await make(2n * SOL), next = newVaultKey(), change: Action = { what: 'key', key: next.publicKey, until }
  const ix = await actIx(program, v.at, v.key, 2, change), bad = { ...ix, data: Buffer.from(ix.data) } as TransactionInstruction
  bad.data.set(newVaultKey().publicKey, bad.data.length - 40)
  check(error(run([bad]), W.signature), 'a thief can’t put in their own')
  check(error(run([await actIx(program, v.at, v.key, 1, { ...change, key: v.key.publicKey })]), W.sameKey), 'the same key can’t be put back, which would restart its numbers')
  const r = seen(run([ix]))
  check(r.ok && state(v.at)?.next === 0 && Buffer.from(state(v.at)!.publicKey).equals(Buffer.from(next.publicKey)) && balance(v.at) === 2n * SOL, 'the owner can, and the address and coins stay', r.why)
  check(error(run([await actIx(program, v.at, v.key, 5, send)]), W.signature), 'the old key then opens nothing')
  check(seen(run([await actIx(program, v.at, next, 0, { ...send, amount: 7n })])).ok, 'and the new one works')
  check(error(run([await actIx(program, v.at, next, SPENDS, send)]), W.onlyChange), 'the last one-time keys can’t send')
  check(run([await actIx(program, v.at, next, KEYS - 1, { what: 'key', key: newVaultKey().publicKey, until })]).ok, 'but they can still change the key')
}

console.log(`\nmost computing used: ${worst} of 1,400,000 · largest transaction: ${largest} of 1,232 bytes`)
check(largest <= 1232 && worst < 1_400_000n, 'both fit Solana’s limits')
console.log(fails ? `\n${fails} failed` : '\nall passed')
process.exit(fails ? 1 : 0)
