// Quantum keys, offline: the key maths against NIST's published answers, the root against a second implementation, backups,
// signed messages, the linking transaction, and what counts as a link on Solana.
//   bun scripts/test-soldex-quantum.ts
import { createHash } from 'crypto'
import { Keypair, PublicKey } from '@solana/web3.js'
import { ml_dsa44 } from '@noble/post-quantum/ml-dsa.js'
import { MEMO, memoOf, rootIn, toKey, type RawMemoTx } from '../convex/lib/quantum'
import { backupOf, build, checkProof, hex, keyFrom, link, LINK_FEE, linkProblem, makeKey, QuantumError, readBackup, rootOf, sign, unhex } from '../src/soldex/lib/quantum'
import { shapeOf } from '../src/soldex/lib/swap'
import nist from './fixtures/ml-dsa-44-keygen.json'

let fails = 0
const check = (ok: boolean, msg: string) => { if (!ok) fails++; console.log(ok ? '  ✓' : '  ✗', msg) }
const same = (got: unknown, want: unknown, msg: string) => { const ok = JSON.stringify(got) === JSON.stringify(want); check(ok, ok ? msg : `${msg} (got ${JSON.stringify(got)}, want ${JSON.stringify(want)})`) }
const thrown = async (x: Promise<unknown>) => { try { await x; return '' } catch (e) { return e instanceof QuantumError ? e.message : `not a QuantumError: ${e}` } }

const wallet = Keypair.generate().publicKey.toBase58(), other = Keypair.generate().publicKey.toBase58()

console.log('the key')
for (const v of nist.vectors) check(hex(ml_dsa44.keygen(unhex(v.seed)).publicKey) === v.pk, `NIST’s answer for seed ${v.seed.slice(0, 8)}…`)
{
  // The published format again, written another way: every node of the 32-leaf tree, with Node's hash.
  const h = (...p: Uint8Array[]) => { const x = createHash('sha256'); for (const b of p) x.update(b); return new Uint8Array(x.digest()) }
  const t = (s: string) => Buffer.concat([Buffer.from([s.length]), Buffer.from(s)]), v1 = (s: string) => t(`solana-pq-key-registry/v1/${s}`)
  const pk = unhex(nist.vectors[0].pk)
  let row: Uint8Array[] = Array.from({ length: 32 }, (_, i) => (i ? new Uint8Array(32) : h(v1('leaf'), Buffer.from('0101', 'hex'), h(pk))))
  while (row.length > 1) row = Array.from({ length: row.length / 2 }, (_, i) => h(v1('node'), row[2 * i], row[2 * i + 1]))
  same(await rootOf(wallet, pk), hex(h(v1('root'), new PublicKey(wallet).toBytes(), Buffer.from('010101', 'hex'), row[0])), 'the root follows the published format')
  check((await rootOf(other, pk)) !== (await rootOf(wallet, pk)), 'and belongs to one wallet only')
}
const key = await makeKey(wallet), second = await makeKey(wallet)
check(key.publicKey.length === 1312 && key.root !== second.root && hex(key.secret) !== hex(second.secret), 'every key is new')

console.log('the backup')
{
  const text = backupOf(key), back = await readBackup(text)
  same([back.wallet, back.root, hex(back.secret)], [wallet, key.root, hex(key.secret)], 'brings back the same key')
  same((await readBackup(text.replace(/\n/g, '\r\n'))).root, key.root, 'also after Windows has changed its line ends')
  check(/isn’t an ArcSense/.test(await thrown(readBackup('hello'))) && /missing/.test(await thrown(readBackup(text.replace(/secret: .*/, '')))), 'something else, or half of one, is refused')
  const flip = text.replace(/secret: (.)/, (_, c: string) => `secret: ${c === '0' ? '1' : '0'}`)
  check(/damaged/.test(await thrown(readBackup(flip))) && /damaged/.test(await thrown(readBackup(text.replace(wallet, other)))), 'a changed secret or wallet is noticed')
}

