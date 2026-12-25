// Puts the compiled vault on Solana's public test network (devnet, worthless coins) and attacks it there.
//   bun programs/vault/test/devnet.ts <folder with solsense_vault.so, payer.json and program.json>
// Attacks are run by the network without being sent, so they cost nothing; genuine transfers are really sent.
import { Buffer } from 'buffer'
import { readFileSync } from 'fs'
import { ComputeBudgetProgram, Connection, Keypair, PublicKey, SystemProgram, SYSVAR_CLOCK_PUBKEY, SYSVAR_RENT_PUBKEY, TransactionInstruction, TransactionMessage, VersionedTransaction } from '@solana/web3.js'
import { actIx, createIx, newVaultKey, readVault, SPENDS, vaultAddress, type Action } from '../../../src/soldex/lib/vault'

const dir = process.argv[2], c = new Connection('https://api.devnet.solana.com', 'confirmed'), SOL = 1e9
if ((await c.getGenesisHash()) !== 'EtWTRABZaYq6iMfeYKouRu166VU2xqa1wcaWoxPkrZBG') throw new Error('this isn’t devnet')
const load = (n: string) => Keypair.fromSecretKey(Uint8Array.from(JSON.parse(readFileSync(`${dir}/${n}.json`, 'utf8')))), me = load('payer'), programKey = load('program'), program = programKey.publicKey
let fails = 0
const check = (ok: boolean, msg: string, more = '') => { if (!ok) fails++; console.log(ok ? '  ✓' : '  ✗', msg, ok ? '' : more) }
const wait = (ms: number) => new Promise(r => setTimeout(r, ms))
const w = (pubkey: PublicKey, isSigner = false) => ({ pubkey, isSigner, isWritable: true }), r = (pubkey: PublicKey, isSigner = false) => ({ pubkey, isSigner, isWritable: false })
const u32 = (n: number) => { const b = Buffer.alloc(4); b.writeUInt32LE(n); return b }, u64 = (n: number | bigint) => { const b = Buffer.alloc(8); b.writeBigUInt64LE(BigInt(n)); return b }

async function pack(ixs: TransactionInstruction[], signers: Keypair[], units = 0) {
  const { blockhash } = await c.getLatestBlockhash()
  const tx = new VersionedTransaction(new TransactionMessage({ payerKey: me.publicKey, recentBlockhash: blockhash, instructions: [...(units ? [ComputeBudgetProgram.setComputeUnitLimit({ units })] : []), ...ixs] }).compileToV0Message())
  tx.sign([me, ...signers])
  return tx
}
async function land(ixs: TransactionInstruction[], signers: Keypair[] = [], units = 0): Promise<{ ok: boolean; why: string; sig: string }> {
  const tx = await pack(ixs, signers, units), sig = await c.sendTransaction(tx, { skipPreflight: true })
  for (let i = 0; i < 45; i++) {
    await wait(1000)
    const s = (await c.getSignatureStatuses([sig])).value[0]
    if (s?.err) return { ok: false, why: JSON.stringify(s.err), sig }
    if (s && s.confirmationStatus !== 'processed') return { ok: true, why: '', sig }
    if (i % 5 === 4) await c.sendTransaction(tx, { skipPreflight: true }).catch(() => {})
  }
  return { ok: false, why: 'never confirmed', sig }
}

