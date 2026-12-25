// The vault's signer, offline: the standard's own published example (RFC 9858, appendix A.1), then what a signature must refuse.
//   bun scripts/test-soldex-vault.ts
import { choose, KEYS, lmsSign, lmsVerify, SIGNATURE, SPENDS, vaultKey } from '../src/soldex/lib/vault'
import rfc from './fixtures/rfc9858-a1.json'

let fails = 0
const check = (ok: boolean, msg: string) => { if (!ok) fails++; console.log(ok ? '  ✓' : '  ✗', msg) }
const unhex = (s: string) => Uint8Array.from(s.match(/../g) ?? [], x => parseInt(x, 16)), hex = (b: Uint8Array) => Array.from(b, x => x.toString(16).padStart(2, '0')).join('')

console.log('the standard’s own example')
const started = performance.now(), key = vaultKey(unhex(rfc.seed), unhex(rfc.id)), took = performance.now() - started
const message = unhex(rfc.message), signature = unhex(rfc.c + rfc.y + rfc.path)
check(hex(key.publicKey) === rfc.id + rfc.root, 'the same secret gives the same public key')
check(signature.length === SIGNATURE && hex(lmsSign(key, rfc.q, message, unhex(rfc.c))) === hex(signature), 'and the same signature, byte for byte')
check(lmsVerify(key.publicKey, rfc.q, message, signature), 'which passes')
console.log(`    a key takes ${Math.round(took)} ms to make; a signature is ${SIGNATURE} bytes`)

console.log('what it refuses')
{
  let caught = 0
  const spots = Array.from({ length: 64 }, (_, i) => Math.floor((i * (SIGNATURE - 1)) / 63))
  for (const at of spots) { const bad = signature.slice(); bad[at] ^= 1; if (!lmsVerify(key.publicKey, rfc.q, message, bad)) caught++ }
  check(caught === spots.length, 'one changed bit, in 64 places')
  const other = message.slice(); other[0] ^= 1
  check(!lmsVerify(key.publicKey, rfc.q, other, signature), 'another message')
  check(![0, 4, 6, 31, 32, -1, 5.5].some(q => lmsVerify(key.publicKey, q, message, signature)), 'another one-time key’s number')
  const stranger = vaultKey(unhex(rfc.seed).map(b => b ^ 1), key.id)
  check(!lmsVerify(stranger.publicKey, rfc.q, message, signature), 'another key')
  check(!lmsVerify(key.publicKey, rfc.q, message, signature.slice(1)) && !lmsVerify(key.publicKey, rfc.q, message, new Uint8Array(0)), 'a cut signature')
  // The attack the checksum exists for: walking chains forward to reach a message with larger digits.
  let ok = 0
  for (let q = 0; q < KEYS; q++) { const m = Uint8Array.of(q, 7); if (lmsVerify(key.publicKey, q, m, lmsSign(key, q, m))) ok++ }
  check(ok === KEYS, `and all ${KEYS} one-time keys work`)
}

console.log('no one-time key is used twice')
{
  check(choose(0, -1, false, false) === 0 && choose(3, 1, false, false) === 3 && choose(3, 7, false, false) === 8, 'it goes past both the vault’s count and this device’s')
  check(choose(3, -1, true, false) === 7 && choose(0, -1, true, false) === 4, 'a restored backup leaves a gap, in case another device signed')
  check(choose(SPENDS, -1, false, false) === -1 && choose(SPENDS, -1, false, true) === SPENDS && choose(KEYS, -1, false, true) === -1, 'the last four can only change the key')
}
console.log(fails ? `\n${fails} failed` : '\nall passed')
process.exit(fails ? 1 : 0)