console.log('signed messages')
{
  const proof = await sign(key, 'gm ☀ from my wallet'), p = JSON.parse(proof) as Record<string, string>
  same(await checkProof(proof), { ok: true, wallet, message: 'gm ☀ from my wallet', root: key.root }, 'one checks out, and names the key that signed')
  const but = (change: Record<string, string>) => checkProof(JSON.stringify({ ...p, ...change }))
  same([(await but({ message: 'gm' })).ok, (await but({ wallet: other })).ok, (await but({ publicKey: Buffer.from(second.publicKey).toString('base64') })).ok], [false, false, false], 'another message, wallet or key does not')
  check((await but({ publicKey: Buffer.from(second.publicKey).toString('base64') })).root !== key.root, 'and another key can’t borrow this one’s root')
  check(/Paste all/.test(await thrown(checkProof('nope'))) && /Paste all/.test(await thrown(checkProof('null'))) && /damaged/.test(await thrown(but({ signature: '%%' }))) && /damaged/.test(await thrown(but({ wallet: 'x' }))), 'broken ones are said in words')
  check(/first/.test(await thrown(sign(key, '  '))) && /under/.test(await thrown(sign(key, 'x'.repeat(2_001)))), 'nothing, or too much, isn’t signed')
}

console.log('linking')
{
  const tx = await build(wallet, key.root, 'So11111111111111111111111111111111111111112'), s = await shapeOf(tx)
  same([s.feePayer, s.signers, s.instructions.map(i => i.program.slice(0, 13))], [wallet, [wallet], ['ComputeBudget', 'ComputeBudget', 'MemoSq4gqABAX']], 'the wallet signs a memo, and nothing that could move coins')
  same([Buffer.from(s.instructions[2].data).toString(), s.instructions[2].accounts, rootIn(memoOf(key.root))], [memoOf(key.root), [wallet], key.root], 'the memo carries the root')
  same([linkProblem(1e6, 1e6 - LINK_FEE, null), linkProblem(1e6, 1e6 - LINK_FEE - 1, null)?.includes('stopped'), linkProblem(0, 0, 'AccountNotFound')?.includes('little SOL'), linkProblem(1e6, 1e6, { InstructionError: [2, 'x'] })?.includes('turned this down')], [null, true, true, true], 'a trial that costs more than the network fee is stopped')
  let asked = 0
  check(/another wallet/.test(await thrown(link({ address: other, sign: async b => { asked++; return b } }, key, () => {}))) && asked === 0, 'a key made for another wallet is never sent')
}

console.log('what counts as a link')
{
  const raw = (o: { memo?: unknown; more?: unknown[]; err?: unknown; signer?: boolean; program?: string; time?: number | null } = {}): RawMemoTx => ({
    blockTime: o.time === undefined ? 1_798_200_000 : o.time, meta: { err: o.err ?? null },
    transaction: { message: { accountKeys: [{ pubkey: wallet, signer: o.signer ?? true }, { pubkey: MEMO, signer: false }], instructions: [{ programId: o.program ?? MEMO, parsed: o.memo ?? memoOf(key.root) }, ...(o.more ?? []).map(parsed => ({ programId: MEMO, parsed }))] } },
  })
  same(toKey('sig', raw()), { wallet, root: key.root, signature: 'sig', at: 1_798_200_000_000 }, 'a memo the wallet signed')
  same([raw({ err: 'x' }), raw({ signer: false }), raw({ program: other }), raw({ memo: 'gm' }), raw({ memo: { a: 1 } }), raw({ more: [memoOf(second.root)] }), raw({ time: null })].map(t => toKey('sig', t)), Array(7).fill(null), 'not one that failed, wasn’t signed, came from another program, says something else, or names two keys')
  same([rootIn(`[79] ${memoOf(key.root)}`), rootIn(`x ${memoOf(key.root)}`), rootIn(`${memoOf(key.root)}0`), rootIn(memoOf(key.root.toUpperCase()))], [key.root, null, null, null], 'memos are read exactly')
}

console.log(fails ? `\n${fails} failed` : '\nall passed')
process.exit(fails ? 1 : 0)