// ---------- the program ----------
const LOADER = new PublicKey('BPFLoaderUpgradeab1e11111111111111111111111'), so = readFileSync(`${dir}/solsense_vault.so`)
const programData = PublicKey.findProgramAddressSync([program.toBytes()], LOADER)[0]
console.log('test wallet holds', (await c.getBalance(me.publicKey)) / SOL, 'test SOL')
if ((await c.getBalance(me.publicKey)) < 0.2 * SOL) throw new Error('it needs about 0.2 test SOL first')
if (!(await c.getAccountInfo(program))) {
  const buffer = Keypair.generate(), size = 37 + so.length
  const made = await land([SystemProgram.createAccount({ fromPubkey: me.publicKey, newAccountPubkey: buffer.publicKey, lamports: await c.getMinimumBalanceForRentExemption(size + 8), space: size, programId: LOADER }), new TransactionInstruction({ programId: LOADER, keys: [w(buffer.publicKey), r(me.publicKey)], data: u32(0) })], [buffer])
  if (!made.ok) throw new Error('buffer: ' + made.why)
  for (let round = 0; round < 6; round++) {
    const there = (await c.getAccountInfo(buffer.publicKey))!.data.subarray(37), todo: number[] = []
    for (let at = 0; at < so.length; at += 900) if (!there.subarray(at, Math.min(at + 900, so.length)).equals(so.subarray(at, at + 900))) todo.push(at)
    if (!todo.length) break
    for (const at of todo) { const part = so.subarray(at, at + 900); await c.sendTransaction(await pack([new TransactionInstruction({ programId: LOADER, keys: [w(buffer.publicKey), r(me.publicKey, true)], data: Buffer.concat([u32(1), u32(at), u64(part.length), part]) })], []), { skipPreflight: true }).catch(e => console.log('   again:', String(e.message).slice(0, 80))); await wait(250) }
    await wait(4000)
  }
  if (!(await c.getAccountInfo(buffer.publicKey))!.data.subarray(37).equals(so)) throw new Error('the program didn’t upload whole')
  const up = await land([
    SystemProgram.createAccount({ fromPubkey: me.publicKey, newAccountPubkey: program, lamports: await c.getMinimumBalanceForRentExemption(36), space: 36, programId: LOADER }),
    new TransactionInstruction({ programId: LOADER, keys: [w(me.publicKey, true), w(programData), w(program), w(buffer.publicKey), r(SYSVAR_RENT_PUBKEY), r(SYSVAR_CLOCK_PUBKEY), r(SystemProgram.programId), r(me.publicKey, true)], data: Buffer.concat([u32(2), u64(so.length)]) }),
  ], [programKey])
  if (!up.ok) throw new Error('deploy: ' + up.why)
  await wait(3000)
}
const placed = (await c.getAccountInfo(programData))!.data.subarray(45, 45 + so.length)
check(placed.equals(so), 'the program on the test network is byte for byte the one GitHub compiled')

// ---------- attacks ----------
type Ran = { code: number | null; err: string; units: number }
async function attack(ix: TransactionInstruction): Promise<Ran> {
  await wait(260)
  const v = (await c.simulateTransaction(await pack([ix], [], 1_400_000), { sigVerify: true })).value, m = /"Custom":(\d+)/.exec(JSON.stringify(v.err ?? ''))
  return { code: m ? Number(m[1]) : null, err: JSON.stringify(v.err), units: v.unitsConsumed ?? 0 }
}
const refused = async (ix: TransactionInstruction, code: number, msg: string) => { const a = await attack(ix); check(a.code === code, msg, a.err) }
const W = { signature: 100, used: 101, expired: 102, onlyChange: 103, tooMuch: 105, made: 106 }
const changed = (ix: TransactionInstruction, f: (x: TransactionInstruction) => void) => { const x = new TransactionInstruction({ programId: ix.programId, keys: ix.keys.map(k => ({ ...k })), data: Buffer.from(ix.data) }); f(x); return x }
const until = Math.floor(Date.now() / 1000) + 3600, thief = Keypair.generate().publicKey, friend = Keypair.generate().publicKey

console.log('a vault')
const key = newVaultKey(), at = await vaultAddress(program, key.publicKey), state = async () => readVault((await c.getAccountInfo(at))?.data)
{
  const a = await land([SystemProgram.transfer({ fromPubkey: me.publicKey, toPubkey: at, lamports: 0.05 * SOL })]), b = await land([await createIx(program, me.publicKey, key.publicKey)], [], 200_000)
  check(a.ok && b.ok && (await state())?.next === 0 && (await c.getBalance(at)) === 0.05 * SOL, 'is made, and keeps the coins sent to it beforehand', a.why + b.why)
  await refused(await createIx(program, me.publicKey, key.publicKey), W.made, 'can’t be made again')
}
console.log('SOL')
{
  const send: Action = { what: 'sol', to: friend, amount: 10_000_000n, until }, ix = await actIx(program, at, key, 0, send)
  await refused(changed(ix, x => { x.keys[1].pubkey = thief }), W.signature, 'a thief can’t change who’s paid')
  await refused(changed(ix, x => { x.data.writeBigUInt64LE(20_000_000n, 3) }), W.signature, 'or how much')
  for (const spot of [19, 60, 300, 620, 700, 786]) await refused(changed(ix, x => { x.data[spot] ^= 1 }), W.signature, `or one bit of the signature (${spot})`)
  await refused(await actIx(program, at, newVaultKey(), 0, send), W.signature, 'another key opens nothing')
  await refused(await actIx(program, at, key, 1, { ...send, until: 1_700_000_000 }), W.expired, 'an old transfer is refused')
  await refused(await actIx(program, at, key, 2, { ...send, amount: 50_000_000n }), W.tooMuch, 'so is emptying it past what Solana needs')
  await refused(await actIx(program, at, key, SPENDS, send), W.onlyChange, 'and sending with a reserved one-time key')
  // The wallet that paid for the vault has no say in it: with its ordinary signature alone, nothing moves.
  const plain = await attack(SystemProgram.transfer({ fromPubkey: at, toPubkey: thief, lamports: 1 }) as TransactionInstruction).catch(e => ({ code: null, err: String(e.message), units: 0 }))
  check(/ignature|sign/i.test(plain.err), 'an ordinary Solana transfer out of it can’t even be signed', plain.err)
  const real = await land([ix], [], 1_400_000)
  check(real.ok && (await c.getBalance(friend)) === 10_000_000 && (await c.getBalance(at)) === 40_000_000 && (await state())?.next === 1, 'the genuine one goes through', real.why)
  console.log('     ', real.sig)
  await refused(ix, W.used, 'and can’t be used twice')
}
console.log('coins')
let next = 1
for (const [name, id] of [['ordinary', 'TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA'], ['Token-2022', 'TokenzQdBNbLqP5VEhdkAS6EPFLC1PHnBqCXEpPxuEb']] as const) {
  const token = new PublicKey(id), mint = Keypair.generate(), ATA = new PublicKey('ATokenGPvbdGVxr1b2hvZbsiqW5xWH25efTNsLJA8knL'), ata = (who: PublicKey) => PublicKey.findProgramAddressSync([who.toBytes(), token.toBytes(), mint.publicKey.toBytes()], ATA)[0]
  const open = (who: PublicKey) => new TransactionInstruction({ programId: ATA, keys: [w(me.publicKey, true), w(ata(who)), r(who), r(mint.publicKey), r(SystemProgram.programId), r(token)], data: Buffer.from([1]) }), held = async (who: PublicKey) => Number((await c.getTokenAccountBalance(ata(who))).value.amount)
  const set = await land([
    SystemProgram.createAccount({ fromPubkey: me.publicKey, newAccountPubkey: mint.publicKey, lamports: await c.getMinimumBalanceForRentExemption(82), space: 82, programId: token }),
    new TransactionInstruction({ programId: token, keys: [w(mint.publicKey)], data: Buffer.concat([Buffer.from([20, 6]), me.publicKey.toBuffer(), Buffer.from([0])]) }),
    open(at), open(friend), open(thief), new TransactionInstruction({ programId: token, keys: [w(mint.publicKey), w(ata(at)), r(me.publicKey, true)], data: Buffer.concat([Buffer.from([7]), u64(900)]) }),
  ], [mint], 300_000)
  check(set.ok && (await held(at)) === 900, `${name}: 900 test coins are put in`, set.why)
  const ix = await actIx(program, at, key, next, { what: 'token', source: ata(at), to: ata(friend), mint: mint.publicKey, program: token, amount: 400n, until })
  await refused(changed(ix, x => { x.keys[2].pubkey = ata(thief) }), W.signature, `${name}: a thief can’t change who’s paid`)
  await refused(changed(ix, x => { x.data.writeBigUInt64LE(900n, 3) }), W.signature, `${name}: or how much`)
  check((await attack(changed(ix, x => { x.keys[4].pubkey = program }))).err !== 'null', `${name}: or the token program`)
  const real = await land([ix], [], 1_400_000)
  check(real.ok && (await held(at)) === 500 && (await held(friend)) === 400 && (await held(thief)) === 0, `${name}: the genuine one goes through`, real.why)
  next++
}
console.log('changing the key')
{
  const fresh = newVaultKey(), ix = await actIx(program, at, key, next, { what: 'key', key: fresh.publicKey, until }), before = await c.getBalance(at)
  await refused(changed(ix, x => { x.data.set(newVaultKey().publicKey, x.data.length - 40) }), W.signature, 'a thief can’t put in theirs')
  const real = await land([ix], [], 1_400_000)
  check(real.ok && Buffer.from((await state())!.publicKey).equals(Buffer.from(fresh.publicKey)) && (await c.getBalance(at)) === before, 'the owner can, and the coins stay', real.why)
  await refused(await actIx(program, at, key, next + 1, { what: 'sol', to: friend, amount: 1n, until }), W.signature, 'the old key then opens nothing')
  const a = await land([await actIx(program, at, fresh, 0, { what: 'sol', to: friend, amount: 1_000_000n, until })], [], 1_400_000)
  check(a.ok && (await c.getBalance(friend)) === 11_000_000, 'and the new one works', a.why)
}
console.log('\nprogram', program.toBase58(), '\nvault  ', at.toBase58(), '\ntest wallet has', (await c.getBalance(me.publicKey)) / SOL, 'left')
console.log(fails ? `\n${fails} failed` : '\nall passed')
process.exit(fails ? 1 : 0)
